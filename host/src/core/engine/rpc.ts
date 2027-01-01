// Соединение JSON-RPC строками по stdio держателя — общее у движков, чей харнес говорит так: agy (ACP) и Codex (app-server).
// Форму сообщений харнеса соединение не знает: методы и их поля — дело движка. Соединение держит то, что у таких движков одно: шаги ядру
// очередью, границу обработанного вывода и вопросы харнеса, на которые Host ещё не ответил.
import { randomUUID } from "node:crypto";
import type { Hold } from "../holders.ts";
import { jsonOf, type StartOpts, type Step } from "./engine.ts";
import type { EngineRecord } from "@sb/protocol";

export type Conn<K extends { prompt?: string }> = ReturnType<typeof connect<K>>;
/** Соединение JSON-RPC по stdio держателя: запросы с ответами, уведомления и запросы самого агента; who — имя программы для слов отказа.
 *  Строка вывода — кусок держателя с номером: разбор строки идёт сразу, в отводе, и шаги из её разбора несут её номер. */
export function connect<K extends { prompt?: string }>(hold: Hold, who: string, o: Pick<StartOpts, "answered" | "answer" | "mark" | "busy">, on: {
  note(method: string, params: any): void; ask(method: string, params: any, unit: number): Promise<unknown>;
  /** Запрос хода отвечен — этому Host или прежнему, чей ход подхвачен (номер его запроса — в памяти, kept.prompt): путь один. late — ответ на запрос, который уже сменил другой. */
  done(result: any): void; fail(why: string): void; late?(result: any): void;
  /** Отвечен ввод в идущий ход (give) — этому Host или прежнему: путь один. took — харнес сообщение взял, иначе отверг. */
  gave?(input: string, took: boolean, mine: boolean): void;
  /** Память движка: с чем он начал и какая она сейчас, целиком — чего здесь нет, подмену Host не переживает. Есть части ответа, не ставшие
   *  записью, — undefined: это не граница. */
  kept: K; state(): K | undefined;
  /** процесс вышел: слова модели, ещё не ставшие записью. Ход, его конец и работы умершего процесса разбирает ядро */
  words(): EngineRecord[];
}) {
  /** шаги — очередью: ядро читает их по порядку */
  const queue: Step[] = [];
  /** кому сказать, что ядро разобрало всё отданное */
  const caught: Array<() => void> = [];
  let wake = () => {}, nudge = () => {};
  let over = false, closing = false;
  /** идёт ли ход и номер запроса, которым он начат: ставит turn, снимает turned */
  let busy = !!o.busy, prompt = busy ? on.kept.prompt : undefined;
  /** кусок вывода, который сейчас разбирается; 0 — шаг не из куска */
  let unit = 0;
  /** последний разобранный кусок и последний, названный ядру обработанным */
  let read = 0, told = 0;
  /** куски с вопросом агента, на который Host ещё не ответил; идущие вопросы человеку */
  const open = new Set<number>(), asking = new Set<AbortController>();
  let kept = on.kept;
  /** Перемена памяти — полем шага. Между границами — только то, что сменил не кусок вывода: куски новый Host разберёт заново. */
  const remember = (now: Partial<K>): Pick<Step, "keep"> => {
    const was = JSON.stringify(kept);
    kept = { ...kept, ...now };
    return JSON.stringify(kept) === was ? {} : { keep: kept };
  };
  const emit = (s: Partial<Step>): void => { queue.push({ records: [], live: [], lines: [], ...(unit ? { seq: unit } : {}), ...s }); wake(); };
  /** Граница: у движка нет частей ответа, не ставших записью, и нет открытого вопроса агента — всё прочитанное сохранено записями. Только до
   *  неё куски называются обработанными: повтор с границы даёт те же записи. Открытый вопрос кусок запроса держит неподтверждённым — после
   *  смены Host он придёт снова, и вопрос задаётся заново. */
  const settle = (): void => {
    if (read === told || open.size) return;
    const now = on.state();
    if (!now) return;
    told = read;
    const at = { upto: read, ...remember(now) }, last = queue.at(-1);
    if (last && last.seq === read) Object.assign(last, at);
    else queue.push({ records: [], live: [], lines: [], ...at }), wake();
  };
  /** Ход кончился или процесс вышел: ждать ответа человека некому. */
  const dropAsks = (): void => { for (const a of asking) a.abort(); asking.clear(); };
  // связь оборвалась, а процесс жив (lost): его ход и работы идут дальше — их конец узнает следующее подключение, как после смены Host
  void hold.exited.then((x) => {
    const records = x.lost ? [] : on.words();
    if (records.length) emit({ records });
    dropAsks();
    over = true;
    wake();
    nudge();
  });
  /** ответ на запрос — тому, кто ждёт его вне разбора строки, или сразу, в разборе строки (now): его записи несут номер куска. Ответ на запрос хода здесь не ждут */
  const waits = new Map<string, { done(v: any): void; fail(e: Error): void; now?: true }>();
  // номера запросов — со своей меткой соединения: процесс, переживший подмену Host, ещё ответит на запрос прежнего Host, и его номер
  // не должен совпасть с ждущим запросом нынешнего. Строковые номера agy возвращает как есть (опыт 3 дек. 2026, agy 1.5.22)
  const mark = randomUUID().slice(0, 8);
  let n = 0;
  /** строки ввода по порядку записи: кусок запроса агента, на который строка отвечает, или сообщение ввода, которое она несёт, — либо
   *  ничего. Шлюз держателя идёт тем же порядком */
  const outbox: Array<number | string | undefined> = [];
  const send = (m: unknown, of?: number | string) => {
    outbox.push(of);
    hold.stdin.write(JSON.stringify(m) + "\n");
  };
  hold.gate = async (seq) => {
    const of = outbox.shift();
    if (typeof of === "number") {
      o.answer(of, seq);
      open.delete(of);
      settle();
    } else if (of !== undefined) o.mark(of, seq);
  };
  hold.onUnit = (seq, bytes) => {
    const m = jsonOf(bytes);
    const asks = !!m?.method && m.id !== undefined;
    unit = seq;
    // ответ на этот вопрос держатель принял ещё при прежнем Host: второй раз вопрос не задаётся
    if (m && !(asks && o.answered(seq))) {
      const given = m.method ? undefined : /^[^:]+:\d+:(.+)$/.exec(String(m.id))?.[1];
      if (given) on.gave?.(given, !m.error, String(m.id).startsWith(`${mark}:`));
      if (asks) open.add(seq), void on.ask(m.method, m.params, seq).then((result) => send({ jsonrpc: "2.0", id: m.id, result }, seq), (e: Error) => send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: e.message } }, seq));
      else if (m.method) on.note(m.method, m.params);
      else if (waits.has(m.id)) {
        const w = waits.get(m.id)!;
        waits.delete(m.id);
        if (m.error) w.fail(new Error(String(m.error.message ?? `ошибка ${who}`)));
        else w.done(m.result);
      } else if (m.id !== prompt) m.result && on.late?.(m.result);
      else if (m.error) on.fail(String(m.error.message ?? `ошибка ${who}`));
      else on.done(m.result);
    }
    unit = 0;
    read = seq;
    settle();
    // строку разобрал отвод: в stdout она не идёт
    return false;
  };
  // процесса больше нет — ждать ответа некому. Запрос хода отказа не получает: умер процесс — оборванный ход ведёт ядро, жив, а потеряна связь —
  // ответ придёт следующему подключению
  void hold.exited.then((x) => { for (const w of waits.values()) if (!w.now) w.fail(new Error(x.lost ? `связь с процессом ${who} оборвалась` : `процесс ${who} вышел`)); waits.clear(); });
  const ask = (method: string, params: unknown, w?: { done(v: any): void; fail(e: Error): void; now?: true }, input?: string, sign = "") => { const id = `${mark}:${++n}${sign}`; if (w) waits.set(id, w); send({ jsonrpc: "2.0", id, method, params }, input); return id; };
  /** Ядро разобрало все шаги, отданные до этого. */
  const heard = async (): Promise<void> => { if (!over) await new Promise<void>((done) => (caught.push(done), wake())); };
  return {
    heard,
    /** Запрос с ответом. limit — срок ответа по часам ядра: не ответил — отказ словами; поздний ответ уже никто не ждёт. Без срока запрос
     *  ждёт ответа или выхода процесса: так идут запросы, чей срок держит их хозяин. Процесс уже вышел или его ввод закрыт — отказ сразу. */
    call: (method: string, params: unknown, limit?: { ms: number; timer: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void } }) =>
      new Promise<any>((done, fail) => {
        if (over || closing) return fail(new Error(`процесс ${who} вышел`));
        if (!limit) return ask(method, params, { done, fail });
        const id = `${mark}:${n + 1}`;
        const late = limit.timer.setTimeout(() => (waits.delete(id), fail(new Error(`${who} не ответил на ${method} за ${limit.ms / 1000} с`))), limit.ms);
        ask(method, params, { done: (v) => (limit.timer.clearTimeout(late), done(v)), fail: (e) => (limit.timer.clearTimeout(late), fail(e)) });
      }),
    /** Сообщение input — вводом в идущий ход; ждущему — взято ли. Номер запроса называет и сообщение: ответ, который застал уже другой Host,
     *  судит тот же разбор (on.gave). Процесс вышел — ответа нет. */
    give: (method: string, params: unknown, input: string) => new Promise<boolean>((done) => ask(method, params, { done: () => done(true), fail: () => done(false), now: true }, input, `:${input}`)),
    /** Начать ход запросом: input — его сообщение, step и own — что движок добавляет к шагу и к памяти. Номер запроса уходит ядру тем же шагом,
     *  что взятое сообщение: новый Host знает либо и ход, и его запрос, либо ни того, ни другого. */
    turn(method: string, params: unknown, input: string, step: Partial<Step> = {}, own: Partial<K> = {}): void {
      busy = true;
      prompt = ask(method, params, undefined, input);
      emit({ ...step, ...remember({ ...own, prompt }), taken: [input], state: "busy" });
    },
    busy: () => busy,
    prompt: () => prompt,
    note: (method: string, params: unknown) => send({ jsonrpc: "2.0", method, params }),
    emit, settle, remember,
    kept: () => kept,
    /** Ход кончен: сессия свободна, вопросы сняты, ответ на его запрос хода уже не касается, ждавшие узнают. */
    turned: () => ((busy = false), dropAsks(), (prompt = undefined), nudge()),
    /** Ввод закрыт или процесс вышел: хода больше не начать. */
    ended: () => over || closing,
    close() {
      closing = true;
      hold.stdin.end();
    },
    /** Ждать перемены хода, о которой говорит nudge; ложь — ход вести некому. */
    async until(ok: () => boolean): Promise<boolean> {
      while (!ok() && !over) await new Promise<void>((r) => (nudge = r));
      return !over && !closing;
    },
    nudge: () => nudge(),
    /** Вопрос человеку: решает ядро. first — что сказать шагом «ждёт». Ход за время вопроса мог кончиться: «занята» — только идущему. */
    async question<T>(ask: (signal: AbortSignal) => Promise<T>, first: Partial<Step> = {}): Promise<T> {
      const stop = new AbortController();
      asking.add(stop);
      emit({ ...first, state: "waiting" });
      try {
        return await ask(stop.signal);
      } finally {
        asking.delete(stop);
        if (busy) emit({ state: "busy" });
      }
    },
    async *steps(): AsyncGenerator<Step> {
      for (;;) {
        while (queue.length) yield queue.shift()!;
        for (const done of caught.splice(0)) done();
        if (over) return;
        await new Promise<void>((r) => (wake = r));
      }
    },
    /** Готов — когда ядро разобрало шаги, отданные до этого: среди них номер разговора, и модули узнают о готовности уже с ним. Отказ
     *  открытия — строкой журнала: иначе от него виден только выход процесса. */
    ready: (opened: Promise<boolean>): Promise<boolean> => opened.then(async (ok) => {
      await heard();
      return ok;
    }, (e) => {
      emit({ lines: [{ level: "warn", msg: `${who}.open_failed`, why: (e as Error)?.message ?? String(e) }] });
      throw e;
    }),
  };
}

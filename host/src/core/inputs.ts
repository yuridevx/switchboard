// Ввод сессии: где каждое письмо — у нас, отдано процессу или взято ходом — и отдавать ли его сейчас. Строки очереди — в памяти и в базе одной
// переменой, правят их только входы этого класса: у прочитанной поля не переписать, и забыть её в базе нельзя. Сессии часть не знает: что ей
// нужно в миг отбора, отвечает look; журнал, запись разговора и слова зрителю — у сессии, ей часть отдаёт номера.
import { type HoldGreet, holdSent, isBusy, type SessionState } from "@sb/protocol";
import type { Input } from "./engine/engine.ts";
import { type Disk, recordOf, type Turn, uncarried, type Waiting } from "./store.ts";

/** Имя вложения с историей разговора: одно на сессию. */
export const HISTORY = "history";
/** Кто держит ввод: каждый отпускает только своё. */
export type Holder = "rewind" | "move" | "away";
/** Сессия глазами ввода: ready — запуск готов; steps — харнес берёт ввод на границе шага; order — ход начат приказом; move — смена ждёт конца
 *  хода; gist — прежняя модель пишет суть. */
export type Look = { ready: boolean; state: SessionState; steps: boolean; order: boolean; move: boolean; gist: boolean };
type Row = Readonly<Waiting>;

export class Inputs {
  private readonly disk: Disk;
  private readonly serial: string;
  /** очередь ввода по порядку приёма, целиком: принятое лежит в ней, пока ход его не взял (команда — пока не отдана). Записью входящее
   *  становится, когда ход его взял, — в том числе при новом Host */
  private readonly own: Map<string, Row>;
  /** что взял из очереди движок этого запуска: второй раз ему это не отдаётся, пока он не вернул его сам; у команды, снятой при отдаче, — она сама */
  private readonly handed = new Map<string, Row | undefined>();
  /** кто придержал ввод процессу: откат — пока прерывает ход и возвращает файлы, смена харнеса — пока прежняя модель пишет суть и пока
   *  встаёт новая: пришедшее за это время — уже ей */
  private readonly holds = new Set<Holder>();
  /** просьба о сути, которую прежняя модель ещё не взяла: придержанный ввод её пропускает */
  private asking: string | undefined;
  /** процессу отдан приказ — сжать, очистить: занятость, которую он начнёт, — не ход модели, пока она не ответила */
  private ordered = false;
  /** сообщения «сейчас», чьё прерывание хода ещё идёт: отдаются после него */
  private readonly cutting = new Set<string>();
  /** номера сообщений, положенных во ввод: их запись ведёт ядро, эхо процесса записью не становится */
  private readonly known: Set<string>;
  private wake = () => {};

  constructor(disk: Disk, serial: string) {
    this.disk = disk;
    this.serial = serial;
    this.own = new Map(disk.inputs(serial));
    this.known = new Set(this.own.keys());
  }

  get rows(): ReadonlyMap<string, Row> {
    return this.own;
  }

  private set(id: string, w: Row): void {
    this.disk.putInput(this.serial, id, w);
    this.own.set(id, w);
  }

  private delete(id: string): void {
    this.disk.dropInput(this.serial, id);
    this.own.delete(id);
  }

  private edit(id: string, patch: Partial<Waiting>): void {
    this.set(id, Object.assign(this.own.get(id)!, patch));
  }

  /** Клало ли сообщение с этим номером ядро. */
  said(id: string): boolean {
    return this.known.has(id);
  }

  /** Сообщение ещё у ядра: процессу не отдано — ни движку этого запуска, ни держателю. */
  ours(id: string): boolean {
    return !this.own.get(id)?.given && !this.handed.has(id);
  }

  /** Чей ход начинается: служебный — прежняя модель пишет суть; приказ — сжатие или очистка. */
  whose(): Pick<Turn, "service" | "order"> {
    return { ...(this.asking ? { service: true } : {}), ...(this.ordered ? { order: true } : {}) };
  }

  /** Принято. cut — прерывание хода ради этого сообщения: до его конца оно не отдаётся. */
  put(id: string, w: Row, cut?: () => Promise<unknown>): void {
    this.known.add(id);
    this.set(id, w);
    if (!cut) return this.wakeUp();
    this.cutting.add(id);
    void cut().then(() => (this.cutting.delete(id), this.wakeUp()));
  }

  /** Единый отбор из очереди для потока и запроса на шаге: отложенное не мешает обычным сообщениям за ним. Пока процесс занят приказом Host — сжатием,
   *  очисткой, — вложения ждут: ушедшее с приказом осталось бы в прежнем контексте, а новому его дали бы второй раз. */
  private available({ state, order, move, gist }: Look): [string, Row][] {
    // ход кончается, и смена модели уже ждёт его конца: приказ, отданный сейчас, ушёл бы вместе с прежним процессом. Берёт его тот, кто останется
    // после смены, а с ним — и всё, что пришло после приказа
    if (move && isBusy(state) && [...this.own.values()].some((w) => w.opts?.order)) return [];
    const held = this.holds.size > 0 || gist, ordered = (this.ordered || order) && isBusy(state);
    return [...this.own].filter(([id, w]) => (!held || id === this.asking) && this.ours(id) && w.content !== undefined && !this.cutting.has(id) && !(w.opts?.attach && ordered) && (w.opts?.priority !== "later" || state === "idle"));
  }

  private forEngine(id: string, w: Row): Input {
    if (w.opts?.order) this.ordered = true;
    return { ...w.opts, id, content: w.alone ?? w.content, ...(w.carry?.length ? { carry: w.carry.map(({ name, text }) => ({ name, text })) } : {}) };
  }

  /** Ввод на границе шага харнесу, который сам о нём спрашивает: до «ход взял» сообщения остаются у ядра. */
  atStep(at: Look | null): Input[] {
    return at?.ready && isBusy(at.state) ? this.available(at).map(([id, w]) => this.forEngine(id, w)) : [];
  }

  /** Ввод запуска: движок берёт по одному сообщению, и только пока запуск текущий и готов — харнес забирает сообщение и у мёртвого
   *  процесса, оно бы пропало; look ответил null — запуск кончился. Отдаётся то, что ещё у ядра; «после хода» — только свободному процессу: до
   *  того оно ждёт в базе. Пока идёт откат (прерывание хода и возврат файлов), ввод не отдаётся: пришедшее сообщение начало бы ход поверх возврата.
   *  Вложение само не отдаётся: оно уходит с ближайшим сообщением — репликой, не командой харнесу и не пустым вводом, — перед его словами.
   *  Одно оно идёт только посреди хода и только харнесу, который берёт ввод на границе шага: свободную сессию вложение не будит. */
  async *stream(look: () => Look | null): AsyncGenerator<Input> {
    for (let at = look(); at; at = look()) {
      const free = at.ready ? this.available(at) : [];
      // вложения — по времени прихода: снятое сообщение вернуло своё в конец очереди. Вид разговора — последним из них, прямо перед словами сообщения
      const quiet = free.filter(([, w]) => w.opts?.attach).sort(([, a], [, b]) => Number(a.opts!.attach === HISTORY) - Number(b.opts!.attach === HISTORY) || a.at - b.at);
      const next = free.find(([, w]) => !w.opts?.attach) ?? (at.steps && isBusy(at.state) ? quiet[0] : undefined);
      if (!next) {
        await new Promise<void>((r) => (this.wake = r));
        continue;
      }
      const [id, w] = next;
      // вложения сливаются в строку сообщения одной операцией базы: дальше у них его судьба — отметка «отдаётся», суд после смены Host, «ход взял»
      if (w.rec && quiet.length) this.disk.tx(() => {
        for (const [aid] of quiet) this.delete(aid);
        this.edit(id, { carry: [...(w.carry ?? []), ...quiet.map(([aid, a]) => ({ id: aid, at: a.at, name: String(a.opts!.attach), text: String(a.content), ...(a.letter ? { letter: a.letter } : {}) }))] });
      });
      // команда снимается в момент отдачи: «ход взял» на неё не придёт
      if (w.cmd) this.delete(id);
      this.handed.set(id, w.cmd ? w : undefined);
      yield this.forEngine(id, w);
    }
  }

  /** Строка с сообщением уходит держателю: отметка «отдаётся» — в базу до отправки. */
  mark(id: string, given: NonNullable<Waiting["given"]>): void {
    this.edit(id, { given });
  }

  /** Ход взял сообщение. */
  took(id: string): void {
    this.delete(id);
    this.wakeUp();
  }

  /** Отданное процессу и не взятое снова у ядра, на своём месте очереди; команда, снятая при отдаче, встаёт в неё заново. */
  back(id: string): void {
    const cmd = this.handed.get(id);
    this.handed.delete(id);
    if (cmd) this.set(id, cmd);
    else if (this.own.has(id)) this.edit(id, { given: undefined });
    this.wakeUp();
  }

  /** Процесс снят по просьбе и назвал всё, что взял: отданное ему и не взятое снова ничьё. */
  regain(): void {
    for (const [id, w] of this.own) if (w.given) this.edit(id, { given: undefined });
  }

  /** У нового запуска отданного ещё нет. */
  anew(): void {
    this.handed.clear();
  }

  /** Процесс готов: что стало с сообщениями, отмеченными до него, судит договор держателя. Держатель тот же и строку не принял (Host
   *  сменился между отметкой и отправкой) — сообщение снова у ядра; принял — ждёт «ход взял»; держатель другой — прежний процесс
   *  мёртв, исход неизвестен: номер отдаётся сессии, и пока она его не снимет, следующее не судится. Неотмеченное остаётся и уходит этому процессу. */
  *judge(greet: Pick<HoldGreet, "start" | "in">): Generator<string> {
    for (const [id, w] of [...this.own]) {
      const is = w.given ? holdSent(w.given, greet) : "sent";
      if (is === "sent") continue;
      // вложение, отданное одно: вышедший процесс его в ход не взял — оно снова у ядра и уйдёт со следующим сообщением; повтор его не вредит
      if (is === "send" || w.opts?.attach) this.edit(id, { given: undefined });
      else yield id;
    }
  }

  /** Ввод процессу придержан или отпущен. */
  hold(who: Holder, on: boolean): void {
    if (on) return void this.holds.add(who);
    this.holds.delete(who);
    this.wakeUp();
  }

  held(who: Holder): boolean {
    return this.holds.has(who);
  }

  /** Просьба о сути, которую придержанный ввод пропускает; без номера — её больше нет. */
  ask(id?: string): void {
    this.asking = id;
  }

  /** Приказ исполнен, или ход уже не его. */
  over(): void {
    this.ordered = false;
  }

  /** Чужое «сейчас», что ждёт конца хода, уходит обычными словами. */
  plain(): void {
    for (const [id, w] of this.own) if (w.alone !== undefined) this.edit(id, { alone: undefined });
  }

  /** Вид разговора, который ход ещё не взял, снят с очереди — и с сообщения, которое успело его подобрать. */
  forget(): void {
    for (const [id, w] of this.own) if (w.carry?.some((a) => a.name === HISTORY)) this.edit(id, { carry: w.carry.filter((a) => a.name !== HISTORY) });
    this.drop([...this.own].flatMap(([id, w]) => (w.opts?.attach === HISTORY ? [id] : [])));
  }

  /** Снять то, что ход уже не возьмёт. Ответ — номера снятых, которых видел зритель. */
  drop(ids: string[]): string[] {
    const gone = ids.filter((id) => this.own.has(id)), seen = gone.filter((id) => recordOf(this.own.get(id)));
    this.disk.tx(() => {
      for (const id of gone) {
        const { carry = [] } = this.own.get(id)!;
        this.delete(id);
        // сообщение до хода не дошло: его вложения — снова строки очереди, уйдут со следующим
        for (const a of carry) this.set(a.id, uncarried(a));
      }
    });
    return seen;
  }

  wakeUp(): void {
    this.wake();
  }
}

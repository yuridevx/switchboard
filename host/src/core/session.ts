import { randomUUID } from "node:crypto";
// Сессия: один разговор и его процесс у держателя. Запуск — значение Run; его конец решает одну ветку: наш close, остановка ОС или сбой.
// Харнеса сессия не знает: процесс ведёт движок (engine/engine.ts), сюда приходят его шаги — записи, куски ленты и что они значат для сессии.
import { existsSync } from "node:fs";
import { TEXT_MAX, type EngineRecord, type Live, type SessionRow, type SessionState, type TalkRecord } from "@sb/protocol";
import { waitOr } from "./clock.ts";
import type { InputOpts, Module, SessionApi } from "./contract.ts";
import type { CallMethod, Engine, Input, Launch, Launching, Step, Tuning, Wire } from "./engine/engine.ts";
import type { Exit, Hold } from "./holders.ts";
import type { Kernel } from "./kernel.ts";
import type { CoreRecord, Waiting } from "./store.ts";

const INIT_MS = 60_000; // предел готовности процесса: как initializeTimeoutMs у startup() SDK — у query() своего предела нет
const STEP_MS = 30_000;
const RESTART_MS = 6 * 3_600_000;
const isBusy = (s: unknown) => s === "busy" || s === "waiting";

/** Один запуск процесса. wire — процесс у движка; seen — состояние от харнеса, пришедшее до готовности. */
type Run = { wire: Wire; hold: Promise<Hold>; done: Promise<Exit>; opened: Promise<void>; ready: boolean; closing: boolean; seen?: SessionState };
/** Запуск сессии, собранный из вкладов модулей: общее для харнесов и вклады в форме опций Claude Code. */
export type Parts = { launch: Launching; options: Record<string, unknown>; conflicts: string[] };

const words = (x: Exit) => `код ${x.code}${x.signal ? `, сигнал ${x.signal}` : ""}${x.stderr ? `: ${x.stderr}` : ""}`;

/** Обещание, чей отказ вызывающий может не ждать: ошибка уже в журнале или идёт своей веткой. */
export const quiet = <T>(p: Promise<T>): Promise<T> => (p.catch(() => {}), p);

export class Session {
  readonly rec: CoreRecord;
  state: SessionState;
  private k: Kernel;
  private run: Run | null = null;
  private inbox: Input[] = [];
  private wake = () => {};
  /** как поднят нынешний процесс */
  launched: Launch | undefined;
  /** сколько раз просили перезапуск живого процесса: документ вступит в силу после хода */
  restarts = 0;
  /** в последнем ходе модель ответила: только такой ход двигает «закончила … назад», непрочитанное и зов человека */
  answered = false;
  /** сбои подряд без готовности */
  private falls: string[] = [];
  private turnEnds: Array<() => void> = [];
  private changed: Array<() => void> = [];
  private sent = "";
  /** номера сообщений, положенных во ввод: их запись ведёт ядро, эхо процесса записью не становится */
  private said: Set<string>;
  /** очередь ввода: входящие, которые ход ещё не взял, по порядку приёма — строки базы. Записью входящее становится, когда ход его взял, —
   *  в том числе при новом Host */
  private waiting: Map<string, Waiting>;
  /** аккаунт ответа модели. calls — итоги удачных вызовов с прошлой записи ответа: аккаунт каждого; null — канал с посредником рвался,
   *  итог мог потеряться. account — аккаунт, доказуемо связанный с идущим ответом: итоги между двумя записями ответа назвали один и тот же */
  private calls: Array<string | null> = [];
  private account: string | undefined;
  /** разговор открыт с прошлым: откуда — до первого запуска процесса */
  past: { talk: string; upto?: number } | undefined;
  private views = new Map<Module, SessionApi>();

  constructor(k: Kernel, rec: CoreRecord) {
    this.k = k;
    this.rec = rec;
    this.state = rec.stopped ? "stopped" : "starting";
    this.waiting = new Map(k.disk.inputs(rec.serial));
    this.said = new Set(this.waiting.keys());
  }

  /** Модули, выключенные ядром в этой сессии после своей ошибки: имя → причина первой ошибки. Только в памяти — живёт, пока жив Host. */
  readonly off = new Map<string, string>();

  get callsign(): string {
    return this.rec.callsign;
  }

  /** Запись сессии — одной строкой в базу. Сессии, которой в списке ядра уже нет или ещё нет, запись не достаётся: убранная не воскресает. */
  save(): void {
    if (this.k.sessions.get(this.callsign) === this) this.k.disk.saveRecord(this.rec);
  }

  /** Движок, который ведёт харнес этой сессии. */
  private get engine(): Engine {
    return this.k.engine(this.rec.spec);
  }

  /** Имя харнеса сессии: оно стоит в отметках разговора и в журнале. */
  get harness(): string {
    return this.engine.harness;
  }

  /** Сессия глазами модуля. */
  facade(m: Module): SessionApi {
    let view = this.views.get(m);
    if (!view) {
      const self = this;
      view = {
        callsign: self.callsign,
        get serial() {
          return self.rec.serial;
        },
        get spec() {
          return self.rec.spec;
        },
        get state() {
          return self.state;
        },
        get info() {
          const { sessionId, cwd, by, since, last } = self.rec;
          return { sessionId, cwd, by, since, last, ...(self.past ? { past: self.past } : {}), ...(self.rec.talk ? { talk: self.rec.talk } : {}), seq: self.rec.seq ?? 0, queue: self.inbox.length, launch: self.launched, answered: self.answered, ...(self.rec.error ? { error: self.rec.error } : {}) };
        },
        input: (c, o) => self.input(c, o),
        sdk: (name, ...args) => self.call(name, args),
        restart: () => quiet(self.restart()),
        stop: () => quiet(self.stop()),
        start: () => quiet(self.start()),
        store: <T>() => self.k.disk.section<T>(m.name, self.rec.serial),
        sync: () => self.sync(),
        retitle: (title) => {
          if (title === self.rec.title) return;
          self.rec.title = title;
          self.save();
          self.sync();
        },
        tail: (seq) => (seq >= (self.rec.seq ?? 0) ? [] : self.rec.talk ? self.k.talk.after(self.rec.talk, seq) : null),
        queue: () => [...self.waiting].map(([id, w]) => self.queued(id, w)),
        forget: (id) => self.drop([id]),
        mark: (m) => self.record(m.what === "open" ? { kind: "mark", harness: self.harness, ...m } : { kind: "mark", ...m }),
        called: (c) => void self.calls.push(c.account ?? null),
      };
      this.views.set(m, view);
    }
    return view;
  }

  // ───────────────────────── строка ─────────────────────────

  /** Заголовок сессии: имя из документа, а у не названной в нём — заголовок записи. Хранится каждый в одном месте, строка и харнес берут отсюда. */
  get title(): string | undefined {
    return this.rec.spec.title ?? this.rec.title;
  }

  /** Строка сессии в картине: поля ядра и вклады модулей. */
  row(): SessionRow {
    const { serial, callsign, spec, by, since, last, error } = this.rec;
    const title = this.title;
    // ведущий пары — тот, у кого эта сессия записана ведомым
    const lead = [...this.k.sessions.values()].find((x) => x.rec.spec.wing === callsign)?.callsign;
    return {
      serial, callsign, state: this.state, spec, by, since, ...(last ? { last } : {}), ...(title ? { title } : {}), ...(lead ? { lead } : {}), ...(error && this.state === "failed" ? { error } : {}),
      ...this.k.rowsOf(this),
    };
  }

  /** Строка для снимка machine.hello. */
  hello(): SessionRow {
    const r = this.row();
    this.sent = JSON.stringify(r);
    return r;
  }

  /** Строка изменилась — кадр session.state. Не ушёл — уйдёт снимком при открытии соединения. */
  sync(): void {
    if (this.k.sessions.get(this.callsign) !== this) return;
    const r = this.row();
    const text = JSON.stringify(r);
    if (text === this.sent) return;
    this.sent = text;
    this.k.send({ type: "session.state", callsign: this.callsign, row: r });
  }

  /** Сессию нельзя вести: причина — в журнал и в состояние; процесс не запускается. */
  fail(why: string): void {
    this.k.log.error("session_failed", { callsign: this.callsign, why });
    this.setState("failed", why);
  }

  private setState(state: SessionState, error?: string): void {
    if (this.state === state) return;
    const was = this.state;
    this.state = state;
    this.rec.state = state;
    this.rec.error = state === "failed" ? error : undefined;
    // процесса нет — очереди ввода у него тоже нет: принятое и не взятое ушло вместе с ним
    if (state === "stopped" || state === "failed") this.drop([...this.waiting.keys()]);
    // процесса больше нет — посредник перестаёт пускать секрет сессии: снимок без неё. Остановка ждёт ответа сама (stop)
    if (state === "failed") void this.k.settle(this.callsign);
    // «закончила … назад» двигает только ход, где модель ответила
    if (state === "idle" && isBusy(was) && this.answered) this.rec.last = this.k.clock.now();
    if (isBusy(state) && !isBusy(was)) this.answered = false;
    this.save();
    this.k.each(this, "on.state", (mod, view) => mod.on?.state?.(view, state, was));
    this.sync();
    for (const f of this.changed.splice(0)) f();
  }

  /** Дождаться, пока сессия выйдет из starting. */
  settled(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => (this.state === "starting" ? this.changed.push(check) : resolve());
      check();
    });
  }

  // ───────────────────────── ввод и вызовы харнеса ─────────────────────────

  input(content: unknown, o: InputOpts = {}): void {
    // поля записи разговора процессу не идут: кто сказал и его слова без служебной обёртки, тег входящего, файлы, голос
    const { from, words, tag, files, voice, uuid: _uuid, ...rest } = o;
    // номер сообщения есть у каждого ввода: по нему эхо процесса не становится второй записью
    const id = o.uuid ?? randomUUID();
    this.said.add(id);
    const take = () => {
      this.inbox.push({ ...rest, id, content });
      this.wake();
    };
    const text = typeof words === "string" ? words : typeof content === "string" ? content : "";
    // метка стенда и пустой ввод — не реплики
    if (text) {
      const rec: EngineRecord = { kind: "in", id, ...(from ? { from } : {}), text, ...(tag ? { tag } : {}), ...(files?.length ? { files } : {}), ...(voice ? { voice } : {}) };
      // сообщение, чей номер назвал отправитель, ждёт, пока ход его возьмёт: до того оно в очереди ввода и его можно отменить.
      // Ввод без названного номера — команда Host самому харнесу: записью становится сразу
      if (o.uuid) {
        const w = { at: this.k.clock.now(), rec };
        this.waiting.set(id, w);
        this.k.disk.putInput(this.rec.serial, id, w);
        this.tell(this.queued(id, w));
      } else this.record(rec);
    }
    const run = this.run;
    // «сейчас» прерывает идущий ход и берётся сразу. Процесс сам идущую команду ради такого сообщения не снимает — берёт его
    // на границе шага, а прерывание после него уже не действует: поэтому сначала прерывание, потом сообщение.
    if (o.priority === "now" && run && isBusy(this.state)) void run.wire.interrupt().catch(() => {}).then(take);
    else take();
  }

  /** Ввод запуска: только пока запуск текущий и готов — харнес забирает сообщение и у мёртвого процесса, оно бы пропало. */
  private async *stream(run: Run): AsyncGenerator<Input> {
    await run.opened;
    while (this.run === run && !run.closing) {
      const m = this.inbox.shift();
      if (m) yield m;
      else await new Promise<void>((r) => (this.wake = r));
    }
  }

  call(name: string, args: unknown[]): Promise<unknown> {
    const { sessionId: id, cwd: dir } = this.rec;
    const wire = this.run?.wire;
    // заголовок живого разговора ставит процесс; остальные вопросы о разговоре процесса не требуют
    if (name === "renameSession" && wire) return wire.call(name, args);
    return this.engine.ask(name, id, dir, args, this.rec.upto) ?? (wire ? wire.call(name, args) : Promise.reject(new Error("процесс сессии не запущен")));
  }

  /** Действие договора session.call у живого процесса: ответ — по форме метода, её держит движок. */
  act(method: CallMethod, args: unknown[]): Promise<unknown> {
    return this.run?.wire.act(method, args) ?? Promise.reject(new Error("процесс сессии не запущен"));
  }

  /** Правка режима и настроек живому процессу: false — вступит в силу только с новым процессом. */
  tune(t: Tuning): Promise<boolean> {
    return this.run ? this.run.wire.tune(t) : Promise.resolve(true);
  }

  get live(): boolean {
    return this.state === "idle" || this.state === "busy" || this.state === "waiting";
  }

  // ───────────────────────── запуск ─────────────────────────

  /** Как начать разговор: resume — только если у разговора уже есть память; до первого хода её нет, тогда тот же разговор заново или снова копия. */
  private async plan(kind: Launch): Promise<Launch> {
    if (kind === "spawn" || kind === "fork" || kind === "attach") return kind;
    if (await waitOr(this.k.clock, this.engine.has(this.rec.sessionId), STEP_MS, () => false)) return kind;
    return this.rec.fork ? "fork" : "spawn";
  }

  /** Поднять процесс. Отказ — процесс вышел до готовности; сессия при этом ведёт свой сбой сама. */
  async launch(kind: Launch, given?: Parts): Promise<void> {
    const { k, rec } = this;
    this.setState("starting");
    const [parts, start] = await Promise.all([given ?? k.parts(this), this.plan(kind)]);
    if (this.state !== "starting" || k.shutting) return;
    if (parts.conflicts.length) {
      const why = parts.conflicts.join("; ");
      k.log.error("session_failed", { callsign: this.callsign, why });
      this.setState("failed", why);
      throw new Error(why);
    }
    // процесс запускается только после ответа посредника на снимок с этой сессией: иначе её первый вызов дверь не узнает.
    // Процесс, переживший подмену Host, уже идёт: его сессию называет снимок при открытии канала
    if (kind !== "attach") {
      try {
        await k.snapshot();
      } catch (e) {
        const why = `посредник не принял сессию: ${(e as Error & { why?: string }).why ?? (e as Error).message}`;
        k.log.error("session_failed", { callsign: this.callsign, word: "no_proxy", why });
        this.setState("failed", why);
        throw new Error(why);
      }
      if (this.state !== "starting" || k.shutting) return;
    }
    this.past = undefined;
    if (kind !== "attach") rec.sdk = k.version;
    this.save();
    this.launched = start;
    k.log.info("launch", { callsign: this.callsign, start, sdk: rec.sdk, sessionId: rec.sessionId });

    let held!: (h: Hold) => void;
    let open!: () => void;
    const hold = new Promise<Hold>((r) => (held = r));
    const opened = new Promise<void>((r) => (open = r));
    // процесс харнеса у держателя: команду называет движок; процесс, переживший подмену Host, не поднимается заново — к нему подключаются
    const onHold = (o: { command: string; args: string[]; cwd?: string; env: Record<string, string | undefined> }) => {
      const h = kind === "attach" ? k.holders.attach(rec.serial) : k.holders.spawn({ id: rec.serial, program: { name: this.engine.harness, version: this.engine.version }, command: o.command, args: o.args, cwd: o.cwd, env: o.env });
      held(h);
      return h;
    };
    const run: Run = { wire: null as never, hold, opened, done: null as never, ready: false, closing: false };
    this.run = run;
    try {
      run.wire = this.engine.start({
        id: rec.sessionId, cwd: rec.cwd, start, ...(rec.fork ? { fork: rec.fork } : {}), ...(rec.upto ? { upto: rec.upto } : {}), ...(this.title ? { title: this.title } : {}),
        ...(rec.history ? { history: rec.history } : {}),
        ...(start === "attach" && isBusy(rec.state) ? { busy: true } : {}),
        ...parts.launch, callsign: this.callsign, serial: rec.serial, options: parts.options, input: this.stream(run), hold: onHold, sent: (id) => this.said.has(id), now: () => k.clock.now(),
      });
    } catch (e) {
      // процесса нет и не будет — та же ветка сбоя: файла харнеса нет на машине, запуск бросает сразу
      const why = (e as Error).message;
      this.ended(run, { code: null, signal: null, stderr: why });
      throw new Error(`${this.callsign}: процесс вышел до initialize — ${why}`);
    }
    const read = (async () => {
      try {
        for await (const step of run.wire.steps) this.step(run, step);
      } catch (e) {
        // поток сломался раньше процесса: чистый перезапуск через выход; причина — в журнал, иначе виден только выход
        if (!run.closing) {
          k.log.warn("steps_failed", { callsign: this.callsign, why: (e as Error)?.message ?? String(e), stack: (e as Error)?.stack });
          (await hold).destroy();
        }
      }
    })();
    // выход — от держателя, дочитать остаток — не дольше ступени
    run.done = hold.then((h) => h.exited).then(async (x) => (await waitOr(k.clock, read, STEP_MS, () => undefined), x));
    void run.done.then((x) => this.ended(run, x));

    const late = k.clock.setTimeout(() => {
      k.log.error("initialize_late", { callsign: this.callsign, why: `процесс не ответил на initialize за ${INIT_MS / 1000} с — kill` });
      void hold.then((h) => h.destroy());
    }, INIT_MS);
    const ready = await Promise.race([run.wire.ready(), run.done.then(() => false)]);
    k.clock.clearTimeout(late);
    if (!ready) {
      // initialize отказан, а процесс жив: харнес ждёт дальше сам. Ввод открыт после выхода: иначе его заберёт уходящий процесс
      void hold.then((h) => h.destroy());
      const x = await waitOr<Exit>(k.clock, run.done, STEP_MS, () => ({ code: null, signal: null, stderr: `процесс не вышел за ${STEP_MS / 1000} с после kill` }));
      open();
      throw new Error(`${this.callsign}: процесс вышел до initialize — ${words(x)}`);
    }
    if (run.closing || this.run !== run) return;
    if (kind === "attach" && rec.sdk === k.version) {
      await this.fit(run, parts.launch.servers);
      if (run.closing || this.run !== run) return;
    }
    run.ready = true;
    this.falls = [];
    open();
    this.setState(run.seen ?? (kind === "attach" && isBusy(rec.state) ? rec.state! : "idle"));
    if (rec.sdk !== k.version) quiet(this.restart());
  }

  /** Процесс пережил подмену Host: набор серверов инструментов — как у нового Host. Сбой — журнал, сессия работает дальше. */
  private async fit(run: Run, servers: Record<string, unknown>): Promise<void> {
    const { k, callsign } = this;
    const stuck = (why: string) => k.log.warn("fit", { callsign, why: `серверы инструментов не обновлены: ${why}` });
    const work = async () => {
      const errors = await run.wire.fit(servers);
      if (Object.keys(errors).length) stuck(JSON.stringify(errors));
    };
    await waitOr<void>(k.clock, work(), STEP_MS, () => stuck(`нет ответа за ${STEP_MS / 1000} с`)).catch((e: Error) => stuck(e.message));
  }

  /** Шаг движка: что событие харнеса значит для сессии, затем его записи и куски ленты. */
  private step(run: Run, step: Step): void {
    if (step.conversation && step.conversation !== this.rec.sessionId) {
      this.rec.sessionId = step.conversation;
      this.rec.upto = undefined;
      // харнес ведёт другой свой разговор: источник копии к нему не относится — запуск до первого хода начнёт его пустым, а не копией снова
      this.rec.fork = undefined;
      // очистка: харнес начал свой разговор заново — разговор флота тот же, в нём отметка
      if (step.cleared && run.ready) this.record({ kind: "mark", what: "clear" });
      this.save();
    }
    // после отката разговор пошёл дальше: новая ветка — последняя, обрезать при запуске больше нечего
    if (this.rec.upto && step.moved) {
      this.rec.upto = undefined;
      this.save();
    }
    // ответ модели в основном разговоре: только такой ход двигает «закончила … назад», непрочитанное и зов человека
    if (step.answered) this.answered = true;
    if (step.ended) this.turnEnded();
    // первый ход нового харнеса взят: история переведённого разговора ушла в него вложением
    if (step.taken?.length && this.rec.history) {
      this.rec.history = undefined;
      this.save();
    }
    // ход взял сообщения: входящее встаёт записью перед ответом на него
    for (const id of step.taken ?? []) {
      const w = this.waiting.get(id);
      if (!w) continue;
      // сначала запись разговора, потом строка ввода: упавший между ними Host оставит сообщение в очереди, а не потеряет его
      this.record(w.rec);
      this.waiting.delete(id);
      this.k.disk.dropInput(this.rec.serial, id);
    }
    for (const { level, msg, ...fields } of step.lines) this.k.log[level](msg, { callsign: this.callsign, ...fields });
    for (const r of step.records) this.record(r);
    for (const l of step.live) this.tell(l);
    if (step.state) {
      run.seen = step.state;
      if (run.ready && !run.closing) this.setState(step.state);
    }
  }

  private turnEnded(): void {
    for (const f of this.turnEnds.splice(0)) f();
  }

  /** Дождаться конца хода: true — ход кончился или процесса больше нет, false — предел. */
  private turn(ms: number): Promise<boolean> {
    return waitOr(this.k.clock, new Promise<boolean>((r) => this.turnEnds.push(() => r(true))), ms, () => false);
  }

  /** Конец запуска. Наш close и уход Host ведут свою ветку сами. */
  private ended(run: Run, x: Exit): void {
    const { k, callsign } = this;
    if (this.run === run) this.run = null;
    this.wake();
    this.turnEnded();
    if (run.closing || k.shutting) return;
    if (x.os_stop) {
      k.log.info("session_os_stop", { callsign, stop: true, why: `остановка ОС: процесс ${this.harness} вышел, ${words(x)}` });
      this.setState("stopped");
      return;
    }
    k.log.warn("session_exited", { callsign, stop: true, why: `процесс ${this.harness} вышел, ${words(x)}` });
    k.meter.count("session.crash");
    // процесс не запустился, потому что папки сессии больше нет: вторая попытка ничего не даст — причина прямо в строке
    if (/no such file or directory|ENOENT|cannot find the path/i.test(words(x)) && !existsSync(this.rec.cwd)) {
      const why = `папки сессии нет: ${this.rec.cwd}`;
      k.log.error("session_failed", { callsign, why });
      this.falls = [];
      this.setState("failed", why);
      return;
    }
    this.falls.push(words(x));
    if (!run.ready && this.falls.length > 1) {
      const why = `второй сбой до готовности: ${this.falls.join(" · ")}`;
      k.log.error("session_failed", { callsign, why });
      this.falls = [];
      this.setState("failed", why);
      return;
    }
    k.meter.count("session.resume");
    quiet(this.launch("resume"));
  }

  // ───────────────────────── остановка ─────────────────────────

  /** Снять процесс ступенями с пределом: прерывание хода, закрытие ввода, «убей». */
  private async shut(run: Run, busy: boolean): Promise<void> {
    const { k, callsign } = this;
    const late = (why: string) => k.log.warn("stop_late", { callsign, stop: true, why });
    run.closing = true;
    this.wake();
    let killing = false;
    if (busy) {
      void run.wire.interrupt().catch(() => {});
      killing = !(await this.turn(STEP_MS));
      if (killing) late(`нет итога хода после прерывания за ${STEP_MS / 1000} с — kill`);
    }
    const gone = () => waitOr(k.clock, run.done.then(() => true), STEP_MS, () => false);
    if (!killing) {
      run.wire.close();
      killing = !(await gone());
      if (killing) late(`нет выхода процесса после закрытия ввода за ${STEP_MS / 1000} с — kill`);
    }
    if (!killing) return;
    (await run.hold).destroy();
    if (!(await gone())) throw new Error(`${callsign}: процесс не вышел и через ${STEP_MS / 1000} с после kill`);
    run.wire.close();
  }

  async stop(): Promise<void> {
    const run = this.run;
    if (!run && this.rec.stopped) return;
    this.rec.stopped = true;
    this.save();
    if (run) {
      const busy = isBusy(this.state);
      this.setState("stopping");
      await this.shut(run, busy);
    }
    // снятие закончено, когда посредник применил снимок без этой сессии; канала нет — снимок уйдёт первым делом при его открытии
    await this.k.settle(this.callsign);
    this.setState("stopped");
    this.k.log.info("stop", { callsign: this.callsign, stop: true });
  }

  /** Прервать идущий ход и дождаться его конца; false — не кончился за предел ступени. */
  async halt(): Promise<boolean> {
    const run = this.run;
    if (!run || !isBusy(this.state)) return true;
    const ended = this.turn(STEP_MS);
    void run.wire.interrupt().catch(() => {});
    return ended;
  }

  /** Дождаться, пока сессия перестанет быть занятой: конец хода и состояние «свободна»; false — предел. */
  async quiet(): Promise<boolean> {
    if (!isBusy(this.state)) return true;
    if (!(await this.turn(RESTART_MS))) return false;
    await this.calm(STEP_MS);
    return true;
  }

  /** Разговор переходит на другой харнес (документ уже называет его провайдера): прежний процесс снят вызывающим, новый харнес начинает
   *  свой разговор — история идёт вложением в его первый ход. Разговор флота тот же: в нём отметка «открыт историей». */
  async adopt(history: string, was: string, by: string): Promise<void> {
    const rec = this.rec;
    rec.sessionId = randomUUID();
    rec.fork = undefined;
    rec.upto = undefined;
    rec.history = history || undefined;
    this.save();
    this.record({ kind: "mark", what: "open", way: "history", harness: this.harness, was, by });
    if (!rec.stopped) await this.launch("spawn");
  }

  /** Снять процесс свободной сессии, не останавливая её: документ меняет харнес. */
  async unload(): Promise<void> {
    const run = this.run;
    if (!run) return;
    this.setState("starting");
    await this.shut(run, false);
  }

  /** Откат разговора до записи at включительно: процесс снимается и поднимается на том же разговоре — его обрезает харнес при запуске.
   *  Ход уже прерван halt(): итог хода пришёл, а состояние idle может прийти следующим сообщением — второго прерывания нет. */
  async rewind(at: string): Promise<void> {
    const run = this.run;
    this.rec.upto = at;
    this.save();
    // ждавшие сообщения были к разговору, которого больше нет
    this.inbox.length = 0;
    this.drop([...this.waiting.keys()]);
    if (run) await this.shut(run, false);
    await this.launch("resume");
  }

  /** Сообщение очереди ввода живым куском: зритель видит его, пока ход его не взял. */
  private queued(id: string, w: { at: number; rec: EngineRecord }): Live {
    const r = w.rec.kind === "in" ? w.rec : undefined;
    return { t: "queue", id, status: "queued", at: w.at, text: r?.text ?? "", ...(r?.from ? { from: r.from } : {}), ...(r?.tag ? { tag: r.tag } : {}), ...(r?.files ? { files: r.files } : {}), ...(r?.voice ? { voice: r.voice } : {}) };
  }

  /** Снять с очереди ввода то, что ход уже не возьмёт: записью оно не станет, зрителям — «снято». */
  private drop(ids: string[]): void {
    const gone = ids.filter((id) => this.waiting.has(id));
    for (const id of gone) {
      this.waiting.delete(id);
      this.k.disk.dropInput(this.rec.serial, id);
    }
    for (const id of gone) this.tell({ t: "queue", id, status: "cancelled" });
  }

  /** Откат записан в разговор: отметка «открыт до записи перед сообщением id» — чтение истории и лента записи после неё не показывают.
   *  Сообщения нет среди записей машины (разговор старше истории) — отметка ничего не скрывает. */
  rewound(id: string, by: string, text: string): void {
    const at = this.rec.talk ? this.k.talk.find(this.rec.talk, id) : undefined;
    if (at === undefined) this.k.log.warn("rewind_mark", { callsign: this.callsign, why: `сообщения ${id} нет среди записей разговора на машине: история покажет и ушедшее` });
    this.record({ kind: "mark", what: "open", upto: at === undefined ? (this.rec.seq ?? 0) : at - 1, harness: this.harness, way: "own", by, text });
  }

  /** Запись разговора: ядро ставит ей разговор, следующее место, время и позывной, дописывает в файл разговора журнала машины и отдаёт модулям.
   *  Место сохраняется в записи сессии тем же шагом базы, что указатель на запись. Сессии, которой в списке ядра нет, запись не достаётся — как в save. */
  record(r: EngineRecord): void {
    const rec = this.rec;
    if (!rec.talk) {
      rec.talk = `t-${randomUUID()}`;
      rec.seq = 0;
    }
    rec.seq = (rec.seq ?? 0) + 1;
    // у ответа модели — проект сессии и аккаунт, которым ушёл вызов: по ним считается расход
    if (r.kind === "out" && this.calls.length) {
      const [first] = this.calls;
      this.account = first && this.calls.every((a) => a === first) ? first : undefined;
      this.calls = [];
    }
    const own = r.kind === "out" ? { ...(rec.spec.project ? { project: rec.spec.project } : {}), ...(this.account ? { account: this.account } : {}) } : {};
    // вложения результата инструмента — файлами: картинки и текст длиннее предела; в записи остаются имя, хэш, размер и начало текста
    const kept = r.kind === "tool" ? {
      ...(r.pics?.length ? { pics: r.pics.map((p) => ({ name: p.name, ...this.k.talk.blob(Buffer.from(p.data, "base64")) })) } : { pics: undefined }),
      ...(r.text.length > TEXT_MAX ? { text: r.text.slice(0, TEXT_MAX), more: { name: "output.txt", ...this.k.talk.blob(Buffer.from(r.text)) } } : {}),
    } : {};
    const full = { ...r, ...own, ...kept, talk: rec.talk, seq: rec.seq, at: this.k.clock.now(), session: this.callsign } as TalkRecord;
    this.k.talk.append(full, this.k.sessions.get(this.callsign) === this ? rec : undefined);
    this.k.each(this, "on.record", (mod, view) => mod.on?.record?.(view, full));
  }

  /** Канал с посредником оборвался: итог вызова мог потеряться — аккаунт следующего ответа не назван. */
  torn(): void {
    this.calls.push(null);
  }

  /** Живой кусок ленты сессии — модулям: от движка и от ядра одной дорогой. */
  tell(l: Live): void {
    // повтор запроса к провайдеру — в счётчики машины
    if (l.t === "note" && l.what === "retry") this.k.meter.count("provider.retry");
    this.k.each(this, "on.live", (mod, view) => mod.on?.live?.(view, l));
  }

  async start(): Promise<void> {
    if (this.run || this.state === "starting") return;
    this.rec.stopped = false;
    this.falls = [];
    await this.launch("resume");
  }

  /** Дождаться, пока сессия перестанет быть занятой: true — дождались, false — предел. */
  private calm(ms: number): Promise<boolean> {
    const free = new Promise<boolean>((resolve) => {
      const check = () => (isBusy(this.state) ? this.changed.push(check) : resolve(true));
      check();
    });
    return waitOr(this.k.clock, free, ms, () => false);
  }

  /** Перезапуск процесса после хода: новый документ или новый SDK вступают в силу. */
  async restart(): Promise<void> {
    const run = this.run;
    if (!run) return this.state === "starting" ? undefined : this.start();
    this.restarts++;
    if (isBusy(this.state)) {
      if (!(await this.turn(RESTART_MS))) {
        this.k.log.warn("restart_late", { callsign: this.callsign, why: `ход не кончился за ${RESTART_MS / 3_600_000} ч — перезапуск отменён` });
        return;
      }
      // итог хода процесс шлёт раньше состояния «свободна», а конец хода записывается по состоянию: строка сессии, непрочитанное, зов человека.
      // Процесс, закрытый сразу после итога, состояния уже не назовёт — ждём его; не назвал за предел — перезапуск идёт как есть
      await this.calm(STEP_MS);
    }
    if (this.run !== run || run.closing) return;
    this.k.log.info("restart", { callsign: this.callsign });
    await this.shut(run, false);
    await this.launch("resume");
  }

  async remove(): Promise<void> {
    await this.stop();
    this.k.forget(this);
  }
}

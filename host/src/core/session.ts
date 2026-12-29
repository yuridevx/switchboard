import { randomUUID } from "node:crypto";
// Сессия: один разговор и его процесс у держателя. Всё, что меняет состояние сессии, — событие её очереди: запросы (запуск, остановка, удаление,
// «снять и поднять», правка записи, «после хода») и события процесса (части запуска собраны, готов, состояние, конец хода, вышел, предел по часам).
// Обработчик берёт события по одному: по таблице TABLE меняет состояние, пишет строку сессии и запускает не больше одного действия над
// процессом — поднять или снять. Конец действия — событие в ту же очередь; принимается оно только от своего запуска.
// Харнеса сессия не знает: процесс ведёт движок (engine/engine.ts), сюда приходят его шаги — записи, куски ленты и что они значат для сессии.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { awake, CALL_REPLY, CLAUDE, fleetTool, GIST, type Halt, haltFields, holdSent, isBusy, isReady, isUp, modelName, RAM, READ_MS, Refusal, ROOM, say, TEXT_MAX, transcript, unsecret, visible, type EngineRecord, type Live, type SessionRow, type SessionState, type Spec, type SpecEdit, type TalkRecord } from "@sb/protocol";
import { cutOf, goes, HIDDEN, KILLED, loneAfter, twice, wrote } from "./broken.ts";
import { Boundary } from "./boundary.ts";
import { waitOr } from "./clock.ts";
import { type InputOpts, type Module, type NotYet, type SessionApi } from "./contract.ts";
import { formed, Unable, whenOf, type CallMethod, type Engine, type Input, type Launch, type Launching, type Order, type Step, type Tuning, type Wire } from "./engine/engine.ts";
import { Events } from "./events.ts";
import { type Exit, type Group, type Hold, LOCKED } from "./holders.ts";
import { Inputs } from "./inputs.ts";
import type { Kernel } from "./kernel.ts";
import { type After, begun, type CoreRecord, type Old, recordOf, type Seen, type Task, type Turn, uncarried, type Waiting, unseen } from "./store.ts";

const INIT_MS = 60_000; // предел готовности процесса: как initializeTimeoutMs у startup() SDK — у query() своего предела нет
const STEP_MS = 30_000;
const GB = 2 ** 30;
/** предел ожидания «после хода»: считается от времени постановки операции */
const AFTER_MS = 6 * 3_600_000;
/** Сколько прежняя модель пишет суть перед сменой: замер 22 дек. — 7–14 с. */
const GIST_MS = 120_000;
/** предел запроса, который ждёт своего перехода: все ступени снятия и запас */
const MOVE_MS = 4 * STEP_MS;

/** Имя вложения с историей разговора: одно на сессию. */
const HISTORY = "history";
/** Фаза запуска — одна в каждый миг: build — части собираются, процесса ещё нет; open — процесс поднимается; ready — работает. Процесс снимаем
 *  мы: turn — прерван ход, close — закрыт ввод, kill — «убей». drop — «убей» без просьбы: не ответил на начало, движок отказал, поток шагов
 *  сломался; его выход — сбой, а не остановка. */
type Phase = "build" | "open" | "ready" | "turn" | "close" | "kill" | "drop";
/** Процесс снимаем мы: его выхода ждут. */
const lowered = ({ phase }: Run) => phase === "turn" || phase === "close" || phase === "kill";
/** Процесс поднимается или работает: его никто не снимает. */
const steady = ({ phase }: Run) => phase === "open" || phase === "ready";
/** Один запуск — от просьбы до выхода процесса; события принимаются только от нынешнего. wire и held — процесс у движка и его держатель: есть
 *  у каждой фазы после build; seen — состояние от харнеса, пришедшее до готовности; joined — подхвачен с идущим ходом; print — отпечаток
 *  набора этого запуска; why — слова движка, отказавшего запуску; handed — номера сообщений, которые движок этого запуска взял из очереди
 *  ввода: второй раз ему они не отдаются, пока он не вернул их сам; у команды, снятой при отдаче, — она сама. */
type Run = { kind: Launch; phase: Phase; /** чего ждёт сборка запуска */ does?: string; wire?: Wire; held?: Hold; handed: Map<string, Waiting | undefined>; read?: Promise<void>; seen?: SessionState; joined?: boolean; print?: string; why?: string; /** процесс снимает сама машина: почему */ cut?: string; /** снимается сбоем сессии: причина */ fatal?: string };
/** Кусок вывода держателя и сколько записей он уже дал. Новое соединение считает заново: пришедший повторно кусок даёт те же номера. */
type Unit = { run: Run; start: number; seq: number; i: number };
/** Столько ходов подряд разговор не влез в окно и не сжался — сессия останавливается: каждая побудка слала бы его целиком заново. */
const UNFIT_MAX = 2;
/** Кто держит ввод: каждый отпускает только своё. */
type Holder = "rewind" | "move" | "away";
/** Запуск сессии, собранный из вкладов модулей: общее для харнесов и вклады в форме опций Claude Code. print — отпечаток набора:
 *  вклады модулей, которые процессу на ходу не сменить (окружение, серверы инструментов, настройки, прокси). */
export type Parts = { launch: Launching; options: Record<string, unknown>; conflicts: string[]; print: string; /** вклад просит подождать: до его done это не набор */ wait?: NotYet };

/** Событие очереди сессии. no и yes — исход тому, кто его положил: отказ таблицы словом или «обработано». */
/** Причина запуска процесса — закрытый список, поле строки журнала launch: open — сессия открыта; asked — попросили (запуск после
 *  остановки, откат, перевод на другой харнес), by — кто; died — процесс вышел сам; boot — подъём при старте Host без живого процесса;
 *  dropped — процесс снят Host (держатель не принят, поток шагов сломан, запуск молчит до предела); attach — подключение к пережившему
 *  процессу, не новый процесс. Отказал запуску сам харнес — died: живого процесса не было */
export type Cause = { why: "open" | "asked" | "died" | "boot" | "dropped" | "attach"; by?: string };
type Renewal = "spawn" | "resume";
/** Правка записи перед новым процессом; ответ — как его поднимать, когда это решает сама правка. */
type Patch = () => Renewal | void;
/** Поля записи, которые правка перед новым процессом меняет, а несостоявшаяся — возвращает разом. */
const MEMO = ["spec", "cwd", "sessionId", "ran", "old", "view", "open", "fork", "upto", "replaced"] as const;
export type Memo = Pick<CoreRecord, (typeof MEMO)[number]>;
type Ev = (
  | { t: "start"; kind?: Launch; parts?: Parts; cause: Cause }
  | { t: "stop"; halt: Halt }
  | { t: "remove"; by: string }
  /** снять процесс и поднять на записи после правки: перезапуск, откат, перевод на другой харнес */
  | { t: "renew"; kind: Renewal; patch?: Patch; back?: boolean; cause: Cause }
  /** правка записи сессии */
  | { t: "edit"; fn: () => unknown; sync: boolean }
  /** операция «после хода» */
  | { t: "defer"; op: Omit<After, "at"> }
  | { t: "built"; run: Run; parts: Parts; start: Launch }
  | { t: "unbuilt"; run: Run; why: string }
  | { t: "ready"; run: Run }
  | { t: "unready"; run: Run; why: string }
  | { t: "state"; run: Run; state: SessionState }
  /** fatal — после этого хода сессию вести нельзя: причина */
  | { t: "ended"; run: Run; fatal?: string }
  | { t: "exit"; run: Run; x: Exit }
  /** фаза запуска не кончилась за свой предел */
  | { t: "stuck"; run: Run; phase: Phase }
  | { t: "late"; what: "calm" | "told" | "after" | "brief" }
) & { no?: (e: Refusal) => void; yes?: () => void };

type Handler = "want" | "renew" | "patch" | "edit" | "defer" | "built" | "unbuilt" | "ready" | "unready" | "named" | "ended" | "exited" | "stuck" | "late";
/** Правка называет модель. */
const named = (patch: SpecEdit = {}): boolean => patch.key !== undefined || patch.model !== undefined;
/** Отложенная смена словами: на что меняем. */
export const moveWords = ({ key, model, cwd }: SpecEdit = {}): string => [key ? `перевод на ${key}` : model ? `смена модели на ${model}` : "", cwd ? `переход в папку ${cwd}` : ""].filter(Boolean).join(" и ");
/** Что ждёт нового процесса помимо правок настроек: набор запуска новой сборки Host, версия движка и сама просьба о перезапуске. */
export const WAITS = { build: "build", sdk: "sdk", restart: "restart" } as const;
/** в любом состоянии: желаемое записывается всегда, правка записи и пределы часов — тоже */
const ANY = { start: "want", stop: "want", remove: "want", edit: "edit", defer: "defer", stuck: "stuck", late: "late" } as const;
/** пока процесс есть */
const PROC = { state: "named", ended: "ended", exit: "exited" } as const;
const LIVE = { ...ANY, ...PROC, renew: "renew" } as const;
/** Таблица переходов: состояние × событие → обработчик. Пары вне таблицы — отказ словом bad_state и строка журнала.
 *  starting — процесс поднимается (или прежний снимается перед подъёмом: перезапуск, откат, перевод); stopping — снимается по остановке. */
const TABLE: Record<SessionState, Partial<Record<Ev["t"], Handler>>> = {
  stopped: { ...ANY, renew: "patch" },
  failed: { ...ANY, renew: "patch" },
  starting: { ...LIVE, built: "built", unbuilt: "unbuilt", ready: "ready", unready: "unready" },
  idle: LIVE,
  busy: LIVE,
  waiting: LIVE,
  stopping: { ...ANY, ...PROC, ready: "ready", unready: "unready" },
};
const words = (x: Exit) => (x.code === null && !x.signal && x.stderr ? `не запустился: ${x.stderr}` : `код ${x.code}${x.signal ? `, сигнал ${x.signal}` : ""}${x.stderr ? `: ${x.stderr}` : ""}`);

/** Обещание, чей отказ вызывающий может не ждать: ошибка уже в журнале или идёт своей веткой. */
export function quiet<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

/** Сессия открыта, а её процесс до готовности не дошёл: сессия есть в списке и поднимается сама (один повтор) — отказ называет её. */
export class OpenFailed extends Refusal {
  readonly session: Session;
  constructor(why: string, session: Session) {
    super("open_failed", why);
    this.session = session;
  }
}

/** Харнес этого не умеет: отказ со словами причины — одно место на все движки. Причину называет запись движка (Engine.able) либо он сам
 *  на ходу (Unable): метод по имени, функция, пропавшая из его программы. */
const unable = (why: string) => new Refusal("not_supported", why);
async function able<T>(run: () => Promise<T> | T): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw e instanceof Unable ? unable(e.message) : e;
  }
}

export class Session {
  /** запись: правит её только сама сессия, прочие читают её как rec */
  private readonly own: CoreRecord;
  state: SessionState;
  private k: Kernel;
  private run: Run | null = null;
  /** причина идущего или ближайшего запуска: её называет тот, кто запуск начал */
  private cause: Cause = { why: "boot" };
  private get tasks(): Task[] {
    return this.own.tasks ?? [];
  }
  /** Ход начался. Зовут его два события: процесс занялся и модель отвечает либо взяла сообщение, а хода нет (его начал сам процесс — итогом
   *  фоновой работы, не назвав «свободна» между ходами). «Ответила» — о новом ходе; операция «после хода» ждёт его конца. */
  private turn(): Turn {
    const { own: rec } = this;
    rec.answered = undefined;
    this.events.disarm("told");
    this.events.disarm("calm");
    return (rec.turn = { ...(this.asking ? { service: true } : {}), ...(this.ordered ? { order: true } : {}) });
  }
  /** Ход прерывают: кто и почему — в его запись; оттуда это берут конец хода и журнал. Чужое «сейчас», что ждёт его конца, уходит обычными словами. */
  private halted(turn: Turn, h: Halt): void {
    this.edit(() => (turn.stopped = h));
    for (const [id, w] of this.waiting) if (w.alone !== undefined) this.waiting.edit(id, { alone: undefined });
  }
  /** Счёт идущих работ — в запись. Появилась первая или кончила последняя — строка журнала: по ней история флота знает, что у сессии
   *  после конца хода идёт фон. */
  private work(tasks: Task[]): void {
    const had = this.tasks.length > 0;
    this.own.tasks = tasks.length ? tasks : undefined;
    if (had === tasks.length > 0) return;
    this.k.log.info("tasks", { callsign: this.callsign, kind: tasks.length ? "began" : "ended" });
    this.sync();
  }
  /** процесс у движка: пока части запуска собираются, его нет */
  private get wire(): Wire | undefined {
    return this.run?.wire;
  }
  /** сколько раз сессию поднимали: по счёту запрос узнаёт, что подъём начат ради него */
  launches = 0;
  /** исход идущего запуска — запросу, который его ждёт: готов или отказ с причиной. Сбой процесса — отказ, а не ошибка: за ошибку отвечал бы модуль,
   *  который просил */
  private rising: { over: boolean; done: Promise<void>; ok(): void; fail(why: string): void } | null = null;
  private readonly events: Events<Ev>;
  /** кто придержал ввод процессу: откат — пока прерывает ход и возвращает файлы, смена харнеса — пока прежняя модель пишет суть и пока
   *  встаёт новая: пришедшее за это время — уже ей */
  private holds = new Set<Holder>();
  /** отложенная смена сработала и ещё идёт: следующая просьба ждёт её конца */
  private changing = false;
  /** просьба о сути, которую прежняя модель ещё не взяла: придержанный ввод её пропускает */
  private asking: string | undefined;
  /** процессу отдан приказ — сжать, очистить: занятость, которую он начнёт, — не ход модели, пока она не ответила */
  private ordered = false;
  /** сообщения «сейчас», чьё прерывание хода ещё идёт: отдаются после него */
  private cutting = new Set<string>();
  private wake = () => {};
  /** как поднят нынешний процесс; у поднимающегося — как его поднимают: названо до события «стартует» */
  launched: Launch | undefined;
  /** в последнем ходе модель ответила: только такой ход двигает «закончила … назад», непрочитанное и зов человека */
  get answered(): boolean {
    return !!this.own.answered;
  }
  /** сбои подряд без готовности: счёт в памяти — смена Host его обнуляет, наше снятие сбоем не считается */
  private falls: string[] = [];
  /** обрывов связи подряд: после прошлого подключения процесс ещё ничего не сказал */
  private cutoffs = 0;
  /** Запись до правки, с которой поднимается процесс (смена харнеса, откат): не встал — она возвращается. Живёт до готовности, остановки
   *  или следующей такой правки. */
  private undo: Memo | null = null;
  /** Почему прежний процесс, возможно, жив: новый встаёт только после его снятия — у разговора один процесс. */
  private loose: string | undefined;
  private sent = "";
  /** номера сообщений, положенных во ввод: их запись ведёт ядро, эхо процесса записью не становится */
  private said: Set<string>;
  /** очередь ввода по порядку приёма — строки базы, целиком: принятое лежит в них, пока ход его не взял (команда — пока не отдана).
   *  Записью входящее становится, когда ход его взял, — в том числе при новом Host */
  private readonly waiting: Inputs;
  /** аккаунт ответа модели. calls — итоги удачных вызовов с прошлой записи ответа: аккаунт каждого; null — канал с посредником рвался,
   *  итог мог потеряться. account — аккаунт, доказуемо связанный с идущим ответом: итоги между двумя записями ответа назвали один и тот же */
  private calls: Array<string | null> = [];
  private account: string | undefined;
  /** разговор открыт с прошлым: откуда — до первого запуска процесса */
  private past: { talk: string; upto?: number } | undefined;
  /** сессию переносят: здесь её отпустили либо она открыта и ещё не поднялась. Её сбой и остановка — не уход: она продолжит на одной из двух машин */
  moving: boolean;
  /** посредник применяет снимок без этой сессии: её процесса больше нет. Остановка и удаление не закончены, пока он не ответил */
  private gone: Promise<void> = Promise.resolve();
  private views = new Map<Module, SessionApi>();
  private readonly boundary: Boundary;
  /** кусок вывода держателя, шаг которого сейчас разбирается: по нему узнаётся запись куска, пришедшего повторно */
  private unit: Unit | undefined;
  /** последний кусок этого соединения: следующий его шаг продолжает счёт записей, а не начинает заново */
  private last: Unit | undefined;

  constructor(k: Kernel, rec: CoreRecord) {
    this.k = k;
    this.own = rec;
    // сбой переживает старт Host: сессию со сбоем поднимает просьба, а не старт
    this.state = rec.stopped ? "stopped" : rec.state === "failed" ? "failed" : "starting";
    // отпущенную знает её запись: Host могли обновить раньше, чем новая машина попросит её убрать
    this.moving = !!rec.stopped && rec.halt?.why === "move";
    this.events = new Events(k.clock, (ev) => this.handle(ev));
    this.boundary = new Boundary(k.disk, rec.serial);
    this.waiting = new Inputs(k.disk, rec.serial);
    this.said = new Set(this.waiting.keys());
    // просьбы «после хода» пережили подмену Host — и их пределы
    this.wishes(rec.after);
  }

  get rec(): Seen<CoreRecord> {
    return this.own;
  }

  get callsign(): string {
    return this.own.callsign;
  }

  /** Сессия — в списке ядра: ещё не убрана и уже заведена. */
  private get listed(): boolean {
    return this.k.sessions.get(this.callsign) === this;
  }

  /** Запись сессии — одной строкой в базу. Сессии, которой в списке ядра уже нет или ещё нет, запись не достаётся: убранная не воскресает. */
  save(): void {
    if (this.listed) this.k.disk.saveRecord(this.own);
  }

  /** Движок, который ведёт харнес этой сессии. */
  private get engine(): Engine {
    return this.k.engine(this.own.spec);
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
          return self.own.serial;
        },
        get spec() {
          return self.own.spec;
        },
        get harness() {
          return self.harness;
        },
        get state() {
          return self.state;
        },
        get info() {
          const { sessionId, cwd, by, openerSerial, turn } = self.own;
          return { sessionId, cwd, by, openerSerial, ...(self.past ? { past: self.past } : {}), ...(self.own.seq ? { talk: self.own.talk } : {}), seq: self.own.seq ?? 0, queue: [...self.waiting].filter(([id, w]) => self.ours(id, w) && !w.opts?.attach).length, tasks: self.tasks, launch: self.launched, ...(self.own.upto || self.own.replaced ? { cut: true as const } : {}), answered: self.answered, turnEnd: self.engine.able.turnEnd, ...(turn?.service ? { service: true as const } : {}), ...(begun(turn) ? { turn } : {}), ...(self.own.broken ? { broken: self.own.broken } : {}), ...(self.own.error ? { error: self.own.error } : {}), ...(self.departed ? { stopped: self.departed } : {}), ...(self.own.after?.remove?.by === self.callsign ? { leaving: true as const } : {}) };
        },
        input: (c, o) => void self.input(c, o),
        sdk: (name, ...args) => self.call(name, args),
        compact: async () => void (await self.act("compact", [])),
        store: <T>() => self.k.disk.section<T>(m.name, self.own.serial),
        sync: () => self.sync(),
        retitle: (title) => {
          if (title !== self.own.title) self.edit(() => (self.own.title = title));
        },
        tail: (seq) => (seq >= (self.own.seq ?? 0) ? [] : self.own.talk ? self.k.talk.after(self.own.talk, seq) : null),
        stay: () => self.stay(),
        queue: () => self.letters(),
        got: (id) => self.got(id),
        cancel: (id) => self.unsay(id),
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
    return this.own.spec.title ?? this.own.title;
  }

  /** Строка сессии в картине: поля ядра и вклады модулей. */
  row(): SessionRow {
    const { serial, callsign, spec, by, openerSerial, since, last, error } = this.own;
    const title = this.title;
    // что ждёт нового процесса: ключи правок и подмены Host; просьба о перезапуске, пока она ждёт тишины. Смена, которая ждёт, — своим полем
    const { after, waits } = this.own, to = after?.move?.patch;
    const later = [...(waits ?? []), ...(after?.restart ? [WAITS.restart] : [])];
    // чего харнес не умеет — из записи движка; перезапуск до движка не доходит: его ведёт ядро
    const unable = Object.entries(this.engine.able.acts).filter(([method, can]) => can !== true && method in CALL_REPLY);
    return {
      serial, callsign, state: this.state, spec, by, ...(openerSerial ? { openerSerial } : {}), since, ...(last ? { last } : {}), ...(this.own.fresh ? { fresh: true as const } : {}), ...(title ? { title } : {}), ...(error && this.state === "failed" ? { error } : {}),
      // ключи документа, чья правка ждёт «после хода»: их знает отложенная операция записи
      ...(later.length ? { later } : {}), ...(to && (to.cwd || named(to)) ? { next: { key: to.key ?? spec.key ?? CLAUDE, model: to.model ?? spec.model ?? "", ...(to.cwd ? { cwd: to.cwd } : {}) } } : {}),
      ...(this.state === "idle" && this.tasks.length ? { background: true as const } : {}),
      ...(this.state === "starting" && this.run?.does ? { doing: this.run.does } : {}),
      ...(unable.length ? { unable: Object.fromEntries(unable) as Record<string, string> } : {}),
      // остановлена: кем и почему
      ...(this.own.halt && (this.state === "stopped" || this.state === "stopping") ? { halt: this.own.halt } : {}),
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
    if (!this.listed) return;
    const r = this.row();
    const text = JSON.stringify(r);
    if (text === this.sent) return;
    this.sent = text;
    this.k.send({ type: "session.state", callsign: this.callsign, row: r });
  }

  // ───────────────────────── очередь событий ─────────────────────────

  private handle(ev: Ev): void {
    // конец действия принимается только от своего запуска: запоздалое событие снятого запуска — не событие
    if ("run" in ev && ev.run !== this.run) return void ev.yes?.();
    const name = TABLE[this.state][ev.t];
    if (!name) {
      const why = `${this.callsign}: событие ${ev.t} в состоянии ${this.state} — вне таблицы переходов`;
      this.k.log.warn("session_event", { callsign: this.callsign, word: "bad_state", why });
      return void ev.no?.(new Refusal("bad_state", why));
    }
    try {
      (this.on[name] as (e: Ev) => void)(ev);
    } catch (e) {
      // ошибка обработчика очередь не останавливает: причина — в журнал, сессия остаётся в том состоянии, до которого дошла
      this.k.log.error("session_event", { callsign: this.callsign, word: "module_failed", why: `событие ${ev.t}: ${(e as Error).message}`, stack: (e as Error).stack });
      return void ev.no?.(new Refusal("module_failed", (e as Error).message));
    }
    ev.yes?.();
  }

  /** Событие запроса: обещание исполнится, когда обработчик его разобрал; пара вне таблицы — отказ словом. */
  private ask(ev: Ev): Promise<void> {
    return new Promise((yes, no) => this.events.post({ ...ev, yes, no }));
  }

  /** Чего хотят от сессии: работает, остановлена или убрать. Лежит в записи: новый Host начинает с него. */
  private get want(): "run" | "stop" | "remove" {
    return this.own.remove !== undefined ? "remove" : this.own.stopped ? "stop" : "run";
  }

  /** Чем сессия ушла из работы. */
  private get departed(): string | undefined {
    if (this.moving) return undefined;
    if (this.state === "failed") return `сессия упала: ${this.own.error ?? "причина не названа"}`;
    return this.state !== "stopped" || this.want === "run" ? undefined : this.want === "remove" ? "сессия убрана" : "сессия остановлена";
  }

  private readonly on: Record<Handler, (ev: any) => void> = {
    /** Запрос записывает желаемое; действие над процессом — одно: поднять или снять. */
    want: (ev: Extract<Ev, { t: "start" | "stop" | "remove" }>) => {
      const { own: rec, run } = this;
      if (ev.t === "start") {
        // сессию, которую убирают, не запускают
        if (rec.remove !== undefined) return;
        rec.stopped = false;
        rec.halt = undefined;
        // запустить просили: дальше решает просивший. Подключение и загрузка — не просьба
        if (ev.cause.why === "asked") rec.lone = undefined;
        this.save();
        // запуск уже идёт; процесс, который снимают по остановке, после его выхода поднимется снова
        if (run && this.state !== "stopping") return;
        this.cause = ev.cause;
        if (run) return this.rise("resume");
        this.falls = [];
        return this.raise(ev.kind ?? "resume", ev.parts);
      }
      this.undo = null;
      if (ev.t === "stop") (rec.stopped = true), (rec.halt = ev.halt);
      else {
        rec.remove = ev.by;
        rec.halt = { why: "remove", by: ev.by };
        // сессию убирают: ждавшие перевод или перезапуск исполнять не на ком
        this.wishes(undefined);
      }
      this.save();
      if (run) this.lower(run, "stopping");
      else this.rest();
    },

    /** Снять процесс и поднять на записи после правки. Процесс уже снимается или запуск собирается — он пойдёт с новой записи. */
    renew: (ev: Extract<Ev, { t: "renew" }>) => {
      const was = this.memo(), kind = ev.patch?.() || ev.kind;
      this.undo = ev.patch && !ev.back ? was : null;
      this.save();
      if (!this.run) return;
      this.cause = ev.cause;
      this.lower(this.run, kind);
    },

    /** Правка записи без процесса: новый запуск возьмёт её сам. */
    patch: (ev: Extract<Ev, { t: "renew" }>) => {
      ev.patch?.();
      this.save();
      this.sync();
    },

    edit: (ev: Extract<Ev, { t: "edit" }>) => {
      ev.fn();
      this.save();
      if (ev.sync) this.sync();
    },

    /** Просьба «после хода» — своим полем: чужих не стирает, повторная заменяет прежнюю; папка и модель, названные порознь, ждут вместе. Сессия уже свободна — срабатывает сразу. */
    defer: ({ op }: Extract<Ev, { t: "defer" }>) => {
      const { run, own: { after: was } } = this;
      // процесс уже снимается или запуск собирается: новый процесс возьмёт новую запись сам — второй перезапуск не нужен. Причина запуска прежняя
      if (op.restart && run && !steady(run)) return void (run.phase === "build" && this.raise("resume"));
      // новый выбор вместо ждущего: о чём прежнюю модель уже просили, второй раз не просят
      const held = was?.move, given = op.move?.patch;
      const move = op.move && { ...(held?.prior ? { prior: held.prior } : {}), ...op.move, patch: named(given) ? { ...(held?.patch.cwd ? { cwd: held.patch.cwd } : {}), ...given } : { ...held?.patch, ...given } };
      // сессия просит убрать себя, а о том же уже просили: просьба остаётся за тем, кто просил, — своё сессия может и снять
      const remove = op.remove?.by === this.callsign ? (was?.remove ?? op.remove) : op.remove;
      // перезапуск — тот же, и срок ждущего он не двигает
      this.wishes({ ...was, ...op, ...(remove ? { remove } : {}), ...(move ? { move } : {}), ...(was?.restart ? { restart: was.restart } : {}), at: op.restart && was ? was.at : this.k.clock.now() });
      this.save();
      this.sync();
      this.due();
    },

    /** Части запуска собраны: процесс поднимается — или к пережившему подмену Host идёт подключение. */
    built: (ev: Extract<Ev, { t: "built" }>) => {
      const { k, own: rec } = this, { run, parts, start } = ev, { kind } = run;
      if (k.shutting) return this.yielded();
      if (parts.conflicts.length) {
        const why = parts.conflicts.join("; ");
        this.unrun();
        if (this.undone(why)) return;
        this.rising?.fail(why);
        return this.fail(why);
      }
      // применённый набор запуска — в запись: с ним сверяется желаемый при подключении нового Host и правке документа
      if (kind !== "attach") {
        rec.sdk = k.version;
        rec.applied = parts.print;
        // новый процесс взял нынешний набор и версию: ждать больше нечего
        rec.waits = undefined;
        this.wishes({ ...rec.after, restart: undefined });
        rec.fresh = undefined;
        // фоновые работы — прежнего процесса: он ушёл, пока Host не было, и об их конце уже никто не скажет
        this.work([]);
      }
      this.past = undefined;
      this.save();
      this.launched = start;
      // ms — сколько запуск занял цикл событий Host: всё это время он не обслуживал сокеты
      const began = performance.now();
      const cause = this.cause;
      const launched = () => k.log.info("launch", { callsign: this.callsign, start, ...cause, sdk: rec.sdk, sessionId: rec.sessionId, ms: Math.round(performance.now() - began) });
      Object.assign(run, { phase: "open", print: parts.print, joined: kind === "attach" && !!rec.state && isBusy(rec.state) } satisfies Partial<Run>);
      // процесс харнеса у держателя: команду называет движок; процесс, переживший подмену Host, не поднимается заново — к нему подключаются
      const onHold = (o: { command: string; args: string[]; cwd?: string; env: Record<string, string | undefined> }) => {
        const h = kind === "attach" ? k.holders.attach(rec.serial, this.boundary.at) : k.holders.spawn({ id: rec.serial, program: { name: this.engine.harness, version: this.engine.version }, command: o.command, args: o.args, cwd: o.cwd, env: o.env, ram: this.ram });
        run.held = h;
        // предел памяти — новому процессу, как только держатель назвал себя; подхваченный живёт с тем, с каким рождён
        if (kind !== "attach") void h.hello.then(() => this.run === run && this.confine());
        // выход — от держателя, дочитать остаток — не дольше ступени
        void h.exited.then(async (x) => (await waitOr(k.clock, run.read ?? Promise.resolve(), STEP_MS, () => undefined), this.events.post({ t: "exit", run, x, yes: () => this.exitSaved(run, x) })));
        return h;
      };
      const since = kind === "attach" ? k.holders.records().find((x) => x.id === rec.serial)?.file?.start : undefined;
      if (kind !== "attach") this.boundary.fresh();
      const kept = this.boundary.kept(since), memory = since === undefined ? [] : this.boundary.parts(since);
      try {
        run.wire = this.engine.start({
          id: rec.sessionId, cwd: rec.cwd, ...(rec.ran ? { ran: rec.ran } : {}), start, ...(rec.fork ? { fork: rec.fork } : {}), ...(rec.upto ? { upto: rec.upto } : {}), ...(this.title ? { title: this.title } : {}),
          ...(run.joined ? { busy: true } : {}),
          ...parts.launch, callsign: this.callsign, serial: rec.serial, options: parts.options, input: this.stream(run), stepInput: () => this.stepInput(run), mark: (id, seq) => this.given(run, id, seq), answer: (unit, seq) => void (run.held?.greet && this.listed && this.boundary.answer(run.held.greet.start, unit, seq)), answered: (unit) => this.boundary.answered(run.held?.greet, unit), ...(kept ? { kept: kept.keep } : {}), ...(memory.length ? { parts: memory } : {}), hold: onHold, sent: (id) => this.said.has(id), now: () => k.clock.now(),
        });
      } catch (e) {
        // процесса нет и не будет — та же ветка сбоя: файла харнеса нет на машине, запуск бросает сразу
        run.held?.destroy();
        this.unrun();
        launched();
        return this.crashed({ code: null, signal: null, stderr: (e as Error).message });
      }
      launched();
      const { wire, held } = run as Required<Run>;
      run.read = (async () => {
        try {
          for await (const step of wire.steps) this.step(run, step);
        } catch (e) {
          // поток сломался раньше процесса: чистый перезапуск через выход; причина — в журнал, иначе виден только выход. Процесс уже вышел или
          // связь с ним оборвалась — это и сломало поток: дальше ведёт событие выхода
          if (this.run !== run || !steady(run) || held.exitCode !== null) return;
          k.log.warn("steps_failed", { callsign: this.callsign, why: (e as Error)?.message ?? String(e), stack: (e as Error)?.stack });
          run.cut = `поток его сообщений сломался: ${(e as Error)?.message ?? String(e)}`;
          this.down(run, "drop");
        }
      })();
      this.timed(run);
      void wire.ready().then((ok) => (ok ? "" : "движок отказал запуску"), (e: Error) => e.message).then(async (why) => {
        if (why) return this.events.post({ t: "unready", run, why });
        // готовность — после приветствия держателя: по нему судится очередь ввода. Движок, которому при подключении к живому процессу
        // ждать нечего, называет себя готовым раньше, чем держатель ответил; держатель вышел — запуск кончит его выход
        await Promise.race([held.hello, held.exited]);
        // держатель вышел, не поприветствовав: готовности нет — запуск кончит событие его выхода
        if (held.greet) this.events.post({ t: "ready", run });
      });
    },

    /** Части запуска не собраны (память разговора не прочитана): обычный сбой запуска этой сессии. */
    unbuilt: (ev: Extract<Ev, { t: "unbuilt" }>) => {
      if (this.k.shutting) return this.yielded();
      this.unrun();
      this.rising?.fail(`${this.callsign}: ${ev.why}`);
      this.crashed({ code: null, signal: null, stderr: ev.why });
    },

    ready: () => {
      const run = this.run!;
      // остановка или предел готовности успели раньше: процесс уже снимается
      if (run.phase !== "open") return;
      const { own: rec, k } = this;
      this.events.disarm("stage");
      run.phase = "ready";
      this.falls = [];
      this.undo = null;
      // подключение к живому папки не называет: у разговора, начатого прежней сборкой, она — папка сессии
      rec.ran = run.kind === "attach" ? (rec.ran ?? rec.cwd) : rec.cwd;
      // разговор продолжил новый харнес: отметка — когда он встал, раньше первого взятого им сообщения
      const { open } = rec;
      if (open) {
        rec.open = undefined;
        this.record({ kind: "mark", what: "open", way: "history", harness: this.harness, ...open });
      }
      this.judge(run);
      // свободная сессия, и процесс ничего с собой не унёс: говорить не о чем, разве что о переезде
      if (rec.broken && !rec.broken.moved && !rec.broken.human && !goes(rec.broken)) rec.broken = undefined;
      this.rising?.ok();
      const next = run.seen ?? (run.joined ? rec.state! : "idle");
      // ход шёл при прежнем Host и кончился, пока новый поднимался: его конец уже разобран из буфера держателя. Конец хода — переход
      // «занята → свободна»: по нему пишутся время ответа и непрочитанное; ответила ли модель, шаги уже сказали
      if (run.joined && this.state === "starting" && !isBusy(next)) {
        this.setState("busy");
      }
      this.setState(next);
      // сказано; не продолжает — смерть процесса, пока сессия ждёт человека, не второй сбой подряд
      if (rec.broken) this.edit(() => (rec.broken = goes(rec.broken!) ? { ...rec.broken!, told: true } : undefined));
      // набор запуска или версия движка у пережившего процесса не те, что собрал бы новый Host: процесс работает на прежних — что ждёт
      // нового процесса, стоит в записи сессии; перезапуска нет
      if (run.kind === "attach") {
        const mine: string[] = [WAITS.build, WAITS.sdk];
        // правки настроек, которые ждали нового процесса у прежнего Host, ждут и дальше
        const waits = [...(rec.waits ?? []).filter((x) => !mine.includes(x)), ...(rec.applied !== run.print ? [WAITS.build] : []), ...(rec.sdk !== k.version ? [WAITS.sdk] : [])];
        if (waits.join() !== (rec.waits ?? []).join()) {
          rec.waits = waits.length ? waits : undefined;
          this.save();
          this.sync();
        }
      }
      if (this.want !== "run") this.lower(run, "stopping");
    },

    /** Движок отказал запуску: процесс снимается — его выход ведёт ветку сбоя. */
    unready: ({ run, why }: Extract<Ev, { t: "unready" }>) => {
      if (run.phase !== "open") return;
      run.why = run.cut = why;
      // процесс уже вышел — от этого движок и отказал: дальше ведёт событие выхода
      if (run.held!.exitCode === null) this.down(run, "drop");
    },

    /** Харнес назвал состояние: до готовности оно запоминается, у снимаемого процесса строку не меняет. */
    named: (ev: Extract<Ev, { t: "state" }>) => {
      const run = this.run!;
      run.seen = ev.state;
      if (run.phase === "ready") this.setState(ev.state);
    },

    ended: ({ fatal }: Extract<Ev, { t: "ended" }>) => {
      const run = this.run!;
      if (this.own.turn || this.own.broken) {
        this.own.turn = undefined;
        // ход, прерванный отпусканием на другую машину, продолжат там
        if (!this.moving) this.own.broken = undefined;
        this.save();
      }
      // ход прерван перед снятием: дальше — закрытие ввода
      if (run.phase === "turn") return this.down(run, "close");
      if (fatal && run.phase === "ready") return (run.fatal = fatal), this.down(run, "close");
      // итог хода процесс шлёт раньше состояния «свободна», а конец хода записывается по состоянию: строка сессии, непрочитанное, зов человека.
      // Операция «после хода» ждёт его; не назвал за ступень и нового хода не начал — срабатывает как есть
      if (this.own.after && isBusy(this.state)) this.events.arm("calm", STEP_MS, { t: "late", what: "calm" });
    },

    /** Процесс вышел. Наше снятие — по желаемому: остановлена, убрана или поднять снова; иначе — остановка ОС или сбой. */
    exited: (ev: Extract<Ev, { t: "exit" }>) => {
      const run = this.run!;
      this.loose = ev.x.lost && "выхода прежнего процесса не видно, а нужен новый";
      // связь оборвалась, а держатель с процессом, возможно, живы: к нему подключаются, как после смены Host, — ход, работы и вопросы целы.
      // Держателя нет — подключение кончится выходом, и дальше обычная ветка «процесс умер». Туда же ведёт второй обрыв подряд: связь рвётся сразу,
      // процесса через неё не вести
      if (ev.x.lost && !ev.x.word && run.phase === "ready" && this.want === "run" && !this.k.shutting && ++this.cutoffs < 2) {
        this.k.log.warn("holder_lost", { callsign: this.callsign, why: `${ev.x.stderr} — подключаюсь снова` });
        this.cause = { why: "attach" };
        return this.raise("attach");
      }
      // работа кончилась, а модель её итога ещё не взяла: итог ушёл вместе с процессом
      const works = this.tasks.length + (this.events.armed("told") ? 1 : 0);
      this.left(run);
      if (this.k.shutting) return this.yielded();
      // держатель снял группу умершего целиком; назвал оставшихся — они живут рядом с новым процессом, и это видно
      if (!lowered(run) && ev.x.left) this.k.log.warn("left", { callsign: this.callsign, left: ev.x.left, why: `процесс умер, а в его группе ОС осталось процессов: ${ev.x.left} — живут рядом с новым` });
      // харнес сам отказал запуску (why): живого процесса не было, снимать было нечего — это «вышел сам». Отказал в подключении — снят живой
      if (!lowered(run)) return this.crashed({ ...ev.x, stderr: ev.x.stderr || (run.why ?? "") }, run.phase === "drop" && (!run.why || run.kind === "attach"), works, run.phase === "drop" ? run.cut : undefined);
      // Способ запуска задан при переходе в starting: перевод начинает новый разговор, откат продолжает прежний.
      if (this.want === "run") return run.fatal ? this.fail(run.fatal) : this.raise(this.launched!);
      // держатель назвал процессы, оставшиеся в группе ОС. После «убей» группа снята целиком действием системы: остались — сессия не
      // «остановлена» и не убрана, её память и строки на месте, чинит агент. После обычного выхода это потомки, ушедшие из группы процессов
      // программы (рабочий процесс сервера инструментов в своём сеансе ОС): держатель их только считает, и сбоем это не является
      if (ev.x.left && run.phase === "kill") return this.fail(`процесс снят, а в его группе ОС осталось процессов: ${ev.x.left}${this.want === "remove" ? " — сессия не убрана" : ""}`);
      if (ev.x.left) this.k.log.info("left", { callsign: this.callsign, left: ev.x.left, why: "процесс вышел сам, а в его группе ОС остались отделённые потомки — живут дальше" });
      this.rest();
    },

    /** Фаза не кончилась за предел: дальше — «убей». Не вышел и после него — жив процесс или нет, неизвестно: рядом ничего не поднимается,
     *  дальше решает агент. */
    stuck: ({ run, phase }: Extract<Ev, { t: "stuck" }>) => {
      if (run.phase !== phase) return;
      const { k: { log }, callsign } = this, secs = STEP_MS / 1000;
      if (phase === "kill" || phase === "drop") {
        const why = `процесс не вышел и через ${secs} с после kill`;
        this.loose = why;
        this.left(run);
        this.rising?.fail(`${callsign}: ${why}`);
        return this.fail(why);
      }
      if (phase === "open") log.error("initialize_late", { callsign, why: `процесс не ответил на initialize за ${INIT_MS / 1000} с — kill` }), (run.cut = `не ответил на initialize за ${INIT_MS / 1000} с`);
      else log.warn("stop_late", { callsign, stop: true, by: `@${this.k.machine}`, why: `${phase === "turn" ? "нет итога хода после прерывания" : "нет выхода процесса после закрытия ввода"} за ${secs} с — kill` });
      this.down(run, phase === "open" ? "drop" : "kill");
    },

    late: (ev: Extract<Ev, { t: "late" }>) => {
      const { k, callsign, own: rec } = this;
      if (ev.what === "after") {
        const { after: a } = rec, what = [a?.remove && "удаление после хода", a?.move && moveWords(a.move.patch), a?.restart && "перезапуск"].filter(Boolean);
        k.log.warn(what.length === 1 && a?.restart ? "restart_late" : "after_late", { callsign, why: `${this.tasks.length ? "фоновые работы не кончили" : "ход не кончился"} за ${AFTER_MS / 3_600_000} ч — отменено: ${what.join(", ")}` });
        this.wishes(undefined);
        this.save();
        this.wake();
        return this.sync();
      }
      // за ступень процесс сам взял следующее сообщение — идёт новый ход: операция ждёт его конца, а не закрывает ввод посреди него
      // «свободна» после итога хода так и не названа, нового хода нет: операция срабатывает как есть — когда вышли обе ступени
      const asIs = () => void (rec.after && !rec.turn && !this.tasks.length && !this.events.armed("told") && !this.events.armed("calm") && this.fire());
      if (ev.what === "told") return this.state === "idle" ? this.due() : asIs();
      if (ev.what === "calm") return asIs();
      k.log.warn("gist_late", { callsign, why: `суть разговора не дописана за ${GIST_MS / 1000} с — смена идёт без неё` });
      void this.wire?.interrupt().catch(() => {});
    },
  };

  // ───────────────────────── действия над процессом ─────────────────────────

  /** Есть ли у харнеса память этого разговора. Предел вышел — это «не знаю», а не «памяти нет»: идём, как просили; разговор без памяти харнес
   *  откажется продолжать сам, словом. */
  async remembers(): Promise<boolean> {
    const has = await waitOr<boolean | undefined>(this.k.clock, this.engine.has(this.own.sessionId), STEP_MS, () => undefined);
    if (has === undefined) this.k.log.warn("memory_check_late", { callsign: this.callsign, why: `проверка памяти разговора не ответила за ${STEP_MS / 1000} с — считаю, что она есть` });
    return has !== false;
  }

  /** Как начать разговор — одно правило на любой запуск: своя память есть, и место её не откачено, — продолжить её и дать записи после места;
   *  нет — новый разговор харнеса и вид с начала. Место не отмечено — память дошла до последней записи, давать нечего. past — записи вида:
   *  текст из них строит show, когда известно окно модели. История не ответила — запуск отказывает словом, а не встаёт пустым. */
  private async plan(run: Run): Promise<{ start: Launch; past?: TalkRecord[] }> {
    const { k, own: rec } = this, { kind } = run;
    if (kind === "attach") return { start: kind };
    let start = kind;
    if (kind === "resume" && !(await this.remembers())) start = rec.fork ? "fork" : "spawn";
    const pending = unseen(rec) ? rec.view : undefined;
    const after = start === "spawn" ? 0 : start === "resume" ? pending?.after : undefined;
    if (after === undefined) return { start };
    const { records, stale } = rec.talk && (rec.seq ?? 0) > after ? await k.past(rec.talk, { after, ...(pending?.upto !== undefined ? { upto: pending.upto } : {}) }) : { records: [], stale: false };
    // запуск вытеснен, пока читалась история: запись правит тот, кто вытеснил
    if (this.run !== run) return { start: kind };
    if (stale) start = "spawn";
    const past = records.some((r) => r.kind !== "mark") ? records : undefined;
    // память прежнего номера откачена или пропала — номер новый; у номера, под который память ещё только заводится, пропадать нечему
    if (start === "spawn" && kind === "resume" && pending?.after !== 0 && (past || stale)) {
      const said = records.findLast((r) => r.kind === "out" && !!r.harness), was = said?.kind === "out" ? said.harness : undefined;
      if (!pending) rec.open = { ...(was && was !== this.harness ? { was } : {}), by: this.cause.by ?? this.callsign };
      this.turnTo(randomUUID());
    }
    rec.view = past && { after: start === "spawn" ? 0 : after, ...(pending?.upto !== undefined ? { upto: pending.upto } : {}) };
    this.save();
    return { start, ...(past ? { past } : {}) };
  }

  /** Вид разговора — вложением в очередь ввода: модель возьмёт его с первым сообщением. room — окно модели: знаков в виде не больше, чем в нём
   *  токенов, и не больше, чем донесёт харнес. Он у запуска один: прежний, которого модель не взяла, с очереди снят. */
  private show(past?: TalkRecord[], room?: number): void {
    const { own: rec } = this;
    this.unremember();
    if (!past) return;
    const v = transcript(past, Math.min(room ?? ROOM, this.engine.room ?? Infinity), (path) => existsSync(join(rec.cwd, path)), rec.view!.after > 0 ? this.harness : undefined);
    if (v.text) this.input(v.text, { attach: HISTORY });
    else rec.view = undefined;
    if (rec.open && !v.gist && v.of) rec.open = { ...rec.open, carried: { records: v.records, of: v.of } };
    this.save();
  }

  /** Сессия поднимается: способ подъёма назван до события «стартует» — модуль видит его в этом событии. */
  private rise(kind: Launch): void {
    // подключение не вышло, процесс нужен новый: «стартует» — событие другого смысла, прежний ход и его работы кончились
    const again = this.launched === "attach" && kind !== "attach";
    this.launched = kind;
    this.setState("starting", undefined, again);
  }

  /** Поднять процесс: части запуска собираются вне очереди, их готовность — событие. */
  private raise(kind: Launch, given?: Parts): void {
    const run: Run = (this.run = { kind, phase: "build", handed: new Map() });
    this.launches++;
    // новый процесс встаёт на движке ключа сессии — и части запуска, и способ собирает уже он
    // запуск, вытеснивший собираемый, продолжает его обещание: кто ждал прежний — открытие, запуск — получает исход нового
    if (!this.rising || this.rising.over) {
      const rising = { over: false, done: Promise.resolve(), ok: () => {}, fail: (_why: string) => {} };
      rising.done = new Promise<void>((res, rej) => ((rising.ok = () => ((rising.over = true), res())), (rising.fail = (why) => ((rising.over = true), rej(new Refusal("open_failed", why))))));
      rising.done.catch(() => {});
      this.rising = rising;
    }
    this.rise(kind);
    // процесс запускается только после ответа посредника на снимок с этой сессией: иначе её первый вызов дверь не узнает.
    // Процесс, переживший подмену Host, уже идёт: его сессию называет снимок при открытии канала
    const known = async (parts: Parts): Promise<void> => {
      if (kind === "attach" || parts.conflicts.length || this.run !== run) return;
      await this.k.onProxy(() => this.k.snapshot()).catch((e: Error & { why?: string }) => { throw new Error(`посредник не принял сессию: ${e.why ?? e.message}`); });
    };
    // способ раньше частей: он выбирает номер разговора харнеса, а части запуска его читают
    const talk = this.own.sessionId;
    const build = async (): Promise<[Parts, Launch]> => {
      if (kind !== "attach" && this.loose) {
        if (!(await this.k.clear(this.own.serial, this.loose))) throw new Error("прежний процесс не снят — рядом с ним новый не поднимается");
        this.loose = undefined;
      }
      const { start, past } = await this.plan(run);
      let parts = given && this.own.sessionId === talk ? given : await this.k.parts(this);
      while (parts.wait && this.run === run) {
        const { does, done } = parts.wait;
        const show = (now?: string) => ((run.does = now), this.sync());
        show(does);
        // просивший столько не простоит: чего запуск ждёт и чем кончил, говорит строка сессии. Перенос ждёт исхода: не встала здесь —
        // прежняя машина запустит свою
        if (!this.moving) this.rising?.ok();
        const why = await Promise.race([done.then(() => "", say), this.k.stopped]);
        show();
        // запуск отменён, пока ждал: набор ему не нужен
        if (this.run !== run) break;
        // Host уходит: процесс поднимет новый
        if (why === null) throw new Refusal("shutting_down");
        parts = why ? { ...parts, wait: undefined, conflicts: [why] } : await this.k.parts(this);
      }
      if (kind !== "attach" && this.run === run) this.show(past, parts.launch.window);
      await known(parts);
      await this.k.turn();
      return [parts, start];
    };
    build().then(
      ([parts, start]) => this.events.post({ t: "built", run, parts, start }),
      (e: Error) => this.events.post({ t: "unbuilt", run, why: e.message }),
    );
  }

  /** Сборка запуска кончилась без процесса или отменена: её события больше не принимаются. */
  private unrun(): void {
    this.run = null;
  }

  /** Host уходит: процесс поднимет новый — желаемое в записи. Кто ждал запуск, узнаёт об этом сразу: его просьбы ждёт остановка. */
  private yielded(): void {
    this.unrun();
    this.rising?.fail(`${this.callsign}: Host останавливается — процесс поднимет новый`);
  }

  /** Снять запуск. to — остановка или способ следующего запуска. Процесса ещё нет — сборка отменена или начата заново. Процесс уже снимается —
   *  меняется только желаемое. Работающий снимается ступенями; который ещё не готов — сразу: предел готовности не ждётся. */
  private lower(run: Run, to: "stopping" | Renewal): void {
    const stop = to === "stopping", was = run.phase;
    if (was === "build" && !stop) return this.raise(to);
    // процесс жив, а Host к нему ещё не подключился: снимет его готовность
    if (was === "build" && run.kind === "attach") return;
    // ход прерывает только остановка: перезапуск, откат и перевод приходят, когда ход кончился или уже прерван запросом
    const next = lowered(run) ? undefined : was !== "ready" ? "kill" : stop && this.own.turn ? "turn" : "close";
    // остановка отменяет запуск; «снять и поднять» — нет: кто ждал прежний запуск, получит исход нового
    if (stop && next === "kill") this.rising?.fail(`${this.callsign}: запуск отменён: сессию остановили`);
    if (was === "build") return this.unrun(), this.rest();
    if (next) run.phase = next;
    this.wake();
    if (stop) this.setState(to);
    else this.rise(to);
    if (next) this.down(run, next);
  }

  /** Ступень снятия и её предел: прервать ход, закрыть ввод, «убей» держателю. Конец ступени — событие: конец хода или выход. */
  private down(run: Run, phase: "turn" | "close" | "kill" | "drop"): void {
    run.phase = phase;
    if (phase === "turn") void run.wire!.interrupt().catch(() => {});
    else if (phase === "close") run.wire!.close();
    else run.held!.destroy();
    this.events.arm("stage", STEP_MS, { t: "stuck", run, phase });
  }

  /** Запуск кончился: процесса у сессии нет. */
  private left(run: Run): void {
    if (this.run === run) this.unrun();
    // процесс ушёл — его работ нет, и зритель узнаёт о каждой; Host останавливается — процесс живёт дальше, и счёт остаётся новому Host
    if (!this.k.shutting) for (const { id } of this.tasks) this.tell({ t: "task", id, end: "gone" });
    this.events.disarm("told");
    this.events.disarm("brief");
    this.events.disarm("stage");
    this.ordered = false;
    this.wake();
  }

  /** Процесса нет, и желаемое — не «работает»: сессия остановлена или убрана. */
  private rest(): void {
    if (this.state !== "stopped") {
      this.setState("stopped");
      this.k.log.info("stop", { callsign: this.callsign, ...haltFields(this.own.halt!) });
    }
    if (this.own.remove === undefined || !this.listed) return;
    // и у той, что стояла: очередь ждала запуска, а его уже не будет. У отпущенной на другую машину очередь уехала, и разговор пишет уже та
    if (!this.moving) this.lose(this.messages(), "сессию убрали");
    this.k.forget(this);
  }

  /** Процесс вышел не по нашему снятию — или не поднялся. */
  private crashed(x: Exit, dropped = false, works = 0, /** процесс сняла сама машина: почему */ cut?: string): void {
    const { k, callsign } = this;
    this.rising?.fail(`${callsign}: процесс вышел до initialize — ${words(x)}`);
    if (this.want !== "run") return this.rest();
    if (x.os_stop) {
      // желаемое остаётся «работает»: после перезагрузки машины сессия поднимется сама; до следующего старта Host запуск не начинается
      const halt = (this.own.halt = { why: "system", by: `@${k.machine}` } satisfies Halt);
      k.log.info("session_os_stop", { callsign, ...haltFields(halt), exit: words(x) });
      this.breaks("остановка ОС", works);
      return this.setState("stopped");
    }
    // сессии и человеку — чем кончился процесс, словами; код, сигнал и хвост вывода остаются в журнале
    const how = cut ? `снят машиной: ${cut}` : x.signal === "SIGKILL" ? KILLED : words(x.code === null && !x.signal ? x : { ...x, stderr: "" });
    // оборван идущий ход — о смерти процесса скажет его конец: второй строки в ленте не нужно
    k.log[begun(this.own.turn) ? "info" : "warn"]("session_exited", { callsign, stop: true, by: `@${k.machine}`, why: `процесс ${this.harness} вышел: ${how}`, exit: words(x) });
    k.meter.count("session.crash");
    if (this.undone(words(x))) return;
    this.falls.push(words(x));
    // вторая попытка ничего не даст: папки сессии больше нет; процесс жив у другого держателя, а записи о нём нет — подключиться не к чему, второй
    // рядом не встал; либо вторая уже была
    const end = /no such file or directory|ENOENT|cannot find the path/i.test(words(x)) && !existsSync(this.own.cwd) ? `папки сессии нет: ${this.own.cwd}`
      : x.word === LOCKED ? HIDDEN : this.falls.length > 1 ? `второй сбой до готовности: ${this.falls.join(" · ")}` : "";
    if (end) return (this.falls = []), this.fail(end);
    // отданной вести процесс не пережил: она пошла бы по кругу
    const unheard = !!this.own.broken?.told, first = this.breaks(how, works);
    if (this.own.broken!.again || (unheard && !this.own.broken!.human)) return this.fail(this.twiceWords(first, how));
    k.meter.count("session.resume");
    // процесс снял или снимет Host: держатель отказал, связь с ним потеряна, поток шагов сломан; иначе он вышел сам
    this.cause = { why: this.loose || dropped ? "dropped" : "died" };
    this.raise("resume");
  }

  /** Процесс умирает не по просьбе: что он оборвал, скажут новому, а оборвал продолжение — решит человек. Умер, не начав хода, — остаётся
   *  сказанное о прежнем. Ответ — чем кончился прежний процесс, если о нём ещё не сказано. */
  private breaks(why: string, works?: number): string | undefined {
    const { own: rec } = this, was = rec.broken;
    if ([...this.waiting.values()].some(wrote)) rec.lone = undefined;
    const b = cutOf(rec, why, works), again = !!was?.again || twice(rec, b);
    rec.broken = { ...(was && (again || !(was.told && b.turn)) ? was : b), ...(again ? { again: true as const } : {}) };
    return was?.why;
  }

  private twiceWords(first: string | undefined, now: string): string {
    const b = this.own.broken!;
    return `${b.turn ? "ход оборвался" : "фоновые работы оборвались"} второй раз подряд: ${[...new Set([first, now])].filter(Boolean).join(" · ")}`;
  }

  /** Поля записи, какие они сейчас: с ними правка отменяется. */
  memo(): Memo {
    return Object.fromEntries(MEMO.map((f) => [f, this.own[f]])) as unknown as Memo;
  }

  /** Правка не состоялась: поля записи — прежние. */
  restore(memo: Memo): void {
    Object.assign(this.own, memo);
  }

  /** Процесс на новой записи не встал: запись — прежняя, сессия идёт дальше на своей памяти, модели и очереди. false — возвращать нечего.
   *  Строку журнала человек видит в ленте: первыми — слова о том, чего не вышло и на чём сессия осталась, причина машины — за ними. */
  private undone(why: string): boolean {
    if (!this.undo) return false;
    const { spec: next, cwd } = this.own, { spec: back, cwd: home } = this.undo, name = (x: Spec) => (x.model ? modelName(x.model) : (x.key ?? "модели по умолчанию"));
    const what = next.key !== back.key || next.model !== back.model ? `Смена модели на ${name(next)} не вышла, сессия осталась на ${name(back)}` : cwd !== home ? `Переход в папку ${next.cwd} не вышел, сессия осталась в ${back.cwd}` : "Новый процесс не поднялся, сессия продолжает на прежней памяти";
    this.restore(this.undo);
    this.undo = null;
    this.falls = [];
    this.save();
    this.sync();
    this.k.log.warn("undone", { callsign: this.callsign, why: `${what}. Причина: ${why}` });
    this.rising?.fail(`${this.callsign}: ${why}`);
    this.raise("resume");
    return true;
  }

  // ───────────────────────── «после хода» ─────────────────────────

  /** Процесс можно снять, ничего не оборвав: ход кончен, фоновых работ нет и модель ответила на их итог — или процесса уже нет. */
  get free(): boolean {
    return (this.state === "idle" && !this.tasks.length && !this.events.armed("told")) || this.state === "stopped" || this.state === "failed";
  }

  /** Что не даёт компьютеру под сессией уснуть, словами; ничего — null. Остановленную и упавшую поднимает просьба: ждать на компьютере им нечего. */
  get occupied(): string | null {
    if (!isUp(this.state)) return null;
    if (!this.free) return "идёт ход или фоновая работа";
    if ([...this.waiting.values()].some((w) => !w.opts?.attach)) return "во вводе ждёт сообщение";
    return awake(this.row(), this.k.clock.now()) ? "ждёт сброса лимита или часа непрерывного режима" : null;
  }

  /** Сессия не занята — отложенная операция срабатывает: на конце хода, при подключении к уже свободному процессу, на остановке и сбое. */
  private due(): void {
    if (this.free) this.fire();
  }

  /** Ждущие просьбы — какими они стали — и их пределы: срок ожидания и срок сути, которую пишет прежняя модель. */
  private wishes(next: Partial<After> | undefined): void {
    const after = next?.at !== undefined && (next.remove || next.move || next.restart) ? (next as After) : undefined;
    const limit = (what: "after" | "brief", ms: number, on: unknown) => (after && on ? this.events.arm(what, after.at + ms - this.k.clock.now(), { t: "late", what }) : this.events.disarm(what));
    this.own.after = after;
    limit("after", AFTER_MS, true);
    limit("brief", GIST_MS, after?.move?.prior === "gist");
    if (!after) this.events.disarm("calm");
  }

  /** Одна просьба за раз: убрать, сменить, перезапустить. Остальные ждут её конца. */
  private fire(): void {
    const { after } = this.own;
    // идёт откат или смена: прерванный откатом ход — ещё не тишина, а новый процесс снял бы его посреди возврата файлов. Отпустит ввод — просьба сработает
    if (!after || this.holds.has("rewind") || this.changing) return;
    const { remove } = after, move = !remove && !!after.move;
    if (remove && !this.leaves) return;
    this.changing = move || !!remove;
    // с этого места ввод — новой модели: и сообщения, и приказы; уходящей — ждёт, уйдёт ли она
    if (remove || (move && (this.moves(after.move!.patch) || after.move!.patch.cwd))) this.pause("move", true);
    // просьба убрать стоит, пока сессия не ушла: Host, сменившийся в этот миг, исполнит её сам
    if (!remove) this.wishes(move ? { ...after, move: undefined } : undefined);
    this.save();
    this.sync();
    // убрать и перевести — дело запросов ядра: проверка окна, хозяева ключей. Чем бы ни кончилось, ввод отпускается здесь; убранной отпускать нечего
    if (move || remove) return void quiet(this.k.core.after(this, after).then((says) => {
      this.changing = false;
      if (this.listed) this.pause("move", false);
      says?.();
    }));
    // процесса нет: новый запуск возьмёт новый набор сам
    if (this.live) this.events.post({ t: "renew", kind: "resume", cause: { why: "asked", ...after.restart } });
  }

  /** Сессию нельзя вести: причина — в журнал и в состояние; процесс не запускается. */
  fail(why: string): void {
    this.k.log.error("session_failed", { callsign: this.callsign, why });
    this.setState("failed", why);
  }

  private setState(state: SessionState, error?: string, again = false): void {
    if (this.state === state && !again) return;
    const was = this.state;
    this.state = state;
    // подключение к живому процессу его состояния не меняет: идёт ли ход, подключение узнаёт из записи
    if (state !== "starting" || this.launched !== "attach") this.own.state = state;
    this.own.error = state === "failed" ? error : undefined;
    // принятое и не взятое ждёт следующего процесса: отправителю сказано «принято», а остановленную запускают снова. Уходит оно только с убранной
    // сессией. Команды Host харнесу — сжать, очистить — были о прежнем процессе. Что стало с отданным процессу, который не вышел по просьбе, судит следующий запуск
    const down = state === "stopped" || state === "failed", waits = state === "stopped" && !this.own.stopped && this.own.remove === undefined;
    if (down && (this.moving || this.own.stopped)) this.regain();
    if (down && !waits && !this.moving) this.drop([...this.waiting].flatMap(([id, w]) => (w.cmd ? [id] : [])));
    // процесса больше нет — посредник перестаёт пускать секрет сессии: снимок без неё
    if (state === "stopped" || state === "failed") this.gone = this.k.settle(this.callsign);
    if (state === "failed") this.k.roots.fell(this);
    // подключение к пережившему процессу ход не обрывает
    if (down || (state === "starting" && this.launched !== "attach")) this.endless();
    if (down && !waits && !this.moving) this.own.broken = undefined;
    // «закончила … назад» двигает только ход, где модель ответила
    if (state === "idle" && isBusy(was) && this.answered) this.own.last = this.k.clock.now();
    // ход, подхваченный у прежнего Host, не новый: он назван в записи
    if (isBusy(state) && !isBusy(was) && !this.own.turn && !(was === "starting" && this.run?.joined)) this.turn();
    // приказ харнес исполнил, итога хода не назвав
    if (state === "idle") (this.own.turn = undefined), (this.ordered = false);
    // «свободна» названа: ступень ожидания её после итога хода больше не нужна
    if (state === "idle") this.events.disarm("calm");
    // перенесённая сессия встала: дальше она как все
    if (state === "idle" || isBusy(state)) this.moving = false;
    this.save();
    this.k.each(this, "on.state", (mod, view) => mod.on?.state?.(view, state, was));
    this.sync();
    this.due();
    // свободному процессу идёт ввод «после хода»
    this.wake();
  }

  /** Дождаться, пока сессия выйдет из starting: у запуска свои пределы — готовности и ступеней снятия, но до него он ждёт посредника. false — не вышла за ms. */
  settled(ms?: number): Promise<boolean> {
    return this.events.when(() => this.state !== "starting", ms);
  }

  // ───────────────────────── ввод и вызовы харнеса ─────────────────────────

  /** Ввод — строкой в базу, целиком и до ответа отправителю: с этого места его ведёт очередь ввода, память Host источником не служит. */
  input(content: unknown, o: InputOpts & { /** приказ харнесу: его кладёт только ядро (act) */ order?: Order } = {}): string {
    // поля записи разговора процессу не идут: кто сказал и его слова без служебной обёртки, тег входящего, файлы, голос
    const { from, words, tag, files, voice, uuid, cut, ...opts } = o;
    // номер сообщения есть у каждого ввода: по нему эхо процесса не становится второй записью
    const id = uuid ?? randomUUID();
    this.said.add(id);
    const text = typeof words === "string" ? words : typeof content === "string" ? content : "";
    // вложение — текст в контекст: ни реплика, ни команда; ход его возьмёт вместе с сообщением или на границе шага
    const quiet = opts.attach !== undefined;
    if (quiet && typeof content !== "string") throw new Error(`${this.callsign}: вложение ${opts.attach} — не текст`);
    // метка стенда и пустой ввод — не реплики; файл без слов — реплика; вложение с отправителем — письмо
    const rec: EngineRecord | undefined = (text || files?.length) && (!quiet || from !== undefined) ? { kind: "in", id, ...(from ? { from } : {}), text, ...(tag ? { tag } : {}), ...(files?.length ? { files } : {}), ...(voice ? { voice } : {}) } : undefined;
    // сообщение, чей номер назвал отправитель, ждёт, пока ход его возьмёт: до того оно в очереди ввода и его можно отменить.
    // Ввод без названного номера — команда Host самому харнесу: записью становится сразу, зрителю в очереди не видна
    if (rec && !uuid) this.record(rec);
    const { wire } = this, now = o.priority === "now" && !quiet && !!wire && isBusy(this.state), { turn } = this.own;
    // чужое «сейчас» уходит своими словами, пока ход прервало только оно и такие же
    const alone = now && turn && cut !== undefined && (!turn.stopped || [...this.waiting.values()].some((x) => x.alone !== undefined)) ? cut : undefined;
    if (now && turn) {
      const h: Halt = { why: opts.order === "clear" ? "clear" : "message", by: from ?? `@${this.k.machine}` };
      // первого, кто прервал, следующий не перебивает
      if (alone === undefined) this.halted(turn, turn.stopped ?? h);
      else if (!turn.stopped) this.edit(() => (turn.stopped = h));
    }
    const w: Waiting = { at: this.k.clock.now(), content, opts, ...(alone === undefined ? {} : { alone }), ...(quiet ? (rec ? { letter: rec } : {}) : uuid ? (rec ? { rec } : {}) : { cmd: true }) };
    this.waiting.set(id, w);
    if (recordOf(w)) this.tell(this.queued(id, w));
    // «сейчас» прерывает идущий ход и берётся сразу. Процесс сам идущую команду ради такого сообщения не снимает — берёт его
    // на границе шага, а прерывание после него уже не действует: поэтому сначала прерывание, потом сообщение.
    // Прерывание не ответило за ступень — сообщение отдаётся как есть
    if (now) {
      this.cutting.add(id);
      void waitOr(this.k.clock, wire.interrupt().catch(() => {}), STEP_MS, () => undefined).then(() => (this.cutting.delete(id), this.wake()));
    } else this.wake();
    return id;
  }

  /** Сообщение ещё у ядра: процессу не отдано — ни движку этого запуска, ни держателю. */
  private ours(id: string, w: Waiting): boolean {
    return !w.given && !this.run?.handed.has(id);
  }

  /** Ввод процессу придержан: его держат руками либо прежняя модель пишет суть — пришедшее за это время новой. */
  private get held(): boolean {
    return this.holds.size > 0 || this.own.after?.move?.prior === "gist";
  }

  /** Единый отбор из очереди для потока и запроса на шаге: отложенное не мешает обычным сообщениям за ним. Пока процесс занят приказом Host — сжатием,
   *  очисткой, — вложения ждут: ушедшее с приказом осталось бы в прежнем контексте, а новому его дали бы второй раз. */
  private available(): [string, Waiting][] {
    // ход кончается, и смена модели уже ждёт его конца: приказ, отданный сейчас, ушёл бы вместе с прежним процессом. Берёт его тот, кто останется
    // после смены, а с ним — и всё, что пришло после приказа
    if (this.own.after?.move && isBusy(this.state) && [...this.waiting.values()].some((w) => w.opts?.order)) return [];
    return [...this.waiting].filter(([id, w]) => (!this.held || id === this.asking) && this.ours(id, w) && w.content !== undefined && !this.cutting.has(id) && !(w.opts?.attach && (this.ordered || this.own.turn?.order) && isBusy(this.state)) && (w.opts?.priority !== "later" || this.state === "idle"));
  }

  private stepInput(run: Run): Input[] {
    if (this.run !== run || run.phase !== "ready" || !isBusy(this.state)) return [];
    return this.available().map(([id, w]) => this.forEngine(id, w));
  }

  private forEngine(id: string, w: Waiting): Input {
    if (w.opts?.order) this.ordered = true;
    return { ...w.opts, id, content: w.alone ?? w.content, ...(w.carry?.length ? { carry: w.carry.map(({ name, text }) => ({ name, text })) } : {}) };
  }

  /** Ввод запуска: движок берёт по одному сообщению, и только пока запуск текущий и готов — харнес забирает сообщение и у мёртвого
   *  процесса, оно бы пропало. Отдаётся то, что ещё у ядра; «после хода» — только свободному процессу: до того оно ждёт в базе.
   *  Пока идёт откат (прерывание хода и возврат файлов), ввод не отдаётся: пришедшее сообщение начало бы ход поверх возврата.
   *  Вложение само не отдаётся: оно уходит с ближайшим сообщением — репликой, не командой харнесу и не пустым вводом, — перед его словами.
   *  Одно оно идёт только посреди хода и только харнесу, который берёт ввод на границе шага: свободную сессию вложение не будит. */
  private async *stream(run: Run): AsyncGenerator<Input> {
    while (this.run === run && steady(run)) {
      const free = run.phase === "ready" ? this.available() : [];
      // вложения — по времени прихода: снятое сообщение вернуло своё в конец очереди. Вид разговора — последним из них, прямо перед словами сообщения
      const quiet = free.filter(([, w]) => w.opts?.attach).sort(([, a], [, b]) => Number(a.opts!.attach === HISTORY) - Number(b.opts!.attach === HISTORY) || a.at - b.at);
      const next = free.find(([, w]) => !w.opts?.attach) ?? (this.engine.steps && isBusy(this.state) ? quiet[0] : undefined);
      if (!next) {
        await new Promise<void>((r) => (this.wake = r));
        continue;
      }
      const [id, w] = next;
      // вложения сливаются в строку сообщения одной операцией базы: дальше у них его судьба — отметка «отдаётся», суд после смены Host, «ход взял»
      if (w.rec && quiet.length) this.k.disk.tx(() => {
        for (const [aid] of quiet) this.waiting.delete(aid);
        this.waiting.edit(id, { carry: [...(w.carry ?? []), ...quiet.map(([aid, a]) => ({ id: aid, at: a.at, name: String(a.opts!.attach), text: String(a.content), ...(a.letter ? { letter: a.letter } : {}) }))] });
      });
      // команда снимается в момент отдачи: «ход взял» на неё не придёт
      if (w.cmd) this.waiting.delete(id);
      run.handed.set(id, w.cmd ? w : undefined);
      yield this.forEngine(id, w);
    }
  }

  /** Сообщения очереди ввода — всё, кроме вложений: их снимает откат и удаление сессии. Вложение — контекст следующего сообщения, а не
   *  просьба к процессу: его снимает ход или тот, кто положил. */
  messages(): string[] {
    return [...this.waiting].flatMap(([id, w]) => (w.opts?.attach ? [] : [id]));
  }

  /** Процесс снимают по просьбе: очередь — снова у ядра, и новое процессу не отдаётся. Отданное заранее он после прерванного хода взял бы новым ходом, и тот
   *  оборвался бы вместе с процессом. Не ответил за ступень или взял — как есть. */
  private async recall(): Promise<void> {
    this.pause("away", true);
    const given = [...this.waiting].filter(([id, w]) => !w.opts?.attach && !this.ours(id, w));
    await waitOr(this.k.clock, Promise.all(given.map(async ([id]) => {
      if ((await this.call("cancelAsyncMessage", [id]).catch(() => false)) === false || !this.waiting.has(id)) return;
      this.returned(id);
    })), STEP_MS, () => undefined);
  }

  /** Отданное процессу и не взятое снова у ядра, на своём месте очереди; команда, снятая при отдаче, встаёт в неё заново. */
  private returned(id: string): void {
    const cmd = this.run?.handed.get(id);
    this.run?.handed.delete(id);
    if (cmd) this.waiting.set(id, cmd);
    else if (this.waiting.has(id)) this.waiting.edit(id, { given: undefined });
    this.wake();
  }

  /** Процесс снят по просьбе и назвал всё, что взял: отданное ему и не взятое снова ничьё. */
  private regain(): void {
    for (const [id, w] of this.waiting) if (w.given) this.waiting.edit(id, { given: undefined });
  }

  /** Вид разговора, который ход ещё не взял, снят с очереди — и с сообщения, которое успело его подобрать. */
  private unremember(): void {
    for (const [id, w] of this.waiting) if (w.carry?.some((a) => a.name === HISTORY)) this.waiting.edit(id, { carry: w.carry.filter((a) => a.name !== HISTORY) });
    this.drop([...this.waiting].flatMap(([id, w]) => (w.opts?.attach === HISTORY ? [id] : [])));
  }

  /** Строка ввода с сообщением уходит держателю: отметка «отдаётся» — запуск держателя и номер строки — в базу до отправки.
   *  Строки уже нет (движок назвал сообщение взятым раньше) — отмечать нечего. */
  private given(run: Run, id: string, seq: number): void {
    if (!this.waiting.has(id)) return;
    // строки ввода идут только после приветствия: без него отметку поставить нечем — и молча это не проходит
    if (!run.held?.greet) return void this.k.log.error("input_mark", { callsign: this.callsign, message: id, why: `сообщение ${id} уходит держателю до его приветствия: отметки «отдаётся» нет` });
    this.waiting.edit(id, { given: { start: run.held.greet.start, seq } });
  }

  /** Процесс готов: что стало с сообщениями, отмеченными до него, судит договор держателя. Держатель тот же и строку не принял (Host
   *  сменился между отметкой и отправкой) — сообщение снова у ядра; принял — ждёт «ход взял»; держатель другой — прежний процесс
   *  мёртв, исход неизвестен: молча не повторяется, снимается видимо. Неотмеченное остаётся и уходит этому процессу. */
  private judge(run: Run): void {
    const greet = run.held?.greet;
    if (!greet) return void (this.waiting.size && this.k.log.error("input_judge", { callsign: this.callsign, why: "процесс готов, а приветствия держателя нет: отмеченные сообщения очереди ввода не рассужены" }));
    for (const [id, w] of [...this.waiting]) {
      const is = w.given ? holdSent(w.given, greet) : "sent";
      if (is === "sent") continue;
      // вложение, отданное одно: вышедший процесс его в ход не взял — оно снова у ядра и уйдёт со следующим сообщением; повтор его не вредит
      if (is === "send" || w.opts?.attach) {
        this.waiting.edit(id, { given: undefined });
        continue;
      }
      const why = "отдано процессу, а он вышел, не взяв его в ход: исход неизвестен — снято с очереди ввода, само не повторяется";
      this.k.log.warn("input_unknown", { callsign: this.callsign, message: id, why: `сообщение ${id} ${why}` });
      if (w.rec?.kind === "in" && this.own.broken) (this.own.broken.lost ??= []).push({ ...(w.rec.from ? { from: w.rec.from } : {}), text: w.rec.text });
      this.lose([id], why);
    }
  }

  call(name: string, args: unknown[]): Promise<unknown> {
    const { sessionId: id } = this.own;
    const { wire } = this;
    // вопросы о разговоре процесса не требуют
    return this.engine.ask(name, id, args, this.own.upto) ?? (wire ? able(() => wire.call(name, args)) : Promise.reject(new Refusal("stopped", "процесс сессии не запущен")));
  }

  /** Действие над разговором: ответ действия договора session.call — по форме метода, её держит движок. Сжатие и очистку харнес исполняет
   *  приказом во вводе (Input.order): он встаёт в очередь ввода сессии и процесса не ждёт — перезапуск процесса его не теряет. args[0] — когда:
   *  не назван — compact за идущим ходом, clear сейчас. Остальное исполняет живой процесс. */
  async act(method: CallMethod, args: unknown[], by = `@${this.k.machine}`): Promise<unknown> {
    const can = this.engine.able.acts[method], { wire } = this;
    if (can !== true) throw unable(can);
    const { turn } = this.own;
    if (method === "interrupt" && turn) this.halted(turn, { why: "asked", by });
    if (method !== "compact" && method !== "clear") return wire ? able(() => wire.act(method, args)) : Promise.reject(new Refusal("stopped", "процесс сессии не запущен"));
    const barred = wire?.barred?.(method);
    if (barred) throw unable(barred);
    // очистка — и о прошлом, которое ждёт первого сообщения. Снимается в миг просьбы: сообщение, пришедшее, пока харнес очищает, унесло бы его
    if (method === "clear") this.unremember();
    // слова приказа — в запись разговора; харнесу идёт сам приказ (Input.order)
    this.input(`/${method}`, { order: method, priority: whenOf(args[0], method === "compact" ? "next" : "now") });
    return method === "compact" ? formed(method, {}) : undefined;
  }

  /** Правка режима и настроек живому процессу: false — вступит в силу только с новым процессом. */
  async tune(t: Tuning): Promise<boolean> {
    // снятие (null) настройки, которой движок не держит, — не просьба к процессу: у него её и нет (уровень старой сессии agy)
    const asked = Object.fromEntries(Object.entries(t).filter(([k, v]) => v !== undefined && !(v === null && this.engine.able.tunes[k as keyof Tuning] !== true))) as Tuning;
    const no = (Object.keys(asked) as (keyof Tuning)[]).map((k) => this.engine.able.tunes[k]).filter((can) => can !== true);
    if (no.length) throw unable(no.join("; "));
    if (!Object.keys(asked).length) return true;
    return this.wire ? this.wire.tune(asked) : true;
  }

  /** Группа ОС процесса со счётом памяти. Процесса нет или он старше счёта — её нет. */
  private get group(): Group | undefined {
    const greet = this.run?.held?.greet;
    return greet && this.k.holders.group(this.own.serial, greet.start);
  }
  /** Предел памяти сессии из её документа, байты. */
  private get ram(): number {
    return Math.round((this.own.spec.ram ?? RAM) * GB);
  }
  /** Предел памяти — её процессу на ходу; false — у процесса нет счёта: предел встанет с новым. Держатель ещё не назвал себя —
   *  предел поставит его приветствие. */
  confine(): boolean {
    const { group } = this;
    if (!group) return !this.run?.held?.greet;
    try {
      group.limit(this.ram);
    } catch (e) {
      this.k.log.warn("ram", { callsign: this.callsign, why: `предел памяти ${this.ram / GB} ГБ не поставлен: ${(e as Error).message}` });
      return false;
    }
    return true;
  }
  /** Предел ниже занятого убил бы программу сессии сразу: отказ с числом. */
  fits(gb: number): void {
    const used = (this.group?.used() ?? 0) / GB;
    if (used > gb) throw new Refusal("bad_spec", `ram — ${gb} ГБ, а сессия уже занимает ${used.toFixed(1)} ГБ: ОС убила бы её программу сразу`);
  }

  get live(): boolean {
    return isReady(this.state);
  }

  /** Предел готовности процесса — отсюда: не назвал себя готовым — kill. */
  private timed(run: Run): void {
    this.events.arm("stage", INIT_MS, { t: "stuck", run, phase: "open" });
  }

  /** Шаг движка: что событие харнеса значит для сессии, затем его записи и куски ленты. Состояние и конец хода — события очереди. */
  private step(run: Run, step: Step): void {
    const start = run.held?.greet?.start;
    const { seq, lone, broken } = this.own;
    try {
      // всё, что шаг куска породил в базе, и курсор — одной операцией: упал до неё — кусок придёт снова и будет разобран целиком
      this.k.disk.tx(() => {
        if (step.seq === undefined || start === undefined) this.unit = undefined;
        else this.unit = this.last = this.last?.run === run && this.last.seq === step.seq ? this.last : { run, start, seq: step.seq, i: 0 };
        try {
          this.apply(run, step);
        } finally {
          this.unit = undefined;
        }
        // сессии, которой в списке ядра уже нет, строки не достаются — как в save
        if (start === undefined || !this.listed) return;
        if (step.keep !== undefined) this.boundary.remember(start, step.keep);
        for (const [name, value] of step.parts ?? []) this.boundary.part(start, name, value);
        if (step.upto !== undefined) this.boundary.seen(start, step.upto);
      });
    } catch (e) {
      // база отступила — и место последней записи с ней, и слово о том, что ход взял весть
      Object.assign(this.own, { seq, lone, broken });
      throw e;
    }
    // порядок закреплён: база, подтверждение держателю
    if (step.upto !== undefined) run.held?.ack(step.upto);
  }

  /** Выход процесса сохранён (событие разобрано): курсор — по номер выхода, и только потом подтверждение — держатель уходит. */
  private exitSaved(run: Run, x: Exit): void {
    if (x.seq === undefined) return;
    if (run.held?.greet && this.listed) this.boundary.seen(run.held.greet.start, x.seq);
    run.held?.ack(x.seq);
  }

  /** Сессия ведёт другой разговор харнеса. Прежний остаётся на диске до её удаления — с местом, до которого дошла его память: вид, который
   *  модель ещё не взяла, в ней не стоит. Источник копии и место обрезки к новому не относятся: запуск до первого хода начнёт его пустым,
   *  а не копией снова. */
  private turnTo(id: string): void {
    const { own: rec } = this;
    const seq = unseen(rec) ? rec.view!.after : (rec.seq ?? 0);
    rec.old = [...(rec.old ?? []).filter((o) => o.id !== id), { id: rec.sessionId, key: rec.spec.key, seq, ...(rec.ran ? { ran: rec.ran } : {}), ...(rec.upto ? { upto: rec.upto } : {}) }];
    rec.sessionId = id;
    rec.fork = rec.upto = rec.replaced = rec.unfit = rec.ran = undefined;
  }

  /** Память сессии у харнеса, который вёл её раньше: последний его разговор с известным местом. */
  private former(harness: string): Old | undefined {
    const last = this.own.old?.findLast((o) => o.key && this.k.engine({ key: o.key }).harness === harness);
    return last?.seq ? last : undefined;
  }

  /** Сессия переходит в папку cwd: харнес и разговор те же. */
  goTo(spec: Spec, cwd: string): void {
    const { own: rec } = this;
    // разговор остановленной сессии, начатый прежней сборкой, шёл в прежней папке
    Object.assign(rec, { spec, cwd, ran: rec.ran ?? rec.cwd });
  }

  /** Разговор продолжает харнес документа spec: прежняя память встаёт в old со своим местом, его собственная — если он уже вёл эту сессию —
   *  возвращается оттуда. Годна ли она и что ей дать, решает запуск. */
  handOver(spec: Spec, cwd: string, by: string): Renewal {
    const { own: rec } = this, was = this.harness, own = this.former(this.k.engine(spec).harness);
    this.turnTo(own?.id ?? randomUUID());
    Object.assign(rec, { spec, cwd, ran: own?.ran, upto: own?.upto, view: { after: own?.seq ?? 0 }, open: { was, by } } satisfies Partial<CoreRecord>);
    return own ? "resume" : "spawn";
  }

  /** Просить ли прежнюю модель записать суть: харнесу документа spec достанутся записи, которых ни одна сводка не пересказала. Решает хвост файла
   *  разговора; начала в нём нет или оно в исходном разговоре копии — просить. */
  untold(spec: Spec): boolean {
    const { talk, seq = 0 } = this.own, after = this.former(this.k.engine(spec).harness)?.seq ?? 0;
    if (!talk || seq <= after) return false;
    const tail = this.k.talk.after(talk, after), first = tail?.[0];
    if (!tail) return true;
    const v = transcript(visible(tail));
    return v.untold > 0 || (!v.gist && after === 0 && first?.kind === "mark" && first.what === "open" && !!first.from);
  }

  private apply(run: Run, step: Step): void {
    if (step.queued !== undefined && run.phase === "open") step.queued ? this.events.disarm("stage") : this.timed(run);
    if (step.records.length || step.live.length || step.state) this.cutoffs = 0;
    if (step.conversation && step.conversation !== this.own.sessionId) {
      this.turnTo(step.conversation);
      // очистка: харнес начал свой разговор заново — разговор флота тот же, в нём отметка; прошлого новому разговору не нужно
      if (step.cleared && run.phase !== "open") {
        this.unremember();
        this.own.view = undefined;
        this.record({ kind: "mark", what: "clear" });
      }
      this.save();
    }
    // после отката разговор пошёл дальше: новая ветка — последняя, обрезать при запуске больше нечего
    if ((this.own.upto || this.own.replaced) && step.moved) {
      this.own.upto = this.own.replaced = undefined;
      this.save();
    }
    // итог хода, который сам называет взятое, хода не начинает
    const turn = this.own.turn ?? (!step.ended && (step.answered || step.taken?.some((id) => this.waiting.get(id)?.rec)) ? this.turn() : undefined);
    for (const id of step.back ?? []) this.returned(id);
    // ход взял сообщения: входящее встаёт записью перед ответом на него
    for (const id of step.taken ?? []) {
      const w = this.waiting.get(id);
      if (!w) continue;
      // сначала запись разговора, потом строка ввода: упавший между ними Host оставит сообщение в очереди, а не потеряет его
      const rec = recordOf(w);
      if (rec) this.record(rec);
      if (w.rec?.kind === "in" && turn && turn.since === undefined) Object.assign(turn, { since: this.own.seq } satisfies Turn);
      // письма встают за сообщением, с которым ушли: начало хода и место отката — его
      for (const a of w.carry ?? []) if (a.letter) this.record(a.letter);
      // прочие вложения записью разговора не становятся: след — строка журнала с местом последней записи разговора в этот миг. message — с каким
      // сообщением его взял ход; взятое само называет себя. size — знаков; самого текста в журнале нет
      const given = w.opts?.attach ? [{ name: w.opts.attach, text: String(w.content) }] : (w.carry ?? []);
      for (const a of given) this.k.log.info("attach", { callsign: this.callsign, name: a.name, message: id, size: a.text.length, seq: this.own.seq ?? 0 });
      // вид взят: память харнеса с этого сообщения полна
      if (this.own.view && (w.opts?.attach === HISTORY || w.carry?.some((a) => a.name === HISTORY))) this.own.view = { after: this.own.view.after, msg: id };
      // к служебному ходу или приказу присоединилось чьё-то сообщение — ход уже его
      if (w.rec && turn) (turn.service = turn.order = undefined), (this.ordered = false);
      this.save();
      this.waiting.delete(id);
      this.wake();
    }
    // ответ модели в основном разговоре: только такой ход двигает «закончила … назад», непрочитанное и зов человека
    if (step.answered && turn) (turn.order = undefined), (turn.since ??= (this.own.seq ?? 0) + 1);
    if (step.answered && !this.answered && !turn?.service) {
      this.own.answered = true;
      this.save();
    }
    if (step.unfit && this.own.turn) (this.own.turn.unfit = step.unfit), this.save();
    const fatal = this.outgrown(step);
    for (const { level, msg, ...fields } of step.lines) this.k.log[level](msg, { callsign: this.callsign, ...fields });
    for (const r of step.records) this.record(r);
    for (const l of step.live) this.tell(l);
    // хода с итогом работы не будет — операция «после хода» его не ждёт
    if (step.quiet && this.events.armed("told")) {
      this.events.disarm("told");
      this.events.post({ t: "late", what: "told" });
    }
    // после записей: запись конца хода принадлежит ему, и модули видят её, пока ход ещё назван
    if (step.ended) this.events.post({ t: "ended", run, ...(fatal ? { fatal } : {}) });
    if (step.state) this.events.post({ t: "state", run, state: step.state });
  }

  /** Конец хода в разговоре, который не помещается в окно: ход, сорванный этим, считается; ход без сбоя счёт снимает. Дошли до предела — слова
   *  причины: дальше решает человек. Счёт остаётся и после них: поднятая без перемен сессия встанет на первом же таком ходе. */
  private outgrown(step: Step): string | undefined {
    const { own: rec } = this, end = step.records.find((r) => r.kind === "end"), why = rec.turn?.unfit;
    if (!end || !rec.turn) return;
    if (!why && end.stop === "done") rec.unfit = undefined;
    if (!why || end.stop !== "error") return;
    rec.unfit = (rec.unfit ?? 0) + 1;
    this.save();
    if (rec.unfit >= UNFIT_MAX) return `разговор больше окна модели, и сжать его не вышло ни в одном из последних ходов (${why}): нужна модель с окном больше, очистка или откат разговора`;
  }

  // ───────────────────────── запросы: желаемое в запись, исход — своим переходом ─────────────────────────

  /** Разговор открыт с прошлым: чьим и до какого места. */
  follows(talk: string, upto?: number): void {
    this.past = { talk, ...(upto !== undefined ? { upto } : {}) };
  }

  /** Первый запуск открытой сессии: способ, собранные части и почему прежний процесс, возможно, жив, называет открывающий. */
  begin(kind: Launch, cause: Cause, parts?: Parts, loose?: string): Promise<void> {
    this.loose = loose;
    if (cause.why === "boot") {
      // продолжение уже было, а ход снова не кончен: ход, который роняет компьютер, шёл бы по кругу — дальше решает человек
      const why = "процесс не пережил перезапуск компьютера или Host", first = this.breaks(why);
      if (this.own.broken!.again) return this.fail(this.twiceWords(first, why)), Promise.resolve();
      // весть отдана, а ход по ней не начат: сбоя не было, она говорится снова
      this.own.broken = { ...this.own.broken!, told: undefined };
      this.endless();
    }
    this.events.post({ t: "start", kind, cause, ...(parts ? { parts } : {}) });
    return this.rising?.done ?? Promise.resolve();
  }

  /** Запуск: желаемое — «работает». Отказ — процесс вышел до готовности; сессия при этом ведёт свой сбой сама. Сессия уже работает
   *  или поднимается — запрос ничего не ждёт. Посредника нет — просивший ждёт его до предела чтения и получает отказ no_proxy, а подъём
   *  остаётся: принятое сообщение цело, и сессия встанет, как только посредник вернётся. */
  async start(by?: string, moving = false): Promise<void> {
    this.moving = moving;
    this.pause("away", false);
    const was = this.launches, failed = this.state === "failed";
    this.events.post({ t: "start", cause: { why: "asked", ...(by ? { by } : {}) } });
    const up = this.risen(was, failed);
    await Promise.race([up, this.k.onProxy(() => up, READ_MS)]);
  }

  /** Остановка: желаемое — «остановлена»; идущий запуск отменяется, ход прерывается, процесс снимается ступенями. */
  async stop(halt: Halt): Promise<void> {
    const moving = (this.moving = halt.why === "move");
    // до прерывания: дальше ход уже кончен
    if (moving) this.edit(() => (this.own.broken = cutOf(this.own, "тебя отпускали на другую машину, а перенос не вышел")));
    await this.recall();
    this.events.post({ t: "stop", halt });
    if (!(await this.events.when(() => !this.own.stopped || !this.run, MOVE_MS))) throw new Refusal("failed", `${this.callsign}: процесс не снят за ${MOVE_MS / 1000} с`);
    this.sound("failed");
    await this.gone;
  }

  /** Удаление: желаемое — «убрать»; процесс снимается, память харнеса, запись, ввод и разделы уходят. */
  async remove(by: string): Promise<void> {
    this.events.post({ t: "remove", by });
    await this.events.when(() => !this.run, MOVE_MS);
    if (this.listed) throw new Refusal("failed", `${this.callsign}: не убрана — ${this.own.error ?? `процесс не снят за ${MOVE_MS / 1000} с`}`);
    await this.gone;
  }

  /** Правка keys у живой сессии: later — чего процесс на ходу не взял, те ждут нового; остальное он взял или с ним и поднят — его не ждут. */
  await(keys: string[], later: string[]): void {
    const waits = [...(this.own.waits ?? []).filter((x) => !keys.includes(x)), ...later];
    this.edit(() => (this.own.waits = waits.length ? waits : undefined));
  }

  /** Перезапуск процесса после хода: новый документ или окружение вступают в силу. Остановленную и сбойную — запускает. */
  async restart(by: string): Promise<void> {
    if (this.state === "stopped" || this.state === "failed") return this.start(by);
    await this.ask({ t: "defer", op: { restart: { by } } });
    await this.events.when(() => !this.own.after?.restart && (!this.run || this.run.phase === "ready"), AFTER_MS + MOVE_MS);
  }

  /** Ход начался — сессия занята; не начался за ступень — false. */
  began(): Promise<boolean> {
    return this.events.when(() => isBusy(this.state), STEP_MS);
  }

  /** Операция «после хода»: в запись сессии; свободная сессия исполняет её сразу. */
  later(op: Omit<After, "at">): void {
    this.events.post({ t: "defer", op });
  }

  /** Правка меняет харнес, который ведёт сессию. */
  moves(patch: SpecEdit = {}): boolean {
    return !!patch.key && patch.key !== this.own.spec.key && this.k.engine({ key: patch.key }).harness !== this.harness;
  }

  /** Выбрали модель, которая встаёт на ходу, или нынешнюю папку — эта половина ждавшей смены снята, вторая остаётся. Суть, которую прежняя модель
   *  уже пишет, она допишет обычным ходом. */
  unmove(what: "model" | "cwd"): void {
    this.edit(() => {
      const { after } = this.own;
      if (!after?.move) return;
      const { prior, ...move } = after.move, { cwd, ...model } = move.patch;
      const left = what === "cwd" ? named(model) && { ...move, ...(prior ? { prior } : {}), patch: model } : !!cwd && { ...move, patch: { cwd } };
      this.wishes({ ...after, move: left || undefined });
    });
  }

  /** Просьба убрать стоит, и ждать ей нечего: сама сессия уходит, прочитав всё принятое, — пришедшее после её последней сверки начнёт ход, и
   *  просьба сработает с его концом. */
  get leaves(): boolean {
    const by = this.own.after?.remove;
    return !!by && !(by.by === this.callsign && this.state === "idle" && this.messages().length);
  }

  /** Отложенное «убрать после хода», которое поставила сама сессия, снято — через очередь сессии, раньше конца хода: сессия остаётся.
   *  Удаление, которое за это время поставил человек или родитель, — их команда: оно остаётся; отказано — снята просьба любого (any). */
  stay(any = false): void {
    this.edit(() => (any || this.own.after?.remove?.by === this.callsign) && this.wishes({ ...this.own.after, remove: undefined }));
  }

  /** Документ сессии стал другим: next — каким, из нынешнего. */
  respec(next: (now: Spec) => Spec, sync = true): void {
    this.edit(() => (this.own.spec = next(this.own.spec)), sync);
  }

  /** Правка записи сессии — через её очередь: запись и строка в картину одним шагом. */
  private edit(fn: () => unknown, sync = true): void {
    this.events.post({ t: "edit", fn, sync });
  }

  /** Снять процесс и поднять на записи после правки patch; запись ложится одной строкой, и только потом процесс снимается. Отказ — новый
   *  процесс не встал: запись уже прежняя, и сессия поднимается на ней. back — сама правка возвращает прежнюю запись: отменять её нечем.
   *  Остановленной сессии правится только запись. */
  async renew(by: string, patch?: Patch, back = false): Promise<void> {
    const was = this.launches, failed = this.state === "failed";
    await this.ask({ t: "renew", cause: { why: "asked", by }, kind: "resume", ...(patch ? { patch, back } : {}) });
    await this.risen(was, failed);
  }

  /** Процесс снимается, по просьбе или самим Host, — ждём готовности нового; не вышел и после «убей» — отказ с причиной: нового не будет. */
  private async risen(was: number, failed: boolean): Promise<void> {
    await this.events.when(() => !this.run || this.run.phase === "build" || steady(this.run), MOVE_MS);
    if (this.launches > was) await this.rising!.done;
    else if (!failed) this.sound("open_failed");
  }

  /** Снятие кончилось сбоем: просивший получает его причину, а не «готово». */
  private sound(word: string): void {
    if (this.state === "failed") throw new Refusal(word, `${this.callsign}: ${this.own.error}`);
  }

  /** Ввод процессу придержан или отпущен: откат прерывает ход и возвращает файлы живым процессом. */
  pause(who: Holder, on: boolean): void {
    if (on) return void this.holds.add(who);
    this.holds.delete(who);
    this.due();
    this.wake();
  }

  /** Последний ход прежней модели перед сменой: просьба записать суть разговора. С просьбы и до конца смены ввод придержан: пришедшее
   *  сообщение — уже новой модели; отпускает его тот, кто меняет. Не дописала за предел — ход прерывается. Просьба — команда Host процессу:
   *  записью становится сразу. false — ход не начался: просьба снята, другому процессу она не достанется. */
  async brief(text: string): Promise<boolean> {
    this.pause("move", true);
    const id = (this.asking = this.input(text, { from: `@${this.k.machine}`, words: text, tag: { kind: GIST } }));
    const began = await this.began();
    this.asking = undefined;
    if (!began) {
      this.drop([id]);
      return false;
    }
    return true;
  }

  /** Прервать идущий ход и дождаться его конца; false — не кончился за предел ступени. Фоновые работы идут дальше. */
  async halt(h: Halt): Promise<boolean> {
    const { run, wire } = this, { turn } = this.own;
    if (!wire || !turn) return true;
    this.halted(turn, h);
    void wire.interrupt().catch(() => {});
    return this.events.when(() => this.own.turn !== turn || this.run !== run || !isBusy(this.state), STEP_MS);
  }

  /** Кем и почему прерван кончившийся ход: просили прервать; сессию останавливают; не просил никто — программа модели сама. */
  private haltOf(): Halt {
    return this.own.turn?.stopped ?? (this.want !== "run" ? this.own.halt : undefined) ?? { why: "harness", by: `@${this.k.machine}` };
  }

  /** Откат разговора до сообщения id: процесс снимается и поднимается на памяти, которая кончается местом kept, — её обрезает харнес при
   *  запуске. С сообщением пришёл вид — он даётся снова, до места отката. Места в памяти нет (сообщение брал другой харнес или оно в ней
   *  первое) — разговор харнеса новый, вид с начала до места отката. Ход уже прерван halt(): итог хода пришёл, а состояние idle может прийти
   *  следующим сообщением — второго прерывания нет. */
  async rewind(kept: string | undefined, id: string, at: number, by: string): Promise<void> {
    const { own: rec } = this, upto = at - 1;
    await this.renew(by, () => {
      const { view } = rec;
      // процесс умер, пока ход прерывали ради отката: того хода в разговоре больше нет
      rec.broken = undefined;
      if (kept === undefined) {
        this.turnTo(randomUUID());
        rec.view = { after: 0, upto };
        return "spawn";
      }
      rec.upto = kept;
      if (view?.msg === id) rec.view = { after: view.after, upto };
      else if (view && upto < view.after) rec.view = undefined;
      return "resume";
    });
  }

  /** Сообщение с этим номером: ждёт в очереди либо уже записью разговора. Своего списка виденных нет: оба места переживают подмену Host.
   *  Промежутка между ними нет: ход взял — запись встаёт и строка очереди уходит одним шагом, без ожиданий, и запись — первой. */
  private got(id: string): { from: string; waits: boolean; quiet?: true } | undefined {
    const w = this.letters().find((x) => x.id === id);
    if (w) return { from: w.from ?? "", waits: true, ...(w.quiet ? { quiet: true } : {}) };
    const { talk } = this.own, seq = talk && this.k.talk.find(talk, id), r = talk && seq ? this.k.talk.at(talk, seq) : undefined;
    return r?.kind === "in" ? { from: r.from ?? "", waits: false } : undefined;
  }

  /** Сообщения очереди ввода живыми кусками — и письма, которые уже ушли с сообщением, но ходом ещё не взяты. */
  private letters(): Array<Extract<Live, { t: "queue" }>> {
    return [...this.waiting].flatMap(([id, w]) => [...(recordOf(w) ? [this.queued(id, w)] : []), ...(w.carry ?? []).flatMap((a) => (a.letter ? [this.queued(a.id, uncarried(a))] : []))]);
  }

  /** Сообщение очереди ввода живым куском: зритель видит его, пока ход его не взял. */
  private queued(id: string, w: Waiting): Extract<Live, { t: "queue" }> {
    const rec = recordOf(w), r = rec?.kind === "in" ? rec : undefined;
    return { t: "queue", id, status: "queued", at: w.at, ...(w.letter ? { quiet: true } : {}), text: r?.text ?? "", ...(r?.from ? { from: r.from } : {}), ...(r?.tag ? { tag: r.tag } : {}), ...(r?.files ? { files: r.files } : {}), ...(r?.voice ? { voice: r.voice } : {}) };
  }

  /** Снять принятое, которое до хода не дошло. Отправителю было отвечено «принято»: след остаётся в разговоре — кто отправил, что и почему не дошло. */
  lose(ids: string[], why: string): void {
    for (const id of ids) {
      const rec = recordOf(this.waiting.get(id));
      if (rec?.kind === "in") this.record({ kind: "mark", what: "dropped", id, ...(rec.from ? { from: rec.from } : {}), text: rec.text, why });
    }
    this.drop(ids);
  }

  /** Снять с очереди ввода то, что ход уже не возьмёт: записью оно не станет, зрителям — «снято». */
  private drop(ids: string[]): void {
    const gone = ids.filter((id) => this.waiting.has(id));
    const seen = gone.filter((id) => recordOf(this.waiting.get(id)));
    this.k.disk.tx(() => {
      for (const id of gone) {
        const { carry = [] } = this.waiting.get(id)!;
        this.waiting.delete(id);
        // сообщение до хода не дошло: его вложения — снова строки очереди, уйдут со следующим
        for (const a of carry) this.waiting.set(a.id, uncarried(a));
      }
    });
    for (const id of seen) this.tell({ t: "queue", id, status: "cancelled" });
  }

  /** Отмена сообщения, пока ход его не взял: то, что ещё у ядра, — снятием строки, харнес о нём не знает; отданное отменяет харнес.
   *  false — отменять нечего: сообщения в очереди нет или харнес его уже взял. */
  async unsay(id: string): Promise<boolean> {
    const w = this.waiting.get(id);
    if (!w) return false;
    if (!this.ours(id, w) && (await this.call("cancelAsyncMessage", [id])) === false) return false;
    this.drop([id]);
    return true;
  }

  /** Откат записан в разговор: отметка «открыт до записи перед сообщением на месте at» — чтение истории и лента записи после неё не показывают.
   *  Места не нашлось ни на машине, ни в истории — отметка ничего не скрывает. */
  rewound(at: number | undefined, by: string, text: string): void {
    if (at === undefined) this.k.log.warn("rewind_mark", { callsign: this.callsign, why: "сообщения, до которого откатили, нет среди записей разговора: история покажет и ушедшее" });
    this.record({ kind: "mark", what: "open", upto: at === undefined ? (this.own.seq ?? 0) : at - 1, harness: this.harness, way: "own", by, text });
  }

  /** Разговор флота, который сессия ведёт. Номер выдаётся при открытии, раньше первой точки архива: точка без него подняла бы сессию в другом
   *  разговоре. У сессии прежней сборки, которая ещё ничего не сказала, — с первой записью. */
  talkId(): string {
    if (!this.own.talk) {
      this.own.talk = `t-${randomUUID()}`;
      this.own.seq = 0;
    }
    return this.own.talk;
  }

  /** Вложения результата инструмента — файлами: картинки и текст длиннее предела; в записи остаются имя, хэш, размер и начало текста. */
  private filed(r: EngineRecord) {
    if (r.kind !== "tool") return r;
    return {
      ...r, pics: undefined, ...(r.pics?.length ? { pics: r.pics.map(({ name, data }) => ({ name, ...this.k.talk.blob(Buffer.from(data, "base64")) })) } : {}),
      ...(r.text.length > TEXT_MAX ? { text: r.text.slice(0, TEXT_MAX), more: { name: "output.txt", ...this.k.talk.blob(Buffer.from(r.text)) } } : {}),
    };
  }

  /** Запись разговора: ядро ставит ей разговор, следующее место, время и позывной, кладёт в базу и отдаёт модулям.
   *  Место сохраняется в записи сессии тем же шагом базы. Сессии, которой в списке ядра нет, запись не достаётся — как в save. */
  record(given: EngineRecord): void {
    // секреты вызова инструмента флота (токен, пароль) в запись не идут: правило одно на все харнесы — поля называет договор запроса
    const r: EngineRecord = given.kind === "out" ? { ...given, parts: given.parts.map((p) => (p.t === "call" ? { ...p, input: unsecret(fleetTool(p.tool), p.input) } : p)) } : given;
    const rec = this.own;
    const talk = this.talkId();
    // запись куска, пришедшего повторно, уже есть: второй раз не пишется, модулям идёт та, что записана
    const src = this.unit && `${this.unit.start}:${this.unit.seq}:${this.unit.i++}`, had = src ? this.k.talk.from(talk, src) : undefined;
    if (had) return void this.k.each(this, "on.record", (mod, view) => mod.on?.record?.(view, had));
    // прерванный ход называет, кем и почему, — в записи и в журнале; место у всех трёх харнесов одно
    const halt = r.kind === "end" && r.stop === "interrupted" ? (r.halt ?? this.haltOf()) : undefined;
    if (halt) this.k.log.info("turn_stop", { callsign: this.callsign, ...haltFields(halt) });
    rec.seq = (rec.seq ?? 0) + 1;
    // у ответа модели — проект сессии и аккаунт, которым ушёл вызов: по ним считается расход
    if (r.kind === "out" && this.calls.length) {
      const [first] = this.calls;
      this.account = first && this.calls.every((a) => a === first) ? first : undefined;
      this.calls = [];
    }
    const own = r.kind === "out" ? { ...(rec.spec.project ? { project: rec.spec.project } : {}), ...(this.account ? { account: this.account } : {}) } : {};
    const full = { ...this.filed(r), ...(halt ? { halt } : {}), ...own, talk, seq: rec.seq, at: this.k.clock.now(), session: this.callsign } as TalkRecord;
    const { lone, broken } = rec;
    rec.lone = loneAfter(lone, full);
    // ход взял сообщение, а с ним и весть: сама она или вложением — новый процесс об оборванном знает
    if (full.kind === "in" && full.from && !full.under && broken?.told) rec.broken = undefined;
    try {
      this.k.talk.append(full, this.listed ? rec : undefined, src);
    } catch (e) {
      Object.assign(rec, { seq: rec.seq - 1, lone, broken });
      throw e;
    }
    this.k.each(this, "on.record", (mod, view) => mod.on?.record?.(view, full));
  }

  /** Процесс ушёл без конца хода: конец ставит ядро. Модули видят его, пока ход ещё назван, — как обычный. */
  private endless(): void {
    // ход велели прервать, и процесс умер за этим: причина конца — просьба, по ней его и прочтут на другом компьютере
    const { broken, halt, turn } = this.own, why = broken?.human === "stopped" ? undefined : broken?.why;
    // компьютер выключается — у хода та же причина, что у сессии
    if (begun(turn)) this.cut(!why ? undefined : halt?.why === "system" ? halt : { why: "died", by: `@${this.k.machine}`, text: why });
    this.own.turn = undefined;
  }

  /** Конец хода, которого процесс не назвал: у вызовов без итога его уже не будет — по этой записи их и закрывает читатель разговора.
   *  halt не назван — причину знает запись сессии (haltOf). */
  cut(halt?: Halt): void {
    this.record({ kind: "end", stop: "interrupted", ...(halt ? { halt } : {}) });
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
    if (l.t !== "task") return;
    const was = this.tasks.find((x) => x.id === l.id), left = this.tasks.filter((x) => x !== was);
    if (!l.end) {
      if (!was) return this.work([...left, { ...l }]), this.save();
      // слова и счёт шагов идут потоком: в базу они уходят со следующей записью, а сразу — только то, чего поток не повторит
      const lasting = (["title", "call", "agent", "bg"] as const).some((k) => l[k] !== undefined && l[k] !== was[k]);
      Object.assign(was, l);
      return lasting ? this.save() : undefined;
    }
    if (!was) return;
    // снятая команда хода не начинает, а о снятом агенте процесс говорит модели новым ходом
    const quiet = was.title !== undefined && !was.agent && l.end === "stopped";
    this.work(left);
    this.save();
    // работа кончила внутри идущего хода — её итог модель получает в нём же: ждать нечего
    if (this.own.turn) return;
    // кончила после итога хода: её итог процесс отдаёт модели новым ходом. Операция ждёт ступень: ход начался — сработает после него.
    // Снятая команда такого хода не начинает: снята последняя, и ничей итог модель не ждёт — ждать нечего
    if (!quiet) this.events.arm("told", STEP_MS, { t: "late", what: "told" });
    else if (!left.length && !this.events.armed("told")) this.events.post({ t: "late", what: "told" });
  }
}

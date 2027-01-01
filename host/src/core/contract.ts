// Договор ядра с модулями Host: что модуль отдаёт ядру и что ядро даёт модулю.
import { Refusal } from "@sb/protocol";
import type { Action, Changed, FileNote, Frame, Halt, InputOf, Live, Logger, MarkRecord, Meant, OutPart, OutputOf, Priority, ProxyPair, ProxySession, RequestDef, SessionRow, SessionState, Spec, Tag, TalkRecord, Voice } from "@sb/protocol";
import type { Clock } from "./clock.ts";
import type { Meter } from "./meter.ts";
import type { Broken } from "./broken.ts";
export { type Broken, goes, KILLED } from "./broken.ts";

/** Хранилище раздела: значение таким, каким его прочтёт следующий Host. */
export type Store<T> = { get(): T | undefined; set(v: T | undefined): void; update(fn: (v: T | undefined) => T | undefined): T | undefined };

/** Вклад модуля в запуск сессии — весь, какой бывает: у ключа env, settings и у каждого поля один хозяин, точки хода складываются от всех модулей.
 *  Процесс, разговор, промпт и решения — у ядра; хуков харнеса модуль не отдаёт: на ход он подписан точками. */
export type QueryPart = {
  env?: Record<string, string>;
  settings?: Record<string, unknown>;
  /** модель документа — именем каталога; хозяин — тот же, что у окна */
  model?: string;
  /** окно модели документа, токены: хозяин один — хозяин пары «провайдер · модель» */
  window?: number;
  /** точки хода сессии, на которые подписан модуль: они замкнуты на то, что вклад собрал на этом запуске процесса */
  points?: ModulePoints;
  /** Claude Code предлагает следующее сообщение */
  promptSuggestions?: true;
};

/** Вызов инструмента глазами модуля — как в записи разговора: имя у харнеса, род действия и вход в общих полях рода (у правки path,
 *  у команды command…); у инструмента без общего рода — вход как у харнеса. */
export type ToolCall = Pick<Extract<OutPart, { t: "call" }>, "tool" | "kind" | "input">;
export type PointName = "before" | "end";
type Answer<T> = T | void | Promise<T | void>;
/** Точки хода сессии, на которые подписан модуль: поле points его вклада в запуск. Как дать точку харнесу, знает движок: модуль хуков харнеса не знает.
 *  Точки всех модулей ядро сводит в одну пару: у before выигрывает первый запрет,
 *  у end — первые слова возврата. Ошибка модуля в точке — строка журнала, точка идёт без его вклада. */
export type ModulePoints = {
  /** перед вызовом инструмента: причина запрета; ничего — действие идёт */
  before?(call: ToolCall): Answer<string>;
  /** ход кончается: слова, с которыми его вернуть; ничего — ход кончен */
  end?(): Answer<string>;
  /** пределы точек, секунды: дольше — точка снята, ход идёт дальше. У сводной точки — наибольший из названных модулями */
  limits?: Partial<Record<PointName, number>>;
};

/** priority: now и next — срочности сообщения из договора; later — поле SDK «после конца идущего хода»: так встаёт во ввод побудка роли.
 *  attach — ввод есть вложение с этим именем: текст в контекст, который сам ход не начинает. Строка той же очереди ввода: свободную
 *  сессию не будит и уходит со следующим сообщением, перед его словами; посреди хода — на границе шага, если харнес берёт там ввод,
 *  иначе с началом следующего хода. Содержимое — текст; кончает его граница, которую пишет тот, кто кладёт: по ней модель отличает
 *  вложение от слов сообщения. Снимает его ход или cancel по uuid — остановка сессии не снимает. Записью разговора вложение не становится, кроме
 *  письма — вложения с отправителем (from): его видно в очереди, а запись встаёт, когда его взял ход, — за сообщением, с которым оно ушло.
 *  cut — содержимое на случай, когда это сообщение само прервало ход. Прервал его ещё кто-то — человек, очистка, машина — уходит обычное. */
export type InputOpts = {
  cut?: string;
  priority?: Priority | "later"; uuid?: string; attach?: string;
  /** в запись разговора, процессу не идут: кто сказал и его слова без служебной обёртки; тег входящего от флота, файлы сообщения, сказано голосом */
  from?: string; words?: string; tag?: Tag; files?: FileNote[]; voice?: Voice;
};
/** Сколько запуск, которому есть с чем встать, ждёт внешнего. Меньше предела вклада у ядра (12 с): остаток — на чтение своего с диска. */
export const OUTER_MS = 5_000;
/** Отказ вклада в запуск «ещё рано»: нужного на машине нет, оно идёт и за предел вклада не успеет. Ядро ждёт done без предела — кончают
 *  ожидание остановка сессии и Host — и собирает вклады заново; отказ done — сбой запуска, его словами. does — что идёт: его видно в строке сессии. */
export class NotYet extends Error {
  readonly does: string;
  readonly done: Promise<unknown>;
  constructor(does: string, done: Promise<unknown>) {
    super(does);
    this.does = does;
    this.done = done;
  }
}
/** Отметка в разговоре, которую ведёт модуль, — в форме своего вида: место, время, разговор и харнес ставит ядро. */
export type MarkOf = MarkRecord extends infer M ? (M extends unknown ? Omit<M, "kind" | "talk" | "seq" | "at" | "session" | "under" | "harness"> : never) : never;

/** Сессия глазами модуля. Чего сессия или её процесс не смогли — отказ словом (Refusal): ошибка легла бы в журнал сбоем модуля, который просил. */
export interface SessionApi {
  readonly callsign: string;
  /** постоянный номер сессии: позывной — имя, номер — ключ */
  readonly serial: string;
  readonly spec: Spec;
  /** харнес, который ведёт сессию */
  readonly harness: string;
  readonly state: SessionState;
  /** разговор claude, папка, кто открыл */
  readonly info: { sessionId: string; cwd: string; by: string; openerSerial?: string; /** разговор открыт с прошлым своей памятью харнеса (копия, перенос): чей это был разговор флота и до какого места он взят — пока процесс новой сессии ещё не поднят */ past?: { talk: string; upto?: number }; /** разговор флота сессии и место его последней записи */ talk?: string; seq: number; /** сколько сообщений ждёт во вводе */ queue: number; /** работы процесса, которые идут сейчас, — агенты и команды, в том числе фоновые: живым куском каждая, подмену Host переживают */ tasks: readonly Live[]; /** в последнем ходе модель ответила: ход без ответа (сжатие, очистка, команда) не зовёт человека */ answered: boolean; /** умеет ли харнес кончить ход вместе с последним вызовом; нет — почему */ turnEnd: true | string; /** идёт служебный ход: Host просит модель записать суть разговора перед её сменой */ service?: true; /** оборвано не по просьбе, и новый процесс об этом ещё не знает либо продолжает */ broken?: Broken; /** идущий ход: since — место записи разговора, с которой идут взятые им входящие; подмену Host переживает */ turn?: { since: number }; /** причина сбоя словами, пока сессия failed */ error?: string; /** сессия ушла из работы — чем, словами: остановлена, убрана или упала. Остановка ОС и перенос на другую машину — не уход: она поднимется, здесь или там */ stopped?: string; /** кто и почему её остановил, пока она остановлена */ halt?: Halt; /** сессия сама попросила убрать себя после хода, и ход ещё идёт */ leaving?: true; /** память харнеса — уже не та, что у прежнего процесса: разговор обрезан откатом или возвращён к точке. Что сессии давали раньше, могло из неё уйти; снято, когда разговор пошёл дальше */ cut?: true; /** как поднят нынешний процесс, у поднимающегося — как его поднимают (названо до события starting): attach — процесс пережил подмену Host и ввод у него на руках */ launch?: "spawn" | "resume" | "attach" | "fork" };
  /** текст или блоки — в очередь ввода */
  input(content: unknown, opts?: InputOpts): void;
  /** метод query() или функция SDK о разговоре */
  sdk(name: string, ...args: unknown[]): Promise<unknown>;
  /** сжать разговор за идущим ходом: как дать это харнесу, знает движок. Харнес этого не умеет — отказ not_supported: во ввод ничего не
   *  идёт. Процесса в этот миг нет — действие ждёт его во вводе */
  compact(): Promise<void>;
  /** раздел этого модуля у сессии */
  store<T>(): Store<T>;
  /** строка сессии изменилась у модуля — отдать разницу в картину */
  sync(): void;
  /** заголовок сессии — один, у ядра: харнес назвал разговор иначе — в запись сессии и в строку */
  retitle(title: string): void;
  /** записи разговора после места seq из файла разговора машины, по порядку; null — следующей за ним записи у машины уже нет */
  tail(seq: number): TalkRecord[] | null;
  /** снять отложенное «убрать после хода», которое поставила сама сессия (info.leaving): она остаётся; чужое удаление не трогает */
  stay(): void;
  /** очередь ввода живыми кусками: сообщения, которые ход ещё не взял */
  queue(): Live[];
  /** сообщение с этим номером у сессии уже есть: from — кто отправил, waits — ход его ещё не взял. Ищется в очереди ввода, потом в записях разговора */
  got(id: string): { from: string; waits: boolean; /** письмо «к сведению» */ quiet?: true } | undefined;
  /** отменить сообщение очереди ввода, пока ход его не взял: записью оно не станет, зрители видят его снятым. Ещё не отданное процессу
   *  снимает ядро, отданное отменяет харнес: false — отменять нечего, отказ харнеса — ошибкой */
  cancel(id: string): Promise<boolean>;
  /** отметка в разговоре: событие, которое ведёт модуль */
  mark(m: MarkOf): void;
  /** итог удачного вызова модели этой сессии — его передаёт тот, кто слышит посредника: аккаунт (или ключ провайдера), которым вызов ушёл.
   *  В запись ответа модели он встаёт, только когда связан с ответом однозначно: между двумя ответами итоги назвали один аккаунт и канал
   *  с посредником не рвался; иначе аккаунт ответа не назван */
  called(c: { account?: string }): void;
}

/** Шлют по имени, а решали о сессии serial проекта project: имя тем временем могло достаться другой, а она — уйти в другой проект; чужого ей не отдать. Ждали после сверки — сверяют снова. */
export function meant<T extends { readonly serial: string; readonly spec: { project?: string } } | undefined>(s: T, callsign: string, { serial, project }: Meant): T {
  if (serial && s?.serial !== serial) throw new Refusal("not_found", `${callsign}: ${s ? "под этим именем другая сессия" : "этой сессии на машине больше нет"}`);
  if (project && s && s.spec.project !== project) throw new Refusal("not_found", `${callsign}: сессия уже не в проекте ${project}`);
  return s;
}
/** Контекст модели у нового процесса начат заново: разговор харнеса — не из тех, при которых модуль уже отдал своё (gave), либо обрезан откатом
 *  или возвратом к точке. */
export const anew = (s: SessionApi, gave: string[]): boolean => !!s.info.cut || !gave.includes(s.info.sessionId);
/** То же посреди процесса — отметкой разговора: сжатие или очистка. */
export const wiped = (r: TalkRecord): r is Extract<TalkRecord, { kind: "mark" }> => r.kind === "mark" && (r.what === "compact" || r.what === "clear");

/** «Своя» сессии mother: она её открыла, и та стоит под ней — в том же проекте: в дереве проекты врозь. Одно правило: своей задача при открытии уходит поручением, и со своими за плечами не уходят. */
export const ownKid = (kid: { by: string; openerSerial?: string; spec?: Pick<Spec, "under" | "project"> }, mother: { callsign: string; serial?: string; spec: Partial<Spec> }): boolean =>
  // у открытых до 24 дек. 2026 номера открывшей нет — их она узнаёт по адресу. Ветвь снять, когда таких во флоте не останется
  (kid.openerSerial ? kid.openerSerial === mother.serial : kid.by === mother.callsign) && !!kid.spec?.under && kid.spec.under === mother.serial && kid.spec.project === mother.spec.project;

export type Ctx = {
  /** отправитель: устройство человека, сессия или машина */
  from: string;
  trace?: string;
  log: Logger;
  signal: AbortSignal;
};

/** Решение о вызове инструмента. Отказ: why — причина словами человека, который отклонил вызов; cancelled — вопрос снят остановкой хода,
 *  человек не отвечал; ни того ни другого — отказал не человек (модуля вопросов нет или он упал), message — причина. Что сказать харнесу, знает его движок. */
export type PermissionResult =
  | { behavior: "allow"; updatedInput?: Record<string, unknown>; updatedPermissions?: unknown[] }
  | { behavior: "deny"; cancelled: true }
  | { behavior: "deny"; by: "human"; why?: string }
  | { behavior: "deny"; message: string };
/** Вопрос движка о вызове инструмента. act — вызов в общих полях рода; rule — что запишет «разрешать всегда», словами: форму suggestions знает
 *  только движок; decisionReason — почему харнес спросил. */
export type DecideOpts = { tool: string; act?: { kind: Action; input: Record<string, unknown> }; toolUseID: string; signal: AbortSignal; title?: string; description?: string; suggestions?: unknown[]; rule?: string; blockedPath?: string; decisionReason?: unknown };

/** Модуль Host. У имени запроса, кадра и ключа документа один хозяин: два — Host не стартует. */
export interface Module {
  name: string;
  /** запросы договора: ввод уже проверен схемой */
  requests?: Record<string, (input: any, ctx: Ctx) => unknown>;
  /** кадры без ответа */
  frames?: Record<string, (f: Frame, ctx: Ctx) => void>;
  /** ключи документа сессии: проверка значения; негодное — throw Refusal своим словом. s — нет при открытии */
  spec?: Record<string, (value: unknown, s: SessionApi | null) => void | Promise<void>>;
  /** документ сессии целиком, с учётом правки, и ключи, которые правка меняет: согласованность своего ключа с чужими; негодное — throw Refusal своим словом.
   *  Проверка ничего не пишет: правку ещё могут отклонить */
  doc?(spec: Spec, keys: string[]): void | Promise<void>;
  /** при открытии: значение ключа документа, когда его не назвали; у ключа такой модуль один. doc — документ открываемой сессии; opener — документ сессии, которая её открывает
   *  (открывает не сессия — его нет). Назвать обязательно — throw Refusal своим словом */
  fill?: Record<string, (doc: Spec, opener: Spec | undefined) => unknown | Promise<unknown>>;
  /** ключ документа изменён: применить на ходу. Чего живой процесс на ходу не берёт — ответом: ключи, которые ждут нового процесса;
   *  перезапуска правка не ставит */
  applied?(s: SessionApi, keys: string[]): void | string[] | Promise<void | string[]>;
  /** вклад в опции запуска. signal гаснет, когда ядро вклад больше не ждёт — вышел его предел или Host останавливается: что модуль
   *  начал для этого вклада, он по сигналу останавливает и убирает за собой */
  compose?(s: SessionApi, signal: AbortSignal): QueryPart | Promise<QueryPart>;
  /** вклад в строку сессии */
  row?(s: SessionApi): Partial<SessionRow>;
  /** решение за человека: разрешение инструмента и AskUserQuestion; хозяин один */
  decide?(s: SessionApi, input: Record<string, unknown>, opts: DecideOpts): PermissionResult | Promise<PermissionResult>;
  /** форма сервера MCP; хозяин один */
  elicit?(s: SessionApi, request: Record<string, unknown>, opts: { signal: AbortSignal; requestId: string }): Promise<unknown>;
  on?: {
    /** запись разговора: ядро поставило ей место и дописало в файл разговора */
    record?(s: SessionApi, r: TalkRecord): void;
    /** живой кусок ленты: то, что видно, только пока идёт */
    live?(s: SessionApi, l: Live): void;
    state?(s: SessionApi, state: SessionState, was: SessionState): void | Promise<void>;
    /** сессии больше нет: убрали её, уборку довёл старт Host или открытие отказано уже после вкладов в запуск; serial — её постоянный номер, own — что
     *  лежало в разделе модуля. Память её разговора на диске держит не этот вызов, а archive.put */
    removed?(callsign: string, serial: string, own: unknown): void;
    /** кадр «изменилось» от служб: вид из договора (CHANGED) и имя, если оно у вида есть, — ключ настройки, проект */
    changed?(c: Changed): void;
    /** связь с флотом принята: объект машины ответил на приветствие — на старте и после каждого обрыва. Кадры «изменилось» за время обрыва
     *  не догоняются: то, что модуль держит из настроек флота, он перечитывает здесь */
    linked?(): void;
  };
  /** файлы сессии у модуля по её постоянному номеру — пути от dataDir: они её часть и едут в снимке вместе со строками. У убранной их снимает с
   *  диска ядро, когда архив принял последнюю точку */
  files?(serial: string): string[];
  /** Хранилище снимков сессий. put — принять снимок, живой или убранной; ответ — имя точки, same — прежняя несёт то же. Не принял — отказ с причиной: строки
   *  убранной и её память ждут. get — последний снимок по разговору, позывному или постоянному номеру; нет его — отказ no_memory. move — перенос от
   *  имени by: можно ли сессию забрать, судит хранилище. Хозяин один */
  archive?: { put(image: Image): Promise<{ point: string; same?: boolean }>; get(ask: { talk?: string; session?: string; serial?: string; move?: true; by?: string }): Promise<Saved> };
  /** строка сессии в снимке посреднику — то, что о сессии знает хозяин пары «провайдер · модель»: готовая пара и место, которое помнит Host.
   *  Синхронно и из записи сессии: снимок уходит первым делом при открытии канала. Пара ещё не известна — undefined: сессии в снимке нет.
   *  Хозяин один */
  proxied?(s: SessionApi): { pair: ProxyPair; seat?: ProxySession["seat"]; wait?: ProxySession["wait"] } | undefined;
  /** что модуль отдаёт другим модулям этого Host */
  api?: unknown;
  start?(host: HostApi): void | Promise<void>;
  /** компьютер сейчас уничтожат: своё, что лежит только здесь, модуль относит в хранилище флота. Обещание исполнено — всё там; не вышло —
   *  отказ: компьютер останется. Модуль работает и дальше — сон могли не довести */
  save?(): Promise<void>;
  stop?(): void | Promise<void>;
}

/** Файл снимка: путь в снимке и длина в миг, когда сессию сняли. at — где его читать и сколько: сам файл либо его копия. */
export type ImageFile = { path: string; size: number; at(): Promise<{ file: string; size: number }> };
/** Снимок сессии — всё, из чего она встанет снова: чья она и где кончается в разговоре флота; её строки, как их прочтёт посадка; память харнеса — не прочиталась — отказ memory_broken; файлы
 *  модулей, пути от dataDir. Живёт, пока идёт работа, которой отдан. removed — сессию убрали: строки у неё уже не те, что у живой, и сличать с
 *  прошлым снимком стоит одну память. */
export type Image = { who: { sid: string; callsign: string; serial: string; spec: Spec; cwd: string; talk?: string; seq?: number }; rows: Buffer; memory(): ImageFile[]; files: ImageFile[]; removed?: true };
/** Последний снимок сессии из хранилища: чья она и где кончается — сразу, строки и файлы — по вызову: чего ядро не возьмёт, того не качают. rows — строк нет у
 *  точек прежних сборок; remembers — есть ли в нём память харнеса; files — файлы модулей, пути от dataDir; note — что положить в раздел хранилища у
 *  севшей сессии; gone — машины, снявшей его, во флоте больше нет. */
export type Saved = {
  who: { sid: string; callsign: string; serial: string; spec?: Spec; cwd?: string; project?: string; talk?: string; seq?: number }; point: string; note: unknown; gone?: true; remembers: boolean;
  rows(): Promise<unknown>; memory(): Promise<Map<string, Buffer>>; files(): Promise<Map<string, Buffer>>;
};

/** Host глазами модуля. */
export interface HostApi {
  readonly machine: string;
  readonly dataDir: string;
  /** папка журнала машины: строки Host, Keeper и держателей */
  readonly journalDir: string;
  readonly log: Logger;
  readonly signal: AbortSignal;
  /** Адрес двери посредника машины: туда идут вызовы моделей разовых запусков. Канала с посредником нет — отказ no_proxy. */
  door(): string;
  /** Строка сессии в снимке посреднику изменилась (пара, место): снимок уходит заново; обещание — посредник его применил.
   *  Канала нет или посредник не ответил за предел — отказ словом. */
  proxied(): Promise<void>;
  session(callsign: string): SessionApi | undefined;
  sessions(): SessionApi[];
  open(spec: Spec, opts: { by: string; mkdir?: boolean }): Promise<SessionApi>;
  /** Снять сессию и отдать снимок работе; ответ — её */
  image<T>(s: SessionApi, work: (i: Image) => Promise<T>): Promise<T>;
  /** Раздел модуля у сессии по её постоянному номеру — живой или убранной, пока живы её строки: сессию могут убрать посреди работы о ней. В снимок,
   *  который модуль просит, его собственный раздел не входит */
  note<T>(serial: string): Store<T>;
  /** запрос договора: службе и объекту флота — POST, сессии и машине — у себя или через соединение, посреднику машины — по каналу с ним.
   *  from — от чьего имени (сессия этой машины) */
  call<D extends RequestDef<any, any>>(def: D, input: InputOf<D>, opts?: { from?: string; trace?: string }): Promise<OutputOf<D>>;
  /** кадр без ответа в соединение */
  emit(f: Frame): void;
  /** раздел модуля на машине */
  store<T>(): Store<T>;
  /** команда claude */
  cli(args: string[], o?: { env?: Record<string, string>; input?: string }): Promise<{ code: number | null; out: string }>;
  /** модуль этого Host по имени: договор между модулями — его publicApi */
  module<T = unknown>(name: string): T | undefined;
  /** журнал и разговоры машины ушли в историю целиком: пора дописать точки убранных и снять с диска ничьи разговоры */
  clean(): void;
  /** записи разговоров машины: каких история флота ещё не приняла; по какую приняла (lost — кроме них: длиннее пачки, не примет никогда); уборка принятых раньше дня */
  readonly talk: { unsent(): Iterable<{ n: number; day: string; value: string }>; sent(n: number, lost: number[]): void; drop(day: string): void };
  /** часы ядра: такты и пределы модуля идут по ним */
  readonly clock: Clock;
  /** счётчики Host за окно: сколько раз и сколько длилось. Окно закрывает модуль машины: take */
  readonly meter: Meter;
}

export type { Frame, SessionRow, SessionState, Spec };

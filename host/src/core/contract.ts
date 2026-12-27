// Договор ядра с модулями Host: что модуль отдаёт ядру и что ядро даёт модулю.
import type { Action, Changed, FileNote, Frame, Halt, InputOf, Live, Logger, MarkRecord, OpenSource, OutPart, OutputOf, Priority, ProxyPair, ProxySession, RequestDef, SessionRow, SessionState, Spec, Tag, TalkRecord, Voice } from "@sb/protocol";
import type { Clock } from "./clock.ts";
import type { Meter, Window } from "./meter.ts";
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

/** Сессия глазами модуля. Чего сессия или её процесс не смогли — отказ словом (Refusal): ошибка выключила бы в сессии модуль, который просил. */
export interface SessionApi {
  readonly callsign: string;
  /** постоянный номер сессии: позывной — имя, номер — ключ */
  readonly serial: string;
  readonly spec: Spec;
  /** харнес, который ведёт сессию */
  readonly harness: string;
  readonly state: SessionState;
  /** разговор claude, папка, кто открыл */
  readonly info: { sessionId: string; /** прежние разговоры харнеса этой сессии */ old: string[]; cwd: string; by: string; openerSerial?: string; /** разговор открыт с прошлым своей памятью харнеса (копия, перенос): чей это был разговор флота и до какого места он взят — пока процесс новой сессии ещё не поднят */ past?: { talk: string; upto?: number }; /** разговор флота сессии и место его последней записи */ talk?: string; seq: number; /** сколько сообщений ждёт во вводе */ queue: number; /** работы процесса, которые идут сейчас, — агенты и команды, в том числе фоновые: живым куском каждая, подмену Host переживают */ tasks: readonly Live[]; /** в последнем ходе модель ответила: ход без ответа (сжатие, очистка, команда) не зовёт человека */ answered: boolean; /** умеет ли харнес кончить ход вместе с последним вызовом; нет — почему */ turnEnd: true | string; /** идёт служебный ход: Host просит модель записать суть разговора перед её сменой */ service?: true; /** оборвано не по просьбе, и новый процесс об этом ещё не знает либо продолжает */ broken?: Broken; /** идущий ход: since — место записи разговора, с которой идут взятые им входящие; подмену Host переживает */ turn?: { since: number }; /** причина сбоя словами, пока сессия failed */ error?: string; /** сессия ушла из работы — чем, словами: остановлена, убрана или упала. Остановка ОС и перенос на другую машину — не уход: она поднимется, здесь или там */ stopped?: string; /** сессия сама попросила убрать себя после хода, и ход ещё идёт */ leaving?: true; /** память харнеса — уже не та, что у прежнего процесса: разговор обрезан откатом или возвращён к точке. Что сессии давали раньше, могло из неё уйти; снято, когда разговор пошёл дальше */ cut?: true; /** как поднят нынешний процесс, у поднимающегося — как его поднимают (названо до события starting): attach — процесс пережил подмену Host и ввод у него на руках */ launch?: "spawn" | "resume" | "attach" | "fork" };
  /** текст или блоки — в очередь ввода */
  input(content: unknown, opts?: InputOpts): void;
  /** метод query() или функция SDK о разговоре */
  sdk(name: string, ...args: unknown[]): Promise<unknown>;
  /** сжать разговор за идущим ходом: как дать это харнесу, знает движок. Харнес этого не умеет — отказ not_supported: во ввод ничего не
   *  идёт. Процесса в этот миг нет — действие ждёт его во вводе */
  compact(): Promise<void>;
  /** прервать идущий ход и дождаться его конца; false — не кончился за предел. Фоновые работы идут дальше */
  halt(h: Halt): Promise<boolean>;
  /** h — кем и почему. move — сессию отпускают на другую машину: остановлена она здесь, а не ушла */
  stop(h: Halt): Promise<void>;
  /** moving — она переехала с другой машины: не поднялась — это не уход */
  start(moving?: true): Promise<void>;
  /** строки сессии в базе Host — из них она встаёт на другой машине: запись, разделы по хозяевам, принятый ввод по порядку */
  rows(): { session: { view?: { msg?: string }; upto?: string }; section: Record<string, unknown>; input: unknown[] };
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

/** Контекст модели у нового процесса начат заново: разговор харнеса — не из тех, при которых модуль уже отдал своё (gave), либо обрезан откатом
 *  или возвратом к точке. */
export const anew = (s: SessionApi, gave: string[]): boolean => !!s.info.cut || !gave.includes(s.info.sessionId);
/** То же посреди процесса — отметкой разговора: сжатие или очистка. */
export const wiped = (r: TalkRecord): r is Extract<TalkRecord, { kind: "mark" }> => r.kind === "mark" && (r.what === "compact" || r.what === "clear");

/** Документ сессии без того, что дано ей самой: места в дереве, отметки «с человеком» и срока непрерывного режима. Берёт его копия; та же сессия на
 *  другой машине оставляет себе всё. */
export const shared = <T extends Partial<Spec>>({ under: _under, at: _at, human: _human, persist: _persist, ...same }: T) => same;

/** «Своя» сессии mother: она её открыла, и та стоит под ней — в том же проекте: в дереве проекты врозь. Одно правило: своей задача при открытии уходит поручением, и со своими за плечами не уходят. */
export const ownKid = (kid: { by: string; openerSerial?: string; spec?: Partial<Spec> }, mother: { callsign: string; serial?: string; spec: Partial<Spec> }): boolean =>
  // у открытых до 24 дек. 2026 номера открывшей нет — их она узнаёт по адресу. Ветвь снять, когда таких во флоте не останется
  (kid.openerSerial ? kid.openerSerial === mother.serial : kid.by === mother.callsign) && !!kid.spec?.under && kid.spec.under === mother.serial && kid.spec.project === mother.spec.project;

/** Прошлого, которое разговор флота ведёт без нынешней памяти харнеса, модель ещё не взяла: вид ждёт первого сообщения. row — запись сессии. */
export const unseen = (row: { view?: { msg?: string } }): boolean => !!row.view && row.view.msg === undefined;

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
     *  лежало в разделе модуля. Память её разговора на диске держит не этот вызов, а kept */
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
  /** компьютер под именем машины новый: сессии, которые стоят под этим именем во флоте, модуль берёт из своего хранилища и сажает (host.seat).
   *  Не вышло — отказ, и Host не стартует. Хозяин один */
  claim?(rows: SessionRow[]): Promise<void>;
  /** Последняя точка убранной сессии — в архив. Не принял — отказ с причиной: строки сессии и её память ждут. */
  kept?(left: Left): Promise<void>;
  /** прошлое разговора, которого нет в памяти харнеса на этой машине: модуль берёт его из своего хранилища, кладёт на место и открывает сессию
   *  (host.open с memory). saved — сессию перенесли, и её первая точка пишется, без отказа: открытие ждёт её последней. Хозяин один */
  source?(ask: OpenAsk, ctx: Ctx): Promise<{ callsign: string; saved?: Promise<unknown> }>;
  /** окно счётчиков Host: take отдаёт окно и начинает новое — модуль зовёт его своим тактом. Ядро даёт take перед start; хозяин один */
  window?(take: () => Window): void;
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

export type OpenOpts = {
  by: string; /** заголовок до первого слова SDK: начало первой задачи */ title?: string; mkdir?: boolean; /** имя занято — к нему первый свободный номер */ number?: boolean;
  /** прошлое разговора — память харнеса с номером id на этой машине. copy — открыть её копией: у копии свой разговор харнеса, исходный не трогается;
   *  upto — номер сообщения харнеса, которым память кончается */
  memory?: { id: string; copy?: boolean; upto?: string };
  /** отметка открытия в разговоре: способ (own — своя память харнеса на этой машине, memory — память из снимка), исходный разговор копии
   *  и место, до которого он взят */
  opened?: { way: "own" | "memory" | "history"; from?: string; upto?: number; /** место читается в момент отметки, перед самым запуском процесса: копия памяти харнеса берёт разговор источника, какой он в этот миг */ at?: () => number | undefined; was?: string; /** что это за разговор, словами человеку; нет — копия */ text?: string };
  /** строка сессии, которая открывает эту: её номер встаёт в запись, по её документу хозяева ставят неназванные ключи. Читается один раз */
  opener?: () => Promise<SessionRow | undefined>;
  /** открыть остановленной: процесса нет, пока её не запустят */
  stopped?: boolean;
  /** отказать больше нечему, процесса ещё нет: положить файлы модулей под постоянным номером сессии. Не легли — отказ, и сессии нет */
  files?: (serial: string) => void;
};
/** Просьба открыть сессию с прошлым разговора: откуда его взять и чем документ новой сессии отличается от документа источника. */
export type OpenAsk = { source: OpenSource; spec: Partial<Spec>; /** место названо просившим, а не поставлено ядром */ placed?: boolean; mkdir?: boolean; number?: boolean; title?: string; opener?: () => Promise<SessionRow | undefined> };

/** Сессия, снятая на другом компьютере: её строки (SessionApi.rows) и то, что здесь у неё своё. memory — номер разговора харнеса, под которым
 *  встала её память; at — место снимка в разговоре флота; spec — правки документа; moved — прежняя машина её отпустила, а не умерла. */
export type Landing = { rows: ReturnType<SessionApi["rows"]>; cwd: string; memory: string; at?: number; spec?: Partial<Spec>; moved?: boolean };

/** Файл памяти разговора: путь от корня; bytes — к разговору относится только столько байт от начала, дальше в файле чужое; copy — файл
 *  пишется на месте, и читать его можно только копией: её снимает харнес в файл to. */
export type MemoryFile = { path: string; bytes?: number; copy?: (to: string) => Promise<unknown> };
/** Убранная сессия, чью последнюю точку архив ещё не принял: files — её память с субагентами. */
export type Left = { serial: string; root: string; files: MemoryFile[]; rows: ReturnType<SessionApi["rows"]> };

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
  open(spec: Spec, opts: OpenOpts): Promise<SessionApi>;
  /** Посадить сессии с другого компьютера, все или ни одной: номер, разговор флота, очередь и разделы у них прежние. Процессов не поднимает.
   *  История флота не ответила — отказ: без неё не узнать, каким номером продолжать разговор и что из очереди уже взято */
  seat(list: Landing[]): Promise<SessionApi[]>;
  /** файлы сессии у всех модулей — пути от dataDir */
  files(serial: string): string[];
  /** Харнес, который ведёт сессию с этим провайдером — ключом документа. */
  harness(key?: string): string;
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
  /** память харнеса на диске машины — её раскладку знает движок: of — файлы памяти разговора сессии и их корень (разговора ещё нет — пусто);
   *  place — положить файлы снимка, чтобы разговор id встал в рабочей папке cwd; ответ — номер, под которым он встал; key — провайдер документа сессии, которая
   *  откроется на этой памяти: по нему ядро находит движок */
  readonly memory: { /** kids — и память субагентов, отдельных разговоров */ of(s: SessionApi, kids?: boolean): { root: string; files: MemoryFile[] }; place(id: string, cwd: string, files: Map<string, Buffer>, key?: string): Promise<string>;
    /** последние слова убранной сессии — в архив: разговор называет talk либо позывной. Архив не принял — отказ: подъём из более ранней точки стёр бы их */
    settled(named: { talk?: string; session?: string; /** постоянный номер вернувшейся */ back?: string }): Promise<void>;
    /** раздел модуля в строках убранной сессии: что он дописывает о ней вслед. Памяти её на диске нет — нет и строк, и писать некуда */
    left<T>(serial: string): Store<T>;
    /** журнал и разговоры машины ушли в историю целиком: пора дописать точки убранных и снять с диска ничьи разговоры */
    clean(): void };
  /** записи разговоров машины: каких история флота ещё не приняла; по какую приняла (lost — кроме них: длиннее пачки, не примет никогда); уборка принятых раньше дня */
  readonly talk: { unsent(): Iterable<{ n: number; day: string; value: string }>; sent(n: number, lost: number[]): void; drop(day: string): void };
  /** часы ядра: такты и пределы модуля идут по ним */
  readonly clock: Clock;
  /** счётчики Host за окно: сколько раз и сколько длилось. Окно закрывает его хозяин — Module.window */
  readonly meter: Meter;
}

export type { Frame, SessionRow, SessionState, Spec };

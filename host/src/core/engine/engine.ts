// Движок сессии — шов между ядром Host и харнесом (Claude Code, agy). Ядро ведёт сессию — запуск, остановку, ввод, держатель процесса, записи
// разговора — и о харнесе знает только имя движка: формы его сообщений, опций запуска и памяти живут в движке.
import { CALL_REPLY, Refusal, type EngineRecord, type Live, type Mode, type SdkMethod, type SessionState } from "@sb/protocol";
import type { ModulePoints, PermissionResult } from "../contract.ts";
import type { Hold } from "../holders.ts";
import type { Line } from "./troubles.ts";

/** Как поднят процесс: spawn — новый разговор; resume — свой разговор продолжается; fork — копия чужой памяти; attach — процесс пережил подмену Host. */
export type Launch = "spawn" | "resume" | "attach" | "fork";

/** Что одно событие харнеса дало флоту. records, live, lines — записи разговора, живые куски ленты и строки журнала машины.
 *  state — харнес назвал состояние сессии; taken — ход взял сообщения с этими номерами; back — харнес их не взял: они снова у ядра, и движок о них не помнит; answered — модель ответила в основном разговоре;
 *  ended — конец хода; conversation — харнес ведёт другой свой разговор (cleared — он начал его заново: очистка);
 *  moved — разговор пошёл дальше: после отката обрезать при запуске больше нечего.
 *  unfit — харнес не смог сжать разговор: он не помещается в окно; словом харнеса.
 *  queued — запуск ждёт очереди своего харнеса (true) и дождался её (false): предел готовности считает открытие, а не ожидание чужих.
 *  quiet — работа этого шага кончила, а хода с её итогом харнес не начнёт: ждать его нечего.
 *  Шаг и куски вывода держателя. seq — кусок, из которого шаг получен: его записи несут этот номер источником, и пришедший повторно
 *  кусок обязан дать те же записи в том же порядке; шагов у куска может быть несколько. upto — обработано всё по этот кусок
 *  включительно: ядро кладёт курсор той же операцией базы, что последствия шага, и подтверждает держателю; кусок без последствий движок
 *  называет так же, пустым шагом, — иначе буфер держателя не освобождается. keep — память движка между кусками изменилась: ядро
 *  хранит её при курсоре, не разбирая (null — памяти больше нет), и отдаёт движку нового Host (StartOpts.kept). parts — то, чего копится много: каждая
 *  часть хранится своей строкой под своим именем, и шаг называет только изменившиеся (null — части больше нет): запись стоит нового, а не накопленного. */
export type Step = {
  records: EngineRecord[]; live: Live[]; lines: Line[];
  state?: SessionState; taken?: string[]; back?: string[]; answered?: boolean; ended?: boolean; conversation?: string; cleared?: boolean; moved?: boolean; unfit?: string; quiet?: boolean; queued?: boolean;
  seq?: number; upto?: number; keep?: unknown; parts?: Array<[name: string, value: unknown]>;
};

/** Вложение: имя и текст. Как поставить его перед словами сообщения — блоком текста, ресурсом, — знает движок. */
export type Attached = { name: string; text: string };

/** Ввод сессии: номер сообщения, содержимое и поля срочности — их понимает движок. carry — вложения, которые уходят с этим сообщением,
 *  перед его словами. attach — сам ввод есть вложение с этим именем, содержимое — его текст: ход идёт, и оно уходит харнесу на границе
 *  шага; такой ввод получает только движок, чей харнес берёт ввод посреди хода (Engine.steps).
 *  order — ввод есть приказ харнесу: сжать разговор или начать его заново. Чем приказ дать харнесу — командой во ввод, запросом
 *  процессу, — знает движок; содержимое такого ввода — слова для записи разговора, харнесу они не идут. */
export type Input = { id: string; content: unknown; attach?: string; carry?: Attached[]; order?: Order } & Record<string, unknown>;

/** Содержимое ввода блоками харнеса: текст и картинки, остального agy и Codex не принимают. Вид картинки у каждого свой. */
export function blocksOf(content: unknown, image: (data: string, mime: string) => unknown): unknown[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return (Array.isArray(content) ? content : []).flatMap((b: { type?: string; text?: string; source?: { data?: string; media_type?: string } }): unknown[] =>
    b?.type === "text" && typeof b.text === "string" ? [{ type: "text", text: b.text }]
    : b?.type === "image" && b.source?.data ? [image(b.source.data, b.source.media_type ?? "image/png")]
    : []);
}

/** Строка процесса как JSON; не JSON — ничего. */
export function jsonOf(line: Uint8Array): any {
  try {
    return JSON.parse(Buffer.from(line.buffer, line.byteOffset, line.byteLength).toString("utf8"));
  } catch {
    return undefined;
  }
}

/** Чьё сообщение несёт строка ввода процесса. Движок называет примету строки (expect), когда отдаёт сообщение харнесу; шлюз ввода
 *  держателя спрашивает о каждой строке (of): управляющие строки харнеса примет не несут. Пока примет нет, строки не читаются. */
export function lineOwners(): { expect(sign: string, id: string): void; of(line: Uint8Array): string | undefined; waits(id: string): boolean } {
  const signs = new Map<string, string>();
  return {
    expect: (sign, id) => void signs.set(sign, id),
    /** строка этого сообщения шлюз ещё не проходила; спросившему отвечают один раз */
    waits(id) {
      for (const [sign, of] of signs) if (of === id) return signs.delete(sign), true;
      return false;
    },
    of(line) {
      if (!signs.size) return undefined;
      const bytes = Buffer.from(line.buffer, line.byteOffset, line.byteLength);
      for (const [sign, id] of signs) if (bytes.includes(sign)) return signs.delete(sign), id;
      return undefined;
    },
  };
}

/** Правка живой сессии словами документа: режим разрешений и настройки (effort, fast, style, thinking). */
export type Tuning = { mode?: string; effort?: unknown; fast?: unknown; style?: unknown; thinking?: unknown };

/** Действие над живым разговором, которое исполняет движок: действия договора session.call, кроме restart (процесс
 *  перезапускает само ядро), и два действия ядра — clear (харнес начинает разговор заново) и restoreFiles (вернуть файлы к сообщению харнеса; args: номер сообщения, «только показать»; ответ — Restored).
 *  Как действие дать харнесу — методом процесса (Wire.act) или приказом во вводе (Input.order), — знает движок.
 *  У compact и clear args[0] — когда (When): не назван — compact за идущим ходом, clear сейчас. */
export type CallMethod = Exclude<SdkMethod, "restart"> | "clear" | "restoreFiles";
/** Действия, которые идут харнесу приказом через очередь ввода сессии, а не живому процессу: сжать разговор и начать его заново.
 *  Очередь переживает перезапуск процесса и держит порядок (When). */
export type Order = "compact" | "clear";
/** Когда действие над разговором встаёт во ввод: now — прервав идущий ход, next — за ним, later — после всего ждущего ввода. */
export type When = "now" | "next" | "later";
export const whenOf = (v: unknown, otherwise: When): When => (v === "now" || v === "next" || v === "later" ? v : otherwise);

/** Что харнес умеет: по каждому действию над разговором и по каждой настройке — true либо причина словами, почему нет. Запись полная:
 *  движок, пропустивший действие или настройку, не собирается. Отказ «харнес не умеет» со словами причины говорит ядро (session.ts) —
 *  до движка такое действие не доходит. */
export type Able = { acts: Record<CallMethod, true | string>; tunes: Record<keyof Tuning, true | string>; /** кончить ход вместе с последним вызовом: инструмент turn_end */ turnEnd: true | string; /** показать модели инструкции серверов инструментов */ serverWords: true | string };
/** Харнес не умеет того, чего запись Able знать не может: метода по имени (Wire.call) или функции, пропавшей из его программы.
 *  Причина — словами; отказом её делает ядро, там же, где отказ по записи. */
export class Unable extends Error {}

/** Место отката в памяти харнеса (вопрос rewindPoint: Engine.ask, args: номер сообщения харнеса; без номера — весь разговор).
 *  gone — сколько ходов уйдёт; kept — сообщение, которым кончится память (нет — уходит всё: разговор начинается заново).
 *  Сообщения нет — отказ not_found; это ответ инструмента — bad_input. */
export type Cut = { gone: number; kept?: string };

/** Файл памяти разговора: путь от корня; bytes — к разговору относится только столько байт от начала, дальше в файле чужое; copy — файл
 *  пишется на месте, и читать его можно только копией: её снимает харнес в файл to. */
export type MemoryFile = { path: string; bytes?: number; copy?: (to: string) => Promise<unknown> };

/** Возврат файлов к сообщению: что изменится (изменилось) либо no — почему файлы не вернуть. */
export type Restored = { files: string[]; plus: number; minus: number } | { no: string };

/** Ответ действия по форме договора: сверка — здесь и только здесь, клиент ответ второй раз не разбирает. Мимо формы — отказ с именем поля. */
export function formed(method: SdkMethod, value: unknown): unknown {
  const r = CALL_REPLY[method].safeParse(value);
  if (r.success) return r.data;
  const at = r.error.issues[0]!;
  throw new Refusal("sdk_error", `${method}: ответ харнеса мимо формы договора — поле ${at.path.join(".") || "ответ"}: ${at.message}`);
}
/** Ответы на вопросы модели словами: вопрос → ответ. Отказ со словами — тот же ответ на каждый: иначе модель узнает только, что вопрос снят, а
 *  что делать вместо него — нет. Снят без слов — ответа нет. */
export function answersTo(questions: Array<{ question: string }>, r: PermissionResult): Record<string, string> | undefined {
  if (r.behavior === "allow") return (r.updatedInput?.answers ?? {}) as Record<string, string>;
  return "message" in r ? Object.fromEntries(questions.map((q) => [q.question, r.message])) : undefined;
}

export type Filled = { used: number; size: number };
/** Занятость контекста у харнеса, который зовёт её одним числом: частей у неё нет, строка одна. */
export function filledOf(who: string, filled: Filled | undefined): unknown {
  if (!filled) throw new Unable(`занятость контекста ${who} называет с первым ходом разговора: хода ещё не было`);
  return formed("contextUsage", { used: filled.used, max: filled.size, parts: [{ name: "Разговор", tokens: filled.used }] });
}

/** Один запуск процесса харнеса глазами ядра. */
export type Wire = {
  /** события процесса по порядку; поток кончается с процессом */
  steps: AsyncIterable<Step>;
  /** процесс готов принимать ввод; false — отказал или вышел раньше */
  ready(): Promise<boolean>;
  /** прервать идущий ход: его конец — «прерван» */
  interrupt(): Promise<void>;
  /** закрыть ввод: процесс выходит сам */
  close(): void;
  /** метод харнеса по его имени — для ядра и модулей: чего он не умеет — Unable со словами причины */
  call(name: string, args: unknown[]): Promise<unknown>;
  /** действие договора session.call: ответ приведён к форме метода и сверен с ней. Действие, которого харнес не умеет (Engine.able), сюда не приходит */
  act(method: Exclude<CallMethod, Order>, args: unknown[]): Promise<unknown>;
  /** почему приказ сейчас не исполнить, хотя харнес его умеет (Engine.able): причина словами — просивший получает отказ, а не «принято» */
  barred?(order: Order): string | undefined;
  /** правка режима и настроек живому процессу: true — применена; false — харнес применяет её только новым процессом. Настройка, которой у харнеса нет (Engine.able), сюда не приходит */
  tune(t: Tuning): Promise<boolean>;
};

/** Запуск, общий для харнесов: собран ядром из вкладов модулей. env — окружение процесса; servers — серверы инструментов по именам;
 *  append — добавка к системному промпту; proxy — адрес двери посредника машины: туда харнес шлёт вызовы модели; secrets — секреты посредника
 *  для этого запуска по имени, чей секрет (договор SecretId): секрет самой сессии — под её номером, остальные — те, что назвал движок;
 *  model — имя модели для процесса; window — её окно, токены;
 *  mode — режим разрешений документа;
 *  decide и elicit — вопрос о разрешении действия и форма сервера инструментов: их решает ядро;
 *  points — точки хода сессии, сведённые ядром из точек модулей в одну пару: как дать точку харнесу, знает движок. */
export type Launching = {
  env: Record<string, string | undefined>; servers: Record<string, unknown>; append?: string; proxy: string; secrets: Record<string, string>; model?: string; window?: number; mode: Mode;
  decide(tool: string, input: Record<string, unknown>, opts: Record<string, unknown>): Promise<PermissionResult>;
  elicit(request: Record<string, unknown>, opts: { signal: AbortSignal; requestId: string }): Promise<unknown>;
  points: ModulePoints;
};

export type StartOpts = Launching & {
  callsign: string;
  /** постоянный номер сессии: по нему посредник узнаёт её секрет и её вызовы */
  serial: string;
  /** свой разговор харнеса и папка сессии; ran — папка, где этот разговор работал последним: харнес, чей разговор помнит её рядом с новой, продолжает его копией */
  id: string; cwd: string; ran?: string;
  start: Launch;
  /** подключение (attach) застало ход: его конец придёт от процесса. Без него сессия после подключения свободна */
  busy?: boolean;
  /** fork — чья память копируется; upto — до какого сообщения харнеса она берётся; title — заголовок нового разговора */
  fork?: string; upto?: string; title?: string;
  /** вклады модулей в форме опций Claude Code (настройки): их понимает только его движок */
  options: Record<string, unknown>;
  /** ввод сессии: следующее сообщение движок берёт, только когда процесс может его принять, — взятое считается отданным харнесу */
  input: AsyncIterable<Input>;
  /** Ввод той же очереди для синхронного запроса между шагами. До Step.taken сообщения остаются у ядра. */
  stepInput(): Input[];
  /** что прежний Host отдал этому же процессу, а ход ещё не взял */
  given: string[];
  /** строка ввода с сообщением id уходит держателю под номером seq: ядро пишет номер при сообщении — до отправки строки */
  mark(id: string, seq: number): void;
  /** Ответ Host на запрос программы из куска вывода unit уходит строкой ввода seq: ядро пишет номер при куске — до отправки строки. */
  answer(unit: number, seq: number): void;
  /** Кусок вывода unit пришёл повторно, а ответ на его запрос держатель уже принял: запрос второй раз не исполняется и не отвечается. */
  answered(unit: number): boolean;
  /** Память движка, сохранённая прежним Host при курсоре (Step.keep): есть только у подключения к тому же держателю. Форму проверяет
   *  движок: не его — процесс снимается, сессия начинает начисто. */
  kept?: unknown;
  /** Её части (Step.parts), какими их сохранил прежний Host. */
  parts?: Array<[string, unknown]>;
  /** процесс харнеса у держателя: движок называет команду, ядро решает — поднять новый или подключиться к пережившему подмену Host */
  hold(o: { command: string; args: string[]; cwd?: string; env: Record<string, string | undefined> }): Hold;
  /** номера сообщений, которые ядро само положило во ввод: их запись ведёт ядро */
  sent(id: string): boolean;
  now(): number;
};

export interface Engine {
  /** имя харнеса: оно стоит в записях разговора и в журнале */
  readonly harness: string;
  /** версия программы харнеса: с именем харнеса и путём её файла идёт в запись о процессе сессии — кто программу называет, тот её держит на диске */
  readonly version: string;
  /** Берёт ли харнес ввод между шагами из потока input; иначе он сам запрашивает его через stepInput. */
  readonly steps: boolean;
  /** Сколько знаков прошлого разговора харнес донесёт модели одним разом, когда это меньше окна модели; не назван — сколько вместит окно. */
  readonly room?: number;
  /** Чьи секреты посредника, кроме секрета самой сессии, нужны запуску этого харнеса (договор SecretId): ядро спрашивает их перед запуском. */
  readonly secrets?: readonly string[];
  /** Что харнес умеет из действий над разговором и настроек; чего нет — с причиной. */
  readonly able: Able;
  /** Своё харнеса на машине до первого запуска: дверь событий хуков agy, срок хранения разговоров Claude. */
  open?(): Promise<void>;
  /** Поднять процесс. Бросает, если процесса нет и не будет. */
  start(o: StartOpts): Wire;
  /** у разговора есть память: по ней решают, продолжать его или начинать */
  has(id: string): Promise<boolean>;
  /** Память харнеса на диске машины. files — файлы памяти разговора и их корень (разговора ещё нет — пусто); kids — и память его субагентов,
   *  отдельных разговоров, которых drop уносит вместе с ним; place — куда и что из файлов снимка
   *  лечь, чтобы разговор встал в рабочей папке, и под каким номером он встанет (разговор на машине ушёл от снимка — номер новый): кладёт ядро; drop — убрать память разговора: всё, что харнес держит под его
   *  номером, и разговоры его субагентов; памяти нет — ничего не делает. На разговоре стоит чужой — отказ. */
  readonly memory: { files(id: string, kids?: boolean): { root: string; files: MemoryFile[] }; place(id: string, cwd: string, files: Map<string, Buffer>): { id: string; root: string; files: Map<string, Buffer> }; drop(id: string): Promise<void> };
  /** Вопрос харнесу о разговоре, которому процесс не нужен; undefined — такого вопроса у харнеса нет. rewindPoint — место отката (Cut). upto — память после отката ещё хранит ушедшее. */
  ask(name: string, id: string, args: unknown[], upto?: string): Promise<unknown> | undefined;
}

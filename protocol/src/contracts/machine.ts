// Запросы машине: аккаунты, профили, точки, скрипты, сама машина, keeper.
import { Callsign, Done, frame, KeeperAddr, MachineAddr, request, z } from "../define.ts";
import { KeeperState } from "../wire.ts";
import { ProxyRule, RuleScope } from "./rewrite.ts";

const toMachine = z.object({ to: MachineAddr });

/* ===== Аккаунты (host-accounts) ===== */

/** Окно лимита аккаунта Claude, как его назвал последний ответ Claude этой машине. Доли 0..1; resets и at — мс.
 *  Имена: seven_day — неделя, seven_day_overage_included — окно Fable, five_hour — пять часов.
 *  У недели: fable — сколько из неё потратил Fable. */
export const Limit = z.object({
  name: z.string(), used: z.number(), resets: z.number().optional(), at: z.number().optional(), fable: z.number().optional(),
  /** У недели канала — итог правила машины, страница его только рисует: due — срок, час, к которому надо потратить лимит, мс;
   *  pace — какая доля должна быть потрачена к этому часу: потрачено меньше — аккаунт недобирает. */
  due: z.number().optional(), pace: z.number().optional(),
});
/** Имя окна лимита словами — для строк журнала машины. */
export const LIMIT_WORD: Record<string, string> = {
  seven_day: "неделя", seven_day_overage_included: "окно Fable", five_hour: "пять часов",
  "gemini-weekly": "неделя Gemini", "gemini-5h": "пять часов Gemini", "3p-weekly": "неделя Claude и GPT", "3p-5h": "пять часов Claude и GPT",
};
/** Аккаунт глазами машины: имя — его почта, она же имя ключа флота; kind — вид: claude или gemini. Числа — только из ответов провайдера машинам флота.
 *  Настройки аккаунта — режимы каналов, план, окно — называет только список ключей (keys.list). */
export const Account = z.object({
  name: z.string(), kind: z.string().optional(),
  /** токен принят; нет — why называет причину */
  ok: z.boolean(),
  why: z.string().optional(),
  limits: z.array(Limit),
  /** Claude ответил «аккаунт полон»: новые и остывшие сессии его пропускают, пока вызовов на нём не станет меньше */
  full: z.boolean().optional(),
});
export type Account = z.infer<typeof Account>;

export const accountList = request("account.list", {
  owner: "host-accounts", target: "machine", tool: "Аккаунты Claude флота через эту машину, в порядке траты — сверху тот, кого возьмёт новая сессия; у аккаунта due — срок, к которому надо потратить лимит, pace — сколько должно быть потрачено к этому часу (потрачено меньше — аккаунт недобирает). Окна лимитов — общие для флота (последние ответы Claude любой машине; аккаунт без свежих чисел машина пробует сама), принят ли токен этой машиной, полон ли аккаунт. Аккаунт с двумя выключенными каналами машина не спрашивает: его числа — последние известные. fresh: true — спросить окна у Claude заново у каждого включённого аккаунта, и у закрытого: после ручного сброса лимитов. Какая сессия на каком аккаунте — поле account её строки; режимы каналов аккаунта, план и порядок — в keys_list.", example: { to: "@laptop" }, reads: true,
  input: toMachine.extend({ fresh: z.boolean().optional() }), output: z.object({ accounts: z.array(Account) }),
});
export const keyCheck = request("key.check", {
  owner: "host-proxy", target: "machine",
  input: z.object({ to: MachineAddr, name: z.string() }), output: z.object({ ok: z.boolean(), word: z.string() }),
});

/* ===== Правила прокси модели (host-proxy) ===== */

/** Проверка правил на тексте тем же движком, что у прокси: страница движок не повторяет. Без rules — правила флота как есть.
 *  flaws — ошибки правил по имени (негодная регулярка); hits — сколько раз сработало каждое. */
export const rulesTest = request("rules.test", {
  owner: "host-proxy", target: "machine",
  input: z.object({ to: MachineAddr, text: z.string(), scope: RuleScope.optional(), model: z.string().optional(), rules: z.array(ProxyRule.partial().extend({ name: z.string() })).optional() }),
  output: z.object({ after: z.string(), hits: z.record(z.string(), z.number()), flaws: z.record(z.string(), z.string()) }),
});

/* ===== Профили (host-profiles) ===== */

/** Имя кусочка — репозиторий и папка в нём: team/profiles/ops → team/profiles и ops. Выход из папки и короткое имя — не кусочек. */
export function splitPiece(id: string): { repo: string; folder: string } | null {
  const parts = id.split("/");
  if (parts.length < 3 || parts.some((p) => !p || p === "." || p === "..")) return null;
  return { repo: parts.slice(0, 2).join("/"), folder: parts.slice(2).join("/") };
}

export const Piece = z.object({
  id: z.string(),
  repo: z.string(),
  title: z.string().optional(),
  about: z.string().optional(),
  /** что внутри: скилы, агенты, команды, хуки, серверы MCP, память, настройки */
  has: z.record(z.string(), z.number()).optional(),
  rev: z.string().optional(),
  ok: z.boolean(),
  why: z.string().optional(),
});
export type Piece = z.infer<typeof Piece>;

/** Клон репозитория кусочков на машине: wait — ещё не сводился; conflict — слияние ждёт сессию; error — шаг op не прошёл. */
export const RepoClone = z.object({
  repo: z.string(), state: z.enum(["ok", "wait", "conflict", "error"]), op: z.string().optional(), files: z.array(z.string()).optional(),
  error: z.string().optional(), dir: z.string().optional(), at: z.number().optional(),
});
export type RepoClone = z.infer<typeof RepoClone>;

export const profileList = request("profile.list", {
  owner: "host-profiles", target: "machine", tool: "Кусочки профиля на машине: репозитории с плагинами, настройками и памятью; repos — состояние клонов.", example: {"to":"@laptop"}, reads: true,
  input: toMachine, output: z.object({ pieces: z.array(Piece), repos: z.array(RepoClone).optional() }),
});
/** «Свести сейчас»: все репозитории машины или только те, чьи кусочки у сессии session. */
export const profileSync = request("profile.sync", {
  owner: "host-profiles", target: "machine", tool: "Свести клоны кусочков на машине с GitHub сейчас: session — только репозитории кусочков этой сессии.", example: {"to":"@laptop"},
  input: z.object({ to: MachineAddr, session: Callsign.optional() }), output: z.object({ repos: z.array(RepoClone) }),
});
const Won = z.object({ value: z.unknown(), from: z.string(), lost: z.array(z.object({ value: z.unknown(), from: z.string() })) });
/** Просмотр набора. items — плоский список; остальное — подробности: prompt — агент и стиль, tree — дерево наборов,
 *  settings — значение-победитель и проигравшие, files — файлы кусочка, other — файлы, которые Claude не подключит («потеряно»), near — добавка к промпту о памяти. */
export const profileView = request("profile.view", {
  owner: "host-profiles", target: "machine", tool: "Что получится у сессии с этим набором кусочков: скилы, агенты, серверы, настройки.", example: {"to":"@laptop","pieces":["example/profiles/base"]}, reads: true,
  input: z.object({ to: MachineAddr, pieces: z.array(z.string()) }),
  output: z.object({
    items: z.array(z.object({ kind: z.string(), name: z.string(), piece: z.string(), path: z.string().optional(), about: z.string().optional() })),
    prompt: z.object({ agent: z.object({ name: z.string(), from: z.string(), path: z.string().optional() }).optional(), style: z.object({ name: z.string(), from: z.string(), found: z.boolean(), path: z.string().optional() }).optional(), append: z.string().optional() }).optional(),
    tree: z.array(z.unknown()).optional(),
    settings: z.record(z.string(), Won).optional(),
    files: z.record(z.string(), z.array(z.object({ path: z.string(), size: z.number() }).loose())).optional(),
    other: z.array(z.object({ from: z.string(), path: z.string() })).optional(),
    /** мера индекса памяти каждого кусочка набора против пределов Claude: считает машина, страница показывает готовое */
    memory: z.array(z.object({ piece: z.string(), path: z.string(), lines: z.number(), bytes: z.number(), maxLines: z.number(), maxBytes: z.number(), over: z.boolean() })).optional(),
  }),
});
export const profileFile = request("profile.file", {
  owner: "host-profiles", target: "machine",
  input: z.object({ to: MachineAddr, piece: z.string(), path: z.string() }), output: z.object({ text: z.string() }),
});

/* ===== Точки на машине (host-points) ===== */

export const pointsSave = request("points.save", {
  owner: "host-points", target: "session",
  tool: "Сохранить точку сессии в архив сейчас. label — подпись точки; stop — после точки остановить сессию; interrupt — прервать идущий ход перед точкой. Ответ: point — номер точки.", example: {"to":"site@laptop","label":"перед рефакторингом"},
  /** move — точка для переноса на другую машину: ход прерывается, сессия останавливается; ведущий пары с ведомым — отказ has_wing */
  input: z.object({ to: Callsign, label: z.string().optional(), stop: z.boolean().optional(), interrupt: z.boolean().optional(), move: z.boolean().optional() }),
  /** same — с прошлой точки ничего не изменилось: новая не записана, point — прежняя. talk и seq — разговор флота сессии и место его последней записи:
   *  с них продолжает машина, на которую сессию переносят */
  output: z.object({ point: z.string(), same: z.boolean().optional(), talk: z.string().optional(), seq: z.number().optional() }),
});
/* ===== Скрипты (host-shell) ===== */

/** Снимок запуска. state: killed — снят запросом или остановкой Host, timeout — вышел предел timeout, stopped — снят пределом жизни запуска.
 *  out — stdout и stderr вместе, по порядку; stdout и stderr — они же раздельно; files — файлы, которые скрипт положил в папку $SB_OUT. */
export const Run = z.object({
  run: z.string(), state: z.enum(["running", "done", "failed", "killed", "timeout", "stopped"]), code: z.number().optional(),
  out: z.string().optional(), stdout: z.string().optional(), stderr: z.string().optional(), started: z.number(), ended: z.number().optional(), ms: z.number().optional(),
  files: z.array(z.object({ name: z.string(), size: z.number(), base64: z.string().optional() })).optional(),
});
export const shellRun = request("shell.run", {
  owner: "host-shell", target: "machine",
  tool: "Выполнить скрипт на машине. Бери для команды на другой машине; на своей быстрее обычный Bash. script — текст, cwd — папка, shell — bash, powershell, pwsh или node, stdin — ввод скрипта, timeout — предел работы в секундах, wait — ждать конца до стольких секунд (иначе вернётся номер запуска, запуск идёт в фоне: о его конце придёт <fleet kind=\"news\">). Файлы, которые скрипт положит в папку из переменной SB_OUT, вернутся в ответе; картинки — изображениями. Ответ: run — номер запуска, state, code, out.", example: {"to":"@server","script":"df -h","wait":30},
  input: z.object({
    to: MachineAddr, script: z.string(), cwd: z.string().optional(), wait: z.number().optional(), shell: z.enum(["bash", "powershell", "pwsh", "node"]).optional(),
    stdin: z.string().optional(), timeout: z.number().optional(),
  }),
  output: Run,
});
export const shellWait = request("shell.wait", {
  owner: "host-shell", target: "machine", tool: "Дождаться конца запуска скрипта: run — номер запуска из shell_run, wait — сколько секунд ждать. Ответ — как у shell_run.", example: {"to":"@server","run":"r3k1"}, reads: true,
  input: z.object({ to: MachineAddr, run: z.string(), wait: z.number().optional() }), output: Run,
});
export const shellKill = request("shell.kill", {
  owner: "host-shell", target: "machine", tool: "Снять запуск скрипта: run — номер запуска из shell_run.", example: {"to":"@server","run":"r3k1"},
  input: z.object({ to: MachineAddr, run: z.string() }), output: Run,
});
export const shellInfo = request("shell.info", {
  owner: "host-shell", target: "machine", tool: "Что это за машина: ОС, оболочки, папка пользователя.", example: {"to":"@laptop"}, reads: true,
  input: toMachine,
  output: z.object({ os: z.string(), shells: z.array(z.string()), home: z.string(), node: z.string().optional(), found: z.array(z.object({ shell: z.string(), path: z.string(), version: z.string().nullable() })).optional() }),
});

/* ===== Машина (host-machine) ===== */

export const machineDirs = request("machine.dirs", {
  owner: "host-machine", target: "machine",
  input: z.object({ to: MachineAddr, path: z.string().optional() }),
  output: z.object({ path: z.string(), dirs: z.array(z.string()), recent: z.array(z.string()).optional(), git: z.boolean().optional() }),
});
export const JournalLine = z.object({ t: z.number(), part: z.string(), level: z.enum(["info", "warn", "error"]), msg: z.string() }).loose();
export const machineJournal = request("machine.journal", {
  owner: "host-machine", target: "machine", tool: "Журнал машины: строки Host, Keeper и держателей, новые первыми. part — чей (host, keeper), level — info, warn или error, session — только об этой сессии, before и since — время в мс, limit — сколько строк. Ответ: lines и more.", example: {"to":"@laptop","level":"warn","limit":50}, reads: true,
  input: z.object({
    to: MachineAddr, part: z.string().optional(), level: z.enum(["info", "warn", "error"]).optional(), before: z.number().optional(), limit: z.number().optional(),
    /** только строки этого сквозного номера запроса; имя trace занято конвертом */ of: z.string().optional(),
    /** только строки этой сессии */ session: Callsign.optional(),
    /** не раньше этого времени, мс */ since: z.number().optional(),
    /** вид строки: stop — остановки и сбои, refuse — отказы запросам, note — остальное */ kind: z.enum(["stop", "refuse", "note"]).optional(),
  }),
  output: z.object({ lines: z.array(JournalLine), more: z.boolean() }),
});

/** Числа Host за минуту: сессии по состояниям, очередь ввода, время ответа провайдера (до первых заголовков), сбои и возобновления процессов. */
export const HostMetrics = z.object({
  at: z.number(),
  build: z.number().optional(),
  /** сколько сессий в каждом состоянии */
  sessions: z.record(z.string(), z.number()),
  /** сообщений, ждущих во вводе всех сессий */
  queue: z.number(),
  provider: z.object({ n: z.number(), p50: z.number(), p95: z.number(), failed: z.number(), retries: z.number() }),
  /** записи хранилища Host за окно: число и время записи базы, мс; у строки Host прежней сборки поля нет */
  store: z.object({ n: z.number(), p50: z.number(), p95: z.number() }).optional(),
  /** процесс claude вышел сам; из них возобновлено */
  crashes: z.number(),
  resumes: z.number(),
});
export type HostMetrics = z.infer<typeof HostMetrics>;
export const machineMetrics = request("machine.metrics", {
  owner: "host-machine", target: "machine", tool: "Числа Host машины за последнюю минуту: сессии по состояниям, очередь ввода, время ответа провайдера, сбои процессов.", example: {"to":"@laptop"}, reads: true,
  input: toMachine, output: HostMetrics,
});

/* ===== Keeper ===== */

export const keeperState = request("keeper.state", {
  owner: "keeper", target: "keeper", tool: "Состояние Keeper машины: какая сборка Host стоит, работает ли он.", example: {"to":".keeper@laptop"}, reads: true,
  input: z.object({ to: KeeperAddr }),
  output: KeeperState,
});

/** Перезапустить Host той же сборки: остановить и запустить; упавший — поднять. Сессии живут в держателях. Только владелец машины или админ. */
export const hostRestart = request("host.restart", {
  owner: "keeper", target: "keeper", ownerOnly: true, tool: "Перезапустить Host машины: to — keeper вида .keeper@laptop. Сессии не останавливаются.", example: {"to":".keeper@laptop"},
  input: z.object({ to: KeeperAddr }), output: Done,
});

/** «Спроси план»: служба выпусков → Keeper, без данных. */
export const planChanged = frame("plan.changed", { owner: "builds", payload: z.object({}) });
/** Виды «изменилось»: что перечитывает машина и какая служба это шлёт. named — у вида есть имя: проект.
 *  Строка таблицы — один вид одного хозяина: служба перестала слать — строка удаляется, функции ниже не меняются. */
export const CHANGED = {
  /** документы проекта, имя — проект: что именно изменилось, компьютер сессии узнаёт сверкой (doc.session) */
  docs: { owner: "docs", named: true },
  /** ключи флота и их порядок */
  keys: { owner: "keys", named: false },
  /** репозитории профилей */
  repos: { owner: "github", named: false },
  /** правила переписывания запросов к моделям */
  rewrite: { owner: "rewrite", named: false },
  /** человек нажал «обновить лимиты»: кадр несёт час нажатия at — посредник машины пробует аккаунты, чьи окна старше него */
  limits: { owner: "keys", named: false },
} as const;
export type ChangedKind = keyof typeof CHANGED;
type NamedKind = { [K in ChangedKind]: (typeof CHANGED)[K]["named"] extends true ? K : never }[ChangedKind];
export type Changed = { kind: ChangedKind; name?: string; /** час события, мс: у вида limits */ at?: number };
/** Поле what кадра changed: вид или «вид/имя». Службы строят его этой функцией, Host разбирает парной changedKind. */
export function changedWhat(kind: NamedKind, name: string): string;
export function changedWhat(kind: Exclude<ChangedKind, NamedKind>): string;
export function changedWhat(kind: ChangedKind, name?: string): string {
  return name === undefined ? kind : `${kind}/${name}`;
}
/** Разбор what в объявленный вид; строка вне видов, вид без своего имени или с чужим — null. */
export function changedKind(what: unknown): Changed | null {
  if (typeof what !== "string") return null;
  const cut = what.indexOf("/");
  const kind = cut < 0 ? what : what.slice(0, cut);
  if (!Object.hasOwn(CHANGED, kind)) return null;
  const name = cut < 0 ? undefined : what.slice(cut + 1);
  if (CHANGED[kind as ChangedKind].named ? !name : name !== undefined) return null;
  return name === undefined ? { kind: kind as ChangedKind } : { kind: kind as ChangedKind, name };
}
/** «Изменилось»: служба сменила свои записи. Машинам кадр идёт с what — Host перечитывает названное;
 *  страницам — без what: чьи записи, говорит адрес from (serviceOf). at — час события, мс: его несёт вид limits. */
export const changed = frame("changed", { owner: "platform", payload: z.object({ what: z.string().refine((w) => !!changedKind(w), "what — объявленный вид (CHANGED)").optional(), at: z.number().optional() }) });

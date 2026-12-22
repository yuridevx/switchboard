// Службы: выпуски, журнал флота, архив сессий, связь с людьми, настройки, ключи флота, GitHub, аналитика, наблюдение.
import { Callsign, Done, Empty, Name, Person, request, SiteName, z } from "../define.ts";
import { Hash, Spec } from "./session.ts";
import { HostMetrics } from "./machine.ts";
import { Note } from "./note.ts";
import { ProxyRule, RuleScope } from "./rewrite.ts";
import { type KeeperState, Plan, ProgramName, Serial } from "../wire.ts";
import type { MachineRow } from "./fleet.ts";

/* ===== Выпуски (builds) ===== */

/** Файл сборки. Файл части машины (сборка с частями) называет ещё отпечаток кода части (print) и сборку, в которой он собран (build):
 *  отпечаток не изменился — новая сборка называет прежний файл и прежний номер; needs — программы, на которых часть работает.
 *  Имя говорит, чей файл: <часть>.tgz — архив части, которую Keeper ведёт процессом, keeper-<ос>-<процессор>[.exe] — часть keeper под
 *  свою систему. */
export const BuildFile = z.object({ name: z.string(), sha256: Hash, size: z.number(), print: z.string().optional(), build: z.number().optional(), needs: z.array(z.object({ name: ProgramName, version: z.string() })).optional() });
export type BuildFile = z.infer<typeof BuildFile>;
/** Часть машины, чей это файл сборки: keeper-… — keeper; архив <часть>.tgz, который называет свои программы, — эта часть. Архив без
 *  программ запустить не на чем — частью плана он не называется (посредник сборок до того, как каталог стал класть его в план). */
export const partOf = (f: Pick<BuildFile, "name" | "needs">): string | undefined =>
  f.name.startsWith("keeper-") ? "keeper" : f.name.endsWith(".tgz") && f.needs ? f.name.slice(0, -".tgz".length) : undefined;
/** Части назначенной сборки: имя части → отпечаток кода и сборка, где собран её файл. rev — ревизия назначения: её знает только тот, кто назначал. */
export type Assigned = { rev?: number; [part: string]: Pick<BuildFile, "print" | "build"> | number | undefined };
/** Части сборки каталога; файл Keeper у каждой системы свой, отпечаток кода у них один. */
export const buildParts = (files: BuildFile[]): Record<string, Pick<BuildFile, "print" | "build">> =>
  Object.fromEntries(files.flatMap((f) => { const part = partOf(f); return part ? [[part, { print: f.print, build: f.build }]] : []; }));
/** Имена частей назначения: всё, что оно называет, кроме ревизии. */
export const assignedParts = (want: Assigned): string[] => Object.keys(want).filter((name) => name !== "rev");
/** Чего машине не хватает до назначенной сборки, словами: пусто — встала. Правило одно: его зовут выкладка и страница.
 *  Встала — служба машины (Keeper) исполнила эту или более позднюю ревизию, отпечатки её частей — те, что в сборке, каждая часть, которую
 *  она ведёт процессом, готова, а Host вышел на связь со сборкой своей части. Номера сборок не сверяются: часть, чей код не менялся,
 *  сборка называет прежним файлом с прежним номером. state — ответ keeper.state, null — служба не ответила; row — строка машины в картине. */
export function behind(state: KeeperState | null, row: Pick<MachineRow, "online" | "build" | "kind"> | undefined, want: Assigned): string {
  if (!state) return "служба машины не отвечает";
  const part = (name: string) => state.parts?.find((p) => p.name === name), print = (name: string) => (want[name] as BuildFile | undefined)?.print;
  const title = (name: string) => (name === "host" ? "Host" : "часть " + name);
  const keeper = part("keeper");
  // Keeper прежнего вида частей не называет: машина на переходе — ставит Host и Keeper сборки по мосту прежних полей
  if (!keeper) return `Keeper машины не читает части (сборка Keeper ${state.build})`;
  // ревизия одна на флот и растёт с каждым назначением, чужим тоже (закрепили другую машину): исполнена эта или более поздняя
  if (want.rev !== undefined && !((state.rev ?? -1) >= want.rev)) return `ревизия ${want.rev} не исполнена (названа ${state.rev ?? "никакая"})`;
  if (keeper.print !== print("keeper")) return "файл Keeper не тот, что в сборке";
  // машина для скриптов: в её плане один Keeper — остальных частей сборки и Host на связи у неё не ждут
  if (row?.kind === "scripts") return "";
  for (const name of assignedParts(want).filter((n) => n !== "keeper")) {
    const p = part(name);
    if (p?.print !== print(name)) return `${title(name)} — не та, что в сборке`;
    if (p!.state !== "ready") return `${title(name)} ${p!.state}`;
  }
  const host = part("host");
  return row?.online && row.build === host?.build ? "" : `Host сборки ${host?.build} не на связи`;
}
/** Слово сбоя части в журнале флота: его пишет машина с причиной, по нему зовут админов и кончают ожидание выкладки. */
export const failWord = (part: string): string => part + ".failed";
/** Программа поставки под систему: архив tar.gz с одним файлом <имя>[.exe], лежит в хранилище флота по отпечатку содержимого. */
export const BuildProgram = z.object({ name: ProgramName, version: z.string(), os: z.enum(["windows", "linux"]), arch: z.string(), sha256: Hash, size: z.number() });
export type BuildProgram = z.infer<typeof BuildProgram>;
/** digest — отпечаток кода, из которого сборка собрана: по нему сверяют «в дереве то же, что загружено»; parts — файлы частей сборки с частями. */
export const Build = z.object({ build: z.number(), at: z.number(), commit: z.string().optional(), note: z.string().optional(), digest: z.string().optional(), files: z.array(z.string()), parts: z.array(BuildFile).optional() });
export const buildsList = request("builds.list", {
  owner: "builds", target: "service", tool: "Сборки флота: какая стоит (stable) и какие машины закреплены на другой.", example: {}, reads: true,
  input: Empty,
  // programs — версии программ, которые каталог уже знает: сборщик грузит только остальные
  output: z.object({ stable: z.number().nullable(), pins: z.record(z.string(), z.number()), builds: z.array(Build), programs: z.array(BuildProgram) }),
});
/** Запись сборки и ссылки для загрузки её файлов (CI). Файл части и программа лежат по отпечатку содержимого: ссылка — под ключом sha256
 *  и только на то, чего в хранилище флота ещё нет — из файлов сборки, её программ и программ каталога, которые нужны её частям.
 *  Сборка с частями записана, когда ссылок в ответе нет: чего-то не хватает — каталог её не знает; сборщик грузит недостающее и
 *  повторяет запрос. Файлы без print — сборка прежнего вида: запись сразу, ссылки под именами файлов. */
export const buildsUpload = request("builds.upload", {
  owner: "builds", target: "service", admin: true,
  input: z.object({ build: z.number(), commit: z.string().optional(), note: z.string().optional(), digest: z.string().optional(), files: z.array(BuildFile), programs: z.array(BuildProgram).optional() }),
  output: z.object({ links: z.record(z.string(), z.string()) }),
});
export const buildsDeploy = request("builds.deploy", {
  owner: "builds", target: "service", admin: true,
  tool: "Назначить сборку флоту (build) или закрепить машину на сборке (machine и build; build null — снять закрепление). Откат — та же команда с прежним номером. Ответ: told — машины, чья служба получила новый план, rev — ревизия назначения.", example: {"build":27},
  input: z.object({ build: z.number().nullable(), machine: Name.optional() }),
  // told — машины, чья служба (Keeper) на связи и получила весть о плане: только они встанут на сборку сами;
  // rev — ревизия этого назначения: Keeper называет её исполненной, когда встали все части плана
  output: z.object({ told: z.array(Name), rev: z.number() }),
});
/** План машины: спрашивает Keeper своим пропуском. Ссылки прежних полей живут час. Форма и правило перехода — в договоре машины (wire.ts).
 *  parts — Keeper читает план с частями: признак живой, в самом вопросе. С ним — план назначенной сборки с частями; без него — мост:
 *  та же сборка только прежними полями, build — номер сборки, где собран её файл Keeper. Поле и мост уходят вместе с прежними полями плана. */
export const buildsPlan = request("builds.plan", {
  owner: "builds", target: "service", machineOnly: true,
  input: z.object({ os: z.enum(["windows", "linux", "darwin"]), arch: z.string().optional(), parts: z.boolean().optional() }),
  output: Plan.nullable(),
});
/** Ссылка на файл плана с частями — файл части или программы — по отпечатку содержимого: Keeper просит её в момент скачивания. Живёт час. */
export const buildsLink = request("builds.link", {
  owner: "builds", target: "service", machineOnly: true,
  input: z.object({ sha256: Hash }),
  output: z.object({ url: z.string() }),
});

/** Файл Keeper стоящей сборки для человека, который ставит машину: ссылка на час. Команду установки собирает страница. */
export const buildsKeeper = request("builds.keeper", {
  owner: "builds", target: "service",
  input: z.object({ os: z.enum(["windows", "linux", "darwin"]), arch: z.string().optional() }),
  output: z.object({ build: z.number(), file: z.string(), url: z.string(), sha256: z.string() }),
});

/* ===== Журнал флота (ledger) ===== */

export const LedgerEvent = z.object({ id: z.string(), at: z.number(), what: z.string(), who: z.string(), machine: z.string().optional(), callsign: z.string().optional(), text: z.string().optional(), data: z.unknown().optional(), trace: z.string().optional() });
export type LedgerEvent = z.infer<typeof LedgerEvent>;
export const ledgerAdd = request("ledger.add", {
  owner: "ledger", target: "service",
  input: z.object({ what: z.string(), machine: z.string().optional(), callsign: z.string().optional(), text: z.string().optional(), data: z.unknown().optional() }), output: Done,
});
export const ledgerRead = request("ledger.read", {
  owner: "ledger", target: "service", tool: "Журнал флота: выкладки, входы, сбои частей. what — начало имени события, machine — только по машине. cut: true — ответ упёрся в limit: дальше читай с before — временем последнего события.", example: {"what":"session.","limit":50}, reads: true,
  // after — события новее этого времени, от старых к новым: подтягивание новых без перечитывания
  input: z.object({ before: z.number().optional(), after: z.number().optional(), limit: z.number().optional(), what: z.string().optional(), machine: z.string().optional() }),
  output: z.object({ events: z.array(LedgerEvent), cut: z.boolean() }),
});

/* ===== Архив сессий (archive) ===== */

export const ArchSession = z.object({
  sid: z.string(), machine: z.string(), callsign: z.string(),
  /** провайдер и модель из документа сессии на последней точке: чем окно подъёма заполняет выбор модели; у точки прежней системы их нет */
  key: z.string().optional(), model: z.string().optional(),
  cwd: z.string().optional(), project: z.string().optional(), points: z.number(), last: z.number(), bytes: z.number().optional(),
  /** документ сессии на последней точке: с ним сессию поднимают (отдаёт points.get) */
  spec: Spec.optional(),
  /** разговор флота, который сессия вела на последней точке: им её называют при открытии (session.open, source.talk) и по нему читают её историю */
  talk: z.string().optional(),
  /** сессия, которая клала последнюю точку, сейчас есть на машине и не остановлена: сверка по её постоянному номеру */
  live: z.boolean().optional(),
  /** постоянный номер сессии Host, которая клала последнюю точку: по нему страница находит строку этой сессии в картине, чтобы адресовать действия;
   *  «идёт» он не решает — это live. У записи архива без номера поля нет */
  serial: Serial.optional(),
  /** владелец машины: удалить сессию архива может он и админ */
  owner: z.string().optional(),
});
export type ArchSession = z.infer<typeof ArchSession>;
/** Сводка git папки в точке — в поле git точки строкой JSON. snap — коммит пакета: правки поверх commit или неотправленный commit; папка не на ветке — branch «HEAD». */
export type PointGit = { state: "clean" | "dirty"; files: number; unpushed: number; url?: string; branch?: string; commit: string; snap?: string };
export const ArchPoint = z.object({
  point: z.string(), at: z.number(), label: z.string().optional(), bytes: z.number().optional(), git: z.string().optional(),
  /** до какого времени точка хранится; нет — без срока (последняя точка сессии) */
  until: z.number().optional(),
  /** от какой точки продолжена: `точка` той же сессии или `сессия/точка` — у поднятой копии. Нет — первая точка новой сессии */
  base: z.string().optional(),
  /** место точки в разговоре флота: разговор и его последняя запись на момент точки */
  talk: z.string().optional(), seq: z.number().optional(),
});
export type ArchPoint = z.infer<typeof ArchPoint>;

/** Сохранить точку: Host называет файлы точки блоками (хэш содержимого); ответ — ссылки на загрузку блоков, которых ещё нет. */
export const pointsPut = request("points.put", {
  owner: "archive", target: "service", machineOnly: true,
  input: z.object({
    /** serial — постоянный номер сессии Host: по нему архив узнаёт, что сессия идёт сейчас; позывной — имя, его может занять другая сессия */
    sid: z.string(), callsign: Callsign, serial: Serial, point: z.string(), base: z.string().optional(), spec: Spec.optional(), label: z.string().optional(),
    cwd: z.string().optional(), project: z.string().optional(), git: z.string().optional(),
    /** место точки в разговоре флота */
    talk: z.string().optional(), seq: z.number().optional(),
    files: z.array(z.object({ path: z.string(), blocks: z.array(z.string()), size: z.number() })),
    /** блоки уже загружены: записать точку */
    commit: z.boolean().optional(),
  }),
  output: z.object({ upload: z.record(z.string(), z.string()), done: z.boolean() }),
});
export const pointsList = request("points.list", {
  owner: "archive", target: "service",
  tool: "Реестр точек архива: сессии с точками, новые первыми. machine — только эта машина; sid, talk или serial — точки, новые первыми: одной записи архива (sid), разговора флота (talk) или сессии по её постоянному номеру (serial) — у сессии бывает несколько записей; since — не старше этого времени. cut: true — ответ упёрся в limit: дальше читай с before — временем last последней сессии. Разговоры и поиск слов по ним — talk_find, чтение разговора — session_history.", example: {"machine":"laptop","limit":20}, reads: true,
  input: z.object({ machine: z.string().optional(), sid: z.string().optional(), talk: z.string().optional(), serial: Serial.optional(), before: z.number().optional(), since: z.number().optional(), limit: z.number().optional() }),
  output: z.object({ sessions: z.array(ArchSession), points: z.array(ArchPoint).optional(), cut: z.boolean() }),
});
/** Обзор архива по машинам, до которых человек достаёт: сколько в нём лежит и когда линии точек редели в последний раз. */
export const ArchStats = z.object({ sessions: z.number(), points: z.number(), blocks: z.number(), bytes: z.number(), sweep: z.object({ at: z.number(), points: z.number(), blocks: z.number() }).optional() });
export const pointsStats = request("points.stats", {
  owner: "archive", target: "service", tool: "Обзор архива сессий: число сессий, точек и блоков, размер, последняя уборка — всего и по машинам.", example: {}, reads: true,
  input: z.object({ machine: z.string().optional() }),
  output: ArchStats.extend({ machines: z.array(ArchStats.extend({ machine: z.string() })) }),
});
export const pointsGet = request("points.get", {
  owner: "archive", target: "service",
  /** Сессию архива называют её номером sid, разговором флота talk или позывным session — тогда берётся последняя сессия с ним.
   *  move и by — перенос от имени человека by: не владелец машины сессии и не админ — not_owner. */
  input: z.object({ sid: z.string().optional(), talk: z.string().optional(), session: z.string().optional(), point: z.string().optional(), move: z.boolean().optional(), by: z.string().optional() }),
  output: z.object({ session: ArchSession, point: ArchPoint, files: z.array(z.object({ path: z.string(), size: z.number(), blocks: z.array(z.object({ hash: z.string(), url: z.string() })) })) }),
});
/** Удаляет владелец машины и админ, иначе not_owner. Что удалить — одно из двух: sid — запись архива или одна её точка point; expect — последняя
 *  точка, которую видел удаляющий: в архиве уже другая — отказ changed. serial — всё, что положила в архив сессия с этим постоянным номером:
 *  записей у неё бывает несколько; нет ни одной — удалять нечего, это не отказ. */
export const pointsDelete = request("points.delete", {
  owner: "archive", target: "service", tool: "Удалить запись архива (sid) или одну её точку (point); serial вместо sid — все записи сессии с этим постоянным номером.", example: {"sid":"a0a446ca-1c2d-4e5f-8a9b-0c1d2e3f4a5b"},
  input: z.object({ sid: z.string().optional(), serial: Serial.optional(), point: z.string().optional(), expect: z.string().optional() }), output: Done,
});

/* ===== Связь с людьми (reach) ===== */

/** endpoint — адрес подписки браузера у записи пуша: устройство сверяет по нему, что служба пишет на его нынешнюю подписку. */
export const DeviceRow = z.object({ id: z.string(), kind: z.enum(["webpush", "telegram"]), person: Person, label: z.string().optional(), at: z.number(), kid: z.string().optional(), endpoint: z.string().optional() });
export type DeviceRow = z.infer<typeof DeviceRow>;
/** Позвать человека: служба сама смотрит, на связи ли он; на связи — не шлёт. */
export const reachSend = request("reach.send", {
  owner: "reach", target: "service",
  tool: "Написать человеку флота. Бери, когда нужен человек: вопрос, новость, просьба; обычный ответ он видит в ленте сессии и так. to — человек вида ~a@b.c, title — заголовок, text — сообщение. Уйдёт на его телефон и в Telegram, если страница у него не открыта; force — слать в любом случае. Ответ человека из Telegram придёт в твою сессию. Ответ: devices — устройства, принявшие сообщение (пусто — не ушло никуда), online — открыта ли у него страница.", example: {"to":"~a@b.c","title":"Нужен доступ","text":"Не могу зайти на стенд: какой адрес?"},
  input: z.object({ to: Person, title: z.string(), text: z.string(), callsign: Callsign.optional(), kind: z.enum(["ask", "done", "failed", "message", "alert"]).optional(), force: z.boolean().optional(), /** номер вопроса и подписи вариантов: ответ кнопками */ ask: z.string().optional(), options: z.array(z.string()).optional() }),
  /** devices — устройства, принявшие сообщение: у подписки браузера — её служба пушей приняла пуш */
  output: z.object({ online: z.boolean(), devices: z.array(z.string()) }),
});
export const reachKey = request("reach.key", { owner: "reach", target: "service", input: Empty, output: z.object({ key: z.string() }) });
export const reachSubscribe = request("reach.subscribe", {
  owner: "reach", target: "service",
  input: z.object({ kind: z.literal("webpush"), endpoint: z.string(), p256dh: z.string(), auth: z.string(), label: z.string().optional() }), output: z.object({ id: z.string() }),
});
export const reachDevices = request("reach.devices", { owner: "reach", target: "service", input: Empty, output: z.object({ devices: z.array(DeviceRow) }) });
/** device — номер устройства из reach.devices. Поле id здесь не работает: это имя занято конвертом кадра. */
export const reachRemove = request("reach.remove", { owner: "reach", target: "service", input: z.object({ device: z.string() }), output: Done });
/** Код привязки чата Telegram: человек шлёт его боту, чат становится его устройством. */
export const reachTelegram = request("reach.telegram", { owner: "reach", target: "service", input: Empty, output: z.object({ code: z.string(), bot: z.string() }) });
/** Бот Telegram флота: токен хранится в записях флота, вебхук ставится на адрес этого флота. token null — отключить. Без полей — состояние. */
export const reachBot = request("reach.bot", {
  owner: "reach", target: "service", admin: true,
  input: z.object({ token: z.string().nullable().optional() }),
  output: z.object({ bot: z.string().optional(), on: z.boolean() }),
});

/* ===== Настройки (prefs) ===== */

/** Свои настройки человека: закреплённые сессии, порядок, вид. Только с его устройства: сессия идёт с пропуском машины и личного не читает и не пишет.
 *  Ввод строгий: лишнее поле — отказ формы, а не молчаливая запись. prefix — только ключи с этим началом. */
export const prefsGet = request("prefs.get", {
  owner: "prefs", target: "service", deviceOnly: true, reads: true,
  input: z.strictObject({ prefix: z.string().optional() }), output: z.object({ values: z.record(z.string(), z.unknown()) }),
});
/** Запись одной своей настройки: value — значение целиком, null — снять. */
export const prefsSet = request("prefs.set", {
  owner: "prefs", target: "service", deviceOnly: true,
  input: z.strictObject({ name: z.string(), value: z.unknown() }).refine((i) => i.value !== undefined, "нужно value: значение или null"), output: Done,
});

/* ===== Ключи флота (keys) ===== */

/** Имя провайдера «аккаунты Claude флота» в документе сессии (key) и в keys.models. Ключ флота так назвать нельзя. */
export const CLAUDE = "claude";
/** Имя провайдера «аккаунты Antigravity флота» в документе сессии (key) и в keys.models: одна подписка Google несёт модели Gemini, Claude и GPT. Ключ флота так назвать нельзя. */
export const GEMINI = "gemini";
/** Имя провайдера «аккаунты ChatGPT флота» в документе сессии (key) и в keys.models: подписка ChatGPT несёт модели GPT. Ключ флота так назвать нельзя. */
export const CHATGPT = "chatgpt";
/** Закреплённый выпуск agy: версия и номер его сборки (cl). Программу этой версии качает Host; номер сборки называет user-agent выпуска. */
const AGY_VERSION = "1.6.1", AGY_BUILD = "1048171266";
/** Служебные запросы Antigravity, которые флот шлёт сам (каталог — служба ключей, квота — машина), — как их шлёт agy: адрес API Cloud Code,
 *  проект потребительских аккаунтов (его называет сам agy; аккаунт определяет только токен) и имя клиента в user-agent — дословно как у
 *  закреплённого выпуска. Факты 2 дек. 2026: без слова antigravity Google agy не узнаёт — 403 и «UNSUPPORTED_CLIENT»; по версии и номеру сборки
 *  он отбирает модели каталога — без них моделей агента 6 вместо 20, без одной сборки — 17. */
export const ANTIGRAVITY = {
  base: "https://daily-cloudcode-pa.googleapis.com", project: "aicode-consumers", version: AGY_VERSION,
  agent: `antigravity/cli/${AGY_VERSION} (aidev_client; os_type=linux; arch=amd64; cl=${AGY_BUILD}; auth_method=consumer; datacollection_opt_in=false; host_path=unknown/unknown)`,
} as const;
/** Виды API провайдера: claude — аккаунт Claude (имя — почта, значение — годовой токен claude setup-token); gemini — аккаунт Antigravity (имя — почта,
 *  значение — вход agy: refresh-токен Google и клиент входа, которым он выдан; служба ключей меняет его на токен доступа и обновляет сама); anthropic — Messages API по адресу base;
 *  openai — OpenAI Responses API по адресу base: запрос и поток переводит прокси машины; meta — тот же перевод с заголовками и поиском Meta;
 *  chatgpt — аккаунт ChatGPT: тот же перевод в бэкенд подписки, значение — refresh-токен входа, служба ключей меняет его на токен доступа и обновляет сама;
 *  clickhouse — не провайдер модели: пароль пользователя базы, которую называет подключение мастерской (connections); машинам и сессиям не отдаётся. */
export const PROTOCOLS = ["claude", "gemini", "anthropic", "openai", "meta", "chatgpt", "clickhouse"] as const;
/** Вид ключа «пароль базы»: его значение читают только службы. */
export const DATABASE = "clickhouse";
export const Protocol = z.enum(PROTOCOLS);
export type Protocol = z.infer<typeof Protocol>;
/** Дополнения ключа провайдера: settings — настройки сессии на этом ключе; env — окружение сессии;
 *  cache — сколько минут живёт кэш разговора у этого провайдера: сам он срока не называет (нет или 0 — срок неизвестен). */
const KeyOpts = { settings: z.record(z.string(), z.unknown()).optional(), env: z.record(z.string(), z.string()).optional(), cache: z.number().nonnegative().optional() };
/** Вид аккаунта (ресурса) — подписка, которую флот делит между сессиями лестницей: аккаунт Claude, ChatGPT и Antigravity. Имя вида — оно же вид
 *  его ключа флота и имя провайдера в документе сессии. */
export const KINDS = [CLAUDE, CHATGPT, GEMINI] as const;
export type AccountKind = (typeof KINDS)[number];
export const isAccount = (protocol?: string | null): protocol is AccountKind => (KINDS as readonly string[]).includes(protocol ?? "");
/** Ключ провайдера модели: у него свой каталог моделей, и сессия зовёт его по имени. Не аккаунт и не пароль базы. */
export const isProvider = (protocol?: string | null): boolean => !isAccount(protocol) && protocol !== DATABASE;
/** Канал аккаунта — группа моделей со своим счётом. У Claude: fable — сессии Fable, other — сессии обычных моделей; оба тратят одну неделю аккаунта,
 *  у Fable в ней свой потолок. У Antigravity: gemini — модели Gemini, 3p — модели Claude и GPT; у каждого канала своя неделя и свои пять часов.
 *  У ChatGPT канал один — codex: все модели подписки тратят одну неделю и одни пять часов. */
export const CLAUDE_CHANNELS = ["fable", "other"] as const, GEMINI_CHANNELS = ["gemini", "3p"] as const, CHATGPT_CHANNELS = ["codex"] as const;
export const CHANNELS = [...CLAUDE_CHANNELS, ...GEMINI_CHANNELS, ...CHATGPT_CHANNELS] as const;
export const Channel = z.enum(CHANNELS);
export type Channel = z.infer<typeof Channel>;
/** Вид аккаунта — таблица: его каналы. Режимы каналов, «все сюда» и подключение проектов от вида не зависят. */
export const KIND_CHANNELS: Record<AccountKind, readonly Channel[]> = { claude: CLAUDE_CHANNELS, chatgpt: CHATGPT_CHANNELS, gemini: GEMINI_CHANNELS };
/** Вид аккаунта словами: провайдер подписки — для причин и подписей, одно на флот. */
export const KIND_WORD: Record<AccountKind, string> = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Antigravity" };
/** Пробует ли посредник машины аккаунт вида сам, не тратя лимит: Claude — разовым запуском, Antigravity — запросом квоты. ChatGPT называет окна
 *  только в ответе на вызов модели, а вызов тратит лимит: пробы нет. У вида без пробы запись «окно выбрано» поправить некому — её пишет только
 *  отказ 429 (посредник) и снимает слово человека «лимиты сброшены» (служба ключей). */
export const PROBED: Record<AccountKind, boolean> = { claude: true, chatgpt: false, gemini: true };
/** Окна канала, имена — как у провайдера: five — пять часов, week — неделя; cap — свой потолок канала в неделе: его окно и доля недели
 *  (окно Fable — половина недели: заголовок fallback-percentage Claude). */
export const WINDOWS: Record<Channel, { five: string; week: string; cap?: { name: string; share: number } }> = {
  fable: { five: "five_hour", week: "seven_day", cap: { name: "seven_day_overage_included", share: 0.5 } },
  other: { five: "five_hour", week: "seven_day" },
  gemini: { five: "gemini-5h", week: "gemini-weekly" },
  "3p": { five: "3p-5h", week: "3p-weekly" },
  codex: { five: "codex-5h", week: "codex-weekly" },
};
/** Полоса ресурса — одно окно, которое тратится: name — имя окна; word — подпись; channel — канал, чьи сессии её тратят (его рычаг стоит у полосы);
 *  five — пять часов этой полосы. Полосы вида — из таблиц каналов и окон: свой потолок канала (окно Fable) — своя полоса, неделя — своя;
 *  у вида, где у каждого канала своя неделя (Antigravity), полоса на канал. Её зовут страница и служба плана. */
export type Bar = { name: string; word: string; channel: Channel; five?: string };
export function barsOf(kind: AccountKind): Bar[] {
  const chans = KIND_CHANNELS[kind], weeks = [...new Set(chans.map((ch) => WINDOWS[ch].week))];
  const caps = chans.filter((ch) => WINDOWS[ch].cap).map((ch): Bar => ({ name: WINDOWS[ch].cap!.name, word: CHANNEL_WORD[ch], channel: ch }));
  return [...caps, ...weeks.map((name): Bar => {
    const mine = chans.filter((ch) => WINDOWS[ch].week === name), ch = mine.find((x) => !WINDOWS[x].cap) ?? mine[0]!;
    return { name, word: weeks.length === 1 ? "Неделя" : CHANNEL_WORD[ch], channel: ch, five: WINDOWS[ch].five };
  })];
}
/** Имя ресурса — «вид/почта» одной строкой: ключ записи аккаунта (почта бывает общей у двух провайдеров). Формат знают только эти три функции;
 *  вид из имени никто не разбирает — его называет запись. */
export const resourceName = (kind: AccountKind, mail: string): string => `${kind}/${mail}`;
/** Имя построено от этого вида: такое служба ключей принимает у новой записи аккаунта. */
export const isResourceName = (name: string, kind: AccountKind): boolean => name.startsWith(`${kind}/`) && name.length > kind.length + 1;
/** Имя ресурса → его почта: так её называет счёт провайдера. Имя прежнего вида — сама почта. */
export const resourceMail = (name: string): string => name.slice(name.indexOf("/") + 1);
/** Имя ресурса → подпись: почта до @. */
export const resourceLabel = (name: string): string => resourceMail(name).split("@")[0]!;
/** Канал словами — одно на флот. */
export const CHANNEL_WORD: Record<Channel, string> = { fable: "Fable", other: "обычные", gemini: "Gemini", "3p": "Claude и GPT", codex: "GPT" };
/** Имя окна лимита словами — для строк журнала: строится из таблицы окон. У аккаунта Claude окна общие для его каналов — без имени канала;
 *  свой потолок канала и окна каналов Antigravity называют канал. */
export const LIMIT_WORD: Record<string, string> = Object.fromEntries(KINDS.flatMap((kind) => KIND_CHANNELS[kind].flatMap((ch) => {
  const w = WINDOWS[ch], of = kind === CLAUDE ? "" : ` ${CHANNEL_WORD[ch]}`;
  return [[w.week, `неделя${of}`], [w.five, `пять часов${of}`], ...(w.cap ? [[w.cap.name, `окно ${CHANNEL_WORD[ch]}`]] : [])];
})));
/** Канал, который тратит сессия с такой моделью, — одно правило на флот: им считают и машина, и страница. */
export const channelOf = (model?: string | null, kind: AccountKind = CLAUDE): Channel =>
  kind === CHATGPT ? "codex" : kind === GEMINI ? (/^gemini/i.test(model ?? "") ? "gemini" : "3p") : /fable/i.test(model ?? "") ? "fable" : "other";
/** Режим канала — ступень аккаунта в выборе сессии этого канала: off — выключен: сессии канала аккаунт не берут, идущий вызов машина обрывает;
 *  auto — по счёту; first — первым. Оба канала выключены — аккаунт выключен: ни одного вызова его токеном. */
export const MODES = ["off", "auto", "first"] as const;
export const ChannelMode = z.enum(MODES);
export type ChannelMode = z.infer<typeof ChannelMode>;
/** Режим словами — одно на флот: строка истории службы ключей и подсказки экрана. */
export const MODE_WORD: Record<ChannelMode, string> = { off: "выключен", auto: "по счёту", first: "первым" };
/** Канал в записи аккаунта. pull — «все сюда», час нажатия, мс (его ставит служба ключей): сессии канала по всему флоту, привязанные раньше этого часа,
 *  переходят на этот аккаунт сразу — идущий вызов обрывается и повторяется здесь; ход, который не возобновился, получает «Продолжай». */
export const ChannelUse = z.object({ mode: ChannelMode, pull: z.number().optional() });
export type ChannelUse = z.infer<typeof ChannelUse>;
export const Channels = z.object({ fable: ChannelUse.optional(), other: ChannelUse.optional(), gemini: ChannelUse.optional(), "3p": ChannelUse.optional(), codex: ChannelUse.optional() });
/** Правка канала: новый режим и (или) «все сюда». */
const ChannelSet = z.object({ mode: ChannelMode.optional(), pull: z.literal(true).optional() });
export type Channels = z.infer<typeof Channels>;
/** Пул — именованный набор ресурсов любого вида; ресурс может стоять в нескольких пулах. */
export const Pool = z.object({ name: z.string().min(1), accounts: z.array(z.string()) });
export type Pool = z.infer<typeof Pool>;
/** Что дано проекту: all — все ресурсы флота; иначе pools — пулы поимённо («все» и пулы исключают друг друга). Записи нет (и у сессии без проекта) —
 *  ничего: аккаунта сессия не получает. Ни all, ни пулов — запись снята. */
export const ProjectRoute = z.object({ project: z.string(), all: z.literal(true).optional(), pools: z.array(z.string()).optional() });
export type ProjectRoute = z.infer<typeof ProjectRoute>;
/** Версия значения ключа — его хвост: так её называют список ключей и лестница (tail), и так же её считает машина по значению, которым ушёл вызов. */
export const keyTail = (value: string): string => value.slice(-4);
/** Адрес статического прокси аккаунта по частям: socks5://имя:пароль@хост:порт. Правило одно — его зовут и служба ключей при записи,
 *  и посредник машины перед соединением. Имя и пароль — как их ждёт SOCKS5 (RFC 1929): раскодированные, до 255 байт каждое; хост — имя
 *  или адрес, IPv6 — в скобках. Негодный адрес — ошибка со словами причины; самого адреса в словах нет: в нём пароль. */
export function socksAddress(value: string): { host: string; port: number; user: string; pass: string } {
  const no = (why: string) => new Error(`прокси аккаунта — адрес вида socks5://имя:пароль@хост:порт: ${why}`);
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw no("это не адрес");
  }
  if (u.protocol !== "socks5:") throw no("нужен прокси SOCKS5");
  if (!u.hostname || !Number(u.port)) throw no("нужны хост и порт");
  let user: string, pass: string;
  try {
    [user, pass] = [decodeURIComponent(u.username), decodeURIComponent(u.password)];
  } catch {
    throw no("в имени или пароле знак % стоит не кодом — запишите его как %25");
  }
  if (!user && pass) throw no("пароль записан без имени");
  const host = u.hostname.replace(/^\[(.*)\]$/, "$1");
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  if ([user, pass, host].some((x) => bytes(x) > 255)) throw no("имя, пароль и хост — не длиннее 255 байт");
  return { host, port: Number(u.port), user, pass };
}

/** Прокси словами журнала и отказа: хост и порт, без имени и пароля. */
export const proxyWord = (proxy: string): string => new URL(proxy).host;

/** Отказ прокси на просьбу соединить — словами его кода ответа (RFC 1928). */
const SOCKS_REPLY: Record<number, string> = {
  1: "сбой прокси", 2: "соединение запрещено правилами прокси", 3: "сеть недоступна", 4: "хост недоступен", 5: "в соединении отказано",
  6: "истёк срок соединения", 7: "команда не поддерживается", 8: "вид адреса не поддерживается",
};

/** Имя хоста провайдера байтами, как оно уходит прокси. Длиннее 255 байт прокси не примет — ошибка словами: хозяин соединения зовёт
 *  правило до того, как открыть сокет. */
export function socksName(host: string): Uint8Array {
  const name = new TextEncoder().encode(host);
  if (name.length > 255) throw new Error(`имя хоста ${host.slice(0, 40)}… длиннее 255 байт: прокси его не примет`);
  return name;
}

/** Соединение, по которому идёт рукопожатие: записать байты и взять ровно n байт ответа. Чьё оно — сокет машины или соединение службы
 *  в Cloudflare, — правило не знает; срок и обрыв ведёт хозяин соединения. */
export type SocksWire = { write(bytes: Uint8Array): void | Promise<void>; take(n: number): Promise<Uint8Array> };

/** Рукопожатие SOCKS5 (RFC 1928, вход именем и паролем — RFC 1929) на уже открытом соединении с прокси: после него соединение ведёт к
 *  host:port. Имя хоста уходит прокси как есть: адрес узнаёт прокси. proxy — адрес по правилу socksAddress. Правило одно — у посредника
 *  машины и у службы ключей. Прокси не принял вход или не соединил — ошибка словами; адреса прокси в словах нет: его называет хозяин
 *  соединения (proxyWord). */
export async function socksConnect(wire: SocksWire, proxy: string, host: string, port: number): Promise<void> {
  const text = new TextEncoder();
  const at = socksAddress(proxy), user = text.encode(at.user), pass = text.encode(at.pass), name = socksName(host);
  const bytes = (...parts: Array<number[] | Uint8Array>) => Uint8Array.from(parts.flatMap((p) => [...p]));
  // способы входа: без входа и, если записаны имя и пароль, именем и паролем
  await wire.write(bytes(user.length ? [5, 2, 0, 2] : [5, 1, 0]));
  const [ver, method] = await wire.take(2);
  if (ver !== 5) throw new Error("это не прокси SOCKS5");
  if (method === 2) {
    await wire.write(bytes([1, user.length], user, [pass.length], pass));
    if ((await wire.take(2))[1] !== 0) throw new Error("прокси не принял имя и пароль");
  } else if (method !== 0) throw new Error("прокси не принял ни один способ входа");
  await wire.write(bytes([5, 1, 0, 3, name.length], name, [port >> 8, port & 255]));
  const [v, rep, , atyp] = await wire.take(4);
  if (v !== 5) throw new Error("ответ прокси на просьбу соединить — не SOCKS5");
  if (rep !== 0) throw new Error(`прокси не соединил с ${host}:${port}: ${SOCKS_REPLY[rep!] ?? `код ${rep}`}`);
  if (atyp !== 1 && atyp !== 3 && atyp !== 4) throw new Error(`ответ прокси называет адрес неизвестного вида ${atyp}`);
  // адрес, с которого прокси вышел: дочитать и забыть
  await wire.take((atyp === 1 ? 4 : atyp === 4 ? 16 : (await wire.take(1))[0]!) + 2);
}
/** Окно лимита аккаунта, как его назвал последний ответ провайдера любой машине флота. Доли 0..1; resets и at — мс.
 *  Имена окон и их слова — таблица окон каналов (WINDOWS, LIMIT_WORD).
 *  У недели канала — итог правила службы, страница его только рисует: due — срок, час, к которому надо потратить лимит, мс;
 *  pace — какая доля должна быть потрачена к этому часу: потрачено меньше — аккаунт недобирает; reserve — запас Fable: доля недели, которую
 *  обычные модели не трогают на аккаунте с меткой «беречь Fable» (поля нет — запаса нет); hotUntil — аккаунт горяч: час, когда остынет, мс
 *  (поля нет — остыл). */
export const Limit = z.object({
  name: z.string(), used: z.number(), resets: z.number().optional(), at: z.number().optional(),
  /** окно выбрано, а аккаунт отвечает сверх него: оно его не закрывает */
  over: z.literal(true).optional(),
  due: z.number().optional(), pace: z.number().optional(), reserve: z.number().optional(), hotUntil: z.number().optional(),
});
/** Тариф ресурса: 5x — половина недели и пяти часов тарифа 10x. */
export const Tier = z.enum(["5x", "10x"]);
export type Tier = z.infer<typeof Tier>;
/** Ключ флота — провайдер: один ключ открывает весь каталог его моделей. protocol — вид его API: им говорят с моделями, о которых провайдер не сказал иного. */
export const KeyRow = z.object({
  name: z.string(), protocol: Protocol, base: z.string().optional(), at: z.number(), tail: z.string(), ...KeyOpts,
  /** у пароля базы: проект, которому он принадлежит */
  project: z.string().optional(),
  /** у аккаунта: режимы каналов его вида; канал не назван — по счёту */
  channels: Channels.optional(),
  /** метка «беречь Fable»: обычные модели не трогают остаток недели, который нужен окну Fable */
  keep: z.literal(true).optional(),
  /** тариф ресурса из счёта или ручной записи: от него ёмкость недели (10x — 10 единиц, 5x — 5) */
  tier: Tier.optional(),
  /** у аккаунта Claude: до какого часа оплачена подписка, мс (пишет план подписок). Кенсел нажат сразу после платежа — в этот час она кончается:
   *  к нему машины тратят лимит последней недели, после него аккаунт не берут, пока не записан новый платёж */
  paid: z.number().optional(),
  /** у аккаунта Claude: до какого времени действует токен, мс — год от записи значения */
  expires: z.number().optional(),
  /** у аккаунта: адрес его статического прокси без имени и пароля (хост:порт); прокси не задан — поля нет */
  proxy: z.string().optional(),
  /** сколько сессий флота сейчас идёт на этом ключе */
  sessions: z.number().optional(),
  /** у аккаунта: окна лимитов, одни на флот — как их последней назвала любая машина; at — когда она их видела */
  limits: z.array(Limit).optional(),
});
export type KeyRow = z.infer<typeof KeyRow>;
/** Канал аккаунта в лестнице — итог правила службы: mode — режим; pressure — давление: остаток канала на оставшиеся до срока часы, в неделях своего потолка; until — канал
 *  сессиям закрыт: час, когда откроется, мс; 0 — час неизвестен (окно без часа сброса, вход не принят, подписка не оплачена); поля нет — открыт;
 *  kept — закрыт только запасом Fable: окна не выбраны, остаток сохранён; hotUntil — аккаунт горяч: час, когда остынет, мс (поля нет — остыл):
 *  остывает он ходом времени, и машина сверяет час со своими часами, как «закрыт до»; pull — час «все сюда», мс. */
export const LadderChannel = z.object({
  mode: ChannelMode, pressure: z.number().nonnegative(),
  until: z.number().nonnegative().optional(), kept: z.literal(true).optional(), hotUntil: z.number().nonnegative().optional(), pull: z.number().optional(),
});
export type LadderChannel = z.infer<typeof LadderChannel>;
/** Аккаунт в лестнице: tail — версия значения его ключа («вход умер» относится к версии: отказ старой не закрывает новую); ok — вход принят, why — почему нет;
 *  refusedAt — когда провайдер последний раз не принял вход нынешней версии, мс: есть только у выбывшего;
 *  seenAt — свежесть окон: когда флот последний раз видел ответ аккаунта, мс (0 — не видел);
 *  channels — каналы его вида. */
export const LadderAccount = z.object({
  name: z.string(), kind: z.enum(KINDS), tail: z.string(), ok: z.boolean(), why: z.string().optional(), refusedAt: z.number().optional(), seenAt: z.number().nonnegative(),
  channels: z.object({ fable: LadderChannel.optional(), other: LadderChannel.optional(), gemini: LadderChannel.optional(), "3p": LadderChannel.optional(), codex: LadderChannel.optional() }),
});
export type LadderAccount = z.infer<typeof LadderAccount>;
/** Лестница аккаунтов флота — одним ответом по всем каналам и проектам: факты, из которых машина рассаживает сессии. Считает служба ключей из окон лимитов,
 *  режимов и сроков оплаты; сырых окон в ней нет. routes — что дано проектам; pools — пулы ресурсов; at — час, на который она посчитана, мс. */
export const Ladder = z.object({ at: z.number(), accounts: z.array(LadderAccount), routes: z.array(ProjectRoute), pools: z.array(Pool).optional() });
export type Ladder = z.infer<typeof Ladder>;
/** Лестница — только машине: её читает посредник при открытии канала с Host, по слову «изменилось» и в час ближайшего «закрыт до». */
export const keysLadder = request("keys.ladder", {
  owner: "keys", target: "service", machineOnly: true, reads: true,
  input: Empty, output: Ladder,
});
/** Окна аккаунта от машины — из ответа Claude или из ответа Antigravity о квоте: машина сообщает их, когда числа изменились, и не реже порога свежести, пока аккаунт отвечает.
 *  Служба хранит по окну последнее по времени at; так машины не пробуют аккаунт, о котором флот уже знает свежее. Только машине.
 *  ok — окна пришли в успешном ответе аккаунта: пять часов, записанные выбранными, но в таком ответе не названные, уже не выбраны.
 *  credits — остаток кредитов сверх подписки, как его назвал этот ответ (ChatGPT): число ресурса, службе идёт вместе с окнами.
 *  dead — «вход умер»: провайдер не принял значение версии tail (отказ старой версии новую не закрывает); project — проект сессии, чей это был вызов;
 *  why — причина словами провайдера: текст его отказа, если он его назвал.
 *  Ответ — свежая лестница: закрытие аккаунта машина узнаёт из ответа на своё же сообщение об отказе. */
export const keysLimits = request("keys.limits", {
  owner: "keys", target: "service", machineOnly: true,
  input: z.object({
    name: z.string(), limits: z.array(z.object({ name: z.string(), used: z.number(), resets: z.number().optional(), at: z.number(), over: z.literal(true).optional() })),
    ok: z.literal(true).optional(), credits: z.number().optional(), dead: z.object({ tail: z.string(), project: z.string().optional(), why: z.string().optional() }).optional(),
  }),
  output: Ladder,
});
export const keysList = request("keys.list", {
  owner: "keys", target: "service", tool: "Ключи флота — провайдеры моделей: аккаунты (ресурсы) Claude, ChatGPT и Antigravity (protocol claude, chatgpt, gemini; имя — «вид/почта») и ключи API провайдеров с адресом; число сессий на ключе. У аккаунта — channels (режим каждого канала: у Claude — fable и other, у ChatGPT — codex, у Antigravity — gemini и 3p; off — выключен, auto — по счёту, first — первым), keep — метка «беречь Fable», tier — тариф, proxy — адрес его прокси без пароля. pools — пулы ресурсов; routes — что дано проектам: all — все ресурсы, pools — пулы поимённо. У пароля базы (protocol clickhouse) — project: чей он. Значений в ответе нет. Модели провайдера — keys_models.", example: {}, reads: true,
  input: Empty, output: z.object({ keys: z.array(KeyRow), /** что дано проектам */ routes: z.array(ProjectRoute).optional(), /** пулы ресурсов */ pools: z.array(Pool).optional() }),
});
export const keysRoute = request("keys.route", {
  owner: "keys", target: "service", admin: true, tool: "Что дано проекту: all: true — все ресурсы флота; иначе pools — имена пулов (сессия выбирает ресурс своего вида из всех пулов проекта разом). Ничего не названо — запись снята: сессии проекта аккаунта не получают, как и сессии без проекта. Сессии проекта переходят со следующего вызова модели.", example: {"project":"site","pools":["main"]},
  input: ProjectRoute, output: Done,
});
/** Пул ресурсов одной записью: имя и состав. drop — пул удалён и снят у проектов; проект, у которого пулов не осталось, остаётся без записи. */
export const keysPool = request("keys.pool", {
  owner: "keys", target: "service", admin: true, tool: "Записать пул ресурсов: name — имя пула, accounts — имена его ресурсов (аккаунтов любого вида; ресурс может стоять в нескольких пулах). drop: true — удалить пул: он снимается у проектов. Проектам пулы даёт keys_route.", example: {"name":"main","accounts":["claude/a@b.c"]},
  input: z.object({ name: z.string().trim().min(1), accounts: z.array(z.string()).default([]), drop: z.literal(true).optional() }), output: Done,
});
/** value не задан — правятся только свойства уже записанного ключа. */
export const keysSet = request("keys.set", {
  owner: "keys", target: "service", admin: true,
  // значение ключа и адрес прокси с паролем — секреты: в записи разговора о вызове инструмента их нет
  secret: ["value", "proxy"],
  tool: "Записать ключ флота: name — имя (у аккаунта — «вид/почта»: claude/a@b.c), protocol — вид API (claude — аккаунт Claude, value — токен claude setup-token; chatgpt — аккаунт ChatGPT, value — refresh-токен входа; gemini — аккаунт Antigravity: его записывает tools/fleet/key-gemini.ts; anthropic — Messages API; openai — OpenAI Responses API; meta — Meta; clickhouse — пароль пользователя базы для подключения мастерской, не провайдер модели: project — номер проекта, которому он принадлежит, обязателен; подключение другого проекта его не получит), value — значение ключа, base — адрес API провайдера, cache — сколько минут живёт кэш разговора у провайдера. У аккаунта: channels — режим канала (у Claude — fable и other, у ChatGPT — codex, у Antigravity — gemini и 3p; off, auto, first; назван один канал — остальные не меняются); pull: true в канале — «все сюда»: сессии канала всего флота переходят на этот аккаунт сразу, идущие вызовы обрываются и повторяются на нём; keep — метка «беречь Fable»; tier — тариф (5x, 10x; null — снять); proxy — статический прокси аккаунта, socks5://имя:пароль@хост:порт: все вызовы аккаунта с машин идут через него (null — снять). rename — новое имя записи: ключ со своими настройками, окнами, пулами и маршрутами переезжает на него.", example: {"name":"router","protocol":"anthropic","base":"https://api.example.com"},
  input: z.object({ name: z.string(), protocol: Protocol, value: z.string().optional(), base: z.string().optional(), /** режим канала и «все сюда»: час нажатия ставит служба */ channels: z.object({ fable: ChannelSet.optional(), other: ChannelSet.optional(), gemini: ChannelSet.optional(), "3p": ChannelSet.optional(), codex: ChannelSet.optional() }).optional(), /** метка «беречь Fable» */ keep: z.boolean().optional(), /** тариф ресурса; null — снять */ tier: Tier.nullable().optional(), /** статический прокси аккаунта: адрес SOCKS5 с именем и паролем; null — снять */ proxy: z.string().nullable().optional(), /** новое имя записи */ rename: z.string().trim().min(1).optional(), /** проект пароля базы */ project: z.string().min(1).optional(), ...KeyOpts }), output: Done,
});
/** Модель каталога провайдера, как её отдал сам провайдер: id — точное имя для документа сессии; window — окно контекста, токены;
 *  protocol — каким API с ней говорить: что объявил о модели провайдер, иначе — вид ключа. */
/** efforts — уровни усилия, которые модель берёт параметром, в порядке провайдера (Claude — capabilities.effort, Codex —
 *  supported_reasoning_levels); нет — параметра усилия у модели нет. line — у Antigravity уровень — сама модель: строка — уровень level линии name,
 *  соседи по линии — её остальные уровни; main — уровень линии по умолчанию (defaultThinkingSuffix каталога; не назван — первая модель линии в списке агента). */
export const Model = z.object({ id: z.string(), name: z.string().optional(), window: z.number().optional(), protocol: Protocol.optional(),
  efforts: z.array(z.string()).optional(), line: z.object({ name: z.string(), level: z.string(), main: z.boolean().optional() }).optional() });
export type Model = z.infer<typeof Model>;
/* Правило уровня усилия — одно для страницы и машины: какие уровни у модели, что пишется в документ при выборе уровня и что станет
   с уровнем при смене модели. Списка уровней у флота нет: их называет каталог провайдера. */
/** Уровни модели id в её каталоге: level — слово уровня, model — модель, на которой он идёт. У модели с параметром model — она сама
 *  (уровень встаёт в effort документа); у линии Antigravity — соседняя строка линии (уровень — смена модели). Уровней нет — пустой список. */
export function effortsOf(models: Model[], id: string): Array<{ level: string; model: string }> {
  const m = models.find((x) => x.id === id);
  if (!m) return [];
  if (m.line) return models.filter((x) => x.line?.name === m.line!.name).map((x) => ({ level: x.line!.level, model: x.id }));
  return (m.efforts ?? []).map((level) => ({ level, model: id }));
}
/** Что пишется в документ сессии на модели id при выборе уровня level: { effort } у модели с параметром, { model } соседа у линии.
 *  Уровня у модели нет — undefined: отказ bad_effort со списком её уровней. */
export function effortPick(models: Model[], id: string, level: string): { effort: string } | { model: string } | undefined {
  const at = effortsOf(models, id).find((l) => l.level === level);
  return !at ? undefined : at.model === id && !models.find((x) => x.id === id)!.line ? { effort: level } : { model: at.model };
}
/** Уровень при смене модели на to: was — уровень прежней модели (её effort или уровень её линии). Линия — модель того же уровня, нет такого —
 *  уровень линии по умолчанию, его нет — первая модель линии; модель с параметром — тот же уровень, если он у неё есть, иначе снят (effort: null). */
export function effortCarry(models: Model[], to: string, was: string | undefined): { model: string; effort: string | null } {
  const m = models.find((x) => x.id === to);
  if (m?.line) {
    const line = models.filter((x) => x.line?.name === m.line!.name);
    return { model: (line.find((x) => x.line!.level === was) ?? line.find((x) => x.line!.main) ?? line[0]!).id, effort: null };
  }
  return { model: to, effort: was !== undefined && m?.efforts?.includes(was) ? was : null };
}
/** Каталог моделей провайдера: служба спрашивает провайдера на каждый запрос и копии не держит. name — имя ключа; claude — каталог Claude по токену любого аккаунта. */
export const keysModels = request("keys.models", {
  owner: "keys", target: "service", tool: "Каталог моделей провайдера: name — имя ключа флота либо вид аккаунтов: claude, chatgpt или gemini (модели аккаунтов Antigravity). В ответе точные имена моделей для документа сессии (key и model), окно контекста, протокол и уровни усилия: efforts — уровни параметром effort; line — у Antigravity уровень — модель линии.", example: {"name":"claude"}, reads: true,
  input: z.object({ name: z.string() }), output: z.object({ models: z.array(Model) }),
});
/** Предложение списка моделей: провайдер и модель каталога. */
export type Offer = { key: string; model: string; name?: string };

/** Слова имени модели: без пометки окна ([1m]), строчными, по разделителям. */
const modelTokens = (model: string): string[] => model.replace(/\[1m\]$/, "").toLowerCase().split(/[^a-z0-9а-яё]+/).filter(Boolean);
const isNumber = (t: string) => /^\d+$/.test(t);
/** Группа из восьми цифр в имени — дата выпуска, а не версия: claude-opus-4-5-20251101 — это Opus 4.5. */
const isDate = (t: string) => /^\d{8}$/.test(t);
/** Семейство модели — её имя без чисел версии: «claude-opus-5-5» → «claude-opus», «gpt-6.3-astra» → «gpt-astra», «gemini-4-neon-high» →
 *  «gemini-neon-high». Таблицы семейств нет: новое семейство работает без правки кода. Правило одно на флот — его спрашивают список
 *  пишущих память, модель роли, значок страницы и «/model». */
export const modelFamily = (model: string): string => modelTokens(model).filter((t) => !isNumber(t)).join("-");
/** Версия модели — числа её имени группами слева направо; дата версией не считается. */
export const modelVersion = (model: string): number[] => modelTokens(model).filter((t) => isNumber(t) && !isDate(t)).map(Number);
/** Подходит ли модель словам семейства: каждое слово есть в её имени целым словом. Версия не важна: словам «gpt astra» подходят
 *  gpt-6.3-astra и gpt-7-astra; слову «sol» не подходит «solar». */
export function modelFits(words: string, model: string): boolean {
  const have = new Set(modelTokens(model)), want = modelTokens(words);
  return want.length > 0 && want.every((w) => have.has(w));
}
/** Кто пишет память проекта, когда его определение списка не называет: строка — слова семейства, версия не важна (слово пользователя
 *  16 дек. 2026: «Для всех передовых моделей память разрешена», «сол тоже», «только не гемини а конкретно неон»). Список флота один — здесь:
 *  он же — значение поля writers определения мастерской и словаря проекта по умолчанию. */
export const MEMORY_WRITERS = ["fable", "opus", "gpt astra", "gpt sol", "neon"];
/** Пишет ли модель память: подходит хоть одной строке списка. Сравнивается только имя модели, без имени провайдера: Sonnet на аккаунте
 *  Gemini строке «neon» не подходит. Списка нет — список флота. Модели нет — не пишет. */
export const writesMemory = (writers: string[] | undefined, model: string | undefined): boolean => !!model && (writers ?? MEMORY_WRITERS).some((w) => modelFits(w, model));
const newer = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? -1) !== (b[i] ?? -1)) return (a[i] ?? -1) - (b[i] ?? -1);
  return 0;
};
/** Из найденных моделей — последняя версия семейства. Найдены модели нескольких семейств: семейство, чьи слова есть у каждого из остальных
 *  («gpt-astra» при «gpt-astra-mini», «claude-opus» при «claude-opus-high»), выигрывает; такого нет — найденное как есть: слова подошли
 *  разным семействам, выбирать за человека нельзя. Одна и та же последняя версия у двух провайдеров — обе. */
export function latestModels<T extends Offer>(found: T[]): T[] {
  if (found.length < 2) return found;
  const families = [...new Set(found.map((o) => modelFamily(o.model)))];
  const words = (f: string) => new Set(f.split("-"));
  const top = families.find((f) => families.every((g) => [...words(f)].every((w) => words(g).has(w))));
  if (!top) return found;
  const mine = found.filter((o) => modelFamily(o.model) === top);
  const last = mine.reduce((a, b) => (newer(modelVersion(b.model), modelVersion(a.model)) > 0 ? b : a));
  return mine.filter((o) => newer(modelVersion(o.model), modelVersion(last.model)) === 0);
}
/** Одно правило «слова → модели»: его зовут и поиск списка на странице, и машина для «/model слова» из сообщения.
 *  Слово — часть имени модели, её семейства или провайдера; подходят модели, где нашлись все слова. Точное имя модели выигрывает у остальных. */
export function findModels<T extends Offer>(words: string, offers: T[]): T[] {
  const flat = (t: string) => t.toLowerCase().replace(/[._]/g, "-");
  const parts = flat(words).split(/\s+/).filter(Boolean);
  if (!parts.length) return offers;
  const exact = offers.filter((o) => flat(o.model) === parts.join(" "));
  if (exact.length) return exact;
  return offers.filter((o) => {
    const hay = flat([o.key, o.model, o.name ?? ""].join(" "));
    return parts.every((p) => hay.includes(p));
  });
}
/** Факт лестницы — аккаунт в канале и проекте одной сессии: строка лестницы службы, уже отобранная под её канал и подключение её проекта.
 *  Открыт — режим не «выключен» и until не назван; горяч — назван hotUntil. Часы until и hotUntil, которые уже прошли, машина снимает сама:
 *  правило сравнения часов не знает. */
export type Rung = { account: string; mode: ChannelMode; pressure: number; until?: number; kept?: true; hotUntil?: number };
/** Кандидат — открытый факт с тем, что знает только машина: warm — тёплые сессии аккаунта на ней; score — квадрат давления, делённый на (1 + тёплые):
 *  вдвое теснее — вчетверо важнее, занятый уступает свободному. */
export type Candidate<R extends Rung = Rung> = R & { warm: number; score: number };
/** Решение: лучший аккаунт; wait — взять некого: час, когда ближайший откроется, мс; why — чего ждут в этот час: kept — аккаунт закрыт
 *  запасом Fable; нет — сброса окна. */
export type Choice<R extends Rung = Rung> = { account?: string; candidates: Candidate<R>[]; wait?: number; why?: "kept" };
const SCORE_EPS = 1e-9;
const TIER: Record<ChannelMode, number> = { off: -1, auto: 0, first: 1 };

/** Кандидаты сессии: открытые факты, не пропущенные вызовом, со счётом. */
function seated<R extends Rung>(rungs: R[], warm: Record<string, number>, skip: (name: string) => boolean): Candidate<R>[] {
  return rungs.filter((r) => r.mode !== "off" && r.until === undefined && !skip(r.account)).map((r) => {
    const w = warm[r.account] ?? 0;
    return { ...r, warm: w, score: (r.pressure * r.pressure) / (1 + w) };
  });
}

/** Счёт на сетке допуска: равными считаются счета одной клетки. Сравнение «разница меньше допуска» порядком не было бы: a ≈ b и b ≈ c
 *  при a < c — и итог сортировки зависел бы от порядка входа. */
const grid = (score: number) => Math.round(score / SCORE_EPS);
/** Порядок лестницы: режим; затем счёт; при равном счёте — у кого меньше тёплых. Меньше нуля — x выше y. */
const ladderOrder = (x: Candidate, y: Candidate): number => TIER[y.mode] - TIER[x.mode] || grid(y.score) - grid(x.score) || x.warm - y.warm;
/** Кандидаты в порядке, в каком их берёт новая сессия: не горячие выше горячих; внутри — по лестнице; горячие, равные на лестнице, — тот, что
 *  остынет раньше; равные во всём — по имени: итог не зависит от порядка входа. Порядок один — его берут и выбор, и строки страницы. */
const ranked = <R extends Rung>(list: Candidate<R>[]): Candidate<R>[] =>
  [...list].sort((x, y) => Number(x.hotUntil !== undefined) - Number(y.hotUntil !== undefined) || ladderOrder(x, y) || (x.hotUntil ?? 0) - (y.hotUntil ?? 0) || (x.account < y.account ? -1 : x.account > y.account ? 1 : 0));

/** Одно правило выбора аккаунта на флот: его зовут машина — с тёплыми сессиями, для рассадки, — и служба ключей — без них, для порядка строк страницы.
 *  Вход — факты лестницы, а не окна: давление, «закрыт до» и «остынет в» считает хозяин окон.
 *  Выбирает новая, остывшая или лишившаяся аккаунта сессия; тёплую с открытого аккаунта не переводит никто — перенос стоит перезаписи кэша разговора.
 *  Горячий аккаунт — его пять часов идут быстрее времени — сессию не получает: сверх окна он не отдаст. Среди не горячих — верхний на лестнице:
 *  в счёте давление делится на (1 + тёплые сессии), занятый уступает свободному, и сессии, открытые разом, расходятся по аккаунтам сами.
 *  Все кандидаты горячие — берётся горячий по той же лестнице: режим, счёт с тёплыми сессиями машины — сессии расходятся по аккаунтам, а не
 *  садятся на один; среди равных — тот, что остынет раньше. «Горяч» выбирает
 *  между аккаунтами и сессию не запирает: открытый аккаунт отдаёт своё окно до конца, а закрывает его только выбранное окно (слово владельца
 *  16 дек.: единственный открытый аккаунт в начале окна горяч от малого расхода, и отказ «горячие» дёргал всю работу). Открытых нет — ждать
 *  часа, когда первый откроется.
 *  skip — аккаунты, которые этот вызов уже пробовал или машина сейчас взять не может. Час ожидания — по всем фактам: пропущенный в этом вызове
 *  откроется тем же сбросом. */
export function chooseAccount<R extends Rung>(rungs: R[], warm: Record<string, number> = {}, skip: (name: string) => boolean = () => false): Choice<R> {
  const list = seated(rungs, warm, skip), best = ranked(list)[0];
  if (best) return { account: best.account, candidates: list };
  const hours = rungs.filter((r) => r.mode !== "off" && r.until).map((r) => ({ at: r.until!, ...(r.kept ? { why: "kept" as const } : {}) })).sort((x, y) => x.at - y.at);
  return { candidates: list, ...(hours[0] ? { wait: hours[0].at, ...(hours[0].why ? { why: hours[0].why } : {}) } : {}) };
}

/** Аккаунты в порядке лестницы — как их возьмёт новая сессия: сначала открытые и не горячие, сверху вниз; за ними горячие; за ними остальные в порядке входа. */
export function orderAccounts(rungs: Rung[], warm: Record<string, number> = {}): string[] {
  const open = ranked(seated(rungs, warm, () => false)).map((c) => c.account);
  return [...open, ...rungs.map((r) => r.account).filter((n) => !open.includes(n))];
}
/* ===== Факты лестницы из окон: одно правило на флот — его зовут служба ключей и машина ===== */

/** Окно лимита: used — доля; resets — час сброса, мс (0 — неизвестен); at — когда пришло. over — окно названо выбранным в ответе, которым провайдер
 *  не отказал по лимиту: аккаунт отвечает сверх окна (ChatGPT на кредитах сверх подписки). Такое окно — измерение для человека: аккаунт оно не закрывает
 *  и канал не закрывает, а в счёте лестницы остаток такого окна — 0; закрывает отказ 429 — он приходит окном без over. Ставит посредник у вида без пробы (PROBED).
 *  zero — час, когда окно стало нетронутым (первый ответ с used 0), мс: его помнит служба ключей. Провайдер обнуляет неделю и посреди цикла,
 *  час сброса при этом прежний. */
export type LimitWindow = { used: number; resets: number; at: number; over?: true; zero?: number };
/** Аккаунт глазами хозяина окон; имя записи — почта. kind — вид аккаунта: не назван — Claude. tail — версия значения ключа: сменилась — вход новый.
 *  channels — режимы каналов. paid — до какого часа оплачена подписка аккаунта Claude: к нему тратится лимит последней недели, после него аккаунт
 *  закрыт, пока план не назовёт новый. keep — метка «беречь Fable»: обычные модели не трогают остаток недели, который нужен окну Fable. */
export type AccountSeen = { ok: boolean; why?: string; refusedAt?: number; kind?: AccountKind; tail?: string; channels?: Partial<Record<Channel, ChannelUse>>; paid?: number; keep?: boolean; limits: Record<string, LimitWindow> };
const HOUR_MS = 3_600_000;
const FIVE_MS = 5 * HOUR_MS;
const WEEK_MS = 168 * HOUR_MS;
const EPS = 1e-9;
/** Черта темпа для страницы: аккаунт недобирает, пока его давление выше трёх четвертей давления нетронутой обычной недели, — то есть он должен идти на треть
 *  быстрее ровной траты: работа приходит неровно, а несгоревший остаток дороже ранней траты. Решение агента 1 дек. (слово пользователя — «агрессивно»,
 *  без числа); проверено моделью host/test/controller.test.ts. */
export const LATE = 1 / 1.3;

/** Окна своего потолка каналов: имя окна → его доля недели и имя этой недели. */
const CAPS: Record<string, { share: number; week: string }> = Object.fromEntries(Object.values(WINDOWS).flatMap((w) => (w.cap ? [[w.cap.name, { share: w.cap.share, week: w.week }]] : [])));
/** Окно, чей сброс ещё не прошёл. Окно своего потолка провайдер называет не в каждом ответе, и его запись переживает сброс недели: запись старше
 *  свежей записи недели, по которой канал потратил больше всей недели (доля потолка × окно > неделя), живой не считается — потолок нетронут. */
export const liveWindow = (a: Pick<AccountSeen, "limits">, name: string, now: number): LimitWindow | undefined => {
  const w = a.limits[name], fresh = (x?: LimitWindow) => (x && (x.resets === 0 || x.resets > now) ? x : undefined);
  const cap = CAPS[name], week = cap && fresh(a.limits[cap.week]);
  return week && w && w.at < week.at && cap.share * w.used > week.used + EPS ? undefined : fresh(w);
};
/** Два чтения одного окна. Потрачено — для счёта лестницы: число как названо, и у окна over тоже: подписки в нём не осталось, остаток и давление — 0,
 *  аккаунт на кредитах идёт после аккаунтов с живой подпиской (решение дизайна «Ресурсы и план» 7 дек.: кредиты к сбросу недели не сгорают). */
const usedOf = (a: AccountSeen, name: string, now: number) => Math.min(1, liveWindow(a, name, now)?.used ?? 0);
/** Закрыто — окно выбрано и аккаунт сверх него не отвечает: окно over канал не закрывает. */
const shut = (a: AccountSeen, name: string, now: number) => { const w = liveWindow(a, name, now); return !!w && w.used >= 1 && !w.over; };
/** Канал отвечает сверх любого своего окна — пяти часов, недели или потолка: ответ сверх окна — кредиты, остатка подписки для счёта нет, а канал открыт. */
const beyond = (a: AccountSeen, channel: Channel, now: number) => { const w = WINDOWS[channel]; return [w.five, w.week, ...(w.cap ? [w.cap.name] : [])].some((n) => !!liveWindow(a, n, now)?.over); };

/** Каналы аккаунта — по его виду. */
export const kindChannels = (a: Pick<AccountSeen, "kind">): readonly Channel[] => KIND_CHANNELS[a.kind ?? CLAUDE];
/** Режим канала аккаунта. Записи нет — «по счёту»: правило одно для списка ключей, лестницы и записи машины. */
export const channelUse = (a: Pick<AccountSeen, "channels">, channel: Channel): ChannelUse => a.channels?.[channel] ?? { mode: "auto" };

/** Аккаунт выключен человеком: выключены все его каналы — его токеном к провайдеру не ходит никто. */
export const accountOff = (a: Pick<AccountSeen, "kind" | "channels">): boolean => kindChannels(a).every((ch) => channelUse(a, ch).mode === "off");

/** Срок канала аккаунта — час, к которому надо потратить его лимит: час сброса недели канала;
 *  неделя не начата или флот ещё не видел ответа аккаунта — 168 часов от сейчас. Подписка кончается раньше — срок её конец: за ним лимит не потратить. */
export function channelDue(a: AccountSeen, channel: Channel, now: number): number {
  const w = liveWindow(a, WINDOWS[channel].week, now), reset = w && w.resets ? w.resets : now + WEEK_MS;
  return a.paid !== undefined && a.paid > now ? Math.min(reset, a.paid) : reset;
}

/** Потолок, под который канал аккаунта держит запас: свой потолок соседнего канала той же недели — у аккаунта с меткой «беречь Fable». */
const keptCap = (a: AccountSeen, channel: Channel) =>
  a.keep && !WINDOWS[channel].cap ? kindChannels(a).map((ch) => WINDOWS[ch]).find((x) => x.cap && x.week === WINDOWS[channel].week)?.cap : undefined;

/** Длина ровной траты запаса — от начала недели до срока канала. Начало — час, когда неделя стала нетронутой: после сброса посреди
 *  цикла (22 дек.: 93 % → 0 за 48 ч до срока) целому окну Fable нужен весь его потолок, а не доля прошедшей недели. Флот этого часа не видел — срок минус неделя. */
function keptSpan(a: AccountSeen, channel: Channel, now: number): number {
  const zero = liveWindow(a, WINDOWS[channel].week, now)?.zero ?? 0;
  return Math.min(WEEK_MS, channelDue(a, channel, now) - Math.min(now, zero));
}

/** Запас Fable — доля недели, которую обычные модели не трогают на аккаунте с меткой «беречь Fable»: не больше остатка недели, остатка окна Fable
 *  в долях недели и ровной траты его потолка от начала недели до срока — запас сжимается к сроку, и остаток, который Fable уже не успеет взять,
 *  достаётся обычным. У канала со своим потолком и у аккаунта без метки запаса нет. */
export function channelReserve(a: AccountSeen, channel: Channel, now: number): number {
  const w = WINDOWS[channel], cap = keptCap(a, channel);
  if (!cap) return 0;
  return Math.min(1 - usedOf(a, w.week, now), cap.share * (1 - usedOf(a, cap.name, now)), (cap.share * Math.max(0, channelDue(a, channel, now) - now)) / keptSpan(a, channel, now));
}

/** Остаток аккаунта для канала: доля недели канала, которую сессия может потратить. Канал со своим потолком ограничен ещё и его окном;
 *  обычным моделям остаток недели достаётся без запаса Fable. */
export function channelRemainder(a: AccountSeen, channel: Channel, now: number): number {
  const w = WINDOWS[channel];
  if (beyond(a, channel, now)) return 0;
  const week = 1 - usedOf(a, w.week, now);
  return w.cap ? Math.min(week, w.cap.share * (1 - usedOf(a, w.cap.name, now))) : week - channelReserve(a, channel, now);
}

/** Открыт каналу: канал есть у аккаунта этого вида, вход принят, канал не выключен, подписка оплачена, его пять часов и неделя не выбраны, остаток есть.
 *  Каналу со своим потолком нужно ещё и открытое окно потолка. */
export function channelOpen(a: AccountSeen | undefined, channel: Channel, now: number): boolean {
  const w = WINDOWS[channel];
  if (!a?.ok || !kindChannels(a).includes(channel) || channelUse(a, channel).mode === "off" || (a.paid !== undefined && a.paid <= now) || shut(a, w.five, now) || shut(a, w.week, now) || (w.cap && shut(a, w.cap.name, now))) return false;
  return beyond(a, channel, now) || channelRemainder(a, channel, now) > EPS;
}

/** Закрыт только запасом Fable: окна не выбраны и подписка оплачена, а остаток недели сохранён целиком. */
export function channelKept(a: AccountSeen, channel: Channel, now: number): boolean {
  const w = WINDOWS[channel];
  return a.ok && channelUse(a, channel).mode !== "off" && !(a.paid !== undefined && a.paid <= now) && !shut(a, w.five, now) && !shut(a, w.week, now)
    && channelReserve(a, channel, now) > 0 && !channelOpen(a, channel, now);
}

/** Когда аккаунт снова открыт каналу, без новых ответов провайдера: самый поздний сброс окон, которые его держат; закрыт только запасом Fable —
 *  час, когда сжимающийся запас станет меньше остатка недели: срок − остаток недели × длина ровной траты ÷ доля потолка. Сброс недели — только когда выбрана
 *  сама неделя. 0 — открыт, канал выключен, вход не принят или сброс неизвестен. */
export function channelUsableAt(a: AccountSeen, channel: Channel, now: number): number {
  if (!a.ok || !kindChannels(a).includes(channel) || channelUse(a, channel).mode === "off" || channelOpen(a, channel, now)) return 0;
  const w = WINDOWS[channel];
  if (channelKept(a, channel, now)) return channelDue(a, channel, now) - ((1 - usedOf(a, w.week, now)) * keptSpan(a, channel, now)) / keptCap(a, channel)!.share;
  const at = (name: string) => (shut(a, name, now) ? (liveWindow(a, name, now)?.resets ?? 0) : 0);
  return Math.max(at(w.five), at(w.week), w.cap ? at(w.cap.name) : 0);
}

/** Час, когда аккаунт остынет. Горяч — пять часов идут быстрее времени: потрачено больше, чем прошло от начала окна по черте до его конца или срока
 *  канала, что раньше; час — начало окна + потрачено × длина черты. Час уже прошёл — аккаунт остыл; конец пяти часов неизвестен — 0: не горяч. */
export function channelHotUntil(a: AccountSeen, channel: Channel, now: number): number {
  const five = liveWindow(a, WINDOWS[channel].five, now);
  // пять часов over: стена пройдена, а аккаунт отвечает — не горяч
  if (!five?.resets || five.over) return 0;
  const start = five.resets - FIVE_MS;
  return start + five.used * Math.max(0, Math.min(five.resets, channelDue(a, channel, now)) - start);
}

/** Давление канала: остаток на оставшиеся до срока часы, в неделях своего потолка: 1 — нетронутая неделя (у канала со своим потолком — нетронутый
 *  потолок), та же корзина на 36 часов — 4,7. Счётчик — из ответа провайдера, поэтому расход вне флота уже в нём. */
export const channelPressure = (a: AccountSeen, channel: Channel, now: number): number =>
  ((channelRemainder(a, channel, now) / (WINDOWS[channel].cap?.share ?? 1)) * WEEK_MS) / Math.max(HOUR_MS, channelDue(a, channel, now) - now);

/** Темп — черта долей недели: сколько должно быть потрачено к этому часу, чтобы давление недели не было выше LATE. Для страницы: она рисует черту
 *  и недобор до неё. */
export const channelPace = (a: AccountSeen, channel: Channel, now: number): number => Math.max(0, 1 - (LATE * Math.max(HOUR_MS, channelDue(a, channel, now) - now)) / WEEK_MS);

/** Факты канала аккаунта на час now: режим, давление, «закрыт до» (0 — час неизвестен; поля нет — открыт), «остынет в» и час «все сюда». */
export function channelFact(a: AccountSeen, channel: Channel, now: number): LadderChannel {
  const use = channelUse(a, channel), hot = channelHotUntil(a, channel, now);
  return {
    mode: use.mode, pressure: channelPressure(a, channel, now),
    ...(channelOpen(a, channel, now) ? {} : { until: channelUsableAt(a, channel, now), ...(channelKept(a, channel, now) ? { kept: true as const } : {}) }),
    ...(hot > now ? { hotUntil: hot } : {}), ...(use.pull ? { pull: use.pull } : {}),
  };
}

/** Лестница флота на час now — из записей хозяина окон: аккаунты по имени, каналы каждого — по его виду. */
export function ladderOf(accounts: Record<string, AccountSeen>, routes: ProjectRoute[], pools: Pool[], now: number): Ladder {
  return {
    at: now, routes, pools,
    accounts: Object.keys(accounts).sort().map((name) => {
      const a = accounts[name]!;
      return {
        name, kind: a.kind ?? CLAUDE, tail: a.tail ?? "", ok: a.ok, ...(a.why ? { why: a.why } : {}), ...(a.refusedAt !== undefined ? { refusedAt: a.refusedAt } : {}), seenAt: Math.max(0, ...Object.values(a.limits).map((w) => w.at)),
        channels: Object.fromEntries(kindChannels(a).map((ch) => [ch, channelFact(a, ch, now)])),
      };
    }),
  };
}

/** Строки лестницы под канал — все аккаунты флота с этим каналом, без отбора по проекту: порядок строк экрана. */
export function channelRungs(ladder: Ladder, channel: Channel): Rung[] {
  return ladder.accounts.flatMap((a) => {
    const c = a.channels[channel];
    if (!c) return [];
    return [{
      account: a.name, mode: c.mode, pressure: c.pressure,
      ...(c.until !== undefined ? { until: c.until } : {}), ...(c.kept ? { kept: true as const } : {}), ...(c.hotUntil !== undefined ? { hotUntil: c.hotUntil } : {}),
    }];
  });
}

/** Что дано проекту сессии — слово отбора: all — все ресурсы; pools — ресурсы его пулов; none — у сессии нет проекта либо у проекта нет записи. */
export type Grant = { kind: "all" } | { kind: "pools"; names: Set<string> } | { kind: "none" };
export function grantOf(ladder: Pick<Ladder, "routes" | "pools">, project?: string): Grant {
  const r = project === undefined ? undefined : ladder.routes.find((x) => x.project === project);
  if (r?.all) return { kind: "all" };
  // пулы проекта разом: ресурс из двух его пулов в отборе один
  if (r?.pools) return { kind: "pools", names: new Set((ladder.pools ?? []).filter((p) => r.pools!.includes(p.name)).flatMap((p) => p.accounts)) };
  return { kind: "none" };
}

/** Доступен ли ресурс хоть одному проекту: проекту даны все ресурсы либо ресурс стоит в пуле, данном проекту. Недоступный никому
 *  машины не пробуют: вне пулов ресурс не трогается. */
export const reachable = (ladder: Pick<Ladder, "routes" | "pools">, name: string): boolean =>
  ladder.routes.some((r) => r.all || (ladder.pools ?? []).some((p) => r.pools?.includes(p.name) && p.accounts.includes(name)));

/** Строки лестницы под канал и проект одной сессии — вход общего правила выбора (chooseAccount): кандидаты сессии — ресурсы с её каналом
 *  из объединения пулов её проекта без повторов; проекту даны все — все. Сессия без проекта и проект без записи кандидатов не имеют. */
export function ladderRungs(ladder: Ladder, channel: Channel, project?: string): Rung[] {
  const grant = grantOf(ladder, project), rungs = channelRungs(ladder, channel);
  if (grant.kind === "none") return [];
  return grant.kind === "all" ? rungs : rungs.filter((r) => grant.names.has(r.account));
}
/* ===== Аккаунты флота для страницы и сессий: окна, срок и темп — итог правила службы ===== */

/** Аккаунт флота: имя — его почта, она же имя ключа флота; kind — вид: claude или gemini. Числа — только из ответов провайдера машинам флота.
 *  Настройки аккаунта — режимы каналов, метку, тариф — называет только список ключей (keys.list). */
export const Account = z.object({
  name: z.string(), kind: z.string().optional(),
  /** вход принят; нет — why называет причину */
  ok: z.boolean(),
  why: z.string().optional(),
  limits: z.array(Limit),
  /** остаток кредитов сверх подписки, как его назвал последний ответ провайдера (ChatGPT): ими аккаунт отвечает при выбранной неделе */
  credits: z.number().optional(),
});
export type Account = z.infer<typeof Account>;

/** Окна аккаунта наружу: живые и недели каналов — у недели срок, темп, запас Fable и час «остынет в». */
export function accountLimits(a: AccountSeen, now: number): Account["limits"] {
  const weeks = new Map(kindChannels(a).map((ch) => [WINDOWS[ch].week, ch]));
  return [...new Set([...weeks.keys(), ...Object.keys(a.limits).filter((n) => liveWindow(a, n, now))])].map((n) => {
    const w = liveWindow(a, n, now), ch = weeks.get(n);
    const reserve = ch ? channelReserve(a, ch, now) : 0, hot = ch ? channelHotUntil(a, ch, now) : 0;
    return {
      name: n, used: w?.used ?? 0, ...(w?.resets ? { resets: w.resets } : {}), ...(w ? { at: w.at } : {}), ...(w?.over ? { over: true as const } : {}),
      ...(ch ? { due: channelDue(a, ch, now), pace: channelPace(a, ch, now) } : {}),
      ...(reserve > EPS ? { reserve } : {}), ...(hot > now ? { hotUntil: hot } : {}),
    };
  });
}

/** Аккаунты флота в порядке траты — так их возьмёт новая сессия обычной модели без проекта. fresh — человек сбросил лимиты у провайдера:
 *  служба говорит машинам «изменилось: limits», их посредники пробуют аккаунты заново; новые числа — к следующему вопросу.
 *  С fresh запрос меняет записи (снимает «окно выбрано» и меняет вход у вида без пробы), поэтому «только читает» (reads) у него не объявлено. */
export const accountList = request("account.list", {
  owner: "keys", target: "service", tool: "Аккаунты флота в порядке траты — сверху тот, кого возьмёт новая сессия; у недели аккаунта due — срок, к которому надо потратить лимит, pace — сколько должно быть потрачено к этому часу (потрачено меньше — аккаунт недобирает), reserve — запас Fable: доля недели, которую обычные модели не трогают на аккаунте с меткой «беречь Fable», hotUntil — аккаунт горяч: час, когда остынет, мс. Окна лимитов — общие для флота: последние ответы провайдера любой машине. credits — остаток кредитов сверх подписки (ChatGPT): ими аккаунт отвечает при выбранной неделе; over у окна — оно выбрано, а аккаунт отвечает сверх него: такое окно его не закрывает. ok: false — вход не принят, why — причина. fresh: true — слово «лимиты сброшены у провайдера», оно меняет записи флота: машины пробуют аккаунты заново, у аккаунта без пробы (ChatGPT) записи «окно выбрано» сняты — он снова в выборе и при кредитах сверх подписки тратит их, пока провайдер не откажет 429; выбывшему аккаунту без пробы служба меняет вход у провайдера. Новые числа — к следующему вопросу. Без fresh запрос только читает.", example: {},
  input: z.object({ fresh: z.boolean().optional() }), output: z.object({ accounts: z.array(Account) }),
});

/** probe — проба: ничего не удаляет, отвечает, какие сессии сейчас идут на ключе. */
export const keysRemove = request("keys.remove", {
  owner: "keys", target: "service", admin: true,
  input: z.object({ name: z.string(), probe: z.boolean().optional() }), output: z.object({ sessions: z.array(z.string()).optional() }).loose(),
});
/** Значение ключа — только машине. until — когда спросить значение снова, мс: есть у ключа, чьё значение стареет (токен доступа аккаунта ChatGPT).
 *  proxy — статический прокси аккаунта, адрес с именем и паролем: всё, что машина шлёт провайдеру токеном этого аккаунта, идёт через него. */
export const keysValue = request("keys.value", {
  owner: "keys", target: "service", machineOnly: true,
  input: z.object({ name: z.string() }), output: z.object({ value: z.string(), protocol: Protocol, base: z.string().optional(), until: z.number().optional(), proxy: z.string().optional(), ...KeyOpts }),
});

/* ===== План подписок (strategy) ===== */

/** Окно плана — неделя лимита аккаунта: отрезок между двумя сбросами счётчика недели. Непотраченное к концу окна сгорает.
 *  tier — стоит у окон фазы 5x аккаунта Claude: у пары «аккаунт и тариф» счётчик свой, это окно — счётчика 5x. */
export const PlanWindow = z.object({ from: z.number(), to: z.number(), tier: Tier.optional() });
export type PlanWindow = z.infer<typeof PlanWindow>;
/** Полоса плана — одно окно ресурса на отрезке: name — имя окна из полос вида (barsOf); windows — его недели по часу сброса, который назвал
 *  провайдер, целиком каждая, что задевает отрезок; час сброса ещё не назван — окон нет. */
export const PlanLane = z.object({ name: z.string(), windows: z.array(PlanWindow) });
export type PlanLane = z.infer<typeof PlanLane>;
/** Шаг цикла оплаты аккаунта Claude: at — час, tier — что купить в этот час (и сразу нажать кенсел). */
export const PlanStep = z.object({ at: z.number(), tier: Tier });
export type PlanStep = z.infer<typeof PlanStep>;
/** План ресурса на отрезке. kind — вид; lanes — полосы вида. bill — действующая запись подписки ресурса.
 *  paid — до какого часа оплачено. У Claude это цикл «платёж и сразу кенсел»: подписка в этот час кончается. steps — шаги цикла по порядку:
 *  у аккаунта на 10x — «5x» в час paid и «10x» за 36 часов до сброса недели, идущей после той, где 10x кончился (её счётчик 10x выжжен);
 *  у аккаунта на 5x — один шаг «10x» (конец 10x у него — начало оплаченного периода: paid минус месяц). Окна такого аккаунта: 10x до конца 10x,
 *  от него до шага «10x» — окна с tier 5x, от шага «10x» на месяц — прогноз 10x; разрыва между ними нет. Шаги считаются из тарифа ресурса и paid:
 *  тарифа, срока или часа сброса недели нет — шагов нет.
 *  У ChatGPT и Antigravity paid — день продления: подписка продлевается сама, окна идут без разрыва, шагов нет. */
export const PlanAccount = z.object({ account: z.string(), kind: z.enum(KINDS), lanes: z.array(PlanLane), paid: z.number().optional(), steps: z.array(PlanStep).optional(), bill: z.lazy(() => Bill).optional(), /** записи подписки, чей период начался в дни отрезка: платежи на ленте, и прошлые тоже */ bills: z.array(z.lazy(() => Bill)).optional(), /** платежи Claude на отрезке, записанные часом: час и что куплено, суммы у них нет; счёт того же дня и тарифа — тот же платёж, он стоит в bills */ pays: z.array(PlanStep).optional() });
export type PlanAccount = z.infer<typeof PlanAccount>;
/** Запись подписки ресурса — из счёта или записанная руками (границы подписки); файл и текст счёта нигде не хранятся. invoice — номер счёта или
 *  заказа: у ручной записи его нет. tier — тариф строкой, как его называет продавец (у Claude — 5x или 10x). start и end — дни периода, ГГГГ-ММ-ДД;
 *  issued — день, когда счёт выписан; by — кто записал. У ресурса запись одна — действующая: с самым поздним началом периода, при равном — записанная позже. */
export const Bill = z.object({ account: z.string(), invoice: z.string().optional(), tier: z.string(), start: z.string(), end: z.string(), amount: z.number(), currency: z.string(), issued: z.string().optional(), by: z.string() });
export type Bill = z.infer<typeof Bill>;
/** День ГГГГ-ММ-ДД. */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** План на отрезке: по каждому ресурсу флота — его полосы, оплата и запись подписки. Считается на каждый запрос из часов сброса окон ресурса. */
export const strategyGet = request("strategy.get", {
  owner: "strategy", target: "service", reads: true, example: {"from":1796256000000,"to":1796860800000}, uses: ["keys"],
  tool: "План подписок на отрезке from — to (мс): по каждому ресурсу флота любого вида (kind) — lanes: полосы его окон (name — имя окна, windows — недели окна, отрезки между сбросами счётчика, from и to — мс; отдаются целиком все, что задевают отрезок, и в прошлом тоже). Непотраченное к концу окна сгорает. paid — до какого часа оплачена подписка. У аккаунта Claude это конец подписки: кенсел нажат сразу после платежа, после этого часа аккаунт не берут; steps — шаги цикла оплаты по порядку, каждый {at — час, tier — что купить и сразу нажать кенсел}: у аккаунта на 10x — 5x в час paid и 10x за 36 часов до сброса недели, идущей после той, где кончился 10x; у аккаунта на 5x — один шаг 10x. Счётчики окон у каждого тарифа свои: окно с tier 5x — окно фазы 5x между концом 10x и шагом 10x; окна после шага 10x — прогноз на месяц. У ChatGPT и Antigravity paid — день продления: ресурс после него работает дальше. bill — действующая запись подписки: номер счёта, тариф, период, сумма, кто записал; bills — записи, чей период начался на отрезке: платежи, и прошлые тоже; pays — платежи, записанные часом и ещё без счёта: {at — час, tier — что куплено}, суммы у них нет.",
  input: z.object({ from: z.number(), to: z.number() }), output: z.object({ accounts: z.array(PlanAccount) }),
});
/** Границы подписки ресурса руками либо час платежа аккаунта Claude с купленным тарифом — одним вызовом что-то одно. */
export const strategySet = request("strategy.set", {
  owner: "strategy", target: "service", admin: true, example: {"account":"chatgpt/a@b.c","start":"2026-11-17","end":"2026-12-17","tier":"ChatGPT Pro","amount":200,"currency":"USD"},
  tool: "Границы подписки ресурса любого вида: account — имя ресурса («вид/почта»), start и end — первый и последний день оплаченного периода (ГГГГ-ММ-ДД), tier — тариф строкой (у Claude — 5x или 10x: он записывается в ресурс), amount и currency — сумма платежа; все пять полей называются вместе. Так записывают оплату, о которой сказал человек или которая видна в счёте, который флот не распознал. Запись действует, если её период начинается не раньше действующей записи ресурса (из счёта или ручной); иначе отказ stale. В журнал аккаунтов идёт строка, кто записал. Запись границ аккаунта Claude, чей период ещё идёт, называет и срок «оплачено до» — конец периода, если срока нет или он раньше. Другая форма — час платежа аккаунта Claude: account, since — час последнего платежа, мс (человек заплатил и сразу нажал кенсел) и tier — что куплено, 5x или 10x (записывается в ресурс; без него отказ bad_input): оплачено до того же часа того же числа следующего месяца; из тарифа и срока план считает шаги цикла; после этого часа аккаунт не берут, пока не записан новый платёж или счёт. У ChatGPT и Antigravity такой формы нет: их подписка продлевается сама.",
  input: z.object({ account: z.string(), since: z.number().optional(), start: Day.optional(), end: Day.optional(), tier: z.string().min(1).optional(), amount: z.number().optional(), currency: z.string().min(1).optional() }), output: Done,
});

/** Счёт: текст, вынутый из PDF, распознаётся один раз; остаются поля счёта — записью подписки ресурса. Вид ресурса называет продавец в тексте;
 *  текст не распознан — отказ с названиями ненайденных полей. Аккаунту Claude запись, чей период ещё идёт, называет «оплачено до» — конец дня,
 *  которым кончается её период: часа в счёте нет; срок, записанный часом платежа в тот же день или позже, остаётся. */
export const strategyBill = request("strategy.bill", {
  owner: "strategy", target: "service", admin: true, example: {"text":"Invoice number ABCD1234-0001\nDate of issue December 2, 2026\n…"},
  tool: "Загрузить счёт подписки ресурса: text — весь текст счёта из PDF как есть. Продавец в тексте называет вид ресурса: Anthropic — Claude, OpenAI — ChatGPT (счёт Stripe: строки Invoice number, Date of issue, почта, название плана, период, Amount due), Google Play — Antigravity (квитанция: Your account, Order number, Order date, «automatically renew on», Total). Счёт ложится на ресурс этого вида с почтой из счёта. План распознаёт поля и записывает их действующей записью подписки ресурса; файл и текст не хранятся. У Claude тариф 5x или 10x записывается в ресурс; счёт, чей период ещё идёт, называет, до какого дня оплачена подписка (paid — конец дня, которым кончается период). У ChatGPT и Antigravity конец периода — день продления. Не распознано — отказ bad_bill называет ненайденные поля; счёт с периодом раньше действующей записи — отказ stale.",
  input: z.object({ text: z.string() }), output: z.object({ bill: Bill, paid: z.number().optional() }),
});

/* ===== GitHub (github) ===== */

/** events — приложение подписано на события репозиториев: слияние PR сдаёт шаг-ожидание тикета. Приложение, созданное до событий, заменяют (github.setup с replace). */
export const githubApp = request("github.app", { owner: "github", target: "service", input: Empty, output: z.object({ installed: z.boolean(), name: z.string().optional(), url: z.string().optional(), repos: z.array(z.string()).optional(), events: z.boolean().optional() }) });
export const githubSetup = request("github.setup", { owner: "github", target: "service", admin: true, input: z.object({ code: z.string().optional(), redirect: z.string().optional(), org: z.string().optional(), replace: z.boolean().optional() }), output: z.object({ url: z.string().optional(), installed: z.boolean(), form: z.object({ action: z.string(), manifest: z.unknown() }).optional() }) });
export const githubToken = request("github.token", { owner: "github", target: "service", machineOnly: true, input: z.object({ repo: z.string() }), output: z.object({ token: z.string(), expires: z.number() }) });

/** Репозиторий GitHub: владелец/имя. */
export const Repo = z.string().regex(/^[A-Za-z0-9-]+\/(?!\.\.?$)[\w.-]+$/, "репозиторий вида владелец/имя");
/** Репозитории профилей флота: их профили встают плагинами в сессии. Не задан — пустой список. Пишет админ со своего устройства. */
export const reposGet = request("repos.get", { owner: "github", target: "service", reads: true, input: Empty, output: z.object({ repos: z.array(Repo) }) });
export const reposSet = request("repos.set", { owner: "github", target: "service", admin: true, deviceOnly: true, input: z.object({ repos: z.array(Repo) }), output: Done });

/* ===== Правила переписывания запросов к модели (rewrite) ===== */

/** Правила флота списком, в порядке применения; запись заменяет список целиком. Пишет админ со своего устройства. */
export const rewriteGet = request("rewrite.get", { owner: "rewrite", target: "service", reads: true, input: Empty, output: z.object({ rules: z.array(ProxyRule) }) });
export const rewriteSet = request("rewrite.set", { owner: "rewrite", target: "service", admin: true, deviceOnly: true, input: z.object({ rules: z.array(ProxyRule) }), output: Done });
/** Проверка правил на тексте движком правил — тем же, каким посредник машины правит запросы к модели: страница движок не повторяет.
 *  Без rules — правила флота как есть. flaws — ошибки правил по имени (негодная регулярка); hits — сколько раз сработало каждое. */
export const rulesTest = request("rules.test", {
  owner: "rewrite", target: "service",
  input: z.object({ text: z.string(), scope: RuleScope.optional(), model: z.string().optional(), rules: z.array(ProxyRule.partial().extend({ name: z.string() })).optional() }),
  output: z.object({ after: z.string(), hits: z.record(z.string(), z.number()), flaws: z.record(z.string(), z.string()) }),
});

/* ===== Цены моделей (analytics) ===== */

/** Цены моделей флота: доллары за миллион токенов по видам; модель без цены в стоимость не идёт. */
export const Prices = z.record(z.string(), z.object({ input: z.number().min(0).optional(), output: z.number().min(0).optional(), cacheRead: z.number().min(0).optional(), cacheWrite: z.number().min(0).optional() }));
export type Prices = z.infer<typeof Prices>;
export const pricesGet = request("prices.get", { owner: "analytics", target: "service", reads: true, input: Empty, output: z.object({ prices: Prices }) });
/** Запись заменяет цены целиком. Пишет админ со своего устройства. */
export const pricesSet = request("prices.set", { owner: "analytics", target: "service", admin: true, deviceOnly: true, input: z.object({ prices: Prices }), output: Done });

/* ===== Аналитика (analytics) — ClickHouse в стороне ===== */

export const analyticsQuery = request("analytics.query", {
  owner: "analytics", target: "service",
  tool: "Расход флота: вызовы модели и токены — из записей ответа модели в истории разговоров. by — разрез (day, model, machine, session, person, project, account — аккаунт, на котором прошёл вызов), since и until — даты.", example: {"by":"day","since":"2026-11-01","until":"2026-11-15"}, reads: true,
  input: z.object({ by: z.enum(["day", "model", "machine", "session", "person", "project", "account"]), since: z.string(), until: z.string(), machine: z.string().optional() }),
  output: z.object({ rows: z.array(z.object({ key: z.string(), calls: z.number(), input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number(), cost: z.number().optional() })) }),
});
/** Состояние истории. on — ClickHouse подключён; ok и ms — ответил ли и за сколько; по машинам: rows — записей разговоров, last — время последней. */
export const analyticsState = request("analytics.state", {
  owner: "analytics", target: "service", tool: "Состояние ClickHouse: отвечает ли, сколько записей разговоров принято от каждой машины и когда последняя.", example: {}, reads: true,
  input: Empty,
  output: z.object({ on: z.boolean(), ok: z.boolean(), ms: z.number().optional(), error: z.string().optional(), machines: z.array(z.object({ machine: z.string(), rows: z.number(), last: z.number().optional() })) }),
});

/* ===== История флота (analytics) — журналы машин в ClickHouse ===== */

/** Пачка строк журнала машины. file — имя файла журнала, pos — место начала пачки в файле, байты; lines — строки файла как есть, по порядку.
 *  Служба пишет пачку в ClickHouse внутри запроса и отвечает после записи: отказ — машина место не сдвигает и шлёт пачку снова.
 *  Ключ строки — машина (из пропуска), файл, начало пачки, номер строки в пачке: повтор пачки строк не добавляет. Только машине.
 *  Таблицу называет имя файла: talk-<дата>.jsonl — записи разговоров, они идут в историю разговоров (ключ — разговор и место записи); остальные файлы — журнал. */
export const logWrite = request("log.write", {
  owner: "analytics", target: "service", machineOnly: true,
  input: z.object({ file: z.string(), pos: z.number(), lines: z.array(z.string()) }), output: Done,
});
/** Строка истории: at — мс; session — позывной; account — аккаунт Claude; status — статус ответа провайдера; kind — вид отказа или события; text — причина словами; data — остальные поля строки журнала. */
export const LogRow = z.object({
  at: z.number(), machine: z.string(), part: z.string(), level: z.string(), msg: z.string(),
  session: z.string().optional(), account: z.string().optional(), status: z.number().optional(), kind: z.string().optional(), text: z.string().optional(), data: z.unknown().optional(),
});
export type LogRow = z.infer<typeof LogRow>;
/** Чтение истории из ClickHouse, новые первыми. msg — имя строки или его начало: call — вызов модели, route — решение о выборе аккаунта, account. — события аккаунтов. */
export const logQuery = request("log.query", {
  owner: "analytics", target: "service",
  tool: "История флота из ClickHouse — строки журналов всех машин, новые первыми. msg — имя строки или его начало (call — вызовы модели, route — выбор аккаунта со счётом кандидатов, account. — события аккаунтов: переход, полон, окно закрыто, токен не годен, рычаг повёрнут); machine, session (позывной), account (почта), level; since и before — время, мс. cut: true — ответ упёрся в limit: дальше читай с before — временем последней строки.", example: {"msg":"call","limit":20}, reads: true,
  input: z.object({ msg: z.string().optional(), machine: z.string().optional(), session: z.string().optional(), account: z.string().optional(), level: z.enum(["info", "warn", "error"]).optional(), since: z.number().optional(), before: z.number().optional(), limit: z.number().optional() }),
  output: z.object({ lines: z.array(LogRow), cut: z.boolean() }),
});

/* ===== Наблюдение (obs) ===== */

/** Оповещения флота о сбоях: off — не звать; min — с какого числа отказов за окно звать; to — кого звать (не названы — админы);
 *  offline — машина без связи дольше стольких минут — звать, 0 — не звать; failed: false — о сессии со сбоем не звать. */
export const AlertPrefs = z.object({ off: z.boolean().optional(), min: z.number().int().min(1).optional(), to: z.array(Person).optional(), offline: z.number().min(0).optional(), failed: z.boolean().optional() });
export type AlertPrefs = z.infer<typeof AlertPrefs>;
/** set — что задано во флоте; defaults — значения службы для незаданного: их знает только она. */
export const alertsGet = request("alerts.get", { owner: "obs", target: "service", reads: true, input: Empty, output: z.object({ set: AlertPrefs, defaults: z.object({ min: z.number(), offline: z.number() }) }) });
/** Запись заменяет оповещения целиком. Пишет админ со своего устройства. */
export const alertsSet = request("alerts.set", { owner: "obs", target: "service", admin: true, deviceOnly: true, input: AlertPrefs, output: Done });

/** Строка наблюдения — отказ запросу или ошибка, пойманная на месте (type report). Об удачном запросе строки нет: его хранит журнал Worker'ов. */
export const ObsRow = z.object({
  trace: z.string(), at: z.number(), type: z.string(), from: z.string(), to: z.string().optional(), word: z.string().optional(), why: z.string().optional(),
  ms: z.number(), spans: z.array(z.object({ part: z.string(), ms: z.number() })).optional(),
});
export type ObsRow = z.infer<typeof ObsRow>;
export const obsRecent = request("obs.recent", {
  owner: "obs", target: "service", tool: "Последние отказы флота со словом отказа, причиной и временем по частям. name — имя запроса (или его начало), of — один запрос по его trace. cut: true — ответ упёрся в limit: дальше читай с before — временем последней строки.", example: {"limit":20}, reads: true,
  // of — строки одного запроса по его trace; name — имя запроса
  input: z.object({ name: z.string().optional(), of: z.string().optional(), before: z.number().optional(), limit: z.number().optional() }),
  output: z.object({ rows: z.array(ObsRow), cut: z.boolean() }),
});
export const obsStats = request("obs.stats", {
  owner: "obs", target: "service", tool: "Отказы флота за период: число по именам запросов и по времени.", example: {"since":1794700000000,"until":1794786400000}, reads: true,
  input: z.object({ since: z.number(), until: z.number() }),
  output: z.object({ types: z.array(z.object({ type: z.string(), failed: z.number() })), buckets: z.array(z.object({ at: z.number(), failed: z.number() })) }),
});
/** Сводка здоровья флота одним ответом: машины, отказы за час, последние сбои частей и ошибки, пойманные на месте. */
export const obsHealth = request("obs.health", {
  owner: "obs", target: "service", tool: "Здоровье флота: машины на связи и без связи, число отказов за час, последние сбои частей и ошибки страницы и Host.", example: {}, reads: true,
  input: Empty,
  output: z.object({
    machines: z.object({ total: z.number(), online: z.number(), offline: z.array(z.object({ name: z.string(), since: z.number() })) }),
    sessions: z.object({ total: z.number(), failed: z.array(z.string()), waiting: z.number() }),
    /** отказов за час */
    refused: z.number(),
    failures: z.array(LedgerEvent),
    reports: z.array(z.object({ at: z.number(), part: z.string(), level: z.string(), msg: z.string(), who: z.string() })),
    /** последние числа Host каждой машины */
    hosts: z.array(HostMetrics.extend({ machine: z.string() })).optional(),
    /** когда служба последний раз сверяла картину флота (машины без связи, сессии со сбоем): срок держат часы флота */
    watched: z.number().optional(),
  }),
});
/** Числа Host за минуту: шлёт машина своим пропуском. Первое число машины заводит на часах флота сверку картины: машина без связи дольше порога и сессия со сбоем — оповещение админам. */
export const obsMetrics = request("obs.metrics", { owner: "obs", target: "service", machineOnly: true, input: HostMetrics, output: Done });
/** Ряд чисел Host одной машины за период (хранится 7 дней), старые первыми. */
export const obsSeries = request("obs.series", {
  owner: "obs", target: "service", tool: "Ряд чисел Host машины по минутам за период: сессии, очередь ввода, время провайдера, сбои процессов. Хранится 7 дней; limit: 1 — последняя минута.", example: {"machine":"laptop"}, reads: true,
  input: z.object({ machine: Name, since: z.number().optional(), until: z.number().optional(), limit: z.number().optional() }),
  output: z.object({ rows: z.array(HostMetrics) }),
});
/** Ошибка страницы или Host, пойманная на месте. Видна в obs.recent строкой с именем report. */
export const obsReport = request("obs.report", {
  owner: "obs", target: "service",
  input: z.object({ part: z.string(), level: z.enum(["warn", "error"]), msg: z.string(), stack: z.string().optional(), data: z.unknown().optional() }), output: Done,
});

/* ===== Файлы (files) ===== */

/** Загрузить содержимое по хэшу: в ответе — подписанные ссылки на загрузку для тех хэшей, которых в хранилище ещё нет. Байты идут по ссылке, мимо Worker'а. */
export const filesPut = request("files.put", {
  owner: "files", target: "service",
  input: z.object({ files: z.array(z.object({ hash: Hash, size: z.number() })) }),
  output: z.object({ upload: z.record(z.string(), z.string()) }),
});
/** Подписанная ссылка на содержимое по хэшу, на час. name — имя для скачивания: с ним ссылка отдаёт файл вложением. Содержимого нет — no_file. */
export const filesGet = request("files.get", {
  owner: "files", target: "service",
  input: z.object({ hash: Hash, name: z.string().optional() }),
  output: z.object({ url: z.string() }),
});
/* ===== Сайты (sites) ===== */

/** Записать сайт: список «путь → хэш» и настройки. Имя новое — сайту выдаётся адрес (с секретом либо названный в address), имя есть — адрес прежний,
 *  запись заменяется целиком. Зовёт машина после загрузки содержимого; callsign — сессия, которая выкладывает: по ней берётся проект и исполнитель тикетов. */
export const sitesPut = request("sites.put", {
  owner: "sites", target: "service", machineOnly: true,
  input: z.object({
    name: SiteName, address: SiteName.optional(), callsign: Callsign,
    files: z.array(z.object({ path: z.string(), hash: Hash, size: z.number() })),
    commit: z.string().optional(), dirty: z.boolean().optional(), comments: z.boolean().optional(), marks: z.boolean().optional(), feedback: z.string().optional(),
  }),
  /** notes — замечания к страницам сайта глазами человека; выкладка прошла */
  output: z.object({ url: z.string(), notes: z.array(Note) }),
});
/** Сколько страниц читает проверка страниц и какой длины, байты: у операции есть предел, сайт из сотен страниц она не обходит.
 *  Одно правило на выкладку (служба читает страницы из хранилища) и на проверку без выкладки (страницы выбирает машина). */
export const SITE_CHECK = { pages: 10, bytes: 512 * 1024 } as const;
/** Замечания к страницам без выкладки: текст страниц приходит в запросе, служба ничего не записывает. Зовёт машина (site.check).
 *  Длина text — в знаках строки: их не больше, чем байт в файле страницы, и страницу, которую машина взяла по размеру файла, предел не режет. */
export const sitesCheck = request("sites.check", {
  owner: "sites", target: "service", machineOnly: true,
  input: z.object({ callsign: Callsign, pages: z.array(z.object({ path: z.string(), text: z.string().max(SITE_CHECK.bytes) })).max(SITE_CHECK.pages) }),
  output: z.object({ notes: z.array(Note) }),
});
export const siteRemove = request("site.remove", {
  owner: "sites", target: "service",
  tool: "Удалить сайт флота по имени: адрес перестаёт отвечать, база сайта стирается, имя свободно. name — имя, под которым сайт выложен (site_publish). Отказ: no_site — сайта с таким именем во флоте нет.",
  example: { name: "inbox" },
  input: z.object({ name: SiteName }),
  output: z.object({ removed: z.boolean() }),
});
export const siteGet = request("site.get", {
  owner: "sites", target: "service", uses: ["fleet"],
  tool: "Сайт флота по имени: адрес, кто выложил, из какого коммита и кому идут комментарии человека. Бери, чтобы дать человеку ссылку на страницу или узнать, свежая ли она. Сайт из папки проекта в git выкладки не ждёт: docs-<проект> — страницы записей проекта (<место>/<имя>.html — страница записи, тот же путь с .md — её файл текстом), адрес выдаётся этим запросом; сайт из папки sites/<имя> получает адрес с первым коммитом в неё. Отказы: no_site — сайта с таким именем во флоте нет; forbidden — проект не ваш; not_owner — имя docs-<проект> занято сайтом, выложенным папкой.",
  example: { name: "report" }, reads: true,
  input: z.object({ name: SiteName }),
  output: z.object({ url: z.string(), by: z.string(), commit: z.string().optional(), feedback: z.string().optional() }),
});
/** Сайты флота, чьи комментарии человека идут на адрес to (сессии или посту): исполнитель назван сайту (feedback), а не назван —
 *  выложившая сессия. Сайт из папки проекта в git и сайт документов проекта сюда не входят: исполнителя их комментариев выкладка не называет, перевести их нечем.
 *  Спрашивает машина, когда сессия убирает себя: за ушедшей сессией комментарии не дошли бы никому. */
export const siteList = request("site.list", {
  owner: "sites", target: "service", reads: true,
  input: z.object({ to: z.string().min(1) }),
  output: z.object({ sites: z.array(z.object({ name: SiteName })) }),
});
export const siteDb = request("site.db", {
  owner: "sites", target: "service",
  tool: "Запрос SQL (SQLite) к базе сайта флота. У каждого сайта своя база: её же читает и пишет код страницы функцией sb.db(sql, ...params). Бери, чтобы завести таблицы сайта, наполнить их данными, прочитать то, что записала страница, и комментарии человека: таблица sb_comments (block, el, label, quote, text, ticket, reply — ответ человеку пишешь в reply) и sb_marks (block, seen). name — имя сайта, sql — один запрос, params — значения для знаков «?». Ответ: rows — строки. Отказы: no_site, bad_sql — с текстом ошибки SQLite.",
  example: { name: "inbox", sql: "select id, block, label, quote, text from sb_comments where ticket is null" },
  input: z.object({ name: SiteName, sql: z.string().min(1), params: z.array(z.union([z.string(), z.number(), z.null()])).optional() }),
  output: z.object({ rows: z.array(z.record(z.string(), z.unknown())) }),
});

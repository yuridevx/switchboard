// Аналитика (analytics): цены моделей, запросы к ClickHouse, история журналов.
import { Done, Empty, Person, request, z } from "../define.ts";
import { JournalLine } from "./machine.ts";

/* ===== Цены моделей (analytics) ===== */

/** Цены моделей флота: доллары за миллион токенов по видам; модель без цены в стоимость не идёт. */
export const Prices = z.record(z.string(), z.object({ input: z.number().min(0).optional(), output: z.number().min(0).optional(), cacheRead: z.number().min(0).optional(), cacheWrite: z.number().min(0).optional() }));
export type Prices = z.infer<typeof Prices>;
export const pricesGet = request("prices.get", {
  owner: "analytics", target: "service", reads: true,
  tool: "Цены моделей флота: доллары за миллион токенов по видам; по ним считается стоимость расхода. Бери на вопрос о цене и перед prices_set.",
  example: {},
  input: Empty, output: z.object({ prices: Prices }),
});
/** Запись заменяет цены целиком. */
export const pricesSet = request("prices.set", {
  owner: "analytics", target: "service", admin: true,
  tool: "Поменять цены моделей — по просьбе админа. Запись заменяет все цены: возьми prices из prices_get, поправь своё и пошли всё. Ключ — имя модели или его начало; input, output, cacheRead, cacheWrite — доллары за миллион токенов. Модель без цены в стоимость не идёт.",
  example: { prices: { "claude-opus": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 } } },
  input: z.object({ prices: Prices }), output: Done,
});

/* ===== Аналитика (analytics) — ClickHouse в стороне ===== */

export const analyticsQuery = request("analytics.query", {
  owner: "analytics", target: "service",
  tool: "Расход флота: вызовы модели и токены — из записей ответа модели в истории разговоров. by — разрез (day, model, machine, session, person, project, account — аккаунт, на котором прошёл вызов), since и until — даты: день until не входит.", example: {"by":"day","since":"2026-11-01","until":"2026-11-15"}, reads: true,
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

/** Пачка строк журнала машины — по куску от каждого файла: file — имя файла журнала, pos — место начала куска в файле, байты; lines — строки файла как есть, по порядку.
 *  Служба пишет пачку в ClickHouse внутри запроса и отвечает после записи: отказ — машина мест не сдвигает и шлёт пачку снова.
 *  Ключ строки — машина (из пропуска), файл, начало куска, номер строки в нём: повтор пачки строк не добавляет. Только машине.
 *  Таблицу называет имя файла: talk-<дата>.jsonl — записи разговоров, они идут в историю разговоров (ключ — разговор и место записи); остальные файлы — журнал. */
export const logWrite = request("log.write", {
  owner: "analytics", target: "service", machineOnly: true,
  input: z.object({ files: z.array(z.object({ file: z.string(), pos: z.number(), lines: z.array(z.string()) })) }), output: Done,
});
/** Строка журнала машины, как её отдаёт история флота: та же форма, что у machine.journal, и машина; пусто — строка службы. account — аккаунт;
 *  status — статус ответа провайдера; kind — вид отказа или события. */
export const FleetLine = JournalLine.extend({
  machine: z.string(), callsign: z.string().optional(), account: z.string().optional(), status: z.number().optional(), kind: z.string().optional(), why: z.string().optional(),
});
export type FleetLine = z.infer<typeof FleetLine>;
/** Чтение истории из ClickHouse, новые первыми. msg — имя строки или его начало: call — вызов модели, route — решение о выборе аккаунта, account. — события аккаунтов. */
export const logQuery = request("log.query", {
  owner: "analytics", target: "service",
  tool: "История флота из ClickHouse — строки журналов всех машин, новые первыми. msg — имя строки или его начало (call — вызовы модели, route — выбор аккаунта со счётом кандидатов, account. — события аккаунтов: переход, полон, окно закрыто, токен не годен, рычаг повёрнут); machine, session (позывной), account (почта), level; since и before — время, мс. Строка — как в machine_journal: t (мс), part, level, msg, callsign, why и остальные поля строки рядом; сверх них machine. cut: true — вошло не всё: дальше читай с before — временем последней строки.", example: {"msg":"call","limit":20}, reads: true, long: { list: "lines" },
  input: z.object({ msg: z.string().optional(), machine: z.string().optional(), session: z.string().optional(), account: z.string().optional(), level: z.enum(["info", "warn", "error"]).optional(), since: z.number().optional(), before: z.number().optional(), limit: z.number().optional() }),
  output: z.object({ lines: z.array(FleetLine), cut: z.boolean() }),
});

/* ===== Чем пользуются люди (analytics) — действия человека на странице, сложенные по фичам ===== */

/** Строка таблицы: запись фичи; again — второй раз за полминуты значит «не увидел, что сработало»; long — долгое ожидание здесь норма.
 *  null — действия человека нет: страница шлёт запрос сама. */
type Use = string | null | { page: string; again?: true; long?: true };
/** Действие → запись фичи: таблица одна, и имена в ней — закрытый список: содержания имя не несёт. Ключ — запрос страницы, где нужно точнее —
 *  с полем или методом после двоеточия; действия без запроса: screen — открытый раздел, где есть
 *  своя запись — с вкладкой; open — форма, после которой ждут действия,
 *  tap — нажатие. Имя берёт первая подошедшая строка: точные стоят выше общей. Строка есть у каждого запроса, который зовёт страница, и
 *  у каждой её метки data-use — держит гейт (tools/gate). */
export const USES = {
  // разговор
  "message": "talk-input", "message.cancel": "talk-input", "answer": "questions", "files.put": "session-files",
  "session.call:interrupt": "talk-input", "session.call:sideQuestion": { page: "talk-input", long: true }, "session.call:compact": "context", "session.call:restart": "session-stop",
  "session.call:tasks": "session-work", "session.call:taskStop": "session-work", "session.call:mcpToggle": "session-work", "session.call:mcpReconnect": "session-work", "session.call:mcpAuthenticate": "session-work",
  "session.call": null,
  "session.rewind": { page: "rewind", again: true }, "session.rest": "persist",
  // сейф: запись фичи — «Сейф секретов»
  "secret.put": "safe", "secret.deny": "safe", "secret.remove": "safe", "secret.list": null,
  // сессия
  "session.open:stopped": "work-list", "session.open:point": "archive", "session.open:move": "session-move", "session.open:talk": "archive", "session.open:session": "fork", "session.open": "session-open",
  "session.update:model": { page: "model-switch", again: true }, "session.update:persist": { page: "persist", again: true }, "session.update:effort": { page: "session-values", again: true },
  "session.update:mode": { page: "session-values", again: true }, "session.update:place": "work-list", "session.update": "session-values",
  "session.start": { page: "session-stop", again: true }, "session.stop": { page: "session-stop", again: true }, "session.remove": "session-stop",
  "points.save": { page: "archive", again: true }, "points.delete": "archive", "talk.find": "history-search",
  // проект и записи
  "project.set": "projects", "project.remove": "projects", "workshop.pause": "workshop-screen", "board.do": "boards",
  // ресурсы
  "keys.set": "accounts", "keys.remove": "accounts", "keys.fresh": "accounts", "keys.pool": "pools", "keys.route": "pools", "strategy.set": "plan", "strategy.bill": "plan",
  "prices.set": "spend", "rewrite.set": "rewrite", "rules.test": "rewrite",
  // флот
  "invite": "people", "revoke": "people", "people.set": "people", "people.remove": "people", "consent": "oauth", "builds.keeper": "keeper-install", "builds.deploy": "deploy", "part.restart": "keeper",
  "hire.order": { page: "hire", long: true }, "hire.release": "hire", "repos.set": "github", "github.setup": "github", "alerts.set": "alerts",
  // человек
  "reach.bot:token": "telegram", "reach.bot": null, "reach.telegram": "telegram", "reach.remove": "push",
  // без запроса
  "screen:work": "work-list", "screen:workshop": "project-map", "screen:docs": "docs-screen", "screen:archive": "archive", "screen:spend": "spend", "screen:fleet": "accounts",
  "screen:machine": "machines", "screen:observe": "health", "screen:settings": "prefs", "screen:find": "find", "screen:keys": "page-shell",
  "screen:workshop:deeds": "workshop-screen", "screen:workshop:boards": "boards", "screen:workshop:t": "boards", "screen:workshop:people": "roles", "screen:workshop:numbers": "book", "screen:workshop:setup": "workshop-def",
  "screen:fleet:plan": "plan", "screen:fleet:history": "account-choice", "screen:fleet:machines": "machines", "screen:fleet:releases": "deploy",
  "screen:observe:ledger": "ledger", "screen:observe:machine": "machine-journal",
  "screen:settings:people": "people", "screen:settings:passes": "people", "screen:settings:alerts": "push", "screen:settings:proxy": "rewrite", "screen:settings:fleet": "alerts", "screen:settings:github": "github",
  "open:new": "session-open", "open:model": "model-switch", "open:effort": "session-values", "open:persist": "persist", "open:rewind": "rewind",
  "tap:filter": "work-list", "tap:focus": "talk-feed", "tap:export": "talk-feed", "tap:voice": "voice", "tap:panel": "session-values", "tap:push": "push",
  // страница шлёт сама
  "alerts.get": null, "analytics.query": null, "analytics.state": null, "board.get": null, "book.get": null, "book.history": null, "builds.list": null, "files.get": null, "github.app": null, "hire.get": null,
  "keeper.state": null, "keys.list": null, "keys.models": null, "ledger.read": null, "log.query": null, "machine.dirs": null, "machine.journal": null, "memory.book": null,
  "memory.grep": null, "memory.log": null, "memory.text": null, "memory.skills": null, "obs.health": null, "obs.recent": null, "obs.report": null, "obs.series": null,
  "obs.stats": null, "passes": null, "people.list": null, "points.list": null, "points.stats": null, "prefs.get": null, "prefs.set": null, "prices.get": null, "reach.devices": null,
  "reach.key": null, "reach.subscribe": null, "redeem": null, "repos.get": null, "rewrite.get": null, "session.files": null, "session.history": null, "session.read": null, "session.sheet": null,
  "session.unwatch": null, "session.watch": null, "site.db": null, "sites.fresh": null, "site.get": null, "strategy.get": null, "use.add": null, "use.get": null, "whoami": null, "work.dictionary": null, "workshop.get": null,
} as const satisfies Record<string, Use>;
export type UseKey = keyof typeof USES;
const USE_KEYS = Object.keys(USES) as UseKey[];
/** Действия, у которых запроса нет: о них страница говорит сама. */
type SeenKey = Extract<UseKey, `${"screen" | "open" | "tap"}:${string}`>;
const SEEN = USE_KEYS.filter((k) => /^(screen|open|tap):/.test(k)) as [SeenKey, ...SeenKey[]];

/** Имя действия по запросу и его вводу — правило одно на вход служб и всех, кому нужно имя. Точнее имя делают метод и названные поля
 *  ввода, правки (patch) и источника (source). Проба (dry) — не действие; строка null — тоже. */
export function actionOf(type: string, input: Record<string, unknown>): UseKey | undefined {
  if (input.dry) return undefined;
  const named = (v: unknown): string[] => (v && typeof v === "object" ? Object.entries(v).filter(([, x]) => x !== undefined && x !== false).map(([k]) => k) : []);
  const parts = [input.method, ...named(input), ...named(input.patch), ...named(input.source)];
  const key = USE_KEYS.find((k) => k === type || (k.startsWith(`${type}:`) && parts.includes(k.slice(type.length + 1))));
  return key && USES[key] ? key : undefined;
}

/** Действия, у которых запроса нет, — пачкой: раз в полминуты и при уходе. Кто — из пропуска; не ушло — потеряно. */
export const useAdd = request("use.add", {
  owner: "analytics", target: "service", deviceOnly: true,
  input: z.object({ rows: z.array(z.object({ action: z.enum(SEEN), at: z.number() })) }), output: Done,
});
/** Один человек и одна фича за период: n — раз, days — в скольких днях, phone — из раз с телефона, last — последний. */
export const UseBy = z.object({ person: Person, n: z.number(), days: z.number(), phone: z.number(), last: z.number() });
export type UseBy = z.infer<typeof UseBy>;
/** Фича и люди. sign: stuck — с запинкой прошёл каждый пятый раз или чаще, и таких раз хотя бы два; none — за период никто; ok — пользуются.
 *  stuck — раз с запинкой; по видам: refused — отказ, again — то же действие ещё раз за полминуты, slow — ждал дольше 3 с, left — открыл и
 *  ничего не сделал; stuckAt — последний; words — слова отказов и сколько раз каждое. page — имя записи фичи. */
export const UseRow = z.object({
  page: z.string(), sign: z.enum(["stuck", "none", "ok"]), people: z.array(UseBy),
  stuck: z.number(), refused: z.number(), again: z.number(), slow: z.number(), left: z.number(), stuckAt: z.number().optional(), words: z.record(z.string(), z.number()).optional(),
});
export type UseRow = z.infer<typeof UseRow>;
/** Чем пользуются люди: строка на каждую запись из таблицы действий; of — за сколько последних дней есть данные, не больше спрошенного.
 *  Админу — все люди, остальным и их сессиям — только свои действия. */
export const useGet = request("use.get", {
  owner: "analytics", target: "service", reads: true, example: { days: 30 },
  tool: "Чем люди пользуются на странице флота: строка на фичу (page — имя её записи). Бери на вопросы «чем я пользуюсь», «что никто не трогает», «где неудобно». days — за сколько последних дней, до 90, иначе 30. Ответ: of — за сколько дней есть данные; sign — stuck (спотыкаются), none (никто), ok; people — кто, раз, в скольких днях, с телефона, последний раз; stuck — раз с запинкой, по видам: refused — отказ (words — какими словами и сколько раз), again — то же ещё раз за 30 с, slow — ждал дольше 3 с, left — открыл и бросил. Админу — все люди, остальным — только свои действия. «Никто» — не повод убирать: решает человек.",
  input: z.object({ days: z.number().int().min(1).max(90).optional() }), output: z.object({ of: z.number(), rows: z.array(UseRow) }),
});

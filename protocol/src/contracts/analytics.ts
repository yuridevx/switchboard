// Аналитика (analytics): цены моделей, запросы к ClickHouse, история журналов.
import { Done, Empty, Person, request, z } from "../define.ts";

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

/* ===== Чем пользуются люди (analytics) — действия на странице, сложенные по фичам проекта ===== */

/** Один человек и одна фича за период: n — раз, days — в скольких днях, phone — из них с телефона, last — последний раз. */
export const UseBy = z.object({ person: Person, n: z.number(), days: z.number(), phone: z.number(), last: z.number() });
/** Фича и люди. stuck — сколько раз человек споткнулся; из них refused — отказ, slow — ждал дольше 3 с, again — то же действие ещё раз за
 *  30 с, left — открыл и ничего не сделал; stuckAt — последний раз. page — имя записи фичи: так её зовёт таблица действий. */
export const UseSign = z.enum(["stuck", "none", "ok"]);
export const UseRow = z.object({
  /** stuck — споткнулся каждый пятый раз или чаще; none — за период никто; ok — пользуются */ sign: UseSign,
  /** за сколько последних дней есть записи о фиче: не больше спрошенного */ of: z.number(),
  page: z.string(), people: z.array(UseBy),
  stuck: z.number(), refused: z.number(), slow: z.number(), again: z.number(), left: z.number(), stuckAt: z.number().optional(),
});
export type UseRow = z.infer<typeof UseRow>;
export const useGet = request("use.get", {
  owner: "analytics", target: "service", tool: "Чем пользуются люди: фичи проекта — кто, сколько раз и в скольких днях, с телефона ли, и где споткнулись: отказ, долгое ожидание, повтор, открыл и бросил. Админу — все люди, остальным — только свои действия.", example: { project: "q7k2", days: 30 }, reads: true,
  input: z.object({ project: z.string(), days: z.number().int().min(1).max(90).optional() }),
  output: z.object({ rows: z.array(UseRow) }),
});

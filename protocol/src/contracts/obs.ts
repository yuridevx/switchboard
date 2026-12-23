// Наблюдение (obs): отказы, здоровье, числа машин, предупреждения.
import { Done, Empty, Name, Person, request, z } from "../define.ts";
import { LedgerEvent } from "./ledger.ts";
import { HostMetrics } from "./machine.ts";

/** Оповещения флота о сбоях: off — не звать; min — с какого числа отказов за окно звать; to — кого звать (не названы — админы);
 *  offline — машина без связи дольше стольких минут — звать, 0 — не звать; failed: false — о сессии со сбоем не звать. */
export const AlertPrefs = z.object({ off: z.boolean().optional(), min: z.number().int().min(1).optional(), to: z.array(Person).optional(), offline: z.number().min(0).optional(), failed: z.boolean().optional() });
export type AlertPrefs = z.infer<typeof AlertPrefs>;
/** set — что задано во флоте; defaults — значения службы для незаданного: их знает только она. */
export const alertsGet = request("alerts.get", {
  owner: "obs", target: "service", reads: true,
  tool: "Когда флот зовёт людей о сбоях: set — что задано, defaults — чем служба заменяет незаданное. Бери на вопрос об этом и перед alerts_set.",
  example: {},
  input: Empty, output: z.object({ set: AlertPrefs, defaults: z.object({ min: z.number(), offline: z.number() }) }),
});
/** Запись заменяет оповещения целиком. */
export const alertsSet = request("alerts.set", {
  owner: "obs", target: "service", admin: true,
  tool: "Поменять, когда флот зовёт людей о сбоях, — по просьбе админа. Запись заменяет прежнюю целиком: возьми set из alerts_get, поправь своё и пошли всё. min — сколько отказов за 5 минут; offline — сколько минут машина без связи, 0 — не звать; failed: false — не звать о сессии со сбоем; to — кого звать (~почта; без него — админов); off: true — не звать никого.",
  example: { min: 80, offline: 15 },
  input: AlertPrefs, output: Done,
});

/** Строка наблюдения — отказ запросу или ошибка, пойманная на месте (type report). Об удачном запросе строки нет: его хранит журнал Worker'ов. */
export const ObsRow = z.object({
  trace: z.string(), at: z.number(), type: z.string(), from: z.string(), to: z.string().optional(), word: z.string().optional(), why: z.string().optional(),
  ms: z.number(), spans: z.array(z.object({ part: z.string(), ms: z.number() })).optional(),
});
export type ObsRow = z.infer<typeof ObsRow>;
export const obsRecent = request("obs.recent", {
  owner: "obs", target: "service", tool: "Последние отказы флота со словом отказа, причиной и временем по частям. name — имя запроса (или его начало), of — один запрос по его trace. cut: true — вошло не всё: дальше читай с before — временем последней строки.", example: {"limit":20}, reads: true, long: { list: "rows" },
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
  input: z.object({ part: z.string(), level: z.enum(["warn", "error"]), msg: z.string(), stack: z.string().optional() }), output: Done,
});

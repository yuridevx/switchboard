// Запись разговора: единственная форма разговора сессии для всех читателей флота — страницы, истории, других сессий, расхода.
// Харнес (Claude Code, agy) знает только его движок в Host: движок переводит события харнеса в записи, ядро Host ставит записи место в разговоре.
import { request, z } from "../define.ts";

/** Род действия инструмента — общий для харнесов: по нему страница выбирает карточку, а модуль называет, что запретить.
 *  other — инструмент без общего рода: имя и вход как у харнеса. */
export const ACTIONS = ["command", "edit", "read", "search", "fetch", "todos", "agent", "ask", "plan", "other"] as const;
export const Action = z.enum(ACTIONS);
export type Action = z.infer<typeof Action>;

/** Часть ответа модели, по порядку. call: id — номер вызова у харнеса; tool — имя инструмента у харнеса; kind — род действия;
 *  input — вход в общих полях рода (command: command · edit: path, old, new, content · read: path · search: query, path · fetch: url), у other — как у харнеса. */
export const OutPart = z.discriminatedUnion("t", [
  z.object({ t: z.literal("text"), text: z.string() }),
  z.object({ t: z.literal("think"), text: z.string() }),
  z.object({ t: z.literal("call"), id: z.string(), tool: z.string(), kind: Action, input: z.record(z.string(), z.unknown()) }),
]);
export type OutPart = z.infer<typeof OutPart>;

/** Токены одного вызова модели: вход, выход, прочитано из кэша, записано в кэш; ttl — срок кэша в секундах, если его назвал провайдер. */
export const Usage = z.object({ in: z.number(), out: z.number(), cached: z.number().optional(), written: z.number().optional(), ttl: z.number().optional() });
export type Usage = z.infer<typeof Usage>;

/** Общее у записи: talk — разговор; seq — место в разговоре, с 1, без дыр: его ставит ядро Host; at — время машины, мс; session — позывной;
 *  under — номер вызова субагента, под которым запись идёт. */
const Base = { talk: z.string(), seq: z.number().int().positive(), at: z.number(), session: z.string(), under: z.string().optional() };

/** Входящее: человек, сессия или система. id — номер сообщения: тот же, что у него в памяти харнеса. Записью входящее становится,
 *  когда ход его взял: до того оно в очереди ввода. */
export const InRecord = z.object({ ...Base, kind: z.literal("in"), id: z.string().optional(), from: z.string().optional(), text: z.string(), files: z.array(z.string()).optional() });
/** Ответ модели — один вызов модели: части по порядку, модель и аккаунт вызова, его токены. */
export const OutRecord = z.object({ ...Base, kind: z.literal("out"), harness: z.string(), model: z.string().optional(), account: z.string().optional(), project: z.string().optional(), parts: z.array(OutPart), usage: Usage.optional() });
/** Результат инструмента: id — номер вызова из ответа модели; pics — картинки файлами флота; more — текст целиком лежит файлом флота. */
export const ToolRecord = z.object({ ...Base, kind: z.literal("tool"), id: z.string(), text: z.string(), pics: z.array(z.string()).optional(), error: z.boolean().optional(), more: z.string().optional() });
/** Конец хода. stop: done — ответил; interrupted — прерван; error — ошибка, why — причина словами; refused — модель отказалась. text — итог хода тому, кто дал задачу. */
export const STOPS = ["done", "interrupted", "error", "refused"] as const;
export const EndRecord = z.object({ ...Base, kind: z.literal("end"), stop: z.enum(STOPS), text: z.string().optional(), why: z.string().optional(), ms: z.number().optional() });
/** Событие разговора — не реплика. what: compact — сжатие (text — сводка); open — разговор открыт (харнесом harness, до записи upto, способом way; was — прежний харнес;
 *  from — исходный разговор копии; by — кто открыл); clear — очистка: харнес начал свой разговор заново, разговор флота тот же; model — смена модели; ask — вопрос человеку (id — номер, text — вопрос); answer — ответ (id — номер вопроса, by — кто). */
export const MARKS = ["compact", "open", "clear", "model", "ask", "answer"] as const;
export const MarkRecord = z.object({
  ...Base, kind: z.literal("mark"), what: z.enum(MARKS), text: z.string().optional(), id: z.string().optional(), by: z.string().optional(),
  harness: z.string().optional(), was: z.string().optional(), way: z.enum(["own", "memory", "history"]).optional(), upto: z.number().optional(), from: z.string().optional(), model: z.string().optional(),
});

export const TalkRecord = z.discriminatedUnion("kind", [InRecord, OutRecord, ToolRecord, EndRecord, MarkRecord]);
export type TalkRecord = z.infer<typeof TalkRecord>;
export type InRecord = z.infer<typeof InRecord>;
export type OutRecord = z.infer<typeof OutRecord>;
export type ToolRecord = z.infer<typeof ToolRecord>;
export type EndRecord = z.infer<typeof EndRecord>;
export type MarkRecord = z.infer<typeof MarkRecord>;

/** Запись, как её отдаёт движок: без разговора, места, времени и позывного — их ставит ядро Host. */
type Bare<T> = T extends unknown ? Omit<T, "talk" | "seq" | "at" | "session"> : never;
export type EngineRecord = Bare<TalkRecord>;

/** Файл разговора в журнале машины: talk-<дата>.jsonl, по записи на строку. По имени файла история флота отличает записи разговора от строк журнала. */
export const TALK_FILE = /^talk-(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** Разговор в каталоге истории: чей, на какой машине, когда последняя запись и сколько их; title — первое входящее;
 *  hit — где нашлось слово: место записи и строка вокруг него. */
export const TalkHit = z.object({ talk: z.string(), session: z.string(), machine: z.string(), last: z.number(), records: z.number(), title: z.string().optional(), hit: z.object({ seq: z.number(), text: z.string() }).optional() });
export type TalkHit = z.infer<typeof TalkHit>;
/** Каталог разговоров флота и поиск слов по ним — из истории в ClickHouse; новые первыми. Человек видит разговоры машин, до которых достаёт. */
export const talkFind = request("talk.find", {
  owner: "analytics", target: "service",
  tool: "Разговоры сессий флота из истории: каталог, новые первыми, и поиск слов по ним. q — слова: у найденного разговора hit называет место записи и строку вокруг слова; session — позывной; project — проект. Разговор читает session_history.", example: { q: "кодовое слово" }, reads: true,
  input: z.object({ q: z.string().optional(), session: z.string().optional(), project: z.string().optional(), limit: z.number().optional() }),
  output: z.object({ talks: z.array(TalkHit) }),
});

/** Что скрывают отметки отката: отметка «открыт до N» на месте M скрывает записи между N и M. Одно правило на флот:
 *  им считают и чтение истории, и лента страницы. Ответ — пары мест [N, M]: записи на самих местах N и M видны. */
export function hiddenBy(records: Array<{ seq: number; kind: string; what?: string; upto?: number }>): Array<[number, number]> {
  return records.flatMap((r) => (r.kind === "mark" && r.what === "open" && typeof r.upto === "number" ? [[r.upto, r.seq] as [number, number]] : []));
}
/** Записи разговора, видимые читателю. */
export function visible<T extends { seq: number; kind: string; what?: string; upto?: number }>(records: T[]): T[] {
  const ranges = hiddenBy(records);
  return records.filter((r) => !ranges.some(([from, to]) => r.seq > from && r.seq < to));
}

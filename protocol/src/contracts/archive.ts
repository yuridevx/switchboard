// Архив сессий (archive): точки, их блоки и счёт.
import { Callsign, Done, request, z } from "../define.ts";
import { Serial } from "../wire.ts";
import { Spec } from "./session.ts";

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
export const ArchPoint = z.object({
  point: z.string(), at: z.number(), label: z.string().optional(), bytes: z.number().optional(),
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
    cwd: z.string().optional(), project: z.string().optional(),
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
  tool: "Реестр точек архива: сессии с точками, новые первыми. machine — только эта машина; sid, talk или serial — точки, новые первыми: одной записи архива (sid), разговора флота (talk) или сессии по её постоянному номеру (serial) — у сессии бывает несколько записей; since — не старше этого времени. cut: true — вошло не всё: дальше читай с before — временем last последней сессии. Разговоры и поиск слов по ним — talk_find, чтение разговора — session_history.", example: {"machine":"laptop","limit":20}, reads: true, long: { list: "sessions" },
  input: z.object({ machine: z.string().optional(), sid: z.string().optional(), talk: z.string().optional(), serial: Serial.optional(), before: z.number().optional(), since: z.number().optional(), limit: z.number().optional() }),
  output: z.object({ sessions: z.array(ArchSession), points: z.array(ArchPoint).optional(), cut: z.boolean() }),
});
/** Обзор архива по машинам, до которых человек достаёт: сколько в нём лежит и когда линии точек редели в последний раз. */
export const ArchStats = z.object({ sessions: z.number(), points: z.number(), bytes: z.number() });
export const pointsStats = request("points.stats", {
  owner: "archive", target: "service", tool: "Обзор архива сессий: число сессий, точек и блоков, размер, последняя уборка — всего и по машинам.", example: {}, reads: true,
  input: z.object({ machine: z.string().optional() }),
  output: ArchStats.extend({ machines: z.array(ArchStats.extend({ machine: z.string() })) }),
});
export const pointsGet = request("points.get", {
  owner: "archive", target: "service",
  /** Сессию архива называют её номером sid, разговором флота talk или позывным session — тогда берётся последняя сессия с ним.
   *  move и by — перенос от имени человека by: не владелец машины сессии и не админ — not_owner; gone в ответе — машины этой сессии во флоте
   *  больше нет: отпускать её некому. */
  input: z.object({ sid: z.string().optional(), talk: z.string().optional(), session: z.string().optional(), point: z.string().optional(), move: z.boolean().optional(), by: z.string().optional() }),
  output: z.object({ session: ArchSession, point: ArchPoint, files: z.array(z.object({ path: z.string(), size: z.number(), blocks: z.array(z.object({ hash: z.string(), url: z.string() })) })), gone: z.literal(true).optional() }),
});
/** Удаляет владелец машины и админ, иначе not_owner. Что удалить — одно из двух: sid — запись архива или одна её точка point; expect — последняя
 *  точка, которую видел удаляющий: в архиве уже другая — отказ changed. serial — всё, что положила в архив сессия с этим постоянным номером:
 *  записей у неё бывает несколько; нет ни одной — удалять нечего, это не отказ. */
export const pointsDelete = request("points.delete", {
  owner: "archive", target: "service", tool: "Удалить запись архива (sid) или одну её точку (point); serial вместо sid — все записи сессии с этим постоянным номером.", example: {"sid":"a0a446ca-1c2d-4e5f-8a9b-0c1d2e3f4a5b"},
  input: z.object({ sid: z.string().optional(), serial: Serial.optional(), point: z.string().optional(), expect: z.string().optional() }), output: Done,
});

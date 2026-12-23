// Архив сессий (archive): последняя точка каждой сессии и счёт.
import { Callsign, Done, request, z } from "../define.ts";
import { Serial } from "../wire.ts";
import { Spec } from "./session.ts";

export const ArchSession = z.object({
  sid: z.string(), machine: z.string(), callsign: z.string(),
  /** имя точки; следующее всегда больше: по нему удаляющий видит, что запись сменилась */
  point: z.string(), last: z.number(), bytes: z.number(),
  /** провайдер и модель из документа сессии: чем окно подъёма заполняет выбор модели */
  key: z.string().optional(), model: z.string().optional(),
  cwd: z.string().optional(), project: z.string().optional(),
  /** документ сессии: с ним сессию поднимают (отдаёт points.get) */
  spec: Spec.optional(),
  /** место точки в разговоре флота: разговор и его последняя запись на тот миг. Разговором сессию называют при открытии (session.open, source.talk) */
  talk: z.string().optional(), seq: z.number().optional(),
  /** сессия, которая клала точку, сейчас есть на машине и не остановлена: сверка по её постоянному номеру */
  live: z.boolean().optional(),
  /** постоянный номер сессии Host, которая клала точку: по нему страница находит строку этой сессии в картине, чтобы адресовать действия;
   *  «идёт» он не решает — это live */
  serial: Serial,
  /** владелец машины: удалить сессию архива может он и админ */
  owner: z.string().optional(),
});
export type ArchSession = z.infer<typeof ArchSession>;

/** Файл точки со строками сессии в базе Host: запись, разделы модулей и принятый ввод. */
export const SESSION_FILE = "session.json";
/** Начало пути файлов, которые о сессии держат модули Host; дальше — путь от папки данных Host. */
export const HOST_DIR = "host/";
/** Файл точки — память харнеса, а не строки сессии и не файлы модулей; git.bundle — снимок папки у точек до 22 дек. 2026. */
export const isMemory = (f: { path: string }): boolean => f.path !== SESSION_FILE && f.path !== "git.bundle" && !f.path.startsWith(HOST_DIR);

/** Сохранить память сессии точкой — прежняя ею заменяется: Host называет файлы блоками (хэш содержимого); ответ — ссылки на загрузку блоков, которых ещё нет. */
export const pointsPut = request("points.put", {
  owner: "archive", target: "service", machineOnly: true,
  input: z.object({
    /** serial — постоянный номер сессии Host: по нему архив узнаёт, что сессия идёт сейчас; позывной — имя, его может занять другая сессия */
    sid: z.string(), callsign: Callsign, serial: Serial, point: z.string(), spec: Spec.optional(),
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
  tool: "Архив сессий: у каждой — последняя сохранённая точка, новые первыми. machine — только эта машина; sid, talk или serial — записи с этим номером памяти, разговором флота или постоянным номером сессии (у сессии их бывает несколько); since — не старше этого времени. cut: true — вошло не всё: дальше читай с before — временем last последней сессии. Разговоры и поиск слов по ним — talk_find, чтение разговора — session_history.", example: {"machine":"laptop","limit":20}, reads: true, long: { list: "sessions" },
  input: z.object({ machine: z.string().optional(), sid: z.string().optional(), talk: z.string().optional(), serial: Serial.optional(), before: z.number().optional(), since: z.number().optional(), limit: z.number().optional() }),
  output: z.object({ sessions: z.array(ArchSession), cut: z.boolean() }),
});
/** Обзор архива по машинам, до которых человек достаёт: сколько в нём лежит. */
export const ArchStats = z.object({ sessions: z.number(), bytes: z.number() });
export const pointsStats = request("points.stats", {
  owner: "archive", target: "service", tool: "Обзор архива сессий: сколько их и сколько весят — всего и по машинам.", example: {}, reads: true,
  input: z.object({ machine: z.string().optional() }),
  output: ArchStats.extend({ machines: z.array(ArchStats.extend({ machine: z.string() })) }),
});
export const pointsGet = request("points.get", {
  owner: "archive", target: "service",
  /** Сессию архива называют её номером sid, разговором флота talk или позывным session — тогда берётся последняя сессия с ним.
   *  move и by — перенос от имени человека by: не владелец машины сессии и не админ — not_owner; gone в ответе — машины этой сессии во флоте
   *  больше нет: отпускать её некому. */
  input: z.object({ sid: z.string().optional(), talk: z.string().optional(), session: z.string().optional(), move: z.boolean().optional(), by: z.string().optional() }),
  output: z.object({ session: ArchSession, files: z.array(z.object({ path: z.string(), size: z.number(), blocks: z.array(z.object({ hash: z.string(), url: z.string() })) })), gone: z.literal(true).optional() }),
});
/** Удаляет владелец машины и админ, иначе not_owner. Что удалить — одно из двух: sid — запись архива; expect — точка, которую видел удаляющий: в архиве
 *  уже другая — отказ changed. serial — всё, что положила в архив сессия с этим постоянным номером: записей у неё бывает несколько; нет ни одной —
 *  удалять нечего, это не отказ. */
export const pointsDelete = request("points.delete", {
  owner: "archive", target: "service", tool: "Удалить запись архива (sid) или все записи сессии с этим постоянным номером (serial).", example: {"sid":"a0a446ca-1c2d-4e5f-8a9b-0c1d2e3f4a5b"},
  input: z.object({ sid: z.string().optional(), serial: Serial.optional(), expect: z.string().optional() }), output: Done,
});

// Запись разговора: единственная форма разговора сессии для всех читателей флота — страницы, истории, других сессий, расхода.
// Харнес (Claude Code, agy) знает только его движок в Host: движок переводит события харнеса в записи, ядро Host ставит записи место в разговоре.
import { Callsign, request, z } from "../define.ts";
import { isHuman } from "../frame.ts";

/** Вид входящего от флота: что это и что с ним делать. message ставит машина адресата; task, result и news — запрос notice службы или
 *  машины; wake — побудка работника роли от службы «Мастерская». У инструмента message поля вида нет. */
export const Kind = z.enum(["task", "message", "result", "news", "wake"]);
export type Kind = z.infer<typeof Kind>;
/** Тег входящего от флота: вид и ticket — поручение, с которым оно пришло. Собирает тег только модуль разговора — видом из Kind; у записи прежних сборок вид бывает и снятым
 *  (ticket, question): история её не теряет, поэтому схема записи берёт любое слово. cut — весть машины сессии об обрыве: по ней считают второй обрыв подряд. */
export const Tag = z.object({ kind: z.string(), ticket: z.string().optional(), cut: z.literal(true).optional() });
export type Tag = z.infer<typeof Tag>;
/** Сообщение голосом: человек говорит и слушает ответ. heard — на чём он перебил: последние слова ответа, которые успели прозвучать. */
export const Voice = z.object({ heard: z.string().optional() });
export type Voice = z.infer<typeof Voice>;
/** Файл при сообщении: имя, хэш содержимого в хранилище флота и размер. path — место файла от папки сессии: его ставит машина, приняв файл, —
 *  из имени оно не выводится, занятое имя получает номер. */
export const FileNote = z.object({ name: z.string(), hash: z.string().optional(), size: z.number().optional(), path: z.string().optional() });
export type FileNote = z.infer<typeof FileNote>;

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

/** Токены ответа — по ним считается расход: вход, выход, прочитано из кэша, записано в кэш; ttl — срок кэша в секундах, если его назвал провайдер.
 *  think — токены размышления, часть out, а не добавка к нему: 0 — провайдер назвал ноль; поля нет — не назвал либо итог вызова не пришёл.
 *  size — занятость окна после ответа: её называет движок, чей счёт — сумма вызовов хода, а не один вызов. */
export const Usage = z.object({ in: z.number(), out: z.number(), think: z.number().optional(), cached: z.number().optional(), written: z.number().optional(), ttl: z.number().optional(), size: z.number().optional() });
export type Usage = z.infer<typeof Usage>;
/** Размер разговора после ответа: занятость, если движок её назвал; счёт одного вызова сам её и несёт — всё, что модель прочла. */
export const contextOf = (u: Usage): number => u.size ?? u.in + (u.cached ?? 0) + (u.written ?? 0);

/** Общее у записи: talk — разговор; seq — место в разговоре, с 1, без дыр: его ставит ядро Host; at — время машины, мс; session — позывной;
 *  under — номер вызова субагента, под которым запись идёт. */
const Base = {
  talk: z.string(), seq: z.number().int().positive(), at: z.number(), session: z.string(), under: z.string().optional(),
};

/** Входящее: человек, сессия или система. id — номер сообщения: тот же, что у него в памяти харнеса. Записью входящее становится,
 *  когда ход его взял: до того оно в очереди ввода. */
export const InRecord = z.object({
  ...Base, kind: z.literal("in"), id: z.string().optional(), from: z.string().optional(), text: z.string(),
  /** тег входящего от флота; файлы сообщения; сказано голосом */
  tag: Tag.optional(), files: z.array(FileNote).optional(), voice: Voice.optional(),
});
/** Ответ модели — один вызов модели: части по порядку, модель и аккаунт вызова, его токены. */
export const OutRecord = z.object({ ...Base, kind: z.literal("out"), harness: z.string(), model: z.string().optional(), account: z.string().optional(), project: z.string().optional(), parts: z.array(OutPart), usage: Usage.optional() });
/** Результат инструмента: id — номер вызова из ответа модели. Вложения — файлами флота: pics — картинки результата (имя, хэш, размер);
 *  more — файл с текстом целиком, когда он длиннее TEXT_MAX: в записи тогда его начало. text — каким его дал харнес. Отклонил ли вызов человек,
 *  говорит отметка ответа с тем же номером (denialOf): текст результата об этом не спрашивают. */
export const ToolRecord = z.object({
  ...Base, kind: z.literal("tool"), id: z.string(), text: z.string(), pics: z.array(FileNote).optional(), error: z.boolean().optional(), more: FileNote.optional(),
});
/** Почему остановлено — хода, сессии и процесса одним закрытым списком: слово записи и журнала и его слова человеку. */
export const HALT_WORD = {
  asked: "просьба прервать", message: "срочное сообщение", clear: "очистка разговора", rewind: "откат разговора",
  stop: "просьба остановить", remove: "просьба убрать", move: "перенос на другую машину", folder: "открыта без запуска",
  late: "не уложилось в срок", died: "процесс умер", system: "компьютер выключается", update: "новая сборка или остановка службы",
  harness: "прервала сама программа модели",
} as const;
/** Остановка: почему и кто просил. by — адрес человека, сессии или службы; остановила сама машина — её адрес. text — подробность: чем кончился
 *  процесс, какого срока не выдержал. */
export const Halt = z.object({ why: z.enum(Object.keys(HALT_WORD) as [keyof typeof HALT_WORD, ...Array<keyof typeof HALT_WORD>]), by: z.string(), text: z.string().optional() });
export type Halt = z.infer<typeof Halt>;
/** Причина словами; кто просил, стоит рядом — в by. */
const BY_HAND = new Set<Halt["why"]>(["asked", "clear", "rewind", "stop", "remove"]);
/** Прерванный так ход — за человеком: его прервали не затем, чтобы сессия взялась дальше сама, как срочным сообщением, и не машина. */
export const byHand = (h: Pick<Halt, "why"> | undefined): boolean => !!h && BY_HAND.has(h.why);
export const haltWord = ({ why, text }: Pick<Halt, "why" | "text">): string => HALT_WORD[why] + (text ? `: ${text}` : "");
/** Остановка — в поля строки журнала. */
export const haltFields = (h: Halt): { stop: true; word: string; by: string; why: string } => ({ stop: true, word: h.why, by: h.by, why: haltWord(h) });
/** Конец хода. stop: done — ответил; interrupted — прерван, кем и почему — halt; error — ошибка, why — причина словами; refused — модель отказалась. text — итог хода тому, кто дал задачу. */
export const STOPS = ["done", "interrupted", "error", "refused"] as const;
export const EndRecord = z.object({ ...Base, kind: z.literal("end"), stop: z.enum(STOPS), text: z.string().optional(), why: z.string().optional(), ms: z.number().optional(), halt: Halt.optional() });
/** Событие разговора — не реплика. У каждого вида what своя форма: поля чужого вида в отметке не стоят. */
export const MARKS = ["compact", "open", "clear", "answer", "dropped"] as const;
const Mark = { ...Base, kind: z.literal("mark") };
/** Сжатие: text — сводка, size — контекст после сжатия, токены. */
export const CompactMark = z.object({ ...Mark, what: z.literal("compact"), text: z.string().optional(), size: z.number().optional() });
/** Разговор открыт: харнесом harness, способом way (own — свой разговор харнеса, memory — из точки памяти, history — из записей флота), до записи upto;
 *  was — прежний харнес; from — разговор, из которого взято прошлое; by — кто открыл; text — чем он открыт, словами человеку: откат, подъём из архива, перенос; у копии слов нет. carried — смена без сути прежней модели:
 *  сколько записей новая получила дословно и сколько их было. */
export const OpenMark = z.object({
  ...Mark, what: z.literal("open"), harness: z.string(), way: z.enum(["own", "memory", "history"]), was: z.string().optional(),
  upto: z.number().optional(), from: z.string().optional(), by: z.string().optional(), text: z.string().optional(),
  carried: z.object({ records: z.number(), of: z.number() }).optional(),
});
/** Очистка: харнес начал свой разговор заново, разговор флота тот же. */
export const ClearMark = z.object({ ...Mark, what: z.literal("clear") });
/** Итог вопроса человеку: id — номер вопроса; by — кто ответил; asked — сам вопрос и ответ: answer «cancelled» — ход снял вопрос,
 *  «gone» — процесс умер, не дождавшись ответа: отвечают сообщением. */
export const AnswerMark = z.object({
  ...Mark, what: z.literal("answer"), id: z.string(), by: z.string().optional(),
  asked: z.object({ q: z.unknown(), answer: z.unknown().optional() }),
});
/** Отказ человека в разрешении на вызов, чей номер стоит в отметке, и его причина словами. Снятый ходом вопрос — не отказ. */
export function denialOf({ asked: { answer } }: z.infer<typeof AnswerMark>): { why?: string } | undefined {
  const { action, message } = (typeof answer === "string" ? { action: answer } : (answer ?? {})) as { action?: string; message?: string };
  return action === "deny" ? { ...(message ? { why: message } : {}) } : undefined;
}
/** Принятое сообщение снято с очереди ввода и записью «входящее» не стало: id — его номер, from — кто отправил, text — его слова,
 *  why — причина словами (отдано процессу, а он вышел, не взяв его в ход: исход неизвестен). Отправителю было отвечено «принято» —
 *  отметка оставляет след в истории: что пропало и что можно отправить снова. Пишет только ядро Host — когда снимает сообщение очереди
 *  ввода, чей исход неизвестен; причина — словами, закрытого списка нет. */
export const DroppedMark = z.object({ ...Mark, what: z.literal("dropped"), id: z.string(), from: z.string().optional(), text: z.string(), why: z.string() });
export const MarkRecord = z.discriminatedUnion("what", [CompactMark, OpenMark, ClearMark, AnswerMark, DroppedMark]);

export const TalkRecord = z.discriminatedUnion("kind", [InRecord, OutRecord, ToolRecord, EndRecord, MarkRecord]);
export type TalkRecord = z.infer<typeof TalkRecord>;
export type InRecord = z.infer<typeof InRecord>;
export type OutRecord = z.infer<typeof OutRecord>;
export type ToolRecord = z.infer<typeof ToolRecord>;
export type EndRecord = z.infer<typeof EndRecord>;
export type MarkRecord = z.infer<typeof MarkRecord>;

/** Чей разговор продолжает копия и до какого его места (before — первое невзятое; нет — взят целиком). first — первая запись разговора: копия
 *  начинается отметкой открытия с исходным разговором. Прошлое копии читается у источника: в свой разговор оно не копируется, и места у него чужие. */
export const copiedFrom = (first: TalkRecord | undefined): { talk: string; before?: number } | undefined =>
  first?.kind === "mark" && first.what === "open" && first.from ? { talk: first.from, ...(first.upto === undefined ? {} : { before: first.upto + 1 }) } : undefined;
/** Какое слово человека: text — начало его сообщения или ответа дословно, нескольких слов хватит; session — чей это разговор, если не спросившей.
 *  Запись находит служба среди последних его слов: регистр, знаки и «ё» не важны, слова — целиком; подошло несколько — новая. */
export const WordAt = z.object({ text: z.string().min(2), session: Callsign.optional() });
export type WordAt = z.infer<typeof WordAt>;
/** С первого слова сообщения называют не меньше стольких: два первых слова у человека повторяются в каждом третьем сообщении, четыре — в одном из четырнадцати. */
export const FIRST_WORDS = 4;
/** Есть ли в словах человека said названные text — тем же правилом у всех, кто сверяет; first — только с первого слова и не короче FIRST_WORDS. */
export function saysIt(said: string, text: string, first = false): boolean {
  const plain = (s: string) => ` ${s.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, want = plain(text);
  return want.trim() !== "" && (first ? want.trim().split(" ").length >= FIRST_WORDS && plain(said).startsWith(want) : plain(said).includes(want));
}
/** Слово человека в записи разговора: его сообщение либо его ответ на вопрос сессии — у ответа слова несут и вопрос: «вопрос → ответ», по строке
 *  на вопрос. who — адрес, с которого сказано; id — номер сообщения или вопроса. Сказал не человек, вопрос снят ходом, решалось разрешение,
 *  план или форма — null: это не слова. Правило одно: по нему слово узнают и машина в идущем ходе, и служба по ссылке. */
export function wordOf(r: TalkRecord): { who: string; words: string; id?: string } | null {
  if (r.under) return null;
  if (r.kind === "in") return isHuman(r.from) ? { who: r.from, words: r.text, ...(r.id ? { id: r.id } : {}) } : null;
  if (r.kind !== "mark" || r.what !== "answer" || !isHuman(r.by)) return null;
  const q = r.asked.q as { kind?: string; text?: string; input?: { questions?: { question?: string }[] } }, given = r.asked.answer as { answers?: Record<string, string> } | string | string[] | undefined;
  if (q?.kind !== "question" || given === "cancelled") return null;
  const flat = Array.isArray(given) ? given.join(", ") : typeof given === "string" ? given : undefined;
  const asked = q.input?.questions?.map((x) => x.question ?? "") ?? [q.text ?? ""];
  const words = asked.flatMap((x) => { const a = flat ?? (given as { answers?: Record<string, string> } | undefined)?.answers?.[x]; return a ? [`${x} → ${a}`] : []; });
  return words.length ? { who: r.by, words: words.join("\n"), id: r.id } : null;
}

/** Служебные поля записи: счёт токенов, аккаунт и проект вызова — для расхода; разговор, сессию и харнес
 *  читатель уже назвал запросом. Модели они ничего не говорят. Место записи (seq) остаётся — по нему историю листают. */
export const RECORD_SERVICE = ["usage", "account", "project", "talk", "session", "harness"] as const;
/** Запись для модели: запись разговора без служебных полей. Запись узнаётся по виду (kind, seq, talk); что не запись — возвращается как есть. */
export function forModel(v: Record<string, unknown>): Record<string, unknown> {
  if (typeof v.kind !== "string" || typeof v.seq !== "number" || typeof v.talk !== "string") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !(RECORD_SERVICE as readonly string[]).includes(k)));
}

/** Запись, как её отдаёт движок: без разговора, места, времени и позывного — их ставит ядро Host. */
type Bare<T> = T extends unknown ? Omit<T, "talk" | "seq" | "at" | "session"> : never;
/** Картинка результата инструмента, как её отдаёт движок: содержимое base64. Ядро кладёт его вложением и оставляет в записи имя, хэш и размер. */
export type EnginePic = { name: string; data: string };
export type EngineRecord = Bare<Exclude<TalkRecord, ToolRecord>> | (Omit<Bare<ToolRecord>, "pics"> & { pics?: EnginePic[] });

/** Текст результата инструмента в записи — не длиннее, знаков: строка записи обязана войти в пачку отправки журнала (восьмая часть кадра)
 *  с запасом на UTF-8 и экранирование JSON. Длиннее — текст целиком идёт вложением, в записи его начало. */
export const TEXT_MAX = 256 * 1024;
/** Папка вложений записей рядом с файлами разговора: файл под хэшем содержимого ждёт отправки в хранилище файлов флота. */
export const TALK_BLOBS = "blobs";

/** Файл разговора в журнале машины: talk-<дата>.jsonl, по записи на строку. По имени файла история флота отличает записи разговора от строк журнала. */
export const TALK_FILE = /^talk-(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** Разговор в каталоге истории: чей, на какой машине, когда последняя запись и сколько их; title — первое входящее;
 *  hit — где нашлось слово: место записи и строка вокруг него. */
export const TalkHit = z.object({ talk: z.string(), session: z.string(), machine: z.string(), last: z.number(), records: z.number(), title: z.string().optional(), hit: z.object({ seq: z.number(), text: z.string(), /** слово найдено только в размышлении модели: text — строка из него */ think: z.literal(true).optional() }).optional() });
export type TalkHit = z.infer<typeof TalkHit>;
/** Каталог разговоров флота и поиск слов по ним — из истории в ClickHouse; новые первыми. Человек видит разговоры машин, до которых достаёт.
 *  FIND_FROM — с какой длины слово ищут: индекс истории режет текст на такие куски, короче — чтение всей переписки. */
export const FIND_FROM = 3;
export const talkFind = request("talk.find", {
  owner: "analytics", target: "service",
  tool: "Разговоры сессий флота из истории: каталог, новые первыми, и поиск слов по ним. q — слова, от трёх знаков: ищутся в тексте записей и в размышлениях моделей; у найденного разговора hit называет место записи и строку вокруг слова (think: true — слово только в размышлении); session — позывной; project — проект. Разговор читает session_history.", example: { q: "кодовое слово" }, reads: true,
  input: z.object({ q: z.string().trim().min(FIND_FROM, `слово — от ${FIND_FROM} знаков; весь список — без q`).optional(), session: z.string().optional(), project: z.string().optional(), limit: z.number().optional() }),
  output: z.object({ talks: z.array(TalkHit) }),
});

/** Что скрывают отметки разговора: отметка «открыт до N» на месте M скрывает записи между N и M; очистка — всё до себя: это откат к началу.
 *  Одно правило на флот: им считают и чтение истории, и лента страницы. Ответ — пары мест [N, M]: записи на самих местах N и M видны. */
export function hiddenBy(records: Array<{ seq: number; kind: string; what?: string; upto?: number }>): Array<[number, number]> {
  return records.flatMap((r): Array<[number, number]> => {
    if (r.kind !== "mark") return [];
    if (r.what === "clear") return [[0, r.seq]];
    return r.what === "open" && typeof r.upto === "number" ? [[r.upto, r.seq]] : [];
  });
}
/** Записи разговора, видимые читателю. */
export function visible<T extends { seq: number; kind: string; what?: string; upto?: number }>(records: T[]): T[] {
  const ranges = hiddenBy(records);
  return records.filter((r) => !ranges.some(([from, to]) => r.seq > from && r.seq < to));
}

/* ===== Живая лента ===== */

/** Беда сессии — строка журнала машины о ней уровня warn или error, кто бы её ни написал: ядро, модуль или таблица бед движка.
 *  msg — имя строки журнала, why — причина словами машины: страница рисует её как есть и своих слов о бедах не держит. */
const TroubleShape = { level: z.enum(["warn", "error"]), msg: z.string(), why: z.string().optional(), at: z.number() };

/** Чем кончилась фоновая работа или субагент. gone — работы больше нет, итога харнес не назвал. */
export const TASK_ENDS = ["done", "failed", "stopped", "gone"] as const;

/** Живой кусок ленты — то, что видно, только пока идёт. Места в разговоре у него нет, в историю он не идёт; форма одна у любого харнеса: её строит движок,
 *  очередь ввода и беду — ядро Host.
 *  delta — печать части ответа: текст или рассуждение ответа, который ещё идёт; запись ответа её заменяет.
 *  run — ход вызова инструмента: note — сводка харнеса о сделанном.
 *  task — фоновая работа или субагент: call — вызов инструмента, которым она начата; title — что делает; agent — это субагент; bg — ушла в фон;
 *  text — сводка хода, last — последний инструмент, steps — сколько шагов; end — чем кончилась; at — когда началась на машине.
 *  queue — сообщение в очереди ввода: ждёт хода или снято; «взято» говорит запись входящего с тем же номером.
 *  status — состояние хода: идёт сжатие; сколько токенов рассуждения уже набрано.
 *  note — слова харнеса о ходе работы: повтор запроса, ответ другой моделью, лимит на подходе (at — когда сброс), справка. Слова строит движок.
 *  trouble — беда сессии. hint — подсказка следующего ввода. mode — режим разрешений сменили в самой сессии. */
export const Live = z.discriminatedUnion("t", [
  z.object({ t: z.literal("delta"), part: z.enum(["text", "think"]), text: z.string(), under: z.string().optional() }),
  z.object({ t: z.literal("run"), id: z.string(), note: z.string().optional() }),
  z.object({
    t: z.literal("task"), id: z.string(), call: z.string().optional(), title: z.string().optional(), agent: z.boolean().optional(), bg: z.boolean().optional(),
    text: z.string().optional(), last: z.string().optional(), steps: z.number().optional(), end: z.enum(TASK_ENDS).optional(), at: z.number().optional(),
  }),
  z.object({
    t: z.literal("queue"), id: z.string(), status: z.enum(["queued", "cancelled"]), from: z.string().optional(), text: z.string().optional(), at: z.number().optional(),
    /** письмо «к сведению»: ждёт ближайшего хода и само его не начинает */ quiet: z.literal(true).optional(),
    tag: Tag.optional(), files: z.array(FileNote).optional(), voice: Voice.optional(),
  }),
  z.object({ t: z.literal("status"), compacting: z.boolean().optional(), thinking: z.number().nullable().optional() }),
  z.object({ t: z.literal("note"), what: z.enum(["retry", "fallback", "info"]), text: z.string(), body: z.string().optional() }),
  z.object({ t: z.literal("trouble"), ...TroubleShape }),
  z.object({ t: z.literal("hint"), text: z.string() }),
  z.object({ t: z.literal("mode"), mode: z.string() }),
]);
export type Live = z.infer<typeof Live>;

/** Событие ленты: запись разговора (поле kind) или живой кусок (поле t) — в порядке, в каком они случились. */
export const FeedEvent = z.union([TalkRecord, Live]);
export type FeedEvent = z.infer<typeof FeedEvent>;
export const isRecord = (e: FeedEvent): e is TalkRecord => "kind" in e;

/** Беда в ответе истории: after — место записи, за которой она встаёт по времени; 0 — раньше первой записи отрезка. */
export const TroubleAt = z.object({ after: z.number(), ...TroubleShape });
export type TroubleAt = z.infer<typeof TroubleAt>;

/** Разговор сессии записями — из истории флота в ClickHouse: машина сессии для чтения не нужна. to — позывной: берётся его последний разговор; talk — сам разговор
 *  (остановленной или удалённой сессии). Отрезок — limit записей с конца; before и after — места: раньше и позже. Отметки отката уже применены.
 *  troubles — беды сессии за время отрезка из журнала машины: в таблице разговоров их нет. people — только переписка с людьми. */
export const sessionHistory = request("session.history", {
  owner: "analytics", target: "service",
  tool: "Прочитать разговор сессии записями с конца. Бери, чтобы узнать, что сессия делала и что ответила. to — позывной (или talk — номер разговора из talk_find); limit — сколько записей (по умолчанию 80, не больше 200); before — место записи, раньше которого читать дальше назад; after — место, позже которого; people: true — только переписка с людьми. Запись: in — входящее, out — ответ модели частями (текст, рассуждение, вызов инструмента), tool — результат инструмента, end — конец хода с итогом, mark — событие разговора. cut: true — вошло не всё: дальше читай с before — местом (seq) первой записи ответа, а читая вперёд — с after, местом последней.",
  example: { to: "site@laptop", limit: 40 }, reads: true, long: { list: "records", oldFirst: true, beside: "troubles" },
  input: z.object({ to: Callsign.optional(), talk: z.string().optional(), before: z.number().int().optional(), after: z.number().int().optional(), limit: z.number().int().min(1).max(200).optional(), people: z.boolean().optional() }),
  output: z.object({ talk: z.string(), records: z.array(TalkRecord), cut: z.boolean(), troubles: z.array(TroubleAt).optional() }),
});

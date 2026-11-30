// Документы проекта и закреплённое в них — модуль служб docs. Система документов — единственный источник текста проекта: устав,
// правила, дизайны, заметки; виды называет устав фабрики (словарь видов, схема вида, места проекта — в договоре «Фабрики»).
// Документ — один файл страницы. В нём всё: страница для человека, части, которые закреплены или предложены, и рабочий текст для
// агентов. Имя документа — имя файла; имя для людей, описание, место и вид стоят в шапке файла. Часть — элемент страницы с именем
// (data-part); её слова — пояснение элемента (data-tip), а без пояснения — его текст. Всё, что не часть, — рабочее: его агент
// толкует и меняет сам. Рабочий текст, который человеку на странице не нужен, лежит в том же файле блоком
// <script type="text/markdown">. Версию для агента служба складывает из файла сама: руками её не пишут.
// Часть закреплена (её меняет только слово человека), предложена (ждёт слова) или её нет. Замок держит служба: в новой версии
// элемент закреплённой части стоит на месте и слова те же — иначе версия не принимается. Слово человека приходит двумя путями:
// у элемента страницы («да», «нет», «снять» — doc.say) и сообщением сессии — тогда сессия правит закреплённое в файле и кладёт
// его «по слову», а компьютер сессии подтверждает, что в идущий ход взято сообщение человека, и отдаёт его слова.
// Сессия кладёт документ с диска (doc.put — у компьютера сессии) и берёт его на правку (doc.take): текст в вызове не едет.
// При записи служба называет замечания — то, что видно по разметке без модели; запись при этом проходит.
// Страницы документов стоят на адресе проекта, который служба заводит сама: устав его не называет, сессии его не выкладывают.
// О предмете проекта договор ничего не знает.
import { Callsign, Name, request, z } from "../define.ts";
import { EntityState } from "./factory.ts";

/** Из чего и чем построено: источник (история, данные, коммит кода) и код или роль, которые из него строят. Перестраивается при смене любого. */
export const Made = z.object({ from: z.string(), by: z.string(), commit: z.string().optional() });
export type Made = z.infer<typeof Made>;

/** Замечание службы к версии документа: что видно по разметке файла без модели. sign — признак одним словом (шапка, блок, имя,
 *  ссылка, ширина, скрипт, нажим, запреты, подпорка, история, повтор, причина); part — часть, к которой оно относится;
 *  block — обязательный блок вида, которого на странице нет. */
export const Note = z.object({ sign: z.string(), text: z.string(), part: z.string().optional(), block: z.string().optional() });
export type Note = z.infer<typeof Note>;

/** Документ. id постоянный — имя файла страницы без расширения; place — место в дереве проекта (путь из устава, "" — корень).
 *  about — одна строка, что это за документ: из имён и описаний складывается оглавление для агента. page — адрес страницы
 *  документа: его выводит служба, запоминать его не нужно. hash — хэш файла последней версии: по нему файл берут на правку.
 *  state — состояние словом вида; у документа с предложением — ask. rev — номер версии: растёт с каждой записью.
 *  notes — замечания службы к последней версии. tags — поперечные срезы через весь проект, уровнем дерева не становятся. */
export const Entity = z.object({
  id: z.string(), place: z.string(), kind: Name, title: z.string(), about: z.string().nullish(), tags: z.array(z.string()).nullish(),
  state: EntityState, quality: z.number().nullish(), page: z.string().nullish(), hash: z.string().nullish(), at: z.number().nullish(), note: z.string().nullish(), made: Made.nullish(),
  rev: z.number().nullish(), notes: z.array(Note).nullish(),
});
export type Entity = z.infer<typeof Entity>;

/** Место p лежит в месте at или ниже. */
export const under = (at: string, p: string) => !at || p === at || p.startsWith(`${at}/`);

/** Чем держится закреплённая часть: проверка кода при слиянии, отказ фабрики в передаче, эталон, число по ветке реестра.
 *  У части без проверки этого поля нет: она «на слове». */
export const Held = z.enum(["code", "process", "etalon", "number"]);
export type Held = z.infer<typeof Held>;

/** Состояние части документа. ask — предложена, ждёт слова человека. Остальные — закреплена: ok — держится; bad — нарушена;
 *  work — жизнь к ней ещё сводят; none — на слове, проверки нет. free — так в ответе doc.get названы блоки рабочего текста.
 *  После слова: часть без проверки — none, с проверкой — work до первого её исхода (doc.check). */
export const PartState = z.enum(["free", "ask", "ok", "bad", "work", "none"]);
export type PartState = z.infer<typeof PartState>;
/** Часть закреплена: её меняет только слово человека. */
export const fixed = (p: { state: PartState }) => p.state !== "ask" && p.state !== "free";
/** Слова состояния части, того, чем она держится, и слова человека, которое ещё не применено, — одни для службы, пульта и страницы. */
export const PART_WORD: Record<PartState, string> = { ask: "ждёт слова", bad: "нарушено", work: "сводят", none: "на слове", ok: "держится", free: "" };
export const HELD_WORD: Record<Held, string> = { code: "проверка кода", process: "фабрика", etalon: "эталон", number: "число" };

/** Строка журнала документа: что с ним сделали и откуда это взялось. drew — положена версия (rev); offer — предложена часть;
 *  yes, no, drop — слово человека; check — исход проверки. words — слова человека, с которых всё началось; session — разговор,
 *  в котором сессия положила документ. */
export const LogWhat = z.enum(["drew", "offer", "yes", "no", "drop", "check"]);
export type LogWhat = z.infer<typeof LogWhat>;
export const LogEntry = z.object({
  id: z.string(), at: z.number(), doc: z.string(), part: z.string().optional(), who: z.string(), what: LogWhat, text: z.string(),
  words: z.string().optional(), session: z.string().optional(), rev: z.number().optional(),
});
export type LogEntry = z.infer<typeof LogEntry>;
/** Откуда часть — её строка журнала: у закреплённой — слово человека, у предложенной — кто и когда предложил. */
export const Src = LogEntry.pick({ who: true, at: true, words: true, session: true });
export type Src = z.infer<typeof Src>;

/** Часть документа. Живёт в одном документе — там, где её закрепили или предложили; страницы других документов могут её показывать.
 *  whole — часть есть весь документ: закреплённый целиком, он источник — слова его страницы агент не меняет, рабочий текст свободен. */
export const Part = z.object({
  id: z.string(),
  /** документ, чья это часть, и его место: закреплённое действует на своём месте и ниже */
  doc: z.string(), place: z.string(),
  /** слова части: пояснение её элемента на странице, а без пояснения — его текст */
  text: z.string(), state: PartState, held: Held.optional(), whole: z.boolean().optional(),
  /** что видит проверка: число, место нарушения */
  note: z.string().optional(),
  /** тикет, которым жизнь сводят к части */
  ticket: z.string().optional(),
  src: Src.optional(),
});
export type Part = z.infer<typeof Part>;

/** Связь: страница документа from показывает часть другого документа (part) или ссылается на документ, место или код
 *  (to: «page/имя», «at/путь», «repo/хозяин/репозиторий/путь»). */
export const Ref = z.object({ from: z.string(), part: z.string().optional(), to: z.string().optional() });
export type Ref = z.infer<typeof Ref>;

/** Слово человека о части или документе: yes — «да», закрепить предложенное; no — «нет», убрать его; drop — снять закреплённое. */
export const Say = z.enum(["yes", "no", "drop"]);
export type Say = z.infer<typeof Say>;
export const SAY_WORD: Record<Say, string> = { yes: "закрепится", no: "не закрепится", drop: "снимется" };

/** Имена в шапке файла страницы: <meta name="…" content="…">. Имя для людей — <title>, описание — description, теги — keywords. */
export const HEAD = { place: "doc-place", kind: "doc-kind", state: "doc-state", quality: "doc-quality", note: "doc-note", from: "doc-from", by: "doc-by", commit: "doc-commit" } as const;
/** Имя сайта, на котором служба держит страницы документов проекта. Имена с этим началом заняты: выкладка папкой на них получает отказ. */
export const DOCS_SITE = "docs-";
export const docsSite = (project: string) => `${DOCS_SITE}${project}`;

export const docList = request("doc.list", {
  owner: "docs", target: "service",
  tool: "Документы проекта и закреплённое в них. Бери перед работой над местом проекта: в оглавлении места — что в нём закреплено. place — место в дереве проекта (fight/dodge): вернутся документы этого места и ниже, части документов этого места, всех мест выше и ниже, и index — оглавление места текстом: что здесь действует (своё и сверху), что ждёт слова, документы места по строке и места внутри с закреплённым в них. В оглавлении не каждый документ: вид, которого сотни, — числом; одноразовый (срез, разбор) — только пока в нём есть закреплённое или предложение; остальное находится списком docs и поиском. Без place — весь проект. q — искать слова в именах, описаниях, тегах, частях и рабочем тексте документов. code — документы, которые говорят о куске кода: ссылка вида repo/хозяин/репозиторий/путь; находятся документы со ссылкой на этот путь, папку выше или папку ниже. У документа: about — что это, rev — версия, page — адрес страницы, notes — замечания к последней версии, state — ask, если в нём есть предложение. У части: doc — её документ, text — слова, state — ask ждёт слова человека, ok держится, bad нарушена, work сводят, none на слове; held — чем держится; src — чьим словом и в каком разговоре закреплена; whole — документ закреплён целиком. refs — что показывают и на что ссылаются страницы документов. Отказ: no_project.",
  example: { place: "fight/dodge" }, reads: true,
  input: z.object({ project: z.string().optional(), place: z.string().optional(), q: z.string().optional(), code: z.string().optional() }),
  output: z.object({ docs: z.array(Entity), parts: z.array(Part), refs: z.array(Ref), index: z.string() }),
});

export const docGet = request("doc.get", {
  owner: "docs", target: "service",
  tool: "Документ в версии для агента. Бери, когда читаешь документ: страницу смотрит человек, тебе — текст, который система сложила из того же файла. md — блоки страницы по порядку с пояснениями узлов; части на своих местах с пометкой: 🔒 закреплено (чем держится, чьим словом и когда), 🟡 предложено и ждёт слова; рабочий текст — дословно; связи (что страница показывает, на что ссылается, где показаны части документа). parts — части по порядку, за ними блоки рабочего текста. rev — прежняя версия документа: её текст. Править документ — doc_take. Отказ: no_project, no_doc.",
  example: { doc: "deps-fight" }, reads: true,
  input: z.object({ project: z.string().optional(), doc: z.string(), rev: z.number().optional() }),
  output: z.object({ doc: Entity, parts: z.array(Part), md: z.string() }),
});

export const docLog = request("doc.log", {
  owner: "docs", target: "service",
  tool: "Журнал документов: что с ними делали и откуда это взялось — кто положил версию, кто предложил часть, каким словом человек закрепил, отклонил или снял, и в каком разговоре это сказано. doc — журнал одного документа; place — документов места и ниже; без них — всего проекта. Новое сверху. Отказ: no_project.",
  example: { doc: "flow-bug" }, reads: true,
  input: z.object({ project: z.string().optional(), place: z.string().optional(), doc: z.string().optional() }),
  output: z.object({ log: z.array(LogEntry) }),
});

export const docPut = request("doc.put", {
  owner: "host-docs", target: "session",
  tool: "Положить документ: новый или новую версию. Документ — один файл страницы (.html) на твоём диске; текст в вызове не едет — файл читает компьютер сессии. to — твой позывной, path — путь файла; имя файла без расширения — имя документа. why — что изменено: строка журнала этой версии. words — слова человека, с которых это началось, дословно: они станут причиной предложенных частей. В шапке файла: <title> — имя для людей, <meta name=\"description\"> — одна строка, что это за документ, <meta name=\"doc-place\"> — место в дереве проекта, <meta name=\"doc-kind\"> — вид из устава фабрики; <meta name=\"keywords\"> — теги. Часть — элемент с data-part=\"имя\": её слова — его data-tip, а без него — его текст; data-held — чем будет держаться (code, process, etalon, number). Новая часть ждёт слова человека. Слова закреплённой части менять нельзя: предложи замену — новый элемент с data-instead=\"имя закреплённой\". Рабочий текст, который человеку на странице не нужен, — блок <script type=\"text/markdown\"> в том же файле. word: true — изменения закреплённого в этой версии сделаны по слову человека: принимается, только если в идущий ход взято его сообщение; тогда новые части закреплены сразу, изменённые слова закреплённой части заменяют прежние, а часть, чей элемент убран, снята. В ответе: rev — версия, notes — замечания к разметке и тексту: запись прошла, поправь и положи снова. Отказы: not_self; no_file; bad_page — в шапке нет имени, описания, места или вида, либо места или вида нет в уставе; fixed_changed — слова закреплённой части изменены; fixed_missing — элемента закреплённой части нет; whole — документ закреплён целиком: слова его страницы менять нельзя, рабочий текст можно; no_word — в идущий ход не взято сообщение человека.",
  example: { to: "design@server", path: "docs/d-grace.html", why: "добавил режим «хвост боя»", words: "мера должна различать бой и хвост боя" },
  input: z.object({ to: Callsign, path: z.string().min(1), why: z.string().min(1), words: z.string().optional(), word: z.boolean().optional() }),
  output: z.object({ doc: z.string(), rev: z.number(), notes: z.array(Note) }),
});

export const docTake = request("doc.take", {
  owner: "host-docs", target: "session",
  tool: "Взять документ на правку: файл его последней версии встаёт в папку. Источник документа — система, а не копия в репозитории: возьми файл, поправь, положи обратно (doc_put). to — твой позывной, doc — имя документа, dir — папка от твоей рабочей папки. В ответе — путь файла и номер версии. Отказы: not_self; no_doc.",
  example: { to: "design@server", doc: "d-grace", dir: "docs" },
  input: z.object({ to: Callsign, doc: z.string().min(1), dir: z.string().min(1) }),
  output: z.object({ path: z.string(), rev: z.number() }),
});

/** Запись версии: компьютер сессии уже положил файл в хранилище флота и называет его хэш. callsign — сессия, которая кладёт:
 *  по ней служба узнаёт проект. said — слово человека из сообщения, взятого в идущий ход (кто и какими словами): с ним
 *  изменения закреплённого в этой версии принимаются. Зовёт только машина флота. */
export const docStore = request("doc.store", {
  owner: "docs", target: "service", machineOnly: true,
  input: z.object({
    callsign: Callsign, doc: z.string().min(1), hash: z.string().min(1), size: z.number(), why: z.string().min(1), words: z.string().optional(),
    said: z.object({ who: z.string(), words: z.string() }).optional(),
  }),
  output: z.object({ rev: z.number(), notes: z.array(Note) }),
});

export const docRemove = request("doc.remove", {
  owner: "docs", target: "service",
  tool: "Убрать документ, в котором ничего не закреплено: одноразовый срез, черновик. Его страница уходит с адреса проекта; журнал остаётся. Отказ: has_fixed — в документе есть закреплённое: снять его может только человек.",
  example: { doc: "view-3" },
  input: z.object({ project: z.string().optional(), doc: z.string() }),
  output: z.object({}),
});

export const docCheck = request("doc.check", {
  owner: "docs", target: "service",
  tool: "Сообщить исход проверки закреплённой части: зови из проверки, которая её держит, — гейта кода, фабрики, прогона эталонов. part — часть, state — ok держится или bad нарушена; note — что видит проверка: число, место нарушения. Отказ: no_part.",
  example: { part: "move-no-fight", state: "bad", note: "move/map → fight/threat: импорт с 26 ноя." },
  input: z.object({ project: z.string().optional(), part: z.string(), state: z.enum(["ok", "bad"]), note: z.string().optional() }),
  output: z.object({}),
});

/** Слова человека одним разом — изменения рабочей сессии: что закрепить, что убрать, что снять. part — часть; doc — документ
 *  целиком: «да» закрепляет его как источник, «нет» убирает такое предложение, «снять» снимает замок. Говорит их только человек
 *  со своего устройства; сессии — отказ no_word. Применяются все вместе, каждое встаёт в журнал своего документа — с разговором,
 *  где родилось предложение. Закреплённое, к которому жизнь ещё надо свести или которому нужна проверка, зовёт правило устава
 *  fixed — номер тикета в ответе; правила нет — тикета нет. */
export const docSay = request("doc.say", {
  owner: "docs", target: "service",
  input: z.object({ project: z.string().optional(), says: z.array(z.object({ part: z.string().optional(), doc: z.string().optional(), word: Say })).min(1) }),
  output: z.object({ ticket: z.string().optional() }),
});

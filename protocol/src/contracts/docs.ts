// Документы проекта и закреплённое в них — модуль служб docs. Единица — документ: устав, правила, дизайн, эталон, срез, источник —
// виды называет устав фабрики (словарь видов, схема вида, места проекта — в договоре «Фабрики»). Документ — визуальная страница
// для человека (page): её рисует агент и выкладывает на сайт фабрики; живёт она по правилам дизайн-документа — правка агента
// жёлтая и ждёт слова, «да» закрепляет, «нет» убирает. Для агента у документа есть версия текстом — производная: её собирает
// doc.get. Часть документа — одно из трёх: закреплена (меняет только слово человека, агент может лишь предложить правку),
// предложена (агент просит закрепить, ждёт слова) или свободна (агент толкует и меняет сам). Закреплённое и есть источник:
// строка журнала, которой часть закреплена, говорит, чьим словом, какими словами и в каком разговоре. Документ может быть
// закреплён целиком — чистый источник: агент его только уточняет. Закреплённую часть, кроме замка, держит проверка там, где
// у вида она есть: код, фабрика, эталон или число; без проверки часть «на слове». Документ, в котором ничего не закреплено,
// свободен целиком: такой срез — одноразовый.
// У документа есть короткое описание — из имён и описаний само складывается оглавление места для агента; версии — каждая
// публикация: служба запоминает хэш страницы и текст той версии; журнал — что с ним делали и откуда это взялось; связи — какие
// части и документы показывает его страница: служба читает их из разметки страницы. Журнал проекта — журналы документов подряд.
// Страница спрашивает свои части по адресу сайта /_sb/parts: вход служб отдаёт его этому модулю, и в ответе всё, что нужно
// пузырю части, — её слова, состояние словами, документ, где ещё показана, что человек отклонил. Страница, изменённая мимо
// doc.put, — «новее документа»; у документа, закреплённого целиком, это нарушение. О предмете проекта договор ничего не знает.
import { Name, request, z } from "../define.ts";
import { EntityState } from "./factory.ts";

/** Из чего и чем построено: источник (история, данные, коммит кода) и код или роль, которые из него строят. Перестраивается при смене любого. */
export const Made = z.object({ from: z.string(), by: z.string(), commit: z.string().optional() });
export type Made = z.infer<typeof Made>;

/** Документ. id постоянный; place — место в дереве проекта (путь из устава, "" — корень): перегруппировка меняет место, ссылки
 *  по id остаются. about — одна строка, что это за документ: из имён и описаний складывается оглавление для агента.
 *  page — страница документа на сайте фабрики. state — состояние словом вида; у документа с предложением — ask.
 *  rev — номер версии: растёт с каждой публикацией. lacks — блоки, обязательные для вида, которых на странице нет.
 *  stale — страница на сайте новее документа: её выложили мимо doc.put, и служба за неё не отвечает, пока документ не положат снова.
 *  tags — поперечные срезы через весь проект, уровнем дерева не становятся. */
export const Entity = z.object({
  id: z.string(), place: z.string(), kind: Name, title: z.string(), about: z.string().nullish(), tags: z.array(z.string()).nullish(),
  state: EntityState, quality: z.number().nullish(), page: z.string().nullish(), at: z.number().nullish(), note: z.string().nullish(), made: Made.nullish(),
  rev: z.number().nullish(), lacks: z.array(z.string()).nullish(), stale: z.boolean().nullish(),
});
export type Entity = z.infer<typeof Entity>;

/** Место p лежит в месте at или ниже. */
export const under = (at: string, p: string) => !at || p === at || p.startsWith(`${at}/`);

/** Чем держится закреплённая часть: проверка кода при слиянии, отказ фабрики в передаче, эталон, число по ветке реестра.
 *  У части без проверки этого поля нет: она «на слове». */
export const Held = z.enum(["code", "process", "etalon", "number"]);
export type Held = z.infer<typeof Held>;

/** Состояние части документа. free — свободна: агент меняет сам; ask — предложена, ждёт слова человека. Остальные — закреплена:
 *  ok — держится; bad — нарушена; work — жизнь к ней ещё сводят; none — на слове, проверки нет.
 *  После «да»: часть без проверки — none, с проверкой — work до первого её исхода (doc.check). */
export const PartState = z.enum(["free", "ask", "ok", "bad", "work", "none"]);
export type PartState = z.infer<typeof PartState>;
/** Часть закреплена: её меняет только слово человека. */
export const fixed = (p: { state: PartState }) => p.state !== "ask" && p.state !== "free";
/** Слова состояния части, того, чем она держится, и слова человека, которое ещё не применено, — одни для службы, пульта и страницы. */
export const PART_WORD: Record<PartState, string> = { ask: "ждёт слова", bad: "нарушено", work: "сводят", none: "на слове", ok: "держится", free: "" };
export const HELD_WORD: Record<Held, string> = { code: "проверка кода", process: "фабрика", etalon: "эталон", number: "число" };

/** Строка журнала документа: что с ним сделали и откуда это взялось. drew — нарисована версия (rev); offer — предложена часть;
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
 *  whole — часть есть весь документ: закреплённый целиком, он источник — агент его только уточняет. */
export const Part = z.object({
  id: z.string(),
  /** документ, чья это часть, и его место: закреплённое действует на своём месте и ниже */
  doc: z.string(), place: z.string(),
  /** слова части: строка Markdown */
  text: z.string(), state: PartState, held: Held.optional(), whole: z.boolean().optional(),
  /** что видит проверка: число, место нарушения */
  note: z.string().optional(),
  /** тикет, которым жизнь сводят к части */
  ticket: z.string().optional(),
  src: Src.optional(),
});
export type Part = z.infer<typeof Part>;

/** Связь: страница документа from показывает часть другого документа (part) или ссылается на документ или место (to: «page/имя», «at/путь»). */
export const Ref = z.object({ from: z.string(), part: z.string().optional(), to: z.string().optional() });
export type Ref = z.infer<typeof Ref>;

/** Слово человека о части или документе: yes — «да», закрепить предложенное; no — «нет», убрать его; drop — снять закреплённое. */
export const Say = z.enum(["yes", "no", "drop"]);
export type Say = z.infer<typeof Say>;
export const SAY_WORD: Record<Say, string> = { yes: "закрепится", no: "не закрепится", drop: "снимется" };

export const docList = request("doc.list", {
  owner: "docs", target: "service",
  tool: "Документы проекта и закреплённое в них. Бери перед работой над местом проекта: закреплённому нельзя противоречить, остальное решаешь сама. place — место в дереве проекта (fight/dodge): вернутся документы этого места и ниже, части документов этого места, всех мест выше и ниже, и index — оглавление места текстом: что здесь действует (своё и сверху), что ждёт слова, документы места по строке и места внутри со всем закреплённым в них; его же сессия получает в память на старте работы. В оглавлении не каждый документ: вид, которого сотни, — числом; одноразовый (срез, разбор) — только пока в нём есть закреплённое или предложение; остальное находится списком docs и поиском. Без place — весь проект. q — искать слова в именах, описаниях, тегах и частях. У документа: about — что это, rev — версия, tags, state — ask, если в нём есть предложение. У части: doc — её документ, text — слова, state — ask ждёт слова человека, ok держится, bad нарушена, work сводят, none на слове; held — чем держится; src — чьим словом и в каком разговоре закреплена; whole — документ закреплён целиком. refs — что показывают страницы документов. Отказ: no_project.",
  example: { place: "fight/dodge" }, reads: true,
  input: z.object({ project: z.string().optional(), place: z.string().optional(), q: z.string().optional() }),
  output: z.object({ docs: z.array(Entity), parts: z.array(Part), refs: z.array(Ref), index: z.string() }),
});

export const docGet = request("doc.get", {
  owner: "docs", target: "service",
  tool: "Документ в версии для агента. Бери, когда работаешь с документом: страницу читает человек, тебе — текст. md — что закреплено и чем держится, откуда оно (чьё слово, в каком разговоре), что предложено и ждёт слова, свободная часть, связи (что страница показывает и где показаны части документа) и схема вида. parts — те же части по порядку, со свободными. rev — прежняя версия документа: её текст (страницу прежней версии сайт не хранит). Отказ: no_project, no_doc.",
  example: { doc: "deps-fight" }, reads: true,
  input: z.object({ project: z.string().optional(), doc: z.string(), rev: z.number().optional() }),
  output: z.object({ doc: Entity, parts: z.array(Part), md: z.string() }),
});

export const docLog = request("doc.log", {
  owner: "docs", target: "service",
  tool: "Журнал документов: что с ними делали и откуда это взялось — кто нарисовал версию, кто предложил часть, каким словом человек закрепил, отклонил или снял, и в каком разговоре это сказано. doc — журнал одного документа; place — документов места и ниже; без них — всего проекта. Новое сверху. Отказ: no_project.",
  example: { doc: "flow-bug" }, reads: true,
  input: z.object({ project: z.string().optional(), place: z.string().optional(), doc: z.string().optional() }),
  output: z.object({ log: z.array(LogEntry) }),
});

/** Предложение агента в документе: id выбирает агент и ставит его на элемент страницы (data-part). held — чем часть будет
 *  держаться; нет — проверки ещё нет. instead — закреплённая часть, которую предложение заменит; whole — предложение
 *  закрепить документ целиком. */
const Offer = z.object({ id: z.string(), text: z.string().min(1), held: Held.optional(), instead: z.string().optional(), whole: z.boolean().optional() });

export const docPut = request("doc.put", {
  owner: "docs", target: "service",
  tool: "Положить документ: новый или новую версию. Сначала опубликуй его страницу на сайте фабрики (site_publish), потом зови это: служба запомнит хэш страницы и текст этой версии. doc — постоянное имя, place — место в дереве проекта, kind — вид из устава фабрики, title и about — имя и одна строка, что это за документ: из них складывается оглавление. page — путь страницы на сайте. free — свободная часть текстом: что ты решила сама и как документ построен. why — что изменено: строка журнала этой версии; words — слова человека, с которых это началось, дословно: они останутся источником закреплённого. offers — всё, что документ предлагает закрепить, целиком: чего в списке нет, то снято. У предложения: id (поставь его на элемент страницы: data-part), text, held (code, process, etalon, number; нет — проверки ещё нет), instead — закреплённая часть, которую оно заменит. Якоря частей (data-part), ссылки и id блоков пиши в разметке самого файла страницы, не скриптом: служба читает их оттуда — так она узнаёт связи и каких блоков вида нет (lacks). Закрепить ты не можешь: закрепляет человек у элемента страницы. Отказы: fixed_missing — на странице нет элемента закреплённой части; offer_missing — нет элемента предложения; whole — документ закреплён целиком: менять можно только свободную часть и предложения; no_site — у проекта нет сайта фабрики (устав, поле site); no_page — страницы на сайте нет.",
  example: { doc: "deps-fight", place: "fight", kind: "view", title: "Кто зависит от боя", about: "От кого зависит бой и кто зависит от него", page: "pages/deps-fight.html", free: "Собрано из графа импортов.", why: "перерисовал по комментарию «боссов показать отдельно»" },
  input: z.object({
    project: z.string().optional(), doc: z.string(), place: z.string(), kind: Name, title: z.string().min(1), about: z.string().min(1), page: z.string(),
    free: z.string().optional(), why: z.string().min(1), words: z.string().optional(), tags: z.array(z.string()).optional(), state: EntityState.optional(), quality: z.number().optional(), note: z.string().optional(), made: Made.optional(),
    offers: z.array(Offer).optional(),
  }),
  output: z.object({ rev: z.number() }),
});

export const docRemove = request("doc.remove", {
  owner: "docs", target: "service",
  tool: "Убрать документ, в котором ничего не закреплено: одноразовый срез, черновик. Версии и журнал остаются. Отказ: has_fixed — в документе есть закреплённое: снять его может только человек.",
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
 *  целиком: «да» закрепляет его как источник, «нет» убирает такое предложение, «снять» снимает замок. Говорит их только человек;
 *  сессии — отказ no_word. Применяются все вместе, каждое встаёт в журнал своего документа — с разговором, где родилось
 *  предложение. Закреплённое, к которому жизнь ещё надо свести или которому нужна проверка, зовёт правило устава fixed — номер
 *  тикета в ответе; правила нет — тикета нет. */
export const docSay = request("doc.say", {
  owner: "docs", target: "service",
  input: z.object({ project: z.string().optional(), says: z.array(z.object({ part: z.string().optional(), doc: z.string().optional(), word: Say })).min(1) }),
  output: z.object({ ticket: z.string().optional() }),
});

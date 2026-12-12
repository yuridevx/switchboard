// Документы проекта и закреплённое в них. Документ — один файл страницы: его читает человек, а текст для агента служба складывает
// из того же файла сама (page.ts). Часть документа — секция страницы: закреплена (её меняет только слово человека) или предложена
// (ждёт слова); всё остальное в файле — рабочее. Замок держит служба: версия, в которой закреплённой секции нет или её текст изменён,
// не принимается. Слово человека приходит двумя путями: с его устройства («да», «снять») и вместе с версией, которую сессия
// кладёт в ходе, куда взято его сообщение, — тогда изменения закреплённого в этой версии и есть его слово. Закреплённое, к которому
// жизнь ещё надо свести, уходит фабрике событием правила входа fixed; исход проверки пишет тот, кто часть держит.
// Сессии проекта служба отвечает, что та должна иметь по своим тегам (doc.session): закреплённое, скилы, индекс; что из этого
// сессии уже дано, знает её компьютер.
// Записи — объект на проект: документы с текстом последней версии, части, связи, журнал и версии (номер и хэш файла). Виды документов, места и теги — словарь проекта: его называет определение системы, которая ведёт проект, и читается он входом работы проекта. Страница документа стоит на адресе проекта у службы сайтов: его
// заводит эта служба, устав его не называет.
import {
  ANSWER_MAX, CALL_MS, changedWhat, type DocsFixed, type DocsLine, docsSite, type DocsSkill, type Entity, fixed, type Found, HEAD, type Held, HELD_WORD, kindOf, type KindDef, type LogEntry, type LogWhat, MACHINE_RULES, MAX_FRAME, type Note, type Part, PART_WORD, type PartState,
  newId, type PlaceDef, type Ref, Refusal, under, within,
  docList, docBook, docGrep, docGet, docLog, docStore, docSession, docRemove, docCheck, docSay,
  errFields,
} from "@sb/protocol";
import { log, type Ctx, type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { type Db, type Op, records } from "../../records.ts";
import { cited as wordAt, FIXED_HINT, line as history } from "../analytics/contract.ts";
import { drop, ensure, on } from "../clock/contract.ts";
import { dictionary, event, events, raise, worked } from "../work/contract.ts";
import { projectFor } from "../../project.ts";
import { read } from "../files/contract.ts";
import { dropDocsSite, dropPage, placePage, siteAt } from "../sites/contract.ts";
import { headOf, MARK, notesOf, type Page, type PagePart, readPage, restOf, same, titleOf } from "./page.ts";

const NAME = "docs";
/** Адрес автора у события правила fixed. */
const FROM = ".docs";

// таблицы doc и ver — этого устройства документа; прежние docs и vers не читаются
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS doc (id TEXT PRIMARY KEY, place TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, about TEXT NOT NULL, tags TEXT, state TEXT NOT NULL, quality REAL, page TEXT NOT NULL, at INTEGER NOT NULL, note TEXT, made TEXT, rev INTEGER NOT NULL, notes TEXT, hash TEXT NOT NULL, body TEXT NOT NULL, work TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS parts (id TEXT PRIMARY KEY, doc TEXT NOT NULL, text TEXT NOT NULL, state TEXT NOT NULL, held TEXT, whole INTEGER NOT NULL, instead TEXT, note TEXT, ticket TEXT, who TEXT NOT NULL, at INTEGER NOT NULL, words TEXT, session TEXT)",
  "CREATE TABLE IF NOT EXISTS refs (src TEXT NOT NULL, part TEXT, dest TEXT)",
  "CREATE TABLE IF NOT EXISTS log (n INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, doc TEXT NOT NULL, part TEXT, who TEXT NOT NULL, what TEXT NOT NULL, text TEXT NOT NULL, words TEXT, session TEXT, rev INTEGER)",
  "CREATE TABLE IF NOT EXISTS ver (doc TEXT NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (doc, rev))",
];
/** Очередь на слово человека: ждущих секций в проекте не больше, чем он закрепил за QUEUE_DAYS дней, и не меньше QUEUE_MIN —
 *  стартовое число из дизайна, уточняется по времени его ответов. */
const QUEUE_MIN = 8, QUEUE_DAYS = 7;
/** Вид правила часов «очередь на слово» и его срок: раз в сутки служба считает ждущие секции проекта сама — авторы узнают об очереди
 *  только с записью, а пока они не пишут, она стоит молча. Правило — на проект, имя — вид и проект. */
const QUEUE = "docs.queue", DAY = 86_400_000;
/** Предметы событий службы — ключи тикетов на доске событий проекта-мастерской: расхождение и сведение закреплённого; очередь на слово. */
const FIXED = "docs/fixed", QUEUE_SUBJECT = "docs/queue";
const HOUR = 3_600_000;
/** Предел очереди на слово в момент now: done — сколько секций человек закрепил за QUEUE_DAYS дней. */
async function limit(d: Db, now: number): Promise<{ done: number; max: number }> {
  const done = (await d.first<{ n: number }>("SELECT count(*) AS n FROM log WHERE what = 'yes' AND who LIKE '~%' AND at > ?", now - QUEUE_DAYS * DAY))?.n ?? 0;
  return { done, max: Math.max(QUEUE_MIN, done) };
}
/** Суточное правило очереди проекта: заводится с первым обращением к его документам, существующее не трогается. */
const daily = (env: Env, fleet: string, project: string) => ensure(env, fleet, { id: `${QUEUE}/${project}`, kind: QUEUE, every: DAY, input: { project } });
const db = (env: Env, fleet: string, project: string) => records(env, fleet, NAME, SCHEMA, project);

type DocRow = { id: string; place: string; kind: string; title: string; about: string; tags: string | null; state: Entity["state"]; quality: number | null; page: string; at: number; note: string | null; made: string | null; rev: number; notes: string | null; hash: string };
type PartRow = { id: string; doc: string; text: string; state: PartState; held: Held | null; whole: number; instead: string | null; note: string | null; ticket: string | null; who: string; at: number; words: string | null; session: string | null };
type RefRow = { src: string; part: string | null; dest: string | null };
/** Всё о документах проекта разом, без текстов: реестр мал — сотни строк, и каждый ответ складывается из него целиком. */
type Book = { docs: DocRow[]; parts: PartRow[]; refs: RefRow[] };
const COLS = "id, place, kind, title, about, tags, state, quality, page, at, note, made, rev, notes, hash";

async function book(d: Db): Promise<Book> {
  // часть без документа не показывается: её документ ещё не положен заново
  const [docs, parts, refs] = await d.batch([[`SELECT ${COLS} FROM doc ORDER BY id`], ["SELECT p.* FROM parts p JOIN doc d ON d.id = p.doc ORDER BY p.at, p.id"], ["SELECT src, part, dest FROM refs"]]);
  return { docs: docs as unknown as DocRow[], parts: parts as unknown as PartRow[], refs: refs as unknown as RefRow[] };
}

const entity = (b: Book, r: DocRow): Entity => ({
  id: r.id, place: r.place, kind: r.kind, title: r.title, about: r.about, page: r.page, hash: r.hash, at: r.at, rev: r.rev,
  // документ, в котором есть предложение, ждёт слова
  state: b.parts.some((p) => p.doc === r.id && p.state === "ask") ? "ask" : r.state,
  ...(r.tags ? { tags: JSON.parse(r.tags) as string[] } : {}), ...(r.quality !== null ? { quality: r.quality } : {}), ...(r.note ? { note: r.note } : {}),
  ...(r.made ? { made: JSON.parse(r.made) as Entity["made"] } : {}), ...(r.notes ? { notes: JSON.parse(r.notes) as Note[] } : {}),
});
const part = (b: Book, p: PartRow): Part => ({
  id: p.id, doc: p.doc, place: b.docs.find((r) => r.id === p.doc)?.place ?? "", title: titleOf(p.text), text: p.text, state: p.state,
  ...(p.held ? { held: p.held } : {}), ...(p.whole ? { whole: true } : {}), ...(p.note ? { note: p.note } : {}), ...(p.ticket ? { ticket: p.ticket } : {}),
  src: { who: p.who, at: p.at, ...(p.words ? { words: p.words } : {}), ...(p.session ? { session: p.session } : {}) },
});
const ref = (r: RefRow): Ref => ({ from: r.src, ...(r.part ? { part: r.part } : {}), ...(r.dest ? { to: r.dest } : {}) });

/* ===== Тексты для агента: их складывает служба ===== */
const day = (t: number) => new Date(t).toLocaleDateString("ru", { day: "numeric", month: "short", timeZone: "UTC" });
const kindWord = (kinds: KindDef[], kind: string) => kinds.find((k) => k.name === kind)?.one ?? kind;
const docTitle = (b: Book, id: string) => b.docs.find((r) => r.id === id)?.title ?? id;

/** Строка части в тексте для агента: закреплена — чем держится, чьим словом и когда; предложена — кем. */
function partLine(b: Book, p: PartRow, own: string): string {
  const from = `${p.words ? `«${p.words}» — ` : ""}${p.who}, ${day(p.at)}${p.session ? `, разговор ${p.session}` : ""}`;
  const other = p.doc !== own ? ` · из документа «${docTitle(b, p.doc)}» (page/${p.doc})` : "";
  // секция: заголовок с пометкой, под ним её строки; у части прежнего устройства строка одна — она и заголовок
  const rest = restOf(p.text).map((l) => `\n${l}`).join("");
  if (p.state === "ask") return `🟡 **${titleOf(p.text)}** — предложено: ${p.who}, ждёт слова человека${other}${rest}`;
  return `🔒 **${titleOf(p.text)}** — ${PART_WORD[p.state]}${p.held ? `, ${HELD_WORD[p.held]}` : ""}${p.note && p.state !== "ok" ? `: ${p.note}` : ""}${other}${rest}\n  откуда: ${from}`;
}

/** Версия документа для агента — из текста его страницы: блоки по порядку, части на своих местах с пометкой, рабочий текст, связи. */
function mdOf(b: Book, kinds: KindDef[], r: DocRow, body: string, work: string): string {
  const mine = b.parts.filter((p) => p.doc === r.id), whole = mine.find((p) => p.whole && fixed(p));
  const tags = r.tags ? (JSON.parse(r.tags) as string[]) : [];
  // место части — её строка; часть, которой система не знает (отклонена, снята), остаётся рабочим текстом страницы
  const lines = body.split("\n").flatMap((l) => {
    // заголовок страницы, равный имени документа, уже стоит первой строкой текста
    if (l.startsWith("#") && l.replace(/^#+\s*/, "").trim() === r.title) return [];
    if (!l.startsWith(MARK)) return [l];
    const p = b.parts.find((x) => x.id === l.slice(1));
    return p ? [partLine(b, p, r.id)] : [];
  });
  const links = [
    ...b.refs.filter((x) => x.part && mine.some((p) => p.id === x.part) && x.src !== r.id).map((x) => `часть «${titleOf(mine.find((p) => p.id === x.part)!.text)}» показана в «${docTitle(b, x.src)}» (page/${x.src})`),
    ...b.refs.filter((x) => x.src === r.id && x.dest).map((x) => `ссылается на: ${x.dest}`),
    ...b.refs.filter((x) => x.dest === `page/${r.id}`).map((x) => `на него ссылается: «${docTitle(b, x.src)}» (page/${x.src})`),
  ];
  return [
    `# ${r.title}`,
    `${kindWord(kinds, r.kind)} · ${r.about}\nместо: ${r.place || "корень проекта"} · версия ${r.rev}${tags.length ? ` · теги: ${tags.join(", ")}` : ""}`,
    ...(whole ? [`🔒 Документ закреплён целиком: слова его страницы меняет только человек, рабочий текст свободен.\n  откуда: ${whole.who}, ${day(whole.at)}`] : []),
    lines.join("\n"),
    ...(work ? [`## Рабочий текст\n${work}`] : []),
    ...(links.length ? [`## Связи\n${links.join("\n")}`] : []),
  ].join("\n\n");
}

/** Строка документа в оглавлении места и в индексе проекта — одна: где он и что несёт. */
const docLine = (r: { id: string; title: string; about: string }) => `- [${r.title}](page/${r.id}) — ${r.about}`;

/** Оглавление места для агента — его сессия берёт перед работой в месте: что здесь действует (своё и сверху) —
 *  дословно; что ждёт слова; документы места — по строке, из имени и описания; места внутри — со всем закреплённым в них, тоже
 *  дословно. Отбор — по виду из устава: вид, которого сотни (many), — числом; одноразовый (once) — строкой, только пока в документе
 *  есть закреплённое или предложение; остальные — всегда. Что не вошло, названо числом. */
function indexOf(b: Book, kinds: KindDef[], places: PlaceDef[], name: string, at: string): string {
  const kindOfDoc = (r: DocRow) => kinds.find((k) => k.name === r.kind), placeOf = (p: PartRow) => b.docs.find((r) => r.id === p.doc)?.place ?? "";
  const placeTitle = (place: string) => (place ? places.find((p) => p.path === place)?.title ?? place : name);
  const bound = (r: DocRow) => b.parts.some((p) => p.doc === r.id);
  const few = b.docs.filter((r) => r.place === at && !kindOfDoc(r)?.many), listed = few.filter((r) => !kindOfDoc(r)?.once || bound(r));
  const act = b.parts.filter((p) => fixed(p) && !p.whole && under(placeOf(p), at));
  const asks = b.parts.filter((p) => p.state === "ask" && placeOf(p) === at && !kinds.find((k) => k.name === b.docs.find((r) => r.id === p.doc)?.kind)?.many);
  const here = places.find((p) => p.path === at);
  const mass = kinds.filter((k) => k.many).flatMap((k) => { const mine = b.docs.filter((r) => r.kind === k.name && under(at, r.place)), off = mine.filter((r) => r.state === "bad").length; return mine.length ? [`- ${k.title}: ${mine.length}${off ? `, ${k.states?.bad ?? "не в порядке"} — ${off}` : ""}${k.about ? ` — ${k.about.charAt(0).toLowerCase()}${k.about.slice(1)}` : ""}`] : []; });
  // закреплённая секция дословно: заголовок, под ним её строки
  const said = (p: PartRow) => [`🔒 ${titleOf(p.text)}`, ...restOf(p.text), `— ${PART_WORD[p.state]}; документ «${docTitle(b, p.doc)}» (page/${p.doc})`].join("\n  ");
  // места внутри: прямые — всегда, глубже — те, где есть закреплённое; под местом — закреплённое в нём, дословно
  const inside = (parent: string, level: number): string[] => places.filter((g) => g.path.startsWith(parent ? `${parent}/` : "") && !g.path.slice(parent ? parent.length + 1 : 0).includes("/")).flatMap((g) => {
    const own = b.parts.filter((p) => fixed(p) && !p.whole && placeOf(p) === g.path), deep = inside(g.path, level + 1);
    if (level && !own.length && !deep.length) return [];
    const pad = "  ".repeat(level);
    return [`${pad}- ${g.title} (at/${g.path})${g.about ? ` — ${g.about}` : ""}`, ...own.map((p) => `${pad}  ${said(p)}`), ...deep];
  });
  const kids = inside(at, 0), left = few.length - listed.length;
  return [
    `# ${placeTitle(at)}${here?.about ? `\n${here.about}` : ""}`,
    ...(act.length ? [`## Действует здесь\n${act.map((p) => `${said(p)}${placeOf(p) !== at ? `, сверху: ${placeTitle(placeOf(p))}` : ""}`).join("\n")}`] : []),
    ...(asks.length ? [`## Ждёт слова\n${asks.map((p) => `🟡 ${titleOf(p.text)} — документ «${docTitle(b, p.doc)}» (page/${p.doc})`).join("\n")}`] : []),
    ...(listed.length || mass.length || left ? [`## Документы\n${[...listed.map(docLine), ...mass, ...(left ? [`- вне оглавления: ${left} — одноразовые без закреплённого; найти: doc_grep {pattern, place: "${at}", mode: "docs"}`] : [])].join("\n")}`] : []),
    ...(kids.length ? [`## Внутри\n${kids.join("\n")}`] : []),
  ].join("\n\n");
}

/** Путь файла сайта, на который ведёт ссылка страницы; ссылка наружу или якорь — null. */
function linked(page: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(href)) return null;
  const path = new URL(href, `https://site/${page}`).pathname.slice(1);
  return path === "" || path.endsWith("/") ? `${path}index.html` : path;
}

/** Проект запроса, его словарь документов и записи. */
async function open(ctx: Ctx, named?: string) {
  const project = await projectFor(ctx, named);
  const dict = await dictionary(ctx.env, ctx, ctx.fleet, project.id);
  await daily(ctx.env, ctx.fleet, project.id);
  return { project, tags: dict.tags, kinds: dict.kinds, places: dict.places, d: db(ctx.env, ctx.fleet, project.id) };
}

/** Расстояние правки между именами: сколько знаков вставить, убрать или заменить. */
const distance = (a: string, b: string) => {
  let row = Array.from({ length: b.length + 1 }, (_, n) => n);
  for (let x = 1; x <= a.length; x++) {
    const next = [x];
    for (let y = 1; y <= b.length; y++) next[y] = Math.min(row[y]! + 1, next[y - 1]! + 1, row[y - 1]! + (a[x - 1] === b[y - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
};

/** Почему сообщить исход части нельзя — словами отказа no_part: сессия из отказа узнаёт, что стало с частью и что делать вместо
 *  повтора. Предложение и часть из журнала документа — документ, последнее событие и версия; имени нет нигде — похожие имена
 *  закреплённых частей (не дальше половины имени: далёкое имя — не подсказка, а чужая секция). */
async function whyNoPart(d: Db, id: string, p: PartRow | null): Promise<string> {
  const WORK = "Расхождение рабочего текста правится в документе, а не сообщением";
  const revOf = async (doc: string) => (await d.first<{ rev: number }>("SELECT rev FROM doc WHERE id = ?", doc))?.rev;
  if (p) return `часть ${id} не закреплена: это предложение в документе ${p.doc} (версия ${await revOf(p.doc)}), оно ждёт слова человека. Расхождение предложения правится в документе, а не сообщением`;
  const e = await d.first<{ doc: string; what: LogWhat; rev: number | null }>("SELECT doc, what, rev FROM log WHERE part = ? ORDER BY n DESC LIMIT 1", id);
  if (e) {
    const now = await revOf(e.doc), at = e.rev === null ? "" : ` в версии ${e.rev}`;
    const here = now === undefined ? `документ ${e.doc} убран` : `в версии ${now} документа ${e.doc} такой части нет`;
    if (e.what === "offer") return `часть ${id} не закреплена: была предложением${at} документа ${e.doc}, слова человека не получила; ${here} — её текст стал рабочим или убран. ${WORK}`;
    if (e.what === "drop") return `часть ${id} не закреплена: снята словом человека${at} документа ${e.doc}; ${here}. ${WORK}`;
    return `закреплённой части ${id} нет: последнее событие в журнале — ${e.what}${at} документа ${e.doc}; ${here}. ${WORK}`;
  }
  const near = (await d.all<PartRow>("SELECT * FROM parts WHERE whole = 0")).filter(fixed)
    .map((x) => ({ x, far: distance(id, x.id) })).filter(({ x, far }) => far * 2 <= Math.max(id.length, x.id.length))
    .sort((a, b) => a.far - b.far).slice(0, 3);
  return `закреплённой части ${id} нет, и в журналах документов такого имени не было${near.length ? `. Похожие закреплённые части: ${near.map(({ x }) => `${x.id} (документ ${x.doc})`).join(", ")}` : ": имена закреплённых частей — в doc_list"}`;
}

const outside = (ctx: Ctx): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });
/** Сигнал компьютерам сессий и страницам: в документах проекта есть новое. Данных не несёт — что именно, компьютеры узнают сверкой (doc.session);
 *  страницам имя проекта не идёт. */
/** «Документы изменились» — после записи: версия уже в реестре. Кадр не ушёл — строка журнала с причиной, а не отказ автору:
 *  ответ называет записанную версию, и шаги после кадра (событие работы автора) идут дальше. */
const told = (ctx: Ctx, project: string) =>
  changed(ctx, NAME, changedWhat("docs", project)).catch((e: unknown) => ctx.log.error("кадр «документы изменились» машинам не ушёл", { project, trace: ctx.trace, ...errFields(e) }));
const line = (at: number, e: { doc: string; part?: string; who: string; what: LogWhat; text: string; words?: string | null; session?: string | null; rev?: number }): Op =>
  ["INSERT INTO log (at, doc, part, who, what, text, words, session, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", at, e.doc, e.part ?? null, e.who, e.what, e.text, e.words ?? null, e.session ?? null, e.rev ?? null];
/** Состояние только что закреплённой части: с проверкой — сводится до первого её исхода, без проверки — на слове. */
const fresh = (held: Held | null | undefined): PartState => (held ? "work" : "none");

/** Закреплённое, к которому жизнь ещё надо свести или которому нужна проверка, — событие правила устава fixed: кто сводит и к
 *  какому сроку — у правила; открытый тикет правила копит такие события; у мастерской — тикет на часть. Правила нет — тикета нет. */
async function converge(ctx: Ctx, project: string, d: Db, fix: Array<{ id: string; doc: string; text: string; held?: Held | null; /** нарушена: что и где расходится */ broken?: string }>): Promise<string | undefined> {
  if (!fix.length) return undefined;
  try {
    // ключ события — документ и часть: закрепления разных секций в один тикет не сходятся, повтор о той же секции — строка в её тикете
    const ids = await events(ctx.env, outside(ctx), ctx.fleet, { project, rule: MACHINE_RULES.fixed, by: FROM, cause: ctx.who.addr, trace: ctx.trace, items: fix.map((p) => ({
      subject: `${FIXED}/${p.doc}/${p.id}`,
      text: `${titleOf(p.text)}${p.broken !== undefined ? ` — ${PART_WORD.bad}${p.broken ? `: ${p.broken}` : ""}` : p.held ? "" : " — написать проверку"} (документ page/${p.doc}, часть ${p.id})`,
    })) });
    await d.batch(fix.map((p, n): Op => ["UPDATE parts SET ticket = ? WHERE id = ?", ids[n]!, p.id]));
    const id = ids[0]!;
    return id;
  } catch (e) {
    if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
    ctx.log.info("закреплено без тикета: правила fixed в уставе нет", { project, parts: fix.map((p) => p.id) });
    return undefined;
  }
}

// срок очереди на слово: ждущих больше предела и старшая ждёт дольше суток — тикет тому, кто очередь разберёт. Это пост правила
// fixed; правила нет — сессия, которая последней предложила ждущую секцию. Открытый тикет получает заметку, второго нет.
on(QUEUE, async (env, fleet, input, w) => {
  const { project } = input as { project: string };
  const d = db(env, fleet, project);
  const waits = await d.all<Pick<PartRow, "id" | "doc" | "text" | "who" | "at">>("SELECT p.id, p.doc, p.text, p.who, p.at FROM parts p JOIN doc d ON d.id = p.doc WHERE p.state = 'ask' ORDER BY p.at, p.id");
  const { done, max } = await limit(d, w.now);
  if (waits.length <= max || w.now - waits[0]!.at <= DAY) return;
  const age = (at: number) => `${Math.floor((w.now - at) / HOUR)} ч`;
  const title = `Очередь на слово человека: ${waits.length} секций при пределе ${max}`;
  const text = [
    `Слова человека в проекте ждут ${waits.length} секций при пределе ${max} (за ${QUEUE_DAYS} дней он закрепил ${done}), старшая — ${age(waits[0]!.at)}: столько он не разберёт. Разбери очередь: на слове оставь цель и границы — то, что решает он; остальные секции сделай рабочими (сними с них data-part) или сведи в одну.`,
    ...waits.map((p, n) => `${n + 1}. ${titleOf(p.text)} (документ page/${p.doc}, часть ${p.id}, ждёт ${age(p.at)})`),
  ].join("\n");
  const fields = { module: NAME, fleet, project, waits: waits.length, max };
  const trace = newId("t");
  try {
    try {
      const { id, note } = await event(env, w, fleet, { project, rule: MACHINE_RULES.fixed, subject: QUEUE_SUBJECT, by: FROM, trace, text: `${title}\n${text}` });
      return w.log.info("очередь на слово выше предела: событие правила fixed", { ...fields, ticket: id, note });
    } catch (e) {
      if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
    }
    const lead = waits.findLast((p) => kindOf(p.who) === "session")?.who;
    if (!lead) return w.log.info("очередь на слово выше предела, тикета нет: правила fixed нет, и ждущие секции предложила не сессия", fields);
    const { id, note } = await raise(env, w, fleet, { project, to: lead, for: "1d", title, text, subject: QUEUE_SUBJECT, key: QUEUE, once: true, by: FROM, trace });
    w.log.info("очередь на слово выше предела: тикет последнему автору", { ...fields, ticket: id, note, lead });
  } catch (e) {
    // исполнителю негде встать (сессии автора уже нет, пост не принял ключ) — отказ словом в журнал: завтра срок придёт снова
    if (!(e instanceof Refusal)) throw e;
    w.log.warn("очередь на слово выше предела, тикета нет", { ...fields, word: e.word, why: e.why });
  }
});

/** Файл версии из хранилища флота, разобранный. */
async function pageAt(env: Env, fleet: string, hash: string): Promise<Page | null> {
  const got = await read(env, fleet, hash);
  return got ? readPage(await got.text()) : null;
}

/** Отказ записи: документ ушёл вперёд с версии, с которой взят файл. last — последняя версия, 0 — документа нет. */
const stale = (doc: string, last: number, base?: number) =>
  new Refusal("stale", last
    ? `документ ${doc} ушёл вперёд: последняя версия — ${last}${base !== undefined ? `, а файл взят с версии ${base}` : ", её положили, пока шла эта запись"}. Версия не принята — чужая правка цела. Возьми заново: doc_take, перенеси свою правку в свежий файл и положи с base: ${last}`
    : `документа ${doc} нет: его убрали, а файл взят с версии ${base}. Версия не принята. Нужен снова — положи как новый, без base`);

export const docs: Module = {
  name: NAME,
  // проект убран: реестр, журнал и версии — объект записей проекта целиком; срок очереди на слово и сайт записей проекта — тоже.
  // Файлы версий в общем хранилище лежат по отпечатку и могут держать версии других проектов: их не трогаем
  async gone(env, _w, fleet, project) {
    await drop(env, fleet, { id: `${QUEUE}/${project}` });
    await dropDocsSite(env, fleet, project);
    await db(env, fleet, project).wipe();
  },
  handlers: [
    handle(docList, async (i, ctx) => {
      const { project, kinds, places, d } = await open(ctx, i.project);
      const b = await book(d);
      // документы о куске кода: ссылка на этот путь, папку выше или папку ниже — по местам, строкой той же формы, что в оглавлении
      const code = i.code?.replace(/\/+$/, "");
      if (!code) return { index: indexOf(b, kinds, places, project.name, i.place ?? "") };
      const about = new Set(b.refs.filter((x) => x.dest?.startsWith("repo/") && (x.dest === code || x.dest.startsWith(`${code}/`) || code.startsWith(`${x.dest}/`))).map((x) => x.src));
      const found = b.docs.filter((r) => about.has(r.id) && (i.place === undefined || under(i.place, r.place)));
      const at = [...new Set(found.map((r) => r.place))].sort();
      const title = (place: string) => (place ? `${places.find((p) => p.path === place)?.title ?? place} (at/${place})` : project.name);
      return {
        index: [`# Документы о ${code}`, ...(at.length ? at.map((place) => `## ${title(place)}\n${found.filter((r) => r.place === place).map(docLine).join("\n")}`) : ["Документов со ссылкой на этот код нет."])].join("\n\n"),
      };
    }),

    /** Реестр проекта целиком — экрану документов: документы, части и связи. */
    handle(docBook, async (i, ctx) => {
      const { d } = await open(ctx, i.project);
      const b = await book(d);
      return { docs: b.docs.map((r) => entity(b, r)), parts: b.parts.map((p) => part(b, p)), refs: b.refs.map(ref) };
    }),

    handle(docGrep, async (i, ctx) => {
      const { project, kinds, d } = await open(ctx, i.project);
      let re: RegExp;
      try { re = new RegExp(i.pattern, "iu"); } catch (e) { throw new Refusal("bad_pattern", `шаблон не разобран: ${e instanceof Error ? e.message : String(e)}`); }
      const b = await book(d), around = i.around ?? 0, rows = i.mode !== "docs";
      // ищется тот же текст, что отдаёт чтение: номер найденной строки годится для doc.get
      const texts = new Map((await d.all<{ id: string; body: string; work: string }>("SELECT id, body, work FROM doc")).map((x) => [x.id, x]));
      const found: Found[] = [], more = { docs: 0, hits: 0 };
      // ответ набирается до предела; что не вошло — числом
      let room = ANSWER_MAX, hits = 0;
      for (const r of b.docs.filter((x) => i.place === undefined || under(i.place, x.place))) {
        const t = texts.get(r.id)!, text = mdOf(b, kinds, r, t.body, t.work).split("\n");
        const at = text.flatMap((l, n) => (re.test(l) ? [n] : []));
        if (!at.length) continue;
        hits += at.length;
        const head = r.id.length + r.place.length + r.title.length;
        if (room < head) { more.docs++; more.hits += at.length; continue; }
        room -= head;
        if (!rows) { found.push({ doc: r.id, place: r.place, title: r.title, hits: at.length }); continue; }
        const lines: Array<[number, string]> = [];
        let last = -1, left = 0;
        for (const n of at) {
          const cut: Array<[number, string]> = [];
          for (let k = Math.max(last + 1, n - around); k <= Math.min(text.length - 1, n + around); k++) cut.push([k + 1, text[k]!]);
          const size = cut.reduce((sum, [, l]) => sum + l.length, 0);
          if (room < size) { left = at.length - at.indexOf(n); break; }
          room -= size;
          lines.push(...cut);
          last = n + around;
        }
        more.hits += left;
        found.push({ doc: r.id, place: r.place, title: r.title, hits: at.length, lines });
      }
      const cut = more.docs + more.hits > 0;
      ctx.after(history(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "doc_grep", session: ctx.who.addr, data: { project: project.id, pattern: i.pattern, ...(i.place !== undefined ? { place: i.place } : {}), mode: i.mode ?? "lines", docs: found.length + more.docs, hits, cut, trace: ctx.trace } }));
      return { found, ...(cut ? { more } : {}) };
    }),

    handle(docGet, async (i, ctx) => {
      const { project, kinds, d } = await open(ctx, i.project);
      const b = await book(d), r = b.docs.find((x) => x.id === i.doc);
      if (!r) throw new Refusal("no_doc", `документа ${i.doc} у проекта ${project.id} нет`);
      let text: { body: string; work: string }, rev = r.rev, hash = r.hash, at = b;
      if (i.rev !== undefined && i.rev !== r.rev) {
        // прежняя версия: её текст складывается из её файла — он лежит в хранилище флота под своим хэшем
        const v = await d.first<{ hash: string }>("SELECT hash FROM ver WHERE doc = ? AND rev = ?", r.id, i.rev);
        const old = v ? await pageAt(ctx.env, ctx.fleet, v.hash) : null;
        if (!old) throw new Refusal("no_doc", `версии ${i.rev} у документа ${r.id} нет: последняя — ${r.rev}`);
        // слова секций прежней версии — её собственные: реестр частей хранит только нынешние. Секция, которой в реестре уже нет, — строками её слов
        const then = new Map(old.parts.map((x) => [x.id, x.words]));
        at = { ...b, parts: b.parts.map((p) => (p.doc === r.id && then.has(p.id) ? { ...p, text: then.get(p.id)! } : p)) };
        const gone = (l: string) => l.startsWith(MARK) && !b.parts.some((p) => p.id === l.slice(1)) && then.has(l.slice(1));
        text = { body: old.body.split("\n").map((l) => (gone(l) ? then.get(l.slice(1))! : l)).join("\n"), work: old.work };
        rev = i.rev;
        hash = v!.hash;
      } else text = (await d.first<{ body: string; work: string }>("SELECT body, work FROM doc WHERE id = ?", r.id))!;
      const all = mdOf(at, kinds, { ...r, rev }, text.body, text.work).split("\n");
      // отрезок: с названной строки, сколько названо; текст длиннее предела приходит частью, первая строка входит всегда
      const from = i.from ?? 1, end = Math.min(all.length, i.lines === undefined ? all.length : from - 1 + i.lines);
      let to = from - 1, size = 0;
      while (to < end && (to === from - 1 || size + all[to]!.length + 1 <= ANSWER_MAX)) size += all[to++]!.length + 1;
      // экран опрашивает чтение сам; в историю идёт то, что прочла сессия
      if (!ctx.who.addr.includes("~")) ctx.after(history(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "doc_get", session: ctx.who.addr, data: { project: project.id, doc: r.id, from, ...(i.lines !== undefined ? { lines: i.lines } : {}), total: all.length, cut: to < end, trace: ctx.trace } }));
      // у прежней версии — её файл: по хэшу машина берёт его на диск
      return { doc: { ...entity(b, r), rev, hash }, md: all.slice(from - 1, to).join("\n"), total: all.length, ...(to < end ? { next: to + 1 } : {}) };
    }),

    handle(docLog, async (i, ctx) => {
      const { d } = await open(ctx, i.project);
      type Row = { n: number; at: number; doc: string; part: string | null; who: string; what: LogWhat; text: string; words: string | null; session: string | null; rev: number | null; place: string | null };
      // читаются только строки после названной и только своего документа; номер последней строки — отдельным коротким запросом
      const [rows, last] = await d.batch([
        [`SELECT l.*, d.place FROM log l LEFT JOIN doc d ON d.id = l.doc WHERE l.n > ?${i.doc ? " AND l.doc = ?" : ""} ORDER BY l.at DESC, l.n DESC`, i.after ?? 0, ...(i.doc ? [i.doc] : [])],
        ["SELECT coalesce(max(n), 0) AS n FROM log"],
      ]);
      const all = (rows as unknown as Row[]).filter((e) => i.doc || i.place === undefined || under(i.place, e.place ?? "")).map((e): LogEntry => ({
        id: `log-${e.n}`, at: e.at, doc: e.doc, who: e.who, what: e.what, text: e.text,
        ...(e.part ? { part: e.part } : {}), ...(e.words ? { words: e.words } : {}), ...(e.session ? { session: e.session } : {}), ...(e.rev !== null ? { rev: e.rev } : {}),
      }));
      // новые строки — пока ответ в пределе ответа инструмента; первая входит всегда, остаток называется числом
      let to = 0, size = 0;
      while (to < all.length && (to === 0 || size + JSON.stringify(all[to]).length <= ANSWER_MAX)) size += JSON.stringify(all[to++]).length;
      return { log: all.slice(0, to), line: (last![0] as { n: number }).n, ...(to < all.length ? { more: all.length - to } : {}) };
    }),

    handle(docStore, async (i, ctx) => {
      const sessions = await within(ctx.platform.sessions(ctx.fleet), CALL_MS, "платформа не назвала сессии"), project = sessions.find((s) => s.callsign === i.callsign)?.spec.project;
      if (!project) throw new Refusal("no_project", `сессия ${i.callsign} без проекта: документ кладёт сессия проекта`);
      const def = await dictionary(ctx.env, ctx, ctx.fleet, project), kinds = def.kinds, places = def.places;
      const d = db(ctx.env, ctx.fleet, project);
      await daily(ctx.env, ctx.fleet, project);
      const p = await pageAt(ctx.env, ctx.fleet, i.hash);
      if (!p) throw new Refusal("no_file", `содержимого ${i.hash.slice(0, 12)} в хранилище нет: файл документа не загружен`);
      const head = headOf(p);
      if (!head) throw new Refusal("bad_page", `в шапке файла не хватает полей: нужны <title>, <meta name="description">, <meta name="${HEAD.place}"> и <meta name="${HEAD.kind}">`);
      const kind = kinds.find((k) => k.name === head.kind);
      if (!kind) throw new Refusal("bad_page", `вида ${head.kind} в определении проекта нет: есть ${kinds.map((k) => k.name).join(", ") || "ни одного"}`);
      if (head.place && !places.some((x) => x.path === head.place)) throw new Refusal("bad_page", `места ${head.place} в определении проекта нет: места называет поле places`);

      const b = await book(d), was = b.docs.find((r) => r.id === i.doc), mine = b.parts.filter((x) => x.doc === i.doc);
      // основание — версия, с которой сессия взяла файл: документ с тех пор ушёл вперёд — версия затёрла бы чужую правку
      const last = was?.rev ?? 0;
      if (i.base !== undefined && i.base !== last) throw stale(i.doc, last, i.base);
      const prev = was ? await d.first<{ body: string }>("SELECT body FROM doc WHERE id = ?", was.id) : null;
      // части страницы: имя, занятое частью другого документа, — показ той части, а не своя
      const foreign = (id: string) => b.parts.some((x) => x.id === id && x.doc !== i.doc);
      const own = p.parts.filter((x) => !foreign(x.id)), shows = [...new Set(p.parts.filter((x) => foreign(x.id)).map((x) => x.id))];
      const onPage = new Map<string, PagePart>(own.map((x) => [x.id, x]));
      const held = mine.filter((x) => fixed(x) && !x.whole), whole = mine.find((x) => x.whole && fixed(x));
      // слово в журнал — цитата, которую назвала сессия, если она дословно стоит в сообщении человека; иначе сообщение целиком:
      // сообщение хода — доказательство слова, а рядом с цитатой в нём бывают указания, которые к слову не относятся
      const one = (s: string) => s.replace(/\s+/g, " ").trim(), quote = one(i.words ?? "").replace(/^[«"“„]+|[»"”]+$/g, "");
      // слово сказано другой сессии: доказательство — запись её разговора в истории флота; кто и что сказал — из записи, а не из вызова
      const cited = i.word ? await wordAt(ctx, sessions, project!, i.word, FIXED_HINT) : null;
      const spoke = cited ?? i.said;
      const said = spoke ? { who: spoke.who, words: quote && one(spoke.words).includes(quote) ? quote : spoke.words } : undefined;
      const by = i.callsign, now = Date.now(), rev = last + 1;
      if (i.yes?.length && !said) throw new Refusal("no_word", "поле yes закрепляет предложения словом человека: нужна пометка word и его сообщение в идущем ходе");
      const lost = held.filter((x) => !onPage.has(x.id)), changed = held.filter((x) => onPage.has(x.id) && !same(onPage.get(x.id)!.words, x.text));
      // текст страницы без мест частей: по нему видно, тронуты ли слова документа, закреплённого целиком
      const plain = (body: string) => body.split("\n").filter((l) => !l.startsWith(MARK)).join("\n");
      const moved = !!whole && !!prev && plain(prev.body) !== plain(p.body);
      if (!said) {
        // замок: закреплённое меняет только слово человека
        if (moved) throw new Refusal("whole", `документ ${i.doc} закреплён целиком: слова его страницы менять нельзя, рабочий текст — можно`);
        if (lost.length) throw new Refusal("fixed_missing", `на странице нет закреплённой секции: ${lost.map((x) => `${x.id} — «${titleOf(x.text)}»`).join("; ")}. Верни секцию с data-part или предложи замену: новую секцию с data-instead`);
        if (changed.length) throw new Refusal("fixed_changed", `текст закреплённой секции на странице изменён: ${changed.map((x) => `${x.id} — «${titleOf(x.text)}»`).join("; ")}. Верни текст (он в doc_get) или предложи замену: новую секцию с data-instead="${changed[0]!.id}"`);
      }
      for (const x of own) if (x.instead && !held.some((h) => h.id === x.instead)) throw new Refusal("bad_page", `закреплённой части ${x.instead} в документе ${i.doc} нет: data-instead называет часть, которую предложение заменит`);
      for (const x of own) if (!x.words) throw new Refusal("bad_page", `у части ${x.id} нет текста: секции с data-part нужны заголовок и содержимое`);

      // разговор, где сказано слово: у слова, сказанного другой сессии, — её позывной
      const session = i.word ? i.word.session : kindOf(by) === "session" ? by : null;
      const born = own.filter((x) => !mine.some((m) => m.id === x.id)), again = own.filter((x) => mine.some((m) => m.id === x.id && m.state === "ask"));
      // часть — секция страницы: новая часть на простом элементе не принимается; прежние такие части живут, пока их не перенесут
      const loose = born.filter((x) => !x.block);
      if (loose.length) throw new Refusal("bad_page", `часть — секция страницы: data-part ставится на блок с data-block, id и заголовком, а не на отдельный элемент (${loose.map((x) => x.id).join(", ")}). Человек закрепляет секцию целиком`);
      const ops: Op[] = [], fix: Array<{ id: string; doc: string; text: string; held?: Held | null }> = [];
      // новый документ начинается с чистого листа: строки под его именем — от убранного документа с тем же именем — уходят,
      // а новая часть вытесняет одноимённую часть документа, которого нет
      if (!was) ops.push(["DELETE FROM parts WHERE doc = ?", i.doc], ["DELETE FROM log WHERE doc = ?", i.doc], ["DELETE FROM ver WHERE doc = ?", i.doc]);
      for (const x of own.filter((o) => !mine.some((m) => m.id === o.id))) ops.push(["DELETE FROM parts WHERE id = ? AND doc NOT IN (SELECT id FROM doc)", x.id]);
      // предложения, которых на странице больше нет, сняты
      for (const x of mine.filter((m) => m.state === "ask" && !onPage.has(m.id))) ops.push(["DELETE FROM parts WHERE id = ?", x.id]);
      // предложение с новыми словами — снова строка журнала: её читают подписчики и по ней задаются вопросы проверки
      const reworded = again.filter((x) => !same(x.words, mine.find((m) => m.id === x.id)!.text));
      for (const x of again) ops.push(["UPDATE parts SET text = ?, held = ?, instead = ? WHERE id = ?", x.words, x.held ?? null, x.instead ?? null, x.id]);
      for (const x of reworded) ops.push(line(now, { doc: i.doc, part: x.id, who: by, what: "offer", text: titleOf(x.words), words: i.words, session, rev }));
      if (said) {
        // слово человека из сообщения, взятого в ход: новые части закреплены, изменённые слова заменяют прежние, часть без элемента снята
        for (const x of born) {
          ops.push(["INSERT INTO parts (id, doc, text, state, held, whole, who, at, words, session) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)", x.id, i.doc, x.words, fresh(x.held), x.held ?? null, said.who, now, said.words, session],
            line(now, { doc: i.doc, part: x.id, who: said.who, what: "yes", text: titleOf(x.words), words: said.words, session, rev }));
          fix.push({ id: x.id, doc: i.doc, text: x.words, held: x.held });
          const old = x.instead ? held.find((h) => h.id === x.instead) : undefined;
          if (old) ops.push(["DELETE FROM parts WHERE id = ?", old.id], ["DELETE FROM refs WHERE part = ?", old.id], line(now, { doc: i.doc, part: old.id, who: said.who, what: "drop", text: titleOf(old.text), words: said.words, session, rev }));
        }
        for (const x of changed) {
          const next = onPage.get(x.id)!;
          ops.push(["UPDATE parts SET text = ?, state = ?, held = ?, who = ?, at = ?, words = ?, session = ?, note = NULL WHERE id = ?", next.words, fresh(next.held ?? x.held), next.held ?? x.held, said.who, now, said.words, session, x.id],
            line(now, { doc: i.doc, part: x.id, who: said.who, what: "yes", text: titleOf(next.words), words: said.words, session, rev }));
          fix.push({ id: x.id, doc: i.doc, text: next.words, held: next.held ?? x.held });
        }
        // предложения, которые человек закрепил своим словом: их называет поле yes
        for (const id of i.yes ?? []) {
          const x = again.find((a) => a.id === id);
          if (!x) { if (born.some((n) => n.id === id)) continue; throw new Refusal("no_part", `предложения ${id} на странице документа ${i.doc} нет: yes называет части, которые ждут слова`); }
          ops.push(["UPDATE parts SET state = ?, who = ?, at = ?, words = ?, session = ? WHERE id = ?", fresh(x.held), said.who, now, said.words, session, x.id],
            line(now, { doc: i.doc, part: x.id, who: said.who, what: "yes", text: titleOf(x.words), words: said.words, session, rev }));
          fix.push({ id: x.id, doc: i.doc, text: x.words, held: x.held });
          const old = x.instead ? held.find((h) => h.id === x.instead) : undefined;
          if (old) ops.push(["DELETE FROM parts WHERE id = ?", old.id], ["DELETE FROM refs WHERE part = ?", old.id], line(now, { doc: i.doc, part: old.id, who: said.who, what: "drop", text: titleOf(old.text), words: said.words, session, rev }));
        }
        // часть, которую в этой же версии заменили, уже снята заменой
        for (const x of lost.filter((l) => !born.some((n) => n.instead === l.id))) ops.push(["DELETE FROM parts WHERE id = ?", x.id], ["DELETE FROM refs WHERE part = ?", x.id], line(now, { doc: i.doc, part: x.id, who: said.who, what: "drop", text: titleOf(x.text), words: said.words, session, rev }));
        if (moved) ops.push(line(now, { doc: i.doc, part: whole!.id, who: said.who, what: "yes", text: "Документ целиком: слова страницы изменены", words: said.words, session, rev }));
      } else {
        for (const x of born) ops.push(
          ["INSERT INTO parts (id, doc, text, state, held, whole, instead, who, at, words, session) VALUES (?, ?, ?, 'ask', ?, 0, ?, ?, ?, ?, ?)", x.id, i.doc, x.words, x.held ?? null, x.instead ?? null, by, now, i.words ?? null, session],
          line(now, { doc: i.doc, part: x.id, who: by, what: "offer", text: titleOf(x.words), words: i.words, session, rev }));
      }

      // связи: части других документов, которые страница показывает, и документы, места и код, на которые она ссылается
      const page = `${i.doc}.html`, pages = new Map(b.docs.map((r) => [r.page, r.id]));
      const to = [...new Set([...p.to.filter((x) => /^(page|at|repo)\//.test(x)).map((x) => x.replace(/\/+$/, "")), ...p.href.flatMap((h) => { const f = linked(page, h), id = f ? pages.get(f) : undefined; return id && id !== i.doc ? [`page/${id}`] : []; })])];
      const tags = (p.meta.keywords ?? "").split(",").map((x) => x.trim()).filter(Boolean), dict = new Set(def.tags.map((t) => t.name));
      // что после этой версии ждёт слова человека: новое без его слова и прежние предложения, которые он этим словом не закрепил
      const asks = (said ? again.filter((x) => !(i.yes ?? []).includes(x.id)) : [...born, ...again]).map((x) => x.id);
      // версия тронула ждущее слова: среди ждущих есть новая секция или секция с новыми словами — это читают правила-проверки с asks
      const asked = asks.some((id) => born.some((x) => x.id === id) || reworded.some((x) => x.id === id));
      const notes = notesOf(p, {
        must: kind.must ?? [],
        known: (dest) => (dest.startsWith("page/") ? dest.slice(5) === i.doc || b.docs.some((r) => r.id === dest.slice(5)) : dest === "at/" || places.some((x) => x.path === dest.slice(3))),
        otherFixed: b.parts.filter((x) => fixed(x) && !x.whole && x.doc !== i.doc).map((x) => ({ id: x.id, doc: x.doc, text: x.text })),
        reasonless: !said && !i.words ? born.map((x) => x.id) : [],
        asks,
        line: docLine({ id: i.doc, title: head.title, about: head.about }),
        strange: tags.filter((t) => !dict.has(t)),
      });
      // очередь на слово — по силам человека (дизайн «Карточка на слово человека»): версия, которая сама добавила ждущую секцию
      // сверх предела, узнаёт об этом; предел — сколько секций человек закрепил за неделю, но не меньше QUEUE_MIN. Это свойство
      // проекта, а не документа: замечание идёт в ответ записи, в замечаниях версии его нет
      const queue: Note[] = [];
      const added = said ? [] : born;
      if (added.length) {
        const waits = b.parts.filter((x) => x.state === "ask" && x.doc !== i.doc).length + asks.length;
        const { done, max } = await limit(d, now);
        if (waits > max) queue.push({ sign: "очередь", text: `слова человека в проекте ждут ${waits} секций при пределе ${max} (за ${QUEUE_DAYS} дней он закрепил ${done}): столько он не разберёт. На слово неси цель и границы — то, что решает он; из новых секций этой версии (${added.map((x) => `«${titleOf(x.words)}»`).join(", ")}) оставь рабочими остальные: сними с них data-part` });
      }
      const made = p.meta[HEAD.from] && p.meta[HEAD.by] ? { from: p.meta[HEAD.from]!, by: p.meta[HEAD.by]!, ...(p.meta[HEAD.commit] ? { commit: p.meta[HEAD.commit] } : {}) } : null;
      const state = (["ok", "bad", "ask", "work", "none"] as const).find((x) => x === p.meta[HEAD.state]) ?? "ok";
      const quality = p.meta[HEAD.quality] !== undefined && p.meta[HEAD.quality] !== "" ? Number(p.meta[HEAD.quality]) : null;
      ops.push(
        [
          // новый документ встаёт строкой, которой ещё нет: вторая запись того же нового документа пачку не пройдёт
          "INSERT INTO doc (id, place, kind, title, about, tags, state, quality, page, at, note, made, rev, notes, hash, body, work) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)" +
            (was ? " ON CONFLICT (id) DO UPDATE SET place = ?2, kind = ?3, title = ?4, about = ?5, tags = ?6, state = ?7, quality = ?8, page = ?9, at = ?10, note = ?11, made = ?12, rev = ?13, notes = ?14, hash = ?15, body = ?16, work = ?17" : ""),
          i.doc, head.place, head.kind, head.title, head.about, tags.length ? JSON.stringify(tags) : null, state, Number.isFinite(quality) ? quality : null, page, now, p.meta[HEAD.note] || null,
          made ? JSON.stringify(made) : null, rev, notes.length ? JSON.stringify(notes) : null, i.hash, p.body, p.work,
        ],
        ["INSERT INTO ver (doc, rev, at, hash) VALUES (?, ?, ?, ?)", i.doc, rev, now, i.hash],
        ["DELETE FROM refs WHERE src = ?", i.doc],
        ...shows.map((id): Op => ["INSERT INTO refs (src, part) VALUES (?, ?)", i.doc, id]),
        ...to.map((dest): Op => ["INSERT INTO refs (src, dest) VALUES (?, ?)", i.doc, dest]),
        line(now, { doc: i.doc, who: by, what: "drew", text: i.why, words: said?.words ?? i.words, session, rev }),
      );
      // версию принимает реестр: номер версии у документа один, пачка — всё или ничего. Не прошла, а документ за время записи
      // ушёл вперёд — с того же основания успела другая запись: отказ тем же словом, что по названному основанию
      try {
        await d.batch(ops);
      } catch (e) {
        const ahead = (await d.first<{ rev: number }>("SELECT rev FROM doc WHERE id = ?", i.doc))?.rev ?? 0;
        if (ahead === last) throw e;
        throw stale(i.doc, ahead);
      }
      // страница встаёт на адрес после записи реестра: на адресе — файл принятой версии, отказ записи его не трогает
      await placePage(ctx.env, ctx.fleet, { name: docsSite(project), project, path: page, hash: i.hash, size: i.size, by });
      const ticket = await converge(ctx, project, d, fix);
      await told(ctx, project);
      // «документ положен» — событие работы автора: система проекта даёт версию проверяющим — тикетом проверки или побудкой роли
      await worked(ctx.env, outside(ctx), ctx.fleet, { project, when: "doc", author: by, key: i.doc, kind: head.kind, asks: asked, text: `Документ ${i.doc}, версия ${rev}: doc_get {"doc":"${i.doc}"}.`, trace: ctx.trace });
      ctx.log.info("документ положен", { project, doc: i.doc, rev, by, parts: own.length, notes: notes.length, ...(said ? { word: said.who, fixed: fix.length } : {}), ...(ticket ? { ticket } : {}), ...(was ? {} : { why: "новый" }) });
      return { rev, notes: [...notes, ...queue] };
    }),

    handle(docSession, async (i, ctx) => {
      const { project, tags: dict, kinds, places, d } = await open(ctx, i.project);
      const b = await book(d), known = new Set(dict.map((t) => t.name));
      const mine = (i.tags ?? []).filter((t) => known.has(t)), unknown = (i.tags ?? []).filter((t) => !known.has(t));
      const tagsOf = (r: DocRow) => (r.tags ? (JSON.parse(r.tags) as string[]) : []), kindOfDoc = (r: DocRow) => kinds.find((k) => k.name === r.kind);
      // кто положил последнюю версию документа: по автору компьютер сессии не шлёт сессии её собственные изменения
      const by = new Map((await d.all<{ doc: string; who: string }>("SELECT doc, who FROM log WHERE what = 'drew' ORDER BY n")).map((x) => [x.doc, x.who]));
      // закреплённое документов корня действует на весь проект — его получает любая сессия; остальное — по тегу сессии
      const prompt = b.docs.flatMap((r): DocsFixed[] => {
        const k = kindOfDoc(r), tag = r.place === "" ? undefined : tagsOf(r).find((t) => mine.includes(t));
        if (k?.many || k?.skill || (r.place !== "" && !tag)) return [];
        return b.parts.filter((p) => p.doc === r.id && fixed(p) && !p.whole).map((p) => ({ doc: r.id, part: p.id, title: titleOf(p.text), place: r.place, ...(tag ? { tag } : {}), at: p.at, text: restOf(p.text).join("\n"), ...(p.state === "bad" ? { state: p.state, ...(p.note ? { note: p.note } : {}) } : {}) }));
      });
      // скилы — документы вида с пометкой skill: текст скила — текст документа для агента
      const made = b.docs.filter((r) => kindOfDoc(r)?.skill);
      const texts = new Map(made.length ? (await d.all<{ id: string; body: string; work: string }>("SELECT id, body, work FROM doc WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(made.map((r) => r.id)))).map((x) => [x.id, x]) : []);
      const skills = made.map((r): DocsSkill => ({ doc: r.id, about: r.about, rev: r.rev, by: by.get(r.id) ?? "", text: mdOf(b, kinds, r, texts.get(r.id)!.body, texts.get(r.id)!.work) }));
      // индекс — указатель: документы тегов сессии и тегов, которым устав поставил «в индекс»; вид «сотнями», скилы и
      // одноразовые без частей в него не идут — они находятся оглавлением места и поиском
      const common = new Set(dict.filter((t) => t.index).map((t) => t.name));
      const listed = (r: DocRow) => { const k = kindOfDoc(r); return !k?.many && !k?.skill && (!k?.once || b.parts.some((p) => p.doc === r.id)) && tagsOf(r).some((t) => mine.includes(t) || common.has(t)); };
      const index: DocsLine[] = [];
      for (const place of ["", ...places.map((g) => g.path)]) {
        const here = b.docs.filter((r) => r.place === place && listed(r)), g = places.find((x) => x.path === place);
        if (!here.length) continue;
        index.push({ text: g ? `## ${g.title} (at/${g.path})${g.about ? ` — ${g.about}` : ""}` : "## Корень проекта (at/)" }, ...here.map((r): DocsLine => ({ text: docLine(r), doc: r.id, rev: r.rev, by: by.get(r.id) ?? "" })));
      }
      if (index.length) index.unshift({ text: `# Документы проекта «${project.name}»\nИндекс: где что лежит и что несёт. Текст документа — doc_get, оглавление места — doc_list {place}.` });
      return { prompt, skills, index, unknown };
    }),

    handle(docRemove, async (i, ctx) => {
      const { project, d } = await open(ctx, i.project);
      const [was, held] = await d.batch([["SELECT title FROM doc WHERE id = ?", i.doc], ["SELECT id, state FROM parts WHERE doc = ?", i.doc]]);
      if (!was![0]) throw new Refusal("no_doc", `документа ${i.doc} нет`);
      if ((held as unknown as { id: string; state: PartState }[]).some(fixed)) throw new Refusal("has_fixed", `в документе ${i.doc} есть закреплённое: снять его может только человек`);
      await d.batch([
        ["DELETE FROM doc WHERE id = ?", i.doc], ["DELETE FROM parts WHERE doc = ?", i.doc], ["DELETE FROM refs WHERE src = ?", i.doc],
        // убран — тоже изменение реестра: строка журнала, по её номеру экран и сессии узнают о новом
        line(Date.now(), { doc: i.doc, who: ctx.who.addr, what: "gone", text: `убран: «${(was![0] as { title: string }).title}»` }),
      ]);
      await dropPage(ctx.env, ctx.fleet, docsSite(project.id), `${i.doc}.html`);
      ctx.log.info("документ убран", { project: project.id, doc: i.doc, by: ctx.who.addr });
      await told(ctx, project.id);
      return {};
    }),

    handle(docCheck, async (i, ctx) => {
      const { project, d } = await open(ctx, i.project);
      const p = await d.first<PartRow>("SELECT * FROM parts WHERE id = ?", i.part);
      if (!p || !fixed(p)) throw new Refusal("no_part", await whyNoPart(d, i.part, p));
      const now = Date.now();
      await d.batch([
        ["UPDATE parts SET state = ?, note = ? WHERE id = ?", i.state, i.note ?? null, p.id],
        line(now, { doc: p.doc, part: p.id, who: ctx.who.addr, what: "check", text: `${PART_WORD[i.state]}${i.note ? `: ${i.note}` : ""}` }),
      ]);
      // новый исход «нарушена» — работа посту правила fixed: он решает, чинить код или нести человеку замену секции; тот же
      // исход с той же заметкой (суточная проверка, вторая сессия) события не повторяет
      if (i.state === "bad" && (p.state !== "bad" || (p.note ?? "") !== (i.note ?? ""))) await converge(ctx, project.id, d, [{ id: p.id, doc: p.doc, text: p.text, broken: i.note ?? "" }]);
      // исход проверки — тоже новость: нарушенную часть подписанные сессии узнают заметкой
      await told(ctx, project.id);
      return {};
    }),

    handle(docSay, async (i, ctx) => {
      if (kindOf(ctx.who.addr) !== "device") throw new Refusal("no_word", "закрепляет и снимает человек: со своего устройства — у секции страницы, а через сессию — сообщением ей (она положит документ по слову)");
      const { project, d } = await open(ctx, i.project);
      const b = await book(d), now = Date.now(), who = ctx.who.person, ops: Op[] = [], fix: PartRow[] = [];
      const noted = (p: Pick<PartRow, "id" | "doc" | "text" | "whole" | "words" | "session">, what: "yes" | "drop") => line(now, { doc: p.doc, part: p.id, who, what, text: p.whole ? "Документ целиком" : titleOf(p.text), words: p.words, session: p.session });
      const gone = (p: PartRow) => ops.push(["DELETE FROM parts WHERE id = ?", p.id], ["DELETE FROM refs WHERE part = ?", p.id]);
      for (const s of i.says) {
        const p = s.part ? b.parts.find((x) => x.id === s.part) : b.parts.find((x) => x.doc === s.doc && x.whole);
        if (s.part && !p) throw new Refusal("no_part", `части ${s.part} у проекта ${project.id} нет`);
        if (!p) {
          // документ целиком: «да» делает его источником — слова его страницы агент не меняет
          const r = b.docs.find((x) => x.id === s.doc);
          if (!r || s.word !== "yes") throw new Refusal("no_doc", `документа ${String(s.doc)} у проекта ${project.id} нет`);
          const whole = { id: `whole-${r.id}`, doc: r.id, text: "Документ закреплён целиком", whole: 1, words: null, session: null };
          ops.push(["INSERT INTO parts (id, doc, text, state, whole, who, at) VALUES (?, ?, ?, 'ok', 1, ?, ?)", whole.id, whole.doc, whole.text, who, now], noted(whole, "yes"));
        } else if (s.word === "drop") {
          // «снять» снимает замок — секция снова рабочая; предложение не снимают: его возвращают автору комментарием
          if (p.state === "ask") throw new Refusal("no_part", `часть ${p.id} не закреплена: снять можно закреплённое, а предложение человек возвращает комментарием к секции`);
          gone(p);
          ops.push(noted(p, "drop"));
        } else if (p.state === "ask") {
          // закреплённое и есть источник: слово человека, слова, с которых часть началась, и разговор
          ops.push(["UPDATE parts SET state = ?, who = ?, at = ?, instead = NULL WHERE id = ?", p.whole ? "ok" : fresh(p.held), who, now, p.id], noted(p, "yes"));
          const old = p.instead ? b.parts.find((x) => x.id === p.instead) : undefined;
          if (old) (gone(old), ops.push(noted(old, "drop")));
          if (!p.whole) fix.push(p);
        }
      }
      await d.batch(ops);
      const ticket = await converge(ctx, project.id, d, fix);
      await told(ctx, project.id);
      ctx.log.info("слово человека о документах", { project: project.id, who, says: i.says.length, fixed: fix.length, ...(ticket ? { ticket } : {}) });
      return { ...(ticket ? { ticket } : {}) };
    }),
  ],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Страница сайта спрашивает свои части: POST /_sb/parts {ids, page} на адресе сайта. В ответе то, что нужно выноске части, — её
 *  имя и текст, состояние, что видит проверка и имя её документа; own — документ самой страницы. Адрес не сайта или другой
 *  путь — null: запрос идёт дальше. */
export async function page(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname !== "/_sb/parts" || req.method !== "POST") return null;
  const at = await siteAt(req, env);
  if (!at?.site) return null;
  const s = at.site, raw = await req.text();
  let q: { ids?: unknown; page?: unknown };
  try {
    if (raw.length > MAX_FRAME) throw new Error("запрос больше предела");
    q = JSON.parse(raw || "{}") as typeof q;
  } catch (e) {
    log.with({ module: NAME, fleet: s.fleet }).warn("отказ странице", { site: s.name, why: String(e) });
    return json({ error: "bad_input", why: "тело запроса — не JSON в пределе кадра" }, 400);
  }
  const ids = Array.isArray(q.ids) ? q.ids.filter((x): x is string => typeof x === "string") : [];
  // сайт без проекта документов не держит
  if (!s.project) return json({ rows: [], own: null });
  const d = db(env, s.fleet, s.project), b = await book(d);
  const own = b.docs.find((r) => r.page === q.page);
  const rows = b.parts.filter((p) => ids.includes(p.id)).map((p) => ({ ...part(b, p), docTitle: docTitle(b, p.doc) }));
  return json({ rows, own: own?.id ?? null });
}

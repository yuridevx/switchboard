// Документы проекта и закреплённое в них. Документ — один файл страницы: его читает человек, а текст для агента служба складывает
// из того же файла сама (page.ts). Часть документа закреплена (её меняет только слово человека) или предложена (ждёт слова);
// всё остальное в файле — рабочее. Замок держит служба: версия, в которой элемента закреплённой части нет или её слова изменены,
// не принимается. Слово человека приходит двумя путями: с его устройства («да», «нет», «снять») и вместе с версией, которую сессия
// кладёт в ходе, куда взято его сообщение, — тогда изменения закреплённого в этой версии и есть его слово. Закреплённое, к которому
// жизнь ещё надо свести, уходит фабрике событием правила входа fixed; исход проверки пишет тот, кто часть держит.
// Записи — объект на проект: документы с текстом последней версии, части, связи, журнал, версии (номер и хэш файла) и отклонённые
// предложения. Виды документов и места называет устав фабрики. Страница документа стоит на адресе проекта у службы сайтов: его
// заводит эта служба, устав его не называет.
import {
  ANSWER_MAX, BRIEF_MAX, CALL_MS, docsChanged, docsSite, type Entity, fixed, type Found, HEAD, type Held, HELD_WORD, kindOf, type KindDef, type LogEntry, type LogWhat, MACHINE_RULES, MAX_FRAME, type Note, type Part, PART_WORD, type PartState,
  type PlaceDef, type Ref, Refusal, type Say, SAY_WORD, under, within,
} from "@sb/protocol";
import { log, type Ctx, type Env, type Module, type Outside } from "../../env.ts";
import { type Db, type Op, records } from "../../records.ts";
import { line as history } from "../analytics/contract.ts";
import { definition, event, projectFor } from "../factory/contract.ts";
import { read } from "../files/contract.ts";
import { dropPage, placePage, siteAt } from "../sites/contract.ts";
import { headOf, MARK, notesOf, type Page, type PagePart, readPage, same } from "./page.ts";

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
  "CREATE TABLE IF NOT EXISTS gone (id TEXT PRIMARY KEY)",
];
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
  id: p.id, doc: p.doc, place: b.docs.find((r) => r.id === p.doc)?.place ?? "", text: p.text, state: p.state,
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
  if (p.state === "ask") return `🟡 **${p.text}** — предложено: ${p.who}, ждёт слова человека${other}`;
  return `🔒 **${p.text}** — ${PART_WORD[p.state]}${p.held ? `, ${HELD_WORD[p.held]}` : ""}${p.note && p.state !== "ok" ? `: ${p.note}` : ""}${other}\n  откуда: ${from}`;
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
    ...b.refs.filter((x) => x.part && mine.some((p) => p.id === x.part) && x.src !== r.id).map((x) => `часть «${mine.find((p) => p.id === x.part)!.text}» показана в «${docTitle(b, x.src)}» (page/${x.src})`),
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

/** Оглавление места для агента — то, что сессия получает в память на старте работы: что здесь действует (своё и сверху) —
 *  дословно; что ждёт слова; документы места — по строке, из имени и описания; места внутри — со всем закреплённым в них, тоже
 *  дословно. Отбор — по виду из устава: вид, которого сотни (many), — числом; одноразовый (once) — строкой, только пока в документе
 *  есть закреплённое или предложение; остальные — всегда. Что не вошло, названо числом. */
function indexOf(b: Book, kinds: KindDef[], places: PlaceDef[], name: string, at: string): string {
  const kindOfDoc = (r: DocRow) => kinds.find((k) => k.name === r.kind), placeOf = (p: PartRow) => b.docs.find((r) => r.id === p.doc)?.place ?? "";
  const titleOf = (place: string) => (place ? places.find((p) => p.path === place)?.title ?? place : name);
  const bound = (r: DocRow) => b.parts.some((p) => p.doc === r.id);
  const few = b.docs.filter((r) => r.place === at && !kindOfDoc(r)?.many), listed = few.filter((r) => !kindOfDoc(r)?.once || bound(r));
  const act = b.parts.filter((p) => fixed(p) && !p.whole && under(placeOf(p), at));
  const asks = b.parts.filter((p) => p.state === "ask" && placeOf(p) === at && !kinds.find((k) => k.name === b.docs.find((r) => r.id === p.doc)?.kind)?.many);
  const here = places.find((p) => p.path === at);
  const marks = (r: DocRow) => { const mine = b.parts.filter((p) => p.doc === r.id); return `${mine.some(fixed) ? " 🔒" : ""}${mine.some((p) => p.state === "ask") ? " 🟡" : ""}`; };
  const mass = kinds.filter((k) => k.many).flatMap((k) => { const mine = b.docs.filter((r) => r.kind === k.name && under(at, r.place)), off = mine.filter((r) => r.state === "bad").length; return mine.length ? [`- ${k.title}: ${mine.length}${off ? `, ${k.states?.bad ?? "не в порядке"} — ${off}` : ""}${k.about ? ` — ${k.about.charAt(0).toLowerCase()}${k.about.slice(1)}` : ""}`] : []; });
  const said = (p: PartRow) => `🔒 ${p.text} — ${PART_WORD[p.state]}; документ «${docTitle(b, p.doc)}» (page/${p.doc})`;
  // места внутри: прямые — всегда, глубже — те, где есть закреплённое; под местом — закреплённое в нём, дословно
  const inside = (parent: string, level: number): string[] => places.filter((g) => g.path.startsWith(parent ? `${parent}/` : "") && !g.path.slice(parent ? parent.length + 1 : 0).includes("/")).flatMap((g) => {
    const own = b.parts.filter((p) => fixed(p) && !p.whole && placeOf(p) === g.path), deep = inside(g.path, level + 1);
    if (level && !own.length && !deep.length) return [];
    const pad = "  ".repeat(level);
    return [`${pad}- ${g.title} (at/${g.path})${g.about ? ` — ${g.about}` : ""}`, ...own.map((p) => `${pad}  ${said(p)}`), ...deep];
  });
  const kids = inside(at, 0), left = few.length - listed.length;
  return [
    `# ${titleOf(at)}${here?.about ? `\n${here.about}` : ""}`,
    ...(act.length ? [`## Действует здесь\n${act.map((p) => `${said(p)}${placeOf(p) !== at ? `, сверху: ${titleOf(placeOf(p))}` : ""}`).join("\n")}`] : []),
    ...(asks.length ? [`## Ждёт слова\n${asks.map((p) => `🟡 ${p.text} — документ «${docTitle(b, p.doc)}» (page/${p.doc})`).join("\n")}`] : []),
    ...(listed.length || mass.length || left ? [`## Документы\n${[...listed.map((r) => `- **${r.title}** (page/${r.id}) — ${kindWord(kinds, r.kind)}: ${r.about}${marks(r)}`), ...mass, ...(left ? [`- вне оглавления: ${left} — одноразовые без закреплённого; найти: doc_list {place: "${at}"}`] : [])].join("\n")}`] : []),
    ...(kids.length ? [`## Внутри\n${kids.join("\n")}`] : []),
  ].join("\n\n");
}

/** Подписка покрывает документ: сам документ («page/имя») или место, в котором он лежит («at/путь» и ниже; «at/» — весь проект). */
const watched = (watch: string[], doc: string, place: string) => watch.some((w) => (w.startsWith("page/") ? w.slice(5) === doc : under(w.slice(3), place)));

/** Оглавление проекта для контекста сессии — страницами не длиннее предела добавки. Дословно, с местом действия и словами
 *  человека, — закреплённое, которое касается сессии: документов видов «всем», корня проекта и мест из её подписок (самого
 *  места, мест ниже и выше него). Остальные места — строкой с числами: их оглавление сессия берёт сама. */
function briefOf(b: Book, kinds: KindDef[], places: PlaceDef[], name: string, watch: string[]): string[] {
  const docOf = (p: PartRow) => b.docs.find((r) => r.id === p.doc)!;
  const titleOf = (place: string) => (place ? places.find((g) => g.path === place)?.title ?? place : "весь проект");
  const all = new Set(kinds.filter((k) => k.all).map((k) => k.name));
  const near = (place: string) => watch.some((w) => w.startsWith("at/") && (under(w.slice(3), place) || under(place, w.slice(3))));
  const mine = (p: PartRow) => { const r = docOf(p); return all.has(r.kind) || r.place === "" || near(r.place) || watch.includes(`page/${r.id}`); };
  const held = b.parts.filter((p) => fixed(p) && !p.whole);
  // слова человека в строке оглавления — одной строкой и началом: сообщение целиком лежит в журнале документа
  const brief = (words: string) => { const one = words.replace(/\s+/g, " ").trim(); return one.length > 200 ? `${one.slice(0, 200)}…` : one; };
  const said = (p: PartRow) => `🔒 ${p.text} — действует: ${titleOf(docOf(p).place)}${docOf(p).place ? " и ниже" : ""}; ${PART_WORD[p.state]}; сказал ${p.who}, ${day(p.at)}${p.words ? `: «${brief(p.words)}»` : ""} (page/${p.doc})`;
  const blocks: string[] = [
    `# Документы проекта «${name}»\nОглавление на этот момент. Что изменится после него, придёт заметкой; оглавление любого места — doc_list {place}.`,
  ];
  const own = held.filter(mine);
  if (own.length) blocks.push("## Закреплено", ...own.map(said));
  const asks = b.parts.filter((p) => p.state === "ask" && mine(p));
  if (asks.length) blocks.push("## Ждёт слова человека", ...asks.map((p) => `🟡 ${p.text} (page/${p.doc})`));
  const tops = ["", ...places.filter((g) => !g.path.includes("/")).map((g) => g.path)];
  const rows = tops.flatMap((path) => {
    const inside = (place: string) => (path ? under(path, place) : place === "");
    const docs = b.docs.filter((r) => inside(r.place)).length;
    if (!docs) return [];
    const fix = held.filter((p) => inside(docOf(p).place)).length, ask = b.parts.filter((p) => p.state === "ask" && inside(docOf(p).place)).length;
    return [`- ${path ? `${titleOf(path)} (at/${path})` : "Корень проекта (at/)"}: документов ${docs}, закреплено ${fix}, ждёт слова ${ask}`];
  });
  if (rows.length) blocks.push("## Места", ...rows);
  blocks.push(`## Подписки\n${watch.length ? watch.join(", ") : "нет"}${all.size ? `\nвсем без подписки — виды: ${kinds.filter((k) => k.all).map((k) => k.title).join(", ")}` : ""}`);
  // страницы набираются из блоков подряд; блок длиннее страницы режется по пределу
  const pages: string[] = [];
  let page = "";
  for (const raw of blocks) for (let block = raw; block; block = block.slice(BRIEF_MAX)) {
    const piece = block.slice(0, BRIEF_MAX);
    if (page && page.length + 1 + piece.length > BRIEF_MAX) { pages.push(page); page = ""; }
    page = page ? `${page}\n${piece}` : piece;
  }
  pages.push(page);
  return pages;
}

/** Путь файла сайта, на который ведёт ссылка страницы; ссылка наружу или якорь — null. */
function linked(page: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(href)) return null;
  const path = new URL(href, `https://site/${page}`).pathname.slice(1);
  return path === "" || path.endsWith("/") ? `${path}index.html` : path;
}

/** Проект запроса, его устав и записи. */
async function open(ctx: Ctx, named?: string) {
  const project = await projectFor(ctx, named);
  const def = await definition(ctx.env, ctx.fleet, project.id);
  return { project, def, kinds: def?.kinds ?? [], places: def?.places ?? [], d: db(ctx.env, ctx.fleet, project.id) };
}

const outside = (ctx: Ctx): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });
/** Сигнал компьютерам сессий: в документах проекта есть новое. Данных не несёт — что именно, они спросят журналом. */
const told = (ctx: Ctx, project: string) => ctx.platform.broadcast(ctx.fleet, { type: "changed", what: docsChanged(project), trace: ctx.trace }, "host");
/** Номер последней строки журнала проекта. */
const lineOf = async (d: Db) => (await d.first<{ n: number | null }>("SELECT max(n) AS n FROM log"))?.n ?? 0;
const line = (at: number, e: { doc: string; part?: string; who: string; what: LogWhat; text: string; words?: string | null; session?: string | null; rev?: number }): Op =>
  ["INSERT INTO log (at, doc, part, who, what, text, words, session, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", at, e.doc, e.part ?? null, e.who, e.what, e.text, e.words ?? null, e.session ?? null, e.rev ?? null];
/** Состояние только что закреплённой части: с проверкой — сводится до первого её исхода, без проверки — на слове. */
const fresh = (held: Held | null | undefined): PartState => (held ? "work" : "none");

/** Закреплённое, к которому жизнь ещё надо свести или которому нужна проверка, — событие правила устава fixed: кто сводит и к
 *  какому сроку — у правила; открытый тикет правила копит такие события. Правила нет — тикета нет. */
async function converge(ctx: Ctx, project: string, d: Db, fix: Array<{ id: string; doc: string; text: string; held?: Held | null }>): Promise<string | undefined> {
  if (!fix.length) return undefined;
  try {
    const { id } = await event(ctx.env, outside(ctx), ctx.fleet, { project, rule: MACHINE_RULES.fixed, source: "name", by: FROM, trace: ctx.trace, text: fix.map((p, n) => `${n + 1}. ${p.text}${p.held ? "" : " — написать проверку"} (документ page/${p.doc}, часть ${p.id})`).join("\n") });
    await d.run(`UPDATE parts SET ticket = ? WHERE id IN (${fix.map(() => "?").join(",")})`, id, ...fix.map((p) => p.id));
    return id;
  } catch (e) {
    if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
    ctx.log.info("закреплено без тикета: правила fixed в уставе нет", { project, parts: fix.map((p) => p.id) });
    return undefined;
  }
}

/** Файл версии из хранилища флота, разобранный. */
async function pageAt(env: Env, fleet: string, hash: string): Promise<Page | null> {
  const got = await read(env, fleet, hash);
  return got ? readPage(await got.text()) : null;
}

/** Задание проверяющему по документу: его версия и части — слова, место, состояние и закреплённое, которое действует на часть
 *  (своего места и мест выше, кроме неё самой). Документа нет — null. */
export async function taskOf(env: Env, fleet: string, project: string, doc: string): Promise<{ rev: number; parts: Array<{ id: string; text: string; place: string; state: string; above: string[] }> } | null> {
  const d = db(env, fleet, project), b = await book(d), r = b.docs.find((x) => x.id === doc);
  if (!r) return null;
  const placeOf = (p: PartRow) => b.docs.find((x) => x.id === p.doc)?.place ?? "";
  const acting = b.parts.filter((p) => fixed(p) && !p.whole && under(placeOf(p), r.place));
  // спрашивают о словах, которые принесла последняя правка слов: на прежние слова ответы уже даны
  const asked = new Set((await d.all<{ part: string }>(
    "SELECT part FROM log WHERE doc = ?1 AND part IS NOT NULL AND what IN ('offer', 'yes') AND rev = (SELECT MAX(rev) FROM log WHERE doc = ?1 AND part IS NOT NULL AND what IN ('offer', 'yes') AND rev IS NOT NULL)", doc,
  )).map((x) => x.part));
  return { rev: r.rev, parts: b.parts.filter((p) => p.doc === doc && !p.whole && asked.has(p.id)).map((p) => ({ id: p.id, text: p.text, place: r.place, state: p.state, above: acting.filter((a) => a.id !== p.id).map((a) => a.text) })) };
}

type Store = { callsign: string; doc: string; hash: string; size: number; why: string; words?: string; said?: { who: string; words: string }; yes?: string[] };

export const docs: Module = {
  name: NAME,
  handlers: {
    async "doc.list"(i: { project?: string; place?: string; code?: string; watch?: string[] }, ctx) {
      const { project, kinds, places, d } = await open(ctx, i.project);
      const b = await book(d), at = i.place;
      // документы о куске кода: ссылка на этот путь, папку выше или папку ниже
      const code = i.code?.replace(/\/+$/, "");
      const about = new Set(code ? b.refs.filter((x) => x.dest?.startsWith("repo/") && (x.dest === code || x.dest.startsWith(`${code}/`) || code.startsWith(`${x.dest}/`))).map((x) => x.src) : []);
      const placeOf = (p: PartRow) => b.docs.find((r) => r.id === p.doc)?.place ?? "";
      return {
        docs: b.docs.filter((r) => (at === undefined || under(at, r.place)) && (!code || about.has(r.id))).map((r) => entity(b, r)),
        // части документов этого места, всех мест выше и ниже: закреплённое действует на своём месте и ниже
        parts: b.parts.filter((p) => at === undefined || under(at, placeOf(p)) || under(placeOf(p), at)).map((p) => part(b, p)),
        refs: b.refs.map(ref),
        index: indexOf(b, kinds, places, project.name, at ?? ""),
        line: await lineOf(d),
        ...(i.watch ? { brief: briefOf(b, kinds, places, project.name, i.watch) } : {}),
      };
    },

    async "doc.grep"(i: { project?: string; pattern: string; place?: string; mode?: "lines" | "docs"; around?: number }, ctx) {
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
    },

    async "doc.get"(i: { project?: string; doc: string; rev?: number; from?: number; lines?: number }, ctx) {
      const { project, kinds, d } = await open(ctx, i.project);
      const b = await book(d), r = b.docs.find((x) => x.id === i.doc);
      if (!r) throw new Refusal("no_doc", `документа ${i.doc} у проекта ${project.id} нет`);
      let text: { body: string; work: string }, rev = r.rev;
      if (i.rev !== undefined && i.rev !== r.rev) {
        // прежняя версия: её текст складывается из её файла — он лежит в хранилище флота под своим хэшем
        const v = await d.first<{ hash: string }>("SELECT hash FROM ver WHERE doc = ? AND rev = ?", r.id, i.rev);
        const old = v ? await pageAt(ctx.env, ctx.fleet, v.hash) : null;
        if (!old) throw new Refusal("no_doc", `версии ${i.rev} у документа ${r.id} нет: последняя — ${r.rev}`);
        text = old;
        rev = i.rev;
      } else text = (await d.first<{ body: string; work: string }>("SELECT body, work FROM doc WHERE id = ?", r.id))!;
      const all = mdOf(b, kinds, { ...r, rev }, text.body, text.work).split("\n");
      // отрезок: с названной строки, сколько названо; текст длиннее предела приходит частью, первая строка входит всегда
      const from = i.from ?? 1, end = Math.min(all.length, i.lines === undefined ? all.length : from - 1 + i.lines);
      let to = from - 1, size = 0;
      while (to < end && (to === from - 1 || size + all[to]!.length + 1 <= ANSWER_MAX)) size += all[to++]!.length + 1;
      // экран опрашивает чтение сам; в историю идёт то, что прочла сессия
      if (!ctx.who.addr.includes("~")) ctx.after(history(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "doc_get", session: ctx.who.addr, data: { project: project.id, doc: r.id, from, ...(i.lines !== undefined ? { lines: i.lines } : {}), total: all.length, cut: to < end, trace: ctx.trace } }));
      return { doc: { ...entity(b, r), rev }, md: all.slice(from - 1, to).join("\n"), total: all.length, ...(to < end ? { next: to + 1 } : {}) };
    },

    async "doc.log"(i: { project?: string; place?: string; doc?: string; after?: number; for?: string[] }, ctx) {
      const { d, kinds } = await open(ctx, i.project);
      const all = new Set(kinds.filter((k) => k.all).map((k) => k.name));
      // «что нового»: строки после названной — о документах из подписок и о документах видов, которые устав шлёт всем
      const news = (e: { n: number; doc: string; place: string | null; kind: string | null }) => (i.after === undefined || e.n > i.after) && (!i.for || all.has(e.kind ?? "") || watched(i.for, e.doc, e.place ?? ""));
      const rows = await d.all<{ n: number; at: number; doc: string; part: string | null; who: string; what: LogWhat; text: string; words: string | null; session: string | null; rev: number | null; place: string | null; kind: string | null }>(
        "SELECT l.*, d.place, d.kind FROM log l LEFT JOIN doc d ON d.id = l.doc ORDER BY l.at DESC, l.n DESC",
      );
      return {
        line: await lineOf(d),
        log: rows.filter((e) => news(e) && (i.doc ? e.doc === i.doc : i.place === undefined || under(i.place, e.place ?? ""))).map((e): LogEntry => ({
          id: `log-${e.n}`, at: e.at, doc: e.doc, who: e.who, what: e.what, text: e.text,
          ...(e.part ? { part: e.part } : {}), ...(e.words ? { words: e.words } : {}), ...(e.session ? { session: e.session } : {}), ...(e.rev !== null ? { rev: e.rev } : {}),
        })),
      };
    },

    async "doc.store"(i: Store, ctx) {
      const project = (await within(ctx.platform.sessions(ctx.fleet), CALL_MS, "платформа не назвала сессии")).find((s) => s.callsign === i.callsign)?.spec.project;
      if (!project) throw new Refusal("no_project", `сессия ${i.callsign} без проекта: документ кладёт сессия проекта`);
      const def = await definition(ctx.env, ctx.fleet, project), kinds = def?.kinds ?? [], places = def?.places ?? [];
      const d = db(ctx.env, ctx.fleet, project);
      const p = await pageAt(ctx.env, ctx.fleet, i.hash);
      if (!p) throw new Refusal("no_file", `содержимого ${i.hash.slice(0, 12)} в хранилище нет: файл документа не загружен`);
      const head = headOf(p);
      if (!head) throw new Refusal("bad_page", `в шапке файла не хватает полей: нужны <title>, <meta name="description">, <meta name="${HEAD.place}"> и <meta name="${HEAD.kind}">`);
      const kind = kinds.find((k) => k.name === head.kind);
      if (!kind) throw new Refusal("bad_page", `вида ${head.kind} в уставе фабрики нет: есть ${kinds.map((k) => k.name).join(", ") || "ни одного"}`);
      if (head.place && !places.some((x) => x.path === head.place)) throw new Refusal("bad_page", `места ${head.place} в уставе фабрики нет: места называет поле places`);

      const b = await book(d), was = b.docs.find((r) => r.id === i.doc), mine = b.parts.filter((x) => x.doc === i.doc);
      const prev = was ? await d.first<{ body: string }>("SELECT body FROM doc WHERE id = ?", was.id) : null;
      // части страницы: имя, занятое частью другого документа, — показ той части, а не своя
      const foreign = (id: string) => b.parts.some((x) => x.id === id && x.doc !== i.doc);
      const own = p.parts.filter((x) => !foreign(x.id)), shows = [...new Set(p.parts.filter((x) => foreign(x.id)).map((x) => x.id))];
      const onPage = new Map<string, PagePart>(own.map((x) => [x.id, x]));
      const held = mine.filter((x) => fixed(x) && !x.whole), whole = mine.find((x) => x.whole && fixed(x));
      // слово в журнал — цитата, которую назвала сессия, если она дословно стоит в сообщении человека; иначе сообщение целиком:
      // сообщение хода — доказательство слова, а рядом с цитатой в нём бывают указания, которые к слову не относятся
      const one = (s: string) => s.replace(/\s+/g, " ").trim(), quote = one(i.words ?? "").replace(/^[«"“„]+|[»"”]+$/g, "");
      const said = i.said ? { who: i.said.who, words: quote && one(i.said.words).includes(quote) ? quote : i.said.words } : undefined;
      const by = i.callsign, now = Date.now(), rev = (was?.rev ?? 0) + 1;
      if (i.yes?.length && !said) throw new Refusal("no_word", "поле yes закрепляет предложения словом человека: нужна пометка word и его сообщение в идущем ходе");
      const lost = held.filter((x) => !onPage.has(x.id)), changed = held.filter((x) => onPage.has(x.id) && !same(onPage.get(x.id)!.words, x.text));
      // текст страницы без мест частей: по нему видно, тронуты ли слова документа, закреплённого целиком
      const plain = (body: string) => body.split("\n").filter((l) => !l.startsWith(MARK)).join("\n");
      const moved = !!whole && !!prev && plain(prev.body) !== plain(p.body);
      if (!said) {
        // замок: закреплённое меняет только слово человека
        if (moved) throw new Refusal("whole", `документ ${i.doc} закреплён целиком: слова его страницы менять нельзя, рабочий текст — можно`);
        if (lost.length) throw new Refusal("fixed_missing", `на странице нет элемента закреплённой части: ${lost.map((x) => `${x.id} — «${x.text}»`).join("; ")}. Верни элемент с data-part или предложи замену: новый элемент с data-instead`);
        if (changed.length) throw new Refusal("fixed_changed", `слова закреплённой части на странице изменены: ${changed.map((x) => `${x.id} — «${x.text}»`).join("; ")}. Верни слова или предложи замену: новый элемент с data-instead="${changed[0]!.id}"`);
      }
      for (const x of own) if (x.instead && !held.some((h) => h.id === x.instead)) throw new Refusal("bad_page", `закреплённой части ${x.instead} в документе ${i.doc} нет: data-instead называет часть, которую предложение заменит`);
      for (const x of own) if (!x.words) throw new Refusal("bad_page", `у части ${x.id} нет слов: дай её элементу пояснение data-tip или текст`);

      const session = kindOf(by) === "session" ? by : null;
      const born = own.filter((x) => !mine.some((m) => m.id === x.id)), again = own.filter((x) => mine.some((m) => m.id === x.id && m.state === "ask"));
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
      for (const x of reworded) ops.push(line(now, { doc: i.doc, part: x.id, who: by, what: "offer", text: x.words, words: i.words, session, rev }));
      if (said) {
        // слово человека из сообщения, взятого в ход: новые части закреплены, изменённые слова заменяют прежние, часть без элемента снята
        for (const x of born) {
          ops.push(["INSERT INTO parts (id, doc, text, state, held, whole, who, at, words, session) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)", x.id, i.doc, x.words, fresh(x.held), x.held ?? null, said.who, now, said.words, session],
            ["DELETE FROM gone WHERE id = ?", x.id], line(now, { doc: i.doc, part: x.id, who: said.who, what: "yes", text: x.words, words: said.words, session, rev }));
          fix.push({ id: x.id, doc: i.doc, text: x.words, held: x.held });
          const old = x.instead ? held.find((h) => h.id === x.instead) : undefined;
          if (old) ops.push(["DELETE FROM parts WHERE id = ?", old.id], ["DELETE FROM refs WHERE part = ?", old.id], line(now, { doc: i.doc, part: old.id, who: said.who, what: "drop", text: old.text, words: said.words, session, rev }));
        }
        for (const x of changed) {
          const next = onPage.get(x.id)!;
          ops.push(["UPDATE parts SET text = ?, state = ?, held = ?, who = ?, at = ?, words = ?, session = ?, note = NULL WHERE id = ?", next.words, fresh(next.held ?? x.held), next.held ?? x.held, said.who, now, said.words, session, x.id],
            line(now, { doc: i.doc, part: x.id, who: said.who, what: "yes", text: next.words, words: said.words, session, rev }));
          fix.push({ id: x.id, doc: i.doc, text: next.words, held: next.held ?? x.held });
        }
        // предложения, которые человек закрепил своим словом: их называет поле yes
        for (const id of i.yes ?? []) {
          const x = again.find((a) => a.id === id);
          if (!x) { if (born.some((n) => n.id === id)) continue; throw new Refusal("no_part", `предложения ${id} на странице документа ${i.doc} нет: yes называет части, которые ждут слова`); }
          ops.push(["UPDATE parts SET state = ?, who = ?, at = ?, words = ?, session = ? WHERE id = ?", fresh(x.held), said.who, now, said.words, session, x.id],
            line(now, { doc: i.doc, part: x.id, who: said.who, what: "yes", text: x.words, words: said.words, session, rev }));
          fix.push({ id: x.id, doc: i.doc, text: x.words, held: x.held });
          const old = x.instead ? held.find((h) => h.id === x.instead) : undefined;
          if (old) ops.push(["DELETE FROM parts WHERE id = ?", old.id], ["DELETE FROM refs WHERE part = ?", old.id], line(now, { doc: i.doc, part: old.id, who: said.who, what: "drop", text: old.text, words: said.words, session, rev }));
        }
        // часть, которую в этой же версии заменили, уже снята заменой
        for (const x of lost.filter((l) => !born.some((n) => n.instead === l.id))) ops.push(["DELETE FROM parts WHERE id = ?", x.id], ["DELETE FROM refs WHERE part = ?", x.id], line(now, { doc: i.doc, part: x.id, who: said.who, what: "drop", text: x.text, words: said.words, session, rev }));
        if (moved) ops.push(line(now, { doc: i.doc, part: whole!.id, who: said.who, what: "yes", text: "Документ целиком: слова страницы изменены", words: said.words, session, rev }));
      } else {
        for (const x of born) ops.push(
          ["INSERT INTO parts (id, doc, text, state, held, whole, instead, who, at, words, session) VALUES (?, ?, ?, 'ask', ?, 0, ?, ?, ?, ?, ?)", x.id, i.doc, x.words, x.held ?? null, x.instead ?? null, by, now, i.words ?? null, session],
          ["DELETE FROM gone WHERE id = ?", x.id], line(now, { doc: i.doc, part: x.id, who: by, what: "offer", text: x.words, words: i.words, session, rev }));
      }

      // связи: части других документов, которые страница показывает, и документы, места и код, на которые она ссылается
      const page = `${i.doc}.html`, pages = new Map(b.docs.map((r) => [r.page, r.id]));
      const to = [...new Set([...p.to.filter((x) => /^(page|at|repo)\//.test(x)).map((x) => x.replace(/\/+$/, "")), ...p.href.flatMap((h) => { const f = linked(page, h), id = f ? pages.get(f) : undefined; return id && id !== i.doc ? [`page/${id}`] : []; })])];
      const notes = notesOf(p, {
        must: kind.must ?? [],
        known: (dest) => (dest.startsWith("page/") ? dest.slice(5) === i.doc || b.docs.some((r) => r.id === dest.slice(5)) : dest === "at/" || places.some((x) => x.path === dest.slice(3))),
        otherFixed: b.parts.filter((x) => fixed(x) && !x.whole && x.doc !== i.doc).map((x) => ({ id: x.id, doc: x.doc, text: x.text })),
        reasonless: !said && !i.words ? born.map((x) => x.id) : [],
      });
      const tags = (p.meta.keywords ?? "").split(",").map((x) => x.trim()).filter(Boolean);
      const made = p.meta[HEAD.from] && p.meta[HEAD.by] ? { from: p.meta[HEAD.from]!, by: p.meta[HEAD.by]!, ...(p.meta[HEAD.commit] ? { commit: p.meta[HEAD.commit] } : {}) } : null;
      const state = (["ok", "bad", "ask", "work", "none"] as const).find((x) => x === p.meta[HEAD.state]) ?? "ok";
      const quality = p.meta[HEAD.quality] !== undefined && p.meta[HEAD.quality] !== "" ? Number(p.meta[HEAD.quality]) : null;
      ops.push(
        [
          "INSERT INTO doc (id, place, kind, title, about, tags, state, quality, page, at, note, made, rev, notes, hash, body, work) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17) " +
            "ON CONFLICT (id) DO UPDATE SET place = ?2, kind = ?3, title = ?4, about = ?5, tags = ?6, state = ?7, quality = ?8, page = ?9, at = ?10, note = ?11, made = ?12, rev = ?13, notes = ?14, hash = ?15, body = ?16, work = ?17",
          i.doc, head.place, head.kind, head.title, head.about, tags.length ? JSON.stringify(tags) : null, state, Number.isFinite(quality) ? quality : null, page, now, p.meta[HEAD.note] || null,
          made ? JSON.stringify(made) : null, rev, notes.length ? JSON.stringify(notes) : null, i.hash, p.body, p.work,
        ],
        ["INSERT INTO ver (doc, rev, at, hash) VALUES (?, ?, ?, ?)", i.doc, rev, now, i.hash],
        ["DELETE FROM refs WHERE src = ?", i.doc],
        ...shows.map((id): Op => ["INSERT INTO refs (src, part) VALUES (?, ?)", i.doc, id]),
        ...to.map((dest): Op => ["INSERT INTO refs (src, dest) VALUES (?, ?)", i.doc, dest]),
        line(now, { doc: i.doc, who: by, what: "drew", text: i.why, words: said?.words ?? i.words, session, rev }),
      );
      // страница встаёт на адрес проекта раньше записи: запись без страницы человеку показать нечего
      await placePage(ctx.env, ctx.fleet, { name: docsSite(project), project, path: page, hash: i.hash, size: i.size, by });
      await d.batch(ops);
      const ticket = await converge(ctx, project, d, fix);
      await told(ctx, project);
      // «документ положен» — событие правила входа put: его пост отвечает на закрытые вопросы по частям, чьи слова эта версия
      // принесла или изменила; слова частей прежние — спрашивать не о чем; правила нет — события нет
      if (born.length + reworded.length + (said ? changed.length : 0)) {
        try {
          await event(ctx.env, outside(ctx), ctx.fleet, { project, rule: MACHINE_RULES.put, source: "name", by: FROM, trace: ctx.trace, text: `${i.doc}, версия ${rev}` });
        } catch (e) {
          if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
        }
      }
      ctx.log.info("документ положен", { project, doc: i.doc, rev, by, parts: own.length, notes: notes.length, ...(said ? { word: said.who, fixed: fix.length } : {}), ...(ticket ? { ticket } : {}), ...(was ? {} : { why: "новый" }) });
      return { rev, notes };
    },

    async "doc.remove"(i: { project?: string; doc: string }, ctx) {
      const { project, d } = await open(ctx, i.project);
      const held = await d.all<{ id: string; state: PartState }>("SELECT id, state FROM parts WHERE doc = ?", i.doc);
      if (held.some(fixed)) throw new Refusal("has_fixed", `в документе ${i.doc} есть закреплённое: снять его может только человек`);
      await d.batch([["DELETE FROM doc WHERE id = ?", i.doc], ["DELETE FROM parts WHERE doc = ?", i.doc], ["DELETE FROM refs WHERE src = ?", i.doc]]);
      await dropPage(ctx.env, ctx.fleet, docsSite(project.id), `${i.doc}.html`);
      ctx.log.info("документ убран", { project: project.id, doc: i.doc, by: ctx.who.addr });
      return {};
    },

    async "doc.check"(i: { project?: string; part: string; state: "ok" | "bad"; note?: string }, ctx) {
      const { project, d } = await open(ctx, i.project);
      const p = await d.first<PartRow>("SELECT * FROM parts WHERE id = ?", i.part);
      if (!p || !fixed(p)) throw new Refusal("no_part", `закреплённой части ${i.part} нет`);
      const now = Date.now();
      await d.batch([
        ["UPDATE parts SET state = ?, note = ? WHERE id = ?", i.state, i.note ?? null, p.id],
        line(now, { doc: p.doc, part: p.id, who: ctx.who.addr, what: "check", text: `${PART_WORD[i.state]}${i.note ? `: ${i.note}` : ""}` }),
      ]);
      // исход проверки — тоже новость: нарушенную часть подписанные сессии узнают заметкой
      await told(ctx, project.id);
      return {};
    },

    async "doc.say"(i: { project?: string; says: Array<{ part?: string; doc?: string; word: Say }> }, ctx) {
      if (kindOf(ctx.who.addr) !== "device") throw new Refusal("no_word", "закрепляет, отклоняет и снимает человек: со своего устройства — у элемента страницы, а через сессию — сообщением ей (она положит документ по слову)");
      const { project, d } = await open(ctx, i.project);
      const b = await book(d), now = Date.now(), who = ctx.who.person, ops: Op[] = [], fix: PartRow[] = [];
      const noted = (p: Pick<PartRow, "id" | "doc" | "text" | "whole" | "words" | "session">, what: "yes" | "no" | "drop") => line(now, { doc: p.doc, part: p.id, who, what, text: p.whole ? "Документ целиком" : p.text, words: p.words, session: p.session });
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
        } else if (s.word !== "yes") {
          // «нет» убирает предложение — страница прячет его элемент; «снять» снимает замок — элемент снова рабочий
          gone(p);
          if (s.word === "no") ops.push(["INSERT OR IGNORE INTO gone (id) VALUES (?)", p.id]);
          ops.push(noted(p, s.word));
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
    },
  },
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Страница сайта спрашивает свои части: POST /_sb/parts {ids, page} на адресе сайта. В ответе всё, что нужно пузырю части, — её
 *  слова, состояние словами, чем держится, откуда она, имя её документа, где ещё показана и замечания службы к ней; own — документ
 *  самой страницы; gone — предложения, которые человек отклонил: страница прячет их элементы. Адрес не сайта или другой путь —
 *  null: запрос идёт дальше. */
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
  if (!s.project) return json({ rows: [], own: null, gone: [], say: SAY_WORD });
  const d = db(env, s.fleet, s.project), b = await book(d);
  const gone = ids.length ? (await d.all<{ id: string }>(`SELECT id FROM gone WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids)).map((x) => x.id) : [];
  const own = b.docs.find((r) => r.page === q.page);
  const notes = own?.notes ? (JSON.parse(own.notes) as Note[]) : [];
  const rows = b.parts.filter((p) => ids.includes(p.id)).map((p) => ({
    ...part(b, p), word: p.whole && fixed(p) ? "закреплён целиком" : PART_WORD[p.state], ...(p.held ? { heldWord: HELD_WORD[p.held] } : {}),
    docTitle: docTitle(b, p.doc), shown: b.refs.filter((x) => x.part === p.id).map((x) => ({ id: x.src, title: docTitle(b, x.src) })),
    notes: notes.filter((n) => n.part === p.id).map((n) => n.text),
  }));
  return json({ rows, own: own?.id ?? null, gone, say: SAY_WORD });
}

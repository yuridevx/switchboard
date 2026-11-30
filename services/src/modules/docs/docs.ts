// Документы проекта и закреплённое в них. Единица — документ: страница на сайте фабрики для человека и текст для агента, который
// складывает эта служба. Часть документа закреплена (её меняет только слово человека), предложена (ждёт слова) или свободна.
// Замок держит служба: документ кладётся одним запросом, и версия, в разметке страницы которой нет закреплённой части, не
// принимается; слово «да», «нет», «снять» принимается только с устройства человека. Закреплённое, к которому жизнь ещё надо
// свести, уходит фабрике событием правила входа fixed; исход проверки пишет тот, кто часть держит. Записи — объект на проект:
// документы, части, связи, журнал, версии и отклонённые предложения. Виды документов, места и сайт называет устав фабрики.
// Страницу служба читает с сайта фабрики: якоря частей (data-part), блоки (id) и ссылки — из разметки файла, не из скриптов.
// Страница, выложенная мимо doc.put, — «новее документа»: это видно каждому чтению, чинит тот, кто кладёт документ снова.
import {
  type Entity, type FactoryDef, fixed, type Held, HELD_WORD, kindOf, type KindDef, type LogEntry, type LogWhat, MACHINE_RULES, MAX_FRAME, type Part, PART_WORD, type PartState,
  type PlaceDef, type Ref, Refusal, type Say, SAY_WORD, under,
} from "@sb/protocol";
import { log, type Ctx, type Env, type Module, type Outside } from "../../env.ts";
import { type Db, type Op, records } from "../../records.ts";
import { definition, event, projectFor } from "../factory/contract.ts";
import { pageOf, published, siteAt } from "../sites/contract.ts";

const NAME = "docs";
/** Адрес автора у события правила fixed. */
const FROM = ".docs";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS docs (id TEXT PRIMARY KEY, place TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, about TEXT NOT NULL, tags TEXT, state TEXT NOT NULL, quality REAL, page TEXT NOT NULL, at INTEGER NOT NULL, note TEXT, made TEXT, rev INTEGER NOT NULL, lacks TEXT, hash TEXT NOT NULL, free TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS parts (id TEXT PRIMARY KEY, doc TEXT NOT NULL, text TEXT NOT NULL, state TEXT NOT NULL, held TEXT, whole INTEGER NOT NULL, instead TEXT, note TEXT, ticket TEXT, who TEXT NOT NULL, at INTEGER NOT NULL, words TEXT, session TEXT)",
  "CREATE TABLE IF NOT EXISTS refs (src TEXT NOT NULL, part TEXT, dest TEXT)",
  "CREATE TABLE IF NOT EXISTS log (n INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, doc TEXT NOT NULL, part TEXT, who TEXT NOT NULL, what TEXT NOT NULL, text TEXT NOT NULL, words TEXT, session TEXT, rev INTEGER)",
  "CREATE TABLE IF NOT EXISTS vers (doc TEXT NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL, hash TEXT NOT NULL, md TEXT NOT NULL, PRIMARY KEY (doc, rev))",
  "CREATE TABLE IF NOT EXISTS gone (id TEXT PRIMARY KEY)",
];
const db = (env: Env, fleet: string, project: string) => records(env, fleet, NAME, SCHEMA, project);

type DocRow = { id: string; place: string; kind: string; title: string; about: string; tags: string | null; state: Entity["state"]; quality: number | null; page: string; at: number; note: string | null; made: string | null; rev: number; lacks: string | null; hash: string; free: string };
type PartRow = { id: string; doc: string; text: string; state: PartState; held: Held | null; whole: number; instead: string | null; note: string | null; ticket: string | null; who: string; at: number; words: string | null; session: string | null };
type RefRow = { src: string; part: string | null; dest: string | null };
/** Всё о документах проекта разом: реестр мал — сотни строк, и каждый ответ складывается из него целиком. */
type Book = { docs: DocRow[]; parts: PartRow[]; refs: RefRow[] };

async function book(d: Db): Promise<Book> {
  const [docs, parts, refs] = await d.batch([["SELECT * FROM docs ORDER BY id"], ["SELECT * FROM parts ORDER BY at, id"], ["SELECT src, part, dest FROM refs"]]);
  return { docs: docs as unknown as DocRow[], parts: parts as unknown as PartRow[], refs: refs as unknown as RefRow[] };
}

const entity = (b: Book, r: DocRow, stale: boolean): Entity => ({
  id: r.id, place: r.place, kind: r.kind, title: r.title, about: r.about, page: r.page, at: r.at, rev: r.rev,
  // документ, в котором есть предложение, ждёт слова
  state: b.parts.some((p) => p.doc === r.id && p.state === "ask") ? "ask" : r.state,
  ...(r.tags ? { tags: JSON.parse(r.tags) as string[] } : {}), ...(r.quality !== null ? { quality: r.quality } : {}), ...(r.note ? { note: r.note } : {}),
  ...(r.made ? { made: JSON.parse(r.made) as Entity["made"] } : {}), ...(r.lacks ? { lacks: JSON.parse(r.lacks) as string[] } : {}), ...(stale ? { stale: true } : {}),
});
const part = (b: Book, p: PartRow): Part => ({
  id: p.id, doc: p.doc, place: b.docs.find((r) => r.id === p.doc)?.place ?? "", text: p.text, state: p.state,
  ...(p.held ? { held: p.held } : {}), ...(p.whole ? { whole: true } : {}), ...(p.note ? { note: p.note } : {}), ...(p.ticket ? { ticket: p.ticket } : {}),
  src: { who: p.who, at: p.at, ...(p.words ? { words: p.words } : {}), ...(p.session ? { session: p.session } : {}) },
});
const ref = (r: RefRow): Ref => ({ from: r.src, ...(r.part ? { part: r.part } : {}), ...(r.dest ? { to: r.dest } : {}) });
/** Свободная часть документа — абзацы текста агента. */
const freeOf = (r: DocRow) => (r.free ? r.free.split(/\n{2,}/) : []);

/* ===== Тексты для агента: их складывает служба ===== */
const day = (t: number) => new Date(t).toLocaleDateString("ru", { day: "numeric", month: "short", timeZone: "UTC" });
const kindWord = (kinds: KindDef[], kind: string) => kinds.find((k) => k.name === kind)?.one ?? kind;
const docTitle = (b: Book, id: string) => b.docs.find((r) => r.id === id)?.title ?? id;
const STALE = "страница на сайте новее документа: её выложили мимо doc_put — положи документ снова";

/** Версия документа для агента: что закреплено, чем держится и откуда оно, что предложено, свободная часть, связи и схема вида. */
function mdOf(b: Book, kinds: KindDef[], r: DocRow, stale = false): string {
  const parts = b.parts.filter((p) => p.doc === r.id), held = parts.filter(fixed), asks = parts.filter((p) => p.state === "ask");
  const k = kinds.find((x) => x.name === r.kind), kind = kindWord(kinds, r.kind), tags = r.tags ? (JSON.parse(r.tags) as string[]) : [], lacks = r.lacks ? (JSON.parse(r.lacks) as string[]) : [];
  const from = (p: PartRow) => `\n  откуда: ${p.words ? `«${p.words}» — ` : ""}${p.who}, ${day(p.at)}${p.session ? `, разговор ${p.session}` : ""}`;
  const links = [
    ...b.refs.filter((x) => x.src === r.id && x.part).flatMap((x) => { const p = b.parts.find((y) => y.id === x.part); return p ? [`показывает: «${p.text}» — из документа «${docTitle(b, p.doc)}» (page/${p.doc})`] : []; }),
    ...b.refs.filter((x) => x.part && parts.some((p) => p.id === x.part)).map((x) => `часть «${parts.find((p) => p.id === x.part)!.text}» показана в «${docTitle(b, x.src)}» (page/${x.src})`),
    ...b.refs.filter((x) => x.src === r.id && x.dest).map((x) => `ссылается на: ${x.dest}`),
    ...b.refs.filter((x) => x.dest === `page/${r.id}`).map((x) => `на него ссылается: «${docTitle(b, x.src)}» (page/${x.src})`),
  ];
  return [
    `# ${r.title}`,
    `${kind} · ${r.about}\nместо: ${r.place || "корень проекта"} · версия ${r.rev}${tags.length ? ` · теги: ${tags.join(", ")}` : ""}${stale ? `\n⚠ ${STALE}` : ""}`,
    ...(held.length ? [held.map((p) => `🔒 **${p.text}** — ${p.whole ? "закреплён целиком: уточнять можно, менять нельзя" : `${PART_WORD[p.state]}${p.held ? `, ${HELD_WORD[p.held]}` : ""}${p.note && p.state !== "ok" ? `: ${p.note}` : ""}`}${from(p)}`).join("\n")] : []),
    ...(asks.length ? [asks.map((p) => `🟡 **${p.text}** — предложено: ${p.who}, ждёт слова человека`).join("\n")] : []),
    ...freeOf(r),
    ...(links.length ? [`## Связи\n${links.join("\n")}`] : []),
    ...(k?.must?.length ? [`## Вид «${kind}»\nобязательные блоки страницы: ${k.must.map((m) => m.title).join(", ")}${lacks.length ? `\nне хватает: ${k.must.filter((m) => lacks.includes(m.name)).map((m) => m.title).join(", ")}` : ""}`] : []),
  ].join("\n\n");
}

/** Оглавление места для агента — то, что сессия получает в память на старте работы: что здесь действует (своё и сверху) —
 *  дословно; что ждёт слова; документы места — по строке, из имени и описания; места внутри — со всем закреплённым в них, тоже
 *  дословно. Отбор — по виду из устава: вид, которого сотни (many), — числом; одноразовый (once) — строкой, только пока в документе
 *  есть закреплённое или предложение; остальные — всегда. Что не вошло, названо числом. */
function indexOf(b: Book, kinds: KindDef[], places: PlaceDef[], name: string, at: string, stale: Set<string>): string {
  const kindOfDoc = (r: DocRow) => kinds.find((k) => k.name === r.kind), placeOf = (p: PartRow) => b.docs.find((r) => r.id === p.doc)?.place ?? "";
  const titleOf = (place: string) => (place ? places.find((p) => p.path === place)?.title ?? place : name);
  const bound = (r: DocRow) => b.parts.some((p) => p.doc === r.id && p.state !== "free");
  const few = b.docs.filter((r) => r.place === at && !kindOfDoc(r)?.many), listed = few.filter((r) => !kindOfDoc(r)?.once || bound(r));
  const act = b.parts.filter((p) => fixed(p) && !p.whole && under(placeOf(p), at));
  const asks = b.parts.filter((p) => p.state === "ask" && placeOf(p) === at && !kinds.find((k) => k.name === b.docs.find((r) => r.id === p.doc)?.kind)?.many);
  const here = places.find((p) => p.path === at);
  const marks = (r: DocRow) => { const mine = b.parts.filter((p) => p.doc === r.id); return `${mine.some(fixed) ? " 🔒" : ""}${mine.some((p) => p.state === "ask") ? " 🟡" : ""}${stale.has(r.id) ? ` ⚠ ${STALE}` : ""}`; };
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

/* ===== Страница документа: что служба читает из её разметки ===== */
/** Якоря частей, блоки и ссылки страницы — из разметки файла; скрипты и комментарии не читаются. */
export function scan(html: string): { parts: Set<string>; ids: Set<string>; to: string[]; href: string[] } {
  const body = html.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const attr = (name: string) => [...body.matchAll(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "gi"))].map((m) => m[1] ?? m[2] ?? "").filter(Boolean);
  return { parts: new Set(attr("data-part")), ids: new Set(attr("id")), to: attr("data-to").filter((x) => /^(page|at)\//.test(x)), href: attr("href") };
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

/** Документы, чья страница на сайте фабрики уже не та, что была при doc.put. Сайта нет — таких нет: спросить не у кого. */
async function staleOf(env: Env, fleet: string, def: FactoryDef | null, b: Book): Promise<Set<string>> {
  const site = def?.site ? (await published(env, fleet, def.site))?.site : null;
  return new Set(site ? b.docs.filter((r) => site.files[r.page]?.hash !== r.hash).map((r) => r.id) : []);
}

const outside = (ctx: Ctx): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });
const line = (at: number, e: { doc: string; part?: string; who: string; what: LogWhat; text: string; words?: string | null; session?: string | null; rev?: number }): Op =>
  ["INSERT INTO log (at, doc, part, who, what, text, words, session, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", at, e.doc, e.part ?? null, e.who, e.what, e.text, e.words ?? null, e.session ?? null, e.rev ?? null];

type Offer = { id: string; text: string; held?: Held; instead?: string; whole?: boolean };
type Put = {
  project?: string; doc: string; place: string; kind: string; title: string; about: string; page: string; free?: string; why: string; words?: string; tags?: string[];
  state?: Entity["state"]; quality?: number; note?: string; made?: Entity["made"]; offers?: Offer[];
};

export const docs: Module = {
  name: NAME,
  handlers: {
    async "doc.list"(i: { project?: string; place?: string; q?: string }, ctx) {
      const { project, def, kinds, places, d } = await open(ctx, i.project);
      const b = await book(d), stale = await staleOf(ctx.env, ctx.fleet, def, b), at = i.place, q = i.q?.trim().toLowerCase() ?? "";
      const hit = (r: DocRow) => [r.title, r.about, ...(r.tags ? (JSON.parse(r.tags) as string[]) : [])].some((x) => x.toLowerCase().includes(q)) || b.parts.some((p) => p.doc === r.id && p.text.toLowerCase().includes(q));
      const placeOf = (p: PartRow) => b.docs.find((r) => r.id === p.doc)?.place ?? "";
      return {
        docs: b.docs.filter((r) => (at === undefined || under(at, r.place)) && (!q || hit(r))).map((r) => entity(b, r, stale.has(r.id))),
        // части документов этого места, всех мест выше и ниже: закреплённое действует на своём месте и ниже
        parts: b.parts.filter((p) => at === undefined || under(at, placeOf(p)) || under(placeOf(p), at)).map((p) => part(b, p)),
        refs: b.refs.map(ref),
        index: indexOf(b, kinds, places, project.name, at ?? "", stale),
      };
    },

    async "doc.get"(i: { project?: string; doc: string; rev?: number }, ctx) {
      const { project, def, kinds, d } = await open(ctx, i.project);
      const b = await book(d), r = b.docs.find((x) => x.id === i.doc);
      if (!r) throw new Refusal("no_doc", `документа ${i.doc} у проекта ${project.id} нет`);
      const stale = (await staleOf(ctx.env, ctx.fleet, def, b)).has(r.id);
      const v = i.rev !== undefined && i.rev !== r.rev ? await d.first<{ rev: number; md: string }>("SELECT rev, md FROM vers WHERE doc = ? AND rev = ?", r.id, i.rev) : null;
      if (i.rev !== undefined && i.rev !== r.rev && !v) throw new Refusal("no_doc", `версии ${i.rev} у документа ${r.id} нет: последняя — ${r.rev}`);
      return {
        doc: { ...entity(b, r, stale), ...(v ? { rev: v.rev } : {}) },
        // части по порядку: закреплённые и предложенные, за ними свободные
        parts: [...b.parts.filter((p) => p.doc === r.id).map((p) => part(b, p)), ...freeOf(r).map((t, n): Part => ({ id: `f-${r.id}-${n}`, doc: r.id, place: r.place, text: t, state: "free" }))],
        md: v ? v.md : mdOf(b, kinds, r, stale),
      };
    },

    async "doc.log"(i: { project?: string; place?: string; doc?: string }, ctx) {
      const { d } = await open(ctx, i.project);
      const rows = await d.all<{ n: number; at: number; doc: string; part: string | null; who: string; what: LogWhat; text: string; words: string | null; session: string | null; rev: number | null; place: string | null }>(
        "SELECT l.*, d.place FROM log l LEFT JOIN docs d ON d.id = l.doc ORDER BY l.at DESC, l.n DESC",
      );
      return {
        log: rows.filter((e) => (i.doc ? e.doc === i.doc : i.place === undefined || under(i.place, e.place ?? ""))).map((e): LogEntry => ({
          id: `log-${e.n}`, at: e.at, doc: e.doc, who: e.who, what: e.what, text: e.text,
          ...(e.part ? { part: e.part } : {}), ...(e.words ? { words: e.words } : {}), ...(e.session ? { session: e.session } : {}), ...(e.rev !== null ? { rev: e.rev } : {}),
        })),
      };
    },

    async "doc.put"(i: Put, ctx) {
      const { project, def, kinds, places, d } = await open(ctx, i.project);
      if (!def?.site) throw new Refusal("no_site", `у проекта ${project.id} нет сайта фабрики: его называет устав — поле site`);
      if (!kinds.some((k) => k.name === i.kind)) throw new Refusal("bad_input", `вида ${i.kind} в уставе фабрики нет: есть ${kinds.map((k) => k.name).join(", ") || "ни одного"}`);
      if (i.place && !places.some((p) => p.path === i.place)) throw new Refusal("bad_input", `места ${i.place} в уставе фабрики нет: места называет поле places`);
      const site = await published(ctx.env, ctx.fleet, def.site);
      const page = site ? await pageOf(ctx.env, site.site, i.page) : null;
      if (!page) throw new Refusal("no_page", `страницы ${i.page} на сайте ${def.site} нет: сначала выложи её (site_publish), потом клади документ`);
      const b = await book(d), was = b.docs.find((r) => r.id === i.doc), mine = b.parts.filter((p) => p.doc === i.doc), seen = scan(page.text);
      // замок: документ, закреплённый целиком, — источник; его страницу агент не меняет
      if (was && mine.some((p) => p.whole && fixed(p)) && page.hash !== was.hash) throw new Refusal("whole", `документ ${i.doc} закреплён целиком: менять можно только свободную часть и предложения`);
      // замок: закреплённая часть остаётся на странице; убрать или заменить её может только слово человека
      const lost = mine.filter((p) => fixed(p) && !p.whole && !seen.parts.has(p.id));
      if (lost.length) throw new Refusal("fixed_missing", `на странице нет элемента закреплённой части: ${lost.map((p) => `${p.id} — «${p.text}»`).join("; ")}. Верни элемент с data-part или предложи замену: offers[].instead`);
      const offers = i.offers ?? mine.filter((p) => p.state === "ask").map((p): Offer => ({ id: p.id, text: p.text }));
      for (const o of offers) {
        const other = b.parts.find((p) => p.id === o.id && p.doc !== i.doc);
        if (other) throw new Refusal("bad_input", `часть ${o.id} уже есть в документе ${other.doc}: дай предложению своё имя`);
        if (!o.whole && !seen.parts.has(o.id)) throw new Refusal("offer_missing", `на странице нет элемента предложения ${o.id}: поставь data-part="${o.id}" на элемент в разметке страницы`);
        if (o.instead && !mine.some((p) => p.id === o.instead && fixed(p))) throw new Refusal("bad_input", `закреплённой части ${o.instead} в документе ${i.doc} нет: instead называет часть, которую предложение заменит`);
      }
      const now = Date.now(), rev = (was?.rev ?? 0) + 1, by = ctx.who.addr, session = kindOf(by) === "session" ? by : null;
      const must = kinds.find((k) => k.name === i.kind)?.must ?? [], lacks = must.filter((m) => !seen.ids.has(m.name)).map((m) => m.name);
      const next: DocRow = {
        id: i.doc, place: i.place, kind: i.kind, title: i.title, about: i.about, page: i.page, at: now, rev, hash: page.hash, state: i.state ?? was?.state ?? "ok",
        tags: i.tags ? JSON.stringify(i.tags) : was?.tags ?? null, quality: i.quality ?? null, note: i.note ?? null, made: i.made ? JSON.stringify(i.made) : was?.made ?? null,
        lacks: lacks.length ? JSON.stringify(lacks) : null, free: i.free ?? was?.free ?? "",
      };
      const ids = new Set(offers.map((o) => o.id)), fresh = offers.filter((o) => !mine.some((p) => p.id === o.id));
      // предложение, которое уже ждёт слова, приходит с нынешними словами: документ несёт предложения целиком
      const again = offers.filter((o) => mine.some((p) => p.id === o.id && p.state === "ask"));
      // связи: части других документов, которые страница показывает, и документы и места, на которые она ссылается
      const pages = new Map(b.docs.map((r) => [r.page, r.id]));
      const shows = [...seen.parts].filter((id) => b.parts.some((p) => p.id === id && p.doc !== i.doc));
      const to = [...new Set([...seen.to, ...seen.href.flatMap((h) => { const p = linked(i.page, h), id = p ? pages.get(p) : undefined; return id && id !== i.doc ? [`page/${id}`] : []; })])];
      const ops: Op[] = [
        [
          "INSERT INTO docs (id, place, kind, title, about, tags, state, quality, page, at, note, made, rev, lacks, hash, free) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16) " +
            "ON CONFLICT (id) DO UPDATE SET place = ?2, kind = ?3, title = ?4, about = ?5, tags = ?6, state = ?7, quality = ?8, page = ?9, at = ?10, note = ?11, made = ?12, rev = ?13, lacks = ?14, hash = ?15, free = ?16",
          next.id, next.place, next.kind, next.title, next.about, next.tags, next.state, next.quality, next.page, next.at, next.note, next.made, next.rev, next.lacks, next.hash, next.free,
        ],
        // предложения документ несёт целиком: чего в списке нет, то снято
        ...mine.filter((p) => p.state === "ask" && !ids.has(p.id)).map((p): Op => ["DELETE FROM parts WHERE id = ?", p.id]),
        ...fresh.flatMap((o): Op[] => [
          ["INSERT INTO parts (id, doc, text, state, held, whole, instead, who, at, words, session) VALUES (?, ?, ?, 'ask', ?, ?, ?, ?, ?, ?, ?)", o.id, i.doc, o.text, o.held ?? null, o.whole ? 1 : 0, o.instead ?? null, by, now, i.words ?? null, session],
          ["DELETE FROM gone WHERE id = ?", o.id],
          line(now, { doc: i.doc, part: o.id, who: by, what: "offer", text: o.text, words: i.words, session, rev }),
        ]),
        ...again.map((o): Op => ["UPDATE parts SET text = ?, held = ?, instead = ? WHERE id = ?", o.text, o.held ?? null, o.instead ?? null, o.id]),
        ["DELETE FROM refs WHERE src = ?", i.doc],
        ...shows.map((id): Op => ["INSERT INTO refs (src, part) VALUES (?, ?)", i.doc, id]),
        ...to.map((dest): Op => ["INSERT INTO refs (src, dest) VALUES (?, ?)", i.doc, dest]),
        line(now, { doc: i.doc, who: by, what: "drew", text: i.why, words: i.words, session, rev }),
      ];
      // текст этой версии — такой, каким документ станет после записи
      const after: Book = {
        docs: [...b.docs.filter((r) => r.id !== i.doc), next],
        parts: [...b.parts.filter((p) => !(p.doc === i.doc && p.state === "ask" && !ids.has(p.id))).map((p) => { const o = again.find((x) => x.id === p.id); return o ? { ...p, text: o.text, held: o.held ?? null, instead: o.instead ?? null } : p; }), ...fresh.map((o): PartRow => ({ id: o.id, doc: i.doc, text: o.text, state: "ask", held: o.held ?? null, whole: o.whole ? 1 : 0, instead: o.instead ?? null, note: null, ticket: null, who: by, at: now, words: i.words ?? null, session }))],
        refs: [...b.refs.filter((x) => x.src !== i.doc), ...shows.map((id): RefRow => ({ src: i.doc, part: id, dest: null })), ...to.map((dest): RefRow => ({ src: i.doc, part: null, dest }))],
      };
      await d.batch([...ops, ["INSERT INTO vers (doc, rev, at, hash, md) VALUES (?, ?, ?, ?, ?)", i.doc, rev, now, page.hash, mdOf(after, kinds, next)]]);
      ctx.log.info("документ положен", { project: project.id, doc: i.doc, rev, by, offers: fresh.length, ...(lacks.length ? { lacks } : {}), ...(was ? {} : { why: "новый" }) });
      return { rev };
    },

    async "doc.remove"(i: { project?: string; doc: string }, ctx) {
      const { project, d } = await open(ctx, i.project);
      const held = await d.all<{ id: string; state: PartState }>("SELECT id, state FROM parts WHERE doc = ?", i.doc);
      if (held.some(fixed)) throw new Refusal("has_fixed", `в документе ${i.doc} есть закреплённое: снять его может только человек`);
      await d.batch([["DELETE FROM docs WHERE id = ?", i.doc], ["DELETE FROM parts WHERE doc = ?", i.doc], ["DELETE FROM refs WHERE src = ?", i.doc]]);
      ctx.log.info("документ убран", { project: project.id, doc: i.doc, by: ctx.who.addr });
      return {};
    },

    async "doc.check"(i: { project?: string; part: string; state: "ok" | "bad"; note?: string }, ctx) {
      const { d } = await open(ctx, i.project);
      const p = await d.first<PartRow>("SELECT * FROM parts WHERE id = ?", i.part);
      if (!p || !fixed(p)) throw new Refusal("no_part", `закреплённой части ${i.part} нет`);
      const now = Date.now();
      await d.batch([
        ["UPDATE parts SET state = ?, note = ? WHERE id = ?", i.state, i.note ?? null, p.id],
        line(now, { doc: p.doc, part: p.id, who: ctx.who.addr, what: "check", text: `${PART_WORD[i.state]}${i.note ? `: ${i.note}` : ""}` }),
      ]);
      return {};
    },

    async "doc.say"(i: { project?: string; says: Array<{ part?: string; doc?: string; word: Say }> }, ctx) {
      if (kindOf(ctx.who.addr) !== "device") throw new Refusal("no_word", "закрепляет, отклоняет и снимает только человек со своего устройства: предложи часть в документе (doc_put, offers) — слово скажет он");
      const { project, d } = await open(ctx, i.project);
      const b = await book(d), now = Date.now(), who = ctx.who.person, ops: Op[] = [], fix: PartRow[] = [];
      const noted = (p: Pick<PartRow, "id" | "doc" | "text" | "whole" | "words" | "session">, what: "yes" | "no" | "drop") => line(now, { doc: p.doc, part: p.id, who, what, text: p.whole ? "Документ целиком" : p.text, words: p.words, session: p.session });
      const gone = (p: PartRow) => ops.push(["DELETE FROM parts WHERE id = ?", p.id], ["DELETE FROM refs WHERE part = ?", p.id]);
      for (const s of i.says) {
        const p = s.part ? b.parts.find((x) => x.id === s.part) : b.parts.find((x) => x.doc === s.doc && x.whole);
        if (s.part && !p) throw new Refusal("no_part", `части ${s.part} у проекта ${project.id} нет`);
        if (!p) {
          // документ целиком, которому этого не предлагали: «да» делает его источником — менять его нельзя, только уточнять
          const r = b.docs.find((x) => x.id === s.doc);
          if (!r || s.word !== "yes") throw new Refusal("no_doc", `документа ${String(s.doc)} у проекта ${project.id} нет`);
          const whole = { id: `whole-${r.id}`, doc: r.id, text: "Документ закреплён целиком", whole: 1, words: null, session: null };
          ops.push(["INSERT INTO parts (id, doc, text, state, whole, who, at) VALUES (?, ?, ?, 'ok', 1, ?, ?)", whole.id, whole.doc, whole.text, who, now], noted(whole, "yes"));
        } else if (s.word !== "yes") {
          // «нет» убирает предложение — страница прячет его элемент; «снять» снимает замок — элемент снова обычный
          gone(p);
          if (s.word === "no") ops.push(["INSERT OR IGNORE INTO gone (id) VALUES (?)", p.id]);
          ops.push(noted(p, s.word));
        } else if (p.state === "ask") {
          // закреплённое и есть источник: слово человека, слова, с которых часть началась, и разговор. Часть без проверки — на слове,
          // с проверкой — сводится до первого её исхода
          const state: PartState = p.whole ? "ok" : p.held ? "work" : "none";
          ops.push(["UPDATE parts SET state = ?, who = ?, at = ?, instead = NULL WHERE id = ?", state, who, now, p.id], noted(p, "yes"));
          const old = p.instead ? b.parts.find((x) => x.id === p.instead) : undefined;
          if (old) (gone(old), ops.push(noted(old, "drop")));
          if (!p.whole) fix.push(p);
        }
      }
      await d.batch(ops);
      let ticket: string | undefined;
      if (fix.length) {
        // кто сводит и к какому сроку — у правила устава; открытый тикет правила копит такие события. Правила нет — тикета нет
        try {
          ticket = (await event(ctx.env, outside(ctx), ctx.fleet, { project: project.id, rule: MACHINE_RULES.fixed, source: "name", by: FROM, trace: ctx.trace, text: fix.map((p, n) => `${n + 1}. ${p.text}${p.held ? "" : " — написать проверку"} (документ page/${p.doc}, часть ${p.id})`).join("\n") })).id;
          await d.run(`UPDATE parts SET ticket = ? WHERE id IN (${fix.map(() => "?").join(",")})`, ticket, ...fix.map((p) => p.id));
        } catch (e) {
          if (!(e instanceof Refusal) || e.word !== "no_rule") throw e;
          ctx.log.info("закреплено без тикета: правила fixed в уставе нет", { project: project.id, parts: fix.map((p) => p.id) });
        }
      }
      ctx.log.info("слово человека о документах", { project: project.id, who, says: i.says.length, fixed: fix.length, ...(ticket ? { ticket } : {}) });
      return { ...(ticket ? { ticket } : {}) };
    },
  },
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Страница сайта спрашивает свои части: POST /_sb/parts {ids, page} на адресе сайта. В ответе всё, что нужно пузырю части, — её
 *  слова, состояние словами, чем держится, откуда она, имя её документа и где ещё показана; own — документ самой страницы; gone —
 *  предложения, которые человек отклонил: страница прячет их элементы. Адрес не сайта или другой путь — null: запрос идёт дальше. */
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
  const rows = b.parts.filter((p) => ids.includes(p.id)).map((p) => ({
    ...part(b, p), word: p.whole && fixed(p) ? "закреплён целиком" : PART_WORD[p.state], ...(p.held ? { heldWord: HELD_WORD[p.held] } : {}),
    docTitle: docTitle(b, p.doc), shown: b.refs.filter((x) => x.part === p.id).map((x) => ({ id: x.src, title: docTitle(b, x.src) })),
  }));
  return json({ rows, own: b.docs.find((r) => r.page === q.page)?.id ?? null, gone, say: SAY_WORD });
}

// Эталоны службы «Документы» (дизайн «Документ — один файл», слово пользователя 30 нояб.): документ — один файл страницы, служба
// читает из него всё сама. Часть документа — секция страницы (дизайн «Скилы из документов»). Номер эталона — номер в дизайне;
// эталоны дизайна «Документы», чьё свойство сохранилось (слово только с устройства человека, тикет правила fixed, «снять», документ
// целиком, проверка, оглавление, журнал, ответ странице), идут без номера, с источником над тестом. Версию кладёт машина так же, как
// в жизни: файл — в хранилище флота, запись — doc.store.
import { describe, expect, it } from "vitest";
import { ANSWER_MAX, type DocsFixed, type DocsLine, type DocsSkill, type Entity, type Found, type LogEntry, LINE_MAX, type Note, type Part, type Ref, type Reply, type SessionRow, type Ticket } from "@sb/protocol";
import { appliedFleet, factoryFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { type Op, records } from "../records.ts";
import { readPage } from "./docs/page.ts";
import { store } from "./files/contract.ts";
import { KIT_LINE } from "./sites/sites.ts";

/** Сессии проекта «site»: автор документов и вторая; сессия без проекта. */
const CS = "design@laptop";
const OTHER = "coder@laptop";
const LONER = "loner@laptop";
const YURI = "~yuri@example.com";
const POST = { at: "@laptop", cwd: "~/work/lead", key: "claude", model: "claude-opus-5-5", for: "1d" };
const RULE = { name: "fixed", title: "Свести к закреплённому", to: "lead" };
const KINDS = [
  { name: "design", title: "Дизайны", one: "дизайн" },
  { name: "etalon", title: "Эталоны", one: "эталон", many: true },
  { name: "view", title: "Срезы", one: "срез", once: true },
  { name: "flow", title: "Флоу", one: "флоу", must: [{ name: "scene", title: "Картинка" }] },
  { name: "skill", title: "Скилы", one: "скил", skill: true },
];
const PLACES = [{ path: "fight", title: "Бой" }, { path: "fight/dodge", title: "Уворот" }];
/** Словарь тегов устава: «общее» стоит в индексе каждой сессии. */
const TAGS = [{ name: "бой", title: "Бой" }, { name: "ui", title: "Интерфейс" }, { name: "общее", index: true }];

const session = (callsign: string, project?: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", ...(project ? { project } : {}) }, by: YURI, since: 1 });

/** Флот с применённым уставом проекта «site»: пост lead, виды, места, теги; сайта в уставе нет. rule — правило входа fixed. */
async function fleet(o: { rule?: boolean } = {}): Promise<Stand> {
  const { s } = await appliedFleet({ project: "site", posts: { lead: POST }, on: o.rule === false ? [] : [RULE], kinds: KINDS, places: PLACES, tags: TAGS });
  s.state.sessions = [session(CS, "site"), session(OTHER, "site"), session(LONER)];
  return s;
}

type Head = { title?: string; about?: string; place?: string | null; kind?: string | null; keywords?: string; work?: string };
/** Файл страницы документа: шапка (имя, описание, место, вид), тело и рабочий текст агента. null — поля в шапке нет. */
function page(body: string | string[], o: Head = {}): string {
  const { title = "План боя", about = "Как идёт бой", place = "fight", kind = "design" } = o;
  const head = [
    `<title>${title}</title>`, `<meta name="description" content="${about}">`,
    ...(place !== null ? [`<meta name="doc-place" content="${place}">`] : []),
    ...(kind !== null ? [`<meta name="doc-kind" content="${kind}">`] : []),
    ...(o.keywords ? [`<meta name="keywords" content="${o.keywords}">`] : []),
  ];
  const work = o.work !== undefined ? `<script type="text/markdown">\n${o.work}\n</script>\n` : "";
  return `<!doctype html><html><head>${head.join("")}</head><body>\n${[body].flat().join("\n")}\n${work}</body></html>`;
}
/** Рисунок секции под карточку телефона: в слова секции он ничего не добавляет. */
const PIC = `<svg viewBox="0 0 360 200"><rect width="10" height="10"/></svg>`;
/** Секция-часть: блок с именем части, заголовок h2 — её имя для людей, под ним рисунок, строки — абзацами; attrs — data-held,
 *  data-instead, data-tip; pic — свой рисунок или "" — секция без рисунка. */
const el = (id: string, title: string, attrs = "", lines: string[] = [], pic = PIC) =>
  `<section data-block id="${id}" data-part="${id}"${attrs}><h2>${title}</h2>${pic}${lines.map((l) => `<p>${l}</p>`).join("")}</section>`;
/** Текст секции для агента: заголовок с «## », под ним строки. */
const textOf = (title: string, lines: string[] = []) => [`## ${title}`, ...lines].join("\n");
/** Показ части другого документа: имя части на простом элементе. */
const shown = (id: string, text: string) => `<p data-part="${id}">${text}</p>`;

const P1 = "Уворот не прерывает удар", P2 = "Неуязвимость — 0.3 с", WORDS = "уворот не должен прерывать удар";

/** Положить версию так, как это делает машина: файл — в хранилище флота, запись — doc.store от машины за сессию callsign. */
async function put(s: Stand, doc: string, html: string, fields: Record<string, unknown> = {}, callsign = CS): Promise<Reply> {
  const f = await store(s.env, s.fleet, `${doc}.html`, new TextEncoder().encode(html));
  return s.ask("doc.store", { callsign, doc, hash: f.hash, size: f.size, why: "первая версия", ...fields }, "klaptop");
}
/** Слова человека (по умолчанию — Юра со своего устройства). */
const say = (s: Stand, says: { part?: string; doc?: string; word: "yes" | "drop" }[], as = "kyura1", sayAs?: string) => s.ask("doc.say", { project: "site", says }, as, sayAs);
const result = <T>(r: Reply): T => {
  expect(r).toMatchObject({ ok: true });
  return r.result as T;
};
type Stored = { rev: number; notes: Note[] };
type Listed = { docs: Entity[]; parts: Part[]; refs: Ref[] };
/** Реестр проекта — документы, части и связи: его берёт экран. */
const list = async (s: Stand) => result<Listed>(await s.ask("doc.book", { project: "site" }));
/** Оглавление места или документы о куске кода — текст: его берёт сессия. */
const indexOf = async (s: Stand, fields: { place?: string; code?: string } = {}) => result<{ index: string }>(await s.ask("doc.list", { project: "site", ...fields })).index;
type Got = { doc: Entity; md: string; total: number; next?: number };
const get = async (s: Stand, doc: string, rev?: number, cut: { from?: number; lines?: number } = {}) => result<Got>(await s.ask("doc.get", { project: "site", doc, ...(rev !== undefined ? { rev } : {}), ...cut }));
type Grep = { found: Found[]; more?: { docs: number; hits: number } };
const grep = async (s: Stand, pattern: string, fields: { place?: string; mode?: "lines" | "docs"; around?: number } = {}) => result<Grep>(await s.ask("doc.grep", { project: "site", pattern, ...fields }));
const journal = async (s: Stand, fields: Record<string, unknown> = {}) => result<{ log: LogEntry[]; line: number; more?: number }>(await s.ask("doc.log", { project: "site", ...fields }));
const logOf = async (s: Stand, fields: Record<string, unknown> = {}) => (await journal(s, fields)).log;
const partOf = async (s: Stand, id: string) => (await list(s)).parts.find((p) => p.id === id);
type Brief = { prompt: DocsFixed[]; skills: DocsSkill[]; index: DocsLine[]; unknown: string[] };
/** Что сессия проекта с тегами tags должна иметь от документов. */
const brief = async (s: Stand, tags?: string[]) => result<Brief>(await s.ask("doc.session", { project: "site", ...(tags ? { tags } : {}) }));
/** Документы в индексе сессии — по порядку строк. */
const indexed = (b: Brief) => b.index.flatMap((l) => (l.doc ? [l.doc] : []));
const ticketOf = async (s: Stand, id: string) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { ticket: id })).tickets[0]!;
/** Адрес, на котором служба держит страницы документов проекта. */
const docsUrl = async (s: Stand) => result<{ url: string }>(await s.ask("site.get", { name: "docs-site" })).url;
/** Запрос страницы к своему сайту: какие части у неё. */
const asked = async (s: Stand, url: string, body: unknown) => {
  const r = await s.http(new URL("/_sb/parts", url).href, { method: "POST", body: JSON.stringify(body) });
  expect(r.status).toBe(200);
  return (await r.json()) as { rows: (Part & { docTitle: string })[]; own: string | null };
};

/** Документ plan с частью p1, закреплённой словом Юры; ответ doc.say. */
async function fixedPlan(s: Stand, attrs = "") {
  result(await put(s, "plan", page(el("p1", P1, attrs)), { words: WORDS }));
  return result<{ ticket?: string }>(await say(s, [{ part: "p1", word: "yes" }]));
}

describe("документ — один файл", () => {
  // эталон 1 — чьё: слово пользователя 30 нояб. («система — единственный источник текста»)
  it("эталон 1 · положить: файл в хранилище → doc.store → версия 1; md несёт рабочий текст из <script type=\"text/markdown\"> дословно", async () => {
    const s = await fleet();
    const WORK = "## Как считать\n\nСчёт идёт по кадрам: 60 в секунду.\n- шаг 1 — `a < b && c`\n- шаг 2";
    const html = page("<p>Бой идёт по шагам.</p>", { work: WORK });
    const r = result<Stored>(await put(s, "plan", html));
    expect(r.rev).toBe(1);
    const got = await get(s, "plan");
    const f = await store(s.env, s.fleet, "plan.html", new TextEncoder().encode(html));
    expect(got.doc).toMatchObject({ id: "plan", place: "fight", kind: "design", title: "План боя", about: "Как идёт бой", rev: 1, hash: f.hash, page: "plan.html" });
    expect(got.md).toContain(`## Рабочий текст\n${WORK}`);
    expect(got.md).toContain("Бой идёт по шагам.");
    // содержимого под хэшем нет — отказ; сессия без проекта — отказ: документ кладёт сессия проекта
    expect(await s.ask("doc.store", { callsign: CS, doc: "plan", hash: "0".repeat(64), size: 1, why: "x" }, "klaptop")).toMatchObject({ ok: false, error: "no_file" });
    expect(await put(s, "plan", html, {}, LONER)).toMatchObject({ ok: false, error: "no_project" });
    // запись версии — дело машины, не сессии и не человека
    expect(await s.ask("doc.store", { callsign: CS, doc: "plan", hash: f.hash, size: f.size, why: "x" }, "kyura1")).toMatchObject({ ok: false });
    expect((await get(s, "plan")).doc.rev).toBe(1);
  });

  // эталон 2 — чьё: слово пользователя 30 нояб. («с выделением закреплённого и рабочего»)
  // чьё: находка 11 дек. (прод) — кадр «изменилось» не ушёл, запись ответила внутренней ошибкой, а версия легла: повтор получил «устарело»
  it("кадр «документы изменились» не ушёл: запись отвечает версией, повтор с тем же основанием не нужен", async () => {
    const s = await fleet();
    s.state.broadcastFails = true;
    const r = await put(s, "plan", page("<p>Бой идёт по шагам.</p>"));
    s.state.broadcastFails = false;
    expect(r).toMatchObject({ ok: true, result: { rev: 1 } });
    expect(await put(s, "plan", page("<p>Бой идёт по шагам и кругам.</p>"), { base: 1 })).toMatchObject({ ok: true, result: { rev: 2 } });
  });

  it("эталон 2 · размечено: в md закреплённая часть — 🔒, предложенная — 🟡, рабочий абзац страницы — без пометки", async () => {
    const s = await fleet();
    await fixedPlan(s);
    result(await put(s, "plan", page([el("p1", P1), "<p>Рабочий абзац страницы.</p>", el("p2", P2)]), { why: "вторая" }));
    const lines = (await get(s, "plan")).md.split("\n");
    expect(lines).toContain(`🔒 **${P1}** — на слове`);
    expect(lines.some((l) => l.startsWith(`🟡 **${P2}** — предложено: ${CS}`))).toBe(true);
    expect(lines).toContain("Рабочий абзац страницы.");
    // часть стоит на своём месте: между первой частью и второй — рабочий абзац
    const at = (prefix: string) => lines.findIndex((l) => l.startsWith(prefix));
    expect(at("🔒")).toBeLessThan(at("Рабочий абзац"));
    expect(at("Рабочий абзац")).toBeLessThan(at("🟡"));
  });

  // эталон 8 — чьё: слово пользователя 30 нояб. (поиск находит и рабочий текст)
  it("эталон 8 · поиск: слово, которое есть только в рабочем тексте, находит документ через doc.grep", async () => {
    const s = await fleet();
    result(await put(s, "plan", page("<p>Бой идёт по шагам.</p>", { work: "сверено по журналу прогонов" })));
    result(await put(s, "dodge", page("<p>Уворот.</p>", { title: "Уворот", about: "Как уворачиваться", place: "fight/dodge" })));
    expect((await grep(s, "журналу прогонов")).found.map((d) => d.doc)).toEqual(["plan"]);
    expect((await grep(s, "по шагам")).found.map((d) => d.doc)).toEqual(["plan"]);
    expect((await grep(s, "нет такого слова")).found).toEqual([]);
  });

  // эталон 8 — чьё: слово пользователя 30 нояб.; поиск без различия регистра — как у имени и описания документа (тот же запрос)
  it("эталон 8 · поиск по тексту без различия регистра: «журнал» находит «Журнал прогонов» в рабочем тексте", async () => {
    const s = await fleet();
    result(await put(s, "plan", page("<p>Бой.</p>", { work: "Журнал прогонов сверен." })));
    expect((await grep(s, "журнал")).found.map((d) => d.doc)).toEqual(["plan"]);
  });

  // эталон 9 — факт: без места и вида в шапке документ некуда поставить
  it("эталон 9 · шапка: нет места, нет вида, вида или места нет в уставе — bad_page; документа нет", async () => {
    const s = await fleet();
    for (const head of [{ place: null }, { kind: null }, { kind: "nope" }, { place: "nowhere" }] as Head[]) {
      const r = await put(s, "plan", page("<p>Бой.</p>", head));
      expect([head, r]).toMatchObject([head, { ok: false, error: "bad_page" }]);
    }
    expect((await list(s)).docs).toEqual([]);
    // корень проекта — тоже место
    expect(result<Stored>(await put(s, "plan", page("<p>Бой.</p>", { place: "" }))).rev).toBe(1);
  });

  // эталон 15 — чьё: слово пользователя 30 нояб. (документы о куске кода)
  it("эталон 15 · ссылка на код: путь ниже и папка выше находят документ, соседняя папка — нет", async () => {
    const s = await fleet();
    result(await put(s, "plan", page(`<p><a data-to="repo/acme/app/src/fight">код боя</a></p>`)));
    result(await put(s, "dodge", page("<p>Уворот.</p>", { title: "Уворот", place: "fight/dodge" })));
    const by = async (code: string) => [...(await indexOf(s, { code })).matchAll(/\(page\/([^)]+)\)/g)].map((m) => m[1]);
    expect(await by("repo/acme/app/src/fight/plan.ts")).toEqual(["plan"]);
    expect(await by("repo/acme/app/src")).toEqual(["plan"]);
    expect(await by("repo/acme/app/src/fight")).toEqual(["plan"]);
    expect(await by("repo/acme/app/web")).toEqual([]);
  });

  // эталон 17 — факт: устав сайта не называет, страницы документов стоят на адресе проекта, который служба заводит сама
  it("эталон 17 · адрес сам: первый документ — страница отдаётся с адреса docs-<проект>…; следующий — с того же адреса", async () => {
    const s = await fleet();
    const html = page("<p>Бой идёт по шагам.</p>");
    result(await put(s, "plan", html));
    const url = await docsUrl(s);
    expect(url).toMatch(/^https:\/\/docs-site-[a-z2-7]{16}-t\.sites\.test\/$/);
    const r = await s.http(new URL("plan.html", url).href);
    expect([r.status, r.headers.get("content-type")]).toEqual([200, "text/html; charset=utf-8"]);
    expect(await r.text()).toBe(html + KIT_LINE);
    const next = page("<p>Уворот.</p>", { title: "Уворот", place: "fight/dodge" });
    result(await put(s, "dodge", next));
    expect(await docsUrl(s)).toBe(url);
    expect(await (await s.http(new URL("dodge.html", url).href)).text()).toBe(next + KIT_LINE);
    expect((await get(s, "dodge")).doc.page).toBe("dodge.html");
  });
});

describe("документы: замок и слово человека", () => {
  // эталон 3 — чьё: слово пользователя (закреплённое меняет только человек)
  it("эталон 3 · замок по словам: слова закреплённой части изменены — fixed_changed; версия и часть прежние", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const r = await put(s, "plan", page(el("p1", "Уворот прерывает удар")), { why: "поменял правило" });
    expect(r).toMatchObject({ ok: false, error: "fixed_changed" });
    expect(r.why).toContain("p1");
    // те же слова с другими пробелами и переносами — те же слова
    const spaced = `<section data-block id="p1" data-part="p1">\n  <h2>  Уворот   не\nпрерывает удар </h2>\n</section>`;
    expect(result<Stored>(await put(s, "plan", page(spaced), { why: "перенос строки" })).rev).toBe(2);
    expect(await partOf(s, "p1")).toMatchObject({ title: P1, text: textOf(P1), state: "none" });
  });

  // эталон 4 — чьё: код
  it("эталон 4 · замок по элементу: элемента закреплённой части нет — fixed_missing; документ прежний", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const r = await put(s, "plan", page("<p>Уворот прерывает удар</p>"), { why: "убрал правило" });
    expect(r).toMatchObject({ ok: false, error: "fixed_missing" });
    expect(r.why).toContain("p1");
    const got = await get(s, "plan");
    expect(got.doc.rev).toBe(1);
    expect((await list(s)).parts.find((p) => p.id === "p1")).toMatchObject({ text: textOf(P1), state: "none" });
  });

  // эталон 5 — чьё: код
  it("эталон 5 · замена — предложением: элемент с data-instead — новая часть ask, закреплённая стоит; «да» на замену снимает прежнюю", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const NEW = "Уворот прерывает удар только в начале";
    result(await put(s, "plan", page([el("p1", P1), el("p1b", NEW, ` data-instead="p1"`)]), { why: "замена", words: "удар можно прервать в начале" }));
    expect(await partOf(s, "p1b")).toMatchObject({ text: textOf(NEW), state: "ask" });
    expect(await partOf(s, "p1")).toMatchObject({ text: textOf(P1), state: "none" });
    result(await say(s, [{ part: "p1b", word: "yes" }]));
    expect(await partOf(s, "p1")).toBeUndefined();
    expect(await partOf(s, "p1b")).toMatchObject({ text: textOf(NEW), state: "none" });
    expect((await logOf(s, { doc: "plan" })).slice(0, 2).map((e) => [e.what, e.part])).toEqual(expect.arrayContaining([["yes", "p1b"], ["drop", "p1"]]));
  });

  // чьё: слово пользователя 30 нояб. («ни в бэклог, сразу делай») и факт прода: готовое предложение словом не закреплялось,
  // а в журнал вставало всё сообщение хода вместе с указаниями
  it("по слову: yes закрепляет названное предложение, остальные ждут; в журнале — цитата, если она стоит в сообщении, иначе сообщение целиком", async () => {
    const s = await fleet();
    const html = page([el("p1", P1), el("p2", P2)]);
    result(await put(s, "plan", html, { words: WORDS }));
    const MSG = "Закрепи уворот: «уворот не должен прерывать удар». Остальное посмотрю сам, отчёт пришли таблицей.";
    // yes без слова человека не проходит; имя, которого на странице нет, — отказ
    expect(await put(s, "plan", html, { yes: ["p1"] })).toMatchObject({ ok: false, error: "no_word" });
    expect(await put(s, "plan", html, { yes: ["ghost"], said: { who: YURI, words: MSG } })).toMatchObject({ ok: false, error: "no_part" });
    result(await put(s, "plan", html, { yes: ["p1"], words: "«уворот не должен прерывать удар»", said: { who: YURI, words: MSG } }));
    const got = await list(s);
    expect(got.parts.find((p) => p.id === "p1")).toMatchObject({ state: "none", src: { who: YURI, words: "уворот не должен прерывать удар" } });
    expect(got.parts.find((p) => p.id === "p2")).toMatchObject({ state: "ask" });
    // цитаты в сообщении нет — словом встаёт сообщение целиком
    result(await put(s, "plan", html, { yes: ["p2"], words: "неуязвимость должна быть короткой", said: { who: YURI, words: MSG } }));
    expect((await list(s)).parts.find((p) => p.id === "p2")).toMatchObject({ state: "none", src: { who: YURI, words: MSG } });
  });

  // эталон 19 — чьё: слово пользователя 30 нояб. («изменить закреплённое, но только по моему слову»; «всё, что могу я»)
  it("эталон 19 · по слову: изменённые слова приняты, новая часть закреплена сразу, часть без элемента снята; в журнале — кто и какими словами", async () => {
    const s = await fleet();
    result(await put(s, "plan", page([el("p1", P1), el("p2", P2)]), { words: WORDS }));
    result(await say(s, [{ part: "p1", word: "yes" }, { part: "p2", word: "yes" }]));
    const SAID = { who: YURI, words: "пусть уворот прерывает удар, неуязвимость убери, добавь откат" };
    const P1NEW = "Уворот прерывает удар", P3 = "Откат уворота — 1 с";
    const v2 = page([el("p1", P1NEW), el("p3", P3)]);
    // без слова человека та же версия не проходит
    expect(await put(s, "plan", v2, { why: "по слову" })).toMatchObject({ ok: false });
    expect(result<Stored>(await put(s, "plan", v2, { why: "по слову", said: SAID })).rev).toBe(2);
    const got = await list(s);
    expect(got.parts.find((p) => p.id === "p1")).toMatchObject({ text: textOf(P1NEW), state: "none", src: { who: YURI, words: SAID.words, session: CS } });
    expect(got.parts.find((p) => p.id === "p3")).toMatchObject({ text: textOf(P3), state: "none", src: { who: YURI, words: SAID.words } });
    expect(got.parts.find((p) => p.id === "p2")).toBeUndefined();
    const log = (await logOf(s, { doc: "plan" })).filter((e) => e.rev === 2);
    expect(log).toEqual(expect.arrayContaining([
      expect.objectContaining({ what: "yes", part: "p1", who: YURI, words: SAID.words, text: P1NEW }),
      expect.objectContaining({ what: "yes", part: "p3", who: YURI, words: SAID.words }),
      expect.objectContaining({ what: "drop", part: "p2", who: YURI, words: SAID.words, text: P2 }),
      expect.objectContaining({ what: "drew", who: CS, words: SAID.words }),
    ]));
  });

  // дизайн «Документы» — чьё: слово пользователя (закрепляет только человек; закреплённое и есть источник)
  it("doc.say от сессии — no_word, часть ждёт слова; от человека — закреплена: источник — человек, слова версии и сессия-автор; с held — work", async () => {
    const s = await fleet();
    result(await put(s, "plan", page([el("p1", P1), el("p2", P2, ` data-held="code"`)]), { words: WORDS }));
    expect(await partOf(s, "p1")).toMatchObject({ state: "ask", src: { who: CS, words: WORDS, session: CS } });
    expect(await say(s, [{ part: "p1", word: "yes" }], "klaptop", CS)).toMatchObject({ ok: false, error: "no_word" });
    expect((await partOf(s, "p1"))?.state).toBe("ask");
    result(await say(s, [{ part: "p1", word: "yes" }, { part: "p2", word: "yes" }], "kanya1"));
    const got = await list(s);
    expect(got.parts.find((p) => p.id === "p1")).toMatchObject({ state: "none", src: { who: "~anya@example.com", words: WORDS, session: CS } });
    expect(got.parts.find((p) => p.id === "p2")).toMatchObject({ state: "work", held: "code" });
  });

  // дизайн «Документы» — чьё: слово пользователя (сверка — процесс фабрики)
  it("«да» заводит тикет правила fixed посту правила; второе «да» при открытом тикете — тот же номер; без правила — без тикета", async () => {
    const s = await fleet();
    const first = await fixedPlan(s);
    expect(first.ticket).toMatch(/^site-\d+$/);
    expect((await partOf(s, "p1"))?.ticket).toBe(first.ticket);
    const t = await ticketOf(s, first.ticket!);
    expect(t).toMatchObject({ on: "fixed", to: "lead", title: "Свести к закреплённому", by: ".docs" });
    expect(t.text).toContain(P1);
    expect(t.text).toContain("написать проверку");

    result(await put(s, "plan", page([el("p1", P1), el("p2", P2)]), { why: "вторая" }));
    const second = result<{ ticket?: string }>(await say(s, [{ part: "p2", word: "yes" }]));
    expect(second.ticket).toBe(first.ticket);
    expect((await ticketOf(s, first.ticket!)).notes?.some((n) => n.text.includes(P2))).toBe(true);

    const bare = await fleet({ rule: false });
    expect(await fixedPlan(bare)).toEqual({});
    expect(await partOf(bare, "p1")).toMatchObject({ state: "none" });
    expect((await partOf(bare, "p1"))?.ticket).toBeUndefined();
    expect(result<{ tickets: Ticket[] }>(await bare.ask("ticket.list", { project: "site" })).tickets).toHaveLength(0);
  });

  // дизайн «Документы» — чьё: слово пользователя («снять»)
  it("«снять» убирает закреплённую часть, в журнале drop; версия без её элемента принимается", async () => {
    const s = await fleet();
    await fixedPlan(s);
    result(await say(s, [{ part: "p1", word: "drop" }]));
    expect(await partOf(s, "p1")).toBeUndefined();
    expect((await logOf(s, { doc: "plan" }))[0]).toMatchObject({ what: "drop", part: "p1", who: YURI, text: P1 });
    expect(result<Stored>(await put(s, "plan", page("<p>иначе</p>"), { why: "без правила" })).rev).toBe(2);
  });

  // дизайн «Документы» — чьё: слово пользователя (документ-источник закреплён целиком)
  it("целиком: изменённая страница — отказ whole; та же страница с новым рабочим текстом — проходит", async () => {
    const s = await fleet();
    const body = "<p>Исход боя решает первый удар.</p>";
    result(await put(s, "plan", page(body, { work: "Первая запись." })));
    result(await say(s, [{ doc: "plan", word: "yes" }]));
    expect((await list(s)).parts.find((p) => p.whole)).toMatchObject({ id: "whole-plan", state: "ok", whole: true });
    expect(await put(s, "plan", page("<p>Исход боя решает последний удар.</p>", { work: "Первая запись." }), { why: "поменял" })).toMatchObject({ ok: false, error: "whole" });
    expect((await get(s, "plan")).doc.rev).toBe(1);
    expect(result<Stored>(await put(s, "plan", page(body, { work: "Уточнение." }), { why: "уточнил" })).rev).toBe(2);
    expect((await get(s, "plan")).md).toContain("Уточнение.");
  });

  // дизайн «Документы» — чьё: слово пользователя (закреплено = замок + проверка)
  it("doc.check: bad с note — у части; ok — ok без note; предложенная часть — no_part", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const check = (fields: Record<string, unknown>) => s.ask("doc.check", fields, "klaptop", CS);
    result(await check({ part: "p1", state: "bad", note: "удар прерван в 3 из 10" }));
    expect(await partOf(s, "p1")).toMatchObject({ state: "bad", note: "удар прерван в 3 из 10" });
    result(await check({ part: "p1", state: "ok" }));
    const ok = await partOf(s, "p1");
    expect(ok?.state).toBe("ok");
    expect(ok?.note).toBeUndefined();
    expect((await logOf(s, { doc: "plan" })).filter((e) => e.what === "check")).toHaveLength(2);
    result(await put(s, "plan", page([el("p1", P1), el("p2", P2)]), { why: "вторая" }));
    expect(await check({ part: "p2", state: "ok" })).toMatchObject({ ok: false, error: "no_part" });
    expect((await partOf(s, "p2"))?.state).toBe("ask");
  });

  // находка живых проверок — чьё: факт (poe2: 11 сообщений о 7 незакреплённых частях получили голый no_part, имена повторяли 4 раза)
  it("doc.check: отказ no_part называет, что стало с частью: предложение, ушедшее в рабочий текст, — документ и версии; имени нет — похожие закреплённые", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const why = async (part: string) => {
      const r = await s.ask("doc.check", { part, state: "bad", note: "расходится" }, "klaptop", CS);
      expect(r).toMatchObject({ ok: false, error: "no_part" });
      return JSON.stringify(r);
    };
    // предложение ждёт слова: документ и его версия
    result(await put(s, "plan", page([el("p1", P1), el("arch-device", P2)]), { why: "вторая" }));
    expect(await why("arch-device")).toMatch(/arch-device не закреплена: это предложение в документе plan \(версия 2\)/);
    // предложение ушло со страницы: последнее событие журнала, его версия и нынешняя версия документа
    result(await put(s, "plan", page([el("p1", P1), "<p>Неуязвимость — рабочий текст.</p>"]), { why: "третья" }));
    const gone = await why("arch-device");
    expect(gone).toMatch(/была предложением в версии 2 документа plan/);
    expect(gone).toMatch(/в версии 3 документа plan такой части нет/);
    expect(gone).toContain("правится в документе, а не сообщением");
    // имени не было нигде: близкое имя закреплённой части названо, далёкое — нет
    expect(await why("p2")).toMatch(/Похожие закреплённые части: p1 \(документ plan\)/);
    expect(await why("flow-release-no-review")).not.toContain("Похожие");
  });

  // дизайн «Документы» — чьё: слово пользователя («предложения тоже должны закрепляться в документ»: документ несёт предложения целиком)
  it("предложение, которое ждёт слова, приходит с новыми словами — слова обновлены; предложения, которого на странице нет, — снято", async () => {
    const s = await fleet();
    result(await put(s, "plan", page([el("p1", P1), el("p2", P2)])));
    result(await put(s, "plan", page(el("p1", "Уворот не прерывает начатый удар", ` data-held="etalon"`)), { why: "уточнил" }));
    expect((await list(s)).parts.map((p) => [p.id, p.text, p.state, p.held])).toEqual([["p1", textOf("Уворот не прерывает начатый удар"), "ask", "etalon"]]);
  });

  // чьё: факт прода 30 нояб. — предложение с новыми словами не давало строки журнала: подписчик видел только номер версии
  it("предложение с новыми словами — строка offer в журнале с частью, новыми словами и версией; версия с прежними словами такой строки не даёт", async () => {
    const s = await fleet();
    const NEW = "Неуязвимость — 0.4 с";
    result(await put(s, "plan", page([el("p1", P1), el("p2", P2)]), { words: WORDS }));
    result(await put(s, "plan", page([el("p1", P1), el("p2", NEW)]), { why: "уточнил", words: WORDS }));
    const at = async (rev: number) => (await logOf(s, { doc: "plan" })).filter((e) => e.rev === rev);
    expect((await at(2)).filter((e) => e.what === "offer").map((e) => [e.part, e.text])).toEqual([["p2", NEW]]);
    // третья версия: слова частей прежние, изменён только остальной текст страницы
    result(await put(s, "plan", page([el("p1", P1), el("p2", NEW), "<p>Пояснение без частей.</p>"]), { why: "пояснил", words: WORDS }));
    expect((await at(3)).map((e) => e.what)).toEqual(["drew"]);
  });

  // чьё: код — текст секции строками: пояснение секции, заголовок, пункты списка, пояснение вложенного элемента, абзац
  it("текст секции строками: data-tip секции — «· …», заголовок — «## …», пункт — «- …», пояснение вложенного — «  · …»; имя — заголовок; иная разметка тех же строк замок пропускает", async () => {
    const s = await fleet();
    const sec = (gap: string) => page(`<section data-block id="p1" data-part="p1" data-tip="Узел боя">${gap}<h2>Уворот</h2>${gap}<ul>${gap}<li>не   прерывает ${gap}удар</li>${gap}</ul>${gap}<p data-tip="считается по кадрам">Длится 0.5 с</p>${gap}</section>`);
    result(await put(s, "plan", sec(""), { words: WORDS }));
    const TEXT = ["· Узел боя", "## Уворот", "- не прерывает удар", "  · считается по кадрам", "Длится 0.5 с"].join("\n");
    expect(await partOf(s, "p1")).toMatchObject({ title: "Уворот", text: TEXT });
    result(await say(s, [{ part: "p1", word: "yes" }]));
    expect(result<Stored>(await put(s, "plan", sec("\n    "), { why: "разметка с отступами" })).rev).toBe(2);
    expect(await partOf(s, "p1")).toMatchObject({ text: TEXT, state: "none" });
  });

  // чьё: код — часть есть секция страницы; показ части другого документа — на любом элементе
  it("новая часть на элементе без data-block — bad_page, документа нет; показ закреплённой части другого документа на простом элементе — принят", async () => {
    const s = await fleet();
    const r = await put(s, "plan", page(`<p data-part="p1">${P1}</p>`), { words: WORDS });
    expect(r).toMatchObject({ ok: false, error: "bad_page" });
    expect(r.why).toContain("p1");
    expect((await list(s)).docs).toEqual([]);
    await fixedPlan(s);
    result(await put(s, "view1", page(shown("p1", P1), { kind: "view", title: "Срез" })));
    expect((await list(s)).refs).toEqual([{ from: "view1", part: "p1" }]);
  });
});

describe("документы: оглавление, текст для агента, журнал, связи", () => {
  // дизайн «Документы» — чьё: слово пользователя (отбор в оглавление по виду)
  it("оглавление: many — числом, once без закреплённого — вне оглавления числом, once с предложением — стоит, обычный вид — всегда", async () => {
    const s = await fleet();
    const at = (doc: string, kind: string, title: string, body = "<p>текст</p>") => put(s, doc, page(body, { kind, title, about: `про ${doc}`, place: "" }));
    result(await at("rules", "design", "Правила"));
    result(await at("e1", "etalon", "Эталон один"));
    result(await at("e2", "etalon", "Эталон два"));
    result(await at("v1", "view", "Срез пустой"));
    result(await at("v2", "view", "Срез с предложением", el("v2a", "Срез показывает дыру")));
    const index = await indexOf(s), lines = index.split("\n");
    // строка документа — имя ссылкой и описание, без вида и значков
    expect(lines).toContain("- [Правила](page/rules) — про rules");
    expect(lines).toContain("- Эталоны: 2");
    expect(index).not.toContain("(page/e1)");
    expect(index).not.toContain("(page/v1)");
    expect(index).toContain("- вне оглавления: 1");
    expect(lines).toContain("- [Срез с предложением](page/v2) — про v2");
    expect(index).toContain("## Ждёт слова\n🟡 Срез показывает дыру — документ «Срез с предложением» (page/v2)");
  });

  // дизайн «Документы» — чьё: слово пользователя (оглавление: всё закреплённое дословно)
  it("оглавление корня держит закреплённое вложенного места дословно под его строкой; вложенное место — закреплённое сверху с «сверху:»", async () => {
    const s = await fleet();
    const D1 = "Уворот — 0.3 с неуязвимости";
    result(await put(s, "plan", page(el("p1", P1))));
    result(await put(s, "dodge", page(el("d1", D1), { title: "Уворот", about: "Как уворачиваться", place: "fight/dodge" })));
    result(await say(s, [{ part: "p1", word: "yes" }, { part: "d1", word: "yes" }]));
    const root = await indexOf(s);
    // под строкой места — текст его закреплённой секции, следом — состояние и документ
    const lines = root.split("\n").map((l) => l.trim()), at = (l: string) => lines.indexOf(l);
    const order = ["- Бой (at/fight)", `🔒 ${P1}`, "— на слове; документ «План боя» (page/plan)", "- Уворот (at/fight/dodge)", `🔒 ${D1}`, "— на слове; документ «Уворот» (page/dodge)"].map(at);
    expect(order.every((n) => n >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(root).not.toContain("## Действует здесь");
    const dodge = await indexOf(s, { place: "fight/dodge" });
    expect(dodge).toContain(`🔒 ${D1}\n  — на слове; документ «Уворот» (page/dodge)`);
    expect(dodge).toContain(`🔒 ${P1}\n  — на слове; документ «План боя» (page/plan), сверху: Бой`);
  });

  // дизайн «Документы» — чьё: слово пользователя (md — версия для агента; прежняя версия читается)
  it("md: «откуда:» у закреплённого, блоки рабочего текста частями free; rev 1 после второй версии — текст первой; нет версии — no_doc", async () => {
    const s = await fleet();
    result(await put(s, "plan", page([el("p1", P1), el("p2", P2)], { work: "Первый абзац." }), { words: WORDS }));
    result(await say(s, [{ part: "p1", word: "yes" }]));
    result(await put(s, "plan", page([el("p1", P1), el("p2", P2)], { work: "Собрано из графа импортов.\n\nВторой абзац." }), { why: "вторая" }));
    const now = await get(s, "plan");
    expect(now.doc.rev).toBe(2);
    expect(now.md).toContain(`откуда: «${WORDS}» — ${YURI}, `);
    expect(now.md).toContain(`, разговор ${CS}`);
    expect(now.md).toContain("версия 2");
    expect(now.md).toContain("Собрано из графа импортов.\n\nВторой абзац.");
    const was = await get(s, "plan", 1);
    expect(was.doc.rev).toBe(1);
    expect(was.md).toContain("версия 1");
    expect(was.md).toContain("Первый абзац.");
    expect(was.md).not.toContain("Собрано из графа импортов.");
    expect(await s.ask("doc.get", { project: "site", doc: "plan", rev: 9 })).toMatchObject({ ok: false, error: "no_doc" });
    expect(await s.ask("doc.get", { project: "site", doc: "ghost" })).toMatchObject({ ok: false, error: "no_doc" });
  });

  // дизайн «Документы» — чьё: слово пользователя (журнал с привязкой к разговору)
  it("журнал: drew с rev и сессией, offer, yes — новое сверху; фильтр по документу и месту", async () => {
    const s = await fleet();
    result(await put(s, "plan", page(el("p1", P1)), { words: WORDS }));
    result(await put(s, "dodge", page("<p>уворот</p>", { title: "Уворот", place: "fight/dodge" }), { why: "уворот" }));
    result(await say(s, [{ part: "p1", word: "yes" }]));
    const plan = await logOf(s, { doc: "plan" });
    expect(plan.map((e) => e.what)).toEqual(["yes", "drew", "offer"]);
    expect(plan[0]).toMatchObject({ part: "p1", who: YURI, text: P1, words: WORDS, session: CS });
    expect(plan[1]).toMatchObject({ who: CS, text: "первая версия", words: WORDS, session: CS, rev: 1 });
    expect(plan[2]).toMatchObject({ part: "p1", who: CS, text: P1, session: CS, rev: 1 });
    expect((await logOf(s)).map((e) => e.doc).sort()).toEqual(["dodge", "plan", "plan", "plan"]);
    expect((await logOf(s, { place: "fight/dodge" })).map((e) => e.doc)).toEqual(["dodge"]);
  });

  // чьё: код — показ чужой части и ссылки страницы становятся связями
  it("связи: страница показывает часть другого документа и ссылается на документ и место; ссылка наружу — не связь", async () => {
    const s = await fleet();
    result(await put(s, "plan", page(el("p1", P1))));
    result(await put(s, "view1", page([shown("p1", P1), `<a data-to="page/plan">план</a>`, `<a href="plan.html">план ещё раз</a>`, `<a data-to="at/fight">бой</a>`, `<a href="https://example.com/">наружу</a>`], { kind: "view", title: "Срез" })));
    const { refs } = await list(s);
    expect(refs).toHaveLength(3);
    expect(refs).toEqual(expect.arrayContaining([{ from: "view1", part: "p1" }, { from: "view1", to: "page/plan" }, { from: "view1", to: "at/fight" }]));
    // показ — не своя часть: у среза частей нет
    expect((await list(s)).parts.map((p) => [p.id, p.doc])).toEqual([["p1", "plan"]]);
    const md = (await get(s, "plan")).md;
    expect(md).toContain(`часть «${P1}» показана в «Срез» (page/view1)`);
    expect(md).toContain("на него ссылается: «Срез» (page/view1)");
  });

  // чьё: код — пузырь части на странице получает всё от службы
  it("/_sb/parts: строки с именем и состоянием части и именем её документа; own — документ страницы; сайт без проекта — пусто", async () => {
    const s = await fleet();
    await fixedPlan(s, ` data-held="code"`);
    result(await put(s, "view1", page(el("p1", P1), { kind: "view", title: "Срез" })));
    const url = await docsUrl(s);
    const got = await asked(s, url, { ids: ["p1", "nope"], page: "view1.html" });
    expect(got.rows).toHaveLength(1);
    expect(got.rows[0]).toMatchObject({ id: "p1", doc: "plan", title: P1, text: textOf(P1), state: "work", held: "code", docTitle: "План боя" });
    expect(got.own).toBe("view1");
    expect((await asked(s, url, { ids: ["p1"], page: "plan.html" })).own).toBe("plan");
    // сайт сессии без проекта документов не держит
    const f = await store(s.env, s.fleet, "index.html", new TextEncoder().encode(page(el("p1", P1))));
    const lone = result<{ url: string }>(await s.ask("sites.put", { name: "lone", callsign: LONER, files: [{ path: "index.html", hash: f.hash, size: f.size }] }, "klaptop")).url;
    expect(await asked(s, lone, { ids: ["p1"], page: "index.html" })).toMatchObject({ rows: [], own: null });
  });

  // чьё: код
  it("doc.remove: документ с закреплённым — has_fixed; свободный убирается вместе со страницей на адресе документов", async () => {
    const s = await fleet();
    await fixedPlan(s);
    result(await put(s, "draft", page("<p>черновик</p>", { kind: "view", title: "Черновик" })));
    const url = await docsUrl(s);
    expect((await s.http(new URL("draft.html", url).href)).status).toBe(200);
    expect(await s.ask("doc.remove", { doc: "plan" }, "klaptop", CS)).toMatchObject({ ok: false, error: "has_fixed" });
    result(await s.ask("doc.remove", { doc: "draft" }, "klaptop", CS));
    expect((await list(s)).docs.map((d) => d.id)).toEqual(["plan"]);
    const gone = await s.http(new URL("draft.html", url).href);
    expect(gone.status).toBe(404);
    await gone.text();
    expect((await s.http(new URL("plan.html", url).href)).status).toBe(200);
  });

  // чьё: факт прода 30 нояб. — документ с именем, под которым в записях остались строки, не клался: отказ записей
  it("убранный документ кладётся заново под тем же именем: версия 1, журнал только новый", async () => {
    const s = await fleet();
    result(await put(s, "draft", page(el("d1", P1), { title: "Черновик" }), { words: WORDS }));
    result(await put(s, "draft", page(el("d1", P2), { title: "Черновик" }), { words: WORDS }));
    result(await s.ask("doc.remove", { doc: "draft" }, "klaptop", CS));
    const r = result<Stored>(await put(s, "draft", page(el("d1", P1), { title: "Черновик" }), { words: WORDS }));
    expect(r.rev).toBe(1);
    expect((await list(s)).parts.filter((p) => p.doc === "draft").map((p) => p.text)).toEqual([textOf(P1)]);
  });

  // чьё: факт прода 30 нояб. — часть p1 от документа, которого нет (остаток прежней системы), давала отказ
  // records_failed … UNIQUE constraint failed: parts.id
  it("новая часть вытесняет одноимённую часть документа, которого нет; новый документ начинается с чистого листа", async () => {
    const s = await fleet();
    // любой документ: таблицы записей заводит служба
    result(await put(s, "rules", page("<p>Правила.</p>", { title: "Правила", place: "" })));
    const d = records(s.env, s.fleet, "docs", [], "site");
    const left = (id: string, doc: string): Op => ["INSERT INTO parts (id, doc, text, state, whole, who, at) VALUES (?, ?, 'остаток', 'none', 0, ?, 1)", id, doc, YURI];
    await d.batch([left("p1", "ghost"), left("old1", "plan")]);
    expect(result<Stored>(await put(s, "plan", page(el("p1", P1)), { words: WORDS })).rev).toBe(1);
    expect(await d.all("SELECT id, doc, text FROM parts WHERE id IN ('p1', 'old1')")).toEqual([{ id: "p1", doc: "plan", text: textOf(P1) }]);
  });
});

describe("документы: замечания к версии", () => {
  const signs = (notes: Note[]) => notes.map((n) => n.sign).sort();

  // эталон 24 — чьё: слово пользователя 30 нояб. (признаки — замечанием, запись проходит)
  it("эталон 24 · признак назван: часть со словом «НИКОГДА» — версия положена, в notes «нажим» с частью; notes у документа те же", async () => {
    const s = await fleet();
    const r = result<Stored>(await put(s, "plan", page(el("p1", "НИКОГДА не прерывай удар уворотом")), { words: WORDS }));
    expect(r.rev).toBe(1);
    expect(r.notes).toEqual([expect.objectContaining({ sign: "нажим", part: "p1" })]);
    expect((await get(s, "plan")).doc.notes).toEqual(r.notes);
  });

  // чьё: факт прода 30 нояб. — нажим в части остался без замечания, потому что первым нашёлся нажим в рабочем тексте
  it("признак назван у каждой части, где он есть, и один раз — в остальном тексте", async () => {
    const s = await fleet();
    const work = `<script type="text/markdown">ОБЯЗАТЕЛЬНО проверь граф\nЭто КРИТИЧНО</script>`;
    const r = result<Stored>(await put(s, "plan", page([el("p1", "НИКОГДА не прерывай удар уворотом"), el("p2", "ВСЕГДА спрашивай"), el("p3", P2), work]), { words: WORDS }));
    expect(r.notes.filter((n) => n.sign === "нажим").map((n) => n.part ?? "")).toEqual(["p1", "p2", ""]);
  });

  // чьё: факт прода 30 нояб. — разбор доктора получил «нажим» за цитату «!!!», а текст для агента начинался именем дважды
  it("цитата в «ёлочках» признаком не считается; заголовок страницы, равный имени документа, в тексте для агента стоит один раз", async () => {
    const s = await fleet();
    const r = result<Stored>(await put(s, "plan", page(["<h1>План боя</h1>", "<p>В части сняты капс и «!!!», слово «НИКОГДА» убрано.</p>", el("p1", P1)]), { words: WORDS }));
    expect(signs(r.notes)).toEqual([]);
    expect((await get(s, "plan")).md.split("# План боя").length - 1).toBe(1);
  });

  // чьё: факт переноса PoE2 30 нояб. — имя части на узле и его стрелках дало отказ записей, а &lt; в словах осталось как есть
  it("страница как HTML: имя части на нескольких элементах — одна часть со словами первого; сущности в словах — знаками", async () => {
    const s = await fleet();
    const html = page([el("p1", "Мера &lt; 200 мс &amp; без пауз"), `<p data-part="p1">стрелка</p>`, `<p data-part="p1" data-tip="другое">стрелка</p>`]);
    expect(result<Stored>(await put(s, "plan", html, { words: WORDS })).rev).toBe(1);
    expect((await list(s)).parts.filter((p) => p.doc === "plan").map((p) => [p.id, p.text])).toEqual([["p1", textOf("Мера < 200 мс & без пауз")]]);
  });

  // эталон 25 — чьё: слово пользователя 30 нояб.
  it("эталон 25 · чисто — тихо: документ без признаков — notes пуст", async () => {
    const s = await fleet();
    const r = result<Stored>(await put(s, "plan", page([el("p1", P1), "<p>Бой идёт по шагам.</p>"], { work: "Сверено по журналу прогонов." }), { words: WORDS }));
    expect(r.notes).toEqual([]);
    expect((await get(s, "plan")).doc.notes).toBeUndefined();
  });

  // эталон 26 — чьё: слово пользователя 30 нояб. (механика страницы — замечанием)
  it("эталон 26 · механика страницы: рисунок шире колонки и ссылка на документ, которого нет, — положено, два замечания", async () => {
    const s = await fleet();
    const r = result<Stored>(await put(s, "plan", page([`<svg viewBox="0 0 980 400"><rect width="10" height="10"/></svg>`, `<a data-to="page/нет-такого">туда</a>`])));
    expect(r.rev).toBe(1);
    expect(signs(r.notes)).toEqual(["ссылка", "ширина"]);
    // рисунок в колонку и ссылка на то, что есть, — без замечаний
    expect(result<Stored>(await put(s, "plan", page([`<svg viewBox="0 0 760 400"></svg>`, `<a data-to="page/plan">сюда</a>`, `<a data-to="at/fight">бой</a>`]), { why: "вторая" })).notes).toEqual([]);
  });

  // чьё: код — по одному тесту на признак разметки и текста
  it.each<[sign: string, body: string, head?: Head]>([
    ["блок", "<p>шаги без картинки</p>", { kind: "flow", title: "Флоу удара" }],
    ["имя", `<p id="step">раз</p><p id="step">два</p>`],
    ["скрипт", `<script src="https://cdn.example.com/lib.js"></script><p>текст</p>`],
    ["подпорка", "<p>Сначала думай по шагам, потом пиши.</p>"],
    ["запреты", "<ul><li>Не трогай карту</li><li>Не меняй шаг</li><li>Не пиши в журнал</li></ul>"],
    ["повтор", "<p>Удар идёт первым кадром и не прерывается уворотом.</p><p>Удар идёт первым кадром и не прерывается уворотом.</p>"],
  ])("признак «%s»: замечание есть, запись проходит", async (sign, body, head) => {
    const s = await fleet();
    const r = result<Stored>(await put(s, "plan", page(body, head)));
    expect(r.rev).toBe(1);
    expect(signs(r.notes)).toEqual([sign]);
  });

  // чьё: код
  it("признак «копия»: те же слова уже закреплены в другом документе — замечание с частью", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const r = result<Stored>(await put(s, "dodge", page(el("d1", P1), { title: "Уворот", place: "fight/dodge" }), { words: WORDS }));
    expect(r.notes).toEqual([expect.objectContaining({ sign: "копия", part: "d1" })]);
    expect(r.notes[0]!.text).toContain("plan");
  });

  // дизайн «Проверки вместо просьб» — чьё: слово пользователя 2 дек. («я должен проверять рисунки, а не текст»): рисунок есть,
  // а смысл остался в абзацах — проверка рисунка молчала, человек нажимал «Перерисовать»
  it("признак «текст»: в секции на слово рядом с рисунком больше 300 знаков текста и больше, чем на рисунке, — замечание с числами; запись проходит", async () => {
    const s = await fleet();
    const LINE = "Уворот не прерывает удар, который уже начат: игрок видит замах до конца и получает урон в срок.";
    const r = result<Stored>(await put(s, "plan", page(el("p1", P1, "", [LINE, LINE.replace("Уворот", "Рывок"), LINE.replace("Уворот", "Прыжок"), LINE.replace("Уворот", "Блок")])), { words: WORDS }));
    expect(r.rev).toBe(1);
    const note = r.notes.find((n) => n.sign === "текст");
    expect(note).toMatchObject({ part: "p1" });
    expect(note!.text).toMatch(/в секции 3\d\d знаков текста вне рисунка при 0 на нём/);
  });

  // чьё: замер 3 дек. — секции с текстом рядом с рисунком до 281 знака человек принял: мера на них молчит
  it("признак «текст» молчит: короткий текст рядом с рисунком; тот же длинный текст в пояснениях узлов; текста меньше, чем подписей", async () => {
    const s = await fleet();
    const LINE = "Уворот не прерывает удар, который уже начат: игрок видит замах до конца и получает урон в срок.";
    const none = async (doc: string, html: string) => expect(signs(result<Stored>(await put(s, doc, html, { words: WORDS })).notes)).not.toContain("текст");
    await none("short", page(el("s1", P1, "", [LINE, LINE.replace("Уворот", "Рывок")])));
    const tips = [LINE, LINE.replace("Уворот", "Рывок"), LINE.replace("Уворот", "Прыжок"), LINE.replace("Уворот", "Блок")].map((t, n) => `<g data-tip="${t}"><text>узел ${n}</text></g>`).join("");
    await none("tips", page(el("t1", P2, "", [], `<svg viewBox="0 0 360 200">${tips}</svg>`)));
  });

  // чьё: код
  it("признак «причина»: часть предложена без слов человека — замечание с частью; со словами или по слову — нет", async () => {
    const s = await fleet();
    const r = result<Stored>(await put(s, "plan", page(el("p1", P1))));
    expect(r.notes).toEqual([expect.objectContaining({ sign: "причина", part: "p1" })]);
    expect(result<Stored>(await put(s, "dodge", page(el("d1", P2), { title: "Уворот", place: "fight/dodge" }), { words: WORDS })).notes).toEqual([]);
    expect(result<Stored>(await put(s, "rules", page(el("r1", "Бой идёт в реальном времени"), { title: "Правила" }), { said: { who: YURI, words: "бой в реальном времени" } })).notes).toEqual([]);
  });
});

describe("документы: сигнал «изменилось»", () => {
  // чьё: слово пользователя 30 нояб. (оповещения)
  it("сигнал: после записи версии и после слова человека платформе ушёл changed docs/<проект> компьютерам сессий", async () => {
    const s = await fleet();
    const told = () => s.seen.broadcasts.filter((b) => (b.frame as { what?: string }).what === "docs/site");
    expect(told()).toHaveLength(0);
    result(await put(s, "plan", page(el("p1", P1)), { words: WORDS }));
    expect(told()).toMatchObject([{ to: ["host"], frame: { type: "changed", what: "docs/site" } }]);
    result(await say(s, [{ part: "p1", word: "yes" }]));
    expect(told()).toHaveLength(2);
    expect(told()[1]).toMatchObject({ to: ["host"], frame: { type: "changed", what: "docs/site" } });
  });

  // чьё: дизайн «Страница узнаёт об изменении» (тикет pmx6r0757-140) — человеку вне проекта страница не выдаёт, в каком проекте менялось
  it("кадр страницам: версия документа и слово человека — по одному кадру от .docs без имени проекта; чтение и отказ — ни одного", async () => {
    const s = await fleet();
    const fed = () => s.pages().filter((f) => f.from === ".docs");
    result(await put(s, "plan", page(el("p1", P1)), { words: WORDS }));
    expect(fed()).toEqual([{ type: "changed", from: ".docs" }]);
    await list(s);
    await get(s, "plan");
    expect(await say(s, [{ part: "нет", word: "yes" }])).toMatchObject({ ok: false });
    expect(s.pages()).toEqual([]);
    result(await say(s, [{ part: "p1", word: "yes" }]));
    expect(fed()).toEqual([{ type: "changed", from: ".docs" }]);
  });

  // чьё: факт прода 30 нояб. — без сигнала нарушенная часть доходит до подписанных сессий только со следующей записью версии
  it("сигнал после исхода проверки: doc.check по закреплённой части — платформе ушёл changed docs/<проект> компьютерам сессий", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const told = () => s.seen.broadcasts.filter((b) => (b.frame as { what?: string }).what === "docs/site");
    const before = told().length;
    result(await s.ask("doc.check", { part: "p1", state: "bad", note: "удар прерван в 3 из 10" }, "klaptop", CS));
    expect(told().slice(before)).toMatchObject([{ to: ["host"], frame: { type: "changed", what: "docs/site" } }]);
  });
});

/* Эталоны дизайна «Расход Cloudflare и список документов», шаг «Система документов». Номер эталона — номер теста. Эталоны 4 и 5
   (страницы оглавления по подпискам) сняты фактом: с дизайном «Скилы из документов» сессия получает индекс сверкой doc.session. */
describe("документы: список — текст, реестр — отдельный запрос", () => {
  const raw = async (s: Stand, fields: Record<string, unknown>) => result<Record<string, unknown>>(await s.ask("doc.list", { project: "site", ...fields }));

  // эталон 1 — слово пользователя 1 дек.: «переходи к след дизайну» — ответ списка у PoE2 381–477 тыс. знаков при любом отборе
  it("1 · место — только текст: оглавление с закреплённым; полей документов, частей и связей в ответе нет", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const got = await raw(s, { place: "fight" });
    expect(Object.keys(got)).toEqual(["index"]);
    expect(got.index).toContain(`🔒 ${P1}`);
    expect(got.index).toContain("(page/plan)");
  });

  // эталон 2 — слово пользователя 1 дек.
  it("2 · весь проект: без места — оглавление корня, тоже только текстом", async () => {
    const s = await fleet();
    await fixedPlan(s);
    result(await put(s, "dodge", page("<p>Уворот.</p>", { title: "Уворот", place: "fight/dodge" })));
    const got = await raw(s, {});
    expect(Object.keys(got)).toEqual(["index"]);
    // корень называет места внутри и закреплённое в них; документ вложенного места в оглавление корня строкой не идёт
    expect(got.index).toContain("- Бой (at/fight)");
    expect(got.index).toContain(`🔒 ${P1}`);
    expect(got.index).not.toContain("(page/dodge) —");
  });

  // эталон 3 — чьё: код (документы о куске кода — те же, что находил список; форма строки — одна с оглавлением)
  it("3 · о коде — строками текста по местам: документ со ссылкой на папку кода — строка, документ без ссылки — нет", async () => {
    const s = await fleet();
    result(await put(s, "plan", page(`<p><a data-to="repo/acme/app/src/fight">код боя</a></p>`)));
    result(await put(s, "dodge", page("<p>Уворот.</p>", { title: "Уворот", place: "fight/dodge" })));
    const got = await raw(s, { code: "repo/acme/app/src/fight/ring.ts" });
    expect(Object.keys(got)).toEqual(["index"]);
    expect(String(got.index).split("\n")).toEqual(["# Документы о repo/acme/app/src/fight/ring.ts", "", "## Бой (at/fight)", "- [План боя](page/plan) — Как идёт бой"]);
    expect((await raw(s, { code: "repo/acme/app/web" })).index).toBe("# Документы о repo/acme/app/web\n\nДокументов со ссылкой на этот код нет.");
  });

  // эталон 6 — слово пользователя 1 дек.
  it("6 · реестр: документы, части и связи проекта целиком — отдельным запросом", async () => {
    const s = await fleet();
    await fixedPlan(s);
    result(await put(s, "view1", page(shown("p1", P1), { kind: "view", title: "Срез" })));
    const got = result<Record<string, unknown[]>>(await s.ask("doc.book", { project: "site" }));
    expect(Object.keys(got).sort()).toEqual(["docs", "parts", "refs"]);
    expect((got.docs as Entity[]).map((d) => d.id)).toEqual(["plan", "view1"]);
    expect((got.parts as Part[]).map((p) => [p.id, p.doc, p.place])).toEqual([["p1", "plan", "fight"]]);
    expect(got.refs).toEqual([{ from: "view1", part: "p1" }]);
  });

  // эталон 7 — чьё: код
  it("7 · нового нет: журнал «после строки N», когда он на N, — строк ноль и тот же номер", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const { line, log } = await journal(s);
    expect(line).toBe(log.length);
    expect(await journal(s, { after: line })).toEqual({ log: [], line });
  });

  // чьё: тикет pmx6r0757-102 программы «качество по модулям» (усечение без признака)
  it("журнал длиннее предела ответа называет, сколько не вошло: 600 строк → новые строки в пределе и more — остаток; короткий журнал — без more", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const short = await journal(s);
    expect(short.more).toBeUndefined();
    const d = records(s.env, s.fleet, "docs", [], "site");
    await d.batch(Array.from({ length: 600 - short.log.length }, (_, n): Op => ["INSERT INTO log (at, doc, who, what, text, rev) VALUES (?, 'plan', ?, 'drew', ?, ?)", 10_000_000_000_000 + n, CS, `Правка ${n}: ${"уворот ".repeat(20)}`, n + 2]));
    const got = await journal(s);
    expect(got.line).toBe(600);
    expect(got.log.length).toBeGreaterThan(0);
    expect(got.log.length + got.more!).toBe(600);
    expect(got.more).toBeGreaterThan(0);
    expect(JSON.stringify(got.log).length).toBeLessThanOrEqual(ANSWER_MAX + got.log.length + 1);
    // в ответе — новые строки подряд, от самой свежей
    expect(got.log[0]!.id).toBe("log-600");
    expect(got.log.at(-1)!.id).toBe(`log-${600 - got.log.length + 1}`);
    // журнал одного документа режется тем же пределом
    expect((await journal(s, { doc: "plan" })).more).toBeGreaterThan(0);
  });

  // эталон 8 — факт: номер строки журнала растёт с каждой строкой (AUTOINCREMENT)
  it("8 · новое есть: положен документ — журнал «после строки N» отдаёт только его строки, номер больше N", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const { line } = await journal(s);
    result(await put(s, "dodge", page("<p>Уворот.</p>", { title: "Уворот", place: "fight/dodge" })));
    const news = await journal(s, { after: line });
    expect(news.log.map((e) => [e.doc, e.what])).toEqual([["dodge", "drew"]]);
    expect(news.line).toBe(line + 1);
    // журнал одного документа и места — тем же вопросом
    expect((await journal(s, { after: line, doc: "plan" })).log).toEqual([]);
    expect((await journal(s, { after: line, place: "fight/dodge" })).log.map((e) => e.doc)).toEqual(["dodge"]);
  });

  // эталон 19 — факт: «убрать документ» строки журнала не писал — по номеру строки экран держал бы убранное
  it("19 · убран — тоже строка журнала: номер вырос, в реестре документа нет, компьютерам сессий ушёл сигнал; документа нет — отказ", async () => {
    const s = await fleet();
    await fixedPlan(s);
    result(await put(s, "draft", page("<p>черновик</p>", { kind: "view", title: "Черновик" })));
    const { line } = await journal(s);
    const told = () => s.seen.broadcasts.filter((b) => (b.frame as { what?: string }).what === "docs/site").length;
    const before = told();
    result(await s.ask("doc.remove", { doc: "draft" }, "klaptop", CS));
    const news = await journal(s, { after: line });
    expect(news.log).toMatchObject([{ doc: "draft", what: "gone", who: CS, text: "убран: «Черновик»" }]);
    expect(news.line).toBeGreaterThan(line);
    expect((await list(s)).docs.map((d) => d.id)).toEqual(["plan"]);
    expect(told()).toBe(before + 1);
    expect(await s.ask("doc.remove", { doc: "draft" }, "klaptop", CS)).toMatchObject({ ok: false, error: "no_doc" });
  });
});

describe("документы: событие «положен»", () => {
  const CARD = { name: "card", when: "doc", kinds: ["design"], title: "Сверка страницы", text: "Смысл секции несёт рисунок?", to: "lead" };
  /** Флот, у которого в уставе правило-проверка записи документа посту lead; без него — только fixed. */
  async function putFleet(on: unknown[]): Promise<Stand> {
    const { s } = await appliedFleet({ project: "site", posts: { lead: POST }, on, kinds: KINDS, places: PLACES });
    s.state.sessions = [session(CS, "site")];
    return s;
  }
  const tickets = async (s: Stand) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { project: "site" })).tickets;

  // эталон 27 — чьё: слово пользователя 3 дек. («инструменты документации могут запускать задания сверочной сессии») и код (копящий тикет)
  it("эталон 27 · событие «положен»: версия документа — тикет проверяющему от имени автора, предмет — документ; вторая версия при открытой проверке — заметкой в неё; другой документ — свой тикет; вид вне фильтра и флот без правила — без события", async () => {
    const s = await putFleet([CARD]);
    const kind = { kind: "design" };
    result(await put(s, "plan", page(el("p1", P1), kind), { words: WORDS }));
    result(await put(s, "plan", page(el("p1", P1 + " Всегда."), kind), { words: WORDS }));
    result(await put(s, "dodge", page(el("d1", P2), { title: "Уворот", place: "fight/dodge", ...kind }), { words: WORDS }));
    const got = (await tickets(s)).reverse();
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ on: "card", to: "lead", by: CS, key: "plan" });
    expect(got[1]).toMatchObject({ on: "card", key: "dodge" });
    const said = async (id: string) => { const t = await ticketOf(s, id); return [t.text, ...(t.notes ?? []).map((n) => n.text)].join("\n"); };
    expect(await said(got[0]!.id)).toContain("Документ plan, версия 1");
    expect(await said(got[0]!.id)).toContain("Документ plan, версия 2");
    expect(await said(got[0]!.id)).toContain("Смысл секции несёт рисунок?");
    // вид документа вне фильтра правила — события нет
    result(await put(s, "draft", page("<p>Срез.</p>", { kind: "view", title: "Срез" })));
    expect(await tickets(s)).toHaveLength(2);

    const bare = await putFleet([RULE]);
    expect(result<Stored>(await put(bare, "plan", page(el("p1", P1)), { words: WORDS })).rev).toBe(1);
    expect(await tickets(bare)).toEqual([]);
  });

  // эталон 35 — чьё: замер 6 дек. (112 сверок правила card, 19 из 28 с замечаниями — «не исправлено» на версиях, где менялся только рабочий текст)
  it("эталон 35 · правило с asks: тикет даёт версия, где секция, ждущая слова, появилась или сменила слова; рабочий текст, закрепление словом и документ без ждущих — события нет; asks вне when: doc — отказ устава", async () => {
    const s = await putFleet([{ ...CARD, asks: true }]);
    const said = async () => { const [t] = await tickets(s); const full = await ticketOf(s, t!.id); return [full.text, ...(full.notes ?? []).map((n) => n.text)].join("\n"); };
    // первая версия с ждущей секцией — тикет
    result(await put(s, "plan", page(el("p1", P1), { work: "Заметка." })));
    expect(await tickets(s)).toHaveLength(1);
    expect(await said()).toContain("Документ plan, версия 1");
    // правка только рабочего текста — события нет
    expect(result<Stored>(await put(s, "plan", page(el("p1", P1), { work: "Заметка другая." }))).rev).toBe(2);
    expect(await said()).not.toContain("версия 2");
    // ждущая секция сменила слова — событие
    result(await put(s, "plan", page(el("p1", P1 + " Всегда."), { work: "Заметка другая." })));
    expect(await said()).toContain("Документ plan, версия 3");
    // новая ждущая секция — событие
    result(await put(s, "plan", page([el("p1", P1 + " Всегда."), el("p3", "Откат уворота — 1 с")], { work: "Заметка другая." })));
    expect(await said()).toContain("Документ plan, версия 4");
    // секции закреплены словом человека в той же версии и документ без частей: ждущих нет — события нет
    result(await put(s, "dodge", page(el("d1", P2), { title: "Уворот", place: "fight/dodge" }), { said: { who: YURI, words: WORDS } }));
    result(await put(s, "notes", page("<p>Текст.</p>", { title: "Заметки" })));
    expect(await tickets(s)).toHaveLength(1);

    const bad = await appliedFleet({ project: "site", posts: { lead: POST }, on: [], kinds: KINDS });
    bad.file.text = JSON.stringify({ project: "site", posts: { lead: POST }, on: [{ name: "late", when: "done", asks: true, to: "lead" }], kinds: KINDS });
    bad.file.sha = "c2";
    const no = await bad.s.ask("factory.apply", { project: "site", repo: "team/roles" });
    expect(no).toMatchObject({ ok: false, error: "bad_factory" });
    expect(JSON.stringify(no)).toContain("asks");
  });
});

describe("разбор файла страницы", () => {
  // чьё: код
  it("секция-часть — строки содержимого, held и instead читаются; часть на простом элементе — data-tip, а без него — текст элемента одной строкой", async () => {
    const p = await readPage(page([
      `<section data-block id="s1" data-part="s1" data-held="etalon" data-instead="s0"><h2>Уворот</h2><p>Уворот <b>не</b>   прерывает\n удар</p></section>`,
      `<figure><svg viewBox="0 0 600 200"><g data-part="n1" data-tip="Узел боя ждёт уворот"><text>узел</text></g></svg></figure>`,
      `<p data-part="p1">Показ <b>чужой</b>\n части</p>`,
      `<p data-part="p2" data-held="чушь">Замена</p>`,
    ]));
    expect(p.parts).toEqual([
      { id: "s1", words: "## Уворот\nУворот не прерывает удар", block: true, held: "etalon", instead: "s0", pic: 0, out: "УворотУворот не прерывает удар".length },
      { id: "n1", words: "Узел боя ждёт уворот", block: false },
      { id: "p1", words: "Показ чужой части", block: false },
      { id: "p2", words: "Замена", block: false },
    ]);
  });

  // чьё: код
  it("текст style и script в тело не идёт; часть в скрипте и в комментарии — не часть; рабочий текст — отдельно", async () => {
    const p = await readPage(page([
      "<style>p { color: red }</style>",
      `<script>document.body.innerHTML += '<p data-part="s1">x</p>'</script>`,
      `<!-- <p data-part="c1">y</p> -->`,
      "<p>Видимый текст.</p>",
    ], { work: "Рабочая заметка." }));
    expect(p.parts).toEqual([]);
    expect(p.body).toContain("Видимый текст.");
    expect(p.body).not.toContain("color");
    expect(p.body).not.toContain("innerHTML");
    expect(p.body).not.toContain("Рабочая заметка.");
    expect(p.work).toBe("Рабочая заметка.");
  });

  // чьё: код
  it("<title> внутри рисунка — подпись, не имя документа и не текст", async () => {
    const p = await readPage(page(`<svg viewBox="0 0 100 100"><title>Подпись рисунка</title><rect width="1" height="1"/></svg><p>Текст.</p>`, { title: "План боя" }));
    expect(p.title).toBe("План боя");
    expect(p.body).not.toContain("Подпись рисунка");
    expect(p.meta).toMatchObject({ description: "Как идёт бой", "doc-place": "fight", "doc-kind": "design" });
  });
});

// Поиск по документам, как по папке файлов: строки по шаблону и чтение с нужной строки.
// чьё: слово пользователя 1 дек. («апи поиска по документам как если б ты искала по файлам из памяти»), кроме помеченных
describe("поиск строк и чтение отрезком", () => {
  const WORK = ["Первая строка рабочего текста.", "Связка прорыва ценна выходом из кольца, а не уклонением.", "Третья строка."].join("\n");
  const two = async () => {
    const s = await fleet();
    result(await put(s, "plan", page("<p>Бой идёт по шагам.</p>", { work: WORK })));
    result(await put(s, "dodge", page("<p>Уклонение от луча считается по сектору.</p>", { title: "Уворот", about: "Как уворачиваться", place: "fight/dodge", keywords: "луч, редкийтег", work: "Уклонение шагом.\nКувырок — если шаг не успевает." })));
    return s;
  };

  it("эталон 1 · строка найдена: слово из рабочего текста → документ, номер строки, строка", async () => {
    const s = await two();
    const r = await grep(s, "прорыва");
    expect(r.more).toBeUndefined();
    expect(r.found).toHaveLength(1);
    expect(r.found[0]).toMatchObject({ doc: "plan", place: "fight", title: "План боя", hits: 1 });
    expect(r.found[0]!.lines).toEqual([[expect.any(Number), "Связка прорыва ценна выходом из кольца, а не уклонением."]]);
  });

  it("эталон 2 · одна нумерация: строка с номером из поиска читается по этому номеру дословно", async () => {
    const s = await two();
    const found = (await grep(s, "уклонени")).found;
    expect(found.map((d) => [d.doc, d.hits])).toEqual([["dodge", 2], ["plan", 1]]);
    for (const d of found) for (const [n, text] of d.lines!) expect((await get(s, d.doc, undefined, { from: n, lines: 1 })).md).toBe(text);
  });

  // чьё: код — имя, описание, место и теги стоят первыми строками текста для агента
  it("эталон 3 · имя и теги — тоже строки: слово только в тегах → строка 4, слово только в имени → строка 1", async () => {
    const s = await two();
    expect((await grep(s, "редкийтег")).found.map((d) => [d.doc, d.lines!.map(([n]) => n)])).toEqual([["dodge", [4]]]);
    expect((await grep(s, "^# Уворот$")).found.map((d) => [d.doc, d.lines!.map(([n]) => n)])).toEqual([["dodge", [1]]]);
  });

  // чьё: код — закреплённая часть стоит в тексте строкой с пометкой
  it("эталон 4 · закреплённое находится: слово закреплённой части → строка с 🔒", async () => {
    const s = await fleet();
    await fixedPlan(s);
    const [d] = (await grep(s, P1.slice(0, 12))).found;
    expect(d!.doc).toBe("plan");
    expect(d!.lines!.some(([, l]) => l.startsWith("🔒"))).toBe(true);
  });

  it("эталон 5 · место сужает: слово в двух местах, поиск в одном — один документ", async () => {
    const s = await two();
    expect((await grep(s, "уклонени", { place: "fight/dodge" })).found.map((d) => d.doc)).toEqual(["dodge"]);
    expect((await grep(s, "уклонени", { place: "fight" })).found.map((d) => d.doc)).toEqual(["dodge", "plan"]);
  });

  it("эталон 6 · только документы: имена с числом строк, строк нет", async () => {
    const s = await two();
    expect((await grep(s, "уклонени", { mode: "docs" })).found).toEqual([
      { doc: "dodge", place: "fight/dodge", title: "Уворот", hits: 2 },
      { doc: "plan", place: "fight", title: "План боя", hits: 1 },
    ]);
  });

  it("эталон 7 · соседние строки: around 1 — строка до, найденная, строка после", async () => {
    const s = await two();
    const [d] = (await grep(s, "прорыва", { around: 1 })).found;
    const [n] = (await grep(s, "прорыва")).found[0]!.lines![0]!;
    expect(d!.hits).toBe(1);
    expect(d!.lines!.map(([k]) => k)).toEqual([n - 1, n, n + 1]);
    expect(d!.lines!.map(([, l]) => l)).toEqual(WORK.split("\n"));
  });

  // чьё: факт — ответ инструмента длиннее предела модель не получает
  it("эталон 8 · широкий шаблон: совпадений на 60 000 знаков → текста в ответе не больше предела, сказано, сколько не вошло", async () => {
    const s = await fleet();
    const row = (n: number) => `метка ${n} ${"x".repeat(90)}`;
    result(await put(s, "plan", page("<p>Бой.</p>", { work: Array.from({ length: 600 }, (_, n) => row(n)).join("\n") })));
    result(await put(s, "dodge", page("<p>Уворот.</p>", { title: "Уворот", about: "Как уворачиваться", place: "fight/dodge", work: "метка в другом документе" })));
    const r = await grep(s, "метка");
    const size = r.found.reduce((sum, d) => sum + (d.lines ?? []).reduce((x, [, l]) => x + l.length, 0), 0);
    expect(size).toBeLessThanOrEqual(ANSWER_MAX);
    expect(size).toBeGreaterThan(ANSWER_MAX / 2);
    const shown = r.found.reduce((sum, d) => sum + (d.lines ?? []).length, 0);
    expect(r.found.reduce((sum, d) => sum + d.hits, 0)).toBe(601);
    expect(r.more).toEqual({ docs: 0, hits: 601 - shown });
    // узкий шаблон — всё вошло, счёта «не вошло» нет
    expect((await grep(s, "метка 599 ")).more).toBeUndefined();
  });

  it("эталон 9 · негодный шаблон: «(» — отказ bad_pattern словом", async () => {
    const s = await two();
    const r = await s.ask("doc.grep", { project: "site", pattern: "(" });
    expect(r).toMatchObject({ ok: false, error: "bad_pattern" });
    expect(JSON.stringify(r)).toContain("шаблон не разобран");
  });

  it("эталон 10 · отрезок: с названной строки, сколько названо; total — строк в документе", async () => {
    const s = await two();
    const whole = await get(s, "plan"), all = whole.md.split("\n");
    expect(whole.total).toBe(all.length);
    expect(whole.next).toBeUndefined();
    const cut = await get(s, "plan", undefined, { from: 3, lines: 2 });
    expect(cut.md).toBe(all.slice(2, 4).join("\n"));
    expect(cut.total).toBe(all.length);
    expect(cut.next).toBeUndefined();
    // до конца: без lines
    expect((await get(s, "plan", undefined, { from: all.length })).md).toBe(all.at(-1));
  });

  // чьё: факт — документ на 65 000 знаков в один ответ не помещается
  it("эталон 11 · длинный документ: без отрезка — начало в пределе и «дальше с»; чтение по next даёт весь текст дословно", async () => {
    const s = await fleet();
    const rows = Array.from({ length: 650 }, (_, n) => `строка ${n} ${"y".repeat(90)}`);
    result(await put(s, "plan", page("<p>Бой.</p>", { work: rows.join("\n") })));
    const pages: Got[] = [];
    for (let from: number | undefined = 1; from !== undefined; from = pages.at(-1)!.next) pages.push(await get(s, "plan", undefined, { from }));
    expect(pages.length).toBeGreaterThan(3);
    for (const p of pages) expect(p.md.length).toBeLessThanOrEqual(ANSWER_MAX);
    const all = pages.map((p) => p.md).join("\n").split("\n");
    expect(all).toHaveLength(pages[0]!.total);
    expect(all.filter((l) => l.startsWith("строка "))).toEqual(rows);
    // строка длиннее предела входит целиком: чтение «дальше с» всегда доходит до конца
    result(await put(s, "dodge", page("<p>Уворот.</p>", { title: "Уворот", about: "Как уворачиваться", place: "fight/dodge", work: `${"z".repeat(ANSWER_MAX + 10)}\nконец` })));
    let last = await get(s, "dodge"), turns = 1;
    while (last.next !== undefined) { last = await get(s, "dodge", undefined, { from: last.next }); turns++; }
    expect(last.md.endsWith("конец")).toBe(true);
    expect(turns).toBeLessThan(6);
  });
});

// Что сессия проекта получает от документов: скилы, закреплённое в промпт, индекс. Номер эталона — номер в дизайне
// «Скилы из документов»; чьё: слово пользователя 1 дек. (дизайн), кроме помеченных.
describe("скилы из документов: что должна иметь сессия", () => {
  const skill = (title: string, about: string, body: string | string[] = "<p>Шаги скила.</p>", work?: string) =>
    page(body, { kind: "skill", title, about, place: "", ...(work !== undefined ? { work } : {}) });
  /** Документ с тегами в месте place: имя и описание — от его id. */
  const tagged = (doc: string, place: string, keywords?: string, body: string | string[] = "<p>текст</p>", kind = "design") =>
    page(body, { title: `Док ${doc}`, about: `про ${doc}`, place, kind, ...(keywords ? { keywords } : {}) });

  it("эталон 1 · скил — документ вида с пометкой: два документа вида skill → в skills двое: имя, описание, текст", async () => {
    const s = await fleet();
    result(await put(s, "review", skill("Ревью", "Как делать ревью", "<p>Прочти дифф целиком.</p>")));
    result(await put(s, "deploy", skill("Выкладка", "Как выкладывать", "<p>Выкладывает только CI.</p>")));
    result(await put(s, "plan", page("<p>Бой.</p>")));
    const { skills } = await brief(s);
    expect(skills.map((x) => [x.doc, x.about, x.rev, x.by]).sort()).toEqual([["deploy", "Как выкладывать", 1, CS], ["review", "Как делать ревью", 1, CS]]);
    expect(skills.find((x) => x.doc === "review")!.text).toContain("Прочти дифф целиком.");
    expect(skills.find((x) => x.doc === "deploy")!.text).toContain("Выкладывает только CI.");
  });

  it("эталон 2 · текст скила: закреплённая и предложенная секции и рабочие шаги → skills[].text несёт 🔒, 🟡 и шаги — тот же текст, что doc.get", async () => {
    const s = await fleet();
    const STEPS = "1. прочти дифф\n2. запусти тесты";
    result(await put(s, "review", skill("Ревью", "Как делать ревью", [el("k1", "Ревью — до слияния"), el("k2", "Ревью — двумя глазами")], STEPS), { words: WORDS }));
    result(await say(s, [{ part: "k1", word: "yes" }]));
    const [r] = (await brief(s)).skills;
    expect(r!.text.split("\n")).toContain("🔒 **Ревью — до слияния** — на слове");
    expect(r!.text.split("\n").some((l) => l.startsWith("🟡 **Ревью — двумя глазами** — предложено"))).toBe(true);
    expect(r!.text).toContain(STEPS);
    expect(r!.text).toBe((await get(s, "review")).md);
  });

  it("эталон 3 · промпт: корень — всем: без тегов в prompt закреплённое документов корня дословно; предложенного, рабочего текста, мест ниже и скилов нет", async () => {
    const s = await fleet();
    const R1 = "Бой идёт в реальном времени", R1LINE = "Пауз нет ни в одном режиме", R2 = "Сохранение — раз в минуту", WORK = "Счёт ведётся по кадрам.";
    result(await put(s, "rules", page([el("r1", R1, "", [R1LINE]), el("r2", R2)], { title: "Правила", place: "", work: WORK }), { words: WORDS }));
    result(await put(s, "plan", page(el("p1", P1)), { words: WORDS }));
    result(await put(s, "review", skill("Ревью", "Как делать ревью", el("k1", "Ревью — до слияния")), { words: WORDS }));
    result(await say(s, [{ part: "r1", word: "yes" }, { part: "p1", word: "yes" }, { part: "k1", word: "yes" }]));
    const { prompt } = await brief(s);
    expect(prompt).toEqual([{ doc: "rules", part: "r1", title: R1, place: "", at: expect.any(Number), text: R1LINE }]);
    const all = JSON.stringify(prompt);
    expect(all).not.toContain(R2);
    expect(all).not.toContain(WORK);
  });

  it("эталон 4 · промпт по тегам: тег «бой» → закреплённое его документа есть и несёт tag; документа другого тега — нет", async () => {
    const s = await fleet();
    const U1 = "Кнопка уворота видна всегда";
    result(await put(s, "plan", tagged("plan", "fight", "бой", el("p1", P1)), { words: WORDS }));
    result(await put(s, "screen", tagged("screen", "fight", "ui", el("u1", U1)), { words: WORDS }));
    result(await say(s, [{ part: "p1", word: "yes" }, { part: "u1", word: "yes" }]));
    const fight = (await brief(s, ["бой"])).prompt;
    expect(fight).toEqual([expect.objectContaining({ doc: "plan", part: "p1", title: P1, place: "fight", tag: "бой", text: "" })]);
    // без тега сессии закреплённое места ниже корня не приходит
    expect((await brief(s)).prompt).toEqual([]);
  });

  it("эталон 5 · индекс — указатель: 3 места, 5 документов → шапка, 3 строки-заголовка и 5 строк «- [имя](page/id) — описание» под своим местом", async () => {
    const s = await fleet();
    const docs: Array<[string, string]> = [["rules", ""], ["plan", "fight"], ["plan2", "fight"], ["dodge", "fight/dodge"], ["dodge2", "fight/dodge"]];
    for (const [doc, place] of docs) result(await put(s, doc, tagged(doc, place, "бой")));
    const { index } = await brief(s, ["бой"]);
    expect(index[0]!.text.startsWith("# Документы проекта «Сайт»\n")).toBe(true);
    expect(index.slice(1).map((l) => l.doc ?? l.text)).toEqual(["## Корень проекта (at/)", "rules", "## Бой (at/fight)", "plan", "plan2", "## Уворот (at/fight/dodge)", "dodge", "dodge2"]);
    for (const [doc] of docs) expect(index.find((l) => l.doc === doc)).toEqual({ text: `- [Док ${doc}](page/${doc}) — про ${doc}`, doc, rev: 1, by: CS });
  });

  it("эталон 6 · индекс без содержимого: слов закреплённой секции в строках индекса нет", async () => {
    const s = await fleet();
    const LINE = "Неуязвимость кончается до конца удара";
    result(await put(s, "plan", tagged("plan", "fight", "бой", el("p1", P1, "", [LINE])), { words: WORDS }));
    result(await say(s, [{ part: "p1", word: "yes" }]));
    const b = await brief(s, ["бой"]), index = b.index;
    expect(indexed(b)).toEqual(["plan"]);
    const text = index.map((l) => l.text).join("\n");
    expect(text).not.toContain(P1);
    expect(text).not.toContain(LINE);
  });

  it("эталон 7 · индекс по тегам: документ с тегом сессии — есть; с тегом index: true — есть и без тегов сессии; без тега — нет", async () => {
    const s = await fleet();
    result(await put(s, "plan", tagged("plan", "fight", "бой")));
    result(await put(s, "common", tagged("common", "", "общее")));
    result(await put(s, "screen", tagged("screen", "fight", "ui")));
    result(await put(s, "bare", tagged("bare", "")));
    expect(indexed(await brief(s, ["бой"]))).toEqual(["common", "plan"]);
    expect(indexed(await brief(s))).toEqual(["common"]);
  });

  it("эталон 8 · не идут в индекс: документ вида many, документ-скил и одноразовый без частей — строк о них нет; одноразовый с частью — есть", async () => {
    const s = await fleet();
    result(await put(s, "plan", tagged("plan", "fight", "бой")));
    result(await put(s, "e1", tagged("e1", "fight", "бой", "<p>эталон</p>", "etalon")));
    result(await put(s, "review", tagged("review", "", "бой", "<p>шаги</p>", "skill")));
    result(await put(s, "v1", tagged("v1", "fight", "бой", "<p>срез</p>", "view")));
    result(await put(s, "v2", tagged("v2", "fight", "бой", el("v2a", "Срез показывает дыру"), "view"), { words: WORDS }));
    const b = await brief(s, ["бой"]), index = b.index;
    expect(indexed(b)).toEqual(["plan", "v2"]);
    const text = index.map((l) => l.text).join("\n");
    for (const doc of ["e1", "review", "v1"]) expect(text).not.toContain(`page/${doc}`);
  });

  it("эталон 10 · длинная строка индекса: строка документа 151 знак — версия принята, замечание «описание»; 150 — нет", async () => {
    const s = await fleet();
    const head = "- [План боя](page/plan) — ", about = (n: number) => "о".repeat(n - head.length);
    const long = result<Stored>(await put(s, "plan", page("<p>Бой.</p>", { about: about(LINE_MAX + 1) })));
    expect(long.rev).toBe(1);
    expect(long.notes.map((n) => n.sign)).toEqual(["описание"]);
    const edge = result<Stored>(await put(s, "plan", page("<p>Бой.</p>", { about: about(LINE_MAX) }), { why: "короче" }));
    expect(edge.rev).toBe(2);
    expect(edge.notes).toEqual([]);
  });

  it("эталон 11 · тег вне словаря: версия принята, замечание «тег»; doc.session с таким тегом называет его в unknown", async () => {
    const s = await fleet();
    const r = result<Stored>(await put(s, "plan", page("<p>Бой.</p>", { keywords: "бой, чужой" })));
    expect(r.rev).toBe(1);
    const tags = r.notes.filter((n) => n.sign === "тег");
    expect(tags).toHaveLength(1);
    expect(tags[0]!.text).toContain("«чужой»");
    const b = await brief(s, ["чужой", "бой"]);
    expect(b.unknown).toEqual(["чужой"]);
    expect(indexed(b)).toEqual(["plan"]);
  });

  it("эталон 12 · секция закрепляется: «да» у предложенной секции → часть закреплена, title — заголовок, text — строки секции", async () => {
    const s = await fleet();
    const html = page(`<section data-block id="p1" data-part="p1"><h2>Уворот</h2><ul><li>не прерывает удар</li><li>длится 0.5 с</li></ul><p>Так решено на прогоне.</p></section>`);
    result(await put(s, "plan", html, { words: WORDS }));
    expect(await partOf(s, "p1")).toMatchObject({ state: "ask" });
    result(await say(s, [{ part: "p1", word: "yes" }]));
    expect(await partOf(s, "p1")).toMatchObject({ state: "none", title: "Уворот", text: "## Уворот\n- не прерывает удар\n- длится 0.5 с\nТак решено на прогоне." });
  });

  it("эталон 13 · замок секции: текст закреплённой секции изменён → fixed_changed, версия прежняя; изменена соседняя рабочая секция → принято", async () => {
    const s = await fleet();
    const work = (line: string) => `<section data-block id="notes"><h2>Рабочее</h2><p>${line}</p></section>`;
    result(await put(s, "plan", page([el("p1", P1, "", ["Удар идёт до конца"]), work("Счёт по кадрам.")]), { words: WORDS }));
    result(await say(s, [{ part: "p1", word: "yes" }]));
    expect(await put(s, "plan", page([el("p1", P1, "", ["Удар можно прервать"]), work("Счёт по кадрам.")]), { why: "поменял" })).toMatchObject({ ok: false, error: "fixed_changed" });
    expect((await get(s, "plan")).doc.rev).toBe(1);
    expect(result<Stored>(await put(s, "plan", page([el("p1", P1, "", ["Удар идёт до конца"]), work("Счёт по тикам.")]), { why: "рабочее" })).rev).toBe(2);
    expect((await get(s, "plan")).md).toContain("Счёт по тикам.");
    expect(await partOf(s, "p1")).toMatchObject({ text: textOf(P1, ["Удар идёт до конца"]), state: "none" });
  });

  it("эталон 24 · строка документа — одна форма: строка документа в doc.list.index места совпадает с его строкой в doc.session.index", async () => {
    const s = await fleet();
    result(await put(s, "plan", page("<p>Бой.</p>", { keywords: "бой" })));
    const line = (await brief(s, ["бой"])).index.find((l) => l.doc === "plan")!.text;
    expect(line).toBe("- [План боя](page/plan) — Как идёт бой");
    expect((await indexOf(s, { place: "fight" })).split("\n")).toContain(line);
  });

  it("эталон 31 · слова «нет» нет: doc.say со словом no — отказ; drop у предложенной части — no_part, часть на месте", async () => {
    const s = await fleet();
    result(await put(s, "plan", page(el("p1", P1)), { words: WORDS }));
    expect(await s.ask("doc.say", { project: "site", says: [{ part: "p1", word: "no" }] })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await say(s, [{ part: "p1", word: "drop" }])).toMatchObject({ ok: false, error: "no_part" });
    expect(await partOf(s, "p1")).toMatchObject({ state: "ask", text: textOf(P1) });
    expect((await logOf(s, { doc: "plan" })).map((e) => e.what)).toEqual(["drew", "offer"]);
  });

  it("эталон 32 · «длинно»: секция ждёт слова, строка 151 знак → замечание с частью, и в следующей версии тоже; 150 знаков — нет; секция, закреплённая словом человека в этой версии, — нет", async () => {
    const s = await fleet();
    const LONG = "д".repeat(LINE_MAX + 1), EDGE = "д".repeat(LINE_MAX);
    const long = (r: Stored) => r.notes.filter((n) => n.sign === "длинно").map((n) => n.part);
    expect(long(result<Stored>(await put(s, "plan", page(el("p1", P1, "", [LONG])), { words: WORDS })))).toEqual(["p1"]);
    expect(long(result<Stored>(await put(s, "plan", page(el("p1", P1, "", [LONG])), { why: "вторая", words: WORDS })))).toEqual(["p1"]);
    expect(long(result<Stored>(await put(s, "dodge", page(el("d1", P2, "", [EDGE]), { title: "Уворот", place: "fight/dodge" }), { words: WORDS })))).toEqual([]);
    const fixedNow = result<Stored>(await put(s, "rules", page(el("r1", "Бой идёт в реальном времени", "", [LONG]), { title: "Правила", place: "" }), { said: { who: YURI, words: "бой в реальном времени" } }));
    expect(long(fixedNow)).toEqual([]);
    expect(await partOf(s, "r1")).toMatchObject({ state: "none" });
  });

  // чьё: слово пользователя 2 дек. — «я должен проверять рисунки, а не текст», «ограничения по размерам и в ширину, и в длину»
  it("эталон 33 · рисунок секции под карточку телефона: секция ждёт слова, рисунок шире 360 → «ширина», выше 480 → «высота», рисунка нет → «рисунок», все с частью; 360 × 480 — замечаний нет; рабочая секция и закреплённая этой версией — нет", async () => {
    const s = await fleet();
    const pic = (w: number, h = 200) => `<svg viewBox="0 0 ${w} ${h}"><rect width="10" height="10"/></svg>`;
    const size = (r: Stored) => r.notes.filter((n) => ["ширина", "высота", "рисунок"].includes(n.sign)).map((n) => `${n.sign} ${n.part}`);
    expect(size(result<Stored>(await put(s, "plan", page([el("p1", P1, "", [], pic(730)), el("p2", P2, "", [], pic(360, 481)), el("p3", "Откат уворота — 1 с", "", [], "")]), { words: WORDS })))).toEqual(["ширина p1", "высота p2", "рисунок p3"]);
    expect(size(result<Stored>(await put(s, "dodge", page([el("d1", "Кувырок — окно времени", "", [], pic(360, 480)), `<section data-block id="free">${pic(730, 900)}</section>`, `<section data-block id="text"><p>без рисунка</p></section>`], { title: "Уворот", place: "fight/dodge" }), { words: WORDS })))).toEqual([]);
    const fixedNow = result<Stored>(await put(s, "rules", page([el("r1", "Бой идёт в реальном времени", "", [], pic(730, 900)), el("r2", "Пауз в бою нет", "", [], "")], { title: "Правила", place: "" }), { said: { who: YURI, words: "бой в реальном времени" } }));
    expect(size(fixedNow)).toEqual([]);
  });

  it("эталон 34 · источник хранится: у части в doc.list есть src.words — слова, названные при записи; в text секции их нет", async () => {
    const s = await fleet();
    result(await put(s, "plan", page(el("p1", P1)), { words: WORDS }));
    const p = await partOf(s, "p1");
    expect(p?.src?.words).toBe(WORDS);
    expect(p?.text).toBe(textOf(P1));
    expect(p?.text).not.toContain(WORDS);
  });

  // чьё: код — устав проверяет теги постов по словарю
  it("пост с тегом вне словаря — ошибка устава bad_factory: posts.<имя>.tags называет тег", async () => {
    const s = await factoryFleet({ text: JSON.stringify({ project: "site", posts: { lead: { ...POST, tags: ["бой", "чужой"] } }, tags: [{ name: "бой" }] }), sha: "c1" });
    const r = await s.ask("factory.apply", { project: "site", repo: "team/roles" });
    expect(r).toMatchObject({ ok: false, error: "bad_factory" });
    expect(r.why).toContain("posts.lead.tags: тега чужой нет в словаре tags");
    expect(r.why).not.toContain("тега бой");
  });
});

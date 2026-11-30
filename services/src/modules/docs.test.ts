// Эталоны службы «Документы» (дизайн «Документы», слово пользователя 29–30 нояб.): закреплённое — замок, слово только человека,
// источник закреплённого, тикет правила fixed, «нет» и «снять», документ целиком, проверка, оглавление, текст для агента, журнал;
// разметка страницы, stale, ответ странице и отказы входа — «чьё: код».
import { describe, expect, it } from "vitest";
import type { Entity, LogEntry, Part, Ref, Reply, SessionRow, Ticket } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";

/** Сессия-автор документов: она в проекте «site», выкладывает сайт фабрики и кладёт документы. */
const CS = "design@laptop";
/** Сессия без проекта. */
const LONER = "loner@laptop";
const YURI = "~yuri@example.com";
const SITE = "factory";
const POST = { at: "@laptop", cwd: "~/work/lead", key: "claude", model: "claude-opus-5-5", for: "1d" };
const RULE = { name: "fixed", title: "Свести к закреплённому", to: "lead" };
const KINDS = [
  { name: "design", title: "Дизайны", one: "дизайн" },
  { name: "etalon", title: "Эталоны", one: "эталон", many: true },
  { name: "view", title: "Срезы", one: "срез", once: true },
  { name: "flow", title: "Флоу", one: "флоу", must: [{ name: "scene", title: "Картинка" }] },
];
const PLACES = [{ path: "fight", title: "Бой" }, { path: "fight/dodge", title: "Уворот" }];

const session = (callsign: string, project?: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", ...(project ? { project } : {}) }, by: YURI, since: 1 });

/** Флот с применённым уставом проекта «site»: пост lead, виды, места; rule — правило входа fixed, site — сайт фабрики. */
async function fleet(o: { rule?: boolean; site?: boolean } = {}): Promise<Stand> {
  const { rule = true, site = true } = o;
  const { s } = await appliedFleet({ project: "site", posts: { lead: POST }, on: rule ? [RULE] : [], ...(site ? { site: SITE } : {}), kinds: KINDS, places: PLACES });
  s.state.sessions = [session(CS, "site"), session(LONER)];
  return s;
}

/** Выложить сайт файлами «путь → содержимое» от машины: содержимое — в хранилище флота, запись сайта — целиком. Ответ — адрес сайта. */
async function publish(s: Stand, files: Record<string, string>, o: { name?: string; callsign?: string } = {}): Promise<string> {
  const list = [];
  for (const [path, text] of Object.entries(files)) {
    const f = await store(s.env, s.fleet, path, new TextEncoder().encode(text));
    list.push({ path, hash: f.hash, size: f.size });
  }
  const r = await s.ask("sites.put", { name: o.name ?? SITE, callsign: o.callsign ?? CS, files: list }, "klaptop");
  expect(r).toMatchObject({ ok: true });
  return (r.result as { url: string }).url;
}

/** Страница документа: заголовок и элементы. */
const html = (...body: string[]) => `<!doctype html><html><body><h1>Документ</h1>\n${body.join("\n")}\n</body></html>`;
const anchor = (id: string, text: string) => `<p data-part="${id}">${text}</p>`;

const P1 = "Уворот не прерывает удар", P2 = "Неуязвимость — 0.3 с", WORDS = "уворот не должен прерывать удар";
const PLAN = { doc: "plan", place: "fight", kind: "design", title: "План боя", about: "Как идёт бой", page: "pages/plan.html", why: "первая версия" };

/** Положить документ от сессии-автора. */
const put = (s: Stand, fields: Record<string, unknown> = {}) => s.ask("doc.put", { ...PLAN, ...fields }, "klaptop", CS);
/** Слова человека (по умолчанию — Юра со своего устройства). */
const say = (s: Stand, says: { part?: string; doc?: string; word: "yes" | "no" | "drop" }[], as = "kyura1", sayAs?: string) => s.ask("doc.say", { project: "site", says }, as, sayAs);
const result = <T>(r: Reply): T => {
  expect(r).toMatchObject({ ok: true });
  return r.result as T;
};
type Listed = { docs: Entity[]; parts: Part[]; refs: Ref[]; index: string };
const list = async (s: Stand, place?: string, q?: string) => result<Listed>(await s.ask("doc.list", { project: "site", ...(place !== undefined ? { place } : {}), ...(q ? { q } : {}) }));
const get = async (s: Stand, doc: string, rev?: number) => result<{ doc: Entity; parts: Part[]; md: string }>(await s.ask("doc.get", { project: "site", doc, ...(rev !== undefined ? { rev } : {}) }));
const logOf = async (s: Stand, fields: Record<string, unknown> = {}) => result<{ log: LogEntry[] }>(await s.ask("doc.log", { project: "site", ...fields })).log;
const partOf = async (s: Stand, id: string) => (await list(s)).parts.find((p) => p.id === id);
const ticketOf = async (s: Stand, id: string) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { ticket: id })).tickets[0]!;
/** Запрос страницы к своему сайту: какие части у неё. */
const parts = async (s: Stand, url: string, body: unknown) => {
  const r = await s.http(new URL("/_sb/parts", url).href, { method: "POST", body: JSON.stringify(body) });
  expect(r.status).toBe(200);
  return (await r.json()) as { rows: (Part & { word: string; docTitle: string; heldWord?: string; shown: { id: string; title: string }[] })[]; own: string | null; gone: string[]; say: Record<string, string> };
};

/** Документ plan с предложением p1 на странице, p1 закреплён словом Юры. */
async function fixedPlan(s: Stand, offer: Record<string, unknown> = {}) {
  await publish(s, { "pages/plan.html": html(anchor("p1", P1)) });
  result(await put(s, { words: WORDS, offers: [{ id: "p1", text: P1, ...offer }] }));
  return result<{ ticket?: string }>(await say(s, [{ part: "p1", word: "yes" }]));
}

describe("документы: замок и слово человека", () => {
  // эталон 1 — чьё: слово пользователя (закреплено = замок)
  it("эталон 1 · версия без якоря закреплённой части не принимается: fixed_missing; документ и часть остались как были", async () => {
    const s = await fleet();
    await fixedPlan(s);
    await publish(s, { "pages/plan.html": html("<p>Уворот прерывает удар</p>") });
    const r = await put(s, { why: "убрал правило", free: "переписано" });
    expect(r).toMatchObject({ ok: false, error: "fixed_missing" });
    expect(r.why).toContain("p1");
    const got = await get(s, "plan");
    expect(got.doc.rev).toBe(1);
    expect(got.parts.find((p) => p.id === "p1")).toMatchObject({ text: P1, state: "none" });
    expect(got.parts.some((p) => p.state === "free")).toBe(false);
  });

  // эталон 2 — чьё: слово пользователя (закрепляет только человек)
  it("эталон 2 · doc.say от сессии — no_word, часть ждёт слова; от человека — проходит", async () => {
    const s = await fleet();
    await publish(s, { "pages/plan.html": html(anchor("p1", P1)) });
    result(await put(s, { offers: [{ id: "p1", text: P1 }] }));
    expect(await say(s, [{ part: "p1", word: "yes" }], "klaptop", CS)).toMatchObject({ ok: false, error: "no_word" });
    expect((await partOf(s, "p1"))?.state).toBe("ask");
    result(await say(s, [{ part: "p1", word: "yes" }], "kanya1"));
    expect((await partOf(s, "p1"))?.state).toBe("none");
  });

  // эталон 3 — чьё: слово пользователя (закреплённое и есть источник)
  it("эталон 3 · после «да» источник части — человек, слова из doc.put и сессия-автор; без held — none, с held — work", async () => {
    const s = await fleet();
    await publish(s, { "pages/plan.html": html(anchor("p1", P1), anchor("p2", P2)) });
    result(await put(s, { words: WORDS, offers: [{ id: "p1", text: P1 }, { id: "p2", text: P2, held: "code" }] }));
    // до слова источник — сессия, которая предложила
    expect((await partOf(s, "p1"))?.src).toMatchObject({ who: CS, words: WORDS, session: CS });
    result(await say(s, [{ part: "p1", word: "yes" }, { part: "p2", word: "yes" }]));
    const got = await list(s);
    const p1 = got.parts.find((p) => p.id === "p1")!, p2 = got.parts.find((p) => p.id === "p2")!;
    expect(p1).toMatchObject({ state: "none", src: { who: YURI, words: WORDS, session: CS } });
    expect(p1.held).toBeUndefined();
    expect(p2).toMatchObject({ state: "work", held: "code", src: { who: YURI, words: WORDS, session: CS } });
    expect(typeof p1.src?.at).toBe("number");
  });

  // эталон 4 — чьё: слово пользователя (сверка — процесс фабрики)
  it("эталон 4 · «да» заводит тикет правила fixed посту правила и пишет его у части; второе «да» при открытом тикете — тот же номер; без правила — без тикета", async () => {
    const s = await fleet();
    const first = await fixedPlan(s);
    expect(first.ticket).toMatch(/^site-\d+$/);
    expect((await partOf(s, "p1"))?.ticket).toBe(first.ticket);
    const t = await ticketOf(s, first.ticket!);
    expect(t).toMatchObject({ on: "fixed", to: "lead", title: "Свести к закреплённому", by: ".docs" });
    expect(t.text).toContain(P1);
    expect(t.text).toContain("написать проверку");
    expect(t.state).not.toBe("done");

    // второе «да», пока тикет открыт, копится в нём заметкой
    await publish(s, { "pages/plan.html": html(anchor("p1", P1), anchor("p2", P2)) });
    result(await put(s, { why: "вторая", offers: [{ id: "p2", text: P2 }] }));
    const second = result<{ ticket?: string }>(await say(s, [{ part: "p2", word: "yes" }]));
    expect(second.ticket).toBe(first.ticket);
    expect((await partOf(s, "p2"))?.ticket).toBe(first.ticket);
    expect((await ticketOf(s, first.ticket!)).notes?.some((n) => n.text.includes(P2))).toBe(true);

    // правила fixed в уставе нет — закрепление проходит, тикета нет
    const bare = await fleet({ rule: false });
    expect(await fixedPlan(bare)).toEqual({});
    const p = await partOf(bare, "p1");
    expect(p?.state).toBe("none");
    expect(p?.ticket).toBeUndefined();
    expect(result<{ tickets: Ticket[] }>(await bare.ask("ticket.list", { project: "site" })).tickets).toHaveLength(0);
  });

  // эталон 5 — чьё: слово пользователя («нет» убирает блок целиком)
  it("эталон 5 · «нет»: части нет в doc.list, страница получает её в gone", async () => {
    const s = await fleet();
    const url = await publish(s, { "pages/plan.html": html(anchor("p1", P1)) });
    result(await put(s, { offers: [{ id: "p1", text: P1 }] }));
    result(await say(s, [{ part: "p1", word: "no" }]));
    const got = await list(s);
    expect(got.parts.find((p) => p.id === "p1")).toBeUndefined();
    expect(got.docs.find((d) => d.id === "plan")?.state).not.toBe("ask");
    const r = await parts(s, url, { ids: ["p1"], page: "pages/plan.html" });
    expect(r.gone).toEqual(["p1"]);
    expect(r.rows).toEqual([]);
    expect((await logOf(s, { doc: "plan" }))[0]).toMatchObject({ what: "no", part: "p1", who: YURI });
  });

  // эталон 6 — чьё: слово пользователя («снять»)
  it("эталон 6 · «снять» убирает закреплённую часть, замок снят; в журнале строка drop", async () => {
    const s = await fleet();
    await fixedPlan(s);
    result(await say(s, [{ part: "p1", word: "drop" }]));
    expect(await partOf(s, "p1")).toBeUndefined();
    expect((await logOf(s, { doc: "plan" }))[0]).toMatchObject({ what: "drop", part: "p1", who: YURI, text: P1 });
    // замка больше нет: версия без элемента части принимается
    await publish(s, { "pages/plan.html": html("<p>иначе</p>") });
    expect(result<{ rev: number }>(await put(s, { why: "без правила" })).rev).toBe(2);
  });

  // эталон 7 — чьё: слово пользователя (документ-источник закреплён целиком)
  it("эталон 7 · целиком: изменённая страница — отказ whole; прежняя страница с новой свободной частью — проходит, rev растёт", async () => {
    const s = await fleet();
    const page = html("<p>Исход</p>");
    await publish(s, { "pages/plan.html": page });
    result(await put(s, { free: "Первая запись." }));
    result(await say(s, [{ doc: "plan", word: "yes" }]));
    expect((await get(s, "plan")).parts.find((p) => p.whole)).toMatchObject({ id: "whole-plan", state: "ok", whole: true });

    await publish(s, { "pages/plan.html": html("<p>Исход поменян</p>") });
    expect(await put(s, { why: "поменял" })).toMatchObject({ ok: false, error: "whole" });
    expect((await get(s, "plan")).doc.rev).toBe(1);

    await publish(s, { "pages/plan.html": page });
    expect(result<{ rev: number }>(await put(s, { why: "уточнил", free: "Уточнение." })).rev).toBe(2);
    expect((await get(s, "plan")).md).toContain("Уточнение.");
  });

  // эталон 8 — чьё: слово пользователя (закреплено = замок + проверка)
  it("эталон 8 · doc.check: bad с note — bad и note у части; ok — ok; предложенная часть — no_part", async () => {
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

    await publish(s, { "pages/plan.html": html(anchor("p1", P1), anchor("p2", P2)) });
    result(await put(s, { why: "вторая", offers: [{ id: "p2", text: P2 }] }));
    expect(await check({ part: "p2", state: "ok" })).toMatchObject({ ok: false, error: "no_part" });
    expect(await check({ part: "nope", state: "ok" })).toMatchObject({ ok: false, error: "no_part" });
    expect((await partOf(s, "p2"))?.state).toBe("ask");
  });
});

describe("документы: оглавление и текст для агента", () => {
  // эталон 9 — чьё: слово пользователя (отбор в оглавление по типу)
  it("эталон 9 · оглавление: many — числом, once без закреплённого — вне оглавления числом, once с предложением — стоит, обычный вид — всегда", async () => {
    const s = await fleet();
    await publish(s, {
      "pages/rules.html": html("<p>правила</p>"),
      "pages/e1.html": html("<p>эталон 1</p>"),
      "pages/e2.html": html("<p>эталон 2</p>"),
      "pages/v1.html": html("<p>срез</p>"),
      "pages/v2.html": html(anchor("v2a", "Срез показывает дыру")),
    });
    const at = (doc: string, kind: string, title: string, extra: Record<string, unknown> = {}) => put(s, { doc, kind, title, place: "", page: `pages/${doc}.html`, about: `про ${doc}`, ...extra });
    result(await at("rules", "design", "Правила"));
    result(await at("e1", "etalon", "Эталон один"));
    result(await at("e2", "etalon", "Эталон два"));
    result(await at("v1", "view", "Срез пустой"));
    result(await at("v2", "view", "Срез с предложением", { offers: [{ id: "v2a", text: "Срез показывает дыру" }] }));
    const { index } = await list(s);
    expect(index).toContain("## Документы");
    expect(index).toContain("- **Правила** (page/rules) — дизайн: про rules");
    expect(index).toContain("- Эталоны: 2");
    expect(index).not.toContain("(page/e1)");
    expect(index).not.toContain("(page/v1)");
    expect(index).toContain("- вне оглавления: 1");
    expect(index).toContain("- **Срез с предложением** (page/v2)");
    expect(index).toContain("## Ждёт слова\n🟡 Срез показывает дыру — документ «Срез с предложением» (page/v2)");
  });

  // эталон 10 — чьё: слово пользователя (оглавление: всё закреплённое дословно)
  it("эталон 10 · оглавление корня держит закреплённое вложенного места дословно под его строкой; вложенное место — закреплённое сверху с «сверху:»", async () => {
    const s = await fleet();
    const D1 = "Уворот — 0.3 с неуязвимости";
    await publish(s, { "pages/plan.html": html(anchor("p1", P1)), "pages/dodge.html": html(anchor("d1", D1)) });
    result(await put(s, { offers: [{ id: "p1", text: P1 }] }));
    result(await put(s, { doc: "dodge", place: "fight/dodge", title: "Уворот", about: "Как уворачиваться", page: "pages/dodge.html", offers: [{ id: "d1", text: D1 }] }));
    result(await say(s, [{ part: "p1", word: "yes" }, { part: "d1", word: "yes" }]));

    const root = (await list(s)).index;
    expect(root).toContain("## Внутри");
    expect(root).toContain(`- Бой (at/fight)\n  🔒 ${P1} — на слове; документ «План боя» (page/plan)\n  - Уворот (at/fight/dodge)\n    🔒 ${D1} — на слове; документ «Уворот» (page/dodge)`);
    expect(root).not.toContain("## Действует здесь");

    const dodge = (await list(s, "fight/dodge")).index;
    expect(dodge).toContain("## Действует здесь");
    expect(dodge).toContain(`🔒 ${D1} — на слове; документ «Уворот» (page/dodge)`);
    expect(dodge).toContain(`🔒 ${P1} — на слове; документ «План боя» (page/plan), сверху: Бой`);
  });

  // эталон 11 — чьё: слово пользователя (md — версия для агента)
  it("эталон 11 · md: 🔒, 🟡, свободный абзац и «откуда:»; rev 1 после второй публикации — текст первой; нет версии — no_doc", async () => {
    const s = await fleet();
    await publish(s, { "pages/plan.html": html(anchor("p1", P1), anchor("p2", P2)) });
    result(await put(s, { words: WORDS, free: "Первый абзац.", offers: [{ id: "p1", text: P1 }, { id: "p2", text: P2 }] }));
    result(await say(s, [{ part: "p1", word: "yes" }]));
    result(await put(s, { why: "вторая", free: "Собрано из графа импортов.\n\nВторой абзац.", offers: [{ id: "p2", text: P2 }] }));

    const now = await get(s, "plan");
    expect(now.doc.rev).toBe(2);
    expect(now.md).toContain(`🔒 **${P1}** — на слове`);
    expect(now.md).toContain(`откуда: «${WORDS}» — ${YURI}, `);
    expect(now.md).toContain(`, разговор ${CS}`);
    expect(now.md).toContain(`🟡 **${P2}** — предложено: ${CS}, ждёт слова человека`);
    expect(now.md).toContain("\n\nСобрано из графа импортов.\n\nВторой абзац.");
    expect(now.md).toContain("версия 2");
    expect(now.parts.filter((p) => p.state === "free").map((p) => p.text)).toEqual(["Собрано из графа импортов.", "Второй абзац."]);

    const was = await get(s, "plan", 1);
    expect(was.doc.rev).toBe(1);
    expect(was.md).toContain("версия 1");
    expect(was.md).toContain("Первый абзац.");
    expect(was.md).not.toContain("Собрано из графа импортов.");
    expect(was.md).not.toContain("🔒");

    expect(await s.ask("doc.get", { project: "site", doc: "plan", rev: 9 })).toMatchObject({ ok: false, error: "no_doc" });
    expect(await s.ask("doc.get", { project: "site", doc: "ghost" })).toMatchObject({ ok: false, error: "no_doc" });
  });

  // эталон 12 — чьё: слово пользователя (журнал с привязкой к разговору)
  it("эталон 12 · журнал: drew с rev и сессией, offer, yes — новое сверху; фильтр по документу и месту", async () => {
    const s = await fleet();
    await publish(s, { "pages/plan.html": html(anchor("p1", P1)), "pages/dodge.html": html("<p>уворот</p>") });
    result(await put(s, { words: WORDS, offers: [{ id: "p1", text: P1 }] }));
    result(await put(s, { doc: "dodge", place: "fight/dodge", title: "Уворот", about: "Как уворачиваться", page: "pages/dodge.html", why: "уворот" }));
    result(await say(s, [{ part: "p1", word: "yes" }]));

    const plan = await logOf(s, { doc: "plan" });
    expect(plan.map((e) => e.what)).toEqual(["yes", "drew", "offer"]);
    expect(plan[0]).toMatchObject({ doc: "plan", part: "p1", who: YURI, text: P1, words: WORDS, session: CS });
    expect(plan[1]).toMatchObject({ doc: "plan", who: CS, text: "первая версия", words: WORDS, session: CS, rev: 1 });
    expect(plan[2]).toMatchObject({ doc: "plan", part: "p1", who: CS, text: P1, session: CS, rev: 1 });
    for (let n = 1; n < plan.length; n++) expect(plan[n - 1]!.at).toBeGreaterThanOrEqual(plan[n]!.at);

    expect((await logOf(s)).map((e) => e.doc).sort()).toEqual(["dodge", "plan", "plan", "plan"]);
    expect((await logOf(s, { place: "fight/dodge" })).map((e) => e.doc)).toEqual(["dodge"]);
  });
});

describe("документы: код службы", () => {
  // эталон 13 — чьё: код
  it("эталон 13 · doc.remove: документ с закреплённым — has_fixed; свободный убирается", async () => {
    const s = await fleet();
    await fixedPlan(s);
    await publish(s, { "pages/plan.html": html(anchor("p1", P1)), "pages/draft.html": html("<p>черновик</p>") });
    result(await put(s, { doc: "draft", title: "Черновик", page: "pages/draft.html" }));
    expect(await s.ask("doc.remove", { doc: "plan" }, "klaptop", CS)).toMatchObject({ ok: false, error: "has_fixed" });
    result(await s.ask("doc.remove", { doc: "draft" }, "klaptop", CS));
    expect((await list(s)).docs.map((d) => d.id)).toEqual(["plan"]);
  });

  // эталон 14 — чьё: код
  it("эталон 14 · разметка: якорь в скрипте и комментарии не считается; блок из must, которого нет, — в lacks; показ части и ссылка на документ — refs", async () => {
    const s = await fleet();
    await publish(s, {
      "pages/plan.html": html("<p>текст</p>", `<script>document.body.innerHTML += '<p data-part="s1">x</p>'</script>`, `<!-- <p data-part="c1">y</p> -->`),
    });
    expect(await put(s, { offers: [{ id: "s1", text: "в скрипте" }] })).toMatchObject({ ok: false, error: "offer_missing" });
    expect(await put(s, { offers: [{ id: "c1", text: "в комментарии" }] })).toMatchObject({ ok: false, error: "offer_missing" });

    // схема вида: блока scene на странице нет — lacks; есть — нет lacks
    await publish(s, { "pages/flow.html": html("<p>шаги</p>"), "pages/flow2.html": html(`<div id="scene">картинка</div>`) });
    result(await put(s, { doc: "flow", kind: "flow", title: "Флоу удара", page: "pages/flow.html" }));
    expect((await get(s, "flow")).doc.lacks).toEqual(["scene"]);
    expect((await get(s, "flow")).md).toContain("не хватает: Картинка");
    result(await put(s, { doc: "flow2", kind: "flow", title: "Флоу уворота", page: "pages/flow2.html" }));
    expect((await get(s, "flow2")).doc.lacks).toBeUndefined();

    // страница среза показывает часть плана и ссылается на него и на место
    await publish(s, {
      "pages/plan.html": html(anchor("p1", P1)),
      "pages/view1.html": html(anchor("p1", P1), `<a data-to="page/plan">план</a>`, `<a href="plan.html">план ещё раз</a>`, `<a data-to="at/fight">бой</a>`, `<a href="https://example.com/">наружу</a>`),
    });
    result(await put(s, { offers: [{ id: "p1", text: P1 }] }));
    result(await put(s, { doc: "view1", kind: "view", title: "Срез", page: "pages/view1.html" }));
    const { refs } = await list(s);
    expect(refs).toHaveLength(3);
    expect(refs).toEqual(expect.arrayContaining([{ from: "view1", part: "p1" }, { from: "view1", to: "page/plan" }, { from: "view1", to: "at/fight" }]));
    const md = (await get(s, "plan")).md;
    expect(md).toContain("## Связи");
    expect(md).toContain(`часть «${P1}» показана в «Срез» (page/view1)`);
    expect(md).toContain("на него ссылается: «Срез» (page/view1)");
  });

  // эталон 15 — чьё: код
  it("эталон 15 · stale: страница выложена заново мимо doc.put — stale и «⚠» в оглавлении и md; после doc.put — снова нет", async () => {
    const s = await fleet();
    await publish(s, { "pages/plan.html": html("<p>первая</p>") });
    result(await put(s));
    expect((await list(s, "fight")).docs[0]!.stale).toBeUndefined();

    await publish(s, { "pages/plan.html": html("<p>вторая, мимо doc.put</p>") });
    const off = await list(s, "fight");
    expect(off.docs[0]!.stale).toBe(true);
    expect(off.index).toContain("⚠");
    expect((await get(s, "plan")).md).toContain("⚠");

    result(await put(s, { why: "положил снова" }));
    const back = await list(s, "fight");
    expect(back.docs[0]!.stale).toBeUndefined();
    expect(back.index).not.toContain("⚠");
    expect((await get(s, "plan")).md).not.toContain("⚠");
  });

  // эталон 16 — чьё: код
  it("эталон 16 · /_sb/parts: строки со словом, именем документа и где показана; own — документ страницы; сайт без проекта — пусто", async () => {
    const s = await fleet();
    await publish(s, { "pages/plan.html": html(anchor("p1", P1)) });
    result(await put(s, { offers: [{ id: "p1", text: P1, held: "code" }] }));
    result(await say(s, [{ part: "p1", word: "yes" }]));
    const url = await publish(s, { "pages/plan.html": html(anchor("p1", P1)), "pages/view1.html": html(anchor("p1", P1)) });
    result(await put(s, { doc: "view1", kind: "view", title: "Срез", page: "pages/view1.html" }));

    const got = await parts(s, url, { ids: ["p1", "nope"], page: "pages/view1.html" });
    expect(got.rows).toHaveLength(1);
    expect(got.rows[0]).toMatchObject({ id: "p1", doc: "plan", text: P1, state: "work", word: "сводят", heldWord: "проверка кода", docTitle: "План боя", shown: [{ id: "view1", title: "Срез" }] });
    expect(got.own).toBe("view1");
    expect(got.gone).toEqual([]);
    expect((await parts(s, url, { ids: ["p1"], page: "pages/plan.html" })).own).toBe("plan");

    // сайт сессии без проекта документов не держит
    const lone = await publish(s, { "index.html": html(anchor("p1", P1)) }, { name: "lone", callsign: LONER });
    expect(await parts(s, lone, { ids: ["p1"], page: "index.html" })).toMatchObject({ rows: [], own: null, gone: [] });
  });

  // эталон 17 — чьё: код
  it("эталон 17 · no_site — в уставе нет сайта; no_page — файла страницы на сайте нет", async () => {
    const bare = await fleet({ site: false });
    await publish(bare, { "pages/plan.html": html("<p>план</p>") });
    expect(await put(bare)).toMatchObject({ ok: false, error: "no_site" });

    const unpublished = await fleet();
    expect(await put(unpublished)).toMatchObject({ ok: false, error: "no_page" });
    const s = await fleet();
    await publish(s, { "pages/other.html": html("<p>другое</p>") });
    expect(await put(s)).toMatchObject({ ok: false, error: "no_page" });
    expect((await list(s)).docs).toEqual([]);
  });

  // эталон 18 — чьё: слово пользователя («предложения тоже должны закрепляться в документ»: документ несёт предложения целиком)
  it("эталон 18 · предложение, которое ждёт слова, приходит с новыми словами — слова части обновляются; чего в списке нет, то снято", async () => {
    const s = await fleet();
    await publish(s, { "pages/plan.html": html(anchor("p1", P1), anchor("p2", P2)) });
    expect(await put(s, { offers: [{ id: "p1", text: P1 }, { id: "p2", text: P2 }] })).toMatchObject({ ok: true });
    expect(await put(s, { why: "уточнил", offers: [{ id: "p1", text: "Уворот не прерывает начатый удар", held: "etalon" }] })).toMatchObject({ ok: true, result: { rev: 2 } });
    const parts = (await list(s)).parts.filter((p) => p.doc === "plan");
    expect(parts.map((p) => [p.id, p.text, p.state, p.held])).toEqual([["p1", "Уворот не прерывает начатый удар", "ask", "etalon"]]);
  });
});

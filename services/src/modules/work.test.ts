// Эталоны «Работы проекта» у проекта-мастерской: события служб и словарь документов (тикет pmx6r0757-806). чьё: дизайн «Мастерская вместо фабрики» («Адресного тикета нет. То, что
// службы слали тикетом на позывной, идёт сообщением сессии; не должно потеряться — пост по ключу на доску»), тикет pmx6r0757-794.
import { describe, expect, it, vi } from "vitest";
import { fail, type Frame, ok, type ProjectSystem, type Reply, type SessionRow, type WsBoard, type WsTicket, MEMORY_WRITERS } from "@sb/protocol";
import { factoryFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";
import { records } from "../records.ts";
import * as workshop from "./workshop/contract.ts";

const YURI = "~yuri@example.com", CS = "design@laptop";
const ROLE = { title: "Ведущий", duties: "Разбирает события служб проекта", boards: ["events"], at: "@laptop", cwd: "~/work/site", key: "claude", model: "claude-fable-5-2", pieces: ["team/roles/lead"] };
const KINDS = [{ name: "design", title: "Дизайны", one: "дизайн" }];
const PLACES = [{ path: "code", title: "Код" }], TAGS = [{ name: "process", title: "Процесс" }], ASKS = ["Что ждёт моего слова?"];
/** Мастерская «site»: ведущий — хозяин доски событий; events — она. */
const DEF = {
  project: "site", events: "events", kinds: KINDS, places: PLACES, tags: TAGS, asks: ASKS,
  roles: { lead: ROLE },
  boards: { events: { title: "События служб", about: "Что сказали службы проекта", owner: "lead" }, human: { title: "Ждёт вас", about: "Вопросы человеку", owner: "human" } },
};
const session = (callsign: string, n: number): SessionRow => ({ callsign, serial: `s-00000000-0000-4000-8000-00000000000${n}`, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: YURI, since: 1 });
const LEAD = session("lead@laptop", 1), AUTHOR = session(CS, 2);

/** Флот с проектом-мастерской «site» и применённым определением def. factory — определение фабрики, применённое до переноса проекта
 *  на мастерскую; нет его — проект родился мастерской. */
async function shop(def: unknown = DEF, sessions: SessionRow[] = [LEAD, AUTHOR], factory?: unknown): Promise<Stand> {
  const s = await factoryFleet({ text: factory ? JSON.stringify(factory) : "", sha: "c1" }, { CH_URL: "https://ch.test:8443/" });
  if (factory) expect(await s.ask("factory.apply", { project: "site", repo: "team/roles" })).toMatchObject({ ok: true });
  const net = s.state.net;
  s.state.net = (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/repos/team/roles/contents/workshop.json") return Response.json({ content: Buffer.from(JSON.stringify(def)).toString("base64"), encoding: "base64" });
    return net(url, init);
  };
  s.state.projects = s.state.projects.map((p) => ({ ...p, system: "workshop" as ProjectSystem, repo: "team/roles" }));
  s.state.sessions = sessions;
  expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: true });
  s.seen.delivered.length = 0;
  return s;
}
const result = <T>(r: Reply): T => {
  expect(r).toMatchObject({ ok: true });
  return r.result as T;
};
const sent = (s: Stand, type: string) => s.seen.delivered.filter((f) => f.type === type) as (Frame & { to: string; text?: string; name?: string })[];
/** Открытые тикеты доски. */
const board = async (s: Stand, name: string) => result<{ boards: WsBoard[] }>(await s.ask("board.get", { project: "site", board: name })).boards[0]!.tickets;
const ticket = async (s: Stand, id: string) => result<{ ticket: WsTicket }>(await s.ask("board.get", { ticket: id })).ticket;

const FILES = [{ path: "index.html", hash: "a".repeat(64), size: 14 }];
/** Сайт inbox сессии design@laptop: ответ — его адрес. */
const site = async (s: Stand, fields: Record<string, unknown> = {}) => result<{ url: string }>(await s.ask("sites.put", { name: "inbox", callsign: CS, files: FILES, ...fields }, "klaptop")).url;
const page = (s: Stand, url: string, path: string, body: unknown) => s.http(new URL(path, url).href, { method: "POST", body: JSON.stringify(body) });
const comment = (s: Stand, url: string, text: string) => page(s, url, "/_sb/db", { sql: "INSERT INTO sb_comments (page, block, el, label, quote, text, at) VALUES ('index.html', 'queue', '0/1', 'Шаг 3', NULL, ?, 1)", params: [text] });
const submit = async (s: Stand, url: string) => (await (await page(s, url, "/_sb/submit", {})).json()) as { ticket?: string | null; comments?: number; error?: string; why?: string };
/** Машина отказывает сообщению: сессии нет или она остановлена. */
const deaf = (s: Stand) => void (s.state.answer = (f) => (f.id ? (f.type === "message" ? fail(f.id, "stopped", `${String(f.to)}: сессия stopped — запускает session.start`) : ok(f.id, { got: f.type })) : null));

const PIC = `<svg viewBox="0 0 360 200"><rect width="10" height="10"/></svg>`;
const PLAN = `<!doctype html><html><head><title>План</title><meta name="description" content="Как идёт бой"><meta name="doc-place" content=""><meta name="doc-kind" content="design"></head><body>\n<section data-block id="p1" data-part="p1" data-held="code"><h2>Проверки запускает run-all</h2>${PIC}<p>Все проверки разом запускает checks/run-all.sh.</p></section>\n</body></html>`;
/** Документ plan с частью p1, закреплённой словом Юры. */
async function fixedPlan(s: Stand): Promise<void> {
  const f = await store(s.env, s.fleet, "plan.html", new TextEncoder().encode(PLAN));
  result(await s.ask("doc.store", { callsign: CS, doc: "plan", hash: f.hash, size: f.size, why: "версия", words: "проверки запускает один скрипт" }, "klaptop"));
  result(await s.ask("doc.say", { project: "site", says: [{ part: "p1", word: "yes" }] }, "kyura1"));
}
const check = (s: Stand, note: string) => s.ask("doc.check", { part: "p1", state: "bad", note }, "klaptop", CS);

describe("мастерская: комментарии к сайту", () => {
  it("автор сайта — живая сессия: «отправить» — одно сообщение ей от службы сайтов, отказа нет; те же строки второй раз не уходят", async () => {
    const s = await shop();
    const url = await site(s);
    await comment(s, url, "Шаг 3 раньше шага 2.");
    s.state.answer = (f) => (f.id ? ok(f.id, f.type === "message" ? { uuid: "m-1" } : { got: f.type }) : null);
    expect(await submit(s, url)).toEqual({ ticket: "m-1", comments: 1 });
    const messages = sent(s, "message");
    expect(messages.map((m) => [m.to, m.from])).toEqual([[CS, ".sites"]]);
    expect(messages[0]!.text).toBe(`Комментарии к сайту inbox · 1\n${url}\n\n1. Блок «queue» · элемент «Шаг 3»\n   Шаг 3 раньше шага 2.`);
    // строки помечены номером сообщения: тикета на доске нет, второй раз слать нечего
    expect(await board(s, "events")).toEqual([]);
    expect(await submit(s, url)).toEqual({ ticket: null, comments: 0 });
    expect(sent(s, "message")).toHaveLength(1);
  });

  it("автора нет: тикет по ключу site/имя на доске событий, второй пакет комментариев — тот же тикет со счётчиком 2; хозяина-роль будит новое на доске", async () => {
    const s = await shop();
    const url = await site(s);
    deaf(s);
    await comment(s, url, "Шаг 3 раньше шага 2.");
    const first = await submit(s, url);
    expect(first).toEqual({ ticket: "site-w1", comments: 1 });
    expect(await board(s, "events")).toMatchObject([{ id: "site-w1", title: "Комментарии к сайту inbox · 1", key: "site/inbox", count: 1, state: "free" }]);
    const t = await ticket(s, "site-w1");
    expect([t.by, t.machine]).toEqual([".sites", `Комментарии к сайту inbox · 1\n${url}\n\n1. Блок «queue» · элемент «Шаг 3»\n   Шаг 3 раньше шага 2.`]);
    // хозяин доски — роль: её работнику ушла побудка с новым на доске
    const wakes = sent(s, "role.wake");
    expect(wakes.map((f) => [f.name, f.from])).toEqual([["lead", ".workshop"]]);
    expect(wakes[0]!.text).toContain("— новый на доске «События служб»: site-w1 «Комментарии к сайту inbox · 1» — от .sites");

    await comment(s, url, "А если срочных два?");
    expect(await submit(s, url)).toEqual({ ticket: "site-w1", comments: 1 });
    expect(await board(s, "events")).toMatchObject([{ id: "site-w1", key: "site/inbox", count: 2 }]);
    expect((await ticket(s, "site-w1")).lines.map((l) => l.text)).toContain("повтор 2 — Комментарии к сайту inbox · 1");
  });

  it("комментарии названы роли: тикет по ключу на её первой доске, сообщения нет; автора нет и доска событий не названа — отказ словом, строки остаются", async () => {
    const s = await shop({ ...DEF, events: undefined });
    const url = await site(s, { feedback: "lead" });
    await comment(s, url, "Шаг 3 раньше шага 2.");
    expect(await submit(s, url)).toEqual({ ticket: "site-w1", comments: 1 });
    expect(sent(s, "message")).toHaveLength(0);
    expect(await board(s, "events")).toMatchObject([{ id: "site-w1", key: "site/inbox" }]);

    const lone = result<{ url: string }>(await s.ask("sites.put", { name: "report", callsign: CS, files: FILES }, "klaptop")).url;
    deaf(s);
    await comment(s, lone, "Нет эталона.");
    const no = await submit(s, lone);
    expect(no).toMatchObject({ error: "no_author", why: expect.stringContaining(`сессия ${CS} сообщение не приняла`) });
    expect(no.why).toContain("доска событий служб в определении мастерской проекта site не названа: events");
    expect(await (await page(s, lone, "/_sb/db", { sql: "SELECT ticket FROM sb_comments", params: [] })).json()).toEqual({ rows: [{ ticket: null }] });
  });
});

describe("мастерская: события документов", () => {
  // чьё: слово владельца 12 дек. — ключ события от причины, а не один на наблюдателя; случай фермы 12 дек.: закрепление одного
  // дизайна легло строкой в тикет закрепления другого
  it("doc_check bad: тикет по ключу документа и части на доске событий; повтор о той же части — счётчик в нём; другая часть другого документа — свой тикет", async () => {
    const s = await shop();
    await fixedPlan(s);
    expect(await board(s, "events")).toMatchObject([{ id: "site-w1", key: "docs/fixed/plan/p1", count: 1 }]);
    result(await check(s, "в папке checks нет run-all.sh"));
    const open = await board(s, "events");
    expect(open).toMatchObject([{ id: "site-w1", key: "docs/fixed/plan/p1", count: 2 }]);
    expect((await ticket(s, "site-w1")).machine).toContain("нарушено: в папке checks нет run-all.sh (документ page/plan, часть p1)");
    result(await check(s, "проверки запускает node checks/held.mjs"));
    expect(await board(s, "events")).toMatchObject([{ id: "site-w1", count: 3 }]);
    // вторая секция — в другом документе: её закрепление в тикет первой не ложится
    const f = await store(s.env, s.fleet, "boss.html", new TextEncoder().encode(PLAN.replaceAll("p1", "b1").replace("<title>План</title>", "<title>Босс</title>")));
    result(await s.ask("doc.store", { callsign: CS, doc: "boss", hash: f.hash, size: f.size, why: "версия", words: "ответ на удар босса" }, "klaptop"));
    result(await s.ask("doc.say", { project: "site", says: [{ part: "b1", word: "yes" }] }, "kyura1"));
    expect((await board(s, "events")).map((t) => [t.id, t.key, t.count])).toEqual([["site-w1", "docs/fixed/plan/p1", 3], ["site-w2", "docs/fixed/boss/b1", 1]]);
    expect((await ticket(s, "site-w1")).machine).not.toContain("page/boss");
  });

  it("доска событий не названа: doc_check проходит без отказа, событие — строка журнала warn со словом", async () => {
    const s = await shop({ ...DEF, events: undefined });
    const logged: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => void logged.push(a.join(" ")));
    try {
      await fixedPlan(s);
      result(await check(s, "в папке checks нет run-all.sh"));
    } finally {
      spy.mockRestore();
    }
    const warns = logged.map((l) => JSON.parse(l) as { msg: string; level: string; key?: string; word?: string }).filter((l) => l.msg === "событие службы не легло на доску мастерской");
    expect(warns.at(-1)).toMatchObject({ level: "warn", key: "docs/fixed/plan/p1", word: "no_rule" });
    expect(await board(s, "events")).toEqual([]);
  });
});

describe("мастерская: доска событий в определении", () => {
  it("events называет доску, которой нет, — bad_workshop с путём events", async () => {
    const s = await factoryFleet({ text: "", sha: "c1" });
    const net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname === "/repos/team/roles/contents/workshop.json" ? Response.json({ content: Buffer.from(JSON.stringify({ ...DEF, events: "alarms" })).toString("base64"), encoding: "base64" }) : net(url, init));
    s.state.projects = s.state.projects.map((p) => ({ ...p, system: "workshop" as ProjectSystem, repo: "team/roles" }));
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: false, error: "bad_workshop", why: "events: доски alarms нет в boards" });
  });
});

describe("словарь документов проекта — у системы, которая его ведёт", () => {
  const dictionary = (s: Stand) => s.ask("work.dictionary", { project: "site" });
  const put = async (s: Stand, doc: string, html: string) => {
    const f = await store(s.env, s.fleet, `${doc}.html`, new TextEncoder().encode(html));
    return s.ask("doc.store", { callsign: CS, doc, hash: f.hash, size: f.size, why: "версия" }, "klaptop");
  };

  it("проект родился мастерской: документ с видом и местом из её определения принят, с видом не из словаря — bad_page", async () => {
    const s = await shop();
    result(await put(s, "plan", PLAN.replace('name="doc-place" content=""', 'name="doc-place" content="code"')));
    expect(await put(s, "rules", PLAN.replace('content="design"', 'content="rules"'))).toMatchObject({ ok: false, error: "bad_page", why: expect.stringContaining("вида rules в определении проекта нет: есть design") });
  });

  it("запрос чтения словаря отдаёт виды, места, теги и просьбы определения мастерской и system", async () => {
    const s = await shop();
    expect(result(await dictionary(s))).toEqual({ system: "workshop", kinds: KINDS, places: PLACES, tags: TAGS, asks: ASKS, writers: MEMORY_WRITERS });
  });

  it("перенесённый проект: читается словарь мастерской; вернули фабрику — словарь её определения", async () => {
    const old = { project: "site", posts: {}, on: [], kinds: [{ name: "note", title: "Заметки", one: "заметка" }], places: [], tags: [{ name: "old" }], asks: ["Старое"] };
    const s = await shop(DEF, [LEAD, AUTHOR], old);
    expect(result(await dictionary(s))).toMatchObject({ system: "workshop", kinds: KINDS, tags: TAGS, asks: ASKS });
    s.state.projects = s.state.projects.map((p) => ({ ...p, system: "factory" as ProjectSystem }));
    expect(result(await dictionary(s))).toEqual({ system: "factory", kinds: old.kinds, places: [], tags: old.tags, asks: old.asks, writers: MEMORY_WRITERS });
  });

  it("определение у ведущей системы не применено: словарь пуст, отказа нет", async () => {
    const s = await factoryFleet({ text: "", sha: "c1" });
    expect(result(await dictionary(s))).toEqual({ system: "factory", kinds: [], places: [], tags: [], asks: [], writers: MEMORY_WRITERS });
    s.state.projects = s.state.projects.map((p) => ({ ...p, system: "workshop" as ProjectSystem }));
    expect(result(await dictionary(s))).toEqual({ system: "workshop", kinds: [], places: [], tags: [], asks: [], writers: MEMORY_WRITERS });
  });
});

// чьё: дизайн «Мастерская вместо фабрики» («вебхук — событие снаружи или от служб флота: игра, сборка, запись документа»; «Проверка — тоже
// роль: читает сделанное не автором и пишет замечания строками в тот же тикет. Своего механизма возвратов и голосов у неё нет»), тикет pmx6r0757-832.
describe("мастерская: запись документа и выкладка сайта будят роль, назвавшую событие в будильниках", () => {
  const CHECKER = { ...ROLE, title: "Проверяющий", duties: "Читает положенное не автором и пишет замечания автору", boards: [] };
  const def = (work: unknown[]) => ({ ...DEF, kinds: [...KINDS, { name: "rules", title: "Правила", one: "правила" }], roles: { lead: ROLE, checker: { ...CHECKER, wake: { work } } } });
  const SESSIONS = [LEAD, AUTHOR, session("checker@laptop", 3)];
  const put = async (s: Stand, html: string, callsign = CS) => {
    const f = await store(s.env, s.fleet, "plan.html", new TextEncoder().encode(html));
    return result<{ rev: number }>(await s.ask("doc.store", { callsign, doc: "plan", hash: f.hash, size: f.size, why: "версия" }, "klaptop"));
  };
  /** Побудки, ушедшие машинам, — и сброс счёта. */
  const wakes = (s: Stand) => {
    const got = sent(s, "role.wake").map((f) => ({ to: f.name, text: f.text! }));
    s.seen.delivered.length = 0;
    return got;
  };
  /** Строки истории флота о побудках: вид и кому. */
  const history = (s: Stand) =>
    s.seen.net.filter((n) => n.url.startsWith("https://ch.test:8443/") && String(n.init?.body ?? "").includes('"msg":"wake"')).map((n) => JSON.parse(String(n.init!.body)) as { kind: string; session: string; text: string });
  const open = async (s: Stand) => (await board(s, "events")).length + (await board(s, "human")).length;

  it("версия с секцией, ждущей слова, от сессии вне роли — одна побудка работнику роли: вид doc, текст называет документ, версию и автора; тикетов на досках не прибавилось; версия без тронутых ждущих секций — побудки нет", async () => {
    const s = await shop(def([{ when: "doc", asks: true }]), SESSIONS);
    const before = await open(s);
    expect((await put(s, PLAN)).rev).toBe(1);
    const got = wakes(s);
    expect(got).toHaveLength(1);
    expect(got[0]!.to).toBe("checker");
    expect(got[0]!.text).toContain("Документ plan, версия 1");
    expect(got[0]!.text).toContain(`Автор: ${CS}.`);
    expect(history(s).map((h) => [h.kind, h.session])).toEqual([["doc", "checker@laptop"]]);
    expect(await open(s)).toBe(before);
    // правка только рабочего текста: ждущие секции не тронуты
    expect((await put(s, PLAN.replace("</body>", "<p>Заметка.</p></body>"))).rev).toBe(2);
    expect(wakes(s)).toEqual([]);
  });

  it("вид документа не из kinds будильника — побудки нет", async () => {
    const s = await shop(def([{ when: "doc", kinds: ["rules"] }]), SESSIONS);
    await put(s, PLAN);
    expect(wakes(s)).toEqual([]);
  });

  it("автор — работник этой роли: своей работой роль не будят", async () => {
    const s = await shop(def([{ when: "doc", asks: true }]), SESSIONS);
    await put(s, PLAN, "checker@laptop");
    expect(wakes(s)).toEqual([]);
  });

  it("выкладка сайта при wake.work [{when: site}] — побудка вида site с адресом сайта и автором", async () => {
    const s = await shop(def([{ when: "site" }]), SESSIONS);
    const url = await site(s);
    const got = wakes(s);
    expect(got).toHaveLength(1);
    expect(got[0]!.text).toContain(`Сайт inbox: ${url}`);
    expect(history(s).map((h) => [h.kind, h.session])).toEqual([["site", "checker@laptop"]]);
  });

  // чьё: замечание совета о выкладке 11 дек. — ответ записи соответствует сделанной записи, а не побудке проверяющих
  /** Сохранённое определение — прежней формы: событие работы автора его не прочтёт. */
  const stale = (s: Stand, work: unknown[]) => {
    const { at: _at, ...role } = CHECKER;
    return records(s.env, s.fleet, "workshop", [], "site").run("UPDATE def SET json = ? WHERE one = 1", JSON.stringify({ ...def(work), roles: { lead: ROLE, checker: { ...role, wake: { work } } } }));
  };
  /** Строки warn журнала служб о событии работы автора за вызов. */
  const warned = async (run: () => Promise<unknown>) => {
    const lines: { msg: string; project?: string; when?: string; key?: string; by?: string; why?: string }[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((...x: unknown[]) => void lines.push(JSON.parse(String(x[0]))));
    await run();
    spy.mockRestore();
    return lines.filter((l) => l.msg === "событие работы автора не дошло");
  };

  it("событие работы автора не дошло при записи документа: doc_put отвечает версией и замечаниями, в журнале warn с причиной; версия записана — следующая запись идёт второй", async () => {
    const s = await shop(def([{ when: "doc", asks: true }]), SESSIONS);
    const f = await store(s.env, s.fleet, "plan.html", new TextEncoder().encode(PLAN));
    // словарь документов читает то же определение: запись доходит до события, событие — нет
    const worked = vi.spyOn(workshop, "worked").mockRejectedValue(new Error("платформа не назвала сессии"));
    let reply: Reply | undefined;
    const lines = await warned(async () => void (reply = await s.ask("doc.store", { callsign: CS, doc: "plan", hash: f.hash, size: f.size, why: "версия" }, "klaptop")));
    worked.mockRestore();
    expect(reply).toMatchObject({ ok: true, result: { rev: 1, notes: expect.any(Array) } });
    expect(lines).toEqual([expect.objectContaining({ project: "site", when: "doc", key: "plan", by: CS, why: expect.stringContaining("платформа не назвала сессии") })]);
    expect(wakes(s)).toEqual([]);
    expect((await put(s, PLAN.replace("</section>", "<p>Ещё строка.</p></section>"))).rev).toBe(2);
  });

  it("событие работы автора не дошло при выкладке сайта: сайт записан и отвечает адресом, в журнале warn с причиной; после применения следующая выкладка будит роль", async () => {
    const s = await shop(def([{ when: "site" }]), SESSIONS);
    await stale(s, [{ when: "site" }]);
    let reply: Reply | undefined;
    const lines = await warned(async () => void (reply = await s.ask("sites.put", { name: "inbox", callsign: CS, files: FILES }, "klaptop")));
    expect(reply).toMatchObject({ ok: true, result: { url: expect.stringContaining("https://") } });
    expect(lines).toEqual([expect.objectContaining({ project: "site", when: "site", key: "inbox", by: CS, why: expect.stringContaining("workshop_apply") })]);
    expect(wakes(s)).toEqual([]);
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: true });
    s.seen.delivered.length = 0;
    await site(s);
    expect(wakes(s)).toHaveLength(1);
  });

  // чьё: факт 22 дек. 2026 — после переезда памяти sbdev в git роль с будильником на запись не проснулась ни разу: служба памяти звала фабрику
  it("память в git: сигнал о коммите с записью, чья секция ждёт слова, и с сайтом — роли по побудке вида doc и site с именем и автором; запись без ждущей секции не будит", async () => {
    const s = await shop(def([{ when: "doc", asks: true }, { when: "site" }]), SESSIONS);
    s.state.projects = s.state.projects.map((p) => ({ ...p, repo: "team/roles/site" }));
    const RECORD = { path: "site/memory/plan.md", name: "plan", kind: "design" };
    let n = 0;
    const pushed = (fields: Record<string, unknown>) =>
      s.ask("memory.pushed", { repo: "team/roles", commit: `c${++n}`, base: "c0", project: "site", by: CS, paths: [], records: [], sites: [], fixed: [], dropped: [], asked: [], broken: [], ...fields }, "klaptop");
    const before = await open(s);
    expect(await pushed({ paths: [RECORD.path], records: [RECORD], asked: [{ path: RECORD.path, name: "color", title: "Цвет" }] })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([{ to: "checker", text: expect.stringMatching(new RegExp(`Запись памяти plan: .*Автор: ${CS}\\.`)) }]);
    expect(await pushed({ paths: [RECORD.path], records: [RECORD] })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([]);
    const { sites } = result<{ sites: { url: string }[] }>(await pushed({ paths: ["site/sites/report/index.html"], sites: [{ name: "report" }] }));
    expect(wakes(s)).toEqual([{ to: "checker", text: expect.stringContaining(`Сайт report: ${sites[0]!.url}`) }]);
    expect(history(s).map((h) => [h.kind, h.session])).toEqual([["doc", "checker@laptop"], ["site", "checker@laptop"]]);
    expect(await open(s)).toBe(before);
  });

  it("вид не из словаря в wake.work — отказ применения называет вид", async () => {
    const s = await shop();
    const net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname === "/repos/team/roles/contents/workshop.json" ? Response.json({ content: Buffer.from(JSON.stringify(def([{ when: "doc", kinds: ["memo"] }]))).toString("base64"), encoding: "base64" }) : net(url, init));
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("roles.checker.wake.work: вида memo нет в словаре kinds") });
  });
});

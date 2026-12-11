// Эталоны «Работы проекта» у проекта-мастерской: события служб. чьё: дизайн «Мастерская вместо фабрики» («Адресного тикета нет. То, что
// службы слали тикетом на позывной, идёт сообщением сессии; не должно потеряться — пост по ключу на доску»), тикет pmx6r0757-794.
import { describe, expect, it, vi } from "vitest";
import { fail, type Frame, ok, type ProjectSystem, type Reply, type SessionRow, type WsBoard, type WsTicket } from "@sb/protocol";
import { factoryFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";

const YURI = "~yuri@example.com", CS = "design@laptop";
const ROLE = { title: "Ведущий", duties: "Разбирает события служб проекта", boards: ["events"], at: "@laptop", cwd: "~/work/site", key: "claude", model: "claude-fable-5-2", pieces: ["team/roles/lead"] };
const KINDS = [{ name: "design", title: "Дизайны", one: "дизайн" }];
/** Мастерская «site»: ведущий — хозяин доски событий; events — она. */
const DEF = {
  project: "site", events: "events", kinds: KINDS,
  roles: { lead: ROLE },
  boards: { events: { title: "События служб", about: "Что сказали службы проекта", owner: "lead" }, human: { title: "Ждёт вас", about: "Вопросы человеку", owner: "human" } },
};
const session = (callsign: string, n: number): SessionRow => ({ callsign, serial: `s-00000000-0000-4000-8000-00000000000${n}`, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: YURI, since: 1 });
const LEAD = session("lead@laptop", 1), AUTHOR = session(CS, 2);

/** Флот с проектом-мастерской «site» и применённым определением def. */
async function shop(def: unknown = DEF, sessions: SessionRow[] = [LEAD, AUTHOR]): Promise<Stand> {
  // виды документов проекта служба документов читает из применённого устава фабрики: он остаётся и после смены системы
  const s = await factoryFleet({ text: JSON.stringify({ project: "site", posts: {}, on: [], kinds: KINDS, places: [], tags: [] }), sha: "c1" }, { CH_URL: "https://ch.test:8443/" });
  expect(await s.ask("factory.apply", { project: "site", repo: "team/roles" })).toMatchObject({ ok: true });
  const net = s.state.net;
  s.state.net = (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/repos/team/roles/contents/workshop.json") return Response.json({ content: Buffer.from(JSON.stringify(def)).toString("base64"), encoding: "base64" });
    return net(url, init);
  };
  s.state.projects = s.state.projects.map((p) => ({ ...p, system: "workshop" as ProjectSystem }));
  s.state.sessions = sessions;
  expect(await s.ask("workshop.apply", { project: "site", repo: "team/roles" })).toMatchObject({ ok: true });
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
  it("doc_check bad: тикет по ключу docs/fixed на доске событий; повтор — счётчик в нём", async () => {
    const s = await shop();
    await fixedPlan(s);
    expect(await board(s, "events")).toMatchObject([{ id: "site-w1", key: "docs/fixed", count: 1 }]);
    result(await check(s, "в папке checks нет run-all.sh"));
    const open = await board(s, "events");
    expect(open).toMatchObject([{ id: "site-w1", key: "docs/fixed", count: 2 }]);
    expect((await ticket(s, "site-w1")).machine).toContain("нарушено: в папке checks нет run-all.sh (документ page/plan, часть p1)");
    result(await check(s, "проверки запускает node checks/held.mjs"));
    expect(await board(s, "events")).toMatchObject([{ id: "site-w1", count: 3 }]);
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
    expect(warns.at(-1)).toMatchObject({ level: "warn", key: "docs/fixed", word: "no_rule" });
    expect(await board(s, "events")).toEqual([]);
  });
});

describe("мастерская: доска событий в определении", () => {
  it("events называет доску, которой нет, — bad_workshop с путём events", async () => {
    const s = await factoryFleet({ text: "", sha: "c1" });
    const net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname === "/repos/team/roles/contents/workshop.json" ? Response.json({ content: Buffer.from(JSON.stringify({ ...DEF, events: "alarms" })).toString("base64"), encoding: "base64" }) : net(url, init));
    s.state.projects = s.state.projects.map((p) => ({ ...p, system: "workshop" as ProjectSystem }));
    expect(await s.ask("workshop.apply", { project: "site", repo: "team/roles" })).toMatchObject({ ok: false, error: "bad_workshop", why: "events: доски alarms нет в boards" });
  });
});

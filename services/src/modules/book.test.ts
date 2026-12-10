// Эталоны «Книги метрик»: числа проекта-мастерской. чьё: дизайн «Мастерская вместо фабрики», секции «Книга метрик: у числа одна мера
// и хозяин» и «Базы данных: ClickHouse — первая» (слово владельца 10 дек.); правило «пост только на переходе» — уточнение приёмки 10 дек.
import { describe, expect, it } from "vitest";
import { type BookNumber, inGoal, ok, type Reply, type WsBoard, type WsTicket } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { factoryFleet } from "../../test/factory.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { records } from "../records.ts";

const BASE = "https://ch.project:8443/";
const ROLE = { title: "Хозяин боя", duties: "Держит числа боя в цели", boards: ["perf"], at: "@laptop", cwd: "~/bot", key: "claude", model: "claude-fable-5-2" };
const DEF = {
  project: "site",
  roles: { fight: ROLE },
  boards: { perf: { title: "Перформанс", about: "Числа, ушедшие от цели", owner: "fight" } },
  numbers: { deaths: { title: "Смертей в час", owner: "fight", from: "journal", query: "numbers/deaths.sql", goal: "≤ 7.7 в час", every: "15m", board: "perf" } },
  connections: { journal: { kind: "clickhouse", url: BASE, user: "falcon_r", key: "falcon-db" } },
};
const SQL = "SELECT deaths / hours AS value, deaths, hours FROM journal_hour";
const HOUR = 3_600_000;
/** Расписание числа «смертей в час» — 15 минут. */
const STEP = 15 * 60_000;

type Base = { answer: (query: string, url: URL, init?: RequestInit) => Response };
/** Флот с проектом-мастерской «site»: определение и файл запроса лежат в репозитории ролей, пароль базы — ключом флота; база проекта —
 *  подделка сети по адресу подключения. */
async function shop(def: unknown = DEF, files: Record<string, string> = { "numbers/deaths.sql": SQL }) {
  const s = await factoryFleet({ text: "", sha: "c1" });
  const base: Base = { answer: () => new Response("нет ответа", { status: 500 }) };
  const file = { text: JSON.stringify(def) };
  const net = s.state.net;
  s.state.net = (url, init) => {
    const u = new URL(url);
    if (url.startsWith(BASE)) return base.answer(String(init?.body ?? ""), u, init);
    if (u.pathname === "/repos/team/roles/contents/workshop.json") return Response.json({ content: Buffer.from(file.text).toString("base64"), encoding: "base64" });
    const own = Object.entries(files).find(([path]) => u.pathname === `/repos/team/roles/contents/${path}`);
    if (own) return Response.json({ content: Buffer.from(own[1]).toString("base64"), encoding: "base64" });
    return net(url, init);
  };
  s.state.projects = s.state.projects.map((p) => ({ ...p, system: "workshop" as const }));
  expect(await s.ask("keys.set", { name: "falcon-db", protocol: "clickhouse", value: "pa55", project: "site" })).toMatchObject({ ok: true });
  return { s, base, file };
}
const apply = (s: Stand) => s.ask("workshop.apply", { project: "site", repo: "team/roles" });
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error: (m: string, f: unknown) => { throw new Error(`${m}: ${JSON.stringify(f)}`); }, with() { return this; } } as never });
/** Ответ базы в форме JSONCompact: строки значений. */
const rows = (...data: unknown[][]) => Response.json({ meta: [{ name: "value" }, { name: "deaths" }, { name: "hours" }], data, rows: data.length });
const numbers = async (s: Stand) => ((await s.ask("book.get", { project: "site" })).result as { numbers: BookNumber[] }).numbers;
const number = async (s: Stand, name = "deaths") => (await numbers(s)).find((n) => n.name === name)!;
const board = async (s: Stand) => ((await s.ask("board.get", { project: "site", board: "perf" })).result as { boards: WsBoard[] }).boards[0]!;
const ticket = async (s: Stand, id: string) => ((await s.ask("board.get", { ticket: id })).result as { ticket: WsTicket }).ticket;
const refused = (r: Reply) => (r.ok ? "ok" : r.error);

describe("книга метрик", () => {
  it("цель — знак и число: значение судит одно правило", () => {
    expect([inGoal(7.7, "≤ 7.7 в час"), inGoal(8.6, "<= 7,7"), inGoal(71, "≥ 60 %"), inGoal(59.9, ">= 60"), inGoal(0, "= 0"), inGoal(1, "< 1"), inGoal(2, "> 1")]).toEqual([true, false, true, false, true, false, true]);
  });

  it("мера-запрос даёт снимок: запрос идёт в базу подключения только на чтение и с пределом времени, пароль — ключ флота", async () => {
    const { s, base } = await shop();
    const asked: { query: string; url: URL; auth: string }[] = [];
    base.answer = (query, url, init) => (asked.push({ query, url, auth: new Headers(init?.headers).get("authorization") ?? "" }), rows([7.5, 15, 2]));
    expect(await apply(s)).toMatchObject({ ok: true });
    // срок числа — по его расписанию от применения
    const t0 = Date.now() + STEP + 1000;
    expect(await fire(s.env, s.fleet, outside(s), t0 - 60_000)).toBe(0);
    expect(await fire(s.env, s.fleet, outside(s), t0)).toBe(1);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.query).toBe(SQL);
    expect(Object.fromEntries(asked[0]!.url.searchParams)).toEqual({ readonly: "1", max_execution_time: "30", default_format: "JSONCompact" });
    expect(asked[0]!.auth).toBe("Basic " + btoa("falcon_r:pa55"));
    expect(await number(s)).toEqual({ name: "deaths", title: "Смертей в час", owner: "fight", goal: "≤ 7.7 в час", every: "15m", board: "perf", value: 7.5, at: t0 });
    // в цели — тикета нет; следующий срок — через расписание числа
    expect((await board(s)).tickets).toEqual([]);
    expect(await fire(s.env, s.fleet, outside(s), t0 + 14 * 60_000)).toBe(0);
    expect(await fire(s.env, s.fleet, outside(s), t0 + 15 * 60_000)).toBe(1);
    expect((await number(s)).at).toBe(t0 + 15 * 60_000);
    // пароль базы — не провайдер модели: машине и каталогу моделей он не отдаётся
    expect(refused(await s.ask("keys.value", { name: "falcon-db" }, "klaptop"))).toBe("no_key");
    expect(refused(await s.ask("keys.models", { name: "falcon-db" }))).toBe("no_key");
  });

  it("число три прохода подряд вне цели: тикет один, строка в нём одна, снимков три; возврат в цель закрывает его «сделано» с фактом; новый уход — второй тикет", async () => {
    const { s, base } = await shop();
    let value = 8.6;
    base.answer = () => rows([value, 43, 5]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000, step = STEP;
    const snaps: number[] = [];
    for (let i = 0; i < 3; i++) {
      await fire(s.env, s.fleet, outside(s), t0 + i * step);
      snaps.push((await number(s)).at!);
    }
    expect(snaps).toEqual([t0, t0 + step, t0 + 2 * step]);
    const open = (await board(s)).tickets;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: "site-w1", state: "free", key: "number:deaths", count: 1, title: "Смертей в час: 8.6 при цели ≤ 7.7 в час" });
    const first = await ticket(s, "site-w1");
    expect(first).toMatchObject({ by: ".book", ready: "число в цели: ≤ 7.7 в час", links: ["number:deaths"] });
    expect(first.lines.map((l) => l.text)).toEqual(["ушло от цели: 8.6 при цели ≤ 7.7 в час"]);
    // ответ запроса целиком — в части для машин
    expect(JSON.parse(first.machine)).toEqual({ columns: ["value", "deaths", "hours"], rows: [[8.6, 43, 5]] });
    expect(await number(s)).toMatchObject({ value: 8.6, out: true, ticket: "site-w1" });

    // вернулось в цель: строка и закрытие «сделано» с фактом
    value = 6;
    await fire(s.env, s.fleet, outside(s), t0 + 3 * step);
    const closed = await ticket(s, "site-w1");
    expect(closed).toMatchObject({ state: "closed", outcome: "done", fact: "число в цели: Смертей в час — 6 при цели ≤ 7.7 в час" });
    expect(closed.lines.at(-1)).toMatchObject({ by: ".book", sys: true, text: "закрыл: сделано — число в цели: 6 при цели ≤ 7.7 в час" });
    expect(await number(s)).toEqual(expect.not.objectContaining({ out: true, ticket: expect.anything() }));

    // ушло снова: ключ закрытого свободен — второй тикет
    value = 9;
    await fire(s.env, s.fleet, outside(s), t0 + 4 * step);
    expect((await board(s)).tickets.map((t) => t.id)).toEqual(["site-w2"]);
    expect((await board(s)).closed).toEqual({ done: 1 });
  });

  it("тикет со ссылкой на число закрывает книга, когда число в цели; «0 из 0» — «рано», а не успех", async () => {
    const { s, base } = await shop();
    // мера не набрала фактов: строк нет
    base.answer = () => rows();
    await apply(s);
    const id = ((await s.ask("board.do", { do: "post", project: "site", board: "perf", title: "Поднять выживаемость на арене", ready: "смертей в час — не больше 7.7", links: ["number:deaths"] })).result as { id: string }).id;
    const t0 = Date.now() + STEP + 1000, step = STEP;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(await number(s)).toMatchObject({ silent: { at: t0, why: expect.stringContaining("рано") }, ticket: id });
    expect((await number(s)).value).toBeUndefined();
    expect((await ticket(s, id)).state).toBe("free");
    // NULL в первой колонке — тоже «рано»
    base.answer = () => rows([null, 0, 0]);
    await fire(s.env, s.fleet, outside(s), t0 + step);
    expect((await ticket(s, id)).state).toBe("free");
    // сессия «сделано» сама не ставит: факта у неё нет
    s.state.sessions = [{ callsign: "fight@laptop", serial: "s-00000000-0000-4000-8000-000000000001", state: "idle", spec: { name: "fight", cwd: "~", project: "site" }, by: "~yuri@example.com", since: 1 }];
    expect(refused(await s.ask("board.do", { do: "close", ticket: id, outcome: "done" }, "klaptop", "fight@laptop"))).toBe("no_fact");
    base.answer = () => rows([5, 10, 2]);
    await fire(s.env, s.fleet, outside(s), t0 + 2 * step);
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done", fact: "число в цели: Смертей в час — 5 при цели ≤ 7.7 в час" });
  });

  it("база не отвечает: «мера не ответила», прошлый снимок со своим временем, нового тикета нет", async () => {
    const { s, base } = await shop();
    base.answer = () => rows([7, 14, 2]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000, step = STEP;
    await fire(s.env, s.fleet, outside(s), t0);
    base.answer = () => new Response("Code: 159. DB::Exception: Timeout exceeded", { status: 500 });
    await fire(s.env, s.fleet, outside(s), t0 + step);
    expect(await number(s)).toMatchObject({ value: 7, at: t0, silent: { at: t0 + step, why: expect.stringContaining("Timeout exceeded") } });
    expect((await board(s)).tickets).toEqual([]);
    // ключа с паролем нет — тоже «не ответила», словами
    await s.ask("keys.remove", { name: "falcon-db" });
    await fire(s.env, s.fleet, outside(s), t0 + 2 * step);
    expect((await number(s)).silent).toMatchObject({ at: t0 + 2 * step, why: expect.stringContaining("keys_set") });
    // значение не число — не снимок
    await s.ask("keys.set", { name: "falcon-db", protocol: "clickhouse", value: "pa55", project: "site" });
    base.answer = () => rows(["много", 1, 1]);
    await fire(s.env, s.fleet, outside(s), t0 + 3 * step);
    expect(await number(s)).toMatchObject({ value: 7, at: t0, silent: { why: expect.stringContaining("не число") } });
    // ответила снова — снимок свежий, «не ответила» снято
    base.answer = () => rows(["6.5", 13, 2]);
    await fire(s.env, s.fleet, outside(s), t0 + 4 * step);
    expect(await number(s)).toEqual(expect.objectContaining({ value: 6.5, at: t0 + 4 * step }));
    expect((await number(s)).silent).toBeUndefined();
  });

  it("мера-команда на машине даёт снимок: первое слово первой строки вывода; код «рано» и машина без связи — не снимок", async () => {
    const def = { ...DEF, connections: {}, numbers: { windows: { title: "Окна играют", owner: "fight", check: { at: "@laptop", run: "node tools/numbers.mjs windows", for: "60s", cwd: "~/bot" }, goal: "≥ 100 %", every: "1h", board: "perf" } } };
    const { s } = await shop(def, {});
    let reply: (id: string) => Reply = (id) => ok(id, { run: "r1", state: "done", code: 0, out: "68 %\nокон 34 из 50\n", started: 1, ms: 900 });
    s.state.answer = (f) => (f.type === "shell.run" ? reply(f.id!) : f.id ? ok(f.id, { got: f.type }) : null);
    await apply(s);
    const t0 = Date.now() + HOUR + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(s.seen.delivered.filter((f) => f.type === "shell.run")).toMatchObject([{ to: ".keeper@laptop", from: ".book", shell: "bash", script: "node tools/numbers.mjs windows", timeout: 60, cwd: "~/bot" }]);
    expect(await number(s, "windows")).toMatchObject({ value: 68, at: t0, out: true, ticket: "site-w1" });
    expect((await ticket(s, "site-w1")).machine).toBe("68 %\nокон 34 из 50");
    reply = (id) => ok(id, { run: "r2", state: "failed", code: 75, out: "окон 0 из 0", started: 1, ms: 900 });
    await fire(s.env, s.fleet, outside(s), t0 + HOUR);
    expect(await number(s, "windows")).toMatchObject({ value: 68, at: t0, silent: { at: t0 + HOUR, why: expect.stringContaining("рано") } });
    reply = (id) => ({ type: "reply", id, ok: false, error: "offline", why: "машина laptop не на связи" });
    await fire(s.env, s.fleet, outside(s), t0 + 2 * HOUR);
    expect((await number(s, "windows")).silent).toMatchObject({ at: t0 + 2 * HOUR, why: expect.stringContaining("не на связи") });
    expect((await board(s)).tickets).toHaveLength(1);
  });

  it("определение не принято: числа ссылаются на убранное подключение, файла запроса нет, у числа две меры", async () => {
    const { s, file } = await shop();
    const bad = async (def: unknown) => {
      file.text = JSON.stringify(def);
      const r = await apply(s);
      return r.ok ? "ok" : `${r.error}: ${r.why}`;
    };
    expect(await bad({ ...DEF, connections: {} })).toMatch(/^bad_workshop: numbers\.deaths\.from: подключения journal нет/);
    expect(await bad({ ...DEF, numbers: { deaths: { ...DEF.numbers.deaths, query: "numbers/none.sql" } } })).toMatch(/^bad_workshop: numbers\.deaths\.query: в team\/roles нет файла numbers\/none\.sql/);
    expect(await bad({ ...DEF, numbers: { deaths: { ...DEF.numbers.deaths, check: { at: "@laptop", run: "true", for: "30s" } } } })).toMatch(/у числа одна мера/);
    expect(await bad({ ...DEF, numbers: { deaths: { ...DEF.numbers.deaths, goal: "поменьше" } } })).toMatch(/numbers\.deaths\.goal/);
    // машина меры-команды сверяется с картиной флота тем же местом, что машина роли
    const { from: _f, query: _q, ...plain } = DEF.numbers.deaths;
    expect(await bad({ ...DEF, numbers: { deaths: { ...plain, check: { at: "@nowhere", run: "true", for: "30s" } } } })).toMatch(/^bad_workshop: numbers\.deaths\.check\.at: машины nowhere нет во флоте/);
    // пароль базы принадлежит проекту: без проекта не записывается; ключ чужого проекта подключение не получает
    expect(await s.ask("keys.set", { name: "other-db", protocol: "clickhouse", value: "x" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("keys.set", { name: "other-db", protocol: "clickhouse", value: "x", project: "hardphone" })).toMatchObject({ ok: true });
    expect(((await s.ask("keys.list", {})).result as { keys: { name: string; project?: string }[] }).keys.find((k) => k.name === "other-db")).toMatchObject({ project: "hardphone" });
    expect(await bad({ ...DEF, connections: { journal: { ...DEF.connections.journal, key: "other-db" } } })).toBe("bad_workshop: connections.journal.key: ключ other-db — пароль базы проекта hardphone; проекту site он не дан");
    expect(await bad({ ...DEF, connections: { journal: { ...DEF.connections.journal, key: "none-db" } } })).toMatch(/^bad_workshop: connections\.journal\.key: ключа флота none-db вида clickhouse нет/);
    // ни одно не применилось: книге читать нечего
    expect(refused(await s.ask("book.get", { project: "site" }))).toBe("no_workshop");
    // число убрано из определения — уходит из книги вместе со сроком
    expect(await bad(DEF)).toBe("ok");
    expect(await bad({ ...DEF, numbers: {}, connections: {} })).toBe("ok");
    expect(await numbers(s)).toEqual([]);
    expect(await fire(s.env, s.fleet, outside(s), Date.now() + 2 * HOUR)).toBe(0);
  });

  it("каждый проход — строка истории флота: имя модуля, проект и имя числа в data", async () => {
    const { s, base } = await shop();
    const CH = "https://ch.fleet:8443/";
    s.env.CH_URL = CH;
    base.answer = () => rows([8.6, 43, 5]);
    await apply(s);
    await fire(s.env, s.fleet, outside(s), Date.now() + STEP + 1000);
    const lines = s.seen.net.filter((n) => n.url.startsWith(CH) && String(n.init?.body ?? "").includes('"file":"book"')).map((n) => JSON.parse(String(n.init!.body)) as { msg: string; kind: string; text: string; data: string });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ msg: "number", kind: "snapshot", text: "8.6 при цели ≤ 7.7 в час" });
    expect(JSON.parse(lines[0]!.data)).toEqual({ project: "site", number: "deaths", goal: "≤ 7.7 в час", commit: "c1", value: 8.6, out: true, ticket: "site-w1" });
  });

  // чьё: устав — кодовых миграций нет; замечание приёмки 10 дек.: срок числа на определении прежней формы не падает сбоем модуля
  it("сохранённое определение прежней формы: чтение книги отвечает словом с workshop_apply, проход числа — строка warn; после применения проход идёт", async () => {
    const { s, base } = await shop();
    base.answer = () => rows([7.5, 15, 2]);
    await apply(s);
    const { at: _at, ...role } = ROLE;
    await records(s.env, s.fleet, "workshop", [], "site").run("UPDATE def SET json = ? WHERE one = 1", JSON.stringify({ ...DEF, roles: { fight: role } }));
    expect(await s.ask("book.get", { project: "site" })).toMatchObject({ ok: false, error: "old_workshop", why: expect.stringContaining("workshop_apply") });
    const lines: [string, string][] = [];
    const w = { ...outside(s), log: { info() {}, warn: (m: string, x?: { why?: string }) => void lines.push([m, x?.why ?? ""]), error: (m: string) => { throw new Error(m); }, with() { return this; } } as never };
    const t0 = Date.now() + STEP + 1000;
    expect(await fire(s.env, s.fleet, w, t0)).toBe(1);
    expect(lines).toEqual([["проход числа не прошёл", expect.stringContaining("workshop_apply")]]);
    expect(await apply(s)).toMatchObject({ ok: true });
    expect(await fire(s.env, s.fleet, outside(s), t0 + STEP)).toBe(1);
    expect(await number(s)).toMatchObject({ value: 7.5, at: t0 + STEP });
  });
});

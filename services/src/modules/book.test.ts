// Эталоны «Книги метрик»: числа проекта-мастерской. чьё: дизайн мастерской, секции «Книга метрик: у числа одна мера
// и хозяин» и «Базы данных: ClickHouse — первая» (слово владельца 10 дек.); правило «пост только на переходе» — уточнение приёмки 10 дек.
import { describe, expect, it } from "vitest";
import { type BookConnection, type BookNumber, type Frame, ok, type Reply, type SessionRow, type WsBoard, type WsTicket } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { basePassword, FILE, type Repo, repoFleet, STOOD, storedDef } from "../../test/workshop.ts";
import { GUIDES } from "./mcp/guide.ts";
import { MEASURES } from "./workshop/measures.ts";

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
/** Флот с проектом-мастерской «site»: определение и файл запроса лежат в репозитории ролей, пароль базы — секретом проекта; база проекта —
 *  подделка сети по адресу подключения. */
async function shop(def: unknown = DEF, files: Record<string, string> = { "numbers/deaths.sql": SQL }) {
  const repo: Repo = { files: { ...files, [FILE]: JSON.stringify(def) }, sha: "c1" };
  const s = await repoFleet(repo);
  const base: Base = { answer: () => new Response("нет ответа", { status: 500 }) };
  const net = s.state.net;
  s.state.net = (url, init) => (url.startsWith(BASE) ? base.answer(String(init?.body ?? ""), new URL(url), init) : net(url, init));
  expect(await basePassword(s, "falcon-db")).toMatchObject({ ok: true });
  return { s, base, repo };
}
const apply = (s: Stand) => s.ask("workshop.apply", { project: "site" });
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error: (m: string, f: unknown) => { throw new Error(`${m}: ${JSON.stringify(f)}`); }, with() { return this; } } });
/** Ответ базы в форме JSONCompact: строки значений. */
const rows = (...data: unknown[][]) => Response.json({ meta: [{ name: "value" }, { name: "deaths" }, { name: "hours" }], data, rows: data.length });
const numbers = async (s: Stand) => ((await s.ask("book.get", { project: "site" })).result as { numbers: BookNumber[] }).numbers;
const number = async (s: Stand, name = "deaths") => (await numbers(s)).find((n) => n.name === name)!;
const board = async (s: Stand) => ((await s.ask("board.get", { project: "site", board: "perf" })).result as { boards: WsBoard[] }).boards[0]!;
const ticket = async (s: Stand, id: string) => ((await s.ask("board.get", { ticket: id })).result as { ticket: WsTicket }).ticket;
const refused = (r: Reply) => (r.ok ? "ok" : r.error);

describe("книга метрик", () => {
  // чьё: закреплённая секция «Обзор отвечает на вопросы владельца»: «Главное число — отметка у числа в книге; её называет владелец»
  it("главное число проекта: отметка у одного числа — в чтении книги оно первое, остальные в порядке определения; два главных — определение не принято", async () => {
    const cmd = (title: string, more = {}) => ({ title, owner: "fight", check: { at: "@laptop", run: "true", for: "30s" }, goal: "≥ 1", every: "15m", ...more });
    const three = { first: cmd("Первое"), steps: cmd("Вех на героя", { main: true }), last: cmd("Последнее") };
    const { s, repo } = await shop({ ...DEF, connections: {}, numbers: three }, {});
    expect(await apply(s)).toMatchObject({ ok: true });
    expect((await numbers(s)).map((n) => [n.name, n.main])).toEqual([["steps", true], ["first", undefined], ["last", undefined]]);
    repo.files[FILE] = JSON.stringify({ ...DEF, connections: {}, numbers: { ...three, last: cmd("Последнее", { main: true }) } });
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("numbers.steps.main, numbers.last.main: главное число у проекта одно") });
  });

  it("мера-запрос даёт снимок: запрос идёт в базу подключения только на чтение и с пределом времени, пароль — ключ флота", async () => {
    const { s, base } = await shop();
    const asked: { query: string; url: URL; auth: string }[] = [];
    base.answer = (query, url, init) => (asked.push({ query, url, auth: new Headers(init?.headers).get("authorization") ?? "" }), rows([7.5, 15, 2]));
    expect(await apply(s)).toMatchObject({ ok: true });
    // срок числа — по его расписанию от применения
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0 - 60_000);
    expect(asked).toHaveLength(0);
    await fire(s.env, s.fleet, outside(s), t0);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.query).toBe(SQL);
    expect(Object.fromEntries(asked[0]!.url.searchParams)).toEqual({ readonly: "1", max_execution_time: "30", default_format: "JSONCompact", param_fleet: s.fleet, param_project: "site" });
    expect(asked[0]!.auth).toBe("Basic " + btoa("falcon_r:pa55"));
    expect(await number(s)).toEqual({ name: "deaths", title: "Смертей в час", owner: "fight", goal: "≤ 7.7 в час", every: "15m", board: "perf", value: 7.5, at: t0 });
    // в цели — тикета нет; следующий срок — через расписание числа
    expect((await board(s)).tickets).toEqual([]);
    await fire(s.env, s.fleet, outside(s), t0 + 14 * 60_000);
    expect(asked).toHaveLength(1);
    await fire(s.env, s.fleet, outside(s), t0 + 15 * 60_000);
    expect((await number(s)).at).toBe(t0 + 15 * 60_000);
  });

  it("число три прохода подряд вне цели: тикет один, строка в нём одна, снимков три; возврат в цель сам, без держателя, закрывает его «ложной тревогой»; новый уход — второй тикет", async () => {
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
    // машинам — только переход через цель: отдыхающую сессию будит он, а не каждый снимок
    const crossed = () => s.sent("host").filter((b) => b.frame.from === ".book").map((b) => b.frame.what);
    expect(crossed()).toEqual(["book/site"]);
    const open = (await board(s)).tickets;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: "site-w1", state: "free", key: "number:deaths", count: 1, title: "Смертей в час: вне цели ≤ 7.7 в час" });
    const first = await ticket(s, "site-w1");
    expect(first).toMatchObject({ by: ".book", ready: "число в цели: ≤ 7.7 в час", links: ["number:deaths"] });
    expect(first.lines.map((l) => l.text)).toEqual(["ушло от цели: 8.6 при цели ≤ 7.7 в час"]);
    // ответ запроса целиком — в части для машин
    expect(JSON.parse(first.machine)).toEqual({ columns: ["value", "deaths", "hours"], rows: [[8.6, 43, 5]] });
    expect(await number(s)).toMatchObject({ value: 8.6, out: true, ticket: "site-w1" });

    // вернулось в цель само: строка и закрытие «ложная тревога»
    value = 6;
    await fire(s.env, s.fleet, outside(s), t0 + 3 * step);
    const closed = await ticket(s, "site-w1");
    expect(crossed()).toEqual(["book/site", "book/site"]);
    // чьё: закреплённое «Тикет: людям — коротко, машинам — всё» — ложная тревога: тикет книги никто не брал и не трогал, число вернулось само
    expect(closed).toMatchObject({ state: "closed", outcome: "false" });
    expect(closed.fact).toBeUndefined();
    expect(closed.lines.at(-1)).toMatchObject({ by: ".book", sys: true, text: "закрыл: ложная тревога — число вернулось само, в тикете нет ни одной строки — число в цели: 8.6 → 6 при цели ≤ 7.7 в час" });
    expect(await number(s)).toEqual(expect.not.objectContaining({ out: true, ticket: expect.anything() }));

    // ушло снова: ключ закрытого свободен — второй тикет
    value = 9;
    await fire(s.env, s.fleet, outside(s), t0 + 4 * step);
    expect((await board(s)).tickets.map((t) => t.id)).toEqual(["site-w2"]);
    expect((await board(s)).closed).toEqual({ false: 1 });
  });

  // чьё: слово владельца 15 дек. — пауза мастерской: меры на паузе не идут
  it("мастерская на паузе: проход числа тихий — ни запроса меры, ни снимка, ни тикета; пауза снята — следующий срок даёт снимок", async () => {
    const { s, base } = await shop();
    let asked = 0;
    base.answer = () => (asked++, rows([8.6, 43, 5]));
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    expect((await s.ask("workshop.pause", { project: "site", on: true })).ok).toBe(true);
    await fire(s.env, s.fleet, outside(s), t0);
    expect(asked).toBe(0);
    expect((await number(s)).at).toBeUndefined();
    expect((await board(s)).tickets).toHaveLength(0);
    expect((await s.ask("workshop.pause", { project: "site", on: false })).ok).toBe(true);
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(asked).toBe(1);
    expect((await number(s)).value).toBe(8.6);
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

  // чьё: закреплённое «Тикет: людям — коротко, машинам — всё» — «Книга запоминает значение при постановке — „было“»
  it("«было» тикета, который завёл человек: значение, когда ссылка на число легла, а не последнее перед закрытием; закрыт строкой «было → стало»", async () => {
    const { s, base } = await shop();
    let value = 9;
    base.answer = () => rows([value, 10, 2]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    const human = async (title: string) => ((await s.ask("board.do", { do: "post", project: "site", board: "perf", title, links: ["number:deaths"] })).result as { id: string }).id;
    const first = await human("Поднять выживаемость на арене");
    value = 8;
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    const second = await human("Уворот у босса");
    value = 5;
    await fire(s.env, s.fleet, outside(s), t0 + 2 * STEP);
    const got = await Promise.all([first, second].map((id) => ticket(s, id)));
    expect(got.map((t) => t.fact)).toEqual(["число в цели: Смертей в час — 9 → 5 при цели ≤ 7.7 в час", "число в цели: Смертей в час — 8 → 5 при цели ≤ 7.7 в час"]);
    expect(got[0]!.lines.at(-1)!.text).toBe("закрыл: сделано — число в цели: 9 → 5 при цели ≤ 7.7 в час");
  });

  // чьё: закреплённое «Книга метрик» — условие готовности «число в цели» проверяет книга; находка сверки ретро 11 дек.
  it("тикет с двумя числами закрыт, когда в цели оба: одно сошлось — тикет открыт; сошлось второе — «сделано»", async () => {
    const two = { ...DEF, numbers: { ...DEF.numbers, falls: { ...DEF.numbers.deaths, title: "Падений в час", query: "numbers/falls.sql", board: undefined } } };
    const { s, base } = await shop(two, { "numbers/deaths.sql": SQL, "numbers/falls.sql": "SELECT falls AS value FROM journal_hour" });
    let deaths = 9, falls = 9;
    base.answer = (query) => rows([query.includes("falls") ? falls : deaths, 0, 0]);
    await apply(s);
    const id = ((await s.ask("board.do", { do: "post", project: "site", board: "perf", title: "Арена: выживаемость и падения", links: ["number:deaths", "number:falls"] })).result as { id: string }).id;
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    deaths = 5;
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect((await ticket(s, id)).state).toBe("free");
    falls = 5;
    await fire(s.env, s.fleet, outside(s), t0 + 2 * STEP);
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done" });
  });

  // чьё: закреплённое «Дизайн — дело с пунктами»: «дело закрыто: у каждого куска исход и мера дизайна — „да“»; находка сверки прода 12 дек.
  it("дело с числом и куском в ссылках: число в цели, кусок открыт — дело открыто; кусок закрыт — следующий снимок закрывает дело", async () => {
    const { s, base } = await shop();
    base.answer = () => rows([5, 10, 2]);
    await apply(s);
    const post = async (title: string, links: string[]) => ((await s.ask("board.do", { do: "post", project: "site", board: "perf", title, links })).result as { id: string }).id;
    const piece = await post("Кусок: уворот у двери", []), job = await post("Дело: выживаемость на арене", ["number:deaths", piece]);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect((await ticket(s, job)).state).toBe("free");
    expect((await s.ask("board.do", { do: "close", ticket: piece, outcome: "dropped", line: "владелец: не делаем" })).ok).toBe(true);
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(await ticket(s, job)).toMatchObject({ state: "closed", outcome: "done", fact: "число в цели: Смертей в час — 5 при цели ≤ 7.7 в час" });
  });

  describe("число держит цель (hold): вернулось, когда пробыло в цели столько подряд", () => {
    // чьё: дизайн «Мастерская после недели POE2», правка 1 — из 233 закрытых касанием цели 199 снова ушли за сутки
    const HELD = { ...DEF, numbers: { deaths: { ...DEF.numbers.deaths, hold: "1h" } } };
    const utc = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
    /** Проходы числа по четверти часа: ответ меры → момент прохода. */
    async function held(def: unknown = HELD, files?: Record<string, string>) {
      const { s, base, repo } = await shop(def, files);
      await apply(s);
      let t = Date.now() + 1000;
      const pass = async (value: number | "рано" | "молчит") => {
        base.answer = () => (value === "молчит" ? new Response("Timeout exceeded", { status: 500 }) : value === "рано" ? rows([null, 0, 0]) : rows([value, 1, 1]));
        await fire(s.env, s.fleet, outside(s), (t += STEP));
        return t;
      };
      const waits = async () => (await board(s)).tickets.map((x) => x.waits);
      return { s, base, repo, pass, waits };
    }

    it("в цели — тикет ждёт до часа; ушло снова — тот же тикет без «повтора», отсчёт заново; пробыло час — закрыт", async () => {
      const { s, pass, waits } = await held();
      await pass(9);
      const first = await pass(6);
      expect(await number(s)).toMatchObject({ value: 6, holds: first + HOUR, ticket: "site-w1" });
      expect(await waits()).toEqual([[`number:deaths — рано: до ${utc(first + HOUR)}: в цели, держится`]]);
      await pass(6);
      await pass(9);
      expect(await number(s)).toEqual(expect.not.objectContaining({ holds: expect.anything() }));
      expect(await waits()).toEqual([undefined]);
      const again = await pass(6);
      for (let i = 0; i < 3; i++) await pass(6);
      expect((await number(s)).holds).toBe(again + HOUR);
      expect(await ticket(s, "site-w1")).toMatchObject({ state: "free", count: 1, lines: [{ text: "ушло от цели: 9 при цели ≤ 7.7 в час" }] });
      expect(await pass(6)).toBe(again + HOUR);
      expect(await ticket(s, "site-w1")).toMatchObject({ state: "closed", outcome: "false" });
      expect(await number(s)).toEqual(expect.not.objectContaining({ holds: expect.anything(), ticket: expect.anything() }));
      // машинам переходов два: ушло и вернулось
      expect(s.sent("host").filter((b) => b.frame.from === ".book").map((b) => b.frame.what)).toEqual(["book/site", "book/site"]);
      // вернулось — новый уход снова тикет
      await pass(9);
      expect((await board(s)).tickets.map((x) => x.id)).toEqual(["site-w2"]);
    });

    it("«рано» начинает отсчёт заново, молчание меры — нет: закрывает всё равно свежий снимок в цели", async () => {
      const { s, pass, waits } = await held();
      await pass(9);
      await pass(6);
      await pass("рано");
      expect(await waits()).toEqual([undefined]);
      const from = await pass(6);
      for (const x of [6, "молчит", "молчит", "молчит"] as const) await pass(x);
      expect(await number(s)).toMatchObject({ holds: from + HOUR, ticket: "site-w1", silent: { why: expect.stringContaining("Timeout") } });
      await pass(6);
      expect((await ticket(s, "site-w1")).state).toBe("closed");
    });

    it("смена цели начинает отсчёт заново", async () => {
      const { s, repo, pass } = await held();
      await pass(9);
      for (let i = 0; i < 3; i++) await pass(6);
      repo.files[FILE] = JSON.stringify({ ...HELD, numbers: { deaths: { ...HELD.numbers.deaths, goal: "≤ 8 в час" } } });
      expect(await apply(s)).toMatchObject({ ok: true });
      const from = await pass(6);
      expect((await number(s)).holds).toBe(from + HOUR);
      for (let i = 0; i < 3; i++) await pass(6);
      expect((await ticket(s, "site-w1")).state).toBe("free");
      await pass(6);
      expect((await ticket(s, "site-w1")).state).toBe("closed");
    });

    it("тикет с двумя числами не закрыт, пока второе держится", async () => {
      const two = { ...DEF, numbers: { deaths: { ...DEF.numbers.deaths, board: undefined }, falls: { ...HELD.numbers.deaths, title: "Падений в час", query: "numbers/falls.sql", board: undefined } } };
      const { s, pass } = await held(two, { "numbers/deaths.sql": SQL, "numbers/falls.sql": "SELECT falls AS value FROM journal_hour" });
      const id = ((await s.ask("board.do", { do: "post", project: "site", board: "perf", title: "Арена: выживаемость и падения", links: ["number:deaths", "number:falls"] })).result as { id: string }).id;
      await pass(9);
      for (let i = 0; i < 4; i++) await pass(6);
      expect((await ticket(s, id)).state).toBe("free");
      await pass(6);
      expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done" });
    });

    // снимки live-route-flicker рабочего флота за 24 дек. 2026, раз в 10 минут: x — вне цели. Из одинаковых
    // подряд идут те, что могут что-то решить: первый, а в цели — и последний
    it("число, дрожавшее сутки, — один тикет и одна побудка роли", async () => {
      const DAY = "..xxxx.xxxxxxxx.xxx...xxx...xxxxxxxxxx.x.........xxxx..xxxxx.xxxxxx...x.xxxxxx.xxxxxxxxxxxxxxxx.xxxxxxx.x.xxx";
      const { s, base } = await shop({ ...DEF, roles: { fight: { ...ROLE, wake: { numbers: ["deaths"] } } }, numbers: { deaths: { ...DEF.numbers.deaths, every: "10m", hold: "6h" } } });
      s.state.sessions = [{ callsign: "fight@laptop", serial: "s-00000000-0000-4000-8000-000000000001", state: "idle", spec: { name: "fight", cwd: "~", project: "site" }, by: "~yuri@example.com", since: 1 }];
      await apply(s);
      s.seen.delivered.length = 0;
      let t = Date.now() + 1000;
      for (const [i, x] of [...DAY].entries()) {
        t += 10 * 60_000;
        if (x === DAY[i - 1] && (x === "x" || x === DAY[i + 1])) continue;
        base.answer = () => rows([x === "x" ? 9 : 6, 1, 1]);
        await fire(s.env, s.fleet, outside(s), t);
      }
      expect(await board(s)).toMatchObject({ tickets: [{ id: "site-w1", count: 1 }], closed: {} });
      const said = (s.seen.delivered.filter((f) => f.type === "role.wake") as (Frame & { text: string })[]).filter((f) => f.text.split("\n").some((l) => !STOOD.test(l)));
      expect(said).toHaveLength(1);
    });
  });

  it("цель числа сменили в определении: в открытом тикете числа строка «цель сменена», этот проход его не закрывает", async () => {
    const { s, base, repo } = await shop();
    base.answer = () => rows([8.6, 43, 5]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect((await ticket(s, "site-w1")).state).toBe("free");
    repo.files[FILE] = JSON.stringify({ ...DEF, numbers: { deaths: { ...DEF.numbers.deaths, goal: "≤ 9 в час" } } });
    expect(await apply(s)).toMatchObject({ ok: true });
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    const t = await ticket(s, "site-w1");
    expect(t.state).toBe("free");
    expect(t.lines.at(-1)).toMatchObject({ by: ".book", sys: true, text: "цель сменена: ≤ 7.7 в час → ≤ 9 в час" });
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
    // секрета с паролем нет — тоже «не ответила», словами
    await s.ask("secret.remove", { project: "site", name: "falcon-db" });
    await fire(s.env, s.fleet, outside(s), t0 + 2 * step);
    expect((await number(s)).silent).toMatchObject({ at: t0 + 2 * step, why: "в сейфе проекта нет: falcon-db" });
    // значение не число — не снимок
    await basePassword(s, "falcon-db");
    base.answer = () => rows(["много", 1, 1]);
    await fire(s.env, s.fleet, outside(s), t0 + 3 * step);
    expect(await number(s)).toMatchObject({ value: 7, at: t0, silent: { why: expect.stringContaining("не число") } });
    // ответ не той формы — тоже не снимок
    base.answer = () => new Response("value\n7\n");
    await fire(s.env, s.fleet, outside(s), t0 + 4 * step);
    expect(await number(s)).toMatchObject({ value: 7, at: t0, silent: { at: t0 + 4 * step } });
    // ответила снова — снимок свежий, «не ответила» снято
    base.answer = () => rows(["6.5", 13, 2]);
    await fire(s.env, s.fleet, outside(s), t0 + 5 * step);
    expect(await number(s)).toEqual(expect.objectContaining({ value: 6.5, at: t0 + 5 * step }));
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
    const { s, repo } = await shop();
    const bad = async (def: unknown) => {
      repo.files[FILE] = JSON.stringify(def);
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
    // пароль базы — секрет своего проекта: чужой и тот, которого нет, для подключения одно и то же
    s.state.projects = [...s.state.projects, { id: "hardphone", name: "Сосед", members: ["~yuri@example.com"] }];
    expect(await basePassword(s, "other-db", "hardphone")).toMatchObject({ ok: true });
    for (const key of ["other-db", "none-db"]) expect(await bad({ ...DEF, connections: { journal: { ...DEF.connections.journal, key } } })).toBe(`bad_workshop: connections.journal.key: в сейфе проекта нет: ${key}`);
    // у пароля базы одна переменная: какая из двух пароль, книга не угадывает
    await s.ask("secret.put", { project: "site", name: "para-db", about: "База: вход", vars: { DB_USER: "Имя", DB_PASSWORD: "Пароль" }, values: { DB_USER: "a", DB_PASSWORD: "b" } });
    expect(await bad({ ...DEF, connections: { journal: { ...DEF.connections.journal, key: "para-db" } } })).toBe("bad_workshop: connections.journal.key: секрет para-db: паролю базы нужна одна переменная, а их 2");
    // ни одно не применилось: действует встроенное, чисел в нём нет
    expect((await s.ask("book.get", { project: "site" })).result).toMatchObject({ numbers: [], connections: [] });
    expect(refused(await s.ask("workshop.get", { project: "site" }))).toBe("no_workshop");
    // число убрано из определения — уходит из книги вместе со сроком
    expect(await bad(DEF)).toBe("ok");
    expect(await bad({ ...DEF, numbers: {}, connections: {} })).toBe("ok");
    expect(await numbers(s)).toEqual([]);
    // сработал один проход мастерской: правил чисел нет
    expect(await fire(s.env, s.fleet, outside(s), Date.now() + 2 * HOUR)).toBe(1);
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

  // чьё: разбор ошибок рабочего флота 23 дек. — 2 052 строки «мера молчит» о выключенной машине за неделю
  it("мера молчит — одна строка истории на смену, а не на каждый проход; заговорила — строка снимка, замолчала снова — новая строка", async () => {
    const { s, base } = await shop();
    const CH = "https://ch.fleet:8443/", said = () => s.seen.net.filter((n) => n.url.startsWith(CH) && String(n.init?.body ?? "").includes('"file":"book"')).map((n) => { const l = JSON.parse(String(n.init!.body)); return `${l.level} ${l.kind}`; });
    s.env.CH_URL = CH;
    await apply(s);
    let t = Date.now() + 1000;
    const pass = async (answer: () => Response, times = 1) => { base.answer = answer; for (let k = 0; k < times; k++) await fire(s.env, s.fleet, outside(s), (t += STEP)); };
    const mute = () => new Response("Code: 159. Timeout exceeded", { status: 500 });
    await pass(mute, 3);
    expect(said()).toEqual(["warn silent"]);
    await pass(() => rows([null, 0, 0]), 2);
    expect(said()).toEqual(["warn silent", "info early"]);
    await pass(() => rows([5, 1, 1]));
    await pass(mute, 2);
    expect(said()).toEqual(["warn silent", "info early", "info snapshot", "warn silent"]);
  });

  // чьё: устав — кодовых миграций нет; замечание приёмки 10 дек.: срок числа на определении прежней формы не падает сбоем модуля
  it("сохранённое определение прежней формы: чтение книги отвечает словом с workshop_apply, проход числа тихий; после применения проход идёт", async () => {
    const { s, base } = await shop();
    base.answer = () => rows([7.5, 15, 2]);
    await apply(s);
    const { at: _at, ...role } = ROLE;
    await storedDef(s, { ...DEF, roles: { fight: role } });
    expect(await s.ask("book.get", { project: "site" })).toMatchObject({ ok: false, error: "old_workshop", why: expect.stringContaining("workshop_apply") });
    // срок не падает сбоем модуля: журнал стенда на error роняет тест
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(await apply(s)).toMatchObject({ ok: true });
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(await number(s)).toMatchObject({ value: 7.5, at: t0 + STEP });
  });
});

// чьё: дизайн мастерской, секция «Роль будят будильники и её условия» (слово владельца 10 дек.: «Нужны доп условия
// пробуждения - по тикетам и метрикам … метрики по запросам, сами запросы с провекрой результата»); добавки приёмки 10 дек.: держателя
// закрытого тикета числа будит строка о закрытии; у подключения — когда ответило и молчит ли
describe("книга метрик: числа — условия побудки роли", () => {
  /** Роль назвала число «смертей в час» условием побудки. */
  const WAKING = { ...DEF, roles: { fight: { ...ROLE, wake: { numbers: ["deaths"] } } } };
  const worker: SessionRow = { callsign: "fight@laptop", serial: "s-00000000-0000-4000-8000-000000000001", state: "idle", spec: { name: "fight", cwd: "~", project: "site" }, by: "~yuri@example.com", since: 1 };
  /** Побудки, ушедшие машинам, — и сброс счёта: что ушло с прошлого вызова. Строк о стоящих тикетах здесь нет: у них свои эталоны. */
  const wakes = (s: Stand) => {
    const got = (s.seen.delivered.filter((f) => f.type === "role.wake") as (Frame & { to: string; name: string; text: string })[]).map((f) => ({ to: `${f.name}@${f.to.split("@")[1]}`, lines: f.text.split("\n").filter((l) => !STOOD.test(l)) })).filter((w) => w.lines.length);
    s.seen.delivered.length = 0;
    return got;
  };

  it("число в условиях роли ушло от цели — побудка одна, в сводке название, значение, цель и ответ меры; два прохода вне цели — побудок нет, строка ждёт следующей побудки; вернулось и ушло снова — новая побудка", async () => {
    const { s, base } = await shop(WAKING);
    s.state.sessions = [worker];
    let value = 8.6;
    base.answer = () => rows([value, 43, 5]);
    await apply(s);
    wakes(s);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    const first = wakes(s);
    expect(first).toHaveLength(1);
    expect(first[0]!.to).toBe("fight@laptop");
    expect(first[0]!.lines[0]).toBe('— число «Смертей в час» ушло от цели: 8.6 при цели ≤ 7.7 в час · ответ меры: {"columns":["value","deaths","hours"],"rows":[[8.6,43,5]]}');
    // ещё два прохода вне цели: новых побудок нет
    value = 9.1;
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    value = 9.4;
    await fire(s.env, s.fleet, outside(s), t0 + 2 * STEP);
    expect(wakes(s)).toEqual([]);
    // следующая побудка роли любого источника несёт строку числа — одну, с последним значением; сказанная снята
    expect(await s.ask("role.knock", { project: "site", role: "fight", text: "посмотри доску" })).toMatchObject({ ok: true });
    expect(wakes(s).map((x) => x.lines.filter((l) => l.includes("число «")))).toEqual([[expect.stringContaining("— число «Смертей в час» вне цели: 9.4 при цели ≤ 7.7 в час · ответ меры: ")]]);
    expect(await s.ask("role.knock", { project: "site", role: "fight", text: "ещё раз" })).toMatchObject({ ok: true });
    expect(wakes(s).flatMap((x) => x.lines.filter((l) => l.includes("число «")))).toEqual([]);
    // вернулось в цель: тикет свободен — будить некого; ушло снова — новая побудка
    value = 6;
    await fire(s.env, s.fleet, outside(s), t0 + 3 * STEP);
    expect(wakes(s)).toEqual([]);
    value = 9;
    await fire(s.env, s.fleet, outside(s), t0 + 4 * STEP);
    const again = wakes(s);
    expect(again).toHaveLength(1);
    expect(again[0]!.lines[0]).toContain("ушло от цели: 9 при цели");
  });

  it("строка числа, которое вернулось в цель до побудки, снята: следующая побудка её не несёт", async () => {
    const { s, base } = await shop(WAKING);
    s.state.sessions = [worker];
    let value = 8.6;
    base.answer = () => rows([value, 43, 5]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    value = 6;
    await fire(s.env, s.fleet, outside(s), t0 + 2 * STEP);
    wakes(s);
    await s.ask("role.knock", { project: "site", role: "fight", text: "посмотри доску" });
    expect(wakes(s).flatMap((x) => x.lines.filter((l) => l.includes("число «")))).toEqual([]);
  });

  it("число вне цели, применено определение без этого числа в условиях роли — следующая побудка роли строки не несёт", async () => {
    const { s, base, repo } = await shop(WAKING);
    s.state.sessions = [worker];
    base.answer = () => rows([8.6, 43, 5]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    // строка ждёт побудки; роль больше не называет число
    repo.files[FILE] = JSON.stringify(DEF);
    expect(await apply(s)).toMatchObject({ ok: true });
    wakes(s);
    await s.ask("role.knock", { project: "site", role: "fight", text: "посмотри доску" });
    const got = wakes(s);
    expect(got).toHaveLength(1);
    expect(got[0]!.lines.filter((l) => l.includes("число «"))).toEqual([]);
  });

  it("число, не названное ни одной ролью, ушло от цели: побудок нет, тикет на доске один", async () => {
    const { s, base } = await shop();
    s.state.sessions = [worker];
    base.answer = () => rows([8.6, 43, 5]);
    await apply(s);
    wakes(s);
    await fire(s.env, s.fleet, outside(s), Date.now() + STEP + 1000);
    expect(wakes(s)).toEqual([]);
    expect((await board(s)).tickets.map((t) => t.id)).toEqual(["site-w1"]);
  });

  // чьё: находка совета о выкладке на прод 11 дек. — взятие с пояснением пишет «взял — …»: такой тикет считался нетронутым
  it("тикет числа взяли с пояснением и отдали; число вернулось в цель — «сделано», а не «ложная тревога»", async () => {
    const { s, base } = await shop();
    s.state.sessions = [worker];
    let value = 8.6;
    base.answer = () => rows([value, 43, 5]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(await s.ask("board.do", { do: "take", ticket: "site-w1", line: "смотрю арену" }, "klaptop", "fight@laptop")).toMatchObject({ ok: true });
    expect(await s.ask("board.do", { do: "give", ticket: "site-w1", line: "поднял порог уворота, жду снимка" }, "klaptop", "fight@laptop")).toMatchObject({ ok: true });
    value = 6;
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(await ticket(s, "site-w1")).toMatchObject({ state: "closed", outcome: "done" });
  });

  // чьё: слово владельца 12 дек. — «Тикет числа, который взяли и закрыли без единой строки, получает исход „ложная тревога“, как нетронутый»
  it("тикет числа взят и без строк роли, число вернулось — «ложная тревога», держателя нет; со строкой роли — «сделано»", async () => {
    const { s, base } = await shop();
    s.state.sessions = [worker];
    let value = 8.6;
    base.answer = () => rows([value, 43, 5]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    const round = async (n: number, id: string, work?: string) => {
      value = 8.6;
      await fire(s.env, s.fleet, outside(s), t0 + n * STEP);
      expect(await s.ask("board.do", { do: "take", ticket: id }, "klaptop", "fight@laptop")).toMatchObject({ ok: true });
      if (work) expect(await s.ask("board.do", { do: "add", ticket: id, line: work }, "klaptop", "fight@laptop")).toMatchObject({ ok: true });
      value = 6;
      await fire(s.env, s.fleet, outside(s), t0 + (n + 1) * STEP);
      return ticket(s, id);
    };
    const idle = await round(0, "site-w1");
    expect(idle).toMatchObject({ state: "closed", outcome: "false" });
    expect([idle.holder, idle.fact]).toEqual([undefined, undefined]);
    expect(await round(2, "site-w2", "поднял порог уворота")).toMatchObject({ state: "closed", outcome: "done" });
  });

  it("тикет числа взят работником роли; число вернулось в цель — работника будит строка о закрытии с номером тикета, в истории флота побудка с источником book", async () => {
    const { s, base } = await shop();
    const CH = "https://ch.fleet:8443/";
    s.env.CH_URL = CH;
    s.state.sessions = [worker];
    let value = 8.6;
    base.answer = () => rows([value, 43, 5]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(await s.ask("board.do", { do: "take", ticket: "site-w1" }, "klaptop", "fight@laptop")).toMatchObject({ ok: true });
    wakes(s);
    value = 6;
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(wakes(s)).toEqual([{ to: "fight@laptop", lines: ["— твой site-w1 «Смертей в час: вне цели ≤ 7.7 в час» закрыт: ложная тревога — число вернулось само, в тикете нет ни одной строки — число в цели: 8.6 → 6 при цели ≤ 7.7 в час"] }]);
    const woke = s.seen.net.filter((n) => n.url.startsWith(CH) && String(n.init?.body ?? "").includes('"msg":"wake"')).map((n) => JSON.parse(String(n.init!.body)) as { kind: string; session: string; text: string });
    expect(woke).toEqual([expect.objectContaining({ kind: "book", session: "fight@laptop", text: expect.stringContaining("site-w1") })]);
  });

  // чьё: дизайн мастерской, рабочий текст — сессию вне ролей будит строка её тикета
  it("тикет числа держит сессия проекта вне ролей; число вернулось в цель — её будит строка о закрытии", async () => {
    const { s, base } = await shop();
    const design: SessionRow = { ...worker, callsign: "design@laptop", serial: "s-00000000-0000-4000-8000-000000000005", spec: { name: "design", cwd: "~/designs", project: "site" } };
    s.state.sessions = [worker, design];
    let value = 8.6;
    base.answer = () => rows([value, 43, 5]);
    await apply(s);
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(await s.ask("board.do", { do: "take", ticket: "site-w1" }, "klaptop", "design@laptop")).toMatchObject({ ok: true });
    wakes(s);
    value = 6;
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(wakes(s)).toEqual([{ to: "design@laptop", lines: ["— твой site-w1 «Смертей в час: вне цели ≤ 7.7 в час» закрыт: ложная тревога — число вернулось само, в тикете нет ни одной строки — число в цели: 8.6 → 6 при цели ≤ 7.7 в час"] }]);
  });

  // чьё: закреплённое «Книга метрик: у числа одна мера и хозяин»; находка 23 дек. — описание звало к двум снятым мерам и молчало о пяти
  it("справка мастерской называет ровно те готовые меры, что есть, и ровно их параметры", () => {
    const said = /^- measure и params — готовая мера(.*)$/m.exec(GUIDES.find((g) => g.uri === "fleet://guide/workshop")!.text)![1]!;
    const named = [...said.matchAll(/([a-z][a-z-]*) \{([a-z, ]+)\}/g)].map(([, name, params]) => [name!, params!.split(", ").sort()] as const);
    // остальное книга даёт мере сама
    const own = ["fleet", "project", "workers", "root"];
    const real = Object.entries(MEASURES).map(([name, sql]) => [name, [...new Set([...sql.matchAll(/\{(\w+):/g)].map((m) => m[1]!))].filter((x) => !own.includes(x)).sort()] as const);
    expect(Object.fromEntries(named)).toEqual(Object.fromEntries(real));
    expect(named).toHaveLength(real.length);
  });

  // чьё: договор page/d-project-root — мера «стоят без дела» корневую не считает, позывной ей даёт служба
  it("«стоят без дела»: книга называет мере нынешний позывной корневой; корневой нет — пусто; другим мерам — ничего", async () => {
    const idle = { title: "Стоят без дела", owner: "fight", measure: "idle-sessions", params: { hours: "24", human: "no" }, goal: "= 0", every: "15m" };
    const { s } = await shop({ ...DEF, numbers: { idle, moved: { ...idle, measure: "fact-done", params: { hours: "24" } } } }, {});
    s.env.CH_URL = BASE;
    const asked: Record<string, string | null>[] = [], net = s.state.net;
    s.state.net = (url, init) => {
      if (!url.startsWith(BASE)) return net(url, init);
      const body = String(init?.body ?? ""), name = Object.keys(MEASURES).find((m) => MEASURES[m] === body);
      if (name) asked.push({ name, root: new URL(url).searchParams.get("param_root") });
      return Response.json({ meta: [{ name: "value" }], data: [[0]], rows: 1 });
    };
    expect(await apply(s)).toMatchObject({ ok: true });
    const t0 = Date.now() + STEP + 1000, site = s.state.projects.find((p) => p.id === "site")!;
    await fire(s.env, s.fleet, outside(s), t0);
    // номер у проекта прежний, а сессия переехала: мере — нынешний позывной
    s.state.sessions = [{ ...worker, callsign: "lead@laptop", state: "stopped" }, { ...worker, callsign: "lead@server" }];
    site.root = worker.serial!;
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(asked.filter((x) => x.name === "idle-sessions").map((x) => x.root)).toEqual(["", "lead@server"]);
    expect(asked.filter((x) => x.name === "fact-done").map((x) => x.root)).toEqual([null, null]);
  });

  it("готовая мера по событиям тикетов: запрос — текст меры мастерской, параметры — флот, проект и params числа; неизвестное имя и параметры у команды — определение не принято", async () => {
    const urgent = { title: "Срочные без хозяина", owner: "fight", from: "journal", measure: "urgent-free", params: { board: "perf" }, goal: "= 0", every: "15m" };
    const { s, base, repo } = await shop({ ...WAKING, numbers: { "urgent-free": urgent }, roles: { fight: { ...ROLE, wake: { numbers: ["urgent-free"] } } } }, {});
    s.state.sessions = [worker];
    const asked: { query: string; params: Record<string, string> }[] = [];
    base.answer = (query, url) => {
      asked.push({ query, params: Object.fromEntries([...url.searchParams].filter(([k]) => k.startsWith("param_"))) });
      return Response.json({ meta: [{ name: "value" }, { name: "tickets" }], data: [[1, ["site-w7"]]], rows: 1 });
    };
    expect(await apply(s)).toMatchObject({ ok: true });
    wakes(s);
    await fire(s.env, s.fleet, outside(s), Date.now() + STEP + 1000);
    expect(asked).toEqual([{ query: MEASURES["urgent-free"], params: { param_board: "perf", param_fleet: s.fleet, param_project: "site", param_workers: "['fight@laptop']" } }]);
    expect(await number(s, "urgent-free")).toMatchObject({ value: 1, out: true });
    // условие «по тикетам» будит роль так же, как число проекта
    expect(wakes(s).map((x) => x.lines[0])).toEqual(['— число «Срочные без хозяина» ушло от цели: 1 при цели = 0 · ответ меры: {"columns":["value","tickets"],"rows":[[1,["site-w7"]]]}']);
    const bad = async (number: unknown) => {
      repo.files[FILE] = JSON.stringify({ ...DEF, numbers: { "urgent-free": number } });
      const r = await apply(s);
      return r.ok ? "ok" : `${r.error}: ${r.why}`;
    };
    expect(await bad({ ...urgent, measure: "no-such" })).toBe("bad_workshop: numbers.urgent-free.measure: готовой меры no-such нет; есть: idle-sessions, urgent-free, fact-done, empty-wakes, fix-held, fix-kept, fix-failed, self-closed, given");
    expect(await bad({ ...urgent, query: "numbers/deaths.sql" })).toMatch(/у числа одна мера/);
    const { from: _f, measure: _m, ...rest } = urgent;
    expect(await bad({ ...rest, check: { at: "@laptop", run: "true", for: "30s" } })).toMatch(/numbers\.urgent-free\.params: параметры — у меры-запроса/);
    expect(await bad({ ...rest, from: "journal", check: { at: "@laptop", run: "true", for: "30s" } })).toMatch(/numbers\.urgent-free\.from: подключение называют вместе с query или measure/);
    expect(await bad({ ...rest, query: "numbers/deaths.sql" })).toMatch(/numbers\.urgent-free\.from: запросу проекта \(query\) нужно подключение/);
  });

  // чьё: закреплённая секция «Обзор отвечает на вопросы владельца»: «Числа о самой мастерской — готовые меры книги; подключать базу проекту для них не нужно»
  it("готовая мера без подключения: службы считают её своим доступом к истории флота — значение есть, пустое окно — «рано»; история не подключена — мера молчит с причиной", async () => {
    const take = { title: "«Сделано» фактом", owner: "fight", measure: "fact-done", params: { hours: "24" }, goal: "≤ 60", every: "15m" };
    const { s } = await shop({ ...DEF, connections: {}, numbers: { "fact-done": take } }, {});
    const CH = "https://ch.fleet:8443/";
    const asked: { query: string; url: URL; auth: string }[] = [];
    let answer: unknown[][] = [[12.5, 3]];
    const net = s.state.net;
    s.state.net = (url, init) => {
      if (!url.startsWith(CH) || String(init?.body ?? "") !== MEASURES["fact-done"]) return net(url, init);
      asked.push({ query: String(init!.body), url: new URL(url), auth: String(new Headers(init!.headers).get("authorization")) });
      return Response.json({ meta: [{ name: "value" }, { name: "done" }], data: answer, rows: answer.length });
    };
    expect(await apply(s)).toMatchObject({ ok: true });
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(await number(s, "fact-done")).toMatchObject({ silent: { why: expect.stringContaining("история флота не подключена") } });
    Object.assign(s.env, { CH_URL: CH, CH_USER: "sb2", CH_PASSWORD: "fleet-pass" });
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(await number(s, "fact-done")).toMatchObject({ value: 12.5, at: t0 + STEP });
    expect(Object.fromEntries(asked[0]!.url.searchParams)).toEqual({ readonly: "1", max_execution_time: "30", default_format: "JSONCompact", final: "1", param_hours: "24", param_fleet: s.fleet, param_project: "site", param_workers: "['fight@laptop']" });
    expect(asked[0]!.auth).toBe("Basic " + btoa("sb2:fleet-pass"));
    answer = [[null, 0]];
    await fire(s.env, s.fleet, outside(s), t0 + 2 * STEP);
    expect(await number(s, "fact-done")).toMatchObject({ value: 12.5, at: t0 + STEP, silent: { at: t0 + 2 * STEP, why: expect.stringContaining("рано") } });
  });

  it("событие срочного тикета несёт в историю флота urgent: по нему готовая мера читает «срочные свободные»", async () => {
    const { s } = await shop();
    const CH = "https://ch.fleet:8443/";
    s.env.CH_URL = CH;
    await apply(s);
    const hot = ((await s.ask("board.do", { do: "post", project: "site", board: "perf", title: "Бот стоит", urgent: true })).result as { id: string }).id;
    const calm = ((await s.ask("board.do", { do: "post", project: "site", board: "perf", title: "Вопрос о цене" })).result as { id: string }).id;
    await s.ask("board.do", { do: "add", ticket: hot, line: "стоит третий час" });
    await s.ask("board.do", { do: "urgent", ticket: calm });
    await s.ask("board.do", { do: "urgent", ticket: hot, urgent: false });
    const events = s.seen.net.filter((n) => n.url.startsWith(CH) && String(n.init?.body ?? "").includes('"msg":"ticket"')).map((n) => JSON.parse(String(n.init!.body)) as { kind: string; data: string })
      .map((l) => { const d = JSON.parse(l.data) as { ticket: string; urgent?: boolean }; return [l.kind, d.ticket, d.urgent ?? false]; });
    expect(events).toEqual([["post", hot, true], ["post", calm, false], ["add", hot, true], ["urgent", calm, true], ["urgent", hot, false]]);
  });

  // чьё: page/d-shop, «Договор» → «Книга»: «готово ли и в проде ли» — 39 вопросов владельца за 13 суток
  it("час прода: число в днях и в часах дают один час; снимка или отметки нет — поля нет; двух отметок и чужой единицы определение не принимает", async () => {
    const n = (goal: string, more = {}) => ({ title: "Ждёт прода", owner: "fight", check: { at: "@laptop", run: "true", for: "30s" }, goal, every: "15m", ...more });
    const def = (numbers: object) => ({ ...DEF, connections: {}, numbers });
    const { s, repo } = await shop(def({ days: n("≤ 2 дн", { prod: true }), hours: n("≤ 48 ч") }), {});
    const answer = s.state.answer;
    let out = "1.5";
    s.state.answer = (f: Frame) => (f.type === "shell.run" ? ok(f.id!, { state: "done", code: 0, out }) : answer(f));
    const prod = async () => ((await s.ask("book.get", { project: "site" })).result as { prod?: number }).prod;
    await apply(s);
    expect(await prod()).toBeUndefined();
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(await prod()).toBe(t0 - 36 * HOUR);
    repo.files[FILE] = JSON.stringify(def({ days: n("≤ 2 дн"), hours: n("≤ 48 ч", { prod: true }) }));
    await apply(s);
    out = "36";
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(await prod()).toBe(t0 + STEP - 36 * HOUR);
    repo.files[FILE] = JSON.stringify(def({ days: n("≤ 2 дн", { prod: true }), hours: n("≤ 48 ч", { prod: true }) }));
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("numbers.days.prod, numbers.hours.prod: число о часе прода у проекта одно") });
    repo.files[FILE] = JSON.stringify(def({ days: n("≤ 2 %", { prod: true }) }));
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("numbers.days.prod: единица цели — ч или дн, а не «%»") });
  });

  it("история чисел: точки от старых к новым только у чисел определения; база не ответила или не подключена — отказ, а книга отвечает; не участнику — отказ", async () => {
    const { s, base } = await shop();
    base.answer = () => rows([7, 14, 2]);
    await apply(s);
    await fire(s.env, s.fleet, outside(s), Date.now() + STEP + 1000);
    const history = (as?: string) => s.ask("book.history", { project: "site" }, as);
    expect(await history()).toMatchObject({ ok: false, error: "analytics_unavailable" });
    const CH = "https://ch.fleet:8443/", net = s.state.net, asked: URL[] = [];
    let down = false;
    s.env.CH_URL = CH;
    s.state.net = (url, init) => {
      if (!url.startsWith(CH) || !String(init?.body ?? "").includes("snapshot'")) return net(url, init);
      asked.push(new URL(url));
      return down ? new Response("Code: 159. DB::Exception: Timeout exceeded", { status: 500 }) : Response.json({ data: [["deaths", "3000", 9], ["deaths", "2000", 8.5], ["gone", "2000", 1]] });
    };
    expect(await history()).toMatchObject({ ok: true, result: { points: { deaths: [[2000, 8.5], [3000, 9]] } } });
    expect(((await history()).result as { points: object }).points).not.toHaveProperty("gone");
    expect(Object.fromEntries(asked[0]!.searchParams)).toMatchObject({ readonly: "1", param_fleet: s.fleet, param_project: "site" });
    down = true;
    expect(await history()).toMatchObject({ ok: false, error: "analytics_unavailable", why: expect.stringContaining("Timeout exceeded") });
    expect(await number(s)).toMatchObject({ value: 7 });
    s.state.projects = s.state.projects.map((p) => ({ ...p, members: ["~yuri@example.com"] }));
    expect(await history("kanya1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("подключение: когда последний раз ответило мере; база не ответила — silent с причиной, время ответа прежнее; «рано» — ответ", async () => {
    const { s, base } = await shop();
    const conn = async () => ((await s.ask("book.get", { project: "site" })).result as { connections: BookConnection[] }).connections[0]!;
    base.answer = () => rows([7, 14, 2]);
    await apply(s);
    expect(await conn()).toEqual({ name: "journal", kind: "clickhouse", url: BASE, user: "falcon_r" });
    const t0 = Date.now() + STEP + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    expect(await conn()).toEqual({ name: "journal", kind: "clickhouse", url: BASE, user: "falcon_r", at: t0 });
    base.answer = () => new Response("Code: 159. DB::Exception: Timeout exceeded", { status: 500 });
    await fire(s.env, s.fleet, outside(s), t0 + STEP);
    expect(await conn()).toMatchObject({ at: t0, silent: { at: t0 + STEP, why: expect.stringContaining("Timeout exceeded") } });
    base.answer = () => rows();
    await fire(s.env, s.fleet, outside(s), t0 + 2 * STEP);
    const early = await conn();
    expect(early.at).toBe(t0 + 2 * STEP);
    expect(early.silent).toBeUndefined();
  });
});

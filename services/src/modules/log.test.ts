// Эталоны истории флота: журнал машин в ClickHouse — приём пачки, повтор пачки, чтение с отбором.
// Источник — дизайн «Аккаунты и модели»: слово пользователя 15 нояб. — «вся история и весь лог должен быть в ClickHouse».
import { env as bound } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { LogRow } from "@sb/protocol";
import { log } from "../env.ts";
import { logLines, queued } from "../index.ts";
import { type Stand, stand } from "../../test/stand.ts";

const CH = { CH_URL: "https://ch.test:8443/", CH_USER: "sb", CH_PASSWORD: "pw" };
type Row = Record<string, string | number>;

/** Подделка ClickHouse для таблицы истории: строки вставки складываются по ключу таблицы; чтение применяет отбор из параметров запроса, как сам запрос. */
function clickhouse(s: Stand) {
  const rows = new Map<string, Row>();
  const queries: string[] = [];
  s.state.net = (url, init) => {
    const p = new URL(url).searchParams;
    const q = p.get("query") ?? "";
    queries.push(q);
    if (q.startsWith("INSERT INTO sb2_log")) for (const l of String(init?.body).split("\n")) {
      const r = JSON.parse(l) as Row;
      rows.set([r.fleet, r.machine, r.file, r.pos, r.n].join("|"), r);
    }
    if (!q.startsWith("SELECT")) return new Response("");
    const list = (name: string) => (p.get(name) ?? "[]").slice(1, -1).split(",").map((x) => x.slice(1, -1));
    const fits = (r: Row) =>
      r.fleet === p.get("param_fleet") && list("param_machines").includes(String(r.machine)) &&
      (!q.includes("startsWith(msg") || String(r.msg).startsWith(p.get("param_msg")!)) && (!q.includes("session = ") || r.session === p.get("param_session")) &&
      (!q.includes("account = ") || r.account === p.get("param_account")) && (!q.includes("{levels:") || list("param_levels").includes(String(r.level))) &&
      (!q.includes("{since:") || Number(r.at) * 1000 >= Number(p.get("param_since"))) && (!q.includes("{before:") || Number(r.at) * 1000 < Number(p.get("param_before")));
    const data = [...rows.values()].filter(fits).sort((a, b) => Number(b.at) - Number(a.at)).slice(0, Number(p.get("param_limit")))
      // время строки запрос отдаёт под именем ms: одноимённый с колонкой псевдоним at настоящий ClickHouse подставил бы и в условие отбора
      .map((r) => ({ ...r, ms: String(Math.round(Number(r.at) * 1000)) }));
    return Response.json({ data });
  };
  return { rows, queries };
}

const T = Date.UTC(2026, 10, 15, 12, 0, 0);
const line = (t: number, msg: string, fields: Record<string, unknown> = {}) => JSON.stringify({ t, level: "info", part: "host", msg, machine: "чужая", fleet: "чужой", ...fields });
const write = (s: Stand, lines: string[], pos = 0, as = "klaptop", file = "host-2026-11-15.jsonl") => s.ask("log.write", { files: [{ file, pos, lines }] }, as);
const read = async (s: Stand, f: Record<string, unknown>, as = "kyura1") => (await s.ask("log.query", f, as)).result as { lines: LogRow[]; cut: boolean };

describe("история флота: журнал машин в ClickHouse", () => {
  // эталон: «Одна и та же пачка строк отправлена дважды» — чьё: код, так устроена аналитика точек
  it("пачка дважды — строк столько же; ключ строки — машина из пропуска, файл, начало пачки и номер строки", async () => {
    const s = stand(undefined, { env: CH });
    const { rows } = clickhouse(s);
    const lines = [
      line(T, "call", { callsign: "site@laptop", account: "a@example.com", status: 200, model: "claude-fable-5-2", req: "req_1", ms: 840, hops: 0 }),
      line(T + 1, "call", { callsign: "site@laptop", account: "a@example.com", status: 429, kind: "week", req: "req_2", why: "неделя выбрана" }),
      "{недописанная стро",
      line(T + 2, "route", { callsign: "site@laptop", account: "b@example.com", candidates: [{ account: "b@example.com", score: 0.43 }] }),
    ];
    expect((await write(s, lines, 4096)).ok).toBe(true);
    expect(rows.size).toBe(3);
    expect((await write(s, lines, 4096)).ok).toBe(true);
    expect(rows.size).toBe(3);
    // следующая пачка того же файла — новые строки
    expect((await write(s, [line(T + 3, "account.moved", { account: "b@example.com" })], 8192)).ok).toBe(true);
    expect(rows.size).toBe(4);
    const refused = rows.get([s.fleet, "laptop", "host-2026-11-15.jsonl", 4096, 1].join("|"))!;
    // машина и флот — из пропуска, а не из строки; у полей строки свои колонки, остальное — в data
    expect(refused).toEqual({
      fleet: s.fleet, machine: "laptop", file: "host-2026-11-15.jsonl", pos: 4096, n: 1, at: (T + 1) / 1000, part: "host", level: "info", msg: "call",
      session: "site@laptop", account: "a@example.com", status: 429, kind: "week", text: "неделя выбрана", data: JSON.stringify({ req: "req_2" }),
    });
    // пишет только машина
    expect(await write(s, lines, 0, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  // эталон: «ClickHouse недоступен час; сессии работают» — половина службы: отказ словом, очереди у службы нет — строки ждут в файле машины
  it("ClickHouse не принял пачку — машине отказ словом и ничего не записано; принял — те же строки на месте", async () => {
    const s = stand(undefined, { env: CH });
    const lines = [line(T, "call", { account: "a@example.com", status: 200 })];
    s.state.net = () => new Response("down", { status: 503 });
    expect(await write(s, lines)).toMatchObject({ ok: false, error: "analytics_unavailable", why: expect.stringContaining("503") });
    const { rows } = clickhouse(s);
    expect((await write(s, lines)).ok).toBe(true);
    expect(rows.size).toBe(1);
    expect(await stand().ask("log.write", { files: [{ file: "host-2026-11-15.jsonl", pos: 0, lines }] }, "klaptop")).toMatchObject({ ok: false, error: "analytics_unavailable" });
    expect(await stand().ask("log.query", {})).toMatchObject({ ok: false, error: "analytics_unavailable" });
  });

  // эталон: «чтение с отбором „account.“ и одним аккаунтом» — чьё: слово пользователя 15 нояб. — «вся история и весь лог в ClickHouse»
  it("чтение с отбором «account.» и одним аккаунтом — только решения и события этого аккаунта, новые первыми", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, [
      line(T, "call", { callsign: "site@laptop", account: "a@example.com", status: 200 }),
      line(T + 1000, "account.closed", { account: "a@example.com", kind: "week", why: "неделя выбрана до 18:00" }),
      line(T + 2000, "account.moved", { callsign: "site@laptop", account: "b@example.com", why: "a@example.com → b@example.com: неделя выбрана" }),
      line(T + 3000, "account.spent", { level: "warn", account: "a@example.com", windows: ["five_hour"] }),
      line(T + 4000, "route", { callsign: "docs@laptop", account: "a@example.com", candidates: [{ account: "a@example.com", score: 0.98 }, { account: "b@example.com", score: 0.43 }] }),
    ]);
    await write(s, [line(T + 5000, "account.token", { level: "error", account: "a@example.com", why: "Claude ответил 401" })], 0, "kolegm");
    const got = await read(s, { msg: "account.", account: "a@example.com" });
    expect(got.lines.map((l) => [l.msg, l.machine])).toEqual([["account.token", "oleg-mac"], ["account.spent", "laptop"], ["account.closed", "laptop"]]);
    expect(got.lines[1]).toEqual({ at: T + 3000, machine: "laptop", part: "host", level: "warn", msg: "account.spent", account: "a@example.com", data: { windows: ["five_hour"] } });
    expect(got.lines[2]).toEqual({ at: T + 1000, machine: "laptop", part: "host", level: "info", msg: "account.closed", account: "a@example.com", kind: "week", text: "неделя выбрана до 18:00" });
    expect(got.cut).toBe(false);
    // решение со счётом кандидатов — строкой route; отбор по сессии, уровню и времени
    expect((await read(s, { msg: "route" })).lines[0]).toMatchObject({ session: "docs@laptop", account: "a@example.com", data: { candidates: [{ account: "a@example.com", score: 0.98 }, { account: "b@example.com", score: 0.43 }] } });
    expect((await read(s, { session: "site@laptop" })).lines.map((l) => l.msg)).toEqual(["account.moved", "call"]);
    expect((await read(s, { level: "warn" })).lines.map((l) => l.msg)).toEqual(["account.token", "account.spent"]);
    expect((await read(s, { since: T + 2000, before: T + 4000 })).lines.map((l) => l.msg)).toEqual(["account.spent", "account.moved"]);
    expect(await read(s, { limit: 2 })).toMatchObject({ lines: [{ msg: "account.token" }, { msg: "route" }], cut: true });
    // человек видит строки только тех машин, до которых достаёт
    expect((await read(s, {}, "kanya1")).lines.map((l) => l.machine)).not.toContain("oleg-mac");
    expect((await read(s, {}, "koleg1")).lines.map((l) => l.msg)).toEqual(["account.token"]);
    expect(await s.ask("log.query", { machine: "oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  // источник: тикет «строки журнала платформы видны в запросе журнала флота» (решение code-host 5 дек.: очередь, строка журнала как есть, пишет аналитика)
  it("пачка очереди журнала: строки платформы ложатся в историю своей формой и находятся запросом журнала; строка без флота не пишется", async () => {
    const s = stand(undefined, { env: CH });
    const { rows } = clickhouse(s);
    const bad = { t: T, level: "warn" as const, part: "platform", msg: "кадр картины от Host не принят", fleet: s.fleet, machine: "laptop", type: "machine.hello", word: "bad_frame", why: "sessions — Required" };
    const lost = { t: T + 1, level: "error" as const, part: "platform", msg: "запрос объекту флота упал", fleet: s.fleet, why: "boom" };
    const nameless = { t: T + 2, level: "warn" as const, part: "platform", msg: "будильник без имени объекта" };
    let acked = false;
    await logLines({ queue: "sb2-log", messages: [bad, lost, nameless].map((body) => ({ body })), ackAll: () => void (acked = true) } as unknown as MessageBatch<typeof bad>, s.env, s.deps);
    expect(acked).toBe(true);
    expect([...rows.values()].map((r) => ({ ...r, n: 0 }))).toEqual([
      { fleet: s.fleet, machine: "laptop", file: "platform", pos: T, n: 0, at: T / 1000, part: "platform", level: "warn", msg: bad.msg, session: "", account: "", status: 0, kind: "", text: bad.why, data: JSON.stringify({ type: "machine.hello", word: "bad_frame" }) },
      { fleet: s.fleet, machine: "", file: "platform", pos: T + 1, n: 0, at: (T + 1) / 1000, part: "platform", level: "error", msg: lost.msg, session: "", account: "", status: 0, kind: "", text: "boom", data: "" },
    ]);
    // строку машины видит тот, кто до машины достаёт
    expect((await read(s, { machine: "laptop" }, "kanya1")).lines).toMatchObject([{ part: "platform", level: "warn", msg: bad.msg, machine: "laptop" }]);
    // ClickHouse отказал — пачка подтверждена, повтора нет
    s.state.net = () => new Response("down", { status: 503 });
    acked = false;
    await logLines({ queue: "sb2-log", messages: [{ body: bad }], ackAll: () => void (acked = true) } as unknown as MessageBatch<typeof bad>, s.env, s.deps);
    expect(acked).toBe(true);
  });

  // источник: тикет «warn и error общего журнала служб видны в запросе журнала флота» (находка code-host 5 дек.: хозяин записи рядом — без очереди)
  it("журнал служб: отказ запросу с именем флота ложится в историю строкой части services, хотя отказ на просьбу — info; удачный запрос и строка без флота — нет", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    const env = bound as unknown as Record<string, unknown>;
    env.CH_URL = CH.CH_URL;
    const rows: Row[] = [];
    let landed!: () => void;
    const refusal = new Promise<void>((r) => (landed = r));
    const net = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if ((new URL(String(url)).searchParams.get("query") ?? "").startsWith("INSERT INTO sb2_log")) {
        rows.push(...String(init?.body).split("\n").map((l) => JSON.parse(l) as Row));
        landed();
      }
      return new Response("");
    });
    try {
      // удачный запрос — строка info; строка без флота; отказ с флотом: в историю идёт только она
      expect((await s.ask("log.query", {}, "kyura1")).ok).toBe(true);
      log.warn("строка без флота");
      expect(await write(s, [line(T, "call")], 0, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
      await refusal;
      expect(rows).toMatchObject([{ fleet: s.fleet, machine: "", file: "services", part: "services", level: "info", msg: "отказ" }]);
      expect(JSON.parse(String(rows[0]!.data))).toMatchObject({ type: "log.write", word: "forbidden", ok: false });
    } finally {
      net.mockRestore();
      delete env.CH_URL;
    }
  });

  // источник: замечание совета о выкладке журнала платформы (5 дек.): получатель очереди — по точному имени
  it("очередь с похожим именем получателю журнала не достаётся: ошибка с именем очереди", () => {
    expect(() => queued({ queue: "sb2-logs", messages: [], ackAll: () => {} } as unknown as MessageBatch, {} as never)).toThrow("sb2-logs");
  });
});

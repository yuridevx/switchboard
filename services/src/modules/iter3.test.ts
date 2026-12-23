// Эталоны служб, третья итерация: обзор архива, фильтры каталога, CORS входа,
// числа Host (ряд и сводка здоровья), оповещения о машине без связи и о сессии со сбоем.
import { afterEach, describe, expect, it, vi } from "vitest";
import { b64url as b64u, type ArchSession, type HostMetrics, type SessionRow, sha256hex } from "@sb/protocol";
import { records } from "../records.ts";
import { blockKey } from "./archive/archive.ts";
import { drop, list as timers } from "./clock/clock.ts";
import { type Stand, stand, fire } from "../../test/stand.ts";

/** Сохранить точку сессии от имени машины: память харнеса одним блоком. */
async function save(s: Stand, sid: string, point: string, text: { uuid: string; text: string }[], o: { as?: string; callsign?: string } = {}) {
  const as = o.as ?? "klaptop";
  const machine = s.whos.get(s.key(as))!.addr.slice(1);
  const body = text.map((t) => JSON.stringify({ type: "user", uuid: t.uuid, message: { role: "user", content: t.text } })).join("\n") + "\n" + point;
  const hash = await sha256hex(body);
  const put = {
    sid, callsign: o.callsign ?? `site@${machine}`, serial: "s-00000000-0000-4000-8000-000000000001", point, cwd: "~/site",
    files: [{ path: `projects/site/${sid}.jsonl`, blocks: [hash], size: body.length }],
  };
  const first = (await s.ask("points.put", put, as)).result as { upload: Record<string, string>; done: boolean };
  if (first.upload[hash]) await s.env.FILES.put(blockKey(s.fleet, machine, hash), new TextEncoder().encode(body));
  if (!first.done) expect(await s.ask("points.put", { ...put, commit: true }, as)).toMatchObject({ result: { done: true } });
}
const list = async (s: Stand, f: Record<string, unknown>, as = "kyura1") => (await s.ask("points.list", f, as)).result as { sessions: ArchSession[]; cut: boolean };
/** Время записи задаёт тест: часы стоят на at. */
const at = (ms: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(ms);
};
const T = Date.UTC(2026, 10, 20);
// шпионы снимаются при любом исходе теста: упавшая проверка не оставит подменённый Date.now следующим
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("архив: каталог и обзор", () => {
  it("фильтры каталога: машина, не старше, раньше, предел с признаком «есть ещё»", async () => {
    const s = stand();
    at(T);
    await save(s, "s-a", "p1", [{ uuid: "a1", text: "раз" }]);
    const mid = T + 10;
    at(T + 20);
    await save(s, "s-b", "p1", [{ uuid: "b1", text: "два" }]);
    at(T + 30);
    await save(s, "s-o", "p1", [{ uuid: "o1", text: "три" }], { as: "kolegm" });
    expect((await list(s, {})).sessions.map((x) => x.sid)).toEqual(["s-o", "s-b", "s-a"]);
    expect((await list(s, { machine: "laptop" })).sessions.map((x) => x.sid)).toEqual(["s-b", "s-a"]);
    expect((await list(s, { since: mid })).sessions.map((x) => x.sid)).toEqual(["s-o", "s-b"]);
    expect((await list(s, { before: mid })).sessions.map((x) => x.sid)).toEqual(["s-a"]);
    const one = await list(s, { limit: 1 });
    expect(one.sessions).toHaveLength(1);
    expect(one.cut).toBe(true);
    // Аня не достаёт до машины Олега: его сессии в её каталоге нет, а запрос по его машине — отказ
    expect((await list(s, {}, "kanya1")).sessions.map((x) => x.sid)).toEqual(["s-b", "s-a"]);
    expect(await s.ask("points.list", { machine: "oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("обзор архива: сессии, точки и размер — всего и по машинам, только своим", async () => {
    const s = stand();
    await save(s, "s-a", "p1", [{ uuid: "a1", text: "раз" }]);
    await save(s, "s-a", "p2", [{ uuid: "a2", text: "два" }]);
    await save(s, "s-o", "p1", [{ uuid: "o1", text: "три" }], { as: "kolegm" });
    const all = (await s.ask("points.stats", {})).result as { sessions: number; points: number; bytes: number; machines: { machine: string; sessions: number; points: number }[] };
    expect(all).toMatchObject({ sessions: 2, points: 3 });
    expect(all.bytes).toBeGreaterThan(0);
    expect(all.machines.map((m) => [m.machine, m.sessions, m.points])).toEqual([["laptop", 1, 2], ["oleg-mac", 1, 1]]);
    const anya = (await s.ask("points.stats", {}, "kanya1")).result as typeof all;
    expect(anya).toMatchObject({ sessions: 1, points: 2 });
    expect(await s.ask("points.stats", { machine: "oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
  });
});

describe("вход: страница с другого источника", () => {
  it("предзапрос к /call разрешает заголовок пропуска без кук; ответ несёт разрешение источника", async () => {
    const s = stand();
    const pre = await s.http("/call", { method: "OPTIONS", headers: { origin: "http://localhost:4820", "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("*");
    expect(pre.headers.get("access-control-allow-headers")).toContain("authorization");
    expect(pre.headers.get("access-control-allow-credentials")).toBeNull();
    const res = await s.http("/call", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + s.key("kyura1"), origin: "http://localhost:4820" }, body: JSON.stringify({ type: "prefs.get", id: "r1" }) });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect((await res.json<{ ok: boolean }>()).ok).toBe(true);
    // сервер MCP — то же
    const mcp = await s.http("/mcp", { method: "OPTIONS" });
    expect(mcp.headers.get("access-control-allow-headers")).toContain("authorization");
  });
});

/* ===== Наблюдение ===== */

const metrics = (at: number, extra: Partial<HostMetrics> = {}): HostMetrics => ({
  at, sessions: { idle: 2, busy: 1 }, queue: 1, provider: { n: 10, p50: 800, p95: 2400, failed: 1, retries: 2 }, crashes: 0, resumes: 0, ...extra,
});
async function vapid(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  return JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
}
async function subscribe(s: Stand, as: string) {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = b64u(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  await s.ask("reach.subscribe", { endpoint: "https://push.example/sub/" + as, p256dh, auth: b64u(crypto.getRandomValues(new Uint8Array(16))) }, as);
}
const pushes = (s: Stand) => s.seen.net.filter((n) => n.url.startsWith("https://push.example/")).length;

describe("наблюдение: числа Host", () => {
  it("числа шлёт только машина; ряд машины читает тот, кто до неё достаёт; сводка здоровья несёт последние числа каждой машины", async () => {
    const s = stand();
    const t = Date.now();
    expect(await s.ask("obs.metrics", metrics(t), "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
    for (const [i, at] of [t - 120_000, t - 60_000, t].entries()) expect((await s.ask("obs.metrics", metrics(at, { queue: i }), "klaptop")).ok).toBe(true);
    await s.ask("obs.metrics", metrics(t, { queue: 7 }), "kolegm");
    const series = (await s.ask("obs.series", { machine: "laptop" })).result as { rows: HostMetrics[] };
    expect(series.rows.map((r) => r.queue)).toEqual([0, 1, 2]);
    expect(series.rows[2]!.provider).toEqual({ n: 10, p50: 800, p95: 2400, failed: 1, retries: 2 });
    expect(((await s.ask("obs.series", { machine: "laptop", since: t - 90_000 })).result as { rows: HostMetrics[] }).rows).toHaveLength(2);
    expect(await s.ask("obs.series", { machine: "oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    const h = (await s.ask("obs.health")).result as { hosts: (HostMetrics & { machine: string })[] };
    expect(h.hosts.map((x) => [x.machine, x.queue]).sort()).toEqual([["laptop", 2], ["oleg-mac", 7]]);
    // Аня не достаёт до машины Олега: его чисел в её сводке нет
    const anya = (await s.ask("obs.health", {}, "kanya1")).result as typeof h;
    expect(anya.hosts.map((x) => x.machine)).toEqual(["laptop"]);
    await drop(s.env, s.fleet, { id: "obs.watch" });
  });

  // чьё: замер 23 дек. (tools/cost/cloudflare.mjs) — открытое «Наблюдение» читало весь недельный ряд, половину всех строк базы флота
  it("сводка здоровья читает последнюю строку каждой машины, а не ряд: неделя чисел и сутки отказов вызова не удорожают; машины — по имени, без чисел — нет", async () => {
    const s = stand(), t = Date.now(), d = records(s.env, s.fleet, "obs", []);
    for (const as of ["klaptop", "kolegm"]) await s.ask("obs.metrics", metrics(t, { queue: 3 }), as);
    const health = async () => {
      const said = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        const { hosts } = (await s.ask("obs.health")).result as { hosts: (HostMetrics & { machine: string })[] };
        return { hosts: hosts.map((x) => [x.machine, x.queue, x.at]), read: said.mock.calls.map(([l]) => JSON.parse(String(l))).find((l) => l.type === "obs.health").read as number };
      } finally {
        said.mockRestore();
      }
    };
    const few = await health();
    expect(few.hosts).toEqual([["laptop", 3, t], ["oleg-mac", 3, t]]);
    await d.run("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000) INSERT INTO hosts (machine, at, data) SELECT m.value, ? - i * 60000, '{}' FROM n, json_each('[\"laptop\",\"oleg-mac\"]') m", t);
    expect(await health()).toEqual(few);
    // сутки обычных отказов ради нескольких строк «ошибка на месте» не читаются
    await d.run("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000) INSERT INTO refused (trace, at, type, src) SELECT 't', ? - 7200000 - i, 'message', 'laptop' FROM n", t);
    expect(await health()).toEqual(few);
    // и сутки событий флота ради нескольких сбоев — тоже
    await records(s.env, s.fleet, "ledger", []).run("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000) INSERT INTO events (id, at, what, who) SELECT 'e' || i, ? - i * 60000, 'session.removed', '@laptop' FROM n", t);
    expect(await health()).toEqual(few);
    await drop(s.env, s.fleet, { id: "obs.watch" });
  });
});

describe("наблюдение: оповещения о машине и сессии", () => {
  const failed = (callsign: string, more: Partial<SessionRow> = {}): SessionRow => ({ callsign, state: "failed", spec: { name: callsign.split("@")[0]!, cwd: "~" }, by: "boss@laptop", since: 1, last: 5, error: "второй сбой до готовности", ...more });

  it("машина без связи дольше порога — одно оповещение админу за этот уход; вернулась и ушла снова — новое", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await subscribe(s, "kyura1");
    // ушла только что: порог не вышел
    await s.ask("obs.metrics", metrics(Date.now()), "klaptop");
    expect(pushes(s)).toBe(0);
    s.machines[3]!.since = Date.now() - 11 * 60_000;
    await s.ask("ledger.read", {}); // запросы людей картину не сверяют: её срок держат часы
    expect(pushes(s)).toBe(0);
    await s.ask("alerts.set", { offline: 5 });
    const { watchFleet } = await import("./obs/obs.ts");
    const watch = { platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never };
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(1);
    expect(pushes(s)).toBe(1);
    // тот же уход — молчит
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    // чьё: тикет 10 дек. («machine.offline повторяется каждые 30 минут сутками»): уход длится — второго оповещения нет и через час
    const real = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real + 61 * 60_000);
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    clock.mockRestore();
    expect(pushes(s)).toBe(1);
    // ушла заново — новая причина
    s.machines[3]!.since = Date.now() - 6 * 60_000;
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(1);
    expect(pushes(s)).toBe(2);
    // порог 0 — о машинах не звать
    await s.ask("alerts.set", { offline: 0 });
    s.machines[3]!.since = Date.now() - 60 * 60_000;
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    await drop(s.env, s.fleet, { id: "obs.watch" });
  });

  it("уход машины сказан, когда оповещение дошло до устройства: устройств нет — следующая попытка через промежуток, дошло — молчит", async () => {
    // чьё: стоп совета 10 дек. о выкладке прода — у админов не было ни одного устройства, и «один раз» молчал бы о длящемся уходе всегда
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await s.ask("alerts.set", { offline: 5 });
    s.machines[3]!.since = Date.now() - 11 * 60_000;
    const { watchFleet } = await import("./obs/obs.ts");
    const lines: { sent: number }[] = [];
    const watch = { platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn(_m: string, d: { sent: number }) { lines.push(d); }, error() {}, with() { return this; } } as never };
    const real = Date.now();
    const clock = vi.spyOn(Date, "now");
    const later = (min: number) => clock.mockImplementation(() => real + min * 60_000);
    // устройств нет: попытка ушла в никуда, в пределах промежутка второй нет
    await watchFleet(s.env, s.fleet, watch);
    later(1);
    await watchFleet(s.env, s.fleet, watch);
    expect(lines.map((l) => l.sent)).toEqual([0]);
    // устройство появилось, промежуток прошёл — сверка шлёт
    later(0);
    await subscribe(s, "kyura1");
    later(31);
    await watchFleet(s.env, s.fleet, watch);
    expect(pushes(s)).toBe(1);
    expect(lines.map((l) => l.sent)).toEqual([0, 1]);
    // дошло — о том же уходе больше не зовут
    later(92);
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    expect(pushes(s)).toBe(1);
  });

  it("сессия со сбоем — одно оповещение за этот сбой; сессия машины без связи и выключатель — молчат", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await subscribe(s, "kyura1");
    const { watchFleet } = await import("./obs/obs.ts");
    const watch = { platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never };
    s.state.sessions = [failed("a@laptop"), failed("c@oleg-mac")];
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(1);
    expect(pushes(s)).toBe(1);
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    // машина ушла и вернулась, сбой тот же — молчит; сессию запустили, и она упала снова, хода не кончив, — новый сбой
    Object.assign(s.machines[0]!, { online: false, since: Date.now() });
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    s.machines[0]!.online = true;
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    s.state.sessions = [failed("a@laptop", { state: "starting" })];
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    s.state.sessions = [failed("a@laptop")];
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(1);
    expect(pushes(s)).toBe(2);
    await s.ask("alerts.set", { failed: false });
    s.state.sessions = [failed("b@server")];
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
    await s.ask("alerts.set", { off: true });
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(0);
  });

  // чьё: тикет pmx6r0757-w455 — о сбое сессии владельца-админа звали двое: чат машины и наблюдение
  it("о сбое сессии зовут каждого раз: админа и того, кто дал задачу; давший задачу — сам админ — одно уведомление, оно открывает сессию; выключатель о нём не говорит", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await subscribe(s, "kyura1");
    await subscribe(s, "kanya1");
    const { watchFleet } = await import("./obs/obs.ts");
    const told: Record<string, unknown>[] = [];
    const watch = { platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn(_m: string, d: Record<string, unknown>) { told.push(d); }, error() {}, with() { return this; } } as never };
    // с сессией работает человек — задачу дал он, кто бы её ни открыл
    s.state.sessions = [failed("a@laptop", { spec: { name: "a", cwd: "~", human: "~anya@example.com" } }), failed("b@laptop", { by: "pult~yuri@example.com" })];
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(3);
    expect(told.map((t) => t.to)).toEqual(["~yuri@example.com,~anya@example.com", "~yuri@example.com"]);
    expect(pushes(s)).toBe(3);
    await s.ask("alerts.set", { failed: false });
    s.state.sessions = [failed("c@laptop", { by: "~anya@example.com" }), failed("d@laptop")];
    expect(await watchFleet(s.env, s.fleet, watch)).toBe(1);
    expect(told.at(-1)).toMatchObject({ to: "~anya@example.com" });
  });

  it("первое число машины заводит сверку картины на часах флота; срок пришёл — оповещение уходит без единого запроса", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await subscribe(s, "kyura1");
    const before = pushes(s);
    s.state.sessions = [failed("a@laptop")];
    await s.ask("obs.metrics", metrics(Date.now()), "klaptop");
    // само число картину не сверяет: оно только ставит правило
    expect(pushes(s)).toBe(before);
    expect(await timers(s.env, s.fleet, "obs.")).toMatchObject([{ id: "obs.watch", every: 60_000 }]);
    expect(((await s.ask("obs.health")).result as { watched?: number }).watched).toBeUndefined();
    const watch = { platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never };
    // срок ещё не пришёл — тихо; пришёл — сверка и оповещение, запросов во флот между ними нет
    expect(await fire(s.env, s.fleet, watch, Date.now() + 30_000)).toBe(0);
    expect(pushes(s)).toBe(before);
    const at = Date.now() + 61_000;
    expect(await fire(s.env, s.fleet, watch, at)).toBe(1);
    expect(pushes(s)).toBe(before + 1);
    // сводка здоровья говорит, когда картину сверяли: по этому полю видно, что часы идут
    expect(((await s.ask("obs.health")).result as { watched?: number }).watched).toBe(at);
    await drop(s.env, s.fleet, { id: "obs.watch" });
  });
});

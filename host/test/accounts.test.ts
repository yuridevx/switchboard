// Эталоны машины дизайна «Аккаунты и модели»: выбор аккаунта, привязка сессии, отказы Claude, провайдеры, сверка модели, «/model».
// Claude на стенде — локальный сервер: отвечает статусом и заголовками лимитов, как настоящий. Источник свойства — над каждым эталоном.
import { mkdtempSync, statSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { READ_MS } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { make as accounts, type AccountsApi } from "../src/modules/accounts/accounts.ts";
import { choose, nextReset, open, pressure, type Account } from "../src/modules/accounts/limits.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as proxy } from "../src/modules/proxy/proxy.ts";
import { seed, secretOf, signal, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
const servers: Server[] = [];
/** Ответы поддельного Claude, чей поток тест держит открытым. */
const held: ServerResponse[] = [];
/** Отпустить удержанные потоки: Claude договорил. */
/** Запросы, чьё соединение клиент оборвал, не дождавшись конца ответа: пути у провайдера. */
const dropped: string[] = [];
const release = () => { for (const r of held.splice(0)) r.end('event: message_stop\ndata: {"type":"message_stop"}\n\n'); };
afterEach(async () => {
  release();
  dropped.length = 0;
  await st?.stop();
  st = undefined;
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

const A = "a@example.com", B = "b@example.com", C = "c@example.com";
const CS = "site@laptop";
const HOUR = 3_600_000;
/** Начало поддельных часов стенда. */
const T0 = Date.UTC(2026, 9, 30, 14, 0, 0);
const FABLE = "claude-fable-5-2", OPUS = "claude-opus-4-8", HAIKU = "claude-haiku-4-5";
const CATALOG = [
  { id: FABLE, name: "Claude Fable 5.2", family: "Fable", window: 1_000_000 }, { id: OPUS, name: "Claude Opus 4.8", family: "Opus", window: 1_000_000 },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", family: "Opus", window: 200_000 }, { id: HAIKU, name: "Claude Haiku 4.5", family: "Haiku", window: 200_000 },
];
const ORCA = [{ id: "qwen-3.5-coder", window: 256_000 }, { id: "glm-5.3", window: 200_000 }];
/** Аккаунты Antigravity и их каталог: модель Gemini и модель Claude — каналы gemini и 3p. */
const G1 = "g1@example.com", G2 = "g2@example.com", G3 = "g3@example.com";
const NEON = "gemini-4-neon-high", SONNET = "claude-sonnet-5-5-high";
const AGY = [{ id: NEON, window: 1_000_000 }, { id: SONNET, window: 200_000 }];
/** Окна аккаунта Antigravity: имя окна Google → доля потраченного и часы до сброса. */
type Buckets = Partial<Record<"gemini-weekly" | "gemini-5h" | "3p-weekly" | "3p-5h", { used: number; hours: number }>>;
const agyRecord = (b: Buckets): Account => ({ ok: true, kind: "gemini", limits: Object.fromEntries(Object.entries(b).map(([n, w]) => [n, { used: w!.used, resets: T0 + w!.hours * HOUR, at: T0 }])) });
/** Ответ Antigravity на запрос квоты: остаток каждого окна и час его сброса. */
const quotaOf = (b: Buckets) => ({ groups: [{ buckets: Object.entries(b).map(([id, w]) => ({ bucketId: id, resetTime: new Date(T0 + w!.hours * HOUR).toISOString(), remainingFraction: 1 - w!.used })) }] });
const QUOTA = ":retrieveUserQuotaSummary";

type Channel = "fable" | "other";
type Mode = "off" | "auto" | "first";
/** Запись аккаунта: неделя и окно Fable с часом сброса через hours часов; mode — режим обоих каналов, fableMode и otherMode — одного;
 *  pull — «все сюда» канала: час нажатия, мс; strategy — аккаунт в плане подписок: отметку называет только список ключей. */
type Preset = { week?: number; hours?: number; fable?: number; mode?: Mode; fableMode?: Mode; otherMode?: Mode; pull?: Partial<Record<Channel, number>>; strategy?: boolean; paid?: number };
const channels = (p: Preset): NonNullable<Account["channels"]> => ({
  fable: { mode: p.fableMode ?? p.mode ?? "auto", ...(p.pull?.fable ? { pull: p.pull.fable } : {}) },
  other: { mode: p.otherMode ?? p.mode ?? "auto", ...(p.pull?.other ? { pull: p.pull.other } : {}) },
});
const record = (p: Preset): Account => ({
  ok: true, channels: channels(p), limits: {
    ...(p.week !== undefined ? { seven_day: { used: p.week, resets: T0 + (p.hours ?? 100) * HOUR, at: T0 } } : {}),
    ...(p.fable !== undefined ? { seven_day_overage_included: { used: p.fable, resets: T0 + (p.hours ?? 100) * HOUR, at: T0 } } : {}),
  },
});
const book = (all: Record<string, Preset>) => Object.fromEntries(Object.entries(all).map(([n, p]) => [n, record(p)]));
/** Выбор аккаунта чистым правилом на часах T0. */
const pick = (all: Record<string, Preset>, channel: Channel = "other", warm: Record<string, number> = {}) => choose(book(all), { channel }, warm, T0);

type Hit = { account: string; model: string; /** путь у провайдера */ path: string; headers: IncomingHttpHeaders };
type Reply = { status?: number; headers?: Record<string, string>; /** тело ответа: у отказа — что написал провайдер */ body?: unknown; /** поток ответа открыт, пока тест его не отпустит */ hold?: boolean; /** ответа нет вовсе: ни заголовков, ни тела */ silent?: boolean };
const sec = (ms: number) => String(Math.floor(ms / 1000));
const U = "anthropic-ratelimit-unified";
/** Заголовки лимитов обычного ответа Claude. */
const windows = (o: { week?: number; hours?: number; fable?: number }): Record<string, string> => ({
  [`${U}-status`]: "allowed",
  ...(o.week !== undefined ? { [`${U}-7d-utilization`]: String(o.week), [`${U}-7d-reset`]: sec(T0 + (o.hours ?? 100) * HOUR) } : {}),
  ...(o.fable !== undefined ? { [`${U}-7d_oi-utilization`]: String(o.fable), [`${U}-7d_oi-reset`]: sec(T0 + (o.hours ?? 100) * HOUR) } : {}),
});
/** Отказ Claude по окну: 7d — неделя, 7d_oi — окно Fable. */
const rejected = (short: "7d" | "7d_oi", hours = 2): Reply => ({
  status: 429,
  headers: { [`${U}-status`]: "rejected", [`${U}-representative-claim`]: short === "7d" ? "seven_day" : "seven_day_overage_included", [`${U}-${short}-status`]: "rejected", [`${U}-${short}-reset`]: sec(T0 + hours * HOUR), [`${U}-reset`]: sec(T0 + hours * HOUR) },
});

/** Поддельный Claude: аккаунт вызова — по токену в Authorization. */
async function claudeApi(answer: (hit: Hit, n: number) => Reply): Promise<{ url: string; hits: Hit[] }> {
  const hits: Hit[] = [];
  const s = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const hit = { account: String(req.headers.authorization ?? "").replace("Bearer tok-", ""), model: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}").model as string, path: req.url ?? "", headers: req.headers };
      hits.push(hit);
      signal();
      // квоту Google отдаёт только клиенту, назвавшему себя agy (факт 2 дек.: иначе 403)
      const a = hit.path.endsWith(QUOTA) && !/antigravity/.test(String(req.headers["user-agent"] ?? "")) ? { status: 403 } : answer(hit, hits.length);
      res.on("close", () => {
        if (!res.writableFinished) dropped.push(hit.path), signal();
      });
      if (a.silent) return;
      if (a.hold) {
        // ответ начат и идёт: заголовки и первое событие ушли, конец — по release()
        res.writeHead(200, { "content-type": "text/event-stream", "request-id": `req_${hits.length}`, ...a.headers });
        res.write('event: message_start\ndata: {"type":"message_start"}\n\n');
        held.push(res);
        return;
      }
      res.writeHead(a.status ?? 200, { "content-type": "application/json", "request-id": `req_${hits.length}`, ...a.headers }).end(JSON.stringify(a.body ?? { type: a.status && a.status >= 400 ? "error" : "message" }));
    });
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, hits };
}

/** События машины правилам входа: запросы ticket.new службам. */
const raised: Array<{ project: string; on: string; key: string; text: string }> = [];

/** Флот на стенде: аккаунты Claude с заданными окнами, провайдер orca, поддельный Claude. agy — аккаунты Antigravity с окнами в записи машины;
 *  until — срок их токенов, как его называет служба ключей. Поддельный сервер отвечает за обоих провайдеров: аккаунт — по токену. */
async function fleet(all: Record<string, Preset>, answer: (hit: Hit, n: number) => Reply = () => ({}), o: { home?: string; extra?: Module[]; order?: string[]; routes?: Route[]; agy?: Record<string, Buckets>; until?: number } = {}) {
  raised.length = 0;
  const api = await claudeApi(answer);
  const home = o.home ?? mkdtempSync(join(tmpdir(), "sb2-host-"));
  const agy = o.agy ?? {};
  if (!o.home) {
    seed(home, "host-accounts", ({ machine: { accounts: { ...book(all), ...Object.fromEntries(Object.entries(agy).map(([n, b]) => [n, agyRecord(b)])) } } }));
  }
  st = await stand({ home, modules: [...(o.extra ?? []), accounts(), proxy()] });
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  st.services.handlers["ticket.new"] = (f: any) => (raised.push(f), { id: "site-1" });
  /** limits — окна аккаунта, которые знает флот (служба ключей); order — ручной порядок траты; routes — подключения проектов;
   *  tokens — что служба ключей отдаёт за аккаунт: токен доступа и его срок (у аккаунта Claude без записи — tok-имя); tails — хвост значения в списке ключей */
  const names: { list: string[]; tails: Record<string, string>; limits: Record<string, Array<{ name: string; used: number; resets?: number; at: number }>>; order?: string[]; routes?: Route[]; tokens: Record<string, { value: string; until?: number }> } = {
    list: Object.keys(all), tails: {}, limits: {}, ...(o.order ? { order: o.order } : {}), ...(o.routes ? { routes: o.routes } : {}),
    tokens: Object.fromEntries(Object.keys(agy).map((n) => [n, { value: `tok-${n}`, ...(o.until ? { until: o.until } : {}) }])),
  };
  st.services.handlers["keys.list"] = () => ({
    keys: [
      ...names.list.map((n) => ({ name: n, protocol: "claude", at: 1, tail: names.tails[n] ?? "tail", channels: channels(all[n] ?? {}), ...(all[n]?.strategy ? { strategy: all[n]!.strategy } : {}), ...(all[n]?.paid ? { paid: all[n]!.paid } : {}), ...(names.limits[n] ? { limits: names.limits[n] } : {}) })),
      ...Object.keys(agy).map((n) => ({ name: n, protocol: "gemini", at: 1, tail: "tail", ...(names.limits[n] ? { limits: names.limits[n] } : {}) })),
      { name: "orca", protocol: "anthropic", base: api.url, at: 1, tail: "orca" },
    ],
    ...(names.order ? { order: names.order } : {}), ...(names.routes ? { routes: names.routes } : {}),
  });
  st.services.handlers["keys.value"] = (f: any) =>
    f.name === "orca" ? { value: "sk-orca", protocol: "anthropic", base: api.url } : names.tokens[f.name] ? { ...names.tokens[f.name], protocol: names.list.includes(f.name) ? "claude" : "gemini", base: api.url } : { value: `tok-${f.name}`, protocol: "claude", base: api.url };
  st.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "claude" ? CATALOG : f.name === "gemini" ? AGY : ORCA });
  return { ...api, names };
}
const claude = (model = FABLE) => ({ key: "claude", model });
const mod = () => st!.kernel.mods.find((m) => m.name === "host-accounts")!.api as AccountsApi;
const row = (cs = CS) => st!.link.rows(cs).at(-1)!.row as any;
const journal = (msg: string) => st!.journal().filter((l) => l.msg === msg) as any[];
const listed = async () => ((await st!.request("account.list", { to: "@laptop" })).result as any).accounts as Array<{ name: string; kind: string; ok: boolean; why?: string; full?: boolean; limits: Array<{ name: string; used: number; resets?: number; due?: number; pace?: number }> }>;
/** Адрес прокси машины: его получает процесс сессии. */
const proxyUrl = () => (st!.sdk.queries.at(-1)!.options as any).env.ANTHROPIC_BASE_URL as string;
/** Вызов модели от процесса сессии через прокси машины. */
const call = (sid: string, model = FABLE) =>
  fetch(`${proxyUrl()}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secretOf(st!, sid)}`, "x-claude-code-session-id": sid }, body: JSON.stringify({ model, messages: [{ role: "user", content: "привет" }] }) });
/** Дверь прокси, которую Host назвал процессу agy сессии при запуске: адрес прокси машины и позывной сессии в пути. */
const door = (cs: string) => {
  const args = st!.agy(cs).args;
  return args[args.indexOf("--cloud_code_endpoint") + 1]!;
};
/** Вызов модели от agy через дверь прокси: сессия — в пути двери, модель — в теле. */
const agyCall = (cs: string, model = NEON) =>
  fetch(`${door(cs)}/v1internal:streamGenerateContent?alt=sse`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${st!.kernel.secret("agy")}` }, body: JSON.stringify({ model, project: "p", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } }) });
const gemini = (model = NEON) => ({ key: "gemini", model });
/** Маршрут без вызова: привязка и решение. */
const routed = async (sid: string) => {
  const r = await mod().route(sid);
  mod().done(r);
  return r.account;
};

/** Разовый claude стенда: делает через прокси тот же вызов, что сделал бы настоящий. */
const liveCli = () => {
  st!.sdk.cli = async (args, env) => {
    st!.sdk.cliCalls.push({ args, env });
    const sid = args[args.indexOf("--session-id") + 1]!, model = args[args.indexOf("--model") + 1]!;
    const r = await fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${env.CLAUDE_CODE_OAUTH_TOKEN}`, "x-claude-code-session-id": sid }, body: JSON.stringify({ model, messages: [{ role: "user", content: "ok" }] }) });
    return { code: r.ok ? 0 : 1, out: await r.text() };
  };
};
/** Запись машины в хранилище: аккаунты, порядок и подключения проектов, как их записал модуль. */
const machine = () => st!.stored("host-accounts").machine as { accounts: Record<string, Account>; order?: string[]; routes?: Record<string, { accounts: string[]; strategy?: boolean }> };
const stored = () => machine().accounts;
/** Подключение проекта к аккаунтам в ответе keys.list. */
type Route = { project: string; accounts: string[]; strategy?: boolean };
/** Ключи изменились во «Флоте»: кадр «ключи изменились», машина перечитала список ключей — пока не сбудется done. */
const rekey = async (done: () => unknown, what: string) => {
  st!.link.deliver({ type: "changed", what: "keys" });
  await until(done, what);
};
/** Сессия занята ходом: её вызов модели идёт. */
const busy = async (cs: string) => {
  st!.proc(cs).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
  await until(() => st!.kernel.sessions.get(cs)!.state === "busy", `${cs} busy`);
};
const continued = (cs: string) => st!.proc(cs).inputs.some((i) => i.message.content === "Продолжай");

describe("выбор аккаунта — правило", () => {
  // чьё: слово пользователя 11 нояб. — ближний сброс первым
  it("два годных аккаунта с равным остатком, сброс недели через 21 ч и через 3 дня — берётся аккаунт со сбросом через 21 ч", () => {
    expect(pick({ [A]: { week: 0.4, hours: 72 }, [B]: { week: 0.4, hours: 21 } }).account).toBe(B);
  });

  // чьё: слово пользователя 15 нояб. — «выбирать самый подходящий аккаунт»; счёт — давление, чьё: код
  it("у ближнего по сбросу осталось 3 % на 2 часа, у другого 60 % на 30 часов — берётся второй: давление 3,36 против 2,52", () => {
    const r = pick({ [A]: { week: 0.97, hours: 2 }, [B]: { week: 0.4, hours: 30 } });
    expect(r.account).toBe(B);
    expect(r.candidates.map((c) => [c.account, Math.round(c.pressure * 100) / 100])).toEqual([[A, 2.52], [B, 3.36]]);
  });

  // чьё: слово пользователя 15 нояб. — «максимальная параллельность»
  it("счёт трёх аккаунтов 4 · 2 · 1 (остаток 80 %, 57 % и 40 % на 20 часов: счёт — квадрат давления), разом открыто семь сессий — они расходятся 4 · 2 · 1", () => {
    const all = { [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.43, hours: 20 }, [C]: { week: 0.6, hours: 20 } };
    const warm: Record<string, number> = {};
    for (let i = 0; i < 7; i++) {
      const to = pick(all, "other", warm).account!;
      warm[to] = (warm[to] ?? 0) + 1;
    }
    expect(warm).toEqual({ [A]: 4, [B]: 2, [C]: 1 });
  });

  // чьё: факт — окно недели 168 часов и открывается первым вызовом; числа аккаунта машина знает только из его ответов
  it("неделя аккаунта не начата или машина не видела его ответа — счёт от полного остатка и 168 часов до сброса", () => {
    expect(pick({ [A]: {} }).candidates).toMatchObject([{ account: A, rem: 1, hours: 168 }]);
    expect(pick({ [A]: {} }, "fable").candidates).toMatchObject([{ account: A, rem: 0.5, hours: 168 }]);
  });

  // чьё: слово пользователя 11 нояб. — окно Fable выбрано: аккаунт не для Fable
  it("сессия Fable, у аккаунта окно Fable 100 % — он не берётся; другой модели его неделя открыта", () => {
    const all = { [A]: { week: 0.3, fable: 1, hours: 5 }, [B]: { week: 0.5, fable: 0.2, hours: 90 } };
    expect(pick(all, "fable").account).toBe(B);
    expect(pick(all, "other").account).toBe(A);
  });
});

describe("привязка сессии", () => {
  // чьё: факт опыта — заглушка в окружении, токен подставляет прокси; кэш часовой
  it("сессия без своего входа: у процесса секрет сессии вместо токена, прокси ставит токен аккаунта только в Authorization", async () => {
    const api = await fleet({ [A]: { week: 0.2 } });
    const { s, q } = await st!.open("site", claude());
    const env = (q.options as any).env;
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(st!.kernel.secret(CS));
    expect(JSON.stringify(env)).not.toContain("tok-");
    expect((await call(s.rec.sessionId)).status).toBe(200);
    expect(api.hits).toMatchObject([{ account: A }]);
    expect(api.hits[0]!.headers.authorization).toBe(`Bearer tok-${A}`);
    expect(api.hits[0]!.headers["x-api-key"]).toBeUndefined();
    expect(JSON.stringify(st!.stored("host-accounts"))).not.toContain("tok-");
    expect(row().account).toBe(A);
  });

  // чьё: условие совета программы «Switchboard на машине» — секрет у посредника на сессию; дизайн «Пропуск машины не виден соседям»
  it("вход прокси: без секрета, со словом-заглушкой и с секретом другой сессии — 403 unknown_session, аккаунт не выбран, провайдер вызова не видел; пропуска и секретов нет ни в запуске, ни в журнале", async () => {
    const api = await fleet({ [A]: { week: 0.2 } });
    const { s, q } = await st!.open("site", claude());
    const other = (await st!.open("other", claude())).s;
    const sid = s.rec.sessionId, url = `${proxyUrl()}/v1/messages`;
    const ask = (headers: Record<string, string>) => fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-claude-code-session-id": sid, ...headers }, body: JSON.stringify({ model: FABLE, messages: [{ role: "user", content: "привет" }] }) });
    const denied = [await ask({}), await ask({ authorization: "Bearer fleet" }), await ask({ authorization: `Bearer ${st!.kernel.secret(other.callsign)}` }), await ask({ "x-api-key": st!.kernel.secret(other.callsign) })];
    for (const r of denied) {
      expect(r.status).toBe(403);
      expect(await r.text()).toContain("unknown_session");
    }
    expect(api.hits).toHaveLength(0);
    expect(row().account).toBeUndefined();
    expect(journal("proxy").filter((l) => l.word === "unknown_session")).toHaveLength(4);
    // строка отказа называет метод и путь; проверка связи claude (HEAD /api/hello, без секрета) — не вызов: 200 и ни строки, другой метод — отказ
    expect(journal("proxy").find((l) => l.word === "unknown_session")).toMatchObject({ method: "POST", path: "/v1/messages" });
    const hello = await fetch(`${proxyUrl()}/api/hello`, { method: "HEAD" });
    expect([hello.status, await hello.text()]).toEqual([200, ""]);
    expect((await fetch(`${proxyUrl()}/api/hello`)).status).toBe(403);
    expect(journal("proxy").filter((l) => l.word === "unknown_session")).toHaveLength(5);
    expect(journal("proxy").at(-1)).toMatchObject({ word: "unknown_session", method: "GET", path: "/api/hello" });
    // свой секрет пускает — в любом из двух заголовков входа
    expect((await ask({ authorization: `Bearer ${st!.kernel.secret(CS)}` })).status).toBe(200);
    expect((await ask({ "x-api-key": st!.kernel.secret(CS) })).status).toBe(200);
    expect(api.hits).toHaveLength(2);
    // серверы инструментов с пропуском машины идут через ввод процесса, а не строкой запуска
    expect((q.options as any).mcpServersDelivery).toBe("initialize");
    // ни одна строка журнала не несёт ни секрета, ни пропуска машины — ни в одном поле
    const lines = JSON.stringify(st!.journal());
    for (const secret of [st!.kernel.secret(CS), st!.kernel.secret(other.callsign), (q.options as any).mcpServers.fleet.headers.Authorization.replace("Bearer ", "")]) {
      expect(secret.length).toBeGreaterThan(3);
      expect(lines).not.toContain(secret);
    }
    // корень секретов — свой файл с доступом только владельцу
    if (process.platform !== "win32") expect(statSync(join(st!.home, "secret")).mode & 0o777).toBe(0o600);
  });

  // чьё: слово пользователя 15 нояб. — «менять только в случае лимитов, пока кэш горячий»; порог переноса в полтора раза — код
  it("аккаунт сессии годен, кэш тёплый, у другого сброс стал ближе, но давление выше меньше чем в 1,5 раза — привязка та же; новая сессия идёт на другой", async () => {
    await fleet({ [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } });
    const { s } = await st!.open("site", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(A);
    // давление: A — 4,8, B — 6,72
    mod().answer({ callsign: "other@laptop", to: "", protocol: "claude", account: B, token: "" }, { status: 200, headers: windows({ week: 0.4, hours: 15 }), path: "/v1/messages", ms: 1, hops: 0, waited: false });
    expect(await routed(s.rec.sessionId)).toBe(A);
    const { s: fresh } = await st!.open("fresh", claude(OPUS));
    expect(await routed(fresh.rec.sessionId)).toBe(B);
  });

  // чьё: слово пользователя 15 нояб. — «перезапуск холодного на любом»
  it("сессия молчала час, кэш остыл, у другого годного аккаунта сброс ближе — следующий вызов привязывает её к нему", async () => {
    await fleet({ [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } });
    const { s } = await st!.open("site", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(A);
    mod().answer({ callsign: "other@laptop", to: "", protocol: "claude", account: B, token: "" }, { status: 200, headers: windows({ week: 0.4, hours: 2 }), path: "/v1/messages", ms: 1, hops: 0, waited: false });
    st!.clock.advance(61 * 60_000);
    expect(await routed(s.rec.sessionId)).toBe(B);
    expect(row().account).toBe(B);
    expect(journal("account.moved")).toMatchObject([{ callsign: CS, account: B, from: A }]);
    expect(journal("account.moved")[0].why).toContain("кэш остыл");
  });

  // чьё: слово пользователя 15 нояб. — «сессия или агент стики»
  it("сессия запустила трёх субагентов — их вызовы идут на аккаунте сессии", async () => {
    const api = await fleet({ [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 20 } });
    const { s } = await st!.open("site", claude());
    await Promise.all([call(s.rec.sessionId), call(s.rec.sessionId, HAIKU), call(s.rec.sessionId, OPUS), call(s.rec.sessionId)]);
    expect(new Set(api.hits.map((h) => h.account))).toEqual(new Set([B]));
  });

  // чьё: слово пользователя 11 нояб. — после подмены Host своё поднимается из хранилища
  it("машину подменили, сессия была привязана к годному аккаунту — привязка та же, из записи сессии", async () => {
    const all = { [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } };
    await fleet(all);
    const { s } = await st!.open("site", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(A);
    // новая сессия выбрала бы B; контроллер на него не переводит — давление выше меньше чем в 1,5 раза
    mod().answer({ callsign: "other@laptop", to: "", protocol: "claude", account: B, token: "" }, { status: 200, headers: windows({ week: 0.4, hours: 15 }), path: "/v1/messages", ms: 1, hops: 0, waited: false });
    const home = st!.home, sid = s.rec.sessionId;
    await st!.stop();
    await fleet(all, () => ({}), { home });
    await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "site поднята новым Host");
    expect(await routed(sid)).toBe(A);
  });

  // чьё: слово пользователя 15 нояб. — «не хранить цепочку»
  it("аккаунт добавлен — следующая новая сессия считает выбор по новому набору; порядка аккаунтов в записи машины нет", async () => {
    const all: Record<string, Preset> = { [A]: { week: 0.5, hours: 90 } };
    const api = await fleet(all);
    const { s } = await st!.open("site", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(A);
    all[B] = {};
    api.names.list.push(B);
    st!.link.deliver({ type: "changed", what: "keys" });
    await until(() => (st!.stored("host-accounts").machine.accounts[B] ? true : false), "B в записи");
    expect(await listed()).toHaveLength(2);
    const { s: fresh } = await st!.open("fresh", claude(OPUS));
    // свежая неделя B: 100 % на 168 часов против 50 % на 90 — счёт выше у B
    expect(await routed(fresh.rec.sessionId)).toBe(B);
    const stored = st!.stored("host-accounts").machine;
    expect(Object.keys(stored)).toEqual(["accounts"]);
  });

  /** Запись ответа разговора в истории флота: аккаунт вызова и счёт со сроком кэша в час. */
  const answered = (talk: string, seq: number, at: number, account: string) => ({ talk, seq, at, session: CS, kind: "out", harness: "claude", model: OPUS, account, parts: [{ t: "text", text: "сделано" }], usage: { in: 10, out: 5, cached: 9000, written: 100, ttl: 3600 } });

  // чьё: слово пользователя 2 дек. — «попадать в кэш аккаунта, если ещё горячий»; код — тёплая сессия остаётся на своём аккаунте. Дизайн «Gemini во флоте», эталон 29
  it("разговор открыт копией, последний ответ прошлого — на B, срок его кэша не вышел — вызов копии идёт на B без нового выбора; срок вышел — выбор лестницей", async () => {
    // новая сессия выбрала бы A; контроллер с B на A не переводит — давление выше меньше чем в 1,5 раза
    await fleet({ [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 25 } });
    const { s: src } = await st!.open("site", claude(OPUS));
    await st!.turn(CS);
    const talk = src.rec.talk!;
    const asked: any[] = [];
    st!.services.handlers["session.history"] = (f: any) => (asked.push({ talk: f.talk, limit: f.limit, before: f.before }), { talk: f.talk, records: [answered(talk, 2, T0 - 20 * 60_000, A), answered(talk, 4, T0 - 10 * 60_000, B)], more: false });
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } })).toMatchObject({ ok: true });
    const copy = st!.kernel.sessions.get("copy@laptop")!;
    expect(await routed(copy.rec.sessionId)).toBe(B);
    expect(asked).toEqual([{ talk, limit: 20, before: undefined }]);
    expect(row("copy@laptop").account).toBe(B);
    expect(journal("account.carried")).toMatchObject([{ callsign: "copy@laptop", account: B, talk }]);
    expect(journal("account.moved")).toEqual([]);
    // последний ответ был десять минут назад, срок кэша — час
    st!.clock.advance(51 * 60_000);
    expect(await routed(copy.rec.sessionId)).toBe(A);
    expect(journal("account.moved")).toMatchObject([{ callsign: "copy@laptop", account: A, from: B }]);
    expect(journal("account.moved")[0].why).toContain("кэш остыл");
  });

  // чьё: дизайн «Gemini во флоте» — «записи нет, история не ответила или срок вышел — обычный выбор лестницей»
  it("разговор открыт копией, история не ответила — сессия открыта, вызов идёт по лестнице, причина — строкой журнала", async () => {
    await fleet({ [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 25 } });
    await st!.open("site", claude(OPUS));
    await st!.turn(CS);
    st!.services.handlers["session.history"] = () => { throw Object.assign(new Error("история флота не подключена"), { word: "no_history" }); };
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } })).toMatchObject({ ok: true });
    expect(await routed(st!.kernel.sessions.get("copy@laptop")!.rec.sessionId)).toBe(A);
    expect(journal("accounts").filter((l) => l.callsign === "copy@laptop").map((l) => l.why)).toEqual([expect.stringContaining("не узнан")]);
    expect(journal("account.carried")).toEqual([]);
  });
});

describe("отказы Claude", () => {
  // чьё: слово пользователя 15 нояб. — «всё через прокси», «вся история и весь лог в ClickHouse»
  it("Claude отказал по окну недели посреди хода: окно закрыто до сброса, тот же запрос ушёл на следующий аккаунт, сессия отказа не увидела; в журнале три строки", async () => {
    const api = await fleet({ [A]: { week: 0.9, hours: 2 }, [B]: { week: 0.4, hours: 90 } }, (hit) => (hit.account === A ? rejected("7d") : { headers: windows({ week: 0.41, hours: 90 }) }));
    const { s } = await st!.open("site", claude());
    expect((await call(s.rec.sessionId)).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([A, B]);
    expect((await listed()).find((a) => a.name === A)!.limits).toMatchObject([{ name: "seven_day", used: 1, resets: T0 + 2 * HOUR }]);
    expect(row().account).toBe(B);
    // отказанный вызов с видом и аккаунтом, решение со счётом кандидатов, ответивший вызов с числом переходов 1
    expect(journal("call")).toMatchObject([{ callsign: CS, account: A, status: 429, kind: "week", hops: 0 }, { callsign: CS, account: B, status: 200, hops: 1, req: "req_2" }]);
    expect(journal("call")[0].headers).toMatchObject({ [`${U}-representative-claim`]: "seven_day" });
    expect(journal("route").at(-1)).toMatchObject({ callsign: CS, account: B, candidates: [{ account: B }] });
    expect(journal("account.closed")).toMatchObject([{ account: A, kind: "week" }]);
  });

  // чьё: слово пользователя 15 нояб. — «с автопереносом можно добивать до 100 процентов»
  it("неделя аккаунта дошла до 100 % посреди хода — следующий вызов ушёл на следующий аккаунт, до 100 % сессия с аккаунта не уходила", async () => {
    let used = 0.99;
    const api = await fleet({ [A]: { week: 0.98, hours: 2 }, [B]: { week: 0.4, hours: 90 } }, (hit) => (hit.account === A ? { headers: windows({ week: used, hours: 2 }) } : {}));
    const { s } = await st!.open("site", claude(OPUS));
    await call(s.rec.sessionId, OPUS);
    used = 1;
    await call(s.rec.sessionId, OPUS);
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([A, A, B]);
  });

  // чьё: факт прода — 99 отказов, 22 оборванных хода
  it("Claude ответил «аккаунт полон» новой сессии — тот же вызов ушёл на следующий аккаунт, сессия привязана к нему, ход не оборван", async () => {
    const api = await fleet({ [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.4, hours: 90 } }, (hit) => (hit.account === A ? { status: 429 } : {}));
    const { s } = await st!.open("site", claude());
    expect((await call(s.rec.sessionId)).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([A, B]);
    expect(row().account).toBe(B);
    expect(journal("account.full")).toMatchObject([{ account: A, kind: "concurrents" }]);
    expect(journal("call")[0]).toMatchObject({ account: A, status: 429, kind: "concurrents" });
  });

  // чьё: слово пользователя 15 нояб. — «симлесс для клиента»
  it("Claude ответил «аккаунт полон» сессии с тёплым кэшем — этот вызов ушёл на следующий аккаунт, привязка прежняя", async () => {
    let busy = false;
    const api = await fleet({ [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.4, hours: 90 } }, (hit) => (hit.account === A && busy ? { status: 429 } : {}));
    const { s } = await st!.open("site", claude());
    await call(s.rec.sessionId);
    // ответ записал разговор в часовой кэш аккаунта A
    await st!.turn(CS, [{ type: "assistant", uuid: "a1", parent_tool_use_id: null, message: { model: FABLE, content: [{ type: "text", text: "готово" }], usage: { input_tokens: 2, cache_creation_input_tokens: 9000, cache_creation: { ephemeral_1h_input_tokens: 9000 } } } }]);
    busy = true;
    expect((await call(s.rec.sessionId)).status).toBe(200);
    busy = false;
    await call(s.rec.sessionId);
    expect(api.hits.map((h) => h.account)).toEqual([A, A, B, A]);
    expect(row().account).toBe(A);
  });

  // чьё: слово пользователя 15 нояб. — «правильно балансить»
  it("аккаунт полон, открыта новая сессия — она привязана к следующему годному аккаунту, а не к полному", async () => {
    await fleet({ [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.4, hours: 90 } });
    const { s } = await st!.open("site", claude());
    const flying = await mod().route(s.rec.sessionId);
    expect(flying.account).toBe(A);
    mod().answer(flying, { status: 429, headers: {}, path: "/v1/messages", ms: 1, hops: 0, waited: false });
    expect((await listed()).find((a) => a.name === A)!.full).toBe(true);
    const { s: fresh } = await st!.open("fresh", claude());
    expect(await routed(fresh.rec.sessionId)).toBe(B);
    // вызовов на аккаунте стало меньше, чем при отказе, — он снова в выборе
    mod().done(flying);
    expect((await listed()).find((a) => a.name === A)!.full).toBeUndefined();
  });

  // чьё: факт — заголовки отказа называют окно Fable
  it("отказ по окну Fable, на аккаунте идёт сессия Opus — сессия Fable ушла на другой аккаунт, сессия Opus осталась", async () => {
    const api = await fleet({ [A]: { week: 0.1, hours: 10 }, [B]: { week: 0.5, hours: 100 } }, (hit) => (hit.account === A && /fable/.test(hit.model) ? rejected("7d_oi", 10) : {}));
    const { s: opus } = await st!.open("opus", claude(OPUS));
    const { s: fable } = await st!.open("fable", claude());
    await call(opus.rec.sessionId, OPUS);
    expect((await call(fable.rec.sessionId)).status).toBe(200);
    await call(opus.rec.sessionId, OPUS);
    expect(api.hits.map((h) => [h.account, h.model])).toEqual([[A, OPUS], [A, FABLE], [B, FABLE], [A, OPUS]]);
    expect([row("opus@laptop").account, row("fable@laptop").account]).toEqual([A, B]);
    expect(journal("account.closed")).toMatchObject([{ account: A, kind: "fable" }]);
  });

  // чьё: слово пользователя 15 нояб. — «авторековериться»
  it("отказ без окна со сроком 20 секунд — через 20 секунд тот же вызов прошёл на том же аккаунте", async () => {
    const api = await fleet({ [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.4, hours: 90 } }, (_hit, n) => (n === 1 ? { status: 429, headers: { "retry-after": "20" } } : {}));
    const { s } = await st!.open("site", claude());
    const answer = call(s.rec.sessionId);
    await until(() => st!.clock.pending().includes(20_000), "прокси ждёт 20 с по часам");
    expect(api.hits).toHaveLength(1);
    st!.clock.advance(20_000);
    expect((await answer).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([A, A]);
    expect(journal("call")).toMatchObject([{ status: 429, kind: "throttle" }, { status: 200 }]);
  });

  // чьё: карточка hosta-proxy-12 — имя модели маршрута уходит на каждом проходе вызова
  it("вызов с чужим именем модели: после короткой паузы повтор на том же аккаунте несёт имя модели маршрута", async () => {
    const api = await fleet({ [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.4, hours: 90 } }, (_hit, n) => (n === 1 ? { status: 429, headers: { "retry-after": "20" } } : {}));
    const { s } = await st!.open("site", claude());
    const answer = call(s.rec.sessionId, "gpt-чужая");
    await until(() => st!.clock.pending().includes(20_000), "прокси ждёт 20 с по часам");
    st!.clock.advance(20_000);
    expect((await answer).status).toBe(200);
    expect(api.hits.map((h) => [h.account, h.model])).toEqual([[A, FABLE], [A, FABLE]]);
  });

  it("вызов с чужим именем модели: после отказа токена вызов на следующем аккаунте несёт имя модели маршрута", async () => {
    const api = await fleet({ [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.4, hours: 90 } }, (hit) => (hit.account === A ? { status: 401 } : {}));
    const { s } = await st!.open("site", claude());
    expect((await call(s.rec.sessionId, "gpt-чужая")).status).toBe(200);
    expect(api.hits.map((h) => [h.account, h.model])).toEqual([[A, FABLE], [B, FABLE]]);
  });

  // чьё: факт документации — негодный токен; происшествие — событие правилу входа «account» в проекте сессии (дизайн «Фабрика»)
  it("Claude ответил, что токен не годен — аккаунт выбыл из выбора с причиной, сессия перешла на следующий, происшествие", async () => {
    const api = await fleet({ [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.4, hours: 90 } }, (hit) => (hit.account === A ? { status: 401 } : {}));
    const { s } = await st!.open("site", { ...claude(), project: "site" });
    expect((await call(s.rec.sessionId)).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([A, B]);
    expect((await listed()).find((a) => a.name === A)).toMatchObject({ ok: false, why: "токен не принят" });
    expect(row().account).toBe(B);
    expect(journal("account.token")).toMatchObject([{ account: A, level: "error" }]);
    await until(() => raised.length === 1, "событие об аккаунте");
    expect(raised[0]).toMatchObject({ project: "site", on: "account", key: A });
  });

  // чьё: слово совета потока «Посредник и ключи» — отказ в одном токене не срывает чтение остальных; вход умер — аккаунт выбыл с причиной, как ключ провайдера
  it("служба ключей отказала в токене одного аккаунта — остальные прочитаны: запись аккаунтов обновлена, сессия идёт на втором, первый выбыл с причиной", async () => {
    const api = await fleet({ [A]: { week: 0.2, hours: 20 }, [B]: { week: 0.4, hours: 90 } });
    const plain = st!.services.handlers["keys.value"]!;
    st!.services.handlers["keys.value"] = (f: any) => {
      if (f.name === A) throw Object.assign(new Error(`${A}: вход не принят`), { word: "bad_token" });
      return plain(f);
    };
    // флот увидел новое окно B: запись машины возьмёт его, только если чтение аккаунтов дошло до записи
    api.names.limits[B] = [{ name: "seven_day", used: 0.5, resets: T0 + 90 * HOUR, at: T0 + 1 }];
    await rekey(() => journal("account.token").length === 1, "отказ в токене A в журнале");
    const asked = () => st!.services.of("keys.value").filter((f: any) => f.name === A).length;
    const n = asked();
    const { s } = await st!.open("site", { ...claude(), project: "site" });
    expect((await call(s.rec.sessionId)).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([B]);
    expect(row().account).toBe(B);
    expect(stored()[B]!.limits.seven_day).toMatchObject({ used: 0.5 });
    expect((await listed()).find((a) => a.name === A)).toMatchObject({ ok: false, why: "вход не принят" });
    expect(journal("account.token")).toMatchObject([{ account: A, level: "error", word: "bad_token" }]);
    // умерший вход не спрашивается на каждом чтении: список аккаунтов выше читал их заново — вопроса о токене A не было
    expect(asked()).toBe(n);
  });

  // чьё: правило владельца «данные флота меняются — без слепков»: токен в памяти машины узнаёт о замене по хвосту значения в списке ключей
  it("токен аккаунта заменён, кадр «ключи изменились» не дошёл — чтение аккаунтов видит новый хвост и берёт токен заново: вызов идёт новым токеном", async () => {
    let replaced = false;
    const api = await fleet({ [A]: { week: 0.2, hours: 20 } }, (hit) => (replaced && hit.account === A ? { status: 401 } : {}));
    const { s } = await st!.open("site", { ...claude(), project: "site" });
    expect((await call(s.rec.sessionId)).status).toBe(200);
    replaced = true;
    api.names.tokens[A] = { value: `tok-${A}-2` };
    api.names.tails[A] = "tail-2";
    // список аккаунтов читает их у службы ключей заново — тем же чтением, что обход
    await listed();
    expect((await call(s.rec.sessionId)).status).toBe(200);
    expect(api.hits.filter((h) => h.path.startsWith("/v1/messages")).at(-1)!.headers.authorization).toBe(`Bearer tok-${A}-2`);
    expect(journal("account.token")).toEqual([]);
    expect((await listed()).find((a) => a.name === A)).toMatchObject({ ok: true });
  });

  // чьё: правило владельца «без слепков» — чтение, начатое до смены ключей, несёт прежний токен и в память его не кладёт
  it("кадр «ключи изменились» пришёл, пока идёт чтение аккаунтов — в памяти токен нового чтения, прежнее своего не записало", async () => {
    const api = await fleet({ [A]: { week: 0.2, hours: 20 } });
    const { s } = await st!.open("site", claude());
    expect((await call(s.rec.sessionId)).status).toBe(200);
    let read = () => {};
    const gate = new Promise<void>((r) => (read = r));
    const plain = st!.services.handlers["keys.value"]!;
    let first = true;
    st!.services.handlers["keys.value"] = async (f: any) => {
      if (f.name !== A || !first) return plain(f);
      first = false;
      const old = plain(f);
      await gate;
      return old;
    };
    const asked = () => st!.services.of("keys.value").filter((f: any) => f.name === A).length;
    const n = asked();
    st!.link.deliver({ type: "changed", what: "keys" });
    await until(() => asked() === n + 1, "первое чтение спросило токен A");
    api.names.tokens[A] = { value: `tok-${A}-2` };
    st!.link.deliver({ type: "changed", what: "keys" });
    await until(() => asked() === n + 2, "чтение после второго кадра спросило токен A");
    read();
    expect((await call(s.rec.sessionId)).status).toBe(200);
    expect(api.hits.at(-1)!.headers.authorization).toBe(`Bearer tok-${A}-2`);
  });

  // чьё: код — сессия ждёт сброса и продолжает сама
  it("годных аккаунтов нет — сессия получает отказ лимита и ждёт сброса; в час сброса продолжает сама", async () => {
    await fleet({ [A]: { week: 0.9, hours: 2 } }, () => rejected("7d"));
    const { s, proc } = await st!.open("site", claude());
    const refused = await call(s.rec.sessionId);
    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain("no_account");
    expect(row().wait).toBe(T0 + 2 * HOUR);
    // чьё: слово пользователя 16 нояб. — «показ ошибок вместо скрытия»: строка решения без аккаунта — уровня warn, о сессии и с причиной: она уходит в её ленту
    expect(journal("route").at(-1)).toMatchObject({ callsign: CS, level: "warn" });
    expect(journal("route").at(-1).why).toMatch(/^годных аккаунтов Claude нет: ближайший сброс в \d\d:\d\d$/);
    expect(journal("route").filter((l) => l.account).every((l) => l.level === "info")).toBe(true);
    st!.clock.advance(HOUR);
    await st!.settle(CS);
    expect(proc.inputs.some((i) => i.message.content === "Продолжай")).toBe(false);
    st!.clock.advance(HOUR);
    await until(() => proc.inputs.some((i) => i.message.content === "Продолжай"), "сессия продолжила в час сброса");
    expect(row().wait).toBeUndefined();
  });
});

describe("провайдеры и модели", () => {
  // чьё: слово пользователя 15 нояб. — «не создавать слот на каждую»
  it("выбрана модель провайдера: в документе провайдер и точная модель, вызов ушёл провайдеру с его ключом; побочный вызов с чужой моделью — на модель сессии", async () => {
    const api = await fleet({ [A]: {} });
    const { s, q } = await st!.open("site", { key: "orca", model: "qwen-3.5-coder" });
    expect(s.rec.spec).toMatchObject({ key: "orca", model: "qwen-3.5-coder" });
    // один способ запуска для любого провайдера; окно 256 К — имя с «[1m]» и точный предел
    const env = (q.options as any).env;
    expect([env.ANTHROPIC_API_KEY, env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, env.CLAUDE_CODE_OAUTH_TOKEN, (q.options as any).model]).toEqual([undefined, "256000", st!.kernel.secret(CS), "qwen-3.5-coder[1m]"]);
    await call(s.rec.sessionId, "qwen-3.5-coder");
    await call(s.rec.sessionId, HAIKU);
    expect(api.hits.map((h) => [h.headers["x-api-key"], h.model])).toEqual([["sk-orca", "qwen-3.5-coder"], ["sk-orca", "qwen-3.5-coder"]]);
    expect(row().account).toBeUndefined();
    expect(journal("call")).toMatchObject([{ key: "orca", status: 200 }, { key: "orca", status: 200 }]);
  });

  // чьё: правило владельца «без слепков» — кадр «ключи изменились» мог пройти, пока связи не было
  it("связь с флотом восстановилась — значение ключа провайдера читается заново: вызов идёт новым значением", async () => {
    const api = await fleet({ [A]: {} });
    const { s } = await st!.open("site", { key: "orca", model: "qwen-3.5-coder" });
    expect((await call(s.rec.sessionId, "qwen-3.5-coder")).status).toBe(200);
    const plain = st!.services.handlers["keys.value"]!;
    st!.services.handlers["keys.value"] = (f: any) => (f.name === "orca" ? { ...(plain(f) as object), value: "sk-orca-2" } : plain(f));
    st!.link.deliver({ type: "hello.ok" });
    expect((await call(s.rec.sessionId, "qwen-3.5-coder")).status).toBe(200);
    expect(api.hits.map((h) => h.headers["x-api-key"] ?? h.headers.authorization)).toEqual(["sk-orca", "sk-orca-2"]);
  });

  // чьё: факт — случай 16 нояб.: 14 отказов провайдера в журнале машины без причины, человек видел только «Stop hook error»
  it("отказ провайдера несёт его текст: в строке вызова — статус и слова провайдера о сессии, сессия получает то же тело", async () => {
    const said = "Meta rejected the request: 'required' is required to be supplied and to be an array including every key in properties. Missing 'impossible'.";
    await fleet({ [A]: {} }, () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: said } } }));
    const { s } = await st!.open("site", { key: "orca", model: "qwen-3.5-coder" });
    const r = await call(s.rec.sessionId, "qwen-3.5-coder");
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error.message).toBe(said);
    expect(journal("call")).toMatchObject([{ callsign: CS, key: "orca", status: 400, level: "warn", why: `вызов модели отклонён (400): ${said}` }]);
  });

  // чьё: слово пользователя 15 нояб. — «не могу выбрать нужную»; значения «по умолчанию» нет
  it("модели нет в списке провайдера — отказ словом, документ не изменился; сессия без провайдера или модели не открывается", async () => {
    await fleet({ [A]: {} });
    const { s } = await st!.open("site", claude());
    expect(await st!.request("session.update", { to: CS, patch: { key: "orca", model: "qwen-9" } })).toMatchObject({ ok: false, error: "no_model" });
    expect(await st!.request("session.update", { to: CS, patch: { model: "fable" } })).toMatchObject({ ok: false, error: "no_model" });
    expect(s.rec.spec).toMatchObject(claude());
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "x", cwd: st!.dir } })).toMatchObject({ ok: false, error: "key_required" });
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "x", cwd: st!.dir, key: "claude" } })).toMatchObject({ ok: false, error: "model_required" });
    // в документе — имя каталога как есть; суффикс окна знает только имя для процесса
    expect(await st!.request("session.update", { to: CS, patch: { model: `${OPUS}[1m]` } })).toMatchObject({ ok: false, error: "no_model" });
    expect(await st!.request("session.update", { to: CS, patch: { model: OPUS } })).toMatchObject({ ok: true });
  });

  // чьё: слово пользователя 15 нояб. — «убрать любой десинк»
  it("ответ пришёл от другой модели — в строке сессии обе модели, строка журнала, происшествие; ответила названная — расхождения нет", async () => {
    await fleet({ [A]: {} });
    const { q } = await st!.open("site", { ...claude(FABLE), project: "site" });
    expect((q.options as any).model).toBe(`${FABLE}[1m]`);
    const said = (model: string) => ({ type: "assistant", uuid: `u-${model}-${Math.random()}`, parent_tool_use_id: null, message: { model, content: [{ type: "text", text: "ок" }] } });
    await st!.turn(CS, [said(FABLE)]);
    expect(row().answers).toBeUndefined();
    await st!.turn(CS, [said("claude-opus-5-5")]);
    expect(row()).toMatchObject({ spec: { model: FABLE }, answers: "claude-opus-5-5" });
    expect(journal("model_drift")).toMatchObject([{ callsign: CS, level: "error" }]);
    await until(() => raised.length === 1, "событие о модели");
    expect(raised[0]).toMatchObject({ project: "site", on: "model", key: CS, text: expect.stringContaining("ответила claude-opus-5-5") });
    // ответ субагента в сверку не идёт; названная модель снимает расхождение
    await st!.turn(CS, [{ ...said(HAIKU), parent_tool_use_id: "toolu_1" }, said(FABLE)]);
    expect(row().answers).toBeUndefined();
    expect(raised).toHaveLength(1);
    // у сессии без проекта правила нет: событие остаётся строкой журнала
    await st!.open("free", claude(FABLE));
    await st!.turn("free@laptop", [said("claude-opus-5-5")]);
    expect(journal("model_drift")).toHaveLength(2);
    expect(journal("rule_event")).toMatchObject([{ word: "no_project", level: "warn" }]);
    expect(raised).toHaveLength(1);
  });

  // чьё: слово пользователя 15 нояб. — «/model должно правильно отрабатываться»
  it("сообщение «/model opus 4.8» из другой сессии — модель в документе, в разговор команда не ушла, отправителю — модель", async () => {
    await fleet({ [A]: {} }, () => ({}), { extra: [chat()] });
    const { s, proc, q } = await st!.open("site", claude());
    const r = await st!.request("message", { to: CS, text: "/model opus 4.8" }, "lead@laptop");
    expect(r).toMatchObject({ ok: true, result: { model: OPUS } });
    expect(s.rec.spec).toMatchObject({ key: "claude", model: OPUS });
    expect(proc.inputs).toHaveLength(0);
    expect(q.calls.filter((c) => c.name === "setModel").map((c) => c.args[0])).toEqual([`${OPUS}[1m]`]);
  });

  // чьё: слово пользователя 15 нояб. — «выбранная не точно работает»
  it("сообщение «/model opus» — подходят две модели: модель не меняется, отправителю — список подходящих", async () => {
    await fleet({ [A]: {} }, () => ({}), { extra: [chat()] });
    const { s, proc } = await st!.open("site", claude());
    const r = await st!.request("message", { to: CS, text: "/model opus" }, "lead@laptop");
    expect(r).toMatchObject({ ok: false, error: "many_models" });
    expect(r.why).toContain(`claude/${OPUS}`);
    expect(r.why).toContain("claude/claude-opus-5-5");
    expect(await st!.request("message", { to: CS, text: "/model gpt" }, "lead@laptop")).toMatchObject({ ok: false, error: "no_model" });
    expect(s.rec.spec).toMatchObject(claude());
    expect(proc.inputs).toHaveLength(0);
  });
});

describe("проба окон аккаунта", () => {
  // чьё: слово пользователя 15 нояб. — «после добавления нет механизма, который показывает и опрашивает API по лимитам»
  it("аккаунт без единого вызова, спросили аккаунты машины — проба этим аккаунтом: в ответе его неделя и окно Fable; свежие числа второй раз не спрашиваются", async () => {
    const api = await fleet({ [A]: {} }, () => ({ headers: windows({ week: 0.37, fable: 0.42, hours: 40 }) }));
    liveCli();
    expect((await listed())[0]!.limits.map((l) => [l.name, l.used])).toEqual([["seven_day", 0.37], ["seven_day_overage_included", 0.42]]);
    expect(api.hits).toMatchObject([{ account: A, model: FABLE }]);
    // у разового claude — секрет этого запуска: токен ставит прокси
    const run = st!.sdk.cliCalls.at(-1)!;
    expect(run.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(st!.kernel.secret(run.args[run.args.indexOf("--session-id") + 1]!));
    expect(JSON.stringify(run.args)).not.toContain("tok-");
    expect(journal("call")).toMatchObject([{ probe: true, account: A, status: 200 }]);
    await listed();
    expect(api.hits).toHaveLength(1);
    // чьё: код — порог свежести две минуты
    st!.clock.advance(121_000);
    await listed();
    expect(api.hits).toHaveLength(2);
  });

  // чьё: слово пользователя 15 нояб. — «не флудить серверы Anthropic шумом»: числа аккаунта — общие для флота, проба — одна на флот
  it("флот знает свежие числа аккаунта — на нём идёт сессия другой машины: пробы нет, в ответе числа флота", async () => {
    const api = await fleet({ [A]: {} }, () => ({ headers: windows({ week: 0.9, hours: 40 }) }));
    liveCli();
    api.names.limits[A] = [{ name: "seven_day", used: 0.55, resets: T0 + 40 * HOUR, at: T0 - 30_000 }];
    expect((await listed())[0]!.limits.map((l) => [l.name, l.used])).toEqual([["seven_day", 0.55]]);
    expect(api.hits).toHaveLength(0);
    // числа флота устарели — проба этой машиной, одна
    st!.clock.advance(121_000);
    await listed();
    expect(api.hits).toHaveLength(1);
  });

  it("ответ Claude назвал окна — машина сообщает их флоту; те же числа раньше порога свежести второй раз не сообщаются, изменившиеся — сразу", async () => {
    let week = 0.41;
    await fleet({ [A]: {} }, () => ({ headers: windows({ week, hours: 40 }) }));
    const { s } = await st!.open("site", claude(OPUS));
    await call(s.rec.sessionId, OPUS);
    const sent = () => st!.services.of("keys.limits");
    await until(() => sent().length === 1, "окна сообщены флоту");
    expect(sent()[0]).toMatchObject({ name: A, limits: [{ name: "seven_day", used: 0.41, resets: T0 + 40 * HOUR, at: T0 }] });
    // ответ прокси уходит после решения о числах окон: к ответу решение уже принято
    await call(s.rec.sessionId, OPUS);
    expect(sent()).toHaveLength(1);
    week = 0.42;
    await call(s.rec.sessionId, OPUS);
    await until(() => sent().length === 2, "изменившиеся окна сообщены");
    expect((sent()[1] as any).limits[0].used).toBe(0.42);
  });

  // чьё: факт прода 15 нояб. — выбранный аккаунт девять машин пробовали каждые две минуты, все пробы — отказ
  it("неделя аккаунта закрыта до сброса — пробы нет; сброс прошёл — проба", async () => {
    const api = await fleet({ [A]: { week: 1, hours: 2 } }, () => ({ headers: windows({ week: 0.01, hours: 168 }) }));
    liveCli();
    await listed();
    expect(api.hits).toHaveLength(0);
    st!.clock.advance(2 * HOUR + 1000);
    expect((await listed())[0]!.limits.map((l) => [l.name, l.used])).toEqual([["seven_day", 0.01]]);
    expect(api.hits).toHaveLength(1);
  });

  // чьё: слово пользователя 16 нояб. — «нужна кнопка рефреша лимитов: я использовал ресет лимитов, а панель его не схватила»
  it("неделя закрыта, человек сбросил лимиты у Claude — вопрос «заново» пробует и закрытый аккаунт: окно открыто, числа ушли флоту, сессия с оборванным ходом продолжает", async () => {
    const api = await fleet({ [A]: { week: 1, hours: 40 } }, () => ({ headers: windows({ week: 0.02, hours: 168 }) }));
    liveCli();
    const { s, proc } = await st!.open("site", claude(OPUS));
    // годных аккаунтов нет — ход оборван, сессия ждёт сброса
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(429);
    await listed();
    expect(api.hits).toHaveLength(0);
    const fresh = ((await st!.request("account.list", { to: "@laptop", fresh: true })).result as any).accounts as Array<{ limits: Array<{ name: string; used: number }> }>;
    expect(api.hits).toMatchObject([{ account: A }]);
    expect(fresh[0]!.limits.map((l) => [l.name, l.used])).toEqual([["seven_day", 0.02]]);
    expect(st!.services.of("keys.limits").at(-1)).toMatchObject({ name: A, limits: [{ name: "seven_day", used: 0.02 }] });
    await until(() => proc.inputs.some((i) => i.message.content === "Продолжай"), "сессия продолжила после сброса");
  });

  // чьё: слово пользователя 3 дек. (бэклог, «окно 5 ч залипает на 100 %»): Claude перестал называть пять часов, а аккаунт отвечает
  it("пять часов выбраны, проба аккаунта отвечает 200 и пяти часов не называет — окно снято: 0 % у машины и у флота, вызов сессии идёт на этот аккаунт", async () => {
    const five = { [`${U}-status`]: "allowed", [`${U}-5h-utilization`]: "1", [`${U}-5h-reset`]: sec(T0 + 2 * HOUR) };
    const api = await fleet({ [A]: { week: 0.4, hours: 40 } }, (_hit, n) => ({ headers: n === 1 ? five : windows({ week: 0.4, hours: 40 }) }));
    liveCli();
    const { s } = await st!.open("site", claude(OPUS));
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(200);
    // окно выбрано: годных аккаунтов нет
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(429);
    expect(api.hits).toHaveLength(1);
    const fresh = ((await st!.request("account.list", { to: "@laptop", fresh: true })).result as any).accounts as Array<{ limits: Array<{ name: string; used: number }> }>;
    expect(api.hits).toHaveLength(2);
    expect(fresh[0]!.limits.find((l) => l.name === "five_hour")).toMatchObject({ used: 0 });
    expect(st!.services.of("keys.limits").at(-1)).toMatchObject({ name: A, limits: expect.arrayContaining([expect.objectContaining({ name: "five_hour", used: 0 })]) });
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([A, A, A]);
  });

  // чьё: слово пользователя 16 нояб. — «надо сделать периодический перезапрос лимитов»
  it("неделя закрыта, человек сбросил лимиты, никто ничего не спрашивал — за срок обхода машина пробует закрытый аккаунт сама: окно открыто, сессия продолжает", async () => {
    const api = await fleet({ [A]: { week: 1, hours: 40 } }, () => ({ headers: windows({ week: 0.02, hours: 168 }) }));
    liveCli();
    const { s, proc } = await st!.open("site", claude(OPUS));
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(429);
    expect(api.hits).toHaveLength(0);
    // чьё: решение агента — срок обхода десять минут; первый обход машины — внутри срока
    st!.clock.advance(600_000);
    await until(() => api.hits.length === 1, "обход попробовал закрытый аккаунт");
    await until(() => proc.inputs.some((i) => i.message.content === "Продолжай"), "сессия продолжила после сброса");
    expect(row().wait).toBeUndefined();
  });

  // чьё: слово пользователя 15 нояб. — «не флудить серверы Anthropic шумом»: аккаунт за срок пробует одна машина флота
  it("обход: флот слышал об аккаунте недавно — другая машина его уже спросила — пробы нет", async () => {
    const api = await fleet({ [A]: { week: 0.4, hours: 40 } }, () => ({ headers: windows({ week: 0.5, hours: 40 }) }));
    liveCli();
    api.names.limits[A] = [{ name: "seven_day", used: 0.45, resets: T0 + 40 * HOUR, at: T0 + 550_000 }];
    st!.clock.advance(600_000);
    // обход кончился — пробы, будь они, позади: следующий обход взведён на срок
    await until(() => st!.clock.pending().includes(600_000), "обход кончился");
    expect(api.hits).toHaveLength(0);
    // прошёл ещё срок, флот молчал — проба этой машиной, одна
    st!.clock.advance(600_000);
    await until(() => api.hits.length === 1, "обход попробовал притихший аккаунт");
    // проба кончилась — её числа ушли флоту; вызов в полёте держал бы остановку прокси
    await until(() => st!.services.of("keys.limits").length === 1, "числа пробы у флота");
  });

  it("вопрос «заново», а окно так и закрыто — проба получает тот же отказ: аккаунт закрыт до того же часа, второй строки о закрытии в журнале нет", async () => {
    const api = await fleet({ [A]: { week: 1, hours: 40 } }, () => rejected("7d", 40));
    liveCli();
    const before = journal("account.closed").length;
    const fresh = ((await st!.request("account.list", { to: "@laptop", fresh: true })).result as any).accounts as Array<{ limits: Array<{ name: string; used: number; resets?: number }> }>;
    expect(api.hits).toHaveLength(1);
    expect(fresh[0]!.limits).toMatchObject([{ name: "seven_day", used: 1, resets: T0 + 40 * HOUR }]);
    expect(journal("account.closed")).toHaveLength(before);
  });
});

describe("режимы каналов аккаунта", () => {
  /** Режим обоих каналов повёрнут во «Флоте»: список ключей называет новое, машина перечитала аккаунты. */
  const lever = (all: Record<string, Preset>, name: string, mode: Mode) => {
    all[name]!.mode = mode;
    return rekey(() => stored()[name]?.channels?.other?.mode === mode && stored()[name]?.channels?.fable?.mode === mode, `режим ${name} — ${mode}`);
  };

  // чьё: слово пользователя 22 нояб. — «приоритизировать, чтобы быстрее использовать аккаунт»
  it("«первым» с давлением 0,34 против 6,72 у аккаунта «по счёту» — выбран «первым»; кандидат помечен своим режимом", () => {
    const r = pick({ [A]: { week: 0.8, hours: 100, mode: "first" }, [B]: { week: 0.2, hours: 20 } });
    expect(r.account).toBe(A);
    expect(r.candidates.map((c) => [c.account, c.mode])).toEqual([[A, "first"], [B, "auto"]]);
  });

  // чьё: код — между двумя «первым» решает счёт
  it("два «первым» — выбран тот, у кого счёт выше; аккаунт «по счёту» с лучшим счётом не выбран", () => {
    expect(pick({ [A]: { week: 0.8, hours: 100, mode: "first" }, [B]: { week: 0.4, hours: 30, mode: "first" }, [C]: { week: 0.1, hours: 10 } }).account).toBe(B);
  });

  // чьё: код — закрытое окно недели выводит аккаунт из выбора
  it("неделя «первым» выбрана до сброса — выбор среди остальных по счёту", () => {
    const r = pick({ [A]: { week: 1, hours: 5, mode: "first" }, [B]: { week: 0.6, hours: 50 }, [C]: { week: 0.2, hours: 40 } });
    expect(r.account).toBe(C);
    expect(r.candidates.map((c) => c.account)).toEqual([B, C]);
  });

  // чьё: слово пользователя 22 нояб. — «приоритизировать»; «полон» обходят новые сессии — слово пользователя 15 нояб. «правильно балансить»
  it("Claude ответил «аккаунт полон» аккаунту «первым» — новая сессия идёт на аккаунт «по счёту»", async () => {
    await fleet({ [A]: { week: 0.8, hours: 100, mode: "first" }, [B]: { week: 0.4, hours: 90 } });
    const { s } = await st!.open("site", claude());
    const flying = await mod().route(s.rec.sessionId);
    expect(flying.account).toBe(A);
    mod().answer(flying, { status: 429, headers: {}, path: "/v1/messages", ms: 1, hops: 0, waited: false });
    expect((await listed()).find((a) => a.name === A)!.full).toBe(true);
    const { s: fresh } = await st!.open("fresh", claude());
    expect(await routed(fresh.rec.sessionId)).toBe(B);
  });

  // чьё: код — контроллер ведёт тёплую сессию вверх по лестнице режимов
  it("сессия с тёплым кэшем на A, B повернули на «первым» — следующий вызов сессии уходит на B с причиной «контроллер: режим «первым»»; новая сессия тоже идёт на B", async () => {
    const all: Record<string, Preset> = { [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } };
    await fleet(all);
    const { s } = await st!.open("site", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(A);
    await lever(all, B, "first");
    expect(await routed(s.rec.sessionId)).toBe(B);
    expect(journal("account.moved")).toMatchObject([{ callsign: CS, account: B, from: A }]);
    expect(journal("account.moved")[0].why).toContain("контроллер: режим «первым»");
    const { s: fresh } = await st!.open("fresh", claude(OPUS));
    expect(await routed(fresh.rec.sessionId)).toBe(B);
  });

  // чьё: слово пользователя 22 нояб. — «все модели и Fable»
  it("сессия Fable и сессия Opus — обе идут на «первым», хотя счёт у другого выше; в строке решения «первым» и режим кандидата", async () => {
    await fleet({ [A]: { week: 0.5, fable: 0.2, hours: 100, mode: "first" }, [B]: { week: 0.1, fable: 0, hours: 20 } });
    const { s: fable } = await st!.open("fable", claude(FABLE));
    const { s: opus } = await st!.open("opus", claude(OPUS));
    expect(await routed(fable.rec.sessionId)).toBe(A);
    expect(await routed(opus.rec.sessionId)).toBe(A);
    const lines = journal("route");
    expect(lines.map((l) => l.callsign)).toEqual(["fable@laptop", "opus@laptop"]);
    for (const l of lines) {
      expect(l.why).toContain(" · первым");
      expect(l.candidates.find((c: any) => c.account === A).mode).toBe("first");
    }
  });

  // чьё: слово пользователя 22 нояб. — «выключить аккаунт»
  it("выключенный с лучшим счётом не годен и не в кандидатах — выбран другой", () => {
    const all = { [A]: { week: 0.1, hours: 10, mode: "off" as const }, [B]: { week: 0.6, hours: 100 } };
    expect([open(record(all[A]), "other", T0), open(record(all[A]), "fable", T0)]).toEqual([false, false]);
    const r = pick(all);
    expect(r.account).toBe(B);
    expect(r.candidates.map((c) => c.account)).toEqual([B]);
  });

  // чьё: слово пользователя 22 нояб. — «выключить аккаунт»
  it("аккаунт сессии выключили — следующий вызов идёт на другой, в журнале переход с причиной «аккаунт выключен»", async () => {
    const all: Record<string, Preset> = { [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } };
    await fleet(all);
    const { s } = await st!.open("site", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(A);
    await lever(all, A, "off");
    expect(await routed(s.rec.sessionId)).toBe(B);
    expect(row().account).toBe(B);
    expect(journal("account.moved")).toMatchObject([{ callsign: CS, account: B, from: A }]);
    expect(journal("account.moved")[0].why).toContain("аккаунт выключен");
  });

  // чьё: слово пользователя 22 нояб. — «выключить аккаунт»: выключенного никто не ждёт
  it("выключенный закрыт на 2 ч, включённый — на 10 ч: сессия ждёт сброса включённого; сброса выключенного не ждёт никто", () => {
    const all = { [A]: { week: 1, hours: 2, mode: "off" as const }, [B]: { week: 1, hours: 10 } };
    const r = pick(all);
    expect(r.account).toBeUndefined();
    expect(r.wait).toBe(T0 + 10 * HOUR);
    expect(nextReset(record(all[A]), T0)).toBe(Infinity);
  });

  // чьё: слово пользователя 22 нояб. — «выключить аккаунт»: ни одного вызова его токеном
  it("выключенному ни токена, ни пробы: вопрос об аккаунтах, «заново» и обход пробуют только включённый; строка выключенного — с числами флота", async () => {
    const api = await fleet({ [A]: { mode: "off" }, [B]: {} }, () => ({ headers: windows({ week: 0.37, hours: 40 }) }));
    liveCli();
    // числа флота устарели — включённый с такими числами был бы спрошен
    api.names.limits[A] = [{ name: "seven_day", used: 0.33, resets: T0 + 40 * HOUR, at: T0 - 600_000 }];
    const rows = await listed();
    expect(st!.services.of("keys.value").map((f) => f.name)).toEqual([B]);
    expect(rows.find((a) => a.name === A)!.limits.map((l) => [l.name, l.used])).toEqual([["seven_day", 0.33]]);
    await st!.request("account.list", { to: "@laptop", fresh: true });
    // обход: первый — внутри срока, второй — когда флот о B не слышал дольше срока
    st!.clock.advance(600_000);
    await until(() => st!.clock.pending().includes(600_000), "первый обход кончился");
    st!.clock.advance(600_000);
    await until(() => api.hits.length === 3, "обход попробовал включённый");
    expect(api.hits.map((h) => h.account)).toEqual([B, B, B]);
    // каждая проба дошла до Claude: пробы выключенного, отказанной прокси, не было
    expect(st!.sdk.cliCalls).toHaveLength(3);
  });
});

describe("каналы, контроллер и подключения проектов", () => {
  /** Ответ Claude вызову сессии другой машины на этом аккаунте: окна аккаунта стали такими. */
  const heard = (account: string, o: Parameters<typeof windows>[0]) =>
    mod().answer({ callsign: "other@laptop", to: "", protocol: "claude", account, token: "" }, { status: 200, headers: windows(o), path: "/v1/messages", ms: 1, hops: 0, waited: false });

  // слово пользователя 1 дек. — контроллер саморегулирующийся: недобирающий забирает сессии
  it("тёплая сессия на A, идущем по темпу: давление B выше меньше чем в 1,5 раза — сессия остаётся; неделя B почти не тронута, сброс близко — следующий вызов на B, причина «контроллер: давление выше»", async () => {
    const api = await fleet({ [A]: { week: 0.55, hours: 100 }, [B]: { week: 0.8, hours: 100 } });
    const { s } = await st!.open("site", claude(OPUS));
    await call(s.rec.sessionId, OPUS);
    // давление: A — 0,76, по темпу; B — 1,01: недобирает, но выше меньше чем в 1,5 раза
    heard(B, { week: 0.4, hours: 100 });
    await call(s.rec.sessionId, OPUS);
    // B — 16: потрачено 5 %, до сброса 10 часов
    heard(B, { week: 0.05, hours: 10 });
    await call(s.rec.sessionId, OPUS);
    expect(api.hits.map((h) => h.account)).toEqual([A, A, B]);
    expect(journal("account.moved")).toMatchObject([{ callsign: CS, account: B, from: A }]);
    expect(journal("account.moved")[0].why).toContain("контроллер: давление выше");
  });

  // слово пользователя 30 нояб. — выключение канала: мгновенный отказ и перевод
  it("идёт ответ, канал обычных моделей на аккаунте сессии выключили — прокси оборвал соединение, следующий вызов сессии ушёл на другой аккаунт с причиной «канал выключен»", async () => {
    const all: Record<string, Preset> = { [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } };
    let hold = true;
    const api = await fleet(all, () => ({ hold }));
    const { s } = await st!.open("site", claude(OPUS));
    const going = await call(s.rec.sessionId, OPUS);
    expect(going.status).toBe(200);
    hold = false;
    all[A]!.otherMode = "off";
    st!.link.deliver({ type: "changed", what: "keys" });
    await expect(going.text()).rejects.toThrow();
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([A, B]);
    expect(row().account).toBe(B);
    expect(journal("account.moved")).toMatchObject([{ callsign: CS, account: B, from: A }]);
    expect(journal("account.moved")[0].why).toContain("канал выключен");
  });

  // слово пользователя 30 нояб. — каналы Fable и обычных моделей на аккаунте включаются отдельно
  it("на аккаунте идут ответы сессии Fable и сессии Opus, выключили только канал Fable — вызов Fable оборван и ушёл на другой аккаунт; вызов Opus не оборван, сессия Opus осталась", async () => {
    const all: Record<string, Preset> = { [A]: { week: 0.4, fable: 0, hours: 21 }, [B]: { week: 0.4, fable: 0, hours: 72 } };
    let hold = true;
    const api = await fleet(all, () => ({ hold }));
    const { s: fable } = await st!.open("fable", claude(FABLE));
    const { s: opus } = await st!.open("opus", claude(OPUS));
    const f = await call(fable.rec.sessionId);
    const o = await call(opus.rec.sessionId, OPUS);
    hold = false;
    all[A]!.fableMode = "off";
    st!.link.deliver({ type: "changed", what: "keys" });
    await expect(f.text()).rejects.toThrow();
    release();
    expect(await o.text()).toContain("message_stop");
    await call(fable.rec.sessionId);
    await call(opus.rec.sessionId, OPUS);
    expect(api.hits.map((h) => [h.account, h.model])).toEqual([[A, FABLE], [A, OPUS], [B, FABLE], [A, OPUS]]);
    expect([row("fable@laptop").account, row("opus@laptop").account]).toEqual([B, A]);
  });

  // слово пользователя 30 нояб. — «все сюда»: сессии канала переходят сразу
  it("«все сюда» у B для обычных моделей через час после привязки — сессия Opus переведена на B сразу, её идущий вызов оборван; сессия Fable на A не тронута", async () => {
    // давление: A — 4,8, B — 2,24; Fable на A делит его счёт пополам — без «все сюда» контроллер Opus не переводит ни туда, ни обратно
    const all: Record<string, Preset> = { [A]: { week: 0.4, fable: 0, hours: 21 }, [B]: { week: 0.4, fable: 0, hours: 45 } };
    let hold = true;
    const api = await fleet(all, () => ({ hold }));
    const { s: fable } = await st!.open("fable", claude(FABLE));
    const { s: opus } = await st!.open("opus", claude(OPUS));
    const f = await call(fable.rec.sessionId);
    const o = await call(opus.rec.sessionId, OPUS);
    hold = false;
    all[B]!.pull = { other: T0 + HOUR };
    st!.link.deliver({ type: "changed", what: "keys" });
    await expect(o.text()).rejects.toThrow();
    await until(() => row("opus@laptop").account === B, "opus на B");
    expect(journal("account.moved")).toMatchObject([{ callsign: "opus@laptop", account: B, from: A }]);
    expect(journal("account.moved")[0].why).toContain("все сюда");
    release();
    expect(await f.text()).toContain("message_stop");
    await call(opus.rec.sessionId, OPUS);
    expect(api.hits.map((h) => [h.account, h.model])).toEqual([[A, FABLE], [A, OPUS], [B, OPUS]]);
    expect(row("fable@laptop").account).toBe(A);
  });

  /** Сессия Opus на A, у B нажали «все сюда»: сессия переведена на B. Давление: A — 4,8, B — 1,4. */
  const pulled = async () => {
    const all: Record<string, Preset> = { [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } };
    const api = await fleet(all);
    const { s } = await st!.open("site", claude(OPUS));
    await call(s.rec.sessionId, OPUS);
    all[B]!.pull = { other: T0 + HOUR };
    await rekey(() => row().account === B, "site на B");
    return { api, s };
  };

  // слово пользователя 30 нояб. — форс-перенос всех сессий на этот аккаунт
  it("после «все сюда» контроллер сессию не уводит, хотя у другого аккаунта давление втрое выше", async () => {
    const { api, s } = await pulled();
    await call(s.rec.sessionId, OPUS);
    await call(s.rec.sessionId, OPUS);
    expect(api.hits.map((h) => h.account)).toEqual([A, B, B]);
    expect(journal("account.moved").map((l) => l.why)).toEqual([expect.stringContaining("все сюда")]);
  });

  // чьё: код — перенос человеком держит сессию, пока кэш тёплый
  it("кэш сессии, перенесённой «все сюда», остыл — она выбирает аккаунт заново по лестнице", async () => {
    const { api, s } = await pulled();
    await call(s.rec.sessionId, OPUS);
    st!.clock.advance(61 * 60_000);
    await call(s.rec.sessionId, OPUS);
    expect(api.hits.map((h) => h.account)).toEqual([A, B, A]);
    expect(row().account).toBe(A);
    expect(journal("account.moved").at(-1)).toMatchObject({ callsign: CS, account: A, from: B });
    expect(journal("account.moved").at(-1).why).toContain("кэш остыл");
  });

  // слово пользователя 30 нояб. — оборванный ход, который не возобновился, получает «Продолжай»
  it("после обрыва сессия вызов не возобновила и стала свободна — получает «Продолжай»; сессия, чей вызов возобновился, — нет", async () => {
    const all: Record<string, Preset> = { [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } };
    let hold = true;
    const api = await fleet(all, () => ({ hold }));
    const { s: site } = await st!.open("site", claude(OPUS));
    const { s: next } = await st!.open("next", claude(OPUS));
    await busy(CS);
    await busy("next@laptop");
    const going = [await call(site.rec.sessionId, OPUS), await call(next.rec.sessionId, OPUS)];
    hold = false;
    all[A]!.otherMode = "off";
    st!.link.deliver({ type: "changed", what: "keys" });
    for (const g of going) await expect(g.text()).rejects.toThrow();
    // claude сессии next повторил вызов — маршрут прошёл
    expect((await call(next.rec.sessionId, OPUS)).status).toBe(200);
    await st!.turn("next@laptop");
    await st!.turn(CS);
    await until(() => continued(CS), "site продолжила");
    await st!.settle("next@laptop");
    expect(continued("next@laptop")).toBe(false);
    expect(api.hits.map((h) => h.account)).toEqual([A, A, B]);
  });

  // слово пользователя 30 нояб. — проект подключается к аккаунтам
  it("проект сессии подключён к B — новая сессия проекта берёт B, хотя у A давление выше; подключение сменили на A — следующий вызов на A с причиной «аккаунт не подключён к проекту», идущий вызов не оборван", async () => {
    let hold = true;
    const api = await fleet({ [A]: { week: 0.1, hours: 20 }, [B]: { week: 0.4, hours: 72 } }, () => ({ hold }), { routes: [{ project: "site", accounts: [B] }] });
    const { s } = await st!.open("site", { ...claude(OPUS), project: "site" });
    const going = await call(s.rec.sessionId, OPUS);
    hold = false;
    api.names.routes = [{ project: "site", accounts: [A] }];
    await rekey(() => machine().routes?.site?.accounts[0] === A, "проект подключён к A");
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(200);
    release();
    expect(await going.text()).toContain("message_stop");
    expect(api.hits.map((h) => h.account)).toEqual([B, A]);
    expect(journal("account.moved")).toMatchObject([{ callsign: CS, account: A, from: B }]);
    expect(journal("account.moved")[0].why).toContain("аккаунт не подключён к проекту");
  });

  // слово пользователя 30 нояб. — ручной порядок траты
  it("ручной порядок C, B, A, неделя C выбрана — новая сессия берёт B, первый открытый по порядку, хотя у A давление выше; в строке решения у кандидата место и давление, поля behind нет", async () => {
    await fleet({ [A]: { week: 0.1, hours: 20 }, [B]: { week: 0.8, hours: 100 }, [C]: { week: 1, hours: 5 } }, () => ({}), { order: [C, B, A] });
    const { s } = await st!.open("site", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(B);
    // давление: A — 0,9 × 168 ÷ 20 = 7,56, B — 0,2 × 168 ÷ 100 = 0,34
    const line = journal("route").at(-1).candidates;
    expect(line.map((c: any) => [c.account, c.rank, c.pressure])).toEqual([[A, 3, 7.56], [B, 2, 0.34]]);
    for (const c of line) expect(Object.keys(c)).not.toContain("behind");
  });

  // слово пользователя 1 дек. — аккаунты тратят и вне флота; пятичасовой лимит есть не у всех
  it("пятичасовое окно закрылось не от флота: ответ Claude назвал 5h = 100 % — следующий вызов сессии ушёл на другой аккаунт; после сброса окна аккаунт снова в выборе", async () => {
    const five = { [`${U}-status`]: "allowed", [`${U}-5h-utilization`]: "1", [`${U}-5h-reset`]: sec(T0 + 2 * HOUR) };
    const api = await fleet({ [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } }, (_hit, n) => (n === 1 ? { headers: five } : {}));
    const { s } = await st!.open("site", claude(OPUS));
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(200);
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(200);
    expect(row().account).toBe(B);
    st!.clock.advance(2 * HOUR + 1000);
    // кэш остыл, окно A сброшено: выбор заново — у A снова давление выше
    expect((await call(s.rec.sessionId, OPUS)).status).toBe(200);
    expect(api.hits.map((h) => h.account)).toEqual([A, B, A]);
  });

  // чьё: код — тёплая сессия держится своего аккаунта, пока выше по лестнице нет аккаунта для переноса; перечитать список ключей — не повод для переноса:
  // маршрут ждёт идущее перечитывание, а не только пустой список токенов
  it("ключи флота перечитываются, токен аккаунта тёплой сессии ещё не прочитан, соседний уже — вызов сессии ждёт чтения и идёт на её аккаунт", async () => {
    await fleet({ [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } });
    const { s } = await st!.open("site", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(A);
    let read = () => {};
    const gate = new Promise<void>((r) => (read = r));
    const plain = st!.services.handlers["keys.value"]!;
    st!.services.handlers["keys.value"] = async (f: any) => (f.name === A ? (await gate, plain(f)) : plain(f));
    const asked = st!.services.of("keys.value").length;
    st!.link.deliver({ type: "changed", what: "keys" });
    await until(() => st!.services.of("keys.value").length === asked + 2, "токены перечитываются");
    const r = routed(s.rec.sessionId);
    read();
    expect(await r).toBe(A);
    expect(journal("account.moved")).toEqual([]);
  });

  // слово пользователя 1 дек. — темп: итог правила машины, страница его только рисует
  it("account.list отдаёт у недели аккаунта срок и темп, полей behind и pressure нет: недобор страница видит сама — у A потрачено меньше темпа, у B — больше", async () => {
    await fleet({ [A]: { week: 0.1, hours: 100 }, [B]: { week: 0.7, hours: 100 } });
    const rows = await listed();
    const week = (n: string) => rows.find((a) => a.name === n)!.limits.find((l) => l.name === "seven_day")!;
    // к этому часу должно быть потрачено 1 − 100 / (1,3 · 168) недели
    for (const r of rows) {
      expect(week(r.name)).toMatchObject({ due: T0 + 100 * HOUR, pace: expect.closeTo(1 - 100 / (1.3 * 168), 3) });
      for (const x of [r, ...r.limits]) {
        expect(Object.keys(x)).not.toContain("behind");
        expect(Object.keys(x)).not.toContain("pressure");
      }
    }
    expect([week(A).used < week(A).pace!, week(B).used < week(B).pace!]).toEqual([true, false]);
  });
});

describe("стратегия подписок на машине", () => {
  // слово пользователя 3 дек. — «200 + ресеты + вейт»: срок аккаунта в плане — сброс его недели
  it("аккаунт в плане — account.list называет due недели часом её сброса, как у аккаунта вне плана", async () => {
    await fleet({ [A]: { week: 0.1, hours: 100, strategy: true }, [B]: { week: 0.1, hours: 100 }, [C]: { week: 0.1, hours: 100, strategy: true } });
    const rows = await listed();
    const due = (n: string) => rows.find((a) => a.name === n)!.limits.find((l) => l.name === "seven_day")!.due;
    expect(due(A)).toBe(T0 + 100 * HOUR);
    expect(due(B)).toBe(T0 + 100 * HOUR);
    expect(due(C)).toBe(T0 + 100 * HOUR);
  });

  // слово пользователя 3 дек. — «кенсел + 6 недель за 31 день»: последнюю неделю надо потратить до конца оплаты, а не до сброса
  it("аккаунт в плане, до конца оплаты 20 ч, до сброса 100 ч — срок траты 20 ч: его берут раньше аккаунта с тем же остатком на 50 ч; конец оплаты позже сброса срока не меняет", async () => {
    await fleet({ [A]: { week: 0.1, hours: 100, strategy: true, paid: T0 + 20 * HOUR }, [B]: { week: 0.1, hours: 50 }, [C]: { week: 0.1, hours: 100, strategy: true, paid: T0 + 300 * HOUR } });
    const rows = await listed();
    const due = (n: string) => rows.find((a) => a.name === n)!.limits.find((l) => l.name === "seven_day")!.due;
    expect(due(A)).toBe(T0 + 20 * HOUR);
    expect(due(C)).toBe(T0 + 100 * HOUR);
    const { s } = await st!.open("free", claude(OPUS));
    expect(await routed(s.rec.sessionId)).toBe(A);
    expect(journal("route").at(-1).candidates.find((c: any) => c.account === A).hours).toBe(20);
  });

  // решение дизайна plan-cancel: подписки нет — токеном аккаунта к Claude не ходят, пока план не назовёт новый платёж
  it("оплата аккаунта в плане кончилась — он не кандидат: сессия берёт другой аккаунт, проект плана его не видит", async () => {
    await fleet({ [A]: { week: 0.1, hours: 20, strategy: true, paid: T0 - HOUR }, [B]: { week: 0.4, hours: 72 }, [C]: { week: 0.4, hours: 72, strategy: true, paid: T0 + 30 * HOUR } }, () => ({}), { routes: [{ project: "site", accounts: [], strategy: true }] });
    const { s: free } = await st!.open("free", claude(OPUS));
    expect(await routed(free.rec.sessionId)).not.toBe(A);
    expect(journal("route").at(-1).candidates.map((c: any) => c.account)).not.toContain(A);
    const { s } = await st!.open("site", { ...claude(OPUS), project: "site" });
    expect(await routed(s.rec.sessionId)).toBe(C);
  });

  // слово пользователя 1 дек. — «проект надо подключать или к плану в целом, или к внеплановым аккаунтам»
  it("проект подключён к плану — сессия проекта берёт аккаунт под стратегией, хотя аккаунт вне плана стоит «первым»", async () => {
    await fleet({ [A]: { week: 0.4, hours: 72, strategy: true }, [B]: { week: 0.1, hours: 20, mode: "first" } }, () => ({}), { routes: [{ project: "site", accounts: [], strategy: true }] });
    const { s } = await st!.open("site", { ...claude(OPUS), project: "site" });
    expect(await routed(s.rec.sessionId)).toBe(A);
    expect(journal("route").at(-1).candidates.map((c: any) => c.account)).toEqual([A]);
  });

  // слово пользователя 1 дек. — «проект надо подключать или к плану в целом, или к внеплановым аккаунтам»
  it("проект подключён к названным аккаунтам — аккаунт под стратегией ему не достаётся, даже если назван", async () => {
    await fleet({ [A]: { week: 0.1, hours: 20, strategy: true }, [B]: { week: 0.4, hours: 72 } }, () => ({}), { routes: [{ project: "site", accounts: [A, B] }] });
    // без подключения сессия взяла бы A: он под стратегией и давление у него выше
    const { s: free } = await st!.open("free", claude(OPUS));
    expect(await routed(free.rec.sessionId)).toBe(A);
    const { s } = await st!.open("site", { ...claude(OPUS), project: "site" });
    expect(await routed(s.rec.sessionId)).toBe(B);
  });
});

describe("аккаунты Antigravity", () => {
  /** Вызовы модели у провайдера и запросы квоты — врозь. */
  const generated = (hits: Hit[]) => hits.filter((h) => !h.path.endsWith(QUOTA));
  const quotas = (hits: Hit[]) => hits.filter((h) => h.path.endsWith(QUOTA));
  /** Темп недели: сколько должно быть потрачено к часу now при сроке due — 1 − часы до срока ÷ (1,3 · 168). */
  const paceAt = (due: number, now: number) => 1 - (due - now) / (1.3 * 168 * HOUR);

  // чьё: слово пользователя 2 дек. — «аккаунт-менеджмент как и для Claude». Дизайн «Gemini во флоте», эталон 19
  it("эталон 19 «Лестница по каналу»: у первого аккаунта пять часов Gemini выбраны — сессия Gemini идёт на второй; сессия Claude того же провайдера идёт на первый по давлению канала «Claude и GPT»", async () => {
    // давление недели: Gemini — у G1 7,56 (но пять часов закрыты), у G2 0,84; «Claude и GPT» — у G1 7,56, у G2 0,42
    await fleet({}, () => ({}), {
      agy: {
        [G1]: { "gemini-weekly": { used: 0.1, hours: 20 }, "gemini-5h": { used: 1, hours: 3 }, "3p-weekly": { used: 0.1, hours: 20 } },
        [G2]: { "gemini-weekly": { used: 0.5, hours: 100 }, "3p-weekly": { used: 0.75, hours: 100 } },
      },
    });
    const { s: neon } = await st!.open("neon", gemini(NEON));
    expect(await routed(neon.rec.sessionId)).toBe(G2);
    expect(journal("route").at(-1).candidates.map((c: any) => c.account)).toEqual([G2]);
    const { s: sonnet } = await st!.open("sonnet", gemini(SONNET));
    expect(await routed(sonnet.rec.sessionId)).toBe(G1);
    expect(journal("route").at(-1).candidates.map((c: any) => [c.account, c.pressure])).toEqual([[G1, 7.56], [G2, 0.42]]);
  });

  // чьё: дизайн «Gemini во флоте» (правка слепого архитектора) — «подключение проекта действует внутри вида аккаунта»
  it("проект подключён только к аккаунту Claude B — сессии проекта на Gemini аккаунты Antigravity открыты; подключён ещё и к G2 — сессия Gemini идёт только на него, а сессия Claude — по-прежнему на B", async () => {
    // без подключения сессия Gemini взяла бы G1: давление недели у него выше
    const api = await fleet({ [A]: { week: 0.4, hours: 21 }, [B]: { week: 0.4, hours: 72 } }, () => ({}), {
      agy: { [G1]: { "gemini-weekly": { used: 0.1, hours: 20 } }, [G2]: { "gemini-weekly": { used: 0.5, hours: 100 } } },
      routes: [{ project: "site", accounts: [B] }],
    });
    const { s: neon } = await st!.open("neon", { ...gemini(NEON), project: "site" });
    expect(await routed(neon.rec.sessionId)).toBe(G1);
    const { s: opus } = await st!.open("opus", { ...claude(OPUS), project: "site" });
    expect(await routed(opus.rec.sessionId)).toBe(B);
    api.names.routes = [{ project: "site", accounts: [B, G2] }];
    st!.link.deliver({ type: "changed", what: "keys" });
    await until(() => machine().routes?.site?.accounts.includes(G2) === true, "подключение проекта перечитано");
    const { s: next } = await st!.open("next", { ...gemini(NEON), project: "site" });
    expect(await routed(next.rec.sessionId)).toBe(G2);
    expect(journal("route").at(-1).candidates.map((c: any) => c.account)).toEqual([G2]);
    expect(await routed(opus.rec.sessionId)).toBe(B);
  });

  // чьё: слово пользователя 1 дек. — давление: остаток ÷ часы до срока. Дизайн «Gemini во флоте», эталон 20
  it("эталон 20 «Давление окна»: остаток недели 0,6 и до сброса два дня — одно и то же давление у аккаунта Claude и у аккаунта Antigravity", () => {
    const claudeAccount: Account = { ok: true, limits: { seven_day: { used: 0.4, resets: T0 + 48 * HOUR, at: T0 } } };
    const agyAccount = agyRecord({ "gemini-weekly": { used: 0.4, hours: 48 } });
    // 0,6 недели на 48 часов: 0,6 × 168 ÷ 48 = 2,1
    expect(pressure(claudeAccount, "other", T0)).toBeCloseTo(2.1, 9);
    expect(pressure(agyAccount, "gemini", T0)).toBe(pressure(claudeAccount, "other", T0));
  });

  // чьё: устав — ветка «Claude отказал вызову по лимиту или негодному токену аккаунта — тот же вызов уходит на следующий аккаунт, годных нет — сессия ждёт сброса».
  // Дизайн «Gemini во флоте», эталон 21
  it("эталон 21 «Отказ провайдера»: первый ответил 401 — выбыл, второй 429 — его квота спрошена один раз, вызов ответил третьим; годных нет — дверь agy отвечает 403 PERMISSION_DENIED со словом no_account", async () => {
    let third = 200;
    const api = await fleet(
      {},
      (hit) => (hit.path.endsWith(QUOTA) ? { body: quotaOf({ "gemini-weekly": { used: 0.5, hours: 100 }, "gemini-5h": { used: 1, hours: 3 } }) } : hit.account === G1 ? { status: 401 } : hit.account === G2 ? { status: 429 } : { status: third }),
      // давление недели: G1 — 7,56, G2 — 5,88, G3 — 4,2: лестница G1, G2, G3
      { agy: { [G1]: { "gemini-weekly": { used: 0.1, hours: 20 } }, [G2]: { "gemini-weekly": { used: 0.3, hours: 20 } }, [G3]: { "gemini-weekly": { used: 0.5, hours: 20 } } } },
    );
    const { s } = await st!.open("neon", gemini());
    expect((await agyCall(s.callsign)).status).toBe(200);
    expect(generated(api.hits).map((h) => h.account)).toEqual([G1, G2, G3]);
    // провайдеру — путь без двери и токен аккаунта
    expect(generated(api.hits).at(-1)).toMatchObject({ path: "/v1internal:streamGenerateContent?alt=sse", headers: { authorization: `Bearer tok-${G3}` } });
    expect(stored()[G1]).toMatchObject({ ok: false });
    expect(journal("account.token")).toMatchObject([{ account: G1, level: "error" }]);
    expect(row("neon@laptop").account).toBe(G3);
    // квота G2 спрошена: её окна — в записи машины и у флота
    await until(() => st!.services.of("keys.limits").some((f: any) => f.name === G2), "окна G2 у флота");
    expect(quotas(api.hits).map((h) => h.account)).toEqual([G2]);
    expect(stored()[G2]!.limits["gemini-5h"]).toMatchObject({ used: 1, resets: T0 + 3 * HOUR });
    // третий тоже не принял токен: G1 выбыл, у G2 пять часов выбраны — годных нет
    third = 401;
    const refused = await agyCall(s.callsign);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: unknown }).error).toMatchObject({ code: 403, status: "PERMISSION_DENIED", message: expect.stringContaining("no_account") });
    expect(generated(api.hits).map((h) => h.account)).toEqual([G1, G2, G3, G3]);
    expect(quotas(api.hits)).toHaveLength(1);
  });

  // чьё: дизайн «Gemini во флоте», вход Antigravity — «машина берёт токен и срок, после срока — заново»
  it("токен аккаунта Antigravity со сроком: до срока маршрут службу ключей не спрашивает; срок прошёл — спрашивает один раз, вызов уходит с новым токеном", async () => {
    // срок — пять минут: раньше первого обхода машины, он перечитал бы аккаунты сам
    const api = await fleet({}, () => ({}), { agy: { [G1]: { "gemini-weekly": { used: 0.25, hours: 100 } } }, until: T0 + 5 * 60_000 });
    const { s } = await st!.open("neon", gemini());
    const asked = () => st!.services.of("keys.value").filter((f: any) => f.name === G1).length;
    expect((await agyCall(s.callsign)).status).toBe(200);
    const n = asked();
    api.names.tokens[G1] = { value: `tok-${G1}-2`, until: T0 + HOUR };
    st!.clock.advance(5 * 60_000 - 1);
    expect((await agyCall(s.callsign)).status).toBe(200);
    expect(asked()).toBe(n);
    st!.clock.advance(1);
    expect((await agyCall(s.callsign)).status).toBe(200);
    expect(asked()).toBe(n + 1);
    expect(generated(api.hits).map((h) => h.headers.authorization)).toEqual([`Bearer tok-${G1}`, `Bearer tok-${G1}`, `Bearer tok-${G1}-2`]);
  });

  // чьё: устав — «у всех операций должен быть лимит»: предел запроса квоты — на весь вызов вместе с телом, к пределу запрос снят
  it.each([
    ["заголовки не пришли", { silent: true }],
    ["заголовки пришли, тело не дочитано", { hold: true }],
  ])("запрос квоты Antigravity, %s к пределу: отказ словом в журнале и соединение с провайдером оборвано", async (_name, reply) => {
    const api = await fleet({}, (hit) => (hit.path.endsWith(QUOTA) ? reply : {}), { agy: { [G1]: {} } });
    st!.clock.advance(600_000);
    await until(() => quotas(api.hits).length === 1, "запрос квоты у провайдера");
    expect(dropped).toEqual([]);
    st!.clock.advance(READ_MS - 2_000);
    await until(() => journal("accounts").some((l) => l.account === G1 && /Antigravity не ответил о квоте за \d+ с/.test(l.why)), "отказ пробы в журнале");
    await until(() => dropped.length === 1, "соединение запроса квоты оборвано");
    expect(dropped[0]!.endsWith(QUOTA)).toBe(true);
    expect(stored()[G1]!.limits).toEqual({});
  });

  // чьё: дизайн «Gemini во флоте» — «окна Antigravity в обходе аккаунтов»
  it("обход аккаунтов спрашивает квоту аккаунта Antigravity: окна — в записи машины и у флота под именами Google; account.list отдаёт вид gemini и недели обоих каналов со сроком и темпом", async () => {
    const windows: Buckets = { "gemini-weekly": { used: 0.25, hours: 100 }, "gemini-5h": { used: 0.5, hours: 3 }, "3p-weekly": { used: 0.75, hours: 50 }, "3p-5h": { used: 0, hours: 4 } };
    const api = await fleet({}, (hit) => (hit.path.endsWith(QUOTA) ? { body: quotaOf(windows) } : {}), { agy: { [G1]: {} } });
    expect(api.hits).toHaveLength(0);
    // чьё: решение агента — срок обхода десять минут; первый обход машины — внутри срока
    st!.clock.advance(600_000);
    await until(() => st!.services.of("keys.limits").length === 1, "окна G1 у флота");
    expect(quotas(api.hits)).toMatchObject([{ account: G1, headers: { authorization: `Bearer tok-${G1}` } }]);
    // чьё: факт — опыт 2 дек. 2026: квоту спрашивает клиент с именем закреплённого выпуска agy — версия и номер сборки
    expect(quotas(api.hits)[0]!.headers["user-agent"]).toMatch(/^antigravity\/cli\/\d+\.\d+\.\d+ \(aidev_client; .*\bcl=\d+;/);
    const byName = (l: Array<[string, number, number]>) => l.sort((x, y) => x[0].localeCompare(y[0]));
    const expected = byName(Object.entries(windows).map(([n, w]) => [n, w!.used, T0 + w!.hours * HOUR]));
    const sent = st!.services.of("keys.limits")[0] as any;
    expect(sent.name).toBe(G1);
    expect(byName(sent.limits.map((l: any) => [l.name, l.used, l.resets]))).toEqual(expected);
    const kept = stored()[G1]!;
    expect(kept.kind).toBe("gemini");
    expect(byName(Object.entries(kept.limits).map(([n, w]) => [n, w.used, w.resets]))).toEqual(expected);
    const t = st!.clock.now();
    const g = (await listed()).find((a) => a.name === G1)!;
    expect(g.kind).toBe("gemini");
    expect(g.limits.find((l) => l.name === "gemini-weekly")).toMatchObject({ used: 0.25, due: T0 + 100 * HOUR, pace: expect.closeTo(paceAt(T0 + 100 * HOUR, t), 9) });
    expect(g.limits.find((l) => l.name === "3p-weekly")).toMatchObject({ used: 0.75, due: T0 + 50 * HOUR, pace: expect.closeTo(paceAt(T0 + 50 * HOUR, t), 9) });
  });
});


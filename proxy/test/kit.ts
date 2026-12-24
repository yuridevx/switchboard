// Общее у эталонов посредника: стенд на тест, сессии снимка, вызов двери.
import { zstdCompressSync } from "node:zlib";
import { afterEach, expect } from "vitest";
import { CODEX, CODEX_ENTRY, codexStub, KIND_CHANNELS, proxyChanged, proxySecret, proxySessions, type Ladder, type LadderAccount, type LadderChannel, type ProxySession } from "@sb/protocol";
import { FakeHost, stand, T0, unmet, until, type Seen, type Stand } from "../stand/index.ts";

export const S1 = "s-0a1b2c3d-0000-4000-8000-000000000001", S2 = "s-0a1b2c3d-0000-4000-8000-000000000002";
export const pair = { key: "claude", model: "claude-fable-5-2", protocol: "claude" as const };
/** Проект сессий стенда: ему даны все ресурсы флота — аккаунт сессия получает только через проект. */
export const PROJECT = "site";
export const ALL: Ladder["routes"] = [{ project: PROJECT, all: true }];
export const session = (serial: string, callsign: string, extra: Partial<ProxySession> = {}): ProxySession => ({ serial, callsign, project: PROJECT, harness: "claude", pair, ...extra });

const open: Stand[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) {
    await s.proxy.stop("конец теста");
    s.close();
  }
  expect(unmet(), "тест не дождался").toEqual([]);
});

/** Стенд, который закроется после теста. */
export async function up(o: Parameters<typeof stand>[0] = {}): Promise<Stand> {
  const s = await stand(o);
  open.push(s);
  return s;
}

/** Стенд с Host на канале и снимком из названных сессий; secret — секрет первой. */
export async function live(sessions: ProxySession[] = [session(S1, "site@laptop")], o: Parameters<typeof stand>[0] = {}) {
  const s = await up(o);
  const host = await FakeHost.open(s.data);
  const { seats } = await host.call(proxySessions, { sessions });
  const { secret } = await host.call(proxySecret, { who: sessions[0]?.serial ?? S1 });
  return { s, host, seats, secret };
}

/** Вызов инструментов флота у двери посредника. */
export const mcp = (s: Stand, secret: string, init: RequestInit = {}) =>
  fetch(`${s.proxy.door}/mcp`, { method: "POST", body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', ...init, headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", ...init.headers } });

/** Запрос команды sb у двери посредника. */
export const call = (s: Stand, secret: string, frame: unknown, init: RequestInit = {}) =>
  fetch(`${s.proxy.door}/call`, { method: "POST", body: JSON.stringify(frame), ...init, headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", ...init.headers } });

/** Запрос номер n у поддельного сервера инструментов: дождаться. */
export const seen = (s: Stand, n = 0): Promise<Seen> => until(() => s.tools.seen[n], `запрос ${n + 1} у сервера инструментов`);

/** Ответить на запрос номер n. */
export async function answer(s: Stand, n = 0, body = '{"ok":true}'): Promise<Seen> {
  const q = await seen(s, n);
  q.res.writeHead(200, { "content-type": "application/json" }).end(body);
  return q;
}

/* ===== Вызовы моделей: аккаунты лестницы, вызов у двери, провайдер ===== */

export const A = "a@fleet.test", B = "b@fleet.test";
/** Аккаунт лестницы: факты канала — одни для всех каналов его вида; окна свежие — пробы он не просит. */
export const rung = (name: string, c: Partial<LadderChannel> = {}, a: Partial<LadderAccount> = {}): LadderAccount => {
  const fact: LadderChannel = { mode: "auto", pressure: 1, ...c }, kind = a.kind ?? "claude";
  return { name, kind, tail: "AAAA", ok: true, seenAt: T0 * 2, ...a, channels: Object.fromEntries(KIND_CHANNELS[kind].map((ch) => [ch, fact])) };
};
/** Флот с такими аккаунтами: лестница на нынешний час и значения ключей — токен называет аккаунт и версию, адрес — поддельный провайдер. */
export function fleetOf(s: Stand, accounts: LadderAccount[], routes: Ladder["routes"] = ALL, pools: Ladder["pools"] = []): void {
  s.fleet.ladder = { at: s.clock.now(), accounts, routes, pools };
  for (const a of accounts) s.fleet.values[a.name] = { value: `tok:${a.name}:${a.tail}`, protocol: a.kind, base: s.provider.base };
}
/** Стенд с Host на канале: флот с аккаунтами заведён до открытия канала — посредник читает лестницу и правила при открытии. */
export async function model(accounts: LadderAccount[], sessions: ProxySession[] = [session(S1, "site@laptop")], routes: Ladder["routes"] = ALL) {
  const s = await up();
  fleetOf(s, accounts, routes);
  const host = await FakeHost.open(s.data);
  const { seats } = await host.call(proxySessions, { sessions });
  const secrets = await Promise.all(sessions.map(async (x) => (await host.call(proxySecret, { who: x.serial })).secret));
  return { s, host, seats, secret: secrets[0]!, secrets };
}
/** Вызов модели у двери посредника. */
export const ask = (s: Stand, secret: string, init: RequestInit = {}, path = "/v1/messages") =>
  fetch(s.proxy.door + path, { method: "POST", body: JSON.stringify({ model: pair.model, max_tokens: 8, messages: [{ role: "user", content: "привет" }] }), ...init, headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", ...init.headers } });
/** Вызов номер n у провайдера: дождаться. */
export const sent = (s: Stand, n = 0): Promise<Seen> => until(() => s.provider.seen[n], `вызов ${n + 1} у провайдера`);
/** Каким аккаунтом пришёл вызов к провайдеру: имя — из токена. */
export const by = (q: Seen): string => /^Bearer tok:(.+):/.exec(String(q.req.headers.authorization))?.[1] ?? String(q.req.headers.authorization);
/** Провайдер отвечает на вызов номер n. */
export async function reply(s: Stand, n = 0, status = 200, headers: Record<string, string> = {}, body = '{"type":"message"}'): Promise<Seen> {
  const q = await sent(s, n);
  q.res.writeHead(status, { "content-type": "application/json", ...headers }).end(body);
  return q;
}
/** Кадры посредника этого имени, без поля type. */
export const frames = (host: FakeHost, type: string) => host.frames.filter((f) => f.type === type).map(({ type: _type, ...f }) => f);
/** Запросы посредника к службе этого имени. */
export const asked = (s: Stand, type: string) => s.fleet.asked.filter((a) => a.type === type);
const lines = (s: Stand, msg: string) => s.journal.filter((l) => l.msg === msg).length;
/** Слово Host «изменилось» — и дождаться, пока посредник перечитал названное у службы. */
export async function changed(s: Stand, host: FakeHost, what: "keys" | "rewrite"): Promise<void> {
  const msg = what === "keys" ? "ladder.read" : "rules.read", was = lines(s, msg);
  await host.call(proxyChanged, { what });
  await until(() => lines(s, msg) > was, `посредник перечитал ${what}`);
}
/** Отказ 429 Claude с названным окном: пять часов выбраны до часа resets, мс. */
export const fiveClosed = (resets: number) => ({ "anthropic-ratelimit-unified-representative-claim": "five_hour", "anthropic-ratelimit-unified-5h-reset": String(resets / 1000) });

/* ===== Сессия Codex на аккаунтах ChatGPT ===== */

export const GPT = "gpt-6.3-astra";
const b64u = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
/** Настоящий токен доступа аккаунта: номер аккаунта ChatGPT — в его утверждениях, как у OpenAI. */
export const token = (account: string) => `${b64u({ alg: "RS256" })}.${b64u({ exp: 4_000_000_000, "https://api.openai.com/auth": { chatgpt_account_id: account } })}.sigAAAA`;
export const TALK = { model: GPT, instructions: "будь краток", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "привет" }] }], stream: true };
/** Аккаунт ChatGPT в лестнице. */
export const gpt = (name: string, c: Partial<LadderChannel> = {}, a: Partial<LadderAccount> = {}) => rung(name, c, { kind: "chatgpt", ...a });
/** Сессия Codex на аккаунтах ChatGPT; бэкенд подписки — поддельный провайдер: адрес аккаунта — адрес вызовов модели, как у настоящего. */
export async function codex(accounts = [gpt(A)]) {
  const made = await model(accounts, [session(S1, "gpt@laptop", { harness: CODEX, pair: { key: "chatgpt", model: GPT, protocol: "chatgpt" } })]);
  for (const { name } of accounts) made.s.fleet.values[name] = { value: token(`acc-${name}`), protocol: "chatgpt", base: `${made.s.provider.base}/backend-api/codex` };
  // у процесса Codex — заглушка входа: токен вида JWT с секретом общего входа; номер аккаунта в ней не настоящий
  const stub = codexStub((await made.host.call(proxySecret, { who: CODEX_ENTRY })).secret, { exp: 4_000_000_000 });
  const call = (path: string, init: RequestInit = {}) => fetch(`${made.s.proxy.door}/codex/${S1}${path}`, { ...init, headers: { authorization: `Bearer ${stub}`, "chatgpt-account-id": "stub-account", ...init.headers } });
  /** Вызов модели, как его шлёт Codex: тело сжато zstd. */
  const talk = (body: object = TALK) => call("/codex/responses", { method: "POST", headers: { "content-type": "application/json", "content-encoding": "zstd", "session-id": "th-1" }, body: zstdCompressSync(Buffer.from(JSON.stringify(body))) });
  return { ...made, stub, call, talk };
}

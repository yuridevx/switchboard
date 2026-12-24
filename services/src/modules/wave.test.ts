// Эталоны служб, вторая волна: сервер MCP и вход OAuth, ключи флота, журнал вперёд, архив (уборка блоков, срок точек, каталог,
// хозяин), стоимость расхода, наблюдение (сводка здоровья, оповещения). Источник — дизайн «Switchboard с нуля» и сверка функций старой системы.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { b64url as b64u, type ArchPoint, type ArchSession, effortsOf, fail, type HostMetrics, type KeyRow, type LedgerEvent, type Model, type ObsRow, type SessionRow, sha256hex, READ_MS } from "@sb/protocol";
import type { Env } from "../env.ts";
import { drop } from "./clock/clock.ts";
import { type Op, records } from "../records.ts";
import { costOf } from "./analytics/analytics.ts";
import { blockKey, erasing, expiries } from "./archive/archive.ts";
import { env, type Stand, stand, fire } from "../../test/stand.ts";
import { serve } from "../index.ts";
import { MIN } from "./obs/obs.ts";

const DAY = 86_400_000;
// стирание блоков в сборке выключено, его код держат эти эталоны
beforeEach(() => void (erasing.on = true));
afterEach(() => void (erasing.on = false));
afterEach(() => vi.useRealTimers());

/* ===== Сервер MCP и вход OAuth ===== */

async function mcp(s: Stand, body: unknown, as: string | null = "kanya1", headers: Record<string, string> = {}) {
  const h: Record<string, string> = { "content-type": "application/json", ...headers };
  if (as) h.authorization = "Bearer " + s.key(as);
  const res = await s.http("/mcp", { method: "POST", headers: h, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: res.headers.get("content-type")?.includes("json") ? ((await res.json()) as any) : null };
}

describe("сервер MCP: внешний клиент", () => {
  it("без пропуска — 401 со ссылкой на метаданные входа; метаданные называют сервер входа, согласие и /token", async () => {
    const s = stand();
    const no = await mcp(s, { jsonrpc: "2.0", id: 1, method: "initialize" }, null);
    expect(no.status).toBe(401);
    expect(no.headers.get("www-authenticate")).toBe('Bearer resource_metadata="https://fleet.test/.well-known/oauth-protected-resource"');
    expect(no.headers.get("access-control-expose-headers")).toContain("www-authenticate");
    // неживой пропуск — то же
    expect((await mcp(s, { jsonrpc: "2.0", id: 1, method: "tools/list" }, "knobody")).headers.get("www-authenticate")).toContain("resource_metadata");
    expect(await (await s.http("/.well-known/oauth-protected-resource")).json()).toEqual({ resource: "https://fleet.test/mcp", authorization_servers: ["https://fleet.test"], bearer_methods_supported: ["header"] });
    expect(await (await s.http("/.well-known/oauth-protected-resource/mcp")).json()).toMatchObject({ resource: "https://fleet.test/mcp" });
    expect(await (await s.http("/.well-known/oauth-authorization-server")).json()).toMatchObject({
      issuer: "https://fleet.test", authorization_endpoint: "https://fleet.test/consent", token_endpoint: "https://fleet.test/token",
      code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true,
    });
  });

  it("/token меняет код согласия на пропуск: приём приглашения с проверочным словом у объекта флота", async () => {
    const s = stand();
    s.state.fleetAnswer = (f) => (f.verifier === "good" ? { type: "reply", id: f.id!, ok: true, result: { key: "home:kid123:" + "x".repeat(20), addr: "claude-ab12~anya@example.com" } } : { type: "reply", id: f.id!, ok: false, error: "bad_invite" });
    const form = (o: Record<string, string>) => s.http("/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });
    const full = { grant_type: "authorization_code", code: `${s.fleet}:kinvite1:${"s".repeat(20)}`, code_verifier: "good", client_id: "https://c.example/c.json", redirect_uri: "https://c.example/cb" };
    const ok = await form(full);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ access_token: "home:kid123:" + "x".repeat(20), token_type: "Bearer" });
    expect(s.seen.fleetCalls.at(-1)).toMatchObject({ who: null, frame: { type: "redeem", invite: full.code, verifier: "good", client: full.client_id, back: full.redirect_uri } });
    const bad = await form({ ...full, code_verifier: "wrong" });
    expect([bad.status, await bad.json()]).toMatchObject([400, { error: "invalid_grant" }]);
    expect(await (await form({ ...full, grant_type: "password" })).json()).toMatchObject({ error: "unsupported_grant_type" });
    expect(await (await form({ grant_type: "authorization_code", code: full.code })).json()).toMatchObject({ error: "invalid_request" });
  });

  it("пачка сообщений — пачка ответов; уведомления ответа не дают; пропуск сверяется один раз", async () => {
    const s = stand();
    let whos = 0;
    const who = s.platform.who;
    s.platform.who = (k, as) => (whos++, who(k, as));
    const r = await mcp(s, [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "ping" },
    ]);
    expect(r.body.map((x: any) => x.id)).toEqual([1, 2, 3]);
    expect(r.body[0].result.protocolVersion).toBe("2025-03-26");
    expect(whos).toBe(1);
    expect((await mcp(s, [{ jsonrpc: "2.0", method: "notifications/initialized" }])).status).toBe(202);
  });

  it("версия протокола: знакомая — как просили, незнакомая — последняя; тело больше 1 МБ — 413; предзапрос браузера — 204", async () => {
    const s = stand();
    const v = async (protocolVersion: string) => (await mcp(s, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion } })).body.result.protocolVersion;
    expect(await v("2024-11-05")).toBe("2024-11-05");
    expect(await v("2099-01-01")).toBe("2025-06-18");
    const big = await mcp(s, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { pad: "x".repeat(1024 * 1024) } }));
    expect(big.status).toBe(413);
    const pre = await s.http("/mcp", { method: "OPTIONS", headers: { origin: "https://claude.ai" } });
    expect([pre.status, pre.headers.get("access-control-allow-origin"), pre.headers.get("access-control-allow-headers")]).toMatchObject([204, "*", expect.stringContaining("authorization")]);
    expect((await mcp(s, { jsonrpc: "2.0", id: 1, method: "ping" })).headers.get("access-control-allow-origin")).toBe("*");
  });

  it("ключи флота — инструменты: список без значений, запись — только админу", async () => {
    const s = stand();
    const names = ((await mcp(s, { jsonrpc: "2.0", id: 1, method: "tools/list" })).body.result.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["keys_list", "keys_set", "fleet_list", "obs_health", "points_list"]));
    expect(names).not.toContain("keys_value");
    const call = (name: string, args: object, as = "kyura1") => mcp(s, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, as);
    expect((await call("keys_set", { name: "deepseek", protocol: "anthropic", value: "sk-secret-1234" }, "kanya1")).body.result.isError).toBe(true);
    expect((await call("keys_set", { name: "deepseek", protocol: "anthropic", value: "sk-secret-1234" })).body.result.isError).toBe(false);
    const text = (await call("keys_list", {}, "kanya1")).body.result.content[0].text as string;
    expect(JSON.parse(text).keys).toMatchObject([{ name: "deepseek", tail: "1234" }]);
    expect(text).not.toContain("sk-secret");
  });
});

/* ===== Ключи флота ===== */

/** Каталог провайдера в сети стенда: что провайдер отдаёт сейчас. */
const catalogNet = (s: Stand, lists: Record<string, () => Response>) => {
  s.state.net = (url) => (Object.entries(lists).find(([base]) => url.startsWith(base))?.[1] ?? (() => new Response("нет", { status: 404 })))();
};

describe("ключи флота: каталог моделей", () => {
  const models = async (s: Stand, name: string, as = "kanya1") => s.ask("keys.models", { name }, as);

  // чьё: дизайн «Проверка всех систем» — адрес Claude — поле аккаунта, как адрес любого ключа флота; без адреса — нынешнее поведение (чьё: код)
  it("адрес Claude — поле аккаунта: каталог спрашивается по нему и машине он отдаётся вместе с токеном; не назван — api.anthropic.com", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-a" });
    s.state.net = () => Response.json({ data: [{ id: "claude-haiku-5-5", max_input_tokens: 200_000 }] });
    await models(s, "claude");
    expect(new URL(s.seen.net.at(-1)!.url).origin).toBe("https://api.anthropic.com");
    expect(((await s.ask("keys.value", { name: "claude/a@example.com" }, "klaptop")).result as { base?: string }).base).toBeUndefined();
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-a", base: "http://127.0.0.1:4100" });
    await models(s, "claude");
    expect(new URL(s.seen.net.at(-1)!.url).origin).toBe("http://127.0.0.1:4100");
    expect((await s.ask("keys.value", { name: "claude/a@example.com" }, "klaptop")).result).toMatchObject({ value: "sk-ant-oat01-a", base: "http://127.0.0.1:4100" });
  });

  // эталоны 1 и 4 дизайна «Усилие у каждого харнеса» — чьё: факт 21 дек. — /v1/models со входом аккаунта: 14 из 14 строк несут capabilities.effort;
  // у Haiku 4.5 effort.supported=false, у Opus 4.5 — low, medium, high
  it("1, 4 · уровни модели Claude — из capabilities.effort в порядке провайдера: Opus 5.5 — пять; Opus 4.5 — три; Haiku 4.5 — уровней нет", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-a" });
    const lv = (...on: string[]) => ({ supported: true, ...Object.fromEntries(["low", "medium", "high", "xhigh", "max"].map((k) => [k, { supported: on.includes(k) }])) });
    s.state.net = () => Response.json({ data: [
      { id: "claude-opus-5-5", capabilities: { effort: lv("low", "medium", "high", "xhigh", "max") } },
      { id: "claude-opus-4-5", capabilities: { effort: lv("low", "medium", "high") } },
      { id: "claude-haiku-4-5", capabilities: { effort: { supported: false, low: { supported: false } } } },
    ] });
    expect((await models(s, "claude")).result).toEqual({ models: [
      { id: "claude-opus-5-5", protocol: "claude", efforts: ["low", "medium", "high", "xhigh", "max"] },
      { id: "claude-opus-4-5", protocol: "claude", efforts: ["low", "medium", "high"] },
      { id: "claude-haiku-4-5", protocol: "claude" },
    ] });
  });

  // чьё: слово владельца 24 дек. 2026 (pmx6r0757-w1339); форма строки — живой ответ api.kimi.ai того же дня
  it("аккаунт Kimi — имя и ключ: адрес служба знает сама; уровни усилия — think_efforts, по умолчанию — как назвал провайдер", async () => {
    const s = stand();
    expect(await s.ask("keys.set", { name: "main", protocol: "kimi", value: "sk-kimi-a" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("«kimi/имя»") });
    expect(await s.ask("keys.set", { name: "kimi/main", protocol: "kimi", value: "sk-kimi-a" })).toMatchObject({ ok: true });
    s.state.net = () => Response.json({ data: [
      { id: "k3.1-pro", display_name: "K3.1 Pro", context_length: 262_144, think_efforts: { support: true, valid_efforts: ["low", "high", "max"], default_effort: "high" } },
      { id: "kimi-for-coding-highspeed", display_name: "K2.7 Code Highspeed", context_length: 262_144 },
    ] });
    expect((await models(s, "kimi")).result).toEqual({ models: [
      { id: "k3.1-pro", name: "K3.1 Pro", window: 262_144, protocol: "kimi", efforts: ["low", "high", "max"], effortDefault: "high" },
      { id: "kimi-for-coding-highspeed", name: "K2.7 Code Highspeed", window: 262_144, protocol: "kimi" },
    ] });
    expect(s.seen.net.at(-1)).toMatchObject({ url: "https://api.kimi.ai/coding/v1/models?limit=1000", init: { headers: { authorization: "Bearer sk-kimi-a" } } });
    expect((await s.ask("keys.value", { name: "kimi/main" }, "klaptop")).result).toEqual({ value: "sk-kimi-a" });
  });

  // эталон: «Каталог Claude по токену аккаунта» — чьё: слово пользователя 15 нояб. — «все доступные в API модели»; факт опыта (15 моделей по токену подписки)
  it("каталог Claude — токеном аккаунта: все модели API с семейством и окном; непринятый токен — следующим аккаунтом", async () => {
    const s = stand();
    expect(await models(s, "claude")).toMatchObject({ ok: false, error: "no_account" });
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-revoked" });
    await s.ask("keys.set", { name: "claude/b@example.com", protocol: "claude", value: "sk-ant-oat01-good" });
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-orca", base: "https://api.orca.example" });
    const listed = [
      { id: "claude-fable-5-2", display_name: "Claude Fable 5.2", max_input_tokens: 1_000_000 }, { id: "claude-opus-4-8", display_name: "Claude Opus 4.8", max_input_tokens: 1_000_000 },
      { id: "claude-sonnet-5-5", display_name: "Claude Sonnet 5.5", max_input_tokens: 500_000 }, { id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5", max_input_tokens: 200_000 },
    ];
    s.state.net = (_url, init) => ((init?.headers as Record<string, string>).authorization === "Bearer sk-ant-oat01-good" ? Response.json({ data: listed, has_more: false }) : new Response("revoked", { status: 401 }));
    expect((await models(s, "claude")).result).toEqual({ models: [
      { id: "claude-fable-5-2", name: "Claude Fable 5.2", window: 1_000_000, protocol: "claude" }, { id: "claude-opus-4-8", name: "Claude Opus 4.8", window: 1_000_000, protocol: "claude" },
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", window: 500_000, protocol: "claude" }, { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", window: 200_000, protocol: "claude" },
    ] });
    const asked = s.seen.net.filter((n) => n.url.includes("/v1/models"));
    expect(asked.map((n) => n.url)).toEqual(["https://api.anthropic.com/v1/models?limit=1000", "https://api.anthropic.com/v1/models?limit=1000"]);
    expect(asked[1]!.init!.headers).toMatchObject({ authorization: "Bearer sk-ant-oat01-good", "anthropic-beta": "oauth-2025-04-20", "anthropic-version": "2023-06-01" });
    // значение токена в ответе не появляется
    expect(JSON.stringify(await models(s, "claude"))).not.toContain("sk-ant");
    // Claude отказал не из-за токена — отказ словом, без перебора
    s.state.net = () => new Response("overloaded", { status: 529 });
    expect(await models(s, "claude")).toMatchObject({ ok: false, error: "catalog_failed", why: expect.stringContaining("529") });
    // чьё: ключ Kimi 24 дек. 2026 (pmx6r0757-w1400) — вместо причины владелец увидел начало чужой веб-страницы
    s.state.net = () => new Response("<!DOCTYPE html>\n<html>Attention Required!</html>", { status: 403 });
    expect((await models(s, "claude")).why).toMatch(/: провайдер ответил 403 страницей, а не каталогом$/);
    s.state.net = () => new Response('{"error":"region is not allowed"}', { status: 403 });
    expect((await models(s, "claude")).why).toMatch(/: провайдер ответил 403: .*region is not allowed/);
    // аккаунт Claude — не провайдер со своим каталогом
    expect(await models(s, "claude/a@example.com")).toMatchObject({ ok: false, error: "no_key" });
    expect(await models(s, "нет")).toMatchObject({ ok: false, error: "no_key" });
  });

  // эталон: «Провайдер убрал модель из своего каталога» — чьё: слово пользователя 15 нояб. — «убрать любой десинк»
  it("каталог провайдера — его ответ на этот запрос: убранная модель пропадает со следующим запросом, копии у службы нет", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-orca-9999", base: "https://api.orca.example/" });
    let listed = [{ id: "qwen-3.5-coder", context_length: 256_000, owned_by: "qwen" }, { id: "glm-5.3", context_length: 200_000 }];
    catalogNet(s, { "https://api.orca.example": () => Response.json({ data: listed }) });
    expect((await models(s, "orca")).result).toEqual({ models: [{ id: "qwen-3.5-coder", window: 256_000, protocol: "anthropic" }, { id: "glm-5.3", window: 200_000, protocol: "anthropic" }] });
    const asked = s.seen.net.at(-1)!;
    expect(asked.url).toBe("https://api.orca.example/v1/models?limit=1000");
    expect(asked.init!.headers).toMatchObject({ "x-api-key": "sk-orca-9999", authorization: "Bearer sk-orca-9999" });
    listed = [{ id: "glm-5.3", context_length: 200_000 }];
    expect((await models(s, "orca")).result).toEqual({ models: [{ id: "glm-5.3", window: 200_000, protocol: "anthropic" }] });
    expect(s.seen.net.filter((n) => n.url.includes("/v1/models"))).toHaveLength(2);
    // адрес провайдера уже назван с версией API — вторая версия в путь не идёт
    await s.ask("keys.set", { name: "oai", protocol: "openai", value: "sk-oai", base: "https://api.oai.example/v1" });
    catalogNet(s, { "https://api.oai.example": () => Response.json({ data: [{ id: "gpt-x" }] }) });
    expect((await models(s, "oai")).result).toEqual({ models: [{ id: "gpt-x", protocol: "openai" }] });
    expect(s.seen.net.at(-1)!.url).toBe("https://api.oai.example/v1/models?limit=1000");
    // провайдер не ответил списком — отказ словом, прежний список не подставляется
    catalogNet(s, { "https://api.orca.example": () => new Response("<html>", { status: 502 }) });
    expect(await models(s, "orca")).toMatchObject({ ok: false, error: "catalog_failed", why: expect.stringContaining("502") });
  });

  // эталон 14 «Свободной смены модели»: провайдер объявляет API своих моделей — чьё: слово пользователя 17 нояб. — «у orcarouter есть и Anthropic, и OpenAI API»; факт: 38 из 227 моделей orcarouter отвечают по Anthropic-адресу
  it("провайдер объявляет API моделей: протокол — Anthropic, если он объявлен, иначе OpenAI; моделей без разговорного API в каталоге нет", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-orca", base: "https://api.orca.example" });
    catalogNet(s, { "https://api.orca.example": () => Response.json({ data: [
      { id: "deepseek/flash", supported_endpoint_types: ["openai", "openai-response", "anthropic"] },
      { id: "grok/grok-4.5", supported_endpoint_types: ["openai", "openai-response"] },
      { id: "deepseek/chat", supported_endpoint_types: ["openai"] },
      { id: "kling/v3", supported_endpoint_types: ["openai-video"] },
      { id: "openai/embed-3", supported_endpoint_types: ["embeddings"] },
      { id: "orca/empty", supported_endpoint_types: [] },
    ] }) });
    expect((await models(s, "orca")).result).toEqual({ models: [{ id: "deepseek/flash", protocol: "anthropic" }, { id: "grok/grok-4.5", protocol: "openai" }, { id: "deepseek/chat", protocol: "openai" }] });
  });

  // эталон 15: провайдер API не объявляет — чьё: слово пользователя 17 нояб. — матрица «Anthropic-протокол, OpenAI-протокол, Claude нейтив аккаунты», muse-адаптер
  it("провайдер API не объявляет: протокол модели — вид ключа", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "oai", protocol: "openai", value: "sk-oai", base: "https://api.oai.example/v1" });
    catalogNet(s, { "https://api.oai.example": () => Response.json({ data: [{ id: "gpt-x", context_length: 400_000 }] }) });
    expect((await models(s, "oai")).result).toEqual({ models: [{ id: "gpt-x", window: 400_000, protocol: "openai" }] });
    // ключ OpenAI-вида спрашивает каталог списком OpenAI: заголовка версии Anthropic в запросе нет
    expect((s.seen.net.at(-1)!.init!.headers as Record<string, string>)["anthropic-version"]).toBeUndefined();
    expect((await s.ask("keys.list", {}, "kanya1")).result).toMatchObject({ keys: [{ name: "oai", protocol: "openai" }] });
    // вид ключа вне списка договора — отказ словом
    expect(await s.ask("keys.set", { name: "x", protocol: "soap", value: "v" })).toMatchObject({ ok: false });
  });
});

describe("ключи флота: свойства и сессии", () => {
  const list = async (s: Stand) => ((await s.ask("keys.list")).result as { keys: KeyRow[] }).keys;

  // чьё: слово пользователя 15 нояб. — «не флудить серверы Anthropic»: окна аккаунта — одни на флот, у службы ключей
  it("машина сообщила окна аккаунта — список ключей отдаёт их; более старое сообщение свежего не затирает; сообщает только машина", async () => {
    const T = 1_794_700_000_000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T);
    const s = stand();
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-good" });
    expect((await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.4, resets: T + 9, at: T }, { name: "seven_day_overage_included", used: 0.2, at: T }] }, "klaptop")).ok).toBe(true);
    expect((await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.3, at: T - 60_000 }] }, "klaptop")).ok).toBe(true);
    expect((await list(s))[0]!.limits).toMatchObject([{ name: "seven_day", used: 0.4, resets: T + 9, at: T }, { name: "seven_day_overage_included", used: 0.2, at: T }]);
    expect((await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.45, at: T + 60_000 }] }, "klaptop")).ok).toBe(true);
    expect((await list(s))[0]!.limits![0]).toMatchObject({ name: "seven_day", used: 0.45, at: T + 60_000 });
    expect(await s.ask("keys.limits", { name: "claude/a@example.com", limits: [] }, "kanya1")).toMatchObject({ ok: false });
    expect(await s.ask("keys.limits", { name: "нет@example.com", limits: [] }, "klaptop")).toMatchObject({ ok: false, error: "not_found" });
  });

  // чьё: слово пользователя 16 нояб. — «я использовал ресет лимитов, а панель его не схватила»: остальные машины сами закрытый аккаунт до его часа не спросят
  it("закрытое окно открылось раньше своего часа — машинам уходит «ключи изменились»; обычные числа и сброс в свой час не рассылаются", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-good" });
    const T = 1_794_700_000_000, HOUR = 3_600_000;
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    const base = told();
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.4, resets: T + 40 * HOUR, at: T }] }, "klaptop");
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 1, resets: T + 40 * HOUR, at: T + 1000 }] }, "klaptop");
    expect(told()).toBe(base);
    // сброс руками: до часа сброса ещё 39 часов, а окно почти пусто
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.02, resets: T + 168 * HOUR, at: T + HOUR }] }, "klaptop");
    expect(told()).toBe(base + 1);
    // окно закрылось и открылось в свой час — машины знают этот час сами
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 1, resets: T + 168 * HOUR, at: T + 2 * HOUR }] }, "klaptop");
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.01, resets: T + 336 * HOUR, at: T + 169 * HOUR }] }, "klaptop");
    expect(told()).toBe(base + 1);
  });

  it("окружение хранится с ключом и названо в списке, значение — только машине; значение при правке свойств не нужно; моделей, соответствия имён, окна, настроек сессии и срока кэша у ключа нет", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-orca-9999", base: "https://api.orca.example", model: "orca/flash", models: { "claude-fable-5-2": "orca/flash" }, window: 128000, settings: { a: 1 }, cache: 10 });
    expect(await list(s)).toEqual([{ name: "orca", protocol: "anthropic", base: "https://api.orca.example", at: expect.any(Number), tail: "9999", sessions: 0 }]);
    // правка свойств без значения: значение прежнее, прежние свойства целы
    expect((await s.ask("keys.set", { name: "orca", protocol: "anthropic", env: { ORCA_REGION: "eu" } })).ok).toBe(true);
    expect(await list(s)).toMatchObject([{ protocol: "anthropic", env: { ORCA_REGION: "eu" } }]);
    expect((await s.ask("keys.value", { name: "orca" }, "klaptop")).result).toEqual({ value: "sk-orca-9999", base: "https://api.orca.example" });
    expect(s.seen.broadcasts.filter((b) => b.frame.what === "keys")).toHaveLength(2);
    expect(await s.ask("keys.set", { name: "new", protocol: "anthropic" })).toMatchObject({ ok: false, error: "not_found" });
  });

  // дизайн «Аккаунты и модели»: аккаунт Claude — ключ флота с протоколом claude; срок токена — год (чьё: код)
  it("аккаунт Claude — ключ с протоколом claude: срок токена — год от записи значения, правка свойств без значения его не двигает", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 10, 15));
    const s = stand();
    const YEAR = 365 * DAY;
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", value: "sk-ant-oat01-aaaa1111" });
    expect(await list(s)).toEqual([{ name: "claude/yuri@example.com", protocol: "claude", at: Date.UTC(2026, 10, 15), tail: "1111", ok: true, limits: [{ name: "seven_day", used: 0, due: expect.any(Number), pace: expect.any(Number) }], channels: { fable: { mode: "auto" }, other: { mode: "auto" } }, expires: Date.UTC(2026, 10, 15) + YEAR, sessions: 0 }]);
    vi.setSystemTime(Date.UTC(2026, 10, 20));
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", env: { X: "1" } });
    expect(await list(s)).toMatchObject([{ expires: Date.UTC(2026, 10, 15) + YEAR, tail: "1111" }]);
    // новый токен — новый год
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", value: "sk-ant-oat01-bbbb2222" });
    expect(await list(s)).toMatchObject([{ expires: Date.UTC(2026, 10, 20) + YEAR, tail: "2222" }]);
    // имя claude в документе сессии значит «аккаунты Claude флота»: ключ так не назвать
    expect(await s.ask("keys.set", { name: "claude", protocol: "anthropic", value: "v" })).toMatchObject({ ok: false, error: "bad_input" });
  });

  // слово пользователя 22 нояб.: выключить аккаунт Claude или приоритизировать, чтобы быстрее использовать (все модели и Fable); слово пользователя 30 нояб. — два канала, fable и остальные
  it("режимы каналов аккаунта Claude хранятся у ключа и названы только в списке: новый — оба по счёту; смена одного канала не трогает второй, хвост и срок токена; новый токен режимов не сбрасывает; машине с токеном режимы не отдаются", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 10, 15));
    const s = stand();
    const row = async (name: string) => (await list(s)).find((k) => k.name === name)!;
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", value: "sk-ant-oat01-aaaa1111" });
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-orca-9999" });
    const fresh = await row("claude/yuri@example.com");
    expect(fresh.channels).toEqual({ fable: { mode: "auto" }, other: { mode: "auto" } });
    vi.setSystemTime(Date.UTC(2026, 10, 20));
    expect((await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { fable: { mode: "off" } } })).ok).toBe(true);
    expect(await row("claude/yuri@example.com")).toMatchObject({ channels: { fable: { mode: "off" }, other: { mode: "auto" } }, tail: "1111", expires: fresh.expires });
    // назван второй канал — первый прежний
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { other: { mode: "first" } } });
    expect((await row("claude/yuri@example.com")).channels).toEqual({ fable: { mode: "off" }, other: { mode: "first" } });
    // новый токен режимов не сбрасывает
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", value: "sk-ant-oat01-bbbb2222" });
    expect(await row("claude/yuri@example.com")).toMatchObject({ channels: { fable: { mode: "off" }, other: { mode: "first" } }, tail: "2222" });
    // машине — токен, а не настройки аккаунта
    expect((await s.ask("keys.value", { name: "claude/yuri@example.com" }, "klaptop")).result).toEqual({ value: "sk-ant-oat01-bbbb2222" });
    // у ключа провайдера каналов нет
    expect(await row("orca")).not.toHaveProperty("channels");
  });

  // слово пользователя 30 нояб.: режимы канала — выключен, по счёту, первым; слово пользователя 1 дек.: режима, который выжигает окно, больше нет
  it("режим «первым» у канала хранится и отдаётся списком; негодный режим договор не принимает", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", value: "sk-ant-oat01-aaaa1111" });
    expect((await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { fable: { mode: "first" } } })).ok).toBe(true);
    expect((await list(s))[0]!.channels).toEqual({ fable: { mode: "first" }, other: { mode: "auto" } });
    expect(await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { fable: { mode: "last" } } })).toMatchObject({ ok: false });
    expect((await list(s))[0]!.channels!.fable).toEqual({ mode: "first" });
  });

  // слово пользователя 22 нояб.: выключить аккаунт Claude; слово пользователя 30 нояб. — аккаунт выключен, когда выключены оба канала
  it("каталог моделей Claude не спрашивается токеном выключенного аккаунта (оба канала выключены); с одним выключенным каналом — спрашивается; все выключены — отказ словом", async () => {
    const s = stand();
    const off = { fable: { mode: "off" }, other: { mode: "off" } };
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-a", channels: off });
    await s.ask("keys.set", { name: "claude/b@example.com", protocol: "claude", value: "sk-ant-oat01-b", channels: { fable: { mode: "off" } } });
    s.state.net = () => Response.json({ data: [{ id: "claude-haiku-5-5", max_input_tokens: 200_000 }] });
    const asked = () => s.seen.net.filter((n) => n.url.includes("/v1/models")).map((n) => (n.init!.headers as Record<string, string>).authorization);
    expect((await s.ask("keys.models", { name: "claude" }, "kanya1")).ok).toBe(true);
    expect(asked()).toEqual(["Bearer sk-ant-oat01-b"]);
    await s.ask("keys.set", { name: "claude/b@example.com", protocol: "claude", channels: { other: { mode: "off" } } });
    expect(await s.ask("keys.models", { name: "claude" }, "kanya1")).toMatchObject({ ok: false, error: "no_account", why: expect.stringContaining("выключены") });
    expect(asked()).toEqual(["Bearer sk-ant-oat01-b"]);
  });

  // чьё: факт — дев-флот, 22 дек.: каталог начинал с аккаунта, чей вход отмечен непринятым, — 5 922 отказа за сутки
  it("каталог не спрашивается аккаунтом, чей вход отмечен непринятым, пока есть другой; отмечены все — спрашиваются; вход сменили — отметка о нём не говорит", async () => {
    const s = stand(), set = (name: string, value: string) => s.ask("keys.set", { name, protocol: "claude", value }), dead = (name: string, tail: string) => s.ask("keys.limits", { name, limits: [], dead: { tail, why: "revoked" } }, "klaptop");
    await set("claude/a@example.com", "sk-ant-oat01-aaaa");
    await set("claude/b@example.com", "sk-ant-oat01-bbbb");
    s.state.net = () => Response.json({ data: [{ id: "claude-haiku-5-5", max_input_tokens: 200_000 }] });
    const asked = async () => {
      s.seen.net.length = 0;
      expect((await s.ask("keys.models", { name: "claude" }, "kanya1")).ok).toBe(true);
      return s.seen.net.filter((n) => n.url.includes("/v1/models")).map((n) => (n.init!.headers as Record<string, string>).authorization);
    };
    expect(await asked()).toEqual(["Bearer sk-ant-oat01-aaaa"]);
    expect((await dead("claude/a@example.com", "aaaa")).ok).toBe(true);
    expect(await asked()).toEqual(["Bearer sk-ant-oat01-bbbb"]);
    expect((await dead("claude/b@example.com", "bbbb")).ok).toBe(true);
    expect(await asked()).toEqual(["Bearer sk-ant-oat01-aaaa"]);
    await set("claude/b@example.com", "sk-ant-oat01-cccc");
    expect(await asked()).toEqual(["Bearer sk-ant-oat01-cccc"]);
  });

  /** История флота стенда: вставки в ClickHouse перехвачены; down — история отвечает ошибкой. */
  const history = () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    const h = { s, rows: [] as Record<string, any>[], down: false };
    s.state.net = (url, init) => {
      if (h.down) return new Response("down", { status: 503 });
      const q = new URL(url).searchParams.get("query") ?? "";
      if (q.startsWith("INSERT INTO sb2_log")) for (const l of String(init?.body).split("\n")) if (l) h.rows.push(JSON.parse(l));
      return new Response("");
    };
    return h;
  };

  // слово пользователя 22 нояб.: выключить аккаунт Claude или приоритизировать; слово пользователя 30 нояб. — режим у канала; строка истории — чьё: код
  it("смена режима канала — одна строка истории флота: аккаунт, канал, режим словами, кто сменил; тот же режим ещё раз — строки нет; история не ответила — режим всё равно записан", async () => {
    const h = history(), s = h.s;
    const turns = () => h.rows.filter((r) => r.msg === "account.use");
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", value: "sk-ant-oat01-aaaa1111" });
    expect(turns()).toHaveLength(0);
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { fable: { mode: "first" } } });
    expect(turns()).toEqual([expect.objectContaining({ account: "claude/yuri@example.com", kind: "first", text: expect.stringMatching(/Fable: первым · pult~yuri@example\.com/) })]);
    expect(JSON.parse(turns()[0]!.data)).toEqual({ by: "pult~yuri@example.com", channel: "fable" });
    // тот же режим ещё раз и правка без каналов — не смена
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { fable: { mode: "first" } } });
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", env: { X: "1" } });
    expect(turns()).toHaveLength(1);
    // второй канал — своя строка со своим словом
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { other: { mode: "first" } } });
    expect(turns()).toHaveLength(2);
    expect(turns()[1]).toMatchObject({ kind: "first", text: expect.stringContaining("обычные: первым") });
    // история отвечает ошибкой: запись режима не срывается, режим — у ключа
    h.down = true;
    expect((await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { fable: { mode: "off" } } })).ok).toBe(true);
    expect((await list(s))[0]!.channels!.fable!.mode).toBe("off");
  });

  // слово пользователя 30 нояб.: «все сюда» — сессии канала всего флота переходят на этот аккаунт сразу
  it("«все сюда»: у канала записан час нажатия, режим прежний; строка истории «все сюда»; машинам ушло «ключи изменились»", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 10, 30, 12));
    const h = history(), s = h.s;
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", value: "sk-ant-oat01-aaaa1111", channels: { other: { mode: "first" } } });
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    const base = told();
    vi.setSystemTime(Date.UTC(2026, 10, 30, 13));
    expect((await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { other: { pull: true } } })).ok).toBe(true);
    expect((await list(s))[0]!.channels).toEqual({ fable: { mode: "auto" }, other: { mode: "first", pull: Date.UTC(2026, 10, 30, 13) } });
    expect(h.rows.filter((r) => r.msg === "account.use" && r.kind === "pull")).toEqual([expect.objectContaining({ account: "claude/yuri@example.com", text: expect.stringContaining("обычные: все сюда") })]);
    expect(told()).toBe(base + 1);
    // смена режима канала час «все сюда» не стирает
    await s.ask("keys.set", { name: "claude/yuri@example.com", protocol: "claude", channels: { other: { mode: "auto" } } });
    expect((await list(s))[0]!.channels!.other).toEqual({ mode: "auto", pull: Date.UTC(2026, 10, 30, 13) });
  });


  // слово пользователя 1 дек.: история лимитов — расход аккаунта во времени
  it("история лимитов: строка на каждое окно, которое машина назвала новым числом; то же число и более старое сообщение строки не дают", async () => {
    const h = history(), s = h.s;
    await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-good" });
    const T = 1_794_700_000_000;
    const lines = () => h.rows.filter((r) => r.msg === "account.limits");
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.4, resets: T + 9, at: T }, { name: "five_hour", used: 0.1, at: T }] }, "klaptop");
    expect(lines().map((r) => [r.account, r.kind, JSON.parse(r.data)])).toEqual([
      ["claude/a@example.com", "seven_day", { used: 0.4, resets: T + 9, at: T }], ["claude/a@example.com", "five_hour", { used: 0.1, at: T }],
    ]);
    // другая машина сообщила те же числа позже, час сброса дрогнул на три секунды — строк не прибавилось
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.4, resets: T + 3009, at: T + 1000 }, { name: "five_hour", used: 0.1, at: T + 1000 }] }, "klaptop");
    expect(lines()).toHaveLength(2);
    // число недели изменилось — одна новая строка с новым числом
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.5, resets: T + 9, at: T + 2000 }, { name: "five_hour", used: 0.1, at: T + 2000 }] }, "klaptop");
    expect(lines()).toHaveLength(3);
    expect(lines()[2]).toMatchObject({ kind: "seven_day", text: expect.stringContaining("50 %") });
    expect(JSON.parse(lines()[2]!.data)).toEqual({ used: 0.5, resets: T + 9, at: T + 2000 });
    // более старое по времени сообщение с другим числом — строки нет
    await s.ask("keys.limits", { name: "claude/a@example.com", limits: [{ name: "seven_day", used: 0.3, resets: T + 9, at: T + 1500 }] }, "klaptop");
    expect(lines()).toHaveLength(3);
  });

  it("число сессий на ключе — по картине; проба удаления называет сессии и ничего не удаляет", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-orca-9999" });
    const row = (callsign: string, extra: Partial<SessionRow>): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~" }, by: "~yuri@example.com", since: 1, ...extra });
    s.state.sessions = [row("a@laptop", { account: "orca" }), row("b@server", { spec: { name: "b", cwd: "~", key: "orca" } }), row("c@laptop", { spec: { name: "c", cwd: "~", key: "claude" }, account: "claude/yuri@example.com" })];
    expect((await list(s))[0]!.sessions).toBe(2);
    expect((await s.ask("keys.remove", { name: "orca", probe: true })).result).toEqual({ sessions: ["a@laptop", "b@server"] });
    expect(await list(s)).toHaveLength(1);
    expect((await s.ask("keys.remove", { name: "orca" })).ok).toBe(true);
    expect(await list(s)).toHaveLength(0);
  });
});

/* ===== Журнал флота ===== */

// чьё: дев-флот 22 дек. — GitHub и Google молчали 15 с, машина ждёт службы 10: открытие сессии отказало «службы не ответили», того, кто молчит, человек не видел
describe("каталог моделей: провайдер молчит", () => {
  it.each([
    ["claude", "claude/a@example.com", "sk-ant-oat01-x", "Anthropic"],
    ["chatgpt", "chatgpt/a@example.com", "rt-0", "GitHub"],
    ["gemini", "gemini/a@example.com", JSON.stringify({ refresh_token: "rt-0", client_id: "c", client_secret: "s" }), "Google"],
  ])("%s: отказ называет его раньше, чем машина перестаёт ждать службы", async (kind, name, value, who) => {
    const s = stand();
    const login = `h.${b64u(new TextEncoder().encode(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 })))}.x`;
    s.state.net = (url) => (/token$/.test(url) ? Response.json({ access_token: login, refresh_token: "rt-1", expires_in: 3_599 }) : Response.json({ data: [] }));
    expect(await s.ask("keys.set", { name, protocol: kind, value })).toMatchObject({ ok: true });
    let end = (_: Response) => {};
    const asked = s.seen.net.length;
    s.state.net = () => new Promise<Response>((r) => (end = r));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reply = s.ask("keys.models", { name: kind }, "klaptop");
    while (s.seen.net.length === asked) await new Promise((r) => setImmediate(r));
    vi.advanceTimersByTime(READ_MS - 1);
    end(new Response("поздно", { status: 500 }));
    expect(await reply).toMatchObject({ ok: false, error: "catalog_failed", why: `каталог ${kind}: ${who} не ответил за 8 с` });
  });

  // чьё: находка совета prod63 (все трое) — вход собирал работы «после ответа» один раз, и Worker мог уйти раньше строки истории
  it("запрос дожил после отказа: Worker ждёт и строку истории о его исходе", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    expect(await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-x" })).toMatchObject({ ok: true });
    const order: string[] = [];
    const works: Promise<unknown>[] = [];
    let end = (_: Response) => {}, left: Promise<unknown> = Promise.resolve();
    s.state.net = async (url, init) => {
      if (!url.startsWith("https://ch.example")) return new Promise<Response>((r) => (end = r));
      // запись держится, пока вход не кончит ждать работы или не даст понять, что ждёт её
      let free = () => {};
      const patience = new Promise<void>((r) => (free = r));
      void (async () => { for (let i = 0; i < 300; i++) await new Promise((r) => setImmediate(r)); free(); })();
      await Promise.race([left, patience]);
      if (String(init?.body).includes("account.out")) order.push("строка истории");
      return new Response("");
    };
    const asked = s.seen.net.length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reply = serve(new Request("https://fleet.test/call", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + s.key("klaptop") }, body: JSON.stringify({ type: "keys.models", id: "r1", trace: "t1", name: "claude" }) }), s.env, { waitUntil: (p: Promise<unknown>) => void works.push(p), passThroughOnException() {} } as unknown as ExecutionContext, s.deps);
    while (s.seen.net.length === asked) await new Promise((r) => setImmediate(r));
    vi.advanceTimersByTime(READ_MS - 1);
    expect(await (await reply).json()).toMatchObject({ ok: false, error: "catalog_failed" });
    left = Promise.all(works).then(() => order.push("Worker свободен"));
    end(new Response("поздно", { status: 500 }));
    await left;
    expect(order).toEqual(["строка истории", "Worker свободен"]);
  });

  // чьё: находка совета prod63 (Neon) — ответ начался, а тело не дошло: ошибка чтения шла мимо слов отказа
  it("замолчал посреди ответа: отказ каталога со словами о причине", async () => {
    const s = stand();
    expect(await s.ask("keys.set", { name: "claude/a@example.com", protocol: "claude", value: "sk-ant-oat01-x" })).toMatchObject({ ok: true });
    s.state.net = () => new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('{"data":[')), c.error(new Error("срок вышел"))) }));
    expect(await s.ask("keys.models", { name: "claude" }, "klaptop")).toMatchObject({ ok: false, error: "catalog_failed", why: "каталог Claude: claude/a@example.com: срок вышел" });
  });
});

/** Эталоны дизайна «ChatGPT в сессиях флота»: аккаунт ChatGPT — ключ, чей вход служба меняет у OpenAI сама. */
describe("ключи флота: аккаунт ChatGPT", () => {
  const AUTH = "https://auth.openai.com/oauth/token";
  const REPO = "https://raw.githubusercontent.com/openai/codex/main/codex-rs/models-manager/models.json";
  const HOUR = 3_600_000;
  /** Токен доступа со сроком внутри, как у OpenAI. */
  const access = (exp: number, tag: string) => `h.${b64u(new TextEncoder().encode(JSON.stringify({ exp: Math.floor(exp / 1000) })))}.${tag}`;
  const expOf = (ms: number) => Math.floor(ms / 1000) * 1000;
  /** Сервер входа OpenAI на стенде: отвечает на обмен; запросы обмена — в asked. */
  const auth = (s: Stand, answer: (refresh: string) => Response) => {
    s.state.net = (url, init) => (url === AUTH ? answer((JSON.parse(String(init!.body)) as { refresh_token: string }).refresh_token) : new Response("нет", { status: 404 }));
  };
  const asked = (s: Stand) => s.seen.net.filter((n) => n.url === AUTH).map((n) => JSON.parse(String(n.init!.body)) as { refresh_token: string; client_id: string; grant_type: string });
  const value = (s: Stand) => s.ask("keys.value", { name: "chatgpt/gpt@example.com" }, "klaptop");
  // чьё: код — тот же приём, что у аккаунта Antigravity: «адрес ключа назван (флот в коробке) — и обмен, и каталог идут на него»
  it("адрес аккаунта назван не бэкендом OpenAI: вход меняет и каталог отдаёт сервер этого адреса; к OpenAI и его репо не ушло ничего", async () => {
    const s = stand();
    const BOX = "http://127.0.0.1:7001", exp = expOf(Date.now() + 9 * 24 * HOUR);
    s.state.net = (url) => url === `${BOX}/oauth/token` ? Response.json({ access_token: access(exp, "a1"), refresh_token: "rt-1" })
      : url === `${BOX}/codex-models.json` ? Response.json({ models: [{ slug: "gpt-box", visibility: "list", context_window: 272_000 }] })
      : new Response("нет", { status: 404 });
    expect(await s.ask("keys.set", { name: "chatgpt/box@example.com", protocol: "chatgpt", value: "rt-0", base: `${BOX}/backend-api/codex` })).toMatchObject({ ok: true });
    expect((await s.ask("keys.value", { name: "chatgpt/box@example.com" }, "klaptop")).result).toMatchObject({ value: access(exp, "a1"), base: `${BOX}/backend-api/codex` });
    expect((await s.ask("keys.models", { name: "chatgpt" }, "kanya1")).result).toEqual({ models: [{ id: "gpt-box", window: 272_000, protocol: "chatgpt" }] });
    expect(s.seen.net.map((n) => n.url)).toEqual([`${BOX}/oauth/token`, `${BOX}/codex-models.json`]);
  });

  /** Аккаунт записан: вход выдан на столько часов вперёд. */
  async function logged(hours: number) {
    const s = stand();
    const exp = expOf(Date.now() + hours * HOUR);
    auth(s, () => Response.json({ access_token: access(exp, "a1"), refresh_token: "rt-1" }));
    expect(await s.ask("keys.set", { name: "chatgpt/gpt@example.com", protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
    return { s, exp };
  }

  // чьё: находка совета prod62 (Astra) — срок вышел при чтении файла, а отказ говорил о его форме
  it("GitHub замолчал посреди файла каталога: отказ — «не ответил», а не «нет списка моделей»", async () => {
    const { s } = await logged(24);
    s.state.net = (url) => (url === REPO ? new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('{"models":[')), c.error(new Error("срок вышел"))) })) : new Response("нет", { status: 404 }));
    expect(await s.ask("keys.models", { name: "chatgpt" }, "klaptop")).toMatchObject({ ok: false, error: "catalog_failed", why: "каталог chatgpt: GitHub не ответил — срок вышел" });
  });

  // эталон 4 — чьё: слово пользователя 18 нояб. — «как с мюзов»; факт: обмен сразу после входа отвечает 200
  it("4 · вход по refresh-токену: запись ключа меняет его у OpenAI на вход; в списке — хвост токена доступа и адрес бэкенда; OpenAI отказал — ключ не записан", async () => {
    const { s, exp } = await logged(240);
    expect(asked(s)).toEqual([{ client_id: "app_EMoamEEZ73f0CkXaXp7hrann", grant_type: "refresh_token", refresh_token: "rt-0", scope: "openid profile email" }]);
    const list = (await s.ask("keys.list", {}, "kanya1")).result as { keys: KeyRow[] };
    expect(list.keys).toMatchObject([{ name: "chatgpt/gpt@example.com", protocol: "chatgpt", base: "https://chatgpt.com/backend-api/codex", tail: access(exp, "a1").slice(-4) }]);
    // ни один из токенов входа в список не попадает
    expect(JSON.stringify(list)).not.toContain("rt-");
    expect(JSON.stringify(list)).not.toContain(access(exp, "a1"));
    expect(s.sent("host").map((b) => (b.frame as { what?: string }).what)).toEqual(["keys"]);
    auth(s, () => Response.json({ error: { code: "refresh_token_expired", message: "Your refresh token has expired" } }, { status: 401 }));
    expect(await s.ask("keys.set", { name: "chatgpt/gpt2@example.com", protocol: "chatgpt", value: "rt-dead" })).toMatchObject({ ok: false, error: "bad_token", why: expect.stringContaining("refresh_token_expired") });
    expect(await s.ask("keys.value", { name: "chatgpt/gpt2@example.com" }, "klaptop")).toMatchObject({ ok: false, error: "not_found" });
    // ключ другого вида без входа аккаунтом ChatGPT не становится
    await s.ask("keys.set", { name: "oai", protocol: "openai", value: "sk-oai", base: "https://api.oai.example/v1" });
    expect(await s.ask("keys.set", { name: "oai", protocol: "chatgpt" })).toMatchObject({ ok: false, error: "bad_input" });
  });

  // эталон 1 — чьё: факт опыта 18 нояб. — токен доступа живёт 10 дней
  it("1 · свежий токен — без похода в OpenAI: машине — токен доступа и час, когда спросить снова (срок минус сутки)", async () => {
    const { s, exp } = await logged(240);
    for (let i = 0; i < 2; i++) expect((await value(s)).result).toEqual({ value: access(exp, "a1"), base: "https://chatgpt.com/backend-api/codex", until: exp - 24 * HOUR });
    // обмен был один — при записи ключа
    expect(asked(s)).toHaveLength(1);
  });

  // эталон 2 — чьё: слово пользователя 18 нояб. — «своей ротацией»
  it("2 · до срока меньше суток — одно обновление: новый вход записан, отдан новый токен; машинам о нём не рассылается", async () => {
    const { s } = await logged(12);
    const soon = expOf(Date.now() + 12 * HOUR), far = expOf(Date.now() + 240 * HOUR);
    auth(s, (refresh) => (refresh === "rt-1" ? Response.json({ access_token: access(soon, "a2"), refresh_token: "rt-2" }) : Response.json({ access_token: access(far, "a3"), refresh_token: "rt-3" })));
    // и у нового токена до срока меньше суток: машина спросит снова через минуту, а не на каждом вызове
    const t = Date.now(), got = (await value(s)).result as { value: string; until: number };
    expect([got.value, got.until >= t + 60_000, got.until <= Date.now() + 60_000]).toEqual([access(soon, "a2"), true, true]);
    // следующий обмен идёт уже новым refresh-токеном: вход записан
    expect((await value(s)).result).toMatchObject({ value: access(far, "a3"), until: far - 24 * HOUR });
    expect((await value(s)).result).toMatchObject({ value: access(far, "a3") });
    expect(asked(s).map((a) => a.refresh_token)).toEqual(["rt-0", "rt-1", "rt-2"]);
    // «ключи изменились» ушло один раз — при записи ключа человеком
    expect(s.sent("host")).toHaveLength(1);
  });

  // чьё: карточка svca-keys-1 совета 3 дек. — все машины приходят за значением в один час
  it("два запроса значения разом у срока — обмен один: второй ждёт его итога и отдаёт тот же токен", async () => {
    const { s } = await logged(12);
    const far = expOf(Date.now() + 240 * HOUR);
    // долгий токен ChatGPT одноразовый: второй обмен тем же токеном мог бы погубить вход
    let answer!: (r: Response) => void, came!: () => void;
    const arrived = new Promise<void>((ok) => (came = ok));
    s.state.net = (url) => (url === AUTH ? new Promise<Response>((ok) => { answer = ok; came(); }) : new Response("нет", { status: 404 }));
    const first = value(s), second = value(s);
    await arrived;
    answer(Response.json({ access_token: access(far, "a2"), refresh_token: "rt-2" }));
    for (const r of [await first, await second]) expect(r.result).toMatchObject({ value: access(far, "a2"), until: far - 24 * HOUR });
    // в записи — вход этого обмена: следующий запрос отдаёт его без похода в OpenAI
    expect((await value(s)).result).toMatchObject({ value: access(far, "a2") });
    expect(asked(s).map((x) => x.refresh_token)).toEqual(["rt-0", "rt-1"]);
  });

  // эталон 3 — чьё: устав — «ошибки — словами»; правка архитектора: сбой сети — не смерть входа
  it("3 · OpenAI отказал в обновлении — bad_token его словами; сервер входа не ответил или упал — прежний токен, а истёк он — upstream; вход в записях прежний", async () => {
    const { s, exp } = await logged(12);
    auth(s, () => Response.json({ error: { code: "refresh_token_expired", message: "Your refresh token has expired" } }, { status: 401 }));
    expect(await value(s)).toMatchObject({ ok: false, error: "bad_token", why: expect.stringMatching(/вход ChatGPT chatgpt\/gpt@example.com: refresh_token_expired: Your refresh token has expired/) });
    auth(s, () => new Response("upstream", { status: 503 }));
    expect((await value(s)).result).toMatchObject({ value: access(exp, "a1") });
    s.state.net = () => Promise.reject(new Error("connect timeout"));
    expect((await value(s)).result).toMatchObject({ value: access(exp, "a1") });
    const { s: late } = await logged(-1);
    auth(late, () => new Response("upstream", { status: 503 }));
    expect(await value(late)).toMatchObject({ ok: false, error: "upstream", why: expect.stringContaining("503") });
    late.state.net = () => Promise.reject(new Error("connect timeout"));
    // сервер входа не ответил: следующая попытка — через минуту, до неё к нему не ходит никто
    expect(await value(late)).toMatchObject({ ok: false, error: "upstream", why: expect.stringContaining("следующая попытка позже") });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 61_000);
    expect(await value(late)).toMatchObject({ ok: false, error: "upstream", why: expect.stringContaining("connect timeout") });
    // отказ ничего не записал: следующий обмен идёт прежним refresh-токеном
    const far = expOf(Date.now() + 240 * HOUR);
    auth(s, () => Response.json({ access_token: access(far, "a2"), refresh_token: "rt-2" }));
    vi.setSystemTime(Date.now() + 121_000);
    expect((await value(s)).result).toMatchObject({ value: access(far, "a2") });
    expect(asked(s).at(-1)!.refresh_token).toBe("rt-1");
    vi.useRealTimers();
  });

  // эталон 2 дизайна «Усилие у каждого харнеса» — чьё: факт 21 дек. — файл моделей Codex 0.179.0: у gpt-6.3-astra семь уровней, среди них ultra и persistent
  it("2 · уровни модели Codex — supported_reasoning_levels в порядке файла: GPT 6.3 Astra — семь, с ultra и persistent; без списка — уровней нет; уровень по умолчанию — тот, что назвал файл, и только из этих", async () => {
    const { s } = await logged(240);
    const levels = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
    s.state.net = (url) => (url === REPO ? Response.json({ models: [
      { slug: "gpt-6.3-astra", context_window: 272_000, visibility: "list", default_reasoning_level: "low", supported_reasoning_levels: levels.map((effort) => ({ effort, description: effort })) },
      { slug: "gpt-6-luna", context_window: 8000, visibility: "list", default_reasoning_level: "medium" },
      { slug: "gpt-5.5", context_window: 8000, visibility: "list", default_reasoning_level: "ultra", supported_reasoning_levels: [{ effort: "low" }] },
    ] }) : new Response("нет", { status: 404 }));
    expect((await s.ask("keys.models", { name: "chatgpt" }, "kanya1")).result).toEqual({ models: [
      { id: "gpt-6.3-astra", window: 272_000, protocol: "chatgpt", efforts: levels, effortDefault: "low" }, { id: "gpt-6-luna", window: 8000, protocol: "chatgpt" }, { id: "gpt-5.5", window: 8000, protocol: "chatgpt", efforts: ["low"] },
    ] });
  });

  // эталон 7 — чьё: факт опыта 18 нояб. — бэкенд подписки Worker'у отвечает 403, репо OpenAI — 200 без токена
  it("7 · каталог — файл каталога Codex в репо OpenAI, без токена: только модели, видимые в списке, с окном", async () => {
    const { s } = await logged(240);
    s.state.net = (url) => (url === REPO ? Response.json({ models: [
      { slug: "gpt-6.2-sol", display_name: "GPT-6.2-Sol", context_window: 500_000, visibility: "list" },
      { slug: "gpt-6.2-astra", display_name: "gpt-6.2-astra", context_window: 272_000, visibility: "list" },
      { slug: "codex-auto-review", display_name: "Codex Auto Review", context_window: 272_000, visibility: "hide" },
    ] }) : new Response("нет", { status: 404 }));
    expect((await s.ask("keys.models", { name: "chatgpt" }, "kanya1")).result).toEqual({ models: [
      { id: "gpt-6.2-sol", name: "GPT-6.2-Sol", window: 500_000, protocol: "chatgpt" }, { id: "gpt-6.2-astra", window: 272_000, protocol: "chatgpt" },
    ] });
    const got = s.seen.net.at(-1)!;
    expect(got.url).toBe(REPO);
    expect(JSON.stringify(got.init?.headers ?? {})).not.toMatch(/authorization|a1/i);
    s.state.net = () => new Response("нет", { status: 404 });
    expect(await s.ask("keys.models", { name: "chatgpt" }, "kanya1")).toMatchObject({ ok: false, error: "catalog_failed", why: expect.stringContaining("404") });
  });
});

/** Эталоны дизайна «Gemini во флоте»: аккаунт Antigravity — ключ вида gemini, чей вход служба меняет у Google сама; каталог — модели агента Antigravity. */
describe("ключи флота: аккаунт Antigravity", () => {
  const GOOGLE = "https://oauth2.googleapis.com/token";
  const CATALOG = "https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels";
  const MIN = 60_000, LIFE = 3_599;
  /** Вход agy — значение ключа, как его записывает key-gemini. */
  const agy = (refresh: string) => JSON.stringify({ refresh_token: refresh, client_id: "agy-client", client_secret: "agy-secret" });
  const granted = (access: string) => Response.json({ access_token: access, expires_in: LIFE, token_type: "Bearer" });
  /** Google на стенде: обмен отвечает по refresh-токену, каталог — по токену доступа и только клиенту, назвавшему себя agy (факт 2 дек.: иначе 403). */
  const google = (s: Stand, exchange: (refresh: string) => Response, catalog: (auth: string) => Response = () => new Response("нет", { status: 404 })) => {
    s.state.net = (url, init) => url === GOOGLE ? exchange(new URLSearchParams(String(init!.body)).get("refresh_token")!)
      : url !== CATALOG ? new Response("нет", { status: 404 })
      : /antigravity/.test((init!.headers as Record<string, string>)["user-agent"] ?? "") ? catalog((init!.headers as Record<string, string>).authorization ?? "")
      : Response.json({ error: { code: 403, message: "The caller does not have permission", status: "PERMISSION_DENIED" } }, { status: 403 });
  };
  const exchanges = (s: Stand) => s.seen.net.filter((n) => n.url === GOOGLE).map((n) => Object.fromEntries(new URLSearchParams(String(n.init!.body))));
  const names = async (s: Stand) => ((await s.ask("keys.list", {}, "kanya1")).result as { keys: KeyRow[] }).keys.map((k) => k.name);

  // эталон 22 «Вход Google» — чьё: код — так устроен вход ChatGPT; факт 2 дек. — токен доступа Google живёт 60 минут
  it("22 · вход Google: запись меняет вход ровно один раз; негодный вход — bad_token, ключа нет; до срока — без обмена, until = срок − 5 минут; после — один обмен и новый токен", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const T0 = Date.UTC(2026, 11, 2, 12);
    vi.setSystemTime(T0);
    const s = stand();
    let issued = 0;
    google(s, (refresh) => (refresh === "rt-0" ? granted(`ya29.a${++issued}`) : Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 })));
    expect(await s.ask("keys.set", { name: "gemini/g@example.com", protocol: "gemini", value: agy("rt-0") })).toMatchObject({ ok: true });
    expect(exchanges(s)).toEqual([{ client_id: "agy-client", client_secret: "agy-secret", grant_type: "refresh_token", refresh_token: "rt-0" }]);
    // негодный вход: Google отказал — ключ не записан
    expect(await s.ask("keys.set", { name: "gemini/dead@example.com", protocol: "gemini", value: agy("rt-dead") })).toMatchObject({ ok: false, error: "bad_token", why: expect.stringContaining("invalid_grant") });
    expect(await names(s)).toEqual(["gemini/g@example.com"]);
    const before = exchanges(s).length;
    // до срока больше пяти минут — прежний токен, обмена нет
    vi.setSystemTime(T0 + 50 * MIN);
    expect((await s.ask("keys.value", { name: "gemini/g@example.com" }, "klaptop")).result).toEqual({ value: "ya29.a1", until: T0 + LIFE * 1000 - 5 * MIN });
    expect(exchanges(s)).toHaveLength(before);
    // до срока меньше пяти минут — один обмен, новый токен; следующий запрос берёт записанный
    const T1 = T0 + 56 * MIN;
    vi.setSystemTime(T1);
    expect((await s.ask("keys.value", { name: "gemini/g@example.com" }, "klaptop")).result).toEqual({ value: "ya29.a2", until: T1 + LIFE * 1000 - 5 * MIN });
    expect((await s.ask("keys.value", { name: "gemini/g@example.com" }, "klaptop")).result).toMatchObject({ value: "ya29.a2" });
    expect(exchanges(s)).toHaveLength(before + 1);
  });

  // эталон 3 дизайна «Усилие у каждого харнеса» — чьё: факт 21 дек. — groupedModels каталога Antigravity (GroupedModelsEntry, agy 1.5.31):
  // строка уровня — «ключ линии-суффикс»; на дев-флоте 21 строка из 23 с линией
  it("3 · линия Antigravity: Neon Low…XHigh — четыре модели одной линии, уровень — суффикс, main — уровень по умолчанию; строка вне линий — без линии", async () => {
    const s = stand();
    const neon = ["low", "medium", "high", "xhigh"];
    const answer = {
      models: Object.fromEntries([...neon.map((l) => [`gemini-4-neon-${l}`, { displayName: `Gemini 4 Neon (${l})` }]), ["gpt-oss-120b", { displayName: "GPT-OSS 120B" }], ...["low", "high"].map((l) => [`helium-${l}`, { displayName: `Helium (${l})` }])]),
      // список агента называет уровни линии не по порядку (живой каталог 21 дек.: high, xhigh, medium, low) — флот ставит их по порядку линии
      agentModelSorts: [{ groups: [{ modelIds: ["gemini-4-neon-high", "gpt-oss-120b", "gemini-4-neon-xhigh", "gemini-4-neon-medium", "gemini-4-neon-low", "helium-xhigh", "helium-high", "helium-low"] }] }],
      groupedModels: {
        "gemini-4-neon": { displayName: "Gemini 4 Neon", supportedThinkingLevels: neon.map((l) => ({ thinkingSuffix: l, thinkingDisplayName: l })), defaultThinkingSuffix: "high" },
        // уровня по умолчанию линия не назвала (живой каталог 22 дек.: ни одна из шести) — первая её модель в списке агента из тех, что есть в каталоге
        helium: { displayName: "Helium", supportedThinkingLevels: [{ thinkingSuffix: "low" }, { thinkingSuffix: "high" }, { thinkingSuffix: "xhigh" }] },
        // уровень линии, чьей модели в списке нет: строка журнала
        "gemini-4-carbon": { displayName: "Gemini 4 Carbon", supportedThinkingLevels: [{ thinkingSuffix: "low" }], defaultThinkingSuffix: "low" },
      },
    };
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logged.push(a.join(" ")));
    google(s, (refresh) => granted(`tok-${refresh}`), () => Response.json(answer));
    await s.ask("keys.set", { name: "gemini/a@example.com", protocol: "gemini", value: agy("rt-a") });
    const got = ((await s.ask("keys.models", { name: "gemini" }, "kanya1")).result as { models: Model[] }).models;
    expect(got.map((m) => [m.id, m.line])).toEqual([
      ["gemini-4-neon-low", { name: "Gemini 4 Neon", level: "low" }], ["gemini-4-neon-medium", { name: "Gemini 4 Neon", level: "medium" }],
      ["gemini-4-neon-high", { name: "Gemini 4 Neon", level: "high", main: true }], ["gemini-4-neon-xhigh", { name: "Gemini 4 Neon", level: "xhigh" }],
      ["gpt-oss-120b", undefined],
      ["helium-low", { name: "Helium", level: "low" }], ["helium-high", { name: "Helium", level: "high", main: true }],
    ]);
    expect(effortsOf(got, "gemini-4-neon-high")).toEqual(neon.map((level) => ({ level, model: `gemini-4-neon-${level}` })));
    spy.mockRestore();
    // журнал — только о модели линии, которой нет в списке; модель вне линий законна и строки не даёт
    expect(logged.filter((l) => l.includes("agy.unlined")).map((l) => JSON.parse(l).model)).toEqual(["helium-xhigh", "gemini-4-carbon-low"]);
  });

  // эталон «Каталог Antigravity» — чьё: факт 2 дек. — agy показывает 20 моделей агента из agentModelSorts
  it("каталог Antigravity: модели агента в порядке ответа с именем, семейством и окном; непринятый токен — следующим аккаунтом; аккаунтов нет — no_account; по имени аккаунта — no_key", async () => {
    const s = stand();
    expect(await s.ask("keys.models", { name: "gemini" }, "kanya1")).toMatchObject({ ok: false, error: "no_account" });
    const answer = {
      models: {
        "gemini-3-pro": { displayName: "Gemini 3 Pro", maxTokens: 1_048_576, modelProvider: "MODEL_PROVIDER_GOOGLE" },
        "claude-sonnet-4-6": { displayName: "Claude Sonnet 4.6", maxTokens: 200_000, modelProvider: "MODEL_PROVIDER_ANTHROPIC" },
        "chat_20706": { displayName: "Служебная", maxTokens: 32_000, modelProvider: "MODEL_PROVIDER_GOOGLE" },
      },
      agentModelSorts: [{ groups: [{ modelIds: ["claude-sonnet-4-6"] }, { modelIds: ["gemini-3-pro"] }] }],
    };
    google(s, (refresh) => granted(`tok-${refresh}`), (auth) => (auth === "Bearer tok-rt-b" ? Response.json(answer) : new Response("unauthorized", { status: 401 })));
    await s.ask("keys.set", { name: "gemini/a@example.com", protocol: "gemini", value: agy("rt-a") });
    await s.ask("keys.set", { name: "gemini/b@example.com", protocol: "gemini", value: agy("rt-b") });
    expect((await s.ask("keys.models", { name: "gemini" }, "kanya1")).result).toEqual({ models: [
      { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", window: 200_000, protocol: "gemini" },
      { id: "gemini-3-pro", name: "Gemini 3 Pro", window: 1_048_576, protocol: "gemini" },
    ] });
    // первый аккаунт ответил 401 — каталог пришёл токеном второго
    expect(s.seen.net.filter((n) => n.url === CATALOG).map((n) => (n.init!.headers as Record<string, string>).authorization)).toEqual(["Bearer tok-rt-a", "Bearer tok-rt-b"]);
    // чьё: факт — опыт 2 дек. 2026: модели каталога Google отбирает по версии и номеру сборки agy в имени клиента
    expect((s.seen.net.find((n) => n.url === CATALOG)!.init!.headers as Record<string, string>)["user-agent"]).toMatch(/^antigravity\/cli\/\d+\.\d+\.\d+ \(aidev_client; .*\bcl=\d+;/);
    // аккаунт Antigravity — не провайдер со своим каталогом
    expect(await s.ask("keys.models", { name: "gemini/a@example.com" }, "kanya1")).toMatchObject({ ok: false, error: "no_key" });
  });

  // чьё: дизайн «Gemini во флоте» — «вид — это таблица: каналы и их окна»
  it("каналы и окна по виду: у аккаунта Antigravity каналы gemini и 3p; режим одного не трогает другой; канал Claude — bad_input; окна Google приняты и видны в списке; имя gemini занято", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const s = stand();
    google(s, () => granted("ya29.a1"));
    const A = "gemini/g@example.com";
    const row = async () => ((await s.ask("keys.list", {}, "kanya1")).result as { keys: KeyRow[] }).keys.find((k) => k.name === A)!;
    await s.ask("keys.set", { name: A, protocol: "gemini", value: agy("rt-0") });
    expect(await row()).toMatchObject({ protocol: "gemini", channels: { gemini: { mode: "auto" }, "3p": { mode: "auto" } } });
    expect(Object.keys((await row()).channels!).sort()).toEqual(["3p", "gemini"]);
    expect((await s.ask("keys.set", { name: A, protocol: "gemini", channels: { "3p": { mode: "off" } } })).ok).toBe(true);
    expect((await row()).channels).toEqual({ gemini: { mode: "auto" }, "3p": { mode: "off" } });
    // канал чужого вида аккаунту не записывается
    expect(await s.ask("keys.set", { name: A, protocol: "gemini", channels: { fable: { mode: "off" } } })).toMatchObject({ ok: false, error: "bad_input" });
    expect((await row()).channels).toEqual({ gemini: { mode: "auto" }, "3p": { mode: "off" } });
    // окна Google от машины — в списке ключей
    const T = 1_794_700_000_000;
    vi.setSystemTime(T);
    const wins = [{ name: "gemini-weekly", used: 0.2, resets: T + 9, at: T }, { name: "gemini-5h", used: 0.5, at: T }, { name: "3p-weekly", used: 0.7, at: T }, { name: "3p-5h", used: 1, resets: T + 5, at: T }];
    expect((await s.ask("keys.limits", { name: A, limits: wins }, "klaptop")).ok).toBe(true);
    const byName = (l: { name: string }[]) => [...l].sort((x, y) => x.name.localeCompare(y.name));
    expect(byName((await row()).limits!)).toMatchObject(byName(wins));
    // имя gemini в документе сессии значит «аккаунты Antigravity флота»: ключ так не назвать
    expect(await s.ask("keys.set", { name: "gemini", protocol: "anthropic", value: "v" })).toMatchObject({ ok: false, error: "bad_input" });
  });
});

describe("журнал флота: чтение вперёд", () => {
  it("after отдаёт только события новее, от старых к новым", async () => {
    const s = stand();
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [t, what] of [[1000, "a"], [2000, "b"], [3000, "c"]] as const) {
      vi.setSystemTime(t);
      await s.ask("ledger.add", { what }, "klaptop");
    }
    const read = async (f: Record<string, unknown>) => ((await s.ask("ledger.read", f)).result as { events: LedgerEvent[]; cut: boolean });
    expect((await read({})).events.map((e) => e.what)).toEqual(["c", "b", "a"]);
    expect((await read({ after: 1000 })).events.map((e) => e.what)).toEqual(["b", "c"]);
    expect(await read({ after: 3000 })).toEqual({ events: [], cut: false });
    expect(await read({ after: 0, limit: 2 })).toMatchObject({ events: [{ what: "a" }, { what: "b" }], cut: true });
  });
});

/* ===== Архив ===== */

type Put = { sid: string; point: string; lines?: object[]; chunk?: number; callsign?: string; serial?: string };

/** Сохранить точку: память харнеса режется на блоки по chunk знаков; недостающие блоки загружаются. */
async function save(s: Stand, p: Put, as = "klaptop") {
  const machine = s.whos.get(s.key(as))!.addr.slice(1);
  const text = (p.lines ?? [{ type: "user", uuid: p.sid + "-" + p.point, message: { role: "user", content: p.point } }]).map((l) => JSON.stringify(l)).join("\n") + "\n";
  const size = p.chunk ?? 200;
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  const hashes = await Promise.all(parts.map(sha256hex));
  const put = {
    sid: p.sid, callsign: p.callsign ?? "site@" + machine, serial: p.serial ?? "s-00000000-0000-4000-8000-000000000001", point: p.point,
    files: [{ path: `projects/x/${p.sid}.jsonl`, blocks: hashes, size: text.length }],
  };
  const first = (await s.ask("points.put", put, as)).result as { upload: Record<string, string>; done: boolean };
  for (const [i, h] of hashes.entries()) if (first.upload[h]) await s.env.FILES.put(blockKey(s.fleet, machine, h), parts[i]!);
  if (!first.done) expect(await s.ask("points.put", { ...put, commit: true }, as)).toMatchObject({ result: { done: true } });
  return { hashes, machine };
}
const has = async (s: Stand, machine: string, hash: string) => !!(await s.env.FILES.head(blockKey(s.fleet, machine, hash)));
const list = async (s: Stand, f: Record<string, unknown> = {}, as = "kyura1") => (await s.ask("points.list", f, as)).result as { sessions: ArchSession[]; points?: ArchPoint[]; cut: boolean };

describe("архив: уборка блоков", () => {
  it("удалённая точка уносит свои блоки; блок, на который ссылается другая точка, остаётся", async () => {
    const s = stand();
    const shared = { type: "user", uuid: "u0", message: { role: "user", content: "общее начало разговора ".repeat(12) } };
    const a = await save(s, { sid: "s1", point: "p1", lines: [shared] });
    const b = await save(s, { sid: "s1", point: "p2", lines: [shared, { type: "assistant", uuid: "a1", message: { content: "продолжение ".repeat(30) } }] });
    const common = a.hashes.filter((h) => b.hashes.includes(h)), onlyB = b.hashes.filter((h) => !a.hashes.includes(h)), onlyA = a.hashes.filter((h) => !b.hashes.includes(h));
    expect(common.length).toBeGreaterThan(0);
    expect(onlyB.length).toBeGreaterThan(0);
    expect((await s.ask("points.delete", { sid: "s1", point: "p2" })).ok).toBe(true);
    for (const h of onlyB) expect(await has(s, "laptop", h)).toBe(false);
    for (const h of [...common, ...onlyA]) expect(await has(s, "laptop", h)).toBe(true);
    expect((await list(s, { sid: "s1" })).points!.map((p) => p.point)).toEqual(["p1"]);
    // удаление сессии уносит остальное
    expect((await s.ask("points.delete", { sid: "s1" })).ok).toBe(true);
    for (const h of a.hashes) expect(await has(s, "laptop", h)).toBe(false);
    expect((await list(s)).sessions).toHaveLength(0);
  });

  it("у каждой машины свои блоки: удаление сессии одной машины не трогает такую же сессию другой", async () => {
    const s = stand();
    const lines = [{ type: "user", uuid: "u0", message: { role: "user", content: "одинаковый разговор" } }];
    const a = await save(s, { sid: "s1", point: "p1", lines }, "klaptop");
    const b = await save(s, { sid: "s2", point: "p1", lines }, "kolegm");
    expect(a.hashes).toEqual(b.hashes);
    await s.ask("points.delete", { sid: "s1" });
    expect(await has(s, "laptop", a.hashes[0]!)).toBe(false);
    expect(await has(s, "oleg-mac", b.hashes[0]!)).toBe(true);
  });
});

describe("архив: срок точек", () => {
  it("правило: последняя точка — без срока; последняя в неделе — год, последняя в дне — 30 дней, прочие — два дня", () => {
    const d = (day: number, hour: number) => day * DAY + hour * 3600_000;
    // день 0 — четверг: дни 0–3 — одна неделя, день 4 — понедельник следующей
    const until = expiries([{ point: "a", at: d(0, 10) }, { point: "b", at: d(0, 18) }, { point: "c", at: d(3, 9) }, { point: "d", at: d(4, 9) }, { point: "e", at: d(4, 20) }]);
    expect(until.get("a")).toBe(d(0, 0) + 2 * DAY);
    expect(until.get("b")).toBe(d(0, 0) + 30 * DAY);
    expect(until.get("c")).toBe(d(3, 0) + 365 * DAY);
    expect(until.get("d")).toBe(d(4, 0) + 2 * DAY);
    expect(until.get("e")).toBeNull();
  });

  it("новая точка прореживает линию сессии: точка с вышедшим сроком и её блоки убраны, остальные целы, срок виден в списке", async () => {
    const s = stand();
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = 20_000 * DAY;
    const at = async (ms: number, point: string) => {
      vi.setSystemTime(t0 + ms);
      return save(s, { sid: "s1", point, lines: [{ type: "user", uuid: point, message: { role: "user", content: "точка " + point } }] });
    };
    const p1 = await at(10 * 3600_000, "p1");
    const p2 = await at(18 * 3600_000, "p2");
    // прошло пять дней: у p1 срок два дня — вышел; p2 — последняя точка своего дня — живёт
    const p3 = await at(5 * DAY, "p3");
    const pts = (await list(s, { sid: "s1" })).points!;
    expect(pts.map((p) => p.point)).toEqual(["p3", "p2"]);
    expect(pts.find((p) => p.point === "p3")!.until).toBeUndefined();
    expect(pts.find((p) => p.point === "p2")!.until).toBeGreaterThan(t0 + 5 * DAY);
    expect(await has(s, "laptop", p1.hashes[0]!)).toBe(false);
    expect(await has(s, "laptop", p2.hashes[0]!)).toBe(true);
    expect(await has(s, "laptop", p3.hashes[0]!)).toBe(true);
    expect((await list(s)).sessions[0]!.points).toBe(2);
  });
});

describe("архив: каталог и хозяин", () => {
  it("каталог: не старше since, пометка «идёт сейчас», владелец машины", async () => {
    const s = stand();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    await save(s, { sid: "old", point: "p1", callsign: "old@laptop", serial: "s-00000000-0000-4000-8000-000000000002" });
    vi.setSystemTime(2_000_000);
    await save(s, { sid: "mid", point: "p1", callsign: "mid@laptop", serial: "s-00000000-0000-4000-8000-000000000003" });
    vi.setSystemTime(3_000_000);
    await save(s, { sid: "new", point: "p1", callsign: "new@laptop", serial: "s-00000000-0000-4000-8000-000000000004" });
    s.state.sessions = [{ serial: "s-00000000-0000-4000-8000-000000000004", callsign: "new@laptop", state: "busy", spec: { name: "new", cwd: "~" }, by: "~yuri@example.com", since: 1 }, { serial: "s-00000000-0000-4000-8000-000000000002", callsign: "old@laptop", state: "stopped", spec: { name: "old", cwd: "~" }, by: "~yuri@example.com", since: 1 }];
    expect((await list(s)).sessions.map((x) => x.sid)).toEqual(["new", "mid", "old"]);
    expect((await list(s, { since: 2_000_000 })).sessions.map((x) => x.sid)).toEqual(["new", "mid"]);
    const all = (await list(s)).sessions;
    // идёт сейчас — только та, что есть на машине и не остановлена
    expect(all.map((x) => [x.sid, !!x.live])).toEqual([["new", true], ["mid", false], ["old", false]]);
    expect(all[0]!.owner).toBe("~yuri@example.com");
  });

  // чьё: тикет pmx6r0757-w516; факт — на флоте 22 дек. у gemv-2@hz-ex44-2 две записи с разными номерами, у astra@hz-ex44-2 пять записей с одним
  it("точки сессии по её постоянному номеру: все её записи и ни одной чужой с тем же позывным; удаляет хозяин машины; записей нет — не отказ", async () => {
    const s = stand();
    const OWN = "s-00000000-0000-4000-8000-00000000000a", WAS = "s-00000000-0000-4000-8000-00000000000b";
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [n, p] of ([{ sid: "own1", point: "p1", serial: OWN }, { sid: "own2", point: "p2", serial: OWN }, { sid: "was", point: "p3", serial: WAS }] as const).entries()) {
      vi.setSystemTime((n + 1) * 1_000_000);
      await save(s, p);
    }
    const own = await list(s, { serial: OWN });
    expect([own.sessions.map((x) => x.sid), own.points!.map((p) => p.point)]).toEqual([["own2", "own1"], ["p2", "p1"]]);
    expect((await list(s, { serial: OWN, machine: "oleg-mac" })).sessions).toEqual([]);
    for (const bad of [{}, { sid: "own1", serial: OWN }, { serial: OWN, point: "p1" }]) expect(await s.ask("points.delete", bad)).toMatchObject({ ok: false, error: "bad_input" });
    // Аня достаёт до laptop, но машина Юры
    expect(await s.ask("points.delete", { serial: OWN }, "kanya1")).toMatchObject({ ok: false, error: "not_owner" });
    expect((await list(s)).sessions).toHaveLength(3);
    expect((await s.ask("points.delete", { serial: OWN })).ok).toBe(true);
    expect((await list(s)).sessions.map((x) => x.sid)).toEqual(["was"]);
    expect((await s.ask("points.delete", { serial: OWN })).ok).toBe(true);
  });

  it("удаляет хозяин сессии — владелец её машины — и админ; ожидаемая последняя точка сверяется", async () => {
    const s = stand();
    await save(s, { sid: "s1", point: "p1" });
    await save(s, { sid: "s1", point: "p2" });
    // Аня достаёт до laptop, но машина Юры
    expect(await s.ask("points.delete", { sid: "s1" }, "kanya1")).toMatchObject({ ok: false, error: "not_owner" });
    expect(await s.ask("points.delete", { sid: "s1", expect: "p1" })).toMatchObject({ ok: false, error: "changed" });
    expect(await s.ask("points.delete", { sid: "s1", point: "nope" })).toMatchObject({ ok: false, error: "not_found" });
    expect((await s.ask("points.delete", { sid: "s1", expect: "p2" })).ok).toBe(true);
    // владелец своей машины удаляет без прав админа
    await save(s, { sid: "s2", point: "p1" }, "kolegm");
    expect((await s.ask("points.delete", { sid: "s2" }, "koleg1")).ok).toBe(true);
  });
});

/* ===== Расход ===== */

describe("расход: стоимость", () => {
  // чьё: код — «стоимость вызовов модели по таблице цен: берётся самое длинное имя, с которого начинается модель; цены нет — стоимости нет» (analytics.ts, costOf)
  it("цена модели — по самому длинному имени таблицы, с которого начинается модель; модели нет в таблице или таблицы нет — стоимости нет", () => {
    const t = { input: 1_000_000, output: 200_000, cacheRead: 2_000_000, cacheWrite: 0 };
    const table = { "claude-": { input: 1 }, "claude-fable": { input: 5, output: 25, cacheRead: 0.5 } };
    // 1 000 000·5 + 200 000·25 + 2 000 000·0,5 = 11 000 000 на миллион
    expect(costOf(table, "claude-fable-5-2", t)).toBe(11);
    expect(costOf(table, "claude-haiku-5-5", t)).toBe(1);
    expect(costOf(table, "orca/flash", t)).toBeUndefined();
    expect(costOf(null, "claude-fable-5-2", t)).toBeUndefined();
  });

  it("стоимость считается по моделям и складывается по разрезу; модель без цены в стоимость не входит", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    s.state.net = () =>
      Response.json({ data: [
        { k: "2026-11-09", m: "claude-fable-5-2", calls: 2, input: 1_000_000, output: 100_000, cacheRead: 0, cacheWrite: 0 },
        { k: "2026-11-09", m: "orca/flash", calls: 1, input: 500_000, output: 0, cacheRead: 0, cacheWrite: 0 },
        { k: "2026-11-10", m: "orca/flash", calls: 3, input: 100, output: 0, cacheRead: 0, cacheWrite: 0 },
      ] });
    await s.ask("prices.set", { prices: { "claude-fable": { input: 5, output: 25 } } });
    const r = (await s.ask("analytics.query", { by: "day", since: "2026-11-01", until: "2026-11-11" })).result as { rows: { key: string; calls: number; input: number; cost?: number }[] };
    expect(r.rows).toEqual([
      { key: "2026-11-09", calls: 3, input: 1_500_000, output: 100_000, cacheRead: 0, cacheWrite: 0, cost: 7.5 },
      { key: "2026-11-10", calls: 3, input: 100, output: 0, cacheRead: 0, cacheWrite: 0 },
    ]);
  });
});

/* ===== Наблюдение ===== */

async function vapid(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  return JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
}
async function subscribe(s: Stand, as: string, n = 1) {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = b64u(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  await s.ask("reach.subscribe", { endpoint: "https://push.example/sub/" + as + n, p256dh, auth: b64u(crypto.getRandomValues(new Uint8Array(16))) }, as);
}
const pushes = (s: Stand) => s.seen.net.filter((n) => n.url.startsWith("https://push.example/")).map((n) => n.url.split("/").pop());

describe("наблюдение: оповещение о сбоях", () => {
  it("сбой части — одно оповещение админу, даже если он на связи; тот же сбой подряд — молчит; другой сбой — зовёт", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await subscribe(s, "kyura1");
    await subscribe(s, "kanya1");
    s.state.online.add("~yuri@example.com");
    await s.ask("ledger.add", { what: "host.failed", machine: "laptop", text: "второе падение до готовности" }, "klaptop");
    expect(pushes(s)).toEqual(["kyura11"]);
    await s.ask("ledger.add", { what: "host.failed", machine: "laptop", text: "ещё раз" }, "klaptop");
    expect(pushes(s)).toHaveLength(1);
    await s.ask("ledger.add", { what: "keeper.failed", machine: "laptop", text: "самоподмена не удалась" }, "klaptop");
    expect(pushes(s)).toHaveLength(2);
    // сбой любой части машины по договору — не список двух имён: посредник зовёт так же
    await s.ask("ledger.add", { what: "proxy.failed", machine: "laptop", text: "Посредник 12 — порт занят" }, "klaptop");
    expect(pushes(s)).toHaveLength(3);
    expect((await s.ask("ledger.add", { what: "proxy.failed", machine: "laptop" }, "kanya1")).error).toBe("forbidden");
    // обычное событие журнала никого не зовёт: слово с «.failed» не части — тоже
    await s.ask("ledger.add", { what: "host.updated", machine: "laptop" }, "klaptop");
    await s.ask("ledger.add", { what: "session.failed", machine: "laptop" }, "klaptop");
    expect(pushes(s)).toHaveLength(3);
  });

  it("сбой части объявляет только машина и только о себе: человеку — отказ без оповещения, названная соседка не читается", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await subscribe(s, "kyura1");
    const fails = async () => ((await s.ask("ledger.read", { what: "host.failed" })).result as { events: LedgerEvent[] }).events.map((e) => [e.who, e.machine]);
    const human = await s.ask("ledger.add", { what: "host.failed", machine: "laptop", text: "выдумано" }, "kanya1");
    expect(human.error).toBe("forbidden");
    expect(pushes(s)).toEqual([]);
    expect(await fails()).toEqual([]);
    // машина называет соседнюю — в журнале и в сводке здоровья её собственное имя
    expect((await s.ask("ledger.add", { what: "host.failed", machine: "laptop", text: "x" }, "kolegm")).ok).toBe(true);
    expect(await fails()).toEqual([["@oleg-mac", "oleg-mac"]]);
    expect(pushes(s)).toHaveLength(1);
    expect(((await s.ask("obs.health")).result as { failures: LedgerEvent[] }).failures.map((f) => f.machine)).toEqual(["oleg-mac"]);
  });

  it("получатели и выключатель — настройка флота; сбой аналитики после повторов очереди тоже зовёт", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid(), CH_URL: "https://ch.example" } });
    await subscribe(s, "kyura1");
    await subscribe(s, "kanya1");
    await s.ask("alerts.set", { to: ["~anya@example.com"] });
    await s.ask("ledger.add", { what: "host.failed", machine: "server", text: "x" }, "klaptop");
    expect(pushes(s)).toEqual(["kanya11"]);
    await s.ask("alerts.set", { off: true });
    await s.ask("ledger.add", { what: "keeper.failed", machine: "server", text: "x" }, "klaptop");
    expect(pushes(s)).toHaveLength(1);
    await s.ask("alerts.set", {});
  });

});

/* Эталоны дизайна «Расход Cloudflare и список документов», шаг «Строка — только об отказе». Номер эталона — номер теста. */
describe("наблюдение: строка только об отказе", () => {
  /** Записи флота с подслушанными запросами к базе: имя объекта и текст каждого запроса. */
  const spied = (seen: { name: string; sql: string }[]) => {
    const names = new Map<string, string>();
    return {
      idFromName(name: string) {
        const id = env.RECORDS.idFromName(name);
        names.set(id.toString(), name);
        return id;
      },
      get(id: DurableObjectId) {
        const stub = env.RECORDS.get(id), name = names.get(id.toString())!;
        return {
          run: (schema: string[], ops: Op[]) => (seen.push(...ops.map(([sql]) => ({ name, sql }))), stub.run(schema, ops)),
          wake: (n: string, at: number | null) => stub.wake(n, at),
          wipe: () => stub.wipe(),
        };
      },
    } as unknown as Env["RECORDS"];
  };
  const metrics = (at: number): HostMetrics => ({ at, sessions: { idle: 2, busy: 1 }, queue: 1, provider: { n: 10, p50: 800, p95: 2400, failed: 1, retries: 2 }, crashes: 0, resumes: 0 });
  const watch = (s: Stand) => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never });

  // эталон 11 — факт: замер прода 24 нояб. — 1 дек., 24 тыс. прочитанных строк на каждый запрос служб
  it("11 · удачный запрос в базу наблюдения не ходит; число машины — одна запись без чистки и счёта", async () => {
    const seen: { name: string; sql: string }[] = [];
    const s = stand(undefined, { env: { RECORDS: spied(seen) } });
    const obs = () => seen.filter((x) => x.name === `${s.fleet}/obs`).map((x) => x.sql.split(" ")[0]);
    expect((await s.ask("prefs.set", { name: "a", value: 1 })).ok).toBe(true);
    expect((await s.ask("message", { to: "site@laptop", text: "привет" })).ok).toBe(true);
    expect(obs()).toEqual([]);
    expect((await s.ask("obs.metrics", metrics(Date.now()), "klaptop")).ok).toBe(true);
    expect(obs()).toEqual(["INSERT"]);
    await drop(s.env, s.fleet, { id: "obs.watch" });
  });

  /** Сбой: машина на связи, а ответа нет — отказ offline. */
  const broke = (s: Stand) => {
    s.state.answer = (f) => fail(f.id!, "offline", "Host машины laptop ушёл со связи");
    return () => s.ask("message", { to: "site@laptop", text: "нет" });
  };

  // эталон 12 — слово пользователя 1 дек.: «пишет зачем, если всё норм?»; порог по умолчанию — замер прода, здесь он задан настройкой
  it("12 · отказ — строка: что, кто, слово, причина, путь; сбоев набралось — одно оповещение; отказы на просьбу не в счёт", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await subscribe(s, "kyura1");
    await s.ask("alerts.set", { min: 5 });
    const refused = () => s.ask("message", { to: "site@oleg-mac", text: "нет" }, "kanya1");
    const first = await refused();
    const rows = ((await s.ask("obs.recent", {})).result as { rows: ObsRow[] }).rows;
    expect(rows).toMatchObject([{ trace: first.trace, type: "message", from: "pult~anya@example.com", word: "forbidden", why: "до машины oleg-mac вы не достаёте", spans: [{ part: "services" }] }]);
    // чьё: факт 24 дек. 2026 — четыре ложных «много отказов» за сутки: скрипты спрашивали о том, чего нет
    for (let i = 0; i < 6; i++) await refused();
    const broken = broke(s);
    for (let i = 0; i < 4; i++) await broken();
    await refused();
    expect(pushes(s)).toHaveLength(0);
    await broken();
    expect(pushes(s)).toHaveLength(1);
    // та же причина в пределах получаса — молчит
    await broken();
    expect(pushes(s)).toHaveLength(1);
  });

  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.), эталон «оповещения: умолчание сменили — действует новое»:
  // запись с одним адресатом порога не замораживает — его каждый раз берёт служба из своего числа MIN
  it("оповещения: записан только адресат — порог сбоев берётся у службы: до MIN сбоев тихо, на MIN-м — оповещение адресату", async () => {
    const s = stand(undefined, { env: { VAPID_PRIVATE: await vapid() } });
    await subscribe(s, "kyura1");
    await subscribe(s, "kanya1");
    await s.ask("alerts.set", { to: ["~anya@example.com"] });
    const broken = broke(s);
    for (let i = 0; i < MIN - 1; i++) await broken();
    expect(pushes(s)).toHaveLength(0);
    await broken();
    expect(pushes(s)).toEqual(["kanya11"]);
  });

  // эталон 13 — чьё: код (срок хранения — неделя)
  it("13 · минутный срок убирает строки старше недели во всех таблицах наблюдения; свежие остаются", async () => {
    const s = stand();
    const now = Date.now(), old = now - 8 * DAY;
    await s.ask("obs.metrics", metrics(now), "klaptop");
    const db = records(s.env, s.fleet, "obs", []);
    for (const at of [old, now - DAY])
      await db.batch([
        ["INSERT INTO refused (trace, at, type, src, ms) VALUES ('t', ?, 'message', 'a', 1)", at],
        ["INSERT INTO alerts (kind, at) VALUES (?, ?)", "k" + at, at],
        ["INSERT INTO hosts (machine, at, data) VALUES ('server', ?, '{}')", at],
      ]);
    const TABLES = ["refused", "alerts", "hosts"];
    const count = async (where: string) => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await db.first<{ n: number }>(`SELECT count(*) AS n FROM ${t} WHERE ${where}`, now - 7 * DAY))!.n])));
    expect(await count("at < ?")).toEqual({ refused: 1, alerts: 1, hosts: 1 });
    expect(await fire(s.env, s.fleet, watch(s), now + 61_000)).toBe(1);
    expect(await count("at < ?")).toEqual({ refused: 0, alerts: 0, hosts: 0 });
    // свежее на месте: по строке на таблицу, у чисел машин — ещё число laptop, у оповещений — отметка сверки
    expect(await count("at >= ?")).toEqual({ refused: 1, alerts: 2, hosts: 2 });
    await drop(s.env, s.fleet, { id: "obs.watch" });
  });
});

describe("наблюдение: сводка и поиск", () => {
  it("здоровье флота одним ответом: машины, сессии, отказы за час, сбои частей, ошибки с места", async () => {
    const s = stand();
    s.state.sessions = [
      { callsign: "a@laptop", state: "failed", spec: { name: "a", cwd: "~" }, by: "~yuri@example.com", since: 1 },
      { callsign: "b@server", state: "waiting", spec: { name: "b", cwd: "~" }, by: "~yuri@example.com", since: 1 },
      { callsign: "c@oleg-mac", state: "failed", spec: { name: "c", cwd: "~" }, by: "~oleg@example.com", since: 1 },
    ];
    await s.ask("prefs.get", {});
    await s.ask("keys.set", { name: "k", protocol: "p", value: "v" }, "kanya1");
    await s.ask("ledger.add", { what: "host.failed", machine: "laptop", text: "второе падение" }, "klaptop");
    await s.ask("obs.report", { part: "web", level: "error", msg: "экран «Работа» упал", stack: "at Work" }, "kanya1");
    const h = (await s.ask("obs.health")).result as any;
    expect(h.machines).toEqual({ total: 4, online: 3, offline: [{ name: "oleg-mac", since: s.machines[3]!.since }] });
    expect(h.sessions).toEqual({ total: 3, failed: ["a@laptop", "c@oleg-mac"], waiting: 1 });
    expect(h.refused).toBe(1);
    expect(h.failures).toMatchObject([{ what: "host.failed", machine: "laptop", text: "второе падение", who: "@laptop" }]);
    expect(h.reports).toMatchObject([{ part: "web", level: "error", msg: "экран «Работа» упал", who: "pult~anya@example.com" }]);
    // Аня не достаёт до oleg-mac: его машины и сессии в её сводке нет
    const anya = (await s.ask("obs.health", {}, "kanya1")).result as any;
    expect(anya.machines).toMatchObject({ total: 3, online: 3, offline: [] });
    expect(anya.sessions.failed).toEqual(["a@laptop"]);
  });

  it("ошибка с места видна в списке отказов строкой report; поиск по началу имени запроса", async () => {
    const s = stand();
    await s.ask("prefs.get", { scope: "nobody" });
    await s.ask("prefs.set", { scope: "nobody", name: "a", value: 1 });
    await s.ask("ledger.read", { limit: "много" });
    await s.ask("obs.report", { part: "host", level: "warn", msg: "память не свелась" }, "klaptop");
    const recent = async (f: Record<string, unknown>) => ((await s.ask("obs.recent", f)).result as { rows: ObsRow[] }).rows;
    expect((await recent({ name: "prefs." })).map((r) => r.type).sort()).toEqual(["prefs.get", "prefs.set"]);
    expect(await recent({ name: "report" })).toMatchObject([{ type: "report", from: "@laptop", word: "warn", why: "host: память не свелась" }]);
    // в счёте отказов ошибок с места нет: это не запросы
    const stats = (await s.ask("obs.stats", { since: 0, until: Date.now() + 1 })).result as { buckets: { failed: number }[] };
    expect(stats.buckets.reduce((n, b) => n + b.failed, 0)).toBe(3);
  });
});

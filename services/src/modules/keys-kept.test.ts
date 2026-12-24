// Правка ключа меняет названное: вход, который записал обмен, и вид ключа остаются, какими были.
import { describe, expect, it } from "vitest";
import { stand } from "../../test/stand.ts";

const GPT = "chatgpt/gpt@example.com", BASE = "https://provider.example.com/backend-api/codex";
/** Флот с аккаунтом ChatGPT, чей токен пора менять при каждом вопросе; before — что успевает случиться перед записью ключа. */
async function fleet() {
  const hook: { before?: () => Promise<unknown> } = {}, base = stand().env;
  const RECORDS = new Proxy(base.RECORDS, {
    get: (t, k) => (k === "get" ? (id: DurableObjectId) => {
      const stub = base.RECORDS.get(id) as never as { run(...a: unknown[]): Promise<unknown>; wipe(): Promise<void>; wake(...a: unknown[]): Promise<void> };
      return { run: async (schema: unknown, ops: unknown, stop: unknown) => { if (/INTO keys |UPDATE keys SET provider/.test(JSON.stringify(ops))) { const b = hook.before; delete hook.before; await b?.(); } return stub.run(schema, ops, stop); }, wipe: () => stub.wipe(), wake: (...a: unknown[]) => stub.wake(...a) };
    } : ((v) => (typeof v === "function" ? v.bind(t) : v))((t as never as Record<PropertyKey, unknown>)[k])),
  });
  const s = stand(undefined, { env: { RECORDS } });
  let n = 0;
  s.state.net = () => Response.json({ access_token: `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 7200 })).replaceAll("=", "")}.t${++n}`, refresh_token: `rt-${n}` });
  expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: BASE })).toMatchObject({ ok: true });
  const row = async () => ((await s.ask("keys.list")).result as { keys: { name: string; protocol: string; tail: string }[] }).keys.find((k) => k.name === GPT)!;
  const value = async () => (await s.ask("keys.value", { name: GPT }, "klaptop")).result as { value: string };
  return { s, hook, row, value };
}

describe("правка ключа меняет только названное", () => {
  it("режим канала сменён, пока соседний вопрос менял вход: в записи — новый вход, следующий обмен идёт его долгим токеном", async () => {
    const { s, hook, value } = await fleet();
    // долгий токен ChatGPT одноразовый: вернись в запись прежний — аккаунт умер бы на следующем обмене
    hook.before = value;
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", channels: { codex: { mode: "off" } } })).toMatchObject({ ok: true });
    s.seen.net.length = 0;
    await value();
    expect(String(s.seen.net[0]!.init!.body)).toContain('"refresh_token":"rt-2"');
  });

  it("другой вид без значения не записывается: вход аккаунта не становится токеном Claude, ключом провайдера и ключом провайдера компьютеров", async () => {
    const { s, row } = await fleet();
    const kept = async () => { const { protocol, tail } = await row(); return { protocol, tail }; }, was = await kept();
    for (const more of [{ protocol: "claude", keep: true }, { protocol: "openai" }, { protocol: "cloud" }]) expect([more.protocol, await s.ask("keys.set", { name: GPT, ...more })]).toMatchObject([more.protocol, { ok: false, error: "bad_input" }]);
    expect(await kept()).toEqual(was);
    // у ключа провайдера вид API — свойство адреса: он меняется и без значения
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-1", base: "https://orca.example.com" });
    expect(await s.ask("keys.set", { name: "orca", protocol: "openai" })).toMatchObject({ ok: true });
  });
  // чьё: pmx6r0757-w1194, проба code-think 24 дек. — «Провайдер сохранён», а стёртые адрес, настройки и окружение оставались
  it("не названное остаётся как было, названное пустым — снято", async () => {
    const { s } = await fleet(), own = async () => { const k = ((await s.ask("keys.list")).result as { keys: Array<{ name: string; base?: string | null; settings?: object; env?: object; cache?: number }> }).keys.find((x) => x.name === "orca")!; return [k.base ?? null, k.settings, k.env, k.cache]; };
    const full = { base: "https://orca.example.com", settings: { a: 1 }, env: { X: "1" }, cache: 60 };
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-1", ...full });
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", cache: 30 });
    expect(await own()).toEqual([full.base, full.settings, full.env, 30]);
    expect(await s.ask("keys.set", { name: "orca", protocol: "anthropic", base: "", settings: {}, env: {}, cache: 0 })).toMatchObject({ ok: true });
    expect(await own()).toEqual([null, undefined, undefined, undefined]);
    // само значение пустым не снимается: ключ без него не позовёт ни одну модель
    expect(await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "" })).toMatchObject({ ok: false, error: "bad_input" });
  });
});

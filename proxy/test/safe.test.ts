// Сейф проекта через дверь посредника. Чьё: дизайн «Сейф секретов» и тикет pmx6r0757-w1252 — «чужой запрос через дверь посредника — отказ»:
// под пропуском машины службы отдают больше, чем положено сессии, поэтому дверь везёт только запросы сейфа.
import { describe, expect, it } from "vitest";
import { AGY_ENTRY, contract, proxySecret } from "@sb/protocol";
import { PASS } from "../stand/index.ts";
import { answer, call, live, seen } from "./kit.ts";

const value = { type: "secret.value", id: "1", names: ["cf"], run: "curl" };

describe("сейф проекта", () => {
  it("запрос сейфа уходит службам как есть: пропуск — машины, позывной — из снимка, а не со слов команды", async () => {
    const { s, secret } = await live();
    const res = call(s, secret, value, { headers: { "x-sb-as": "boss@laptop" } });
    const q = await seen(s);
    expect([q.req.method, q.req.url, JSON.parse(q.body)]).toEqual(["POST", "/call", value]);
    expect([q.req.headers["x-sb-as"], q.req.headers.authorization]).toEqual(["site@laptop", `Bearer ${PASS}`]);
    await answer(s, 0, '{"type":"reply","id":"1","ok":true,"result":{"secrets":[]}}');
    expect(await (await res).json()).toEqual({ type: "reply", id: "1", ok: true, result: { secrets: [] } });
  });

  it("чужой запрос — отказ кадром reply, до служб не доходит: ни один запрос договора, кроме сейфа, и ни одно тело, которое не кадр", async () => {
    const { s, secret } = await live();
    const foreign = contract.all().filter((d) => d.owner !== "secrets").map((d) => ({ type: d.name, id: "1" }));
    expect(foreign.map((f) => f.type)).toEqual(expect.arrayContaining(["keys.value", "github.token", "notice"]));
    for (const f of [...foreign, { type: "secret.нет", id: "1" }, { names: ["cf"] }, "secret.value"]) {
      const res = await call(s, secret, f);
      expect([res.status, await res.json()], JSON.stringify(f)).toEqual([403, expect.objectContaining({ type: "reply", ok: false, error: "forbidden", why: expect.any(String) })]);
    }
    expect(s.tools.seen).toHaveLength(0);
  });

  it("без секрета живой сессии — отказ: чужой секрет и общий вход харнеса", async () => {
    const { s, host } = await live();
    for (const [given, word] of [["чужой".length + ".x", "unknown_session"], [(await host.call(proxySecret, { who: AGY_ENTRY })).secret, "forbidden"]] as const) {
      expect(await (await call(s, given, value)).json()).toMatchObject({ ok: false, error: word });
    }
    expect(s.tools.seen).toHaveLength(0);
  });

  it("длинное тело — отказ, и память посредника им не занять", async () => {
    const { s, secret } = await live();
    const res = await call(s, secret, { ...value, type: "secret.put", values: { A: "x".repeat(1 << 20) } });
    expect(await res.json()).toMatchObject({ ok: false, error: "too_large" });
    expect(s.tools.seen).toHaveLength(0);
  });
});

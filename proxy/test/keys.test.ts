// Значения ключей флота у посредника. Источник свойств — дизайн «Посредник и ключи» (значения — только в памяти, версия значения — tail)
// и замечание приёмки шага 3а: «вход умер» шлётся с той версией, которой ушёл вызов.
import { describe, expect, it } from "vitest";
import { FakeHost, until } from "../stand/index.ts";
import { A, ask, asked, changed, fleetOf, frames, model, reply, rung, S1, sent, session } from "./kit.ts";

describe("ключи", () => {
  it("отказ старой версии значения не закрывает новую: «вход умер» уходит службе с версией, которой ушёл вызов", async () => {
    const { s, host, secret } = await model([rung(A)], [session(S1, "site@laptop", { project: "site" })]);
    const old = ask(s, secret);
    const flying = await sent(s, 0);
    // ключ аккаунта записали заново, пока вызов старой версией в полёте
    fleetOf(s, [rung(A, {}, { tail: "BBBB" })]);
    await changed(s, host, "keys");
    const fresh = ask(s, secret);
    expect((await reply(s, 1)).req.headers.authorization).toBe(`Bearer tok:${A}:BBBB`);
    await fresh;
    flying.res.writeHead(401, { "content-type": "application/json" }).end('{"type":"error","error":{"type":"authentication_error","message":"invalid bearer token"}}');
    // отказанный вызов доходит сам — новой версией того же аккаунта
    expect((await reply(s, 2)).req.headers.authorization).toBe(`Bearer tok:${A}:BBBB`);
    expect((await old).status).toBe(200);
    expect(asked(s, "keys.limits").at(-1)!.input).toEqual({ name: A, limits: [], dead: { tail: "AAAA", project: "site", why: "invalid bearer token" } });
    // новая версия осталась в памяти: следующий вызов идёт ею, службу о значении никто не спрашивал
    const next = ask(s, secret);
    expect((await reply(s, 3)).req.headers.authorization).toBe(`Bearer tok:${A}:BBBB`);
    expect((await next).status).toBe(200);
    expect(asked(s, "keys.value")).toHaveLength(2);
  });

  it("значение читается у службы один раз и заново — при открытии канала с Host", async () => {
    const { s, host, secret } = await model([rung(A)]);
    for (const n of [0, 1]) {
      const res = ask(s, secret);
      await reply(s, n);
      await res;
    }
    expect(asked(s, "keys.value").map((a) => [a.input.name, a.pass])).toEqual([[A, "home:7:machine-pass-secret"]]);
    host.drop();
    await until(() => host.closed, "канал закрыт");
    await FakeHost.open(s.data);
    await until(() => asked(s, "keys.ladder").length === 2 && asked(s, "rewrite.get").length === 2, "лестница и правила перечитаны");
    const res = ask(s, secret);
    await reply(s, 2);
    await res;
    expect(asked(s, "keys.value")).toHaveLength(2);
  });

  it("значения ключа нет — вызову отказ словом: к провайдеру он не уходит", async () => {
    const { s, host, secret } = await model([], [session(S1, "site@laptop", { pair: { key: "router", model: "glm-5", protocol: "anthropic" } })]);
    const res = await ask(s, secret);
    expect([res.status, ((await res.json()) as { error: { message: string } }).error.message]).toEqual([529, "no_key: router: такого ключа флота нет"]);
    expect(s.provider.seen).toHaveLength(0);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, status: 529, why: "no_key: router: такого ключа флота нет" }]);
  });
});

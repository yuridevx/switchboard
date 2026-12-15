// Статический прокси аккаунта: всё, что посредник шлёт провайдеру токеном аккаунта, идёт через прокси этого аккаунта и никак иначе.
// Источник свойств — слово владельца 15 дек.: «статические прокси ИП (например ипроял для каждого аккаунта)».
// Прокси стенда — поддельный сервер: провайдер стенда говорит по http, и запрос приходит на прокси с полным адресом провайдера.
import { afterEach, describe, expect, it } from "vitest";
import { AGY } from "@sb/protocol";
import { fakeServer, T0, until, type Seen } from "../stand/index.ts";
import { ROUND_MS } from "../src/probe.ts";
import { A, ask, asked, B, by, frames, model, rung, S1, session } from "./kit.ts";

const open: Array<{ close(): void }> = [];
afterEach(() => {
  for (const p of open.splice(0)) p.close();
});
/** Поддельный прокси: адрес с именем и паролем, как его записывает человек. */
async function proxy() {
  const p = await fakeServer();
  open.push(p);
  return { ...p, url: p.base.replace("http://", "http://user:pass@"), host: new URL(p.base).host };
}
/** Запрос номер n, дошедший до прокси. */
const via = (p: { seen: Seen[] }, n = 0): Promise<Seen> => until(() => p.seen[n], `запрос ${n + 1} у прокси`);
const BASIC = `Basic ${Buffer.from("user:pass").toString("base64")}`;

describe("статический прокси аккаунта", () => {
  it("вызов модели аккаунтом с прокси приходит на его прокси — с именем и паролем прокси и токеном аккаунта; напрямую к провайдеру — 0", async () => {
    const { s, secret } = await model([rung(A)]);
    const p = await proxy();
    s.fleet.values[A]!.proxy = p.url;
    const res = ask(s, secret);
    const q = await via(p);
    q.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    expect((await res).status).toBe(200);
    expect([q.req.url, q.req.headers["proxy-authorization"], by(q)]).toEqual([`${s.provider.base}/v1/messages`, BASIC, A]);
    expect(s.provider.seen).toHaveLength(0);
  });

  it("у каждого аккаунта свой прокси: вызовы двух сессий на разных аккаунтах приходят каждый на свой", async () => {
    const S2 = "s-0a1b2c3d-0000-4000-8000-000000000002";
    // второй аккаунт — другого вида: сессия ChatGPT садится только на него
    const { s, secrets } = await model([rung(A), rung(B, {}, { kind: "chatgpt" })], [session(S1, "site@laptop"), session(S2, "gpt@laptop", { pair: { key: "chatgpt", model: "gpt-6.3-astra", protocol: "chatgpt" } })]);
    const pa = await proxy(), pb = await proxy();
    s.fleet.values[A]!.proxy = pa.url;
    s.fleet.values[B]!.proxy = pb.url;
    const one = ask(s, secrets[0]!), two = ask(s, secrets[1]!, { body: JSON.stringify({ model: "gpt-6.3-astra", max_tokens: 8, messages: [{ role: "user", content: "привет" }] }) });
    const qa = await via(pa), qb = await via(pb);
    qa.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    qb.res.writeHead(503, { "content-type": "application/json" }).end('{"error":{"message":"down"}}');
    await Promise.all([one, two]);
    // вызов аккаунта ChatGPT идёт переводом — и тоже через прокси своего аккаунта
    expect([by(qa), qb.req.url, qb.req.headers.authorization]).toEqual([A, `${s.provider.base}/responses`, `Bearer tok:${B}:AAAA`]);
    expect([pa.seen.length, pb.seen.length, s.provider.seen.length]).toEqual([1, 1, 0]);
  });

  it("прокси не отвечает: вызову отказ словами с аккаунтом и адресом прокси без пароля; напрямую к провайдеру — 0", async () => {
    const { s, host, secret } = await model([rung(A)]);
    const p = await proxy();
    p.close();
    s.fleet.values[A]!.proxy = p.url;
    const res = await ask(s, secret);
    const said = ((await res.json()) as { error: { message: string } }).error.message;
    expect(res.status).toBe(502);
    expect(said).toContain(`${A}: через прокси ${p.host}`);
    expect(said).not.toContain("pass");
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(s.provider.seen).toHaveLength(0);
  });

  it("запрос квоты Antigravity идёт через прокси аккаунта: окна уходят службе, напрямую к провайдеру — 0", async () => {
    const G = "g@fleet.test";
    const { s } = await model([rung(G, {}, { kind: "gemini", seenAt: T0 - 1 })], [session(S1, "gem@laptop", { harness: AGY, pair: { key: "gemini", model: "gemini-3-pro", protocol: "gemini" } })]);
    const p = await proxy();
    s.fleet.values[G]!.proxy = p.url;
    await until(() => s.journal.some((l) => l.msg === "ladder.read") && s.journal.some((l) => l.msg === "rules.read"), "лестница и правила прочитаны при открытии канала");
    s.clock.advance(ROUND_MS);
    const q = await via(p);
    q.res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ groups: [{ buckets: [{ bucketId: "gemini-weekly", remainingFraction: 0.75 }] }] }));
    await until(() => asked(s, "keys.limits").length === 1, "окна квоты сообщены");
    expect([q.req.url, q.req.headers["proxy-authorization"], by(q)]).toEqual([`${s.provider.base}/v1internal:retrieveUserQuotaSummary`, BASIC, G]);
    expect(asked(s, "keys.limits")[0]!.input).toMatchObject({ name: G, limits: [{ name: "gemini-weekly", used: 0.25 }] });
    expect(s.provider.seen).toHaveLength(0);
  });
});

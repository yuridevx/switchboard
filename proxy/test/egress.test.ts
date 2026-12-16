// Статический прокси аккаунта: всё, что посредник шлёт провайдеру токеном аккаунта, идёт через прокси этого аккаунта и никак иначе.
// Источник свойств — слово владельца 15 дек.: «статические прокси ИП (например ипроял для каждого аккаунта)».
// Прокси стенда — поддельный сервер SOCKS5 (слово владельца 15 дек.: «прокси сокс5»): он записывает, кто и куда просил соединить, и соединяет
// не с названным адресом, а со своим сервером «за прокси» — так вызов, ушедший через прокси, у провайдера стенда не появляется.
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { AGY, CODEX, CODEX_ENTRY, codexStub, proxySecret } from "@sb/protocol";
import { fakeServer, T0, until, type Seen } from "../stand/index.ts";
import { ROUND_MS } from "../src/probe.ts";
import { A, ask, asked, B, by, frames, model, rung, S1, session } from "./kit.ts";

const open: Array<{ close(): void }> = [];
afterEach(() => {
  for (const p of open.splice(0)) p.close();
});
/** Просьба соединить, дошедшая до прокси: имя и пароль входа, названный адрес. */
type Asked = { user: string; pass: string; to: string };
/** Поддельный прокси SOCKS5: url — адрес с именем и паролем, как его записывает человек; asked — просьбы соединить; seen — запросы за прокси. */
async function proxy() {
  const behind = await fakeServer(), to = new URL(behind.base);
  const asked: Asked[] = [];
  const server = net.createServer((sock) => {
    const take = (n: number) =>
      new Promise<Buffer>((ok) => {
        const read = () => {
          const b = sock.read(n) as Buffer | null;
          if (b) (sock.off("readable", read), ok(b));
        };
        sock.on("readable", read);
        read();
      });
    void (async () => {
      await take((await take(2))[1]!);
      sock.write(Buffer.from([5, 2]));
      const user = (await take((await take(2))[1]!)).toString(), pass = (await take((await take(1))[0]!)).toString();
      sock.write(Buffer.from([1, 0]));
      const name = (await take((await take(5))[4]!)).toString(), port = (await take(2)).readUInt16BE(0);
      asked.push({ user, pass, to: `${name}:${port}` });
      const up = net.connect(Number(to.port), to.hostname, () => (sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])), sock.pipe(up), up.pipe(sock)));
      up.on("error", () => sock.destroy());
      sock.on("error", () => up.destroy());
    })();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  const p = { url: `socks5://user:pass@${host}`, host, asked, seen: behind.seen, close: () => (server.close(), behind.close()) };
  open.push(p);
  return p;
}
/** Запрос номер n, дошедший до сервера за прокси. */
const via = (p: { seen: Seen[] }, n = 0): Promise<Seen> => until(() => p.seen[n], `запрос ${n + 1} за прокси`);
/** Что прокси должен услышать о вызове к провайдеру стенда. */
const hop = (s: { provider: { base: string } }): Asked => ({ user: "user", pass: "pass", to: new URL(s.provider.base).host });

describe("статический прокси аккаунта", () => {
  it("вызов модели аккаунтом с прокси идёт через его прокси SOCKS5 — с именем и паролем прокси, с именем хоста провайдера и токеном аккаунта; напрямую к провайдеру — 0", async () => {
    const { s, secret } = await model([rung(A)]);
    const p = await proxy();
    s.fleet.values[A]!.proxy = p.url;
    const res = ask(s, secret);
    const q = await via(p);
    q.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    expect((await res).status).toBe(200);
    // прокси получает имя хоста провайдера как есть: адрес узнаёт он
    expect([p.asked, q.req.url, by(q)]).toEqual([[hop(s)], "/v1/messages", A]);
    expect(s.provider.seen).toHaveLength(0);
  });

  it("у каждого аккаунта свой прокси: вызовы двух сессий на разных аккаунтах приходят каждый на свой", async () => {
    const S2 = "s-0a1b2c3d-0000-4000-8000-000000000002";
    // второй аккаунт — другого вида: сессия ChatGPT садится только на него
    const { s, host, secrets } = await model([rung(A), rung(B, {}, { kind: "chatgpt" })], [session(S1, "site@laptop"), session(S2, "gpt@laptop", { harness: CODEX, pair: { key: "chatgpt", model: "gpt-6.3-astra", protocol: "chatgpt" } })]);
    const pa = await proxy(), pb = await proxy();
    s.fleet.values[A]!.proxy = pa.url;
    s.fleet.values[B]!.proxy = pb.url;
    // сессию ChatGPT ведёт Codex: её вызов идёт дверью Codex, у процесса — заглушка входа
    const stub = codexStub((await host.call(proxySecret, { who: CODEX_ENTRY })).secret, { exp: 4_000_000_000 });
    const one = ask(s, secrets[0]!), two = fetch(`${s.proxy.door}/codex/${S2}/codex/responses`, { method: "POST", headers: { authorization: `Bearer ${stub}`, "content-type": "application/json" }, body: JSON.stringify({ model: "gpt-6.3-astra", input: [], stream: true }) });
    const qa = await via(pa), qb = await via(pb);
    qa.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    qb.res.writeHead(503, { "content-type": "application/json" }).end('{"error":{"message":"down"}}');
    await Promise.all([one, two]);
    // вызов аккаунта ChatGPT идёт проходом — и тоже через прокси своего аккаунта
    expect([by(qa), qb.req.url, qb.req.headers.authorization]).toEqual([A, "/codex/responses", `Bearer tok:${B}:AAAA`]);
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
    expect([p.asked, q.req.url, by(q)]).toEqual([[hop(s)], "/v1internal:retrieveUserQuotaSummary", G]);
    expect(asked(s, "keys.limits")[0]!.input).toMatchObject({ name: G, limits: [{ name: "gemini-weekly", used: 0.25 }] });
    expect(s.provider.seen).toHaveLength(0);
  });
});

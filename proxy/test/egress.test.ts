// Статический прокси аккаунта: всё, что посредник шлёт провайдеру токеном аккаунта, идёт через прокси этого аккаунта и никак иначе.
// Источник свойств — слово владельца 15 дек.: «статические прокси ИП (например ипроял для каждого аккаунта)».
// Прокси стенда — поддельный сервер SOCKS5 (слово владельца 15 дек.: «прокси сокс5»): он записывает, кто и куда просил соединить, и соединяет
// не с названным адресом, а со своим сервером «за прокси» — так вызов, ушедший через прокси, у провайдера стенда не появляется.
import { readFileSync } from "node:fs";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AGY, FETCH_MS, keysValue, proxyFetch } from "@sb/protocol";
import { fakeServer, signal, T0, until, type Seen } from "../stand/index.ts";
import { ROUND_MS } from "../src/probe.ts";
import { send, textOf } from "../src/upstream.ts";
import { A, ask, asked, B, by, changed, codex, fleetOf, frames, live, model, rung, S1, S2, session } from "./kit.ts";

const open: Array<{ close(): void }> = [];
afterEach(() => {
  for (const p of open.splice(0)) p.close();
});
/** Просьба соединить, дошедшая до прокси: имя и пароль входа, названный адрес. */
type Asked = { user: string; pass: string; to: string };
/** Поддельный прокси SOCKS5: url — адрес с именем и паролем, как его записывает человек; asked — просьбы соединить; seen — запросы за прокси. */
async function proxy(o: { /** соединять с названным адресом, а не со своим сервером «за прокси» */ through?: true } = {}) {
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
      const up = net.connect(o.through ? port : Number(to.port), o.through ? name : to.hostname, () => (sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])), sock.pipe(up), up.pipe(sock)));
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

  // чьё: правило владельца «у каждого аккаунта обязательный свой прокси»; факт пробы 1 янв. 2027 — файл Codex кладёт по адресу и с заголовками из ответа /files
  it("файл Codex идёт в хранилище прокси того же аккаунта: адрес загрузки в ответе — дверь, настоящего входа хранилище не видит", async () => {
    const { s, call, stub } = await codex();
    const p = await proxy();
    s.fleet.values[A]!.proxy = p.url;
    const made = call("/backend-api/files", { method: "POST", body: "{}" });
    (await via(p)).res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ file_id: "file_1", upload_url: "http://store.test/blob?sig=1", upload_headers: { "x-ms-version": "1" } }));
    const file = (await (await made).json()) as { file_id: string; upload_url: string; upload_headers: Record<string, string> };
    expect([file.file_id, file.upload_url.startsWith(`${s.proxy.door}/codex/${S1}/backend-api/upload/`)]).toEqual(["file_1", true]);
    const bytes = "0123456789abcdef".repeat(75_000);
    const put = fetch(file.upload_url, { method: "PUT", headers: { ...file.upload_headers, "x-ms-blob-type": "BlockBlob" }, body: bytes });
    const q = await via(p, 1);
    q.res.writeHead(201).end();
    expect((await put).status).toBe(201);
    expect([p.asked.map((a) => a.to).at(-1), q.req.method, q.req.url, q.req.headers["content-length"], q.req.headers["x-ms-version"], q.req.headers["x-ms-blob-type"]]).toEqual(["store.test:80", "PUT", "/blob?sig=1", String(Buffer.byteLength(bytes)), "1", "BlockBlob"]);
    expect([q.body === bytes, q.req.headers.authorization, JSON.stringify(q.req.headers).includes(stub)]).toEqual([true, undefined, false]);
    // без входа двери адрес загрузки не открыт; через пять минут забыт
    expect((await fetch(file.upload_url, { method: "PUT", body: "x" })).status).toBe(403);
    s.clock.advance(300_000);
    expect((await fetch(file.upload_url, { method: "PUT", headers: file.upload_headers, body: "x" })).status).toBe(403);
    expect([p.seen.length, s.provider.seen.length]).toEqual([2, 0]);
  });

  it("у каждого аккаунта свой прокси: вызовы двух сессий на разных аккаунтах приходят каждый на свой", async () => {
    // вторая сессия — на аккаунте другого пула
    const { s, host, secrets } = await model([rung(A), rung(B)], [session(S1, "site@laptop"), session(S2, "night@laptop", { project: "night" })]);
    fleetOf(s, [rung(A), rung(B)], [{ project: "site", pools: ["day"] }, { project: "night", pools: ["night"] }], [{ name: "day", accounts: [A] }, { name: "night", accounts: [B] }]);
    await changed(s, host, "keys");
    const pa = await proxy(), pb = await proxy();
    s.fleet.values[A]!.proxy = pa.url;
    s.fleet.values[B]!.proxy = pb.url;
    const one = ask(s, secrets[0]!), two = ask(s, secrets[1]!);
    const qa = await via(pa), qb = await via(pb);
    qa.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    qb.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    await Promise.all([one, two]);
    expect([by(qa), by(qb)]).toEqual([A, B]);
    expect([pa.seen.length, pb.seen.length, s.provider.seen.length]).toEqual([1, 1, 0]);
  });

  // чьё: стоп совета о выкладке прокси на прод (16 дек.) — отказ прокси не должен оставлять сессию на сломанном аккаунте
  it("прокси аккаунта не отвечает: тот же вызов уходит на следующий аккаунт через его прокси; причина — строкой журнала с аккаунтом и адресом прокси без пароля; напрямую — 0", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    const dead = await proxy(), live = await proxy();
    dead.close();
    // сессия садится на B (верх лестницы): его прокси не отвечает
    s.fleet.values[B]!.proxy = dead.url;
    s.fleet.values[A]!.proxy = live.url;
    const res = ask(s, secret);
    const q = await via(live);
    q.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    expect([(await res).status, by(q)]).toEqual([200, A]);
    const line = s.journal.filter((l) => l.msg === "account.proxy");
    expect(line).toMatchObject([{ level: "error", account: B }]);
    expect(String(line[0]!.why)).toContain(`${B}: через прокси ${dead.host}`);
    expect(JSON.stringify(line)).not.toContain("pass");
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ account: A, status: 200 }]);
    expect(s.provider.seen).toHaveLength(0);
    // чьё: находка совета о сборке 105 — место сессии снято со сломанного аккаунта: следующий ход идёт сразу на ответивший, в сломанный
    // прокси больше не ходит
    expect(s.journal.filter((l) => l.msg === "account.left")).toMatchObject([{ account: B }]);
    const next = ask(s, secret);
    const q2 = await via(live, 1);
    q2.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    expect([(await next).status, by(q2), s.journal.filter((l) => l.msg === "account.proxy").length]).toEqual([200, A, 1]);
  });

  // чьё: находка совета о сборке 105 и устав — операция останавливается вместе с вызовом: снятый вызов не ждёт срока рукопожатия
  it("вызов снят посреди рукопожатия с молчащим прокси: соединение с прокси закрыто сразу, вызов кончен отказом", async () => {
    let closed = false, met = false;
    const silent = net.createServer((sock) => {
      met = true;
      sock.on("error", () => {});
      sock.on("close", () => ((closed = true), signal()));
      // поток читается: без этого сервер не увидит, что клиент закрыл соединение
      sock.resume();
      signal();
    });
    await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
    open.push({ close: () => silent.close() });
    const ac = new AbortController();
    const call = send("http://provider.test/v1/messages", { method: "POST", headers: {}, body: Buffer.from("{}"), signal: ac.signal, proxy: `socks5://user:pass@127.0.0.1:${(silent.address() as net.AddressInfo).port}` }).then(() => "ответ", (e: Error) => e.message);
    await until(() => met, "прокси принял соединение");
    ac.abort();
    await until(() => closed, "соединение с прокси закрыто");
    expect(await call).not.toBe("ответ");
  });

  it("прокси единственного аккаунта не отвечает: отказ словами — годных аккаунтов нет и почему: аккаунт и адрес прокси без пароля; напрямую — 0", async () => {
    const { s, host, secret } = await model([rung(A)]);
    const p = await proxy();
    p.close();
    s.fleet.values[A]!.proxy = p.url;
    const res = await ask(s, secret);
    const said = ((await res.json()) as { error: { message: string } }).error.message;
    expect(res.status).toBe(429);
    expect(said).toContain(`${A}: через прокси ${p.host}`);
    expect(said).not.toContain("pass");
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(s.provider.seen).toHaveLength(0);
  });

  // чьё: стоп совета (16 дек.) — у настоящего провайдера вызов идёт по TLS поверх SOCKS5: этот путь не исполнял ни один тест
  it("вызов по https через SOCKS5-прокси: TLS до провайдера встаёт поверх туннеля, имя хоста уходит прокси; второй запрос идёт по тому же соединению", async () => {
    const dir = fileURLToPath(new URL("./tls/", import.meta.url));
    const cert = readFileSync(dir + "cert.pem", "utf8");
    // свой удостоверяющий сертификат стенда — к доверенным этого процесса
    tls.setDefaultCACertificates([...tls.getCACertificates("default"), cert]);
    const seen: string[] = [];
    const server = https.createServer({ key: readFileSync(dir + "key.pem"), cert }, (req, res) => (seen.push(`${req.method} ${req.url} ${req.headers.authorization}`), res.end("за TLS")));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    open.push({ close: () => (server.closeAllConnections(), server.close()) });
    const p = await proxy({ through: true }), port = (server.address() as net.AddressInfo).port;
    const call = async () => {
      const up = await send(`https://localhost:${port}/v1/messages`, { method: "POST", headers: { authorization: "Bearer tok" }, body: Buffer.from("{}"), signal: new AbortController().signal, proxy: p.url });
      return [up.status, await textOf(up)];
    };
    expect([await call(), await call()]).toEqual([[200, "за TLS"], [200, "за TLS"]]);
    expect(seen).toEqual(["POST /v1/messages Bearer tok", "POST /v1/messages Bearer tok"]);
    // одна просьба соединить на два запроса: имя хоста — как в адресе, не разрешённое машиной
    expect(p.asked).toEqual([{ user: "user", pass: "pass", to: `localhost:${port}` }]);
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

// чьё: слово владельца 22 дек. — вход аккаунта с прокси обновляет машина флота; дизайн «Токен и каталоги — через прокси аккаунта», секция
// «Через прокси ходит машина по просьбе службы; обхода нет»
describe("просьба службы ключей сходить к провайдеру через прокси аккаунта", () => {
  const LONG = "refresh_token=long-secret";
  const to = (s: { provider: { base: string } }, proxy: string, path = "/oauth/token") => ({ url: s.provider.base + path, method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: LONG, proxy });

  it("запрос уходит через прокси как просили; ответ провайдера с любым статусом — итог просьбы; напрямую — 0; долгого токена и пароля прокси в журнале нет", async () => {
    const { s, host } = await live();
    const p = await proxy();
    const got = host.call(proxyFetch, to(s, p.url));
    const q = await via(p);
    q.res.writeHead(400, { "content-type": "application/json" }).end('{"error":"invalid_grant"}');
    expect(await got).toEqual({ status: 400, body: '{"error":"invalid_grant"}' });
    expect([q.req.method, q.req.url, q.req.headers["content-type"], q.body, p.asked]).toEqual(["POST", "/oauth/token", "application/x-www-form-urlencoded", LONG, [hop(s)]]);
    expect(s.provider.seen).toHaveLength(0);
    expect(JSON.stringify(s.journal)).not.toMatch(/long-secret|user:pass/);
  });

  it("прокси не отвечает, провайдер молчит, адрес без защиты не на этом компьютере — отказ словами с адресом прокси без имени и пароля; напрямую — 0", async () => {
    const { s, host } = await live();
    const p = await proxy();
    const no = (i: ReturnType<typeof to>) => host.call(proxyFetch, i).then(() => "ответ", (e: Error) => e.message);
    const silent = no(to(s, p.url));
    await via(p);
    s.clock.advance(FETCH_MS);
    expect(await silent).toBe(`upstream: через прокси ${p.host}: провайдер ${new URL(s.provider.base).host} не ответил за 8 с`);
    expect(await no({ ...to(s, p.url), url: "http://provider.example.com/token" })).toBe(`bad_input: через прокси ${p.host}: адрес провайдера provider.example.com — без защиты: запрос не отправлен`);
    p.close();
    const dead = await no(to(s, p.url));
    expect(dead).toMatch(new RegExp(`^upstream: через прокси ${p.host}: .*ECONNREFUSED`));
    expect(dead).not.toMatch(/user:pass|long-secret/);
    expect(s.provider.seen).toHaveLength(0);
  });

  // чьё: слепой архитектор 22 дек. — посредник ждёт у службы значение ключа, служба за ним просит того же посредника
  it("круг не запирается: вызов модели ждёт значение ключа, служба тем временем просит этот же посредник сходить за ним — вызов доходит", async () => {
    const { s, host, secret } = await model([rung(A)]);
    const p = await proxy();
    s.fleet.hold.add(keysValue.name);
    const res = ask(s, secret);
    const wanted = await until(() => asked(s, keysValue.name)[0], "посредник спросил значение ключа");
    const got = host.call(proxyFetch, to(s, p.url));
    (await via(p)).res.writeHead(200, { "content-type": "application/json" }).end('{"access_token":"new"}');
    expect(await got).toEqual({ status: 200, body: '{"access_token":"new"}' });
    wanted.reply();
    const q = await until(() => s.provider.seen[0], "вызов модели у провайдера");
    q.res.writeHead(200, { "content-type": "application/json" }).end('{"type":"message"}');
    expect((await res).status).toBe(200);
  });

  // чьё: устав — штатная остановка доводит текущее; долгий токен ChatGPT одноразовый: ответ сервера входа терять нельзя
  it("остановка посредника доводит начатую просьбу: ответ провайдера уходит Host до закрытия канала", async () => {
    const { s, host } = await live();
    const p = await proxy();
    const got = host.call(proxyFetch, to(s, p.url));
    const q = await via(p);
    const stopped = s.proxy.stop("SIGTERM");
    q.res.writeHead(200, { "content-type": "application/json" }).end('{"access_token":"new"}');
    expect(await got).toEqual({ status: 200, body: '{"access_token":"new"}' });
    await stopped;
    await until(() => host.closed, "канал закрыт");
  });
});

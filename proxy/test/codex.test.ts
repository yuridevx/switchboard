// Дверь Codex: сессии харнеса Codex ходят к подписке ChatGPT сами, в своей форме (OpenAI Responses API), — посредник ведёт их вызовы проходом
// и ставит настоящий токен аккаунта вместо заглушки входа процесса. Источник свойств — дизайн «Паритет харнесов» (слово владельца 15 дек.:
// «делай парити всех кодекса антигравити и клауди») и проба Codex 0.177.4 того же дня: что шлёт Codex и как ведёт себя на отказах.
import http from "node:http";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { AGY_ENTRY, proxySecret } from "@sb/protocol";
import { T0, until } from "../stand/index.ts";
import { A, asked, B, changed, codex, frames, GPT, gpt, reply, S1, sent, TALK, token } from "./kit.ts";

describe("дверь Codex", () => {
  it("вызов модели уходит в бэкенд подписки проходом: настоящий токен и номер его аккаунта вместо заглушки, тело распаковано; окна лимита из ответа — службе", async () => {
    const { s, host, stub, talk } = await codex();
    const resets = T0 / 1000 + 3600;
    const res = talk();
    const q = await reply(s, 0, 200, { "content-type": "text/event-stream", "x-codex-primary-used-percent": "42", "x-codex-primary-window-minutes": "300", "x-codex-primary-reset-at": String(resets) }, "event: response.completed\ndata: {}\n\n");
    expect([(await res).status, await (await res).text()]).toEqual([200, "event: response.completed\ndata: {}\n\n"]);
    expect([q.req.method, q.req.url, q.req.headers.authorization, q.req.headers["chatgpt-account-id"], q.req.headers["session-id"], q.req.headers["content-encoding"]])
      .toEqual(["POST", "/backend-api/codex/responses", `Bearer ${token(`acc-${A}`)}`, `acc-${A}`, "th-1", undefined]);
    expect(JSON.stringify(q.req.headers)).not.toContain(stub);
    expect(JSON.parse(q.body)).toEqual(TALK);
    // перевода нет: ответ провайдера — Codex как есть; итог вызова называет аккаунт и модель
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: A, status: 200, model: GPT }]);
    await until(() => asked(s, "keys.limits").length, "окна аккаунта сообщены службе");
    expect(asked(s, "keys.limits")[0]!.input).toMatchObject({ name: A, limits: [{ name: "codex-5h", used: 0.42, resets: resets * 1000 }] });
  });

  it("служебные запросы Codex идут тем же входом от корня бэкенда; смену протокола дверь не ведёт — 426, и Codex идёт обычным запросом", async () => {
    const { s, call, stub } = await codex();
    // адрес бэкенда у Codex — с сегментом backend-api: с ним он зовёт пути wham/…; дверь сегмент снимает
    const res = call("/backend-api/wham/usage");
    const q = await reply(s, 0, 200, {}, '{"plan_type":"pro"}');
    expect([(await res).status, q.req.method, q.req.url, q.req.headers.authorization, q.req.headers["chatgpt-account-id"]]).toEqual([200, "GET", "/backend-api/wham/usage", `Bearer ${token(`acc-${A}`)}`, `acc-${A}`]);
    const door = new URL(s.proxy.door);
    const status = await new Promise<number>((done, fail) => {
      const req = http.request({ host: door.hostname, port: door.port, path: `/codex/${S1}/codex/responses`, headers: { connection: "Upgrade", upgrade: "websocket", authorization: `Bearer ${stub}` } }, (r) => (r.resume(), done(r.statusCode ?? 0)));
      req.on("upgrade", (r) => done(r.statusCode ?? 0));
      req.on("error", fail);
      req.end();
    });
    expect(status).toBe(426);
    expect(s.provider.seen).toHaveLength(1);
  });

  // чьё: поручение vizmem-lead 1 янв. 2027 — сессия видит из приложений учётки только видео, новое приложение закрыто само; что шлёт Codex — проба того же дня
  it("приложения учётки: проходят знакомство, список, видео и загрузка файла; прочее — отказ словами, до провайдера не доходит", async () => {
    const { s, call } = await codex();
    const rpc = (method: string, name?: string) => call("/backend-api/ps/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: name ? { name } : {} }) });
    const open = [() => rpc("initialize"), () => rpc("notifications/initialized"), () => rpc("notifications/cancelled"), () => rpc("tools/list"), () => rpc("tools/call", "video_understanding.video_view"), () => call("/backend-api/files", { method: "POST", body: "{}" }), () => call("/backend-api/files/file_1-a/uploaded", { method: "POST", body: "{}" })];
    for (const [i, go] of open.entries()) {
      const res = go();
      await reply(s, i, 200, {}, '{"upload_url":"http://store.test/b"}');
      expect((await res).status).toBe(200);
    }
    const shut = [rpc("tools/call", "brandnew.read_mail"), rpc("tools/call"), rpc("resources/list"), rpc("resources/read"), rpc("prompts/list"), call("/backend-api/ps/mcp"), call("/backend-api/ps/mcp", { method: "DELETE" }), call("/backend-api/files"), call("/backend-api/files/file_1-a/uploaded"), call("/backend-api/upload/чужая"), call("/backend-api/ps/mcp/"), call("/backend-api/wham/apps"), call("/backend-api/conversations"), call("/backend-api/codex/%2e%2e/conversations"), call("/backend-api/codex/..%2fconversations")];
    for (const res of await Promise.all(shut)) expect([res.status, ((await res.json()) as { error: { type: string } }).error.type]).toEqual([403, "forbidden"]);
    expect(((await (await rpc("tools/call", "brandnew.read_mail")).json()) as { error: { message: string } }).error.message).toContain("только видео: tools/call brandnew.read_mail");
    expect(s.provider.seen).toHaveLength(open.length);
  });

  // чьё: решение vizmem-lead 1 янв. 2027; факт пробы — срок Codex 30 с, на 503 он повторяет знакомство, на 403 сразу начинает ход без приложений
  it("сервер приложений молчит: через 3 с дверь отказывает сама, запрос к нему снят; вызов видео ждёт сколько нужно", async () => {
    const { s, call } = await codex([gpt(A), gpt(B)]);
    const rpc = (method: string, name?: string) => call("/backend-api/ps/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { name } }) });
    const res = rpc("initialize");
    const q = await sent(s, 0);
    await until(() => s.clock.pending().includes(3000), "срок поставлен");
    s.clock.advance(3000);
    expect([(await res).status, ((await (await res).json()) as { error: { message: string } }).error.message]).toEqual([403, expect.stringContaining("нет ответа за 3 с")]);
    await until(() => q.res.destroyed || q.req.destroyed, "запрос снят");
    const view = rpc("tools/call", "video_understanding.video_view");
    await sent(s, 1);
    expect(s.clock.pending()).not.toContain(3000);
    await reply(s, 1, 200, {}, "{}");
    expect((await view).status).toBe(200);
    expect(s.provider.seen).toHaveLength(2);
  });

  const CALL = (method: string, name?: string) => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: name ? { name } : {} });
  const PLACES = { знакомство: ["ps/mcp", CALL("initialize")], видео: ["ps/mcp", CALL("tools/call", "video_understanding.video_view")], файл: ["files", "{}"], загружен: ["files/file_1/uploaded", "{}"] } as const;

  // чьё: совет о видео 1 янв. 2027, стоп 1 — «нужно право на приложения» сервера видео гасило аккаунты ChatGPT всему флоту
  it.each(Object.entries(PLACES).flatMap(([place, [path, body]]) => [401, 429].map((status) => ({ place, path, body, status }))))("$place отвечает $status: аккаунт цел, запрос один и отказ с причиной у Codex, вызов модели идёт тем же аккаунтом", async ({ path, body, status }) => {
    const { s, host, call, talk } = await codex([gpt(A), gpt(B)]);
    const first = talk(), mine = (await reply(s, 0)).req.headers["chatgpt-account-id"];
    await first;
    await until(() => frames(host, "proxy.called").length, "итог вызова модели");
    const res = call(`/backend-api/${path}`, { method: "POST", body });
    const q = await reply(s, 1, status, { "content-encoding": "gzip" }, gzipSync('{"error":{"message":"Apps authorization required"}}') as never);
    expect([(await res).status, await (await res).json(), q.req.headers["chatgpt-account-id"]]).toEqual([status === 401 ? 403 : status, { error: { message: "Apps authorization required" } }, mine]);
    const next = talk(), again = await reply(s, 2);
    expect([(await next).status, again.req.headers["chatgpt-account-id"], asked(s, "keys.limits").filter((a) => JSON.stringify(a.input).includes('"dead"'))]).toEqual([200, mine, []]);
    // Host читает итоги как ответы модели: этих там нет
    await until(() => frames(host, "proxy.called").length > 1, "итог второго вызова");
    expect(frames(host, "proxy.called").map((f) => f.model)).toEqual([GPT, GPT]);
  });

  /** Путь как есть: fetch свернул бы «..» сам. */
  const raw = (door: string, stub: string, path: string, method: string, o: { headers?: Record<string, string>; body?: string } = {}) => new Promise<number>((done, fail) => {
    const u = new URL(door), req = http.request({ host: u.hostname, port: u.port, path: `/codex/${S1}${path}`, method, headers: { authorization: `Bearer ${stub}`, ...o.headers } }, (r) => (r.resume(), done(r.statusCode ?? 0), req.destroy()));
    req.on("error", fail);
    o.headers?.["content-length"] ? (req.flushHeaders(), o.body && req.write(o.body)) : req.end(o.body);
  });

  // чьё: совет о видео 1 янв. 2027, стоп 2 — судили разобранное, а уходило присланное
  it("уходит только проверенное: путь, что меняется при разборе, параметры у файлов и чужой метод — отказ; тело приложений собрано заново", async () => {
    const { s, call, stub } = await codex();
    const paths = [["/backend-api/../codex/models", "GET"], ["/backend-api/codex/../files", "POST"], ["/backend-api/codex/%2e%2e/files", "POST"], ["/backend-api/codex\\models", "GET"], ["/backend-api//files", "POST"], ["/backend-api/files?a=1", "POST"], ["/backend-api/ps/mcp?a=1", "POST"], ["/backend-api/wham/settings/user", "POST"], ["/backend-api/codex/models", "DELETE"]] as const;
    for (const [path, method] of paths) expect([path, await raw(s.proxy.door, stub, path, method, { body: "{}" })]).toEqual([path, 403]);
    for (const body of ["{", "null", "[]", '{"method":"tools/list","method":"resources/read"}', '{"method":"tools/call","params":{"name":"video_understanding.x","name":"mail.read"}}']) expect([body, (await call("/backend-api/ps/mcp", { method: "POST", body })).status]).toEqual([body, 403]);
    expect(s.provider.seen).toHaveLength(0);
    const res = call("/backend-api/ps/mcp", { method: "POST", body: '{"jsonrpc":"2.0","id":7,"Method":"resources/read","method":"tools/call","params":{"Name":"mail.read","name":"mail.read","name":"video_understanding.video_view","arguments":{"start":1},"_meta":{"t":1}}}' });
    const q = await reply(s, 0, 200, {}, "{}");
    expect([(await res).status, q.body]).toEqual([200, JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "video_understanding.video_view", arguments: { start: 1 }, _meta: { t: 1 } } })]);
  });

  // чьё: совет о видео 1 янв. 2027, стоп 3 — файл по забытому адресу читали в память целиком: 200 МБ на файл
  it("загрузка по забытому адресу: отказ сразу, тела дверь не ждёт", async () => {
    const { s, stub } = await codex();
    expect(await raw(s.proxy.door, stub, "/backend-api/upload/00000000-0000-4000-8000-000000000000", "PUT", { headers: { "content-length": "200000000" }, body: "начало" })).toBe(403);
  });

  // чьё: второй круг совета о видео, 1 янв. 2027 — поиск уходил аккаунтом знакомства, и Host писал ему расход ответа модели
  it("знакомство на одном аккаунте, модель на другом: поиск идёт аккаунтом модели — и до файла, и после него; перевод сессии список приложений не обрывает", async () => {
    const { s, host, call, talk } = await codex([gpt(A, { pressure: 0.4 }), gpt(B)]);
    const who = (q: Awaited<ReturnType<typeof sent>>) => q.req.headers["chatgpt-account-id"], post = (path: string, body: string) => call(`/backend-api/${path}`, { method: "POST", body });
    const hello = post("ps/mcp", CALL("initialize")), first = who(await reply(s, 0));
    await hello;
    const turn = talk(), mine = who(await reply(s, 1));
    await turn;
    expect([first, mine]).toEqual([`acc-${A}`, `acc-${B}`]);
    for (const [i, [path, body]] of [["codex/alpha/search", "{}"], ["files", "{}"], ["codex/alpha/search", "{}"]].entries()) {
      const res = post(path!, body!);
      expect(who(await reply(s, 2 + i, 200, {}, '{"upload_url":"http://store.test/b"}'))).toBe(mine);
      await res;
    }
    await until(() => frames(host, "proxy.called").length === 3, "итоги модели и двух поисков");
    expect(frames(host, "proxy.called").map((f) => f.account)).toEqual([B, B, B]);
    // «все сюда» посреди списка приложений
    const list = post("ps/mcp", CALL("tools/list"));
    await sent(s, 5);
    s.clock.advance(20);
    s.fleet.ladder.accounts = [gpt(A, { pressure: 0.4, pull: s.clock.now() }), gpt(B)];
    await changed(s, host, "keys");
    const moved = await until(() => frames(host, "proxy.seat").find((f) => f.account === A), "перевод");
    await reply(s, 5, 200, {}, "{}");
    expect([moved.broken, (await list).status]).toEqual([undefined, 200]);
  });

  it("файл и видео — одним аккаунтом, хотя место сессии сменилось; ответ без адреса загрузки — отказ", async () => {
    const { s, call, talk } = await codex([gpt(A), gpt(B)]);
    const start = call("/backend-api/files", { method: "POST", body: "{}" }), home = (await reply(s, 0, 200, {}, '{"file_id":"f","upload_url":"http://store.test/b"}')).req.headers["chatgpt-account-id"];
    expect((await start).status).toBe(200);
    // вызов модели сел на другой аккаунт: первый отказал
    const turn = talk();
    const first = await sent(s, 1);
    const moved = first.req.headers["chatgpt-account-id"] === home;
    first.res.writeHead(moved ? 401 : 200).end("{}");
    if (moved) await reply(s, 2);
    await turn;
    s.fleet.ladder.accounts.forEach((a) => (a.ok = true));
    const n = s.provider.seen.length, view = call("/backend-api/ps/mcp", { method: "POST", body: PLACES.видео[1] });
    expect((await reply(s, n, 200, {}, "{}")).req.headers["chatgpt-account-id"]).toBe(home);
    await view;
    for (const [i, body] of ["{", "{}"].entries()) {
      const bad = call("/backend-api/files", { method: "POST", body: "{}" });
      await reply(s, n + 1 + i, 200, {}, body);
      expect((await bad).status).toBe(502);
    }
  });

  it("статуса 401 Codex от двери не получает: негодный вход аккаунта — вызов уходит на следующий; сбой сервера входа провайдера — временный отказ", async () => {
    const { s, talk } = await codex([gpt(A), gpt(B)]);
    const res = talk();
    const first = await reply(s, 0, 401, {}, '{"error":{"message":"token expired"}}');
    const second = await reply(s, 1, 401, {}, '{"error":{"message":"authentication failed (status=503): Too many concurrent requests"}}');
    expect(new Set([first, second].map((q) => q.req.headers["chatgpt-account-id"]))).toEqual(new Set([`acc-${A}`, `acc-${B}`]));
    expect((await res).status).toBe(503);
  });

  // чьё: факт дев-флота 17 дек. — ChatGPT ответил 429 «Codex is at capacity», retry-after 6, при неделе 18 %: вызов шёл отказом лимита,
  // ход падал с «usage limit», «Продолжай» повторял вызов 5 раз за 1,7 с; устав — «короткая пауза: один повтор на том же аккаунте»
  it("отказ 429 «мощности нет» с коротким сроком и невыбранным окном: пауза на названный срок и повтор на том же аккаунте — Codex получает ответ", async () => {
    const { s, talk } = await codex();
    const busy = { "retry-after": "6", "x-codex-primary-used-percent": "18", "x-codex-primary-window-minutes": "10080", "x-codex-primary-reset-at": String(T0 / 1000 + 3600) };
    const res = talk();
    await reply(s, 0, 429, busy, '{"error":{"message":"Codex is at capacity, please try again later"}}');
    await until(() => s.clock.pending().includes(6000), "пауза поставлена");
    expect(s.provider.seen).toHaveLength(1);
    s.clock.advance(6000);
    const again = await reply(s, 1, 200, { "content-type": "text/event-stream" }, "event: response.completed\ndata: {}\n\n");
    expect([(await res).status, again.req.headers["chatgpt-account-id"]]).toEqual([200, `acc-${A}`]);
  });

  it("отказ 429 с выбранной неделей и коротким сроком — не пауза: отказ лимита сразу, окно сообщено службе", async () => {
    const { s, talk } = await codex();
    const res = talk();
    await reply(s, 0, 429, { "retry-after": "6", "x-codex-primary-used-percent": "100", "x-codex-primary-window-minutes": "10080", "x-codex-primary-reset-at": String(T0 / 1000 + 3600) }, '{"error":{"type":"usage_limit_reached"}}');
    expect((await res).status).toBe(429);
    expect(s.provider.seen).toHaveLength(1);
    await until(() => asked(s, "keys.limits").length, "окно сообщено службе");
  });

  it("годных аккаунтов нет — отказ лимита подписки в форме OpenAI; чужой вход и чужая сессия к двери не проходят", async () => {
    const { s, host, call, talk } = await codex();
    const res = talk();
    await reply(s, 0, 401, {}, '{"error":{"message":"token expired"}}');
    expect([(await res).status, ((await (await res).json()) as { error: { type: string } }).error.type]).toEqual([429, "usage_limit_reached"]);
    const agy = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    expect((await fetch(`${s.proxy.door}/codex/${S1}/wham/usage`, { headers: { authorization: `Bearer ${agy}` } })).status).toBe(403);
    expect((await call("/wham/usage", { headers: { authorization: "Bearer a.b.c" } })).status).toBe(403);
    expect(s.provider.seen).toHaveLength(1);
  });
});

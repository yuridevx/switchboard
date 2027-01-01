// Дверь Codex: сессии харнеса Codex ходят к подписке ChatGPT сами, в своей форме (OpenAI Responses API), — посредник ведёт их вызовы проходом
// и ставит настоящий токен аккаунта вместо заглушки входа процесса. Источник свойств — дизайн «Паритет харнесов» (слово владельца 15 дек.:
// «делай парити всех кодекса антигравити и клауди») и проба Codex 0.177.4 того же дня: что шлёт Codex и как ведёт себя на отказах.
import http from "node:http";
import { describe, expect, it } from "vitest";
import { AGY_ENTRY, proxySecret } from "@sb/protocol";
import { T0, until } from "../stand/index.ts";
import { A, asked, B, codex, frames, GPT, gpt, reply, S1, sent, TALK, token } from "./kit.ts";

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
    const open = [() => rpc("initialize"), () => rpc("notifications/initialized"), () => rpc("tools/list"), () => rpc("tools/call", "video_understanding.video_view"), () => call("/backend-api/files", { method: "POST", body: "{}" }), () => call("/backend-api/files/file_1-a/uploaded", { method: "POST", body: "{}" })];
    for (const [i, go] of open.entries()) {
      const res = go();
      await reply(s, i, 200, {}, "{}");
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

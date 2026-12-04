// Эталоны поддельной модели коробки: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { serve } from "./model.mjs";
import { tool, say, turn } from "../fleet/turn.mjs";

// чьё: факт — шаг «ожидание тикета» коробки на Linux красный 30 нояб. 2026 (PR 128): тело запроса пришло двумя кусками, «пиши» стало «пи��и», сценарий не узнан
test("тело запроса, разорванное посреди буквы, читается целым: модель исполняет сценарий хода", async () => {
  const server = await serve(0);
  const { port } = server.address();
  const body = Buffer.from(JSON.stringify({ model: "box-1", max_tokens: 10, tools: [{ name: "mcp__fleet__ticket_set" }], messages: [{ role: "user", content: turn(tool("mcp__fleet__ticket_set", { ticket: "t-1", verdict: "done" }), say("сдан")) }] }));
  // стык кусков — посреди двухбайтовой буквы «ш» из «пиши»
  const at = body.indexOf(Buffer.from("ш")) + 1;
  try {
    const reply = await new Promise((done, fail) => {
      const req = http.request({ host: "127.0.0.1", port, path: "/v1/messages", method: "POST", headers: { "content-type": "application/json", "x-api-key": "box" } }, (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (d) => (raw += d));
        res.on("end", () => done(JSON.parse(raw)));
      });
      req.on("error", fail);
      // второй кусок — после того, как первый ушёл: сервер получает тело двумя событиями data
      req.write(body.subarray(0, at), () => req.end(body.subarray(at)));
    });
    assert.deepEqual(reply.content.map((b) => [b.type, b.name, b.input]), [["tool_use", "mcp__fleet__ticket_set", { ticket: "t-1", verdict: "done" }]]);
  } finally {
    server.close();
  }
});

/** Запрос двойнику на языке Antigravity: ответ — статус и тело текстом. */
async function agy(port, path, body, token = "acc-1", type = "application/json", agent = "antigravity/cli") {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": type, "user-agent": agent, authorization: `Bearer ${token}` }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
}
/** Части ответа модели из потока Antigravity. */
const parts = (text) => text.split("\r\n\r\n").filter(Boolean).flatMap((l) => JSON.parse(l.replace(/^data: /, "")).response.candidates[0].content.parts);

// чьё: факт — опыт 2 дек. 2026: настоящий agy 1.5.21 против этого двойника прошёл сценарий хода (команда, затем текст с её итогом)
test("язык Antigravity: сценарий хода — вызов инструмента с номером, затем текст с итогом этого вызова; служебный вызов agy сценарий не исполняет", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const ask = { role: "user", parts: [{ text: `<USER_REQUEST>\n${turn(tool("run_command", { CommandLine: "echo слово" }), say("итог: {итог 1}"))}\n</USER_REQUEST>` }] };
    const tools = [{ functionDeclarations: [{ name: "run_command" }] }];
    const first = parts((await agy(port, "/v1internal:streamGenerateContent?alt=sse", { model: "gemini-4-neon-high", requestType: "agent", request: { contents: [ask], tools } })).text);
    const call = first[0].functionCall;
    assert.deepEqual([call.name, call.args], ["run_command", { CommandLine: "echo слово" }]);
    const done = [ask, { role: "model", parts: [{ functionCall: call }] }, { role: "model", parts: [{ functionResponse: { id: call.id, name: "run_command", response: { output: "Command output:\nслово" } } }] }];
    const second = parts((await agy(port, "/v1internal:streamGenerateContent?alt=sse", { model: "gemini-4-neon-high", requestType: "agent", request: { contents: done, tools } })).text);
    assert.deepEqual(second.map((p) => p.text), ["итог: Command output:\nслово"]);
    const side = parts((await agy(port, "/v1internal:streamGenerateContent?alt=sse", { model: "gemini-4-neon-low", requestType: "checkpoint", request: { contents: [ask] } })).text);
    assert.deepEqual(side.map((p) => p.text), ["ок"]);
  } finally {
    server.close();
  }
});

// чьё: дизайн «Gemini во флоте» — двойник отдаёт отказы по заказу, как у аккаунтов Claude; после отказа по лимиту квота называет окно закрытым
test("язык Antigravity: обмен входа отдаёт токен на час; негодный токен — 401; лимит посреди хода — 429, и квота этого аккаунта называет пять часов канала закрытыми", async () => {
  const server = await serve(0);
  const { port } = server.address();
  try {
    const got = await agy(port, "/token", new URLSearchParams({ grant_type: "refresh_token", refresh_token: "вход-1", client_id: "c", client_secret: "s" }).toString(), "", "application/x-www-form-urlencoded");
    assert.deepEqual(JSON.parse(got.text), { access_token: "вход-1", expires_in: 3600, token_type: "Bearer" });
    assert.equal((await agy(port, "/token", "refresh_token=dead-login", "", "application/x-www-form-urlencoded")).status, 400);
    // чьё: факт — опыт 2 дек. 2026: без имени клиента в user-agent Google отвечает на служебный запрос 403
    const unnamed = await agy(port, "/v1internal:fetchAvailableModels", {}, "acc-1", "application/json", "node");
    assert.deepEqual([unnamed.status, JSON.parse(unnamed.text).error.status], [403, "PERMISSION_DENIED"]);
    const bad = await agy(port, "/v1internal:fetchAvailableModels", {}, "acc-not-a-token");
    assert.deepEqual([bad.status, JSON.parse(bad.text).error.status], [401, "UNAUTHENTICATED"]);
    const left = async (token) => Object.fromEntries(JSON.parse((await agy(port, "/v1internal:retrieveUserQuotaSummary", {}, token)).text).groups.flatMap((g) => g.buckets).map((b) => [b.bucketId, b.remainingFraction]));
    assert.deepEqual(await left("acc-full-after-1"), { "gemini-weekly": 0.8, "gemini-5h": 0.9, "3p-weekly": 0.8, "3p-5h": 0.9 });
    const said = { model: "gemini-4-neon-high", requestType: "agent", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }, { role: "model", parts: [{ text: "ок" }] }, { role: "user", parts: [{ text: "ещё" }] }] } };
    const full = await agy(port, "/v1internal:streamGenerateContent?alt=sse", said, "acc-full-after-1");
    assert.deepEqual([full.status, JSON.parse(full.text).error.status], [429, "RESOURCE_EXHAUSTED"]);
    assert.deepEqual(await left("acc-full-after-1"), { "gemini-weekly": 0.8, "gemini-5h": 0, "3p-weekly": 0.8, "3p-5h": 0.9 });
    // сосед на том же двойнике не задет
    assert.equal((await left("acc-2"))["gemini-5h"], 0.9);
  } finally {
    server.close();
  }
});

// чьё: факт — тикет 344, прогон CI 47361618051: двойник, закрывший простаивающее соединение по сроку, терял уже пришедший запрос службы
test("двойник простаивающее соединение сам не закрывает: срока простоя в ответе нет", async () => {
  const server = await serve(0);
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/v1/models`);
    await r.text();
    assert.equal(r.headers.get("keep-alive"), null);
  } finally {
    server.close();
  }
});

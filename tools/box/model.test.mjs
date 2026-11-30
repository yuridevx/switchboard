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

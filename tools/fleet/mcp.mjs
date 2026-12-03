// Сервер MCP флота глазами внешнего клиента: node tools/fleet/mcp.mjs <флот> <устройство> [инструмент] ['<поля JSON>']
// Без инструмента — список инструментов сервера; с инструментом — его вызов и ответ. Вход — пропуск устройства из настроек разработки
// в заголовке Bearer: тот же сервер /mcp, что получает сессия флота. Сессия разработки проверяет им дев-флот, оставаясь на проде.
import fs from "node:fs";
import path from "node:path";
import { dev, fleetEnv } from "../dev.mjs";

const [fleet, device, tool, json = "{}"] = process.argv.slice(2);
if (!fleet || !device) throw new Error("нужно: <флот> <устройство> [инструмент] ['<поля JSON>']");
const key = fs.readFileSync(path.join(dev, `v2-${fleet}-${device}.pass`), "utf8").trim();
const headers = { authorization: "Bearer " + key, "content-type": "application/json", accept: "application/json, text/event-stream" };
let id = 0;
/** Один запрос JSON-RPC серверу: ответ приходит JSON или одним событием потока. */
async function rpc(method, params) {
  const r = await fetch(fleetEnv.SB2_BASE + "/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }), signal: AbortSignal.timeout(60_000) });
  const text = await r.text();
  const body = text.match(/\{.*\}/s)?.[0];
  if (!r.ok || !body) throw new Error(`${method}: HTTP ${r.status} ${text.slice(0, 300)}`);
  const session = r.headers.get("mcp-session-id");
  if (session) headers["mcp-session-id"] = session;
  const reply = JSON.parse(body);
  if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
  return reply.result;
}

await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "sb-dev", version: "1" } });
if (!tool) {
  const { tools } = await rpc("tools/list", {});
  console.log(tools.map((t) => t.name).join("\n"));
  console.log(`инструментов: ${tools.length}`);
} else {
  const r = await rpc("tools/call", { name: tool, arguments: JSON.parse(json) });
  for (const c of r.content ?? []) console.log(c.type === "text" ? c.text : `[${c.type}]`);
  process.exit(r.isError ? 1 : 0);
}

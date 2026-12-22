// Сервер MCP флота глазами внешнего клиента: node tools/fleet/mcp.mjs <флот> <устройство> [инструмент] ['<поля JSON>']
// Без инструмента — список инструментов сервера; с инструментом — его вызов и ответ. Вход — пропуск устройства из настроек разработки
// в заголовке Bearer: тот же сервер /mcp, что получает сессия флота. Сессия разработки проверяет им дев-флот, оставаясь на проде.
// Вызов сервера один на все скрипты: живым проверкам его отдаёт обвязка как t.mcp.
import { pathToFileURL } from "node:url";
import { fleetEnv, pass } from "../dev.mjs";

/** Один запрос серверу MCP флота: результат или ошибка его словами. Сервер без состояния: запрос — один обмен. */
export async function mcp({ base, key, fetch: send = fetch }, method, params = {}) {
  const res = await send(base + "/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    // предел своего запроса — у вызова из командной строки; проверке предел даёт её обвязка вместе с fetch
    ...(send === fetch ? { signal: AbortSignal.timeout(60_000) } : {}) });
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [fleet, device, tool, json = "{}"] = process.argv.slice(2);
  if (!fleet || !device) throw new Error("нужно: <флот> <устройство> [инструмент] ['<поля JSON>']");
  const to = { base: fleetEnv.SB2_BASE, key: pass(fleet, device) };
  if (!tool) {
    const { tools } = await mcp(to, "tools/list");
    console.log(tools.map((t) => t.name).join("\n"));
    console.log(`инструментов: ${tools.length}`);
  } else {
    const r = await mcp(to, "tools/call", { name: tool, arguments: JSON.parse(json) });
    for (const c of r.content ?? []) console.log(c.type === "text" ? c.text : `[${c.type}]`);
    // выход — концом скрипта: process.exit обрывает длинный ответ, который ещё не ушёл в канал
    process.exitCode = r.isError ? 1 : 0;
  }
}

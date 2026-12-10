import { describe, expect, it } from "vitest";
import { type Stand, stand } from "../../test/stand.ts";

type Rpc = { result?: any; error?: { code: number; message: string } };

async function rpc(s: Stand, method: string, params: unknown, as: string | null = "kanya1", extra: Record<string, string> = {}, id: number | null = 1) {
  const headers: Record<string, string> = { "content-type": "application/json", ...extra };
  if (as) headers.authorization = "Bearer " + s.key(as);
  const res = await s.http("/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params }) });
  return { status: res.status, headers: res.headers, body: (res.headers.get("content-type")?.includes("json") ? await res.json() : {}) as Rpc };
}

describe("сервер MCP", () => {
  it("без пропуска и с чужим пропуском — 401; с пропуском — initialize отвечает версией клиента", async () => {
    const s = stand();
    expect((await rpc(s, "initialize", {}, null)).status).toBe(401);
    expect((await rpc(s, "initialize", {}, "knobody")).status).toBe(401);
    expect((await rpc(s, "tools/call", { name: "ledger_read", arguments: {} }, "knobody")).status).toBe(401);
    const ok = await rpc(s, "initialize", { protocolVersion: "2025-03-26" });
    expect(ok.body.result).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "switchboard" } });
    expect((await rpc(s, "notifications/initialized", {}, "kanya1", {}, null)).status).toBe(202);
  });

  // чьё: факт — опыт 2 дек. 2026: agy 1.5.22 объявляет модели не больше ~64 КБ инструментов серверов и самые объёмные молча выбрасывает —
  // из 76 инструментов флота выпали session_open, doc_put, ticket_new и site_publish; при 61 КБ объявлены все
  it("предел объявлений клиента: все инструменты остаются и входят в названный предел — длинные описания укорочены; без предела описания целиком", async () => {
    const s = stand();
    const full = (await rpc(s, "tools/list", {})).body.result.tools as { name: string; description: string }[];
    const size = (list: unknown) => new TextEncoder().encode(JSON.stringify(list)).length;
    expect(size(full)).toBeGreaterThan(60_000);
    const lean = (await rpc(s, "tools/list", {}, "kanya1", { "x-sb-tools-budget": "60000" })).body.result.tools as { name: string; description: string; inputSchema: unknown }[];
    expect(lean.map((t) => t.name)).toEqual(full.map((t) => t.name));
    expect(size(lean)).toBeLessThanOrEqual(60_000);
    // короткое описание — как было; длинное — начало прежнего
    const of = (list: typeof full, name: string) => list.find((t) => t.name === name)!.description;
    expect(of(lean, "session_stop")).toBe(of(full, "session_stop"));
    expect(of(lean, "doc_put").length).toBeLessThan(of(full, "doc_put").length);
    expect(of(full, "doc_put").startsWith(of(lean, "doc_put").slice(0, -1))).toBe(true);
    // предел, в который всё входит, ничего не режет
    const wide = (await rpc(s, "tools/list", {}, "kanya1", { "x-sb-tools-budget": "500000" })).body.result.tools;
    expect(wide).toEqual(full);
  });

  it("инструменты — запросы договора с описанием для модели: имя через _, схема ввода из договора", async () => {
    const s = stand();
    const tools = (await rpc(s, "tools/list", {})).body.result.tools as { name: string; description: string; inputSchema: any }[];
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["session_open", "message", "points_list", "builds_deploy", "ledger_read"]));
    // свои настройки человека — не инструмент: сессия их не читает и не пишет
    expect(names.filter((n) => n.startsWith("prefs_"))).toEqual([]);
    expect(names.some((n) => n.includes("."))).toBe(false);
    expect(names).not.toContain("keys_value");
    const open = tools.find((t) => t.name === "session_open")!;
    expect(open.description).toContain("Открыть");
    expect(open.inputSchema).toMatchObject({ type: "object", required: expect.arrayContaining(["to", "spec"]) });
    // с from в документе называют только отличия: откуда взять прошлое разговора — поля from
    expect(Object.keys(open.inputSchema.properties.source.properties).sort()).toEqual(["files", "move", "point", "session", "talk", "upto"]);
  });

  // чьё: слово владельца 10 дек. («все контролируется мсп»): какая система ведёт проект, сессия меняет инструментом
  it("переключатель проекта — инструмент project_set: запрос уходит объекту флота как есть; не админу — отказ", async () => {
    const s = stand();
    const tools = (await rpc(s, "tools/list", {})).body.result.tools as { name: string; inputSchema: { properties: Record<string, { enum?: string[] }>; required: string[] } }[];
    const tool = tools.find((x) => x.name === "project_set")!;
    expect(tool.inputSchema.properties.system!.enum).toEqual(["factory", "workshop"]);
    expect(tool.inputSchema.required).toEqual(["project"]);
    const got = await rpc(s, "tools/call", { name: "project_set", arguments: { project: "site", system: "workshop" } }, "kyura1");
    expect(got.body.result.isError).toBe(false);
    expect(s.seen.fleetCalls.map((c) => [c.who?.person, c.frame.type, c.frame.project, c.frame.system])).toEqual([["~yuri@example.com", "project.set", "site", "workshop"]]);
    const refused = await rpc(s, "tools/call", { name: "project_set", arguments: { project: "site", system: "factory" } }, "kanya1");
    expect(refused.body.result.isError).toBe(true);
    expect(s.seen.fleetCalls).toHaveLength(1);
  });

  it("вызов инструмента идёт тем же входом: ответ службы, права и отказ словом", async () => {
    const s = stand();
    await s.ask("ledger.add", { what: "session_open", text: "открыта site@laptop" }, "klaptop");
    const got = await rpc(s, "tools/call", { name: "ledger_read", arguments: {} });
    expect(got.body.result.isError).toBe(false);
    expect(JSON.parse(got.body.result.content[0].text).events).toMatchObject([{ what: "session_open" }]);
    for (const name of ["prefs_get", "prefs_set"]) expect((await rpc(s, "tools/call", { name, arguments: { name: "view", value: 1 } })).body.error?.code, name).toBe(-32602);
    const refused = await rpc(s, "tools/call", { name: "message", arguments: { to: "site@oleg-mac", text: "привет" } });
    expect(refused.body.result.isError).toBe(true);
    expect(refused.body.result.content[0].text).toContain("forbidden");
    expect(refused.body.result.content[0].text).toMatch(/\(trace t[\w-]+\)$/);
    expect((await rpc(s, "tools/call", { name: "no_such", arguments: {} })).body.error?.code).toBe(-32602);
  });

  it("сессия флота зовёт инструмент пропуском машины и своим позывным: отправитель — сессия", async () => {
    const s = stand();
    const r = await rpc(s, "tools/call", { name: "message", arguments: { to: "docs@server", text: "обнови раздел" } }, "klaptop", { "x-sb-as": "site@laptop" });
    expect(r.body.result.isError).toBe(false);
    expect(s.seen.delivered).toMatchObject([{ type: "message", to: "docs@server", from: "site@laptop", text: "обнови раздел" }]);
  });
});

describe("сервер MCP: ответ инструмента", () => {
  it("картинка из файлов результата идёт блоком изображения, остальные файлы — в тексте как были", async () => {
    const { toolContent } = await import("./mcp/mcp.ts");
    const run = { run: "r1", state: "done", files: [{ name: "plot.PNG", size: 4, base64: "AAAA" }, { name: "log.txt", size: 2, base64: "aGk=" }, { name: "big.png", size: 9_000_000 }] };
    const c = toolContent(run);
    expect(c).toHaveLength(2);
    expect(c[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });
    expect(JSON.parse((c[0] as { text: string }).text).files).toEqual([{ name: "plot.PNG", size: 4, shown: true }, { name: "log.txt", size: 2, base64: "aGk=" }, { name: "big.png", size: 9_000_000 }]);
    expect(toolContent({ ok: 1 })).toEqual([{ type: "text", text: '{"ok":1}' }]);
  });
});

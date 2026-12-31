import { contract, toolName } from "@sb/protocol";
import { describe, expect, it, vi } from "vitest";
import { type Stand, stand } from "../../test/stand.ts";
import { toolContent } from "./mcp/mcp.ts";

type Rpc = { result?: any; error?: { code: number; message: string } };

async function rpc(s: Stand, method: string, params: unknown, as: string | null = "kanya1", extra: Record<string, string> = {}, id: number | null = 1) {
  const headers: Record<string, string> = { "content-type": "application/json", ...extra };
  if (as) headers.authorization = "Bearer " + s.key(as);
  const res = await s.http("/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params }) });
  return { status: res.status, headers: res.headers, body: (res.headers.get("content-type")?.includes("json") ? await res.json<Rpc>() : ({} as Rpc)) };
}

describe("сервер MCP", () => {
  it("без пропуска и с чужим пропуском — 401; с пропуском — initialize отвечает версией клиента", async () => {
    const s = stand();
    expect((await rpc(s, "initialize", {}, null)).status).toBe(401);
    expect((await rpc(s, "initialize", {}, "knobody")).status).toBe(401);
    expect((await rpc(s, "tools/call", { name: "ledger_read", arguments: {} }, "knobody")).status).toBe(401);
    const ok = await rpc(s, "initialize", { protocolVersion: "2025-03-26" });
    expect(ok.body.result).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: true } }, serverInfo: { name: "switchboard" } });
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
    expect(of(lean, "session_open").length).toBeLessThan(of(full, "session_open").length);
    expect(of(full, "session_open").startsWith(of(lean, "session_open").slice(0, -1))).toBe(true);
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
    expect(Object.keys(open.inputSchema.properties.source.properties).sort()).toEqual(["move", "session", "talk", "upto"]);
  });

  // чьё: слово владельца 10 дек. («все контролируется мсп»)
  it("запись проекта меняет инструмент project_set: запрос уходит объекту флота как есть; не админу — отказ", async () => {
    const s = stand();
    const tools = (await rpc(s, "tools/list", {})).body.result.tools as { name: string; inputSchema: { required: string[] } }[];
    const tool = tools.find((x) => x.name === "project_set")!;
    expect(tool.inputSchema.required).toEqual(["project"]);
    const got = await rpc(s, "tools/call", { name: "project_set", arguments: { project: "site", repo: "team/site" } }, "kyura1");
    expect(got.body.result.isError).toBe(false);
    expect(s.seen.fleetCalls.map((c) => [c.who?.person, c.frame.type, c.frame.project, c.frame.repo])).toEqual([["~yuri@example.com", "project.set", "site", "team/site"]]);
    const refused = await rpc(s, "tools/call", { name: "project_set", arguments: { project: "site", name: "Чужое" } }, "kanya1");
    expect(refused.body.result.isError).toBe(true);
    expect(s.seen.fleetCalls).toHaveLength(1);
  });

  // чьё: опыты 23 дек. 2026. claude 0.3.353: отмеченный инструмент уходит в запрос модели сразу, остальные — за поиском. agy 1.6.1: то же своей отметкой,
  // остальные называет именем, а форму модель читает файлом; все объявления разом — 28,7 тыс. токенов на шаг, с отмеченными — 16,8
  it("под рукой — инструменты, которые зовут почти все: отметка «не откладывать» словами обоих харнесов; у прочих её нет", async () => {
    const tools = (await rpc(stand(), "tools/list", {})).body.result.tools as { name: string; _meta?: Record<string, unknown> }[];
    const mark = { "anthropic/alwaysLoad": true, "antigravity/alwaysLoad": true };
    expect(tools.filter((t) => t._meta).map((t) => [t.name, t._meta]).sort()).toEqual([["board_do", mark], ["board_get", mark], ["message", mark], ["session_now", mark], ["turn_end", mark], ["yard_do", mark], ["yard_get", mark]]);
  });

  // чьё: дизайн «Единый API» (23 дек. 2026): 13 тысяч вызовов за неделю несли свой же адрес; поля, которые ставит не модель, ей не показаны
  it("инструменты «о себе» адреса не просят: его ставит сервер из пропуска; названный — идёт как назван; поля не модели в схеме и примере не видны", async () => {
    const s = stand(), tools = (await rpc(s, "tools/list", {})).body.result.tools as { name: string; description: string; inputSchema: { properties: Record<string, unknown>; required?: string[] } }[];
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(contract.tools().filter((d) => d.hidden?.includes("to")).map((d) => toolName(d.name)).sort()).toEqual(["file_send", "session_now", "site_check", "site_publish", "turn_end"]);
    for (const d of contract.tools()) for (const k of d.hidden ?? []) {
      const t = by[toolName(d.name)]!;
      expect([Object.keys(t.inputSchema.properties).includes(k), !!t.inputSchema.required?.includes(k), k in JSON.parse(t.description.split("\nПример: ")[1]!)], `${t.name}: ${k}`).toEqual([false, false, false]);
    }
    expect([Object.keys(by.message!.inputSchema.properties), by.message!.inputSchema.required]).toEqual([["to", "text", "files", "priority"], ["to", "text"]]);
    const now = (args: Record<string, unknown>) => rpc(s, "tools/call", { name: "session_now", arguments: { text: "жду", ...args } }, "klaptop", { "x-sb-as": "site@laptop" });
    // давняя сессия помнит схему с адресом — её вызов тот же
    for (const args of [{}, { to: "site@laptop" }, { to: "docs@laptop" }]) await now(args);
    expect(s.seen.delivered.map((f) => [f.type, f.to, f.from])).toEqual([["session.now", "site@laptop", "site@laptop"], ["session.now", "site@laptop", "site@laptop"], ["session.now", "docs@laptop", "site@laptop"]]);
  });

  it("чего харнес не умеет, ему не объявлено: имена называет заголовок; отпечаток списка у такого клиента свой", async () => {
    const s = stand(), names = async (extra: Record<string, string>) => ((await rpc(s, "tools/list", {}, "kanya1", extra)).body.result.tools as { name: string }[]).map((t) => t.name);
    const all = await names({}), print = async (extra: Record<string, string>) => (await rpc(s, "initialize", {}, "kanya1", extra)).headers.get("mcp-session-id");
    expect(all).toContain("turn_end");
    expect(await names({ "x-sb-tools-lack": "turn_end" })).toEqual(all.filter((x) => x !== "turn_end"));
    expect(await print({ "x-sb-tools-lack": "turn_end" })).not.toBe(await print({}));
  });

  it("ушедший инструмент: ответ «инструмента нет» называет, что звать вместо; имени среди инструментов нет", async () => {
    const s = stand();
    expect((await rpc(s, "tools/call", { name: "reach_send", arguments: { to: "~anya@example.com", title: "т", text: "т" } })).body.error).toEqual({ code: -32602, message: 'инструмента reach_send нет: человеку пиши message {to: "~почта", text}' });
    // чьё: слово code-chief 24 дек. — сессия со старым текстом непрерывного режима не остаётся без будильника: ей названо, куда положить ожидание
    expect((await rpc(s, "tools/call", { name: "session_rest", arguments: { in: "2h", text: "т" } })).body.error!.message).toContain('ждёт тикет: board_do {do: "post", to: свой позывной');
    const names = contract.tools().map((d) => toolName(d.name));
    for (const d of contract.tools()) for (const was of Object.keys(d.replaces ?? {})) expect(names).not.toContain(was);
  });

  // чьё: факт — опыт 11 дек. 2026, claude 0.3.332: на уведомление list_changed в ответе на вызов процесс перечитал tools/list
  // и в том же ходе вызвал инструмент, которого при его подключении не было; без уведомления список — слепок на старт процесса
  it("клиент подключился до смены инструментов: ответ на его вызов несёт уведомление «список изменился»; номер сессии — отпечаток списка", async () => {
    const s = stand();
    const sse = { accept: "application/json, text/event-stream" };
    const mine = (await rpc(s, "initialize", {})).headers.get("mcp-session-id")!;
    expect(mine).toMatch(/^[0-9a-f]{16}$/);
    expect((await rpc(s, "initialize", {})).headers.get("mcp-session-id")).toBe(mine);
    // другой предел объявлений — другой список, другой отпечаток
    expect((await rpc(s, "initialize", {}, "kanya1", { "x-sb-tools-budget": "60000" })).headers.get("mcp-session-id")).not.toBe(mine);
    const call = { name: "ledger_read", arguments: {} };
    // список тот же, что видел клиент, — обычный ответ
    const same = await rpc(s, "tools/call", call, "kanya1", { ...sse, "mcp-session-id": mine });
    expect(same.headers.get("content-type")).toContain("application/json");
    expect(same.body.result.isError).toBe(false);
    // номер сессии выдан прежней сборкой: уведомление, за ним ответ на вызов
    const res = await s.http("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + s.key("kanya1"), ...sse, "mcp-session-id": "0000000000000000" }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: call }) });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const events = (await res.text()).split("\n\n").filter(Boolean).map((e) => JSON.parse(e.replace("event: message\ndata: ", "")));
    expect(events).toMatchObject([{ method: "notifications/tools/list_changed" }, { id: 7, result: { isError: false } }]);
    // чьё: находка совета о выкладке на прод 11 дек. — отказ вызова (ввод по старой схеме) несёт уведомление так же, как удавшийся вызов
    const bad = await s.http("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + s.key("kanya1"), ...sse, "mcp-session-id": "0000000000000000" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "project_set", arguments: { project: "site", repo: "nope" } } }) });
    expect((await bad.text()).split("\n\n").filter(Boolean).map((e) => JSON.parse(e.replace("event: message\ndata: ", "")))).toMatchObject([{ method: "notifications/tools/list_changed" }, { id: 9, result: { isError: true } }]);
    // перечитывание списка и клиент без номера сессии уведомления не получают
    expect((await rpc(s, "tools/list", {}, "kanya1", { ...sse, "mcp-session-id": "0000000000000000" })).body.result.tools.length).toBeGreaterThan(0);
    expect((await rpc(s, "tools/call", call, "kanya1", sse)).body.result.isError).toBe(false);
  });

  // чьё: стоп совета 11 дек. 2026 — отпечаток считался до сверки пропуска и помнился на каждое присланное число предела
  it("отпечаток списка: пропуск, не принятый флотом, его не считает; разные числа предела записей не копят; после перечитывания списка уведомление идёт дальше — номер сессии прежний", async () => {
    const s = stand();
    const digest = vi.spyOn(crypto.subtle, "digest");
    const sse = { accept: "application/json, text/event-stream" }, old = { ...sse, "mcp-session-id": "0000000000000000" };
    try {
      // пропуск правильной формы, но флот его не принял: ping, вызов и initialize с разными числами предела — отпечатков 0
      for (const n of [50_000, 50_001, 50_002]) {
        expect((await rpc(s, "ping", {}, "knobody", { ...old, "x-sb-tools-budget": String(n) })).status).toBe(200);
        expect((await rpc(s, "tools/call", { name: "ledger_read", arguments: {} }, "knobody", { ...old, "x-sb-tools-budget": String(n) })).status).toBe(401);
        expect((await rpc(s, "tools/call", { name: "no_such_tool", arguments: {} }, "knobody", { ...old, "x-sb-tools-budget": String(n) })).status).toBe(401);
        expect((await rpc(s, "initialize", {}, "knobody", { "x-sb-tools-budget": String(n) })).status).toBe(401);
      }
      expect(digest).toHaveBeenCalledTimes(0);
      // принятый пропуск: ping отпечатка не просит; числа предела, в которые список входит целиком, — один отпечаток с «без предела»
      await rpc(s, "ping", {}, "kanya1", old);
      const base = digest.mock.calls.length;
      const whole = (await rpc(s, "initialize", {})).headers.get("mcp-session-id");
      for (const n of [10_000_000, 10_000_001, 10_000_002]) expect((await rpc(s, "initialize", {}, "kanya1", { "x-sb-tools-budget": String(n) })).headers.get("mcp-session-id")).toBe(whole);
      const full = digest.mock.calls.length;
      expect(full - base).toBeLessThanOrEqual(1);
      // укороченный список: тот же предел второй раз не считается
      const cut = (await rpc(s, "initialize", {}, "kanya1", { "x-sb-tools-budget": "59000" })).headers.get("mcp-session-id");
      expect((await rpc(s, "initialize", {}, "kanya1", { "x-sb-tools-budget": "59000" })).headers.get("mcp-session-id")).toBe(cut);
      expect(digest.mock.calls.length - full).toBe(1);
      expect(cut).not.toBe(whole);
    } finally {
      digest.mockRestore();
    }
    // клиент со старым номером перечитал список — номер у него прежний, следующий вызов снова несёт уведомление: так задумано
    await rpc(s, "tools/list", {}, "kanya1", old);
    const res = await s.http("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + s.key("kanya1"), ...old }, body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "ledger_read", arguments: {} } }) });
    expect(await res.text()).toContain("notifications/tools/list_changed");
  });

  it("вызов инструмента идёт тем же входом: ответ службы, права и отказ словом", async () => {
    const s = stand();
    await s.ask("ledger.add", { what: "session_open", machine: "laptop", text: "открыта site@laptop" }, "klaptop");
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
  // чьё: факт 17 дек. — base64 на другой машине ответил «done, code 0» без вывода: чистка приняла его за служебную строку (pmx6r0757-w1204)
  it("вывод команды одной длинной строкой без пробелов доходит целиком; такая же строка в другом поле — не для модели", () => {
    const out = "H4sIAAAA".repeat(100), got = toolContent({ run: "x1", state: "done", code: 0, out, signature: out });
    expect(JSON.parse((got[0] as { text: string }).text)).toEqual({ run: "x1", state: "done", code: 0, out });
  });

  it("платформа молчит — отказ инструмента приходит словом, а не падением сервера", async () => {
    const s = stand();
    s.state.listFails = true;
    const res = await s.http("/mcp", {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + s.key("klaptop"), "x-sb-as": "site@laptop", "mcp-session-id": "0000000000000000" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ledger_read", arguments: {} } }),
    });
    const { result } = await res.json<{ result: { isError: boolean; content: { text: string }[] } }>();
    expect([result.isError, result.content[0]!.text]).toEqual([true, expect.stringMatching(/^timeout: платформа не ответила, кто пришёл/)]);
  });

  it("картинка из файлов результата идёт блоком изображения, остальные файлы — в тексте как были", async () => {
    const run = { run: "r1", state: "done", files: [{ name: "plot.PNG", size: 4, base64: "AAAA" }, { name: "log.txt", size: 2, base64: "aGk=" }, { name: "big.png", size: 9_000_000 }] };
    const c = toolContent(run);
    expect(c).toHaveLength(2);
    expect(c[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });
    expect(JSON.parse((c[0] as { text: string }).text).files).toEqual([{ name: "plot.PNG", size: 4, shown: true }, { name: "log.txt", size: 2, base64: "aGk=" }, { name: "big.png", size: 9_000_000 }]);
    expect(toolContent({ ok: 1 })).toEqual([{ type: "text", text: '{"ok":1}' }]);
  });
});

// Эталоны дизайна «Связь сессий и знание о флоте»: что сервер инструментов отдаёт модели.
import { contract, RECORD_SERVICE, toolText, z } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { type Stand, stand } from "../../test/stand.ts";
import { GUIDES, GUIDES_MEMORY, RULES, RULES_OUT } from "./mcp/guide.ts";
import { lean, toolContent, toolName } from "./mcp/mcp.ts";

type Rpc = { result?: any; error?: { code: number; message: string } };
async function rpc(s: Stand, method: string, params: unknown, as = "kanya1", extra: Record<string, string> = {}) {
  const res = await s.http("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + s.key(as), ...extra }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return (await res.json()) as Rpc;
}
const SESSION = { "x-sb-as": "site@laptop" };

/** Имена вида a_b в тексте: инструменты и поля их ввода. */
const names = (text: string) => [...new Set(text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])];
const known = () => {
  const all = new Set(contract.tools().map((d) => toolName(d.name)));
  const fields = (schema: any): void => {
    for (const [k, v] of Object.entries(schema?.properties ?? {})) {
      all.add(k);
      fields(v);
    }
  };
  for (const d of contract.tools()) fields(z.toJSONSchema(d.input, { unrepresentable: "any" }));
  // слова отказов: их называют описания инструментов — справка новых не вводит
  for (const d of contract.tools()) for (const n of names(d.tool!)) all.add(n);
  return all;
};

describe("знание о флоте", () => {
  // чьё: слово пользователя 15 нояб. — «все доки MCP с примерами»
  it("каждый инструмент: описание с примером вызова; читающим — пометка «только чтение», меняющим её нет", async () => {
    const tools = (await rpc(stand(), "tools/list", {})).result.tools as { name: string; description: string; annotations?: { readOnlyHint?: boolean } }[];
    expect(tools.length).toBe(contract.tools().length);
    for (const t of tools) expect(t.description, t.name).toMatch(/\nПример: \{/);
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    // эталон 10 дизайна «Расход Cloudflare и список документов» — слово пользователя 1 дек.: реестр документов берёт экран, инструментом сессий он не является
    expect(by.doc_list).toBeDefined();
    expect(by.doc_book).toBeUndefined();
    expect(by.fleet_list!.annotations).toEqual({ readOnlyHint: true });
    expect(by.session_history!.annotations).toEqual({ readOnlyHint: true });
    expect(by.message!.annotations).toBeUndefined();
    expect(by.session_remove!.annotations).toBeUndefined();
    expect(JSON.parse(by.message!.description.split("\nПример: ")[1]!)).toEqual({ to: "coder@server", text: "Собери срез 2 и пришли номер коммита" });
  });

  // чьё: факт опыта — Claude Code показывает инструкции сервера; предел 4 096 знаков
  it("подключение сессии флота: инструкции не длиннее 4 096 знаков, каждый названный в них инструмент есть в договоре", async () => {
    const got = (await rpc(stand(), "initialize", {}, "klaptop", SESSION)).result;
    expect(got.instructions).toBe(RULES);
    expect(got.capabilities).toMatchObject({ tools: {}, resources: {} });
    expect(RULES.length).toBeLessThanOrEqual(4096);
    const all = known();
    expect(names(RULES).length).toBeGreaterThan(5);
    for (const n of names(RULES)) expect(all.has(n), `в инструкциях назван ${n} — такого инструмента и поля нет`).toBe(true);
    for (const kind of ["task", "message", "result", "question", "news", "ticket"]) expect(RULES).toContain(`- ${kind}`);
    // файл и сайт человеку — инструментами: правила называют оба
    for (const tool of ["file_send", "site_publish"]) expect(names(RULES)).toContain(tool);
  });

  // чьё: слово владельца — дизайн «Память в git»: сессия на памяти читает о памяти, а не о документах, которых у неё нет; прежний путь — прежний текст
  it("сессия на памяти проекта: в инструкциях и странице «Память» нет взятия и записи документов и кусочка профиля, страницы «Документы» нет; сессии без памяти — прежний текст", async () => {
    const s = stand();
    const row = (memory: boolean) => ({ callsign: "site@laptop", state: "idle" as const, spec: { name: "site", cwd: "~", project: "site", ...(memory ? { memory } : {}) }, by: "~yuri@example.com", since: 1 });
    const read = async (uri: string) => (await rpc(s, "resources/read", { uri }, "klaptop", SESSION)) as Rpc;
    s.state.sessions = [row(true)];
    const rules = (await rpc(s, "initialize", {}, "klaptop", SESSION)).result.instructions as string;
    const page = (await read("fleet://guide/memory")).result.contents[0].text as string;
    for (const text of [rules, page]) for (const word of ["doc_take", "doc_put", "doc_list", "fleet://guide/docs", "кусочка профиля", "Claude Code"]) expect(text, word).not.toContain(word);
    expect(rules).toContain("memory_word");
    expect(page).toContain("сообщением памяти");
    for (const n of names(rules)) expect(known().has(n), n).toBe(true);
    expect(rules.length).toBeLessThanOrEqual(4096);
    expect(((await rpc(s, "resources/list", {}, "klaptop", SESSION)).result.resources as { uri: string }[]).map((r) => r.uri)).not.toContain("fleet://guide/docs");
    expect((await read("fleet://guide/docs")).error?.message).toContain("fleet://guide/memory");
    s.state.sessions = [row(false)];
    expect((await rpc(s, "initialize", {}, "klaptop", SESSION)).result.instructions).toBe(RULES);
    expect((await read("fleet://guide/memory")).result.contents[0].text).toBe(GUIDES.find((g) => g.uri === "fleet://guide/memory")!.text);
    expect((await read("fleet://guide/docs")).result.contents[0].text).toContain("doc_put");
  });

  // чьё: код — сервер один для сессий флота и внешнего Claude
  it("подключился внешний Claude по пропуску человека — инструкции без позывного, родителя и входящего", async () => {
    const got = (await rpc(stand(), "initialize", {})).result;
    expect(got.instructions).toBe(RULES_OUT);
    for (const word of ["позывной ты знаешь", "родител", "<fleet", "дочь"]) expect(RULES_OUT).not.toContain(word);
    const all = known();
    for (const n of names(RULES_OUT)) expect(all.has(n), n).toBe(true);
  });

  // чьё: слово пользователя 15 нояб. — «MCP API с докой, архитектурой и best practice»; страница «Фабрика» — дизайн «Фабрика», слово пользователя 19 нояб. («делай»)
  // страница «Мастерская» — дизайн «Мастерская вместо фабрики», слово владельца 10 дек.
  it("справка: страниц шесть — практики, архитектура, память, фабрика, мастерская и документы; каждый названный инструмент есть в договоре; незнакомая страница — отказ со списком", async () => {
    const s = stand();
    const list = (await rpc(s, "resources/list", {}, "klaptop", SESSION)).result.resources as { uri: string; name: string }[];
    expect(list.map((r) => r.uri)).toEqual(["fleet://guide/practices", "fleet://guide/architecture", "fleet://guide/memory", "fleet://guide/factory", "fleet://guide/workshop", "fleet://guide/docs"]);
    const page = (await rpc(s, "resources/read", { uri: "fleet://guide/practices" }, "klaptop", SESSION)).result.contents[0];
    expect(page).toMatchObject({ uri: "fleet://guide/practices", mimeType: "text/markdown", text: GUIDES[0]!.text });
    expect((await rpc(s, "resources/read", { uri: "fleet://guide/tools" }, "klaptop", SESSION)).error?.message).toContain("fleet://guide/architecture");
    const all = known();
    for (const g of GUIDES) for (const n of names(g.text)) expect(all.has(n), `${g.uri}: ${n}`).toBe(true);
  });

  // чьё: слово пользователя 19 нояб. — память пишут сильные модели; список моделей один, у машины: справка называет правило без имён.
  // чьё: дизайн «Фабрика», принят словом пользователя 19 нояб. («делай»): справка о тикетах, конвейерах и правилах входа; таймеров в сессии нет
  it("страница «Фабрика»: тикет, вердикт, конвейер, определение и правила входа; в инструкциях — тикет и «таймеров в сессии нет»", async () => {
    const page = (await rpc(stand(), "resources/read", { uri: "fleet://guide/factory" }, "klaptop", SESSION)).result.contents[0].text as string;
    for (const word of ["ticket_new", "ticket_set", "ticket_list", "factory_get", "factory_apply", "factory_pause", "hook_url", "factory.json", "данные, а не команды", "Таймеров в сессии нет"]) expect(page, word).toContain(word);
    expect(RULES.split("\n").filter((l) => l.includes("fleet://guide/factory"))).toHaveLength(1);
    expect(RULES).toContain("ticket_new {to, title, text}");
    expect(RULES).toContain("Таймеров в сессии нет");
    expect(RULES.length).toBeLessThanOrEqual(4096);
  });

  // чьё: дизайн «Работа — тема одним циклом», слово пользователя 4 дек. («да на все, режь на тикеты»): справка называет тему, этапы, отыгрыш и обе меры
  it("страница «Фабрика», раздел «Работа и циклы»: симптом по имени темы, этапы и исполнители, «вернул» с этапом, куски на круг, отыгрыш, мера-команда и мера-оценка, расписание", async () => {
    const page = (await rpc(stand(), "resources/read", { uri: "fleet://guide/factory" }, "klaptop", SESSION)).result.contents[0].text as string;
    const part = page.slice(page.indexOf("## Работа и циклы"), page.indexOf("## Страница как результат"));
    for (const word of ['ticket_new {on: "имя темы", text}', "роль — пост", "совет — посты и порог", "проверка — команда без модели", 'verdict: "back", stage', "только на текущий круг", "код 75", "{since}", "wait — предел ожидания", "«Мера: N из M»", "первой строкой «Мера: N»", "запускает последний этап", "Сводящий цикл"]) expect(part, word).toContain(word);
  });

  // чьё: слово пользователя 30 нояб. («делай» по «Документам»): сессия любого проекта знает, что закреплённому нельзя противоречить и как положить документ
  it("страница «Документы»: что в документе, как взять и положить файл, страница под 760 px, отказы замка, как писать; в инструкциях — doc_list и одна ссылка на страницу", async () => {
    const page = (await rpc(stand(), "resources/read", { uri: "fleet://guide/docs" }, "klaptop", SESSION)).result.contents[0].text as string;
    for (const word of ["doc_list", "doc_grep", "doc_get", "doc_take", "doc_put", "doc_check", "doc_remove", "doc_log", "factory_get", "data-part", "data-tip", "data-block", "text/markdown", "760 px", "fixed_missing", "fixed_changed", "word: true", "Как писать"]) expect(page, word).toContain(word);
    expect(RULES.split("\n").filter((l) => l.includes("fleet://guide/docs"))).toHaveLength(1);
    expect(RULES).toContain("doc_list {place}");
    expect(RULES.length).toBeLessThanOrEqual(4096);
  });

  // Правил записи в справке нет: их даёт сам Claude Code (дизайн «Память флота»)
  // чьё: сверка закреплённого 12 дек. — четыре указания дизайнов документов, не сказанные сессии на памяти
  it("сессии на памяти страница «Память» и описание memory_word говорят: строка «нарушена», адрес записи, слово у предложения, сайт — папка памяти", () => {
    const page = GUIDES_MEMORY.find((g) => g.uri === "fleet://guide/memory")!.text;
    expect(page).toContain("впиши сразу под её заголовком строку «нарушена: что и где расходится»");
    expect(page).toContain("page/имя файла без «.md»");
    expect(page).toContain("Пишешь предложение с его слов — тоже сначала memory_word");
    expect(page).toContain("Сайт проекта — папка sites/имя в папке памяти проекта");
    expect(page).not.toContain("site_publish");
    expect(toolText(contract.tools().find((d) => d.name === "memory.word")!)).toContain("перед предложением (секция 🟡), которое пишешь с его слов");
    // сессии без памяти проекта этих разделов нет: её документы ведёт страница «Документы»
    expect(GUIDES.find((g) => g.uri === "fleet://guide/memory")!.text).not.toContain("## Сайт");
  });

  it("страница «Память»: три слоя, пути к сырью и правило «пишут семейства из списка мастерской» без имён моделей; инструкции ведут на неё одной строкой", async () => {
    const page = (await rpc(stand(), "resources/read", { uri: "fleet://guide/memory" }, "klaptop", SESSION)).result.contents[0].text as string;
    for (const word of ["Ядро", "Записи", "Сырьё", "session_history", "points_list", "семейств из списка мастерской", "не состояние работы"]) expect(page, word).toContain(word);
    expect(page).not.toMatch(/claude-|opus|fable|sonnet|haiku/i);
    expect(RULES.split("\n").filter((l) => l.includes("fleet://guide/memory"))).toHaveLength(1);
    expect(RULES.length).toBeLessThanOrEqual(4096);
  });

  // чьё: код — дизайн «Разговор голосом»: сказанное голосом приходит в теге <voice>; о нём говорит блок входящего, справка архитектуры называет тег
  it("голос: тег <voice> назван только в блоке «Что приходит во ввод», строка «сказанное голосом» одна; справка архитектуры называет <voice>", () => {
    const lines = RULES.split("\n");
    const head = lines.indexOf("Что приходит во ввод");
    const tail = lines.indexOf("", head);
    expect(head).toBeGreaterThan(0);
    const voiced = lines.flatMap((l, i) => (l.includes("<voice>") ? [i] : []));
    expect(voiced.length).toBeGreaterThan(0);
    for (const i of voiced) expect(i > head && i < tail, `строка ${i} о <voice> вне блока входящего`).toBe(true);
    expect(lines.filter((l) => l.includes("сказанное голосом"))).toHaveLength(1);
    expect(RULES.length).toBeLessThanOrEqual(4096);
    expect(GUIDES.find((g) => g.uri === "fleet://guide/architecture")!.text).toContain("<voice>");
  });
});

describe("ответ инструмента — только нужное модели", () => {
  const SIG = "Eq" + "A1b2C3d4".repeat(60);
  const history = {
    events: [
      { type: "user", uuid: "u1", timestamp: "2026-11-15T20:27:54Z", session_id: "s-1", parent_tool_use_id: null, message: { role: "user", content: "проверь трафик" } },
      { type: "assistant", uuid: "a1", session_id: "s-1", parent_tool_use_id: null, parent_agent_id: null, message: { id: "msg_1", role: "assistant", stop_reason: "tool_use", stop_sequence: null, stop_details: null,
        usage: { input_tokens: 3, cache_read_input_tokens: 184_220, output_tokens: 412 }, context_management: null,
        content: [{ type: "thinking", thinking: "", signature: SIG }, { type: "text", text: "Смотрю пакеты." }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "tshark -r dump.pcap" }, caller: { type: "direct" } }] } },
      { type: "user", uuid: "u2", session_id: "s-1", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "88 пакетов" }] } },
      { type: "result", uuid: "r1", subtype: "success", duration_ms: 4200, num_turns: 2, total_cost_usd: 0.04, usage: { input_tokens: 3 }, modelUsage: { "claude-opus-5-5": { inputTokens: 3 } }, session_id: "s-1" },
    ],
    more: false, seq: 4,
  };

  // чьё: слово пользователя 15 нояб. — «не возвращать поля бесполезные типа шифрованных»
  it("история разговора: подписей, счётчиков и пустых блоков модели нет; текст, вызовы инструментов, их ответы и номер события на месте", () => {
    expect(lean(history)).toEqual({
      events: [
        { type: "user", uuid: "u1", timestamp: "2026-11-15T20:27:54Z", message: { role: "user", content: "проверь трафик" } },
        { type: "assistant", uuid: "a1", message: { id: "msg_1", role: "assistant", content: [{ type: "text", text: "Смотрю пакеты." }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "tshark -r dump.pcap" } }] } },
        { type: "user", uuid: "u2", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "88 пакетов" }] } },
        { type: "result", uuid: "r1", subtype: "success", duration_ms: 4200, num_turns: 2, total_cost_usd: 0.04 },
      ],
      more: false, seq: 4,
    });
    const text = (toolContent(history)[0] as { text: string }).text;
    expect(text).not.toContain(SIG);
    expect(text.length).toBeLessThan(JSON.stringify(history).length / 2);
  });

  // чьё: слово пользователя 15 нояб. — «не возвращать поля бесполезные»; у записи разговора служебное — счёт токенов и то, что читатель назвал сам
  it("история записями: счёта токенов, аккаунта, разговора и сессии у записи модели нет; место, вид, текст, части ответа и итог на месте", () => {
    const base = { talk: "t-1", session: "site@laptop", at: 1 };
    const records = {
      talk: "t-1", cut: false,
      records: [
        { ...base, seq: 1, kind: "in", id: "m1", from: "~yuri@example.com", text: "проверь трафик" },
        { ...base, seq: 2, kind: "out", harness: "claude", model: "claude-opus-5-5", account: "a@example.com", project: "site", usage: { in: 3, out: 412, cached: 184_220 },
          parts: [{ t: "text", text: "Смотрю пакеты." }, { t: "call", id: "t1", tool: "Bash", kind: "command", input: { command: "tshark -r dump.pcap" } }] },
        { ...base, seq: 3, kind: "tool", id: "t1", text: "88 пакетов" },
        { ...base, seq: 4, kind: "end", stop: "done", text: "готово", ms: 4200 },
      ],
    };
    expect(lean(records)).toEqual({
      talk: "t-1", cut: false,
      records: [
        { at: 1, seq: 1, kind: "in", id: "m1", from: "~yuri@example.com", text: "проверь трафик" },
        { at: 1, seq: 2, kind: "out", model: "claude-opus-5-5", parts: [{ t: "text", text: "Смотрю пакеты." }, { t: "call", id: "t1", tool: "Bash", kind: "command", input: { command: "tshark -r dump.pcap" } }] },
        { at: 1, seq: 3, kind: "tool", id: "t1", text: "88 пакетов" },
        { at: 1, seq: 4, kind: "end", stop: "done", text: "готово", ms: 4200 },
      ],
    });
  });

  // чьё: код — какие поля записи служебные, знает договор разговора; сервер инструментов своего списка не держит
  it("история записями: любое служебное поле из списка договора пропадает из ответа, источник записи (src) — в их числе", () => {
    expect(RECORD_SERVICE).toContain("src");
    const record = { ...Object.fromEntries(RECORD_SERVICE.map((k) => [k, { v: 1 }])), talk: "t-1", seq: 1, at: 1, kind: "in", id: "m1", text: "привет" };
    expect(lean({ records: [record] })).toEqual({ records: [{ seq: 1, at: 1, kind: "in", id: "m1", text: "привет" }] });
  });

  // чьё: код — пустое вне событий разговора несёт смысл: «сессий нет», «сборка не назначена»
  it("ответ не о разговоре не меняется: пустой список и null остаются", () => {
    const list = { machines: [], sessions: [], stable: null, title: "" };
    expect(lean(list)).toEqual(list);
    expect(toolContent({ ok: 1 })).toEqual([{ type: "text", text: '{"ok":1}' }]);
  });

  // чьё: код — картинка идёт модели блоком изображения; файл, который вернул скрипт, — его содержимое
  it("команда вернула картинку и текстовый файл: картинка — блоком изображения, содержимое файла не вырезано", () => {
    const file = "aGVsbG8g".repeat(40);
    const c = toolContent({ run: "r1", state: "done", files: [{ name: "plot.png", size: 4, base64: "AAAA" }, { name: "log.txt", size: 240, base64: file }] });
    expect(c[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });
    expect(JSON.parse((c[0] as { text: string }).text).files).toEqual([{ name: "plot.png", size: 4, shown: true }, { name: "log.txt", size: 240, base64: file }]);
  });

  // чьё: слово пользователя 15 нояб. — «убедиться, что мы не гоняем мусор»
  it("любой вызов инструмента — строка журнала в истории флота: инструмент, кто звал, знаков ответа", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.test:8443/", CH_USER: "sb", CH_PASSWORD: "pw" } });
    const rows: Record<string, any>[] = [];
    s.state.net = (url, init) => {
      const q = new URL(url).searchParams.get("query") ?? "";
      if (q.startsWith("INSERT INTO sb2_log")) rows.push(JSON.parse(String(init?.body)));
      return new Response("");
    };
    // инструмента настроек у сессии нет: отказ, строки журнала тоже нет
    expect((await rpc(s, "tools/call", { name: "prefs_get", arguments: {} }, "klaptop", SESSION)).error?.code).toBe(-32602);
    await rpc(s, "tools/call", { name: "fleet_list", arguments: {} }, "klaptop", SESSION);
    const got = await rpc(s, "tools/call", { name: "ledger_read", arguments: {} }, "klaptop", SESSION);
    const sent = (got.result.content[0].text as string).length;
    const line = rows.find((r) => JSON.parse(r.data).tool === "ledger_read");
    expect(line).toMatchObject({ fleet: s.fleet, machine: "laptop", part: "services", msg: "tool", session: "site@laptop", level: "info" });
    expect(JSON.parse(line!.data)).toMatchObject({ tool: "ledger_read", ok: true, chars: sent });
    expect(rows).toHaveLength(2);
  });
});

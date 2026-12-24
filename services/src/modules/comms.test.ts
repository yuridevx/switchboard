// Эталоны дизайна «Связь сессий и знание о флоте»: что сервер инструментов отдаёт модели.
import { ANSWER_MAX, buildsList, contract, logQuery, RECORD_SERVICE, type RequestDef, RULES, sessionHistory, toolName, z } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { type Stand, stand } from "../../test/stand.ts";
import { GUIDES, RULES_OUT } from "./mcp/guide.ts";
import { lean, toolContent } from "./mcp/mcp.ts";

type Rpc = { result?: any; error?: { code: number; message: string } };
async function rpc(s: Stand, method: string, params: unknown, as = "kanya1", extra: Record<string, string> = {}) {
  const res = await s.http("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + s.key(as), ...extra }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return await res.json<Rpc>();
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
    for (const kind of ["task", "message", "result", "news", "wake"]) expect(RULES).toContain(`- ${kind}`);
    // файл и сайт человеку — инструментами: правила называют оба
    for (const tool of ["file_send", "site_publish"]) expect(names(RULES)).toContain(tool);
    // чьё: проба 23 дек. (page/d-direction) — без этой строки «слова моего не ждать» читалось и как «выложи» или «закажи платное»: 9 ответов из 43
    expect(RULES).toContain("Необратимое — по слову человека");
    // чьё: совет 24 дек. — у сессии без человека вопрос инструментом получает отказ: строка называет, кого спросить
    expect(RULES).toContain("спроси того, кто дал дело; спросить некого — тикетом на доску человека");
  });

  // чьё: слово владельца — дизайн «Память в git»: сессия на памяти читает о памяти, а не о документах, которых у неё нет; прежний путь — прежний текст
  it("текст проекта сессии называют записями памяти: в инструкциях и на странице «Память» нет взятия и записи документов и кусочка профиля; страницы «Документы» нет", async () => {
    const s = stand();
    const read = async (uri: string) => await rpc(s, "resources/read", { uri }, "klaptop", SESSION);
    const rules = (await rpc(s, "initialize", {}, "klaptop", SESSION)).result.instructions as string;
    const page = (await read("fleet://guide/memory")).result.contents[0].text as string;
    for (const text of [rules, page]) for (const word of ["doc_take", "doc_put", "doc_list", "fleet://guide/docs", "кусочка профиля", "Claude Code"]) expect(text, word).not.toContain(word);
    expect(page).toContain("сообщением памяти");
    expect((await read("fleet://guide/docs")).error?.message).toContain("fleet://guide/memory");
  });

  // чьё: код — сервер один для сессий флота и внешнего Claude
  it("подключился внешний Claude по пропуску человека — инструкции без позывного, родителя и входящего", async () => {
    const got = (await rpc(stand(), "initialize", {})).result;
    expect(got.instructions).toBe(RULES_OUT);
    // чьё: совет 24 дек. — необратимое и внешнему Claude
    expect(RULES_OUT).toContain("- Необратимое — по слову человека об этом самом деле");
    for (const word of ["позывной ты знаешь", "родител", "<fleet", "дочь"]) expect(RULES_OUT).not.toContain(word);
    const all = known();
    for (const n of names(RULES_OUT)) expect(all.has(n), n).toBe(true);
  });

  // чьё: слово пользователя 15 нояб. — «MCP API с докой, архитектурой и best practice»
  // страница «Мастерская» — дизайн мастерской, слово владельца 10 дек.
  it("справка: страниц четыре — практики, архитектура, память и мастерская; каждый названный инструмент есть в договоре; незнакомая страница — отказ со списком", async () => {
    const s = stand();
    const list = (await rpc(s, "resources/list", {}, "klaptop", SESSION)).result.resources as { uri: string; name: string }[];
    expect(list.map((r) => r.uri)).toEqual(["fleet://guide/practices", "fleet://guide/architecture", "fleet://guide/memory", "fleet://guide/workshop"]);
    const page = (await rpc(s, "resources/read", { uri: "fleet://guide/practices" }, "klaptop", SESSION)).result.contents[0];
    expect(page).toMatchObject({ uri: "fleet://guide/practices", mimeType: "text/markdown", text: GUIDES[0]!.text });
    expect((await rpc(s, "resources/read", { uri: "fleet://guide/tools" }, "klaptop", SESSION)).error?.message).toContain("fleet://guide/architecture");
    const all = known();
    for (const g of GUIDES) for (const n of names(g.text)) expect(all.has(n), `${g.uri}: ${n}`).toBe(true);
  });

  // Правил записи в справке нет: их даёт сам Claude Code (дизайн «Память флота»)
  // чьё: сверка памяти 12 дек. — указания, не сказанные сессии на памяти; слово владельца 24 дек. — «видение или направление… не директивные и гибкие»
  it("страница «Память» говорит об адресе записи, папке сайта и направлении; строка о необратимом — в инструкциях", () => {
    const page = GUIDES.find((g) => g.uri === "fleet://guide/memory")!.text;
    expect(page).toContain("page/имя файла без «.md»");
    expect(page).toContain("Сайт проекта — папка sites/имя в папке памяти проекта");
    expect(page).not.toContain("site_publish");
    expect(page).toContain("одна запись, memory/direction.md в папке памяти");
    expect(RULES).toContain("- Необратимое — по слову человека об этом самом деле или по обязанности твоей роли");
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

  // чьё: слово пользователя 15 нояб. — «не возвращать поля бесполезные типа шифрованных»
  it("подписи и шифрованной строки в ответе нет — ни полем, ни в списке; остальное на месте", () => {
    const got = { rows: [{ name: "a", signature: SIG }, SIG], note: "текст" };
    expect(lean(got)).toEqual({ rows: [{ name: "a" }], note: "текст" });
    expect((toolContent(got)[0] as { text: string }).text).not.toContain(SIG);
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
  it("история записями: любое служебное поле из списка договора пропадает из ответа", () => {
    const record = { ...Object.fromEntries(RECORD_SERVICE.map((k) => [k, { v: 1 }])), talk: "t-1", seq: 1, at: 1, kind: "in", id: "m1", text: "привет" };
    expect(lean({ records: [record] })).toEqual({ records: [{ seq: 1, at: 1, kind: "in", id: "m1", text: "привет" }] });
  });

  // чьё: код — пустое в ответе несёт смысл: «сессий нет», «сборка не назначена»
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

  // чьё: page/d-one-api, «Ответ влезает»: за неделю 834 из 1861 чтений разговора модель получила файлом вместо ответа
  it("длинный разговор входит в ход: остались последние записи и cut; чтение с before и с after доходит до края без пропусков, беды — при своих записях", () => {
    const all = Array.from({ length: 200 }, (_, i) => ({ talk: "t-1", session: "site@laptop", at: i, seq: i + 1, kind: "in", id: `m${i + 1}`, text: "я".repeat(900) }));
    const troubles = [0, 1, 100, 199, 200].map((after) => ({ after, at: after, level: "warn", msg: "беда" }));
    const read = (input: { before?: number; after?: number }) => {
      const own = all.filter((r) => r.seq < (input.before ?? Infinity) && r.seq > (input.after ?? 0));
      const [part] = toolContent({ talk: "t-1", records: own, cut: false, troubles: troubles.filter((t) => t.after >= (own[0]?.seq ?? 0) || t.after === 0) }, sessionHistory, { type: "session.history", ...input });
      const text = (part as { text: string }).text;
      expect(text.length).toBeLessThanOrEqual(ANSWER_MAX);
      return JSON.parse(text) as { records: Array<{ seq: number }>; cut: boolean; troubles: Array<{ after: number }> };
    };
    const first = read({}), seqs = (r: { records: Array<{ seq: number }> }) => r.records.map((x) => x.seq);
    expect([first.cut, seqs(first).at(-1), first.records.length > 40, first.troubles.map((t) => t.after)]).toEqual([true, 200, true, [199, 200]]);
    const back = [...seqs(first)];
    for (let r = first; r.cut; back.unshift(...seqs(r))) r = read({ before: back[0]! });
    expect(back).toEqual(all.map((r) => r.seq));
    const ahead: number[] = [];
    for (let r = read({ after: 0 }); ; r = read({ after: ahead.at(-1)! })) {
      expect(r.troubles.every((t) => t.after <= seqs(r).at(-1)!)).toBe(true);
      ahead.push(...seqs(r));
      if (!r.cut) break;
    }
    expect(ahead).toEqual(all.map((r) => r.seq));
  });

  // чьё: page/d-one-api — одна строка остаётся всегда; списки новыми вперёд теряют старый край, и дальше читают с before
  it("журналы и сборки: остаются новые строки; одна длиннее предела — отдаётся одна; ответ короче предела не тронут", () => {
    const rows = (n: number, size: number) => Array.from({ length: n }, (_, i) => ({ at: n - i, msg: "x y ".repeat(size / 4) }));
    const told = (raw: object, def: RequestDef<any, any>) => JSON.parse((toolContent(raw, def, { type: def.name })[0] as { text: string }).text);
    const got = told({ lines: rows(300, 1_000), cut: false }, logQuery);
    expect([got.cut, got.lines[0].at, got.lines.length]).toEqual([true, 300, expect.any(Number)]);
    expect(got.lines.length).toBeGreaterThan(40);
    expect(told({ lines: rows(2, 60_000), cut: false }, logQuery).lines.map((l: { at: number }) => l.at)).toEqual([2]);
    expect(told({ stable: 9, pins: {}, builds: rows(100, 1_000), programs: [] }, buildsList)).toMatchObject({ stable: 9, cut: true, programs: [] });
    // харнес назвал свой предел в байтах: ответ, вложенный строкой JSON, в него входит (замер 23 дек.: agy — 10 240 байт, Codex — 40 000)
    const cyr = { lines: rows(300, 1_000).map((r) => ({ ...r, msg: "\"я\" ".repeat(250) })), cut: false }, [part] = toolContent(cyr, logQuery, { type: "log.query" }, 39_000);
    const bytes = new TextEncoder().encode(JSON.stringify((part as { text: string }).text)).length;
    expect([bytes <= 39_000, bytes > 35_000]).toEqual([true, true]);
    const short = { lines: rows(3, 100), cut: false };
    expect(told(short, logQuery)).toEqual(short);
  });

  it("список, который укорачивают, есть в ответе своего запроса", () => {
    const long = contract.tools().filter((d) => d.long);
    expect(long.map((d) => d.name).sort()).toEqual(["builds.list", "fleet.list", "ledger.read", "log.query", "machine.journal", "points.list", "session.history"]);
    for (const d of long) for (const name of [d.long!.list, d.long!.beside ?? d.long!.list]) expect((d.output as unknown as { shape: object }).shape, d.name).toHaveProperty(name);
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

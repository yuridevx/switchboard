// Эталоны модуля памяти машины (дизайн «память проекта — папка в git», шаг 4). Стенд — настоящее ядро и модули, поддельные SDK, agy и службы; git — настоящий,
// удалённый репозиторий — папка (memory-world.ts). Ожидания — по сигналам стенда: строка журнала модуля, ввод у процесса.
// чьё: слово пользователя 10 дек. — «Работать через сообщения на новом шагу не хуки. На антигравити и клауди».
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OUTER_MS } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as memory } from "../src/modules/memory/memory.ts";
import { make as model } from "../src/modules/model/model.ts";
import { Disk } from "../src/core/store.ts";
import { FakeHolders, stand, until, type FakeQuery, type Stand } from "../stand/index.ts";
import * as git from "@memory/git";
import { READ_MS, Refusal } from "@sb/protocol";
import { world } from "./memory-world.ts";

// настоящий git, а сколько раз ветка сравнена — счётом вызовов
vi.mock("@memory/git", async (load) => { const real = await load<typeof git>(), { signal } = await import("../stand/index.ts"); return { ...real, changed: vi.fn(real.changed), branch: vi.fn(real.branch), history: vi.fn(real.history), clone: vi.fn(real.clone), receive: vi.fn((...a: Parameters<typeof git.receive>) => real.receive(...a).finally(signal)), fetch: vi.fn(real.fetch), head: vi.fn(real.head), addCopy: vi.fn(real.addCopy) }; });

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
  vi.unstubAllEnvs();
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const FABLE = "claude-fable-5-2";
const NEON = "gemini-4-neon-high";
const CLAUDE = { key: "claude", model: FABLE };
const GEMINI = { key: "gemini", model: NEON };
/** Репозиторий памяти флота и адрес папки проекта «site» в нём. */
const REPO = "team/kit";
const record = (name: string, tags: string[], body: string, type = "fact") => `---\nname: ${name}\ndescription: о чём ${name}\ntype: ${type}\ntags: [${tags.join(", ")}]\n---\n${body}\n`;
const END = "Конец памяти. Дальше — сообщение, на которое нужно ответить.";

const { base, remote, commit, sh } = world([["seed", "начало", {
  "fleet/CLAUDE.md": "Общие инструкции флота\n",
  "fleet/memory/queue.md": record("queue", [], "На флот выкладывает только CI."),
  "fleet/skills/report/SKILL.md": "---\nname: report\ndescription: Когда пишешь итог выкладки\n---\nПорядок отчёта.\n",
  "site/CLAUDE.md": "Инструкции проекта\n",
  "site/memory/ports.md": record("ports", ["ui"], "## Порт стенда {#port}\nпорт 8799"),
  "site/memory/direction.md": record("direction", ["db"], "Сайт — для мастерских, а не для магазина."),
  "site/memory/base.md": record("base", ["db"], "База на машине db1."),
  "other/memory/secret.md": record("secret", [], "Чужой проект."),
}]]);
/** Чужой коммит в ветке памяти: файлы по путям репозитория. */
const push = (files: Record<string, string>) => commit(["seed", "правка", files])[0]!;

/** Определение проекта, каким его отдают службы: оно есть только у проекта «site»; папку проекта называет запись проекта. */

/** before — что в ответах служб другое ещё до старта Host. */
async function fleet(o: Parameters<typeof stand>[0] = {}, before: (h: Stand["services"]["handlers"]) => void = () => {}): Promise<Stand> {
  st = await stand({ home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model(), memory({ url: () => remote })], start: false, ...o });
  const h = st.services.handlers;
  h["keys.list"] = () => ({ keys: [
    { name: "a@example.com", protocol: "claude", at: 1, tail: "tail", channels: { fable: { mode: "auto" }, other: { mode: "auto" } } },
    { name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" },
  ] });
  h["keys.models"] = (f: any) => ({ models: f.name === "gemini" ? [{ id: NEON, window: 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }] });
  h["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], repo: `${REPO}/site` }, { id: "free", name: "Без определения", members: [], repo: `${REPO}/site` }, { id: "bare", name: "Без папки", members: [] }, { id: "empty", name: "Тоже без папки", members: [] }] });
  h["github.token"] = () => ({ token: "t", expires: Number.MAX_SAFE_INTEGER });
  h["repos.get"] = () => ({ repos: [] });
  h["work.dictionary"] = () => ({ kinds: [], places: [], tags: [], asks: [] });
  before(h);
  await st.kernel.start();
  return st;
}

const session = () => st!.kernel.sessions.get(CS)!;
const copy = () => join(st!.home, "memory", "copies", session().rec.serial);
/** Строки журнала модуля памяти о сессии: why — что он сделал. */
/** Коммит, который сессии дан: до него копия дошла. */
const givenTo = () => st!.stored("host-memory").sessions[CS]?.at;
const told = (why: string) => st!.journal().filter((l) => l.msg === "memory" && l.why === why);
/** Сессия открыта и догнала ветку: раздача, которую зовёт вставший процесс, позади — дальше копию двигает только тест. */
const opened = async (name: string, spec: Record<string, unknown>) => {
  const dealt = () => vi.mocked(git.receive).mock.settledResults.filter((r) => r.type !== "incomplete").length, had = dealt(), s = await st!.open(name, { project: "site", ...spec }, PULT);
  await until(() => dealt() > had, `${name} догнала ветку`);
  return s;
};
const open = (spec: Record<string, unknown>, tags: string[] = ["ui"]) => opened("site", { tags, ...spec });
const tell = async (text: string) => expect((await st!.request("message", { to: CS, text }, PULT)).ok).toBe(true);
/** Сообщение принято процессом Claude Code: его содержимое блоками. */
const said = async (text: string): Promise<Array<{ type: string; text: string }>> => {
  const n = st!.proc(CS).inputs.length;
  await tell(text);
  await until(() => st!.proc(CS).inputs.length > n, `сообщение «${text}» у процесса`);
  const c = st!.proc(CS).inputs[n]!.message.content;
  return typeof c === "string" ? [{ type: "text", text: c }] : (c as Array<{ type: string; text: string }>);
};
const optsOf = (q: FakeQuery) => q.options as unknown as { plugins?: Array<{ path: string }>; settings?: Record<string, unknown>; systemPrompt: { append?: string }; hooks?: Record<string, unknown> };
const changed = () => st!.link.deliver({ type: "changed", what: `memory/${REPO}` });

describe("память сессии: она целиком — вложением перед первым сообщением", () => {
  it("Claude Code: память целиком пришла блоком текста перед словами первого сообщения; добавок к системному промпту от документов и кусочков нет, точек хода документов нет, встроенная память выключена", async () => {
    await fleet();
    const { q } = await open(CLAUDE);
    const content = await said("привет");
    expect(content).toHaveLength(2);
    expect(content[1]).toEqual({ type: "text", text: "привет" });
    const text = content[0]!.text;
    expect(text.startsWith(`<fleet kind="memory">\n# Память проекта «site»`)).toBe(true);
    expect(text.endsWith(END)).toBe(true);
    // пути — от корня копии сессии; пишет — модель из списка сильных
    expect(text).toContain(`папка ${copy()}`);
    expect(text).toContain("Ты её читаешь и пишешь");
    // инструкции обеих папок: общая, затем проект
    expect(text.indexOf("### fleet/CLAUDE.md\nОбщие инструкции флота")).toBeGreaterThan(0);
    expect(text.indexOf("### site/CLAUDE.md\nИнструкции проекта")).toBeGreaterThan(text.indexOf("### fleet/CLAUDE.md"));
    // из чего память собрана — в строке журнала о том, что она встала во ввод: живая проверка читает её, а не пересказ модели
    expect(told("start")).toMatchObject([{ instructions: ["fleet/CLAUDE.md", "site/CLAUDE.md"], records: expect.any(Number) }]);
    expect(told("start")[0]!.records).toBeGreaterThan(0);
    // направление — целиком и мимо тегов; индекс — по тегам сессии: запись без тегов идёт каждому, запись чужого тега и чужого проекта — нет
    expect(text).toContain("## Направление (запись site/memory/direction.md)\nСайт — для мастерских, а не для магазина.\n");
    expect(text).not.toContain("порт 8799");
    expect(text).toContain("- fleet/memory/queue.md — queue: о чём queue");
    expect(text).toContain("- site/memory/ports.md — ports: о чём ports");
    expect(text).not.toContain("base");
    expect(text).not.toContain("secret");
    expect(existsSync(join(copy(), "other"))).toBe(false);

    const o = optsOf(q);
    // памяти в системном промпте нет: она пришла сообщением
    expect(o.systemPrompt?.append ?? "").not.toContain("порт 8799");
    // хуки о сжатии и о пачке вызовов — свои у движка: точек модулей нет
    expect(Object.keys(o.hooks ?? {})).toEqual(["PostCompact", "PreCompact", "PostToolBatch"]);
    expect(o.settings).toMatchObject({ autoMemoryEnabled: false });
    expect(o.settings).not.toHaveProperty("autoMemoryDirectory");

    // память — один раз: второе сообщение её не несёт
    await st!.turn(CS);
    expect(await said("ещё")).toEqual([{ type: "text", text: "ещё" }]);
  });

  // чьё: слово пользователя 16 дек. — «Запись должна быть разрешена для всех моделей астра и гемини»: сессии на Gemini сказано, что писать можно
  it("agy: память целиком пришла ресурсом перед словами первого сообщения; модели Gemini сказано, что память она читает и пишет", async () => {
    await fleet();
    const { s } = await open(GEMINI);
    await until(() => !!st!.agy(CS) && s.state === "idle", "agy готов");
    await tell("привет");
    await until(() => st!.agy(CS).prompts.length === 1, "ход у agy");
    const [res, words] = st!.agy(CS).prompts[0]!.prompt as Array<{ type: string; text?: string; resource?: { uri: string; text: string } }>;
    expect(words).toEqual({ type: "text", text: "привет" });
    expect(res!.resource!.uri).toBe("fleet://memory");
    const text = res!.resource!.text;
    expect(text.startsWith(`<fleet kind="memory">\n# Память проекта «site»`)).toBe(true);
    expect(text.endsWith(END)).toBe(true);
    expect(text).toContain("Ты её читаешь и пишешь обычными инструментами файлов; коммит делает машина");
    expect(text).not.toContain("Записывать в неё на твоей модели нельзя");
    expect(text).toContain("- site/memory/ports.md — ports: о чём ports");
  });

  // чьё: дизайн «Паритет харнесов», кусок 2 — после очистки у сессии на Antigravity память приходит заново, как у Claude
  it("agy: разговор начат заново — память целиком приходит снова, ресурсом перед словами следующего сообщения нового разговора", async () => {
    await fleet();
    const { s } = await open(GEMINI);
    await until(() => !!st!.agy(CS) && s.state === "idle", "agy готов");
    const agy = st!.agy(CS);
    await tell("привет");
    await until(() => agy.prompts.length === 1, "ход у agy");
    agy.say("готово");
    agy.end("end_turn", { inputTokens: 10, outputTokens: 2 });
    await until(() => s.state === "idle" && st!.talk().some((r) => r.kind === "end"), "ход кончился");
    const was = agy.sid;
    await st!.kernel.sessions.get(CS)!.act("clear", []);
    await until(() => told("clear").length === 1, "память собрана после очистки");
    await tell("дальше");
    await until(() => agy.prompts.length === 2, "ход нового разговора у agy");
    const next = agy.prompts[1] as { sessionId: string; prompt: Array<{ type: string; text?: string; resource?: { uri: string; text: string } }> };
    expect([next.sessionId === agy.sid, agy.sid === was]).toEqual([true, false]);
    expect(next.prompt.map((b) => b.resource?.uri ?? b.text)).toEqual(["fleet://memory", "дальше"]);
    expect(next.prompt[0]!.resource!.text).toContain("- site/memory/ports.md — ports: о чём ports");
  });
});

describe("скилы памяти", () => {
  // чьё: дизайн «Скилы — одна система на все модели» (слово владельца 22 дек.): Claude получает скилы тем же текстом, что GPT и Gemini
  it("Claude Code: скилы — строками сообщения памяти, плагинов в запуске нет; встроенная память выключена", async () => {
    await fleet();
    const { q } = await open(CLAUDE);
    const [mem] = await said("привет");
    expect(mem!.text).toContain("## Скилы\n- report — Когда пишешь итог выкладки (файл fleet/skills/report/SKILL.md)");
    expect(optsOf(q).plugins).toBeUndefined();
    expect(optsOf(q).settings).toMatchObject({ autoMemoryEnabled: false });
    expect(existsSync(join(copy(), "fleet", "skills", "report", "SKILL.md"))).toBe(true);
  });

  it("меню «/»: memory.skills отдаёт тот же список — имя и когда брать; сессия не на памяти — пусто, а не отказ", async () => {
    await fleet();
    await open(CLAUDE);
    expect(await st!.request("memory.skills", { to: CS }, PULT)).toMatchObject({ ok: true, result: { skills: [{ name: "report", about: "Когда пишешь итог выкладки" }] } });
    push({ "site/skills/deploy/SKILL.md": "---\nname: deploy\ndescription: Когда выкладываешь сайт\n---\nПорядок.\n" });
    changed();
    await until(() => told("changed").length === 1, "правки ветки получены");
    expect(await st!.request("memory.skills", { to: CS }, PULT)).toMatchObject({ result: { skills: [{ name: "report" }, { name: "deploy" }] } });
  });

  it("agy: скилы — строками сообщения памяти: имя, когда брать, файл", async () => {
    await fleet();
    const { s } = await open(GEMINI);
    await until(() => !!st!.agy(CS) && s.state === "idle", "agy готов");
    await tell("привет");
    await until(() => st!.agy(CS).prompts.length === 1, "ход у agy");
    const text = (st!.agy(CS).prompts[0]!.prompt[0] as unknown as { resource: { text: string } }).resource.text;
    expect(text).toContain("## Скилы\n- report — Когда пишешь итог выкладки (файл fleet/skills/report/SKILL.md)");
  });

  it("«память изменилась» со скилами: agy получает строки «Новый скил» и «Скил изменён»", async () => {
    const skill = (name: string, about: string, body: string) => `---\nname: ${name}\ndescription: ${about}\n---\n${body}\n`;
    const files = { "fleet/skills/report/SKILL.md": skill("report", "Когда пишешь итог выкладки", "Порядок отчёта и число."), "fleet/skills/triage/SKILL.md": skill("triage", "Когда пришёл красный эталон", "Найти кадр.") };
    await fleet();
    const { s } = await open(GEMINI);
    await until(() => !!st!.agy(CS) && s.state === "idle", "agy готов");
    await tell("привет");
    await until(() => st!.agy(CS).prompts.length === 1, "ход у agy");
    st!.agy(CS).end();
    await until(() => s.state === "idle", "ход у agy кончен");
    push(files);
    changed();
    await until(() => told("changed").length === 1, "правки ветки получены");
    expect(told("changed")[0]).toMatchObject({ callsign: CS });
    await tell("что нового?");
    await until(() => st!.agy(CS).prompts.length === 2, "второй ход у agy");
    const text = (st!.agy(CS).prompts[1]!.prompt[0] as unknown as { resource: { text: string } }).resource.text;
    expect(text).toBe(`<fleet kind="memory">\nПамять проекта изменилась:\n- Скил изменён: report — Когда пишешь итог выкладки (файл fleet/skills/report/SKILL.md)\n- Новый скил: triage — Когда пришёл красный эталон (файл fleet/skills/triage/SKILL.md)\n</fleet>\n${END}`);
  });

  it("«память изменилась» со скилами у Claude Code: новый и изменённый — строкой на ближайшем шаге; изменённые инструкции — новым текстом", async () => {
    await fleet();
    await open(CLAUDE);
    await said("привет");
    await st!.turn(CS);
    const change = async (n: number, files: Record<string, string>) => { push(files); changed(); await until(() => told("changed").length === n, "правки ветки получены"); };
    await change(1, { "fleet/skills/triage/SKILL.md": "---\nname: triage\ndescription: Когда пришёл красный эталон\n---\nНайти кадр.\n" });
    expect((await said("а теперь?"))[0]!.text).toContain("- Новый скил: triage — Когда пришёл красный эталон (файл fleet/skills/triage/SKILL.md)");
    await st!.turn(CS);
    await change(2, { "fleet/skills/triage/SKILL.md": "---\nname: triage\ndescription: Когда пришёл красный эталон\n---\nНайти кадр и число.\n" });
    expect((await said("и ещё?"))[0]!.text).toContain("- Скил изменён: triage — Когда пришёл красный эталон (файл fleet/skills/triage/SKILL.md)");
    await st!.turn(CS);
    await change(3, { "site/CLAUDE.md": "Другие инструкции\n" });
    expect((await said("правила?"))[0]!.text).toContain("\n- Инструкции изменены (файл site/CLAUDE.md):\nДругие инструкции\n</fleet>");
  });
});

describe("после сжатия и когда ветка ушла вперёд", () => {
  it("отметка сжатия в разговоре: память целиком приходит снова, со следующим сообщением", async () => {
    await fleet();
    await open(CLAUDE);
    await said("привет");
    await st!.turn(CS, [{ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto", pre_tokens: 120_000, post_tokens: 9_000 } }], "");
    await until(() => told("compact").length === 1, "память собрана после сжатия");
    const content = await said("дальше");
    expect(content).toHaveLength(2);
    expect(content[0]!.text.startsWith(`<fleet kind="memory">\n# Память проекта «site»`)).toBe(true);
    expect(content[0]!.text).toContain("- site/memory/ports.md — ports: о чём ports");
    expect(content[1]).toEqual({ type: "text", text: "дальше" });
  });

  // чьё: находка 23 дек. — после переезда сессию сжали до первого сообщения, и у восьми сессий в разговоре лежали две полные копии памяти
  it("сжатие раньше первого сообщения: с приказом память не уходит, первое сообщение несёт её один раз", async () => {
    await fleet();
    const { s } = await open(CLAUDE);
    const proc = st!.proc(CS), full = () => proc.inputs.filter((i) => JSON.stringify(i.message.content).includes("# Память проекта «site»")).length;
    expect(await st!.request("session.call", { to: CS, method: "compact" }, PULT)).toMatchObject({ ok: true });
    await until(() => proc.inputs.length === 1, "приказ у процесса");
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy", "сжатие идёт");
    await st!.settle(CS);
    expect(proc.inputs.map((i) => i.message.content)).toEqual(["/compact"]);
    await st!.turn(CS, [{ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 120_000, post_tokens: 9_000 } }], "");
    await until(() => told("compact").length === 1, "память собрана после сжатия");
    expect((await said("привет")).map((c) => c.text.split("\n")[1])).toEqual(["# Память проекта «site»", undefined]);
    await st!.turn(CS);
    expect([await said("ещё"), full()]).toEqual([[{ type: "text", text: "ещё" }], 1]);
  });

  it("кадр «память изменилась»: новая запись по тегу сессии приходит вложением, запись чужого тега — нет; свободную сессию вложение не будит", async () => {
    await fleet();
    const { s } = await open(CLAUDE);
    await said("привет");
    await st!.turn(CS);
    const had = st!.proc(CS).inputs.length;
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1."), "site/memory/dump.md": record("dump", ["db"], "Дамп по ночам.") });
    changed();
    await until(() => told("changed").length === 1, "правки ветки получены");
    expect(told("changed")[0]).toMatchObject({ callsign: CS, at: tip });
    // свободную сессию вложение не будит: процессу ничего не ушло, хода нет
    expect(st!.proc(CS).inputs).toHaveLength(had);
    expect(s.state).toBe("idle");
    // копия получила правки: запись открывается по пути из сообщения
    expect(existsSync(join(copy(), "site", "memory", "stand.md"))).toBe(true);
    expect(st!.stored("host-memory").sessions[CS]).toMatchObject({ repo: REPO, roots: ["fleet", "site"], at: tip });

    const content = await said("что нового?");
    expect(content).toHaveLength(2);
    expect(content[0]!.text).toBe(`<fleet kind="memory">\nПамять проекта изменилась:\n- Новая запись: site/memory/stand.md — stand: о чём stand\n</fleet>\n${END}`);
    await st!.turn(CS);

    // изменилось только чужое по тегам: копия на новом коммите, сессии сказать нечего
    const next = push({ "site/memory/dump2.md": record("dump2", ["db"], "Ещё дамп.") });
    changed();
    await until(() => givenTo() === next, "вторые правки получены");
    // чьё: разбор журнала 23 дек. (pmx6r0757-w1096) — каждая шестая строка флота говорила, что сказать нечего
    expect(told("changed")).toHaveLength(1);
    expect(await said("а теперь?")).toEqual([{ type: "text", text: "а теперь?" }]);
  });

  // чьё: тикет pmx6r0757-w1108 — журнал 23 дек.: 87 % раздач не дали сессии ни строки, а git на каждую копию шёл трижды
  it("ветка папок сессии не меняла: её копия остаётся на своём коммите, а неушедшая правка в ней уходит; следующая правка папки приходит", async () => {
    await fleet();
    await open(CLAUDE);
    await said("привет");
    await st!.turn(CS);
    const head = () => sh(copy(), ["rev-parse", "HEAD"]), was = head();
    push({ "other/memory/more.md": record("more", [], "Чужая запись.") });
    const receive = vi.mocked(git.receive).getMockImplementation()!;
    const dealt = new Promise((done) => vi.mocked(git.receive).mockImplementationOnce(async (...a) => { const r = await receive(...a); done(r); return r; }));
    changed();
    expect(await dealt).toEqual({});
    // правка появилась мимо хода: своей записи ей ждать неоткуда, кроме сигнала о ветке
    writeFileSync(join(copy(), "site", "memory", "own.md"), record("own", ["ui"], "Своя запись."));
    expect(head()).toBe(was);
    push({ "other/memory/more2.md": record("more2", [], "Ещё чужая.") });
    changed();
    await until(() => told("write").length === 1, "неушедшая правка отправлена");
    expect(told("write")[0]).toMatchObject({ state: "sent" });
    const next = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    await until(() => givenTo() === next, "правка папки получена");
    expect([head(), existsSync(join(copy(), "site", "memory", "stand.md"))]).toEqual([next, true]);
  });

  // чьё: дизайн «Скилы — одна система», секция «Правка скила доходит вдвое быстрее»: сравнение версий — одно на все сессии
  it("одна правка ветки двум сессиям с разными тегами: ветка сравнена один раз, разница у каждой своя; следующая правка сравнивается заново", async () => {
    await fleet();
    await open(CLAUDE, ["ui"]);
    await opened("base", { tags: ["db"], ...CLAUDE });
    const texts = async (cs: string) => {
      const n = st!.proc(cs).inputs.length;
      expect((await st!.request("message", { to: cs, text: "что нового?" }, PULT)).ok).toBe(true);
      await until(() => st!.proc(cs).inputs.length > n, `сообщение у ${cs}`);
      const c = st!.proc(cs).inputs[n]!.message.content as string | Array<{ text: string }>;
      await st!.turn(cs);
      return typeof c === "string" ? [c] : c.map((b) => b.text);
    };
    for (const cs of [CS, "base@laptop"]) await texts(cs);
    vi.mocked(git.changed).mockClear();
    for (const [n, name] of [[2, "one"], [4, "two"]] as const) {
      push({ [`site/memory/ui-${name}.md`]: record(`ui-${name}`, ["ui"], "Экран."), [`site/memory/db-${name}.md`]: record(`db-${name}`, ["db"], "База.") });
      changed();
      await until(() => told("changed").length === n, "правка у обеих сессий");
      expect(git.changed).toHaveBeenCalledTimes(n / 2);
      const [ui, db] = [(await texts(CS))[0]!, (await texts("base@laptop"))[0]!];
      expect([ui.includes(`ui-${name}`), ui.includes(`db-${name}`), db.includes(`ui-${name}`), db.includes(`db-${name}`)]).toEqual([true, false, false, true]);
    }
  });

  // чьё: факт 18 дек. 2026 — 34 копии: коммит в ветку раздавался копиям 11 с, открытие сессии стояло в той же очереди
  // клона за раздачей и трижды подряд не уложилось в предел вклада в запуск («compose не вернулся за 12 с»). Экран — чьё: код: он перечитывает
  // запись, пока коммит раздаётся копиям
  it("раздача правок ветки живым сессиям не держит ни открытия сессии, ни чтения экрана: она стоит на первой копии, а память новой сессии собрана и экрану отвечено; отпущена — дошла до всех", async () => {
    await fleet();
    const names = ["site", "s1"];
    for (const name of names) await opened(name, { tags: ["ui"], ...CLAUDE });
    const { receive } = await vi.importActual<typeof git>("@memory/git");
    let free = () => {};
    const gate = new Promise<void>((done) => (free = done)), dealing = new Promise<void>((begun) => vi.mocked(git.receive).mockImplementationOnce(async (...a) => (begun(), await gate, receive(...a))));
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    await dealing;
    await st!.open("late", { project: "site", tags: ["ui"], ...CLAUDE }, PULT);
    expect(await st!.request("memory.log", { to: "@laptop", project: "site" }, ".memory")).toMatchObject({ ok: true });
    expect([told("prepared").at(-1)!.callsign, told("changed").length]).toEqual(["late@laptop", 0]);
    free();
    await until(() => told("changed").length === names.length, "раздача дошла до всех копий");
    // раздача не потеряна: каждая копия стоит на коммите ветки
    expect(told("changed").map((l) => l.at)).toEqual(names.map(() => tip));
  });

  // чьё: факт 23 дек. 2026, дев-флот — экран прислал два десятка чтений ветки по 1–2 с, десять открытий стояли за ними до 32 с и не уложились
  // в предел вклада в запуск («compose не вернулся за 12 с»)
  it("чтение экрана идёт и не кончается — открытие сессии и правка другой его не ждут; кончилось — отвечено", async () => {
    await fleet();
    await open(CLAUDE);
    const { history } = await vi.importActual<typeof git>("@memory/git");
    let free = () => {};
    const gate = new Promise<void>((done) => (free = done)), reading = new Promise<void>((begun) => vi.mocked(git.history).mockImplementationOnce(async (...a) => (begun(), await gate, history(...a))));
    const book = st!.request("memory.book", { to: "@laptop", project: "site" }, ".memory");
    await reading;
    await st!.open("late", { project: "site", tags: ["ui"], ...CLAUDE }, PULT);
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    await until(() => givenTo() === tip, "правка дошла мимо чтения");
    free();
    expect(await book).toMatchObject({ ok: true });
  });

  // чьё: факт 31 дек. 2026 (pmx6r0757-w1670) — запись одной сессии держала очередь клона полторы минуты, карта ждала её пустой до двух
  it("очередь клона занята — экрану отвечено нынешней веткой, не дожидаясь её", async () => {
    await fleet();
    await open(CLAUDE);
    const { fetch } = await vi.importActual<typeof git>("@memory/git");
    let free = () => {};
    const gate = new Promise<void>((done) => (free = done)), busy = new Promise<void>((begun) => vi.mocked(git.fetch).mockImplementationOnce(async (...a) => (begun(), await gate, fetch(...a))));
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    await busy;
    expect(await st!.request("memory.book", { to: "@laptop", project: "site" }, ".memory")).toMatchObject({ ok: true, result: { docs: expect.arrayContaining([expect.objectContaining({ id: "stand", hash: tip })]) } });
    expect(givenTo()).not.toBe(tip);
    free();
    await until(() => givenTo() === tip, "правка дошла до копии");
  });

  // чьё: факт 23 дек. 2026, дев-флот — страница бросала чтение на каждый кадр «изменилось» и слала новое; машина доделывала все
  it("одинаковые чтения сходятся: идущее и одно ждущее на всех; спросивший после коммита получает его", async () => {
    await fleet();
    await open(CLAUDE);
    vi.mocked(git.history).mockClear();
    const book = () => st!.request("memory.book", { to: "@laptop", project: "site" }, ".memory");
    const first = book();
    await until(() => vi.mocked(git.history).mock.calls.length === 1, "первое чтение идёт");
    const early = Array.from({ length: 10 }, book);
    push({ "site/memory/late.md": record("late", ["ui"], "Пришла посреди чтений.") });
    changed();
    const late = Array.from({ length: 10 }, book);
    await first;
    for (const r of await Promise.all([...early, ...late])) expect(r).toMatchObject({ ok: true, result: { docs: expect.arrayContaining([expect.objectContaining({ id: "late" })]) } });
    expect(git.history).toHaveBeenCalledTimes(2);
  });

  // чьё: проба приёмки 23 дек. 2026 — вопрос, пришедший между выбором операции из очереди и её началом, подменял ей получение ветки тем, что
  // стоит за ней: операция ждала его, оно — её, и память машины вставала до перезапуска Host. Сдвиг — в тактах между вопросом и концом получения, в обе стороны
  it("раздача правок: второй вопрос приходит в любом такте у конца получения ветки — очередь идёт дальше", async () => {
    const ask = async () => void changed();
    await fleet();
    await open(CLAUDE);
    const { fetch } = await vi.importActual<typeof git>("@memory/git");
    // без правки очередь встаёт на такте −5; каждый такт — два чтения настоящим git, на Windows сорок тактов идут 13–20 с
    for (let shift = -8; shift < 4; shift++) {
      let got = () => {}, end = () => {};
      const here = new Promise<void>((r) => (got = r)), gate = new Promise<void>((r) => (end = r));
      vi.mocked(git.fetch).mockImplementationOnce(async (...a) => { const r = await fetch(...a); got(); await gate; return r; });
      const first = ask();
      await here;
      if (shift < 0) end();
      for (let n = shift; n < 0; n++) await null;
      const second = ask();
      for (let n = 0; n < shift; n++) await null;
      end();
      await Promise.all([first, second]);
    }
    // очередь жива: за всеми, кто в ней стоял, встаёт и открывается новая сессия
    await st!.open("late", { project: "site", tags: ["ui"], ...CLAUDE }, PULT);
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    await until(() => told("changed").filter((l) => l.at === tip).length === 2, "правка дошла до обеих сессий");
  });

  // чьё: находка совета о сборке 123 (18 дек. 2026) — каждый сигнал о ветке клал раздачу на копию, дубли не сводились
  it("сигналы о ветке подряд: ветка получена один раз, ждущая раздача у копии одна — получений в копию не больше, чем сигналов врозь; копия стоит на последнем коммите", async () => {
    const trace = join(base, "trace.jsonl");
    vi.stubEnv("GIT_TRACE2_EVENT", trace);
    await fleet();
    await open(CLAUDE);
    /** Получения ветки в копию: запуски git checkout -q, как их пишет сам git. Устройство: возьмёт копия ветку другой командой — сменится слово здесь. */
    const merges = () => (existsSync(trace) ? readFileSync(trace, "utf8") : "").split("\n").filter((l) => l.includes(`"event":"start"`) && l.includes(`"checkout","-q"`)).length;
    const had = merges();
    vi.mocked(git.fetch).mockClear();
    const first = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    changed();
    changed();
    await until(() => givenTo() === first, "копия на первом коммите");
    // следующий сигнал встаёт в очередь клона за всем, что в ней ждёт: его раздача — знак, что прежние прошли
    const tip = push({ "site/memory/stand2.md": record("stand2", ["ui"], "Стенд на машине s2.") });
    changed();
    await until(() => givenTo() === tip, "копия на последнем коммите");
    // три сигнала подряд — одно получение, четвёртый — второе
    expect(merges() - had).toBe(2);
    expect(git.fetch).toHaveBeenCalledTimes(2);
    rmSync(trace);
  });

  it("первое получение ветки упало, получение второго сигнала прошло: копия на последнем коммите, о сбое одна строка", async () => {
    await fleet();
    // вход в git спрашивается у служб на каждое получение: первое получение теста ждёт ответа, который придёт отказом
    let asked = 0, gate: Promise<never> | undefined, fail = (_: Error) => {};
    st!.services.handlers["github.token"] = () => (asked++, gate ?? { token: "t", expires: 0 });
    await open(CLAUDE);
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    const n = asked;
    gate = new Promise<never>((_, no) => (fail = no));
    changed();
    await until(() => asked > n, "первое получение спросило вход в git");
    gate = undefined;
    changed();
    fail(new Error("службы не ответили"));
    await until(() => givenTo() === tip, "копия на последнем коммите");
    expect(st!.journal().filter((l) => l.msg === "memory" && l.level === "warn").map((l) => l.why)).toEqual(["правки ветки не получены — module_failed: службы не ответили"]);
  });

  // чьё: код — отказ получения ветки слышат все, кто его ждёт: экран — ответом, раздача — строкой журнала
  it("получение ветки отказало: каждое чтение экрана отвечает его словами, раздача пишет их одной строкой на получение, сколько бы сессий ни ждало; ветка ответила — работа идёт", async () => {
    await fleet();
    await open(CLAUDE);
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    const { fetch, head } = await vi.importActual<typeof git>("@memory/git");
    for (const f of [git.fetch, git.head]) vi.mocked(f).mockRejectedValue(new Refusal("github_failed", "ветка не отвечает"));
    changed();
    changed();
    const book = () => st!.request("memory.book", { to: "@laptop", project: "site" }, ".memory");
    for (const r of await Promise.all([book(), book()])) expect(r).toMatchObject({ ok: false, error: "github_failed", why: "ветка не отвечает" });
    const warned = () => st!.journal().filter((l) => l.msg === "memory" && l.level === "warn").map((l) => [l.callsign, l.word, l.why]);
    await until(() => warned().length > 0, "раздача назвала отказ");
    vi.mocked(git.fetch).mockImplementation(fetch);
    vi.mocked(git.head).mockImplementation(head);
    expect(await book()).toMatchObject({ ok: true, result: { docs: expect.arrayContaining([expect.objectContaining({ id: "stand" })]) } });
    changed();
    await until(() => givenTo() === tip, "копия на последнем коммите");
    // сигналов было два: второй мог застать первое получение ещё не начатым
    expect([...new Set(warned().map((x) => JSON.stringify(x)))]).toEqual([JSON.stringify([undefined, "github_failed", "правки ветки не получены — github_failed: ветка не отвечает"])]);
    expect(warned().length).toBeLessThanOrEqual(2);
  });

  // чьё: приёмка code-trim 23 дек. (pmx6r0757-w1108) — три сессии ждали одного получения и давали три строки о его сбое
  it("сессий три, получение упало один раз — строка о сбое одна; следующий сигнал доводит правку", async () => {
    await fleet();
    await open(CLAUDE);
    for (const name of ["two", "three"]) await st!.open(name, { project: "site", tags: ["ui"], ...CLAUDE }, PULT);
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    vi.mocked(git.fetch).mockRejectedValueOnce(new Refusal("github_failed", "ветка не отвечает"));
    changed();
    const warned = () => st!.journal().filter((l) => l.msg === "memory" && l.level === "warn").map((l) => l.why);
    await until(() => warned().length > 0, "раздача назвала отказ");
    changed();
    await until(() => givenTo() === tip, "копия на последнем коммите");
    expect(warned()).toEqual(["правки ветки не получены — github_failed: ветка не отвечает"]);
  });

  // чьё: приёмка code-trim 23 дек. (pmx6r0757-w1108) — текст записи был от одного коммита, а номер от следующего
  it("ветка ушла посреди чтения экрана: ответ весь об одном коммите", async () => {
    await fleet();
    await open(CLAUDE);
    const { branch } = await vi.importActual<typeof git>("@memory/git");
    const was = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    await until(() => givenTo() === was, "первая правка");
    vi.mocked(git.branch).mockImplementationOnce(async (...a) => {
      const got = await branch(...a), next = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s2.") });
      changed();
      await until(() => givenTo() === next, "правка дошла посреди чтения");
      return got;
    });
    const r = await st!.request("memory.book", { to: "@laptop", project: "site" }, ".memory");
    expect((r.result as { docs: { id: string; hash: string }[] }).docs.find((d) => d.id === "stand")).toMatchObject({ hash: was, rev: 1 });
  });

  it("остановка Host: раздача, ждавшая в очереди клона, отпадает молча — строки «правки ветки не получены» в журнале нет", async () => {
    await fleet();
    await open(CLAUDE);
    push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    await st!.kernel.shutdown("подмена");
    expect(st!.journal().filter((l) => l.msg === "memory" && l.level === "warn").map((l) => l.why)).toEqual([]);
  });

  it("подмена Host: «что дано» поднято из раздела сессии — на восстановлении связи сессия получает разницу с того коммита; процесс тот же, память целиком второй раз не идёт", async () => {
    const old = await fleet();
    await open(CLAUDE);
    await said("привет");
    await old.turn(CS);
    const given = old.stored("host-memory").sessions[CS].at;
    await old.kernel.shutdown("подмена");
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    await fleet({ home: old.home, holders: old.holders });
    await until(() => told("changed").length === 1, "правки ветки получены после подмены");
    expect(told("changed")[0]).toMatchObject({ from: given, at: tip });
    const content = await said("что нового?");
    expect(content.map((c) => c.text.split("\n")[1])).toEqual(["Память проекта изменилась:", undefined]);
    expect(told("start")).toHaveLength(1);
  });

  it("подмена Host, а целое собрано прежней сборкой из других разделов: процессу — целое вместо разницы, один раз и без хода", async () => {
    const old = await fleet();
    await open(CLAUDE);
    await said("привет");
    await old.turn(CS);
    old.kernel.disk.section("host-memory", session().rec.serial).update((g: any) => ({ ...g, full: JSON.stringify(JSON.parse(g.full).with(3, ["instructions", "records", "skills"])) }));
    await old.kernel.shutdown("подмена");
    push({ "site/memory/direction.md": record("direction", [], "Сайт — для мастерских.") });
    await fleet({ home: old.home, holders: old.holders });
    await until(() => told("parts").length === 1, "целое ушло");
    expect(session().state).toBe("idle");
    const content = await said("что нового?");
    expect(content.map((c) => c.text.split("\n")[1])).toEqual(["# Память проекта «site»", undefined]);
    expect(content[0]!.text).toContain("## Направление (запись site/memory/direction.md)\nСайт — для мастерских.");
    await st!.turn(CS);
    // дальше — разницей
    push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    changed();
    await until(() => told("changed").length === 1, "разница");
    expect((await said("ещё")).map((c) => c.text.split("\n")[1])).toEqual(["Память проекта изменилась:", undefined]);
    expect(told("parts")).toHaveLength(1);
  });
});

// чьё: слово владельца «Память приходит сообщением на новом шаге» — целиком в начале разговора, после очистки и сжатия; находка
// pmx6r0757-w584 — с 12 дек. 98 повторов у 76 сессий, у sbdev около 155 тысяч знаков каждый
describe("новый процесс прежнего разговора: память целиком в нём уже есть", () => {
  const heads = (content: Array<{ text: string }>) => content.map((c) => c.text.split("\n")[1]);
  const FULL = "# Память проекта «site»", NEWS = "Память проекта изменилась:";
  const restart = async (between: () => unknown = () => {}) => {
    expect((await st!.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    await between();
    expect((await st!.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    await until(() => session().state === "idle", "процесс поднят заново");
  };
  const to = async (patch: Record<string, string>) => {
    expect((await st!.request("session.update", { to: CS, patch }, PULT)).ok).toBe(true);
    await until(() => session().state === "idle", "смена");
  };
  const begun = async () => {
    await fleet();
    await open(CLAUDE);
    expect(heads(await said("привет"))).toEqual([FULL, undefined]);
    await st!.turn(CS);
  };

  it("остановлена и поднята: приходит только разница с тем, что дано; ничего не изменилось — ничего", async () => {
    await begun();
    const given = st!.stored("host-memory").sessions[CS].at;
    await restart();
    expect(heads(await said("ещё"))).toEqual([undefined]);
    await st!.turn(CS);
    let tip = "";
    await restart(() => (tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") })));
    await until(() => told("changed").length === 1, "разница после запуска");
    expect(told("changed")[0]).toMatchObject({ from: given, at: tip });
    expect(heads(await said("что нового?"))).toEqual([NEWS, undefined]);
    expect(told("start")).toHaveLength(1);
  });

  // чьё: договор смены, «Память проекта» — вернувшийся на свою память получает разницу от того, что давали ему, а не ушедшему
  it("сменили харнес и вернулись: новому — целиком, вернувшемуся — только правки, пришедшие без него", async () => {
    await begun();
    await to(GEMINI);
    await until(() => told("start").length === 2, "память целиком у agy");
    push({ "site/memory/new.md": record("new", ["ui"], "новое") });
    changed();
    await until(() => told("changed").length === 1, "правка у agy");
    await tell("дальше");
    const agy = st!.agy(CS);
    await until(() => agy.prompts.length === 1, "ход agy");
    expect(JSON.stringify(agy.prompts[0]!.prompt)).toContain(FULL);
    agy.say("да");
    agy.end();
    await until(() => session().state === "idle", "ход agy кончен");
    await to(CLAUDE);
    await until(() => told("changed").length === 2, "разница вернувшемуся");
    const content = await said("ещё");
    expect(heads(content).filter((h) => h === FULL || h === NEWS)).toEqual([NEWS]);
    expect(JSON.stringify(content)).toContain("site/memory/new.md");
  });

  // чьё: договор смены, «Память проекта» — «пишешь/читаешь» меняется со сменой модели
  it("модель сменили на ходу, право писать память у новой другое: сессия узнаёт строкой, целиком память не приходит", async () => {
    await fleet();
    const small = "claude-haiku-4-5";
    st!.services.handlers["keys.models"] = () => ({ models: [{ id: FABLE, window: 1_000_000 }, { id: small, window: 1_000_000 }] });
    await open(CLAUDE);
    await said("привет");
    await st!.turn(CS);
    expect((await st!.request("session.update", { to: CS, patch: { model: small } }, PULT)).ok).toBe(true);
    const news = async () => (await said("ещё")).filter((c) => c.text.startsWith("<fleet kind=\"memory\">")).map((c) => c.text);
    await st!.settle(CS);
    const [line, ...rest] = await news();
    expect([rest, line!.split("\n")[1], line!.includes("Записывать в неё на твоей модели нельзя"), line!.length < 1000]).toEqual([[], NEWS, true, true]);
  });

  it("процесс вышел раньше первого хода: память целиком — один раз", async () => {
    await fleet();
    await open(CLAUDE);
    await restart();
    const content = await said("привет");
    expect(heads(content)).toEqual([FULL, undefined]);
  });

  it("пока сессия стояла, ей сменили теги — целиком: разница с прежними тегами неполна", async () => {
    await begun();
    await restart(async () => expect((await st!.request("session.update", { to: CS, patch: { tags: ["db"] } }, PULT)).ok).toBe(true));
    const content = await said("ещё");
    expect(heads(content)).toEqual([FULL, undefined]);
    expect(content[0]!.text).toContain("site/memory/base.md");
  });

  // чьё: приёмка w646 (code-trim, 22 дек.) — метка называет, из чего собрано целое: без раздела скилов оно другое
  it("прежнее целое собрано из других разделов — целиком, один раз; следующий запуск — снова разницей", async () => {
    await begun();
    const mine = () => st!.kernel.disk.section("host-memory", session().rec.serial);
    await restart(() => mine().update((g: any) => ({ ...g, full: JSON.stringify(JSON.parse(g.full).slice(0, 3)) })));
    const content = await said("ещё");
    expect(heads(content)).toEqual([FULL, undefined]);
    expect(content[0]!.text).toContain("## Скилы\n- report — ");
    await st!.turn(CS);
    await restart();
    expect(heads(await said("и ещё"))).toEqual([undefined]);
  });

  // чьё: сведение w646 (code-trim, 22 дек.) — смена модели правит в метке право, а не состав: иначе целое без скилов числилось бы полным
  it.each([["то же", "claude-opus-5-5"], ["другое", "claude-haiku-4-5"]])("прежнее целое без раздела скилов, модель сменили, право писать — %s: новый процесс получает память целиком", async (_word, model) => {
    await begun();
    st!.services.handlers["keys.models"] = () => ({ models: [FABLE, model].map((id) => ({ id, window: 1_000_000 })) });
    st!.kernel.disk.section("host-memory", session().rec.serial).update((g: any) => ({ ...g, full: JSON.stringify(JSON.parse(g.full).slice(0, 3)) }));
    expect((await st!.request("session.update", { to: CS, patch: { model } }, PULT)).ok).toBe(true);
    await st!.settle(CS);
    await restart();
    const content = await said("ещё");
    expect(heads(content)).toContain(FULL);
    expect(content.find((c) => c.text.includes(FULL))!.text).toContain("## Скилы\n- report — ");
  });

  it("откат к сообщению — целиком: он мог унести и память, и её правки; следующий запуск — снова разницей", async () => {
    await begun();
    const talk = [["h1", "user", "привет"], ["a1", "assistant", "да"], ["h2", "user", "дальше"], ["a2", "assistant", "сделал"]].map(([uuid, role, text]) => ({ type: role, uuid, message: { role, content: [{ type: "text", text }] } }));
    Object.assign(st!.sdk, { functions: new Proxy({}, { get: (_t, name) => async () => (name === "getSessionMessages" ? talk : {}) }) });
    expect(await st!.request("session.rewind", { to: CS, upto: "h2" }, PULT)).toMatchObject({ ok: true, result: { gone: 1 } });
    await until(() => session().state === "idle", "процесс поднят на обрезанном разговоре");
    expect(heads(await said("ещё"))).toEqual([FULL, undefined]);
    // разговор пошёл дальше отката: память в нём снова есть
    await st!.turn(CS, [{ type: "assistant", uuid: "a3", message: { role: "assistant", content: [{ type: "text", text: "ок" }] } }]);
    await restart();
    expect(heads(await said("и ещё"))).toEqual([undefined]);
  });
});

describe("ключ, проект и копия", () => {
  it("проект с папкой в записи проекта и без определения: сессия получает память целиком", async () => {
    await fleet();
    await open({ ...CLAUDE, project: "free" });
    const content = await said("привет");
    expect(content).toHaveLength(2);
    expect(content[0]!.text.startsWith(`<fleet kind="memory">\n# Память проекта «site»`)).toBe(true);
    expect(content[0]!.text).toContain("site/memory/ports.md");
    expect(st!.stored("host-memory").sessions[CS]).toMatchObject({ repo: REPO, roots: ["fleet", "site"] });
  });

  // чьё: решение хозяйки уборки 22 дек. (тикет pmx6r0757-w477) — «память всегда»: ключа у сессии нет, решает запись проекта
  it("память — у каждой сессии проекта с папкой; у сессии без проекта и у проекта без папки памяти нет: открыта без отказа, вложения и копии нет, встроенная память выключена", async () => {
    await fleet();
    for (const [name, spec] of [["alone", {}], ["bare", { project: "bare" }]] as const) {
      const { q, proc } = await st!.open(name, { ...spec, ...CLAUDE }, PULT);
      expect(optsOf(q).settings).toMatchObject({ autoMemoryEnabled: false });
      expect((await st!.request("message", { to: `${name}@laptop`, text: "привет" }, PULT)).ok).toBe(true);
      await until(() => proc.inputs.length === 1, `сообщение у ${name}`);
      expect(JSON.stringify(proc.inputs[0])).not.toContain("Память проекта");
      expect(st!.stored("host-memory").sessions?.[`${name}@laptop`]).toBeUndefined();
    }
    expect(existsSync(join(st!.home, "memory", "copies"))).toBe(false);
  });

  // чьё: дизайн «непрерываемый флот», секция «Смена настроек не перезапускает» (слово владельца 11 дек.)
  it("проект сменили у живой сессии: перезапуска нет, папки памяти ждут нового процесса; прежнюю копию процесс ещё читает, новый её убирает; в проекте с папкой память есть снова", async () => {
    await fleet();
    await open(CLAUDE);
    const dir = copy(), spawns = st!.holders.spawns.length;
    const move = async (project: string) => ((await st!.request("session.update", { to: CS, patch: { project } }, PULT)).result as { later: string[] }).later;
    expect(await move("bare")).toEqual(["project"]);
    await st!.proc(CS).settle();
    expect([st!.holders.spawns.length, session().rec.after, session().rec.waits, existsSync(join(dir, "site", "memory", "ports.md"))]).toEqual([spawns, undefined, ["project"], true]);
    await session().restart(PULT);
    await until(() => told("copy_removed").length === 1, "копия убрана");
    expect([st!.holders.spawns.length, session().rec.waits, existsSync(dir), st!.stored("host-memory").sessions[CS]]).toEqual([spawns + 1, undefined, false, undefined]);
    // папки нет ни у прежнего проекта, ни у нового — ждать нечего; у нового есть — память придёт с новым процессом
    expect(await move("empty")).toEqual([]);
    expect(await move("site")).toEqual(["project"]);
    await session().restart(PULT);
    await until(() => told("start").length === 2, "память встала во ввод нового процесса");
    expect(existsSync(join(copy(), "site", "memory", "ports.md"))).toBe(true);
  });

  // чьё: устав — «система ловит, агент чинит»: молчание служб не роняет сессию, которая уже есть
  it("флот не назвал проекты: первое открытие — отказ; прежняя сессия поднимается со своей копией, причина в журнале", async () => {
    await fleet();
    await open(CLAUDE);
    const people = st!.services.handlers["people.list"]!;
    st!.services.handlers["people.list"] = () => { throw new Refusal("offline", "службы не ответили"); };
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "late", cwd: st!.dir, project: "site", ...CLAUDE } }, PULT)).toMatchObject({ ok: false });
    await session().restart(PULT);
    await until(() => session().state === "idle", "сессия поднята");
    expect(existsSync(join(copy(), "site", "memory", "ports.md"))).toBe(true);
    expect(st!.journal().filter((l) => l.msg === "memory" && l.level === "warn").map((l) => l.why)).toEqual([expect.stringContaining("папка памяти проекта не узнана")]);
    st!.services.handlers["people.list"] = people;
  });

  // чьё: опыт в коробке 23 дек. 2026 (98af269e) — после перезагрузки машины, пока флот молчал, такая сессия встала без памяти проекта, и модель её не видела
  it("флот не назвал проекты, а памяти сессии ещё не давали: после перезагрузки она failed со словами, а не без памяти; запуск после ответа флота поднимает её с её разговором и с памятью; сессия без проекта встаёт", async () => {
    const holders = new FakeHolders(), NONE = "none@laptop", silent = () => { throw new Refusal("offline", "службы не ответили"); };
    // папки у проекта пока нет: разговор сессии начат без памяти
    const old = await fleet({ holders }, (h) => { h["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] }); });
    await st!.open("site", { project: "site", tags: ["ui"], ...CLAUDE }, PULT);
    await st!.open("none", CLAUDE, PULT);
    await said("привет");
    await old.turn(CS);
    expect(old.stored("host-memory").sessions[CS]).toBeUndefined();
    const talk = session().rec.sessionId;
    await old.kernel.shutdown("перезагрузка машины");
    await holders.reboot();
    let answer: unknown;
    await fleet({ home: old.home, holders }, (h) => { answer = h["people.list"]; h["people.list"] = silent; });
    await until(() => st!.kernel.sessions.get(NONE)!.state === "idle" && session().state !== "starting", "сессии подняты или отказали");
    expect([session().state, session().rec.error]).toEqual(["failed", expect.stringContaining("службы не ответили")]);
    st!.services.handlers["people.list"] = answer as typeof silent;
    expect(await st!.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await until(() => session().state === "idle", "сессия поднята");
    // разговор прежний, память в нём — перед первым же сообщением
    expect((st!.sdk.of(CS).at(-1)!.options as { resume?: string }).resume).toBe(talk);
    expect((await said("порт?")).map((c) => c.text.split("\n")[1])).toEqual(["# Память проекта «site»", undefined]);
  });

  // чьё: опыт в коробке 23 дек. 2026 — флот висел дольше предела вклада, и после перезагрузки машины все её сессии с памятью встали в failed
  it.each([
    ["флот висит, git отвечает", "fleet"],
    ["git висит, флот отвечает", "git"],
  ] as const)("после перезагрузки машины %s: сессия с данной памятью через 5 с встаёт со своим разговором и своей копией; память целиком второй раз не идёт, правки ветки приходят разницей, когда внешнее ответило", async (_name, hung) => {
    const holders = new FakeHolders(), old = await fleet({ holders });
    await open(CLAUDE);
    await said("привет");
    await old.turn(CS);
    const talk = session().rec.sessionId, given = old.stored("host-memory").sessions[CS];
    await old.kernel.shutdown("перезагрузка машины");
    await holders.reboot();
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") });
    // висящий git: получение ветки ждёт файла free
    const free = join(old.home, "free"), clones = join(old.home, "memory", "clones");
    if (hung === "git") sh(join(clones, readdirSync(clones)[0]!), ["config", "remote.origin.uploadpack", `while [ ! -e ${JSON.stringify(free.replaceAll("\\", "/"))} ]; do sleep 0.1; done; git-upload-pack`]);
    const asked = new Set<string>();
    let answer = () => {};
    const wait = new Promise<void>((r) => (answer = r));
    const up = fleet({ home: old.home, holders }, (h) => {
      for (const name of ["people.list", "work.dictionary", "github.token"] as const) {
        const was = h[name]!;
        h[name] = async (f: any) => { asked.add(name); if (hung === "fleet") await wait; return (was as any)(f); };
      }
    });
    // вопросы к флоту идут разом: словарь не ждёт ответа о проектах. Токен спрашивают перед самым получением ветки
    await until(() => (hung === "git" ? asked.has("github.token") : asked.has("people.list") && asked.has("work.dictionary")), "запуск ждёт внешнего");
    st!.clock.advance(5_000);
    await up;
    await until(() => session().state === "idle", "сессия поднята");
    expect((st!.sdk.of(CS).at(-1)!.options as { resume?: string }).resume).toBe(talk);
    expect(st!.stored("host-memory").sessions[CS]).toMatchObject({ at: given.at, full: given.full });
    expect(await said("ты здесь?")).toEqual([{ type: "text", text: "ты здесь?" }]);
    answer();
    writeFileSync(free, "");
    changed();
    await until(() => told("changed").length > 0, "разница пришла");
    expect(told("changed")[0]).toMatchObject({ from: given.at, at: tip });
  });

  // чьё: чтение совета 23 дек. 2026 (pmx6r0757-w952) — у ожидания в очереди клона свой предел
  it("служба не отвечает на вопрос о входе в git: к пределу раздача отказывает словом, а следующая за ней идёт", async () => {
    await fleet();
    let hold = false, asked = 0;
    st!.services.handlers["github.token"] = () => (asked++, hold ? new Promise(() => {}) : { token: "t", expires: 0 });
    await open(CLAUDE);
    const tip = push({ "site/memory/stand.md": record("stand", ["ui"], "Стенд на машине s1.") }), n = asked;
    hold = true;
    changed();
    await until(() => asked > n, "вход спрошен");
    hold = false;
    st!.clock.advance(READ_MS);
    await until(() => st!.journal().some((l) => l.msg === "memory" && l.level === "warn"), "отказ в журнале");
    expect(st!.journal().filter((l) => l.msg === "memory" && l.level === "warn")).toMatchObject([{ word: "timeout", why: expect.stringContaining(`служба не дала вход в ${REPO} в предел`) }]);
    changed();
    await until(() => givenTo() === tip, "копия на последнем коммите");
  });

  // чьё: замер 23 дек. 2026 — при 40 открытиях разом чтение своих копий по одной занимало до 9 с из 12 с предела вклада
  it("очередь клона стоит на чужом получении ветки: открытие, у которого копия уже есть, читает её и не ждёт", async () => {
    await fleet();
    // токен всегда просрочен: каждое получение ветки спрашивает вход
    let hold = false, free = () => {};
    const gate = new Promise<void>((r) => (free = r)), NEXT = "next@laptop";
    st!.services.handlers["github.token"] = async () => { if (hold) await gate; return { token: "t", expires: 0 }; };
    await open(CLAUDE);
    const dictionary = st!.services.handlers["work.dictionary"]!;
    let answer = () => {};
    const asked = new Promise<void>((r) => (answer = r));
    st!.services.handlers["work.dictionary"] = async (f: any) => { await asked; return (dictionary as any)(f); };
    const tokens = () => st!.services.of("github.token").length, was = tokens();
    const next = st!.request("session.open", { to: "@laptop", spec: { name: "next", cwd: st!.dir, project: "site", tags: ["ui"], ...CLAUDE } }, PULT);
    // вход под ветку второй спрошен: её получение идёт, право писать ещё не названо. За ним встаёт раздача первой
    await until(() => tokens() === was + 1, "ветка для второй сессии получается");
    hold = true;
    changed();
    await until(() => tokens() === was + 2, "получение ветки висит");
    answer();
    expect(await next).toMatchObject({ ok: true });
    await until(() => told("start").some((l) => l.callsign === NEXT), "память во вводе");
    hold = false;
    free();
  });

  // чьё: находка code-4, 24 дек. — открытие ждало сеть, пока его не снимал предел вклада в запуск
  it("получение ветки висит, а клон на машине есть: новая сессия встаёт на том, что он несёт; пришла ветка — разница у неё без сигнала флота", async () => {
    await fleet();
    let hold = false, free = () => {};
    const gate = new Promise<void>((r) => (free = r)), NEXT = "next@laptop";
    st!.services.handlers["github.token"] = async () => { if (hold) await gate; return { token: "t", expires: 0 }; };
    await open(CLAUDE);
    // чужая правка уже в ветке, а этой машине о ней не сказали
    push({ "site/memory/late.md": record("late", ["ui"], "Пришло позже.") });
    hold = true;
    const next = st!.request("session.open", { to: "@laptop", spec: { name: "next", cwd: st!.dir, project: "site", tags: ["ui"], ...CLAUDE } }, PULT);
    await until(() => st!.clock.pending().includes(OUTER_MS), "открытие ждёт ветку");
    st!.clock.advance(OUTER_MS);
    expect(await next).toMatchObject({ ok: true });
    await until(() => told("start").some((l) => l.callsign === NEXT), "память во вводе");
    const late = join(st!.home, "memory", "copies", st!.kernel.sessions.get(NEXT)!.rec.serial, "site", "memory", "late.md");
    expect(existsSync(late)).toBe(false);
    hold = false;
    free();
    await until(() => told("changed").some((l) => l.callsign === NEXT), "разница дошла до новой сессии");
    expect(existsSync(late)).toBe(true);
  });

  // чьё: приёмка code-triage, 24 дек. 2026 — права на ветку нет: прежняя копия на машине его не обходит
  it("в доступе к памяти отказано, а клон на машине есть: новая сессия не открывается — отказ словами службы", async () => {
    await fleet();
    // срок токена вышел сразу: к открытию второй машина спрашивает его снова
    st!.services.handlers["github.token"] = () => ({ token: "t", expires: 0 });
    await open(CLAUDE);
    st!.services.handlers["github.token"] = () => { throw new Refusal("forbidden", "память проекта не ваша"); };
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "next", cwd: st!.dir, project: "site", tags: ["ui"], ...CLAUDE } }, PULT)).toMatchObject({ ok: false, error: "open_failed", why: expect.stringContaining("память проекта не ваша") });
    expect(told("start").some((l) => l.callsign === "next@laptop")).toBe(false);
  });

  // чьё: тикет pmx6r0757-w477 — в сохранённых записях сессий остались ключи memory и pieces, хозяина у них больше нет
  it("запись прежней сборки с ключами memory и pieces: перезапуск, правка и копия идут; ключи из документа копии сняты, память есть", async () => {
    await fleet();
    await open(CLAUDE);
    Object.assign(session().rec.spec, { memory: true, pieces: ["team/kit/base"] });
    session().save();
    await session().restart(PULT);
    await until(() => session().state === "idle", "сессия поднята");
    expect(await st!.request("session.update", { to: CS, patch: { title: "Другое" } }, PULT)).toMatchObject({ ok: true });
    const twin = await st!.request("session.open", { to: "@laptop", spec: { name: "twin" }, source: { session: CS } }, PULT);
    expect(twin).toMatchObject({ ok: true, result: { callsign: "twin@laptop" } });
    const spec = st!.kernel.sessions.get("twin@laptop")!.rec.spec as Record<string, unknown>;
    expect([spec.memory, spec.pieces, spec.project, spec.tags]).toEqual([undefined, undefined, "site", ["ui"]]);
    expect(st!.stored("host-memory").sessions["twin@laptop"]).toMatchObject({ repo: REPO, roots: ["fleet", "site"] });
  });

  // эталон 16 — факт: замер прода 1 дек., github.token — 10 тыс. запросов в сутки, каждый выпускает новый токен двумя походами в GitHub
  it("токен GitHub служит до своего срока: получения ветки подряд — запрос токена один; до срока меньше предела команды git — второй; в аргументах git токена нет", async () => {
    await fleet();
    const TOKEN = "секрет-токен";
    st!.services.handlers["github.token"] = () => ({ token: TOKEN, expires: st!.clock.now() + 3600_000 });
    const trace = join(st!.home, "trace");
    vi.stubEnv("GIT_TRACE2_EVENT", trace);
    await open(CLAUDE);
    const asked = () => st!.services.of("github.token").length;
    let n = 0;
    const next = async () => {
      const tip = push({ "site/memory/stand.md": record("stand", ["ui"], `Стенд, правка ${++n}.`) });
      changed();
      await until(() => givenTo() === tip, `правка ${n} в копии`);
    };
    await next();
    await next();
    expect(asked()).toBe(1);
    // до срока токена осталась минута — меньше предела одной команды git
    st!.clock.advance(3540_000);
    await next();
    expect(asked()).toBe(2);
    const ran = readFileSync(trace, "utf8");
    expect(ran).toContain('"event":"start"');
    for (const secret of [TOKEN, Buffer.from(`x-access-token:${TOKEN}`).toString("base64")]) expect(ran).not.toContain(secret);
  });

  it("копия создана с запуском процесса и убрана вместе с сессией", async () => {
    await fleet();
    await open(CLAUDE);
    const dir = copy();
    expect(existsSync(join(dir, "site", "memory", "ports.md"))).toBe(true);
    expect((await st!.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    await until(() => told("copy_removed").length === 1, "копия убрана");
    expect(existsSync(dir)).toBe(false);
    // клон машины остаётся: он общий для сессий репозитория
    expect(existsSync(join(st!.home, "memory", "clones", "team__kit", ".git"))).toBe(true);
  });

  // чьё: проба 23 дек. — модули слышали только об удалении по просьбе, и копия (8 МБ) оставалась на диске навсегда
  it("сессия кончилась иначе — копии тоже нет: уборку довёл старт нового Host; открытие отказано из-за другого модуля", async () => {
    const holders = new FakeHolders(), left = () => readdirSync(join(st!.home, "memory", "copies"));
    await fleet({ holders });
    await open(CLAUDE);
    const { home } = st!;
    expect(left()).toEqual([session().rec.serial]);
    await st!.kernel.shutdown("обновление");
    const disk = new Disk(join(home, "store"));
    disk.saveRecord({ ...disk.records()[0]!, remove: PULT });
    disk.close();
    await fleet({ holders, home });
    await until(() => told("copy_removed").length === 1, "копия убрана");
    expect([left(), st!.kernel.sessions.has(CS)]).toEqual([[], false]);
    await st!.stop();
    await fleet({ modules: [chat(), model(), memory({ url: () => remote }), { name: "bad", compose: () => { throw new Error("не собрался"); } }] });
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st!.dir, project: "site", ...CLAUDE } }, PULT)).toMatchObject({ ok: false, error: "open_failed" });
    await until(() => told("copy_removed").length === 1, "копия убрана");
    expect(left()).toEqual([]);
  });

  // чьё: проба 24 дек. 2026
  it("Host остановлен, пока заводилась копия новой сессии: недоведённой копии на диске нет", async () => {
    const old = await fleet(), real = await vi.importActual<typeof git>("@memory/git");
    let stopped: Promise<void> | undefined;
    vi.mocked(git.addCopy).mockImplementationOnce((c, s, left) => real.addCopy({ ...c, ran: (op) => { c.ran?.(op); stopped ??= old.kernel.shutdown("обновление"); } }, s, left));
    expect(await old.request("session.open", { to: "@laptop", spec: { name: "site", cwd: old.dir, project: "site", tags: ["ui"], ...CLAUDE } }, PULT)).toMatchObject({ ok: false });
    await stopped;
    expect(readdirSync(join(old.home, "memory", "copies"))).toEqual([]);
  });

  // чьё: проба 24 дек. 2026 — пустая копия ушла в ветку удалением папок всех проектов
  it("Host остановлен, пока копия стоявшей сессии заводилась заново: следующий запуск начинает её с начала, и память всех проектов в ветке цела", async () => {
    const holders = new FakeHolders();
    await fleet({ holders });
    await open(CLAUDE);
    await said("привет");
    await st!.turn(CS);
    const dir = copy(), old = st!, files = () => sh(remote, ["ls-tree", "-r", "--name-only", "main"]).split("\n"), was = files();
    expect((await old.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    // копии нет: её унёс прежний компьютер
    sh(join(old.home, "memory/clones/team__kit"), ["worktree", "remove", "--force", dir]);
    const real = await vi.importActual<typeof git>("@memory/git");
    vi.mocked(git.addCopy).mockImplementationOnce(async (c, s, left) => real.addCopy({ ...c, ran: (op) => { c.ran?.(op); void old.kernel.shutdown("обновление"); } }, s, left));
    await old.request("session.start", { to: CS }, PULT).catch(() => {});
    await old.kernel.shutdown("обновление");
    await fleet({ home: old.home, holders });
    st!.services.handlers["memory.pushed"] = () => ({ sites: [] });
    if (session().state !== "idle") await st!.request("session.start", { to: CS }, PULT);
    await until(() => session().state === "idle", "поднята");
    // недособранная копия отдала бы ветке удаление всего, чего в ней нет
    const tip = push({ "fleet/memory/more.md": record("more", ["ui"], "Ещё.") });
    changed();
    await until(() => givenTo() === tip, "правка дошла");
    expect(told("write")).toEqual([]);
    expect(files()).toEqual(expect.arrayContaining(was));
  });

  /** Первое скачивание памяти на машину идёт, пока его не отпустят: go — дальше, с отказом — сорвалось. */
  const slow = async () => {
    let go!: (e?: Error) => void;
    const wait = new Promise<Error | undefined>((r) => (go = r)), { clone } = await vi.importActual<typeof git>("@memory/git"), begun = { yes: false };
    vi.mocked(git.clone).mockImplementationOnce(async (...a) => {
      begun.yes = true;
      const e = await wait;
      if (e) throw e;
      return clone(...a);
    });
    return { go, begun };
  };
  /** Открыть сессию, пока память качается: ответ — раньше памяти. */
  const early = async (begun: { yes: boolean }) => {
    const first = st!.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st!.dir, project: "site", tags: ["ui"], ...CLAUDE } }, PULT);
    await until(() => begun.yes, "вклад памяти ждёт клон");
    await st!.clock.due(5_000);
    expect(await first).toMatchObject({ ok: true, result: { callsign: CS } });
    await until(() => !!session().row().doing, "строка говорит, чего ждёт запуск");
    expect(session().row()).toMatchObject({ state: "starting", doing: "скачивается память проекта" });
  };

  // чьё: просьба владельца 27 дек. 2026 (pmx6r0757-w1542) — на новом компьютере первая сессия дважды отказала: память качалась 45 с, а запуск ждал 12
  it("память на новый компьютер качается долго: сессия открыта с первого раза и говорит, чего ждёт; слова, сказанные за это время, приходят после памяти", async () => {
    await fleet();
    const { go, begun } = await slow();
    await early(begun);
    await tell("привет");
    // дольше любого предела вклада и запуска
    st!.clock.advance(10 * 60_000);
    expect(session().state).toBe("starting");
    go();
    await until(() => st!.sdk.of(CS).length === 1 && st!.proc(CS).inputs.length === 1, "слова у процесса");
    const got = st!.proc(CS).inputs[0]!.message.content as Array<{ text: string }>;
    expect(got.map((c) => c.text.split("\n")[1] ?? c.text)).toEqual(["# Память проекта «site»", "привет"]);
    expect(session().row().doing).not.toBe("скачивается память проекта");
    expect(session().rec.error).toBeUndefined();
    // холодный путь платит первая; вторая — тёплый: получение ветки, копия, чтение
    await st!.open("next", { project: "site", tags: ["ui"], ...CLAUDE }, PULT);
    expect(told("prepared").at(-1)).toMatchObject({ callsign: "next@laptop", cold: false, git: expect.any(Number), fetch: expect.any(Number), copy: expect.any(Number), read: expect.any(Number) });
  });

  // чьё: тот же случай — скачивание сорвалось: причина словами, повтор — запуском
  it("скачивание памяти сорвалось: сессия стоит с причиной, а запущенная снова память получает", async () => {
    await fleet();
    const { go, begun } = await slow();
    await early(begun);
    go(new Error("сеть оборвалась"));
    await until(() => session().state === "failed", "запуск отказал");
    expect(session().rec.error).toBe("память проекта не скачалась — сеть оборвалась");
    // чьё: приёмка 27 дек. 2026 — «Запустить» отвечает так же, как открытие: памяти не ждёт
    const again = await slow(), start = st!.request("session.start", { to: CS }, PULT);
    await until(() => again.begun.yes, "вклад памяти ждёт клон");
    await st!.clock.due(5_000);
    expect(await start).toMatchObject({ ok: true });
    expect(session().row()).toMatchObject({ state: "starting", doing: "скачивается память проекта" });
    again.go();
    await until(() => session().state === "idle", "поднята");
    expect(session().row().doing).toBeUndefined();
    expect((await said("привет"))[0]!.text).toContain("# Память проекта «site»");
  });

  // чьё: приёмка 27 дек. 2026 — перенос просит прежнюю машину убрать сессию, только когда здешняя встала; отказ возвращает её туда (эталон переноса —
  // «процесс здесь не встал», open.test.ts)
  it.each([["скачалась — перенос удался", undefined], ["сорвалась — отказ", new Error("сеть оборвалась")]])("сессию перенесли на компьютер, где память ещё качается: перенос ждёт исхода; память %s", async (_, broke) => {
    await fleet();
    const first = await slow();
    await early(first.begun);
    first.go(new Error("сеть оборвалась"));
    await until(() => session().state === "failed", "запуск отказал");
    const { go, begun } = await slow();
    let end: string | undefined;
    void session().start("@server", true).then(() => (end = "встала"), (e: Error) => (end = e.message));
    await until(() => begun.yes, "вклад памяти ждёт клон");
    await st!.clock.due(5_000);
    await until(() => !!session().row().doing, "строка говорит, чего ждёт запуск");
    expect(end).toBeUndefined();
    go(broke);
    await until(() => !!end, "у переноса есть исход");
    expect([end, session().state]).toEqual(broke ? ["open_failed: память проекта не скачалась — сеть оборвалась", "failed"] : ["встала", "idle"]);
  });

  // чьё: тот же случай — остановка кончает ожидание, а скачивание — общее для сессий машины — идёт дальше
  it("сессию убрали, пока память качалась: копии после неё нет, следующая встаёт на скачанном", async () => {
    await fleet();
    const { go, begun } = await slow();
    await early(begun);
    expect(await st!.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    go();
    const { s } = await st!.open("next", { project: "site", tags: ["ui"], ...CLAUDE }, PULT);
    expect(readdirSync(join(st!.home, "memory", "copies"))).toEqual([s.rec.serial]);
    expect(st!.sdk.of(CS)).toHaveLength(0);
  });

  // чьё: слово пользователя 1 дек. — теги сессии — ключ её документа; дочь наследует теги родителя
  it("теги — ключ сессии: дочь без названных тегов берёт теги родителя и получает память по ним; названные свои — остаются свои", async () => {
    await fleet();
    await open(CLAUDE, ["db"]);
    const kid = await st!.open("kid", { project: "site", ...CLAUDE }, CS), own = await st!.open("own", { project: "site", tags: ["ui"], ...CLAUDE }, CS);
    expect([session(), kid.s, own.s].map((x) => x.rec.spec.tags)).toEqual([["db"], ["db"], ["ui"]]);
  });
});

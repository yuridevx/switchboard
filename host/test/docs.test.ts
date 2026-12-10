// Эталоны машины «Документов»: живая сверка — служба отвечает, что сессия должна иметь по своим тегам, машина отдаёт разницу с тем,
// что сессии уже дано: закреплённое — в системный промпт на старте и заметкой на ходу; скилы — папкой плагина и «перечитать
// плагины»; индекс — страницами в начале разговора, на ходу — строками изменившихся документов. Документ — один файл на диске
// сессии: положить (doc.put) и взять на правку (doc.take). Источник свойства — над каждым.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DOCS_BRIEF, READ_MS, Refusal, type DocsFixed, type DocsLine, type DocsSkill } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { BRIEF_SLOTS, make as docs, type Want } from "../src/modules/docs/docs.ts";
import { make as files } from "../src/modules/files/files.ts";
import { FakeHolders, signal, stand, until, type FakeQuery, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
const servers: Server[] = [];
afterEach(async () => {
  await st?.stop();
  st = undefined;
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

const ME = "coder@laptop";
/** Закреплённое корня проекта: действует на любую сессию проекта. */
const ROOT: DocsFixed = { doc: "charter", part: "not-author", title: "Не автор", place: "", at: 1, text: "Срез проверяет не та сессия, что его писала" };
/** Закреплённое документа с тегом ui. */
const UI: DocsFixed = { doc: "d-ui", part: "buttons", title: "Кнопки", place: "ui", tag: "ui", at: 5, text: "Кнопка — одно действие" };
const SKILL: DocsSkill = { doc: "deploy", about: "Как выкладывать", rev: 1, by: "~yuri@example.com", text: "# Выкладка\nНа флот выкладывает только CI." };
const HEAD: DocsLine = { text: "# Сайт" };
const CHARTER: DocsLine = { text: "- charter — Устав фабрики", doc: "charter", rev: 1, by: "~yuri@example.com" };
const UI_LINE: DocsLine = { text: "- d-ui — Кнопки пульта", doc: "d-ui", rev: 3, by: "design@laptop" };
const EMPTY: Want = { prompt: [], skills: [], index: [], unknown: [] };

type Fn = (f: Record<string, unknown>) => unknown;
const tagsIn = (f: Record<string, unknown>) => (f.tags as string[] | undefined) ?? [];
/** Ответ службы по тегам: корень и скил — любой сессии проекта; тег ui — своё закреплённое и своя строка индекса. */
const byTags: Fn = (f) => {
  const ui = tagsIn(f).includes("ui");
  return { prompt: [ROOT, ...(ui ? [UI] : [])], skills: [SKILL], index: [HEAD, CHARTER, ...(ui ? [UI_LINE] : [])], unknown: [] } satisfies Want;
};

/** Машина с модулем документов; службы знают проект «site»; answer — ответ doc.session. home и holders — те же между
 *  перезапусками Host. */
async function fleet(answer: Fn, o: { home?: string; holders?: FakeHolders; modules?: Module[] } = {}) {
  st = await stand({ modules: [...(o.modules ?? []), docs()], home: o.home, holders: o.holders, start: false });
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "factory" }] });
  st.services.handlers["doc.session"] = answer as never;
  await st.kernel.start();
  return st;
}
const prompt = { hook_event_name: "UserPromptSubmit", prompt: "сделай срез" };
const again = (source: string) => ({ hook_event_name: "SessionStart", source });
/** Сигнал служб «в документах проекта site новое». */
const changed = (what = "docs/site") => st!.link.deliver({ type: "changed", what });
const update = (patch: Record<string, unknown>, to = ME) => st!.request("session.update", { to, patch });
const optsOf = (q: FakeQuery) => q.options as unknown as { plugins?: unknown[]; systemPrompt: { append?: string } };
/** Папка-плагин скилов проекта site на этой машине. */
const skillsDir = () => join(st!.home, "docs-skills", "site");
const skillMd = (name: string) => join(skillsDir(), "skills", name, "SKILL.md");
/** «Перечитать плагины» у процесса сессии: сколько раз позван. */
const reloads = (q: FakeQuery) => {
  const seen: number[] = [];
  (q as unknown as Record<string, unknown>).reloadPlugins = async () => {
    seen.push(1);
    signal();
    return {};
  };
  return seen;
};
const lines = (msg = "docs") => st!.journal().filter((l) => l.msg === msg);

describe("старт процесса: системный промпт, скилы, индекс", () => {
  // эталон 18 — чьё: слово пользователя 1 дек. (документы заменяют кусочки: закреплённое — в системный промпт, скилы — плагином)
  it("эталон 18 · запуск: файлы скилов на диске, плагин docs в опциях, закреплённое в системном промпте после описания системы документов", async () => {
    const s = await fleet(byTags);
    const { q } = await s.open("coder", { project: "site" });
    expect(s.services.of("doc.session")).toMatchObject([{ project: "site", tags: [] }]);
    // папка-плагин: манифест с именем docs и по файлу на скил — шапка name и description, затем текст скила
    expect(optsOf(q).plugins).toEqual([{ type: "local", path: skillsDir() }]);
    expect(JSON.parse(readFileSync(join(skillsDir(), ".claude-plugin", "plugin.json"), "utf8"))).toMatchObject({ name: "docs" });
    expect(readdirSync(join(skillsDir(), "skills"))).toEqual(["deploy"]);
    const md = readFileSync(skillMd("deploy"), "utf8");
    expect(md).toMatch(/^---\nname: deploy\ndescription: "Как выкладывать"\n---\n/);
    expect(md).toContain("# Выкладка\nНа флот выкладывает только CI.");
    // закреплённое — после описания системы, у секции её документ; строки секции — без её заголовка
    const append = optsOf(q).systemPrompt.append!;
    const brief = append.indexOf(DOCS_BRIEF), fixed = append.indexOf("## Закреплено в проекте");
    expect(brief).toBeGreaterThanOrEqual(0);
    expect(fixed).toBeGreaterThan(brief);
    expect(append.slice(fixed)).toContain("### Не автор (документ charter, часть not-author)\nСрез проверяет не та сессия, что его писала");
    expect(lines()).toMatchObject([{ level: "info", callsign: ME, project: "site", why: "start", fixed: 1, skills: 1, index: 1 }]);
  });

  // эталон 9 — факт опыта 30 нояб. (предел 10 000 знаков — на одну добавку; несколько добавок одного события доходят все)
  it("эталон 9 · предел индекса: строк на 9 страниц — 6 добавок, шестая называет остаток; первый ход берёт индекс из ответа старта, после сжатия — свежий вопрос", async () => {
    const index: DocsLine[] = Array.from({ length: 9 }, (_, n) => ({ text: `- d-${n} — ${"строка ".repeat(1200)}`.slice(0, 9000), doc: `d-${n}`, rev: 1, by: "~yuri@example.com" }));
    const s = await fleet(() => ({ ...EMPTY, index }));
    const { proc } = await s.open("coder", { project: "site" });
    const first = (await proc.point("UserPromptSubmit", prompt)).texts;
    expect(first).toHaveLength(BRIEF_SLOTS);
    expect(first.slice(0, BRIEF_SLOTS - 1)).toEqual(index.slice(0, BRIEF_SLOTS - 1).map((l) => l.text));
    expect(first.at(-1)).toContain("ещё страниц 4");
    // первый ход — из ответа старта: второго вопроса нет; второй ход индекс не несёт
    expect(s.services.of("doc.session")).toHaveLength(1);
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual([]);
    // разговор начался заново — индекс снова, свежим вопросом
    expect((await proc.point("SessionStart", again("compact"))).texts).toEqual(first);
    expect(s.services.of("doc.session")).toHaveLength(2);
  });

  // эталон 17 — чьё: слово пользователя 1 дек. (теги сессии — ключ её документа; дочь наследует теги родителя)
  it("эталон 17 · теги — ключ сессии: открыта с тегами — они в её документе и в вопросе службе; дочь без названных тегов берёт теги родителя", async () => {
    const s = await fleet(byTags);
    await s.open("lead", { project: "site", tags: ["fight"] });
    await s.open("child", { project: "site" }, "lead@laptop");
    await s.open("own", { project: "site", tags: ["ui"] }, "lead@laptop");
    expect(s.kernel.sessions.get("lead@laptop")!.rec.spec.tags).toEqual(["fight"]);
    expect(s.kernel.sessions.get("child@laptop")!.rec.spec.tags).toEqual(["fight"]);
    expect(s.kernel.sessions.get("own@laptop")!.rec.spec.tags).toEqual(["ui"]);
    expect(s.services.of("doc.session").map((f) => f.tags)).toEqual([["fight"], ["fight"], ["ui"]]);
  });

  // эталон 19 — чьё: слово пользователя 1 дек. (скилы документов и кусочки профиля — оба плагинами одной сессии)
  it("эталон 19 · кусочки рядом: плагины другого модуля и плагин документов — в опциях запуска оба, конфликта хозяев нет", async () => {
    const PIECE = { type: "local", path: "/pieces/home-plab/factory" };
    const pieces: Module = { name: "pieces-stub", compose: () => ({ plugins: [PIECE] }) };
    const s = await fleet(byTags, { modules: [pieces] });
    const { q } = await s.open("coder", { project: "site" });
    expect(optsOf(q).plugins).toEqual([PIECE, { type: "local", path: skillsDir() }]);
  });

  // эталон 21 — чьё: устав («система ловит, агент чинит»: отказ — строка журнала с причиной, сессия идёт)
  it("эталон 21 · система молчит: нет ответа в предел — старт без закреплённого, плагин назван, скилов в папке нет, строка-предупреждение docs", async () => {
    const s = await fleet(() => new Promise(() => {}));
    const opening = s.open("coder", { project: "site" });
    await until(() => s.services.of("doc.session").length === 1, "вопрос службе документов");
    await s.clock.due(READ_MS);
    const { q } = await opening;
    expect(optsOf(q).systemPrompt.append).toContain(DOCS_BRIEF);
    expect(optsOf(q).systemPrompt.append).not.toContain("## Закреплено в проекте");
    expect(optsOf(q).plugins).toEqual([{ type: "local", path: skillsDir() }]);
    expect(existsSync(join(skillsDir(), ".claude-plugin", "plugin.json"))).toBe(true);
    expect(existsSync(join(skillsDir(), "skills"))).toBe(false);
    expect(lines()).toMatchObject([{ level: "warn", callsign: ME, project: "site", word: "timeout" }]);
  });

  // эталон 22 — чьё: код — сессии без проекта документам сказать нечего
  it("эталон 22 · сессия без проекта: вопроса doc.session нет, плагина нет, точек документов нет", async () => {
    expect(await docs().compose!({ spec: {}, callsign: "free@laptop" } as never, new AbortController().signal)).toEqual({});
    const s = await fleet(byTags);
    const { q, proc } = await s.open("free", {});
    expect(s.services.of("doc.session")).toHaveLength(0);
    expect(optsOf(q).plugins).toBeUndefined();
    expect(optsOf(q).systemPrompt.append ?? "").not.toContain(DOCS_BRIEF);
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual([]);
  });

  // эталон 23 — чьё: код — папка скилов одна на проект; сессии проекта, стартующие вместе, пишут её по одной.
  // Порядок записей стенд не наблюдает (каждая запись синхронна): проверяется итог — папка цела и равна ответу
  it("эталон 23 · запись папки по одной: три сессии проекта стартуют вместе — в папке ровно скилы ответа, прежний скил убран", async () => {
    const s = await fleet(byTags);
    mkdirSync(join(skillsDir(), "skills", "old"), { recursive: true });
    writeFileSync(skillMd("old"), "---\nname: old\n---\n");
    await Promise.all(["a", "b", "c"].map((n) => s.open(n, { project: "site" })));
    expect(s.services.of("doc.session")).toHaveLength(3);
    expect(readdirSync(join(skillsDir(), "skills"))).toEqual(["deploy"]);
    expect(readFileSync(skillMd("deploy"), "utf8")).toContain(SKILL.text);
    expect(JSON.parse(readFileSync(join(skillsDir(), ".claude-plugin", "plugin.json"), "utf8"))).toMatchObject({ name: "docs" });
  });
});

describe("сверка на ходу", () => {
  // эталон 20 — чьё: слово пользователя 1 дек. (скилы — документы; о скилах модели говорит сам Claude Code, перечитав плагины)
  it("эталон 20 · на лету: у скила новая версия — папка переписана, у сессии позван reloadPlugins; заметки о скиле нет", async () => {
    let rev = 1;
    const s = await fleet(() => ({ ...EMPTY, skills: [{ ...SKILL, rev, text: `версия ${rev}` }], index: [HEAD, CHARTER] }));
    const { q, proc } = await s.open("coder", { project: "site" });
    const seen = reloads(q);
    await proc.point("UserPromptSubmit", prompt);
    expect(readFileSync(skillMd("deploy"), "utf8")).toContain("версия 1");
    rev = 2;
    changed();
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect(readFileSync(skillMd("deploy"), "utf8")).toContain("версия 2");
    expect(seen).toHaveLength(1);
    expect(lines().filter((l) => l.why === "changed")).toMatchObject([{ level: "info", callsign: ME, skills: 1, fixed: 0, index: 0 }]);
  });

  // эталон 35 — чьё: слово пользователя 1 дек. (теги меняются без перезапуска; что пришло с тегом — в следующий ход)
  it("эталон 35 · тег добавили: процесс тот же, в следующий ход заметка — новые теги, закреплённое тега и строки его документов", async () => {
    const s = await fleet(byTags);
    const { proc } = await s.open("coder", { project: "site" });
    await proc.point("UserPromptSubmit", prompt);
    expect(await update({ tags: ["ui"] })).toMatchObject({ ok: true, result: { now: ["tags"], later: [] } });
    const [note, ...more] = (await proc.point("UserPromptSubmit", prompt)).texts;
    expect(more).toEqual([]);
    expect(note).toMatch(/^Документы проекта изменились:/);
    expect(note).toContain("- Теги сессии теперь: ui.");
    expect(note).toContain("- Теперь действует (тег «ui», документ d-ui): Кнопки\n  Кнопка — одно действие");
    expect(note).toContain("- Новый в индексе: d-ui — Кнопки пульта");
    // корень не менялся — о нём ни строки
    expect(note).not.toContain("Не автор");
    expect(s.services.of("doc.session").at(-1)).toMatchObject({ tags: ["ui"] });
    expect(s.sdk.of(ME)).toHaveLength(1);
    expect(s.holders.spawns.filter((x) => x.id === ME)).toHaveLength(1);
    expect(lines().filter((l) => l.why === "tags")).toMatchObject([{ level: "info", tags: ["ui"], fixed: 1, gone: 0, index: 1 }]);
  });

  // эталон 36 — чьё: слово пользователя 1 дек. (то же: тег сняли — что с ним пришло, больше не действует)
  it("эталон 36 · тег сняли: заметка «Больше не действует»; следующая граница хода без повода — тихо и без вопроса службе", async () => {
    const s = await fleet(byTags);
    const { proc } = await s.open("coder", { project: "site", tags: ["ui"] });
    await proc.point("UserPromptSubmit", prompt);
    expect((await update({ tags: [] })).ok).toBe(true);
    const [note] = (await proc.point("UserPromptSubmit", prompt)).texts;
    expect(note).toContain("- Теги сессии теперь: нет.");
    expect(note).toContain("- Больше не действует: «Кнопки».");
    expect(note).toContain("- Ушёл из индекса: документ d-ui.");
    const asked = s.services.of("doc.session").length;
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect((await proc.point("PostToolBatch", {})).texts).toEqual([]);
    expect(s.services.of("doc.session")).toHaveLength(asked);
  });

  // эталон 37 — чьё: слово пользователя 1 дек. (сессии уходит только разница; свои изменения заметкой не приходят)
  it("эталон 37 · только разница: сигнал о документе не из ответа сессии и версия, положенная самой сессией, — заметки нет; чужая версия — есть", async () => {
    let plan: DocsLine = { text: "- d-plan — План работ", doc: "d-plan", rev: 1, by: "lead@laptop" };
    const s = await fleet(() => ({ ...EMPTY, index: [HEAD, plan] }));
    const { proc } = await s.open("coder", { project: "site" });
    await proc.point("UserPromptSubmit", prompt);
    // изменился документ, которого у сессии нет: ответ службы тот же
    changed();
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect(s.services.of("doc.session")).toHaveLength(2);
    // версию положила сама сессия
    plan = { ...plan, rev: 2, by: ME };
    changed();
    expect((await proc.point("PostToolBatch", {})).texts).toEqual([]);
    expect(s.services.of("doc.session")).toHaveLength(3);
    // чужая версия того же документа — заметка
    plan = { ...plan, rev: 3, by: "lead@laptop" };
    changed();
    expect((await proc.point("PostToolBatch", {})).texts).toEqual(["Документы проекта изменились:\n- Изменён: d-plan — План работ"]);
    expect(lines().filter((l) => l.why === "changed")).toHaveLength(1);
  });

  // эталон 38 — чьё: код — «дано» живёт в разделе сессии и переживает перезапуск машины
  it("эталон 38 · сверка переживает перезапуск: тот же ответ службы — индекс первым ходом есть, сверка после него без повода молчит, сигнал без разницы — тихо", async () => {
    const s = await fleet(byTags);
    const { proc } = await s.open("coder", { project: "site" });
    await proc.point("UserPromptSubmit", prompt);
    const { home, holders } = s;
    await s.kernel.shutdown("подмена");
    const t = await fleet(byTags, { home, holders });
    await until(() => t.kernel.sessions.get(ME)?.state === "idle", "сессия после перезапуска");
    // процесс пережил подмену: вклад службу не спрашивает — один вопрос несёт первый ход
    expect(t.services.of("doc.session")).toHaveLength(0);
    expect((await t.proc(ME).point("UserPromptSubmit", prompt)).texts).toEqual(["# Сайт\n- charter — Устав фабрики"]);
    expect(t.services.of("doc.session")).toHaveLength(1);
    expect((await t.proc(ME).point("PostToolBatch", {})).texts).toEqual([]);
    expect(t.services.of("doc.session")).toHaveLength(1);
    changed();
    expect((await t.proc(ME).point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect(t.services.of("doc.session")).toHaveLength(2);
  });

  // чьё: код — процесс, переживший подмену Host, работает с прежним системным промптом: «дано» не переписывается ответом службы
  it("за время подмены Host закреплена новая секция — первый ход после подключения несёт «Теперь действует» одним вопросом службе, дальше тихо", async () => {
    let pinned = false;
    const answer: Fn = () => ({ ...EMPTY, prompt: [ROOT, ...(pinned ? [UI] : [])], index: [HEAD, CHARTER] });
    const s = await fleet(answer);
    const { proc } = await s.open("coder", { project: "site" });
    await proc.point("UserPromptSubmit", prompt);
    const { home, holders } = s;
    await s.kernel.shutdown("подмена");
    pinned = true;
    const t = await fleet(answer, { home, holders });
    await until(() => t.kernel.sessions.get(ME)?.state === "idle", "сессия после перезапуска");
    expect(holders.ops.at(-1)).toMatchObject({ op: "attach" });
    expect((await t.proc(ME).point("UserPromptSubmit", prompt)).texts).toEqual(["# Сайт\n- charter — Устав фабрики", "Документы проекта изменились:\n- Теперь действует (тег «ui», документ d-ui): Кнопки\n  Кнопка — одно действие"]);
    expect(t.services.of("doc.session")).toHaveLength(1);
    expect((await t.proc(ME).point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect(t.services.of("doc.session")).toHaveLength(1);
  });

  // эталон 14 — чьё: слово пользователя 30 нояб. («в следующий ход, строкой»); 1 дек. — закреплённое приходит по тегам сессии
  it("эталон 14 · заметка по тегам: слово человека закрепило секцию в документе тега — у сессии с тегом «Теперь действует», у сессии без него тихо", async () => {
    const FIGHT: DocsFixed = { doc: "d-fight", part: "tail", title: "Хвост боя", place: "fight", tag: "fight", at: 7, text: "Хвост боя — 3 с после удара" };
    let pinned = false;
    const s = await fleet((f) => ({ ...EMPTY, prompt: [ROOT, ...(pinned && tagsIn(f).includes("fight") ? [FIGHT] : [])], index: [HEAD, CHARTER] }));
    const fighter = await s.open("fighter", { project: "site", tags: ["fight"] });
    const plain = await s.open("plain", { project: "site" });
    await fighter.proc.point("UserPromptSubmit", prompt);
    await plain.proc.point("UserPromptSubmit", prompt);
    pinned = true;
    changed();
    expect((await fighter.proc.point("UserPromptSubmit", prompt)).texts).toEqual(["Документы проекта изменились:\n- Теперь действует (тег «fight», документ d-fight): Хвост боя\n  Хвост боя — 3 с после удара"]);
    expect((await plain.proc.point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect(s.services.of("doc.session").at(-1)).toMatchObject({ tags: [] });
  });

  // эталон 15 — чьё: слово пользователя 30 нояб. (закреплённое корня действует на весь проект)
  it("эталон 15 · заметка о корне: закреплённое корня поправили — «Закреплённое изменено» у сессии без тегов; скилы не менялись — плагины не перечитаны", async () => {
    let root = ROOT;
    const s = await fleet(() => ({ ...EMPTY, prompt: [root], skills: [SKILL], index: [HEAD, CHARTER] }));
    const { q, proc } = await s.open("coder", { project: "site" });
    const seen = reloads(q);
    await proc.point("UserPromptSubmit", prompt);
    root = { ...ROOT, at: 2, text: "Срез проверяет другая сессия, не автор" };
    changed();
    expect((await proc.point("PostToolBatch", {})).texts).toEqual(["Документы проекта изменились:\n- Закреплённое изменено (документ charter): Не автор\n  Срез проверяет другая сессия, не автор"]);
    expect(seen).toHaveLength(0);
  });

  // чьё: правило владельца «без слепков» — папка скилов — плагин работающих сессий проекта, сбой у одной её не стирает
  it("служба молчит на старте второй сессии проекта: файл скила, данный первой, на месте", async () => {
    let silent = false;
    const s = await fleet((f) => (silent ? new Promise(() => {}) : byTags(f)));
    await s.open("a", { project: "site" });
    expect(readFileSync(skillMd("deploy"), "utf8")).toContain(SKILL.text);
    silent = true;
    const opening = s.open("b", { project: "site" });
    await until(() => s.services.of("doc.session").length === 2, "вопрос второй сессии службе документов");
    await s.clock.due(READ_MS);
    await opening;
    expect(lines().filter((l) => l.level === "warn")).toMatchObject([{ callsign: "b@laptop", word: "timeout" }]);
    expect(readFileSync(skillMd("deploy"), "utf8")).toContain(SKILL.text);
  });

  // чьё: шапка модуля — «следующий повод сверит заново»; поводом неудачного старта служит первая же граница хода
  it("служба молчит на старте, затем отвечает: первый ход несёт индекс и «Теперь действует», скилы в папке и перечитаны; дальше без повода тихо", async () => {
    let silent = true;
    const s = await fleet((f) => (silent ? new Promise(() => {}) : byTags(f)));
    const opening = s.open("coder", { project: "site" });
    await until(() => s.services.of("doc.session").length === 1, "вопрос службе документов");
    await s.clock.due(READ_MS);
    const { q, proc } = await opening;
    const seen = reloads(q);
    silent = false;
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual(["# Сайт\n- charter — Устав фабрики", "Документы проекта изменились:\n- Теперь действует (документ charter): Не автор\n  Срез проверяет не та сессия, что его писала"]);
    expect(readFileSync(skillMd("deploy"), "utf8")).toContain(SKILL.text);
    await until(() => seen.length === 1, "плагины перечитаны");
    expect(lines().filter((l) => l.why === "start")).toMatchObject([{ level: "info", callsign: ME, fixed: 1, skills: 1 }]);
    const asked = s.services.of("doc.session").length;
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect(s.services.of("doc.session")).toHaveLength(asked);
  });

  // чьё: правило владельца «без слепков» — кадр «документы изменились» мог пройти, пока связи не было
  it("связь с флотом принята заново: документ изменён без кадра — следующий ход спрашивает службу и несёт разницу", async () => {
    let line = CHARTER;
    const s = await fleet(() => ({ ...EMPTY, index: [HEAD, line] }));
    const { proc } = await s.open("coder", { project: "site" });
    await proc.point("UserPromptSubmit", prompt);
    line = { ...CHARTER, rev: 2 };
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect(s.services.of("doc.session")).toHaveLength(1);
    s.link.deliver({ type: "hello.ok" });
    expect((await proc.point("UserPromptSubmit", prompt)).texts).toEqual(["Документы проекта изменились:\n- Изменён: charter — Устав фабрики"]);
    expect(s.services.of("doc.session")).toHaveLength(2);
  });
});

const CS = "design@laptop";
const PULT = "pult~yuri@example.com";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
/** Файл документа на диске сессии: шапка, часть и рабочий текст. */
const HTML = `<!doctype html><html><head><title>Режим хвоста</title><meta name="description" content="Как мера различает бой и хвост боя"><meta name="doc-place" content="fight"><meta name="doc-kind" content="design"></head>
<body><p data-part="tail">Хвост боя — 2 с после удара</p><script type="text/markdown">рабочая заметка о хвосте</script></body></html>`;
const write = (dir: string, path: string, body: string) => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), body);
};

/** Хранилище флота: содержимое по хэшу; служба файлов стенда даёт ссылки на него. */
async function storage(s: Stand) {
  const blobs = new Map<string, Buffer>();
  const srv = createServer((req, res) => {
    const hash = req.url!.split("/").pop()!;
    const parts: Buffer[] = [];
    req.on("data", (d: Buffer) => parts.push(d));
    req.on("end", () => {
      signal();
      if (req.method === "PUT") {
        blobs.set(hash, Buffer.concat(parts));
        return void res.writeHead(200).end();
      }
      const body = blobs.get(hash);
      if (!body) return void res.writeHead(404).end();
      res.writeHead(200).end(body);
    });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  s.services.handlers["files.put"] = (f) => ({ upload: Object.fromEntries((f.files as Array<{ hash: string }>).filter((x) => !blobs.has(x.hash)).map((x) => [x.hash, `${url}/b/${x.hash}`])) });
  s.services.handlers["files.get"] = (f) => ({ url: `${url}/b/${String(f.hash)}` });
  return blobs;
}

/** Машина с модулями разговора, файлов и документов; сессия design в проекте «site»; служба документов принимает версию. */
async function machine() {
  st = await stand({ modules: [chat(), files(), docs()] });
  const blobs = await storage(st);
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "factory" }] });
  st.services.handlers["doc.session"] = () => EMPTY;
  st.services.handlers["doc.store"] = () => ({ rev: 3, notes: [] });
  const opened = await st.open("design", { project: "site" });
  return { st, blobs, ...opened };
}

/** Ход сессии взял n-е сообщение ввода: процесс назвал его номер на ответе модели, как настоящий SDK. Ход идёт дальше. */
async function taken(m: Awaited<ReturnType<typeof machine>>, n: number) {
  await until(() => m.proc.inputs.length === n + 1, "сообщение во вводе");
  const uuid = m.proc.inputs[n]!.uuid as string;
  if (m.s.state !== "busy") {
    m.proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => m.s.state === "busy", "ход идёт");
  }
  m.proc.send({ type: "assistant", uuid: `a-${uuid}`, user_message_uuids: [uuid], message: { content: [] } });
  await m.proc.settle();
}

describe("документ — один файл на диске сессии", () => {
  // эталон 1 — чьё: слово пользователя 30 нояб. (документ — файл; текст в вызове не едет)
  it("эталон 1 · положить с диска: файл ушёл в хранилище, службе — doc.store с именем из имени файла и хэшем файла; текста файла в запросе нет", async () => {
    const m = await machine();
    write(m.st.dir, "docs/d-grace.html", HTML);
    const r = await m.st.request("doc.put", { to: CS, path: "docs/d-grace.html", why: "добавил хвост боя", words: "мера должна различать бой и хвост боя" }, CS);
    expect(r).toMatchObject({ ok: true, result: { doc: "d-grace", rev: 3, notes: [] } });
    expect(m.blobs.get(sha(HTML))?.toString()).toBe(HTML);
    const sent = m.st.services.of("doc.store");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ callsign: CS, doc: "d-grace", hash: sha(HTML), size: Buffer.byteLength(HTML), why: "добавил хвост боя", words: "мера должна различать бой и хвост боя" });
    expect(Object.keys(sent[0]!)).not.toContain("said");
    expect(JSON.stringify(sent[0])).not.toContain("Хвост боя");
    expect(JSON.stringify(sent[0])).not.toContain("рабочая заметка");
    expect(m.st.journal().filter((l) => l.msg === "doc_put")).toMatchObject([{ callsign: CS, doc: "d-grace", rev: 3, size: Buffer.byteLength(HTML) }]);
    // полный путь — тот же файл
    expect((await m.st.request("doc.put", { to: CS, path: join(m.st.dir, "docs", "d-grace.html"), why: "ещё раз" }, CS)).ok).toBe(true);
    expect(m.st.services.of("doc.store")[1]).toMatchObject({ doc: "d-grace", hash: sha(HTML) });
  });

  // эталон 6 — чьё: слово пользователя 30 нояб. (источник документа — система: файл берут из неё)
  it("эталон 6 · взять: в папке встаёт файл байт в байт тот, чей хэш отдала служба; положить его обратно — тот же хэш", async () => {
    const m = await machine();
    const V = "<!doctype html>\r\n<title>Режим хвоста</title>\r\n<p>версия 4 — «как есть»</p>\n";
    m.blobs.set(sha(V), Buffer.from(V));
    m.st.services.handlers["doc.get"] = () => ({ doc: { id: "d-grace", place: "fight", kind: "design", title: "Режим хвоста", state: "ok", hash: sha(V), rev: 4 }, md: "", total: 0 });
    const r = await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "drafts" }, CS);
    expect(r).toMatchObject({ ok: true, result: { path: "drafts/d-grace.html", rev: 4 } });
    expect(m.st.services.of("doc.get")[0]).toMatchObject({ project: "site", doc: "d-grace" });
    expect(readFileSync(join(m.st.dir, "drafts", "d-grace.html")).equals(Buffer.from(V))).toBe(true);
    expect(existsSync(join(m.st.dir, "drafts", `.${sha(V)}.part`))).toBe(false);
    expect((await m.st.request("doc.put", { to: CS, path: "drafts/d-grace.html", why: "без правок" }, CS)).ok).toBe(true);
    expect(m.st.services.of("doc.store")[0]).toMatchObject({ doc: "d-grace", hash: sha(V) });
    // чужой позывной документ в эту папку не берёт
    expect(await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "drafts" }, PULT)).toMatchObject({ ok: false, error: "not_self" });
  });

  // чьё: решение совета группы «службы А» 3 дек. (svca-docs-1, часть Host): основание едет службе, её отказ — сессии
  // чьё: журнал прода — doc.take с папкой, которую не завести (EACCES на mkdir), выключал модуль документов в сессии до перезапуска Host
  it("взять в папку, которую не завести: отказ словом bad_dir, модуль документов в сессии включён — следующий doc.take проходит", async () => {
    const m = await machine();
    const V = "<!doctype html><title>Режим хвоста</title>";
    m.blobs.set(sha(V), Buffer.from(V));
    m.st.services.handlers["doc.get"] = () => ({ doc: { id: "d-grace", place: "fight", kind: "design", title: "Режим хвоста", state: "ok", hash: sha(V), rev: 4 }, md: "", total: 0 });
    writeFileSync(join(m.st.dir, "занято"), "файл на месте папки");
    expect(await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "занято/ref" }, CS)).toMatchObject({ ok: false, error: "bad_dir" });
    expect((m.st.link.rows(CS).at(-1)!.row as { modulesFailed?: string[] }).modulesFailed).toBeUndefined();
    expect(await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "drafts" }, CS)).toMatchObject({ ok: true, result: { path: "drafts/d-grace.html", rev: 4 } });
  });

  it("положить с основанием: base из doc.take уходит службе в doc.store; отказ службы stale доходит до сессии словом и с подсказкой", async () => {
    const m = await machine();
    const V = "<!doctype html><title>Режим хвоста</title><p>версия 4</p>";
    m.blobs.set(sha(V), Buffer.from(V));
    m.st.services.handlers["doc.get"] = () => ({ doc: { id: "d-grace", place: "fight", kind: "design", title: "Режим хвоста", state: "ok", hash: sha(V), rev: 4 }, md: "", total: 0 });
    const took = (await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "drafts" }, CS)).result as { path: string; rev: number };
    expect((await m.st.request("doc.put", { to: CS, path: took.path, why: "правка", base: took.rev }, CS)).ok).toBe(true);
    expect(m.st.services.of("doc.store")[0]).toMatchObject({ doc: "d-grace", base: 4 });
    // без основания поле службе не едет
    await m.st.request("doc.put", { to: CS, path: took.path, why: "новый" }, CS);
    expect(m.st.services.of("doc.store")[1]).not.toHaveProperty("base");
    const HINT = "документ d-grace ушёл вперёд: последняя версия — 5. Возьми заново: doc_take";
    m.st.services.handlers["doc.store"] = () => { throw new Refusal("stale", HINT); };
    expect(await m.st.request("doc.put", { to: CS, path: took.path, why: "правка", base: took.rev }, CS)).toMatchObject({ ok: false, error: "stale", why: HINT });
  });

  // дизайн «Проверки вместо просьб» — чьё: слово пользователя 3 дек. (меру подбираем на парах «до → после»: нужен файл прежней версии)
  it("взять прежнюю версию: служба спрошена с номером, файл встаёт рядом как <doc>.<rev>.html, файл последней версии не тронут", async () => {
    const m = await machine();
    const NOW = "<!doctype html><title>Режим хвоста</title><p>версия 4</p>", OLD = "<!doctype html><title>Режим хвоста</title><p>версия 2</p>";
    m.blobs.set(sha(NOW), Buffer.from(NOW));
    m.blobs.set(sha(OLD), Buffer.from(OLD));
    m.st.services.handlers["doc.get"] = (f) => { const rev = (f as { rev?: number }).rev; return { doc: { id: "d-grace", place: "fight", kind: "design", title: "Режим хвоста", state: "ok", hash: sha(rev === 2 ? OLD : NOW), rev: rev ?? 4 }, md: "", total: 0 }; };
    expect(await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "drafts" }, CS)).toMatchObject({ ok: true, result: { path: "drafts/d-grace.html", rev: 4 } });
    expect(await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "drafts", rev: 2 }, CS)).toMatchObject({ ok: true, result: { path: "drafts/d-grace.2.html", rev: 2 } });
    expect(m.st.services.of("doc.get")[1]).toMatchObject({ project: "site", doc: "d-grace", rev: 2 });
    expect(readFileSync(join(m.st.dir, "drafts", "d-grace.2.html")).toString()).toBe(OLD);
    expect(readFileSync(join(m.st.dir, "drafts", "d-grace.html")).toString()).toBe(NOW);
  });

  // эталон 19 — чьё: слово пользователя 30 нояб. («изменить закреплённое, но только по моему слову»)
  it("эталон 19 · по слову: doc.put {word: true} в ходе, куда взято сообщение человека, — службе уходит said: человек и его слова дословно", async () => {
    const m = await machine();
    const WORDS = "Хвост боя — 3 с, не 2. Поправь закреплённое.";
    write(m.st.dir, "docs/d-grace.html", HTML);
    expect((await m.st.request("message", { to: CS, text: WORDS }, PULT)).ok).toBe(true);
    await taken(m, 0);
    const r = await m.st.request("doc.put", { to: CS, path: "docs/d-grace.html", why: "хвост — 3 с", word: true }, CS);
    expect(r).toMatchObject({ ok: true, result: { doc: "d-grace", rev: 3 } });
    expect(m.st.services.of("doc.store")[0]).toMatchObject({ said: { who: "~yuri@example.com", words: WORDS } });
  });

  // эталон 20 — чьё: слово пользователя 30 нояб. (закреплённое меняет только слово человека, а не слова модели)
  it("эталон 20 · не по слову: doc.put {word: true} до первого хода и в ходе, начатом не человеком, — no_word; службе и хранилищу ничего", async () => {
    const m = await machine();
    write(m.st.dir, "docs/d-grace.html", HTML);
    const put = () => m.st.request("doc.put", { to: CS, path: "docs/d-grace.html", why: "хвост — 3 с", word: true }, CS);
    expect(await put()).toMatchObject({ ok: false, error: "no_word" });
    expect((await m.st.request("message", { to: CS, text: "поправь закреплённое: хвост — 3 с" }, "lead@server")).ok).toBe(true);
    await taken(m, 0);
    expect(await put()).toMatchObject({ ok: false, error: "no_word" });
    expect(m.st.services.of("doc.store")).toHaveLength(0);
    expect(m.blobs.size).toBe(0);
  });

  // эталон 39 — чьё: слово пользователя 3 дек. («надо убрать это ограничение с да»: слово, сказанное другой сессии, — по ссылке на его сообщение)
  it("эталон 39 · по ссылке: doc.put {word: {session, id}} в ходе, начатом не человеком, — службе уходит word как есть, без said: сверяет служба", async () => {
    const m = await machine();
    const AT = { session: "lead@server", id: "4ab70d73-4605-49ee-920f-00b73f6c8edc" };
    write(m.st.dir, "docs/d-grace.html", HTML);
    expect((await m.st.request("message", { to: CS, text: "владелец дал «да»: закрепи" }, "lead@server")).ok).toBe(true);
    await taken(m, 0);
    const r = await m.st.request("doc.put", { to: CS, path: "docs/d-grace.html", why: "закреплено по слову", word: AT, yes: ["tail"] }, CS);
    expect(r).toMatchObject({ ok: true, result: { doc: "d-grace" } });
    const sent = m.st.services.of("doc.store")[0] as Record<string, unknown>;
    expect(sent).toMatchObject({ word: AT, yes: ["tail"] });
    expect(sent.said).toBeUndefined();
  });

  // чьё: код
  it("отказы: чужой позывной — not_self; файла нет — no_file; не страница .html — bad_page; службе и хранилищу ничего", async () => {
    const m = await machine();
    await m.st.open("other", { project: "site" });
    write(m.st.dir, "docs/d-grace.html", HTML);
    write(m.st.dir, "docs/notes.md", "# заметки");
    const put = (fields: Record<string, unknown>, from = CS) => m.st.request("doc.put", { to: CS, why: "x", ...fields }, from);
    expect(await put({ to: "other@laptop", path: "docs/d-grace.html" })).toMatchObject({ ok: false, error: "not_self" });
    expect(await put({ path: "docs/d-grace.html" }, PULT)).toMatchObject({ ok: false, error: "not_self" });
    expect(await put({ path: "docs/нет.html" })).toMatchObject({ ok: false, error: "no_file" });
    expect(await put({ path: "docs" })).toMatchObject({ ok: false, error: "no_file" });
    expect(await put({ path: "docs/notes.md" })).toMatchObject({ ok: false, error: "bad_page" });
    expect(m.st.services.of("doc.store")).toHaveLength(0);
    expect(m.blobs.size).toBe(0);
  });
});

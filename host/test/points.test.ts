// Эталоны шва «точки ядра для модулей»: модуль отдаёт точки хода полем вклада в запуск, ядро сводит точки всех модулей в одну тройку, движок
// Claude Code даёт её харнесу хуками SDK и возвращает ответ в его форме. Форму хуков здесь знает только этот файл: тесты модулей
// зовут точку помощником стенда (proc.point) и формы харнеса не видят.
import { afterEach, describe, expect, it } from "vitest";
import type { Module } from "../src/core/contract.ts";
import { probe, stand, type FakeQuery, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const added = (event: string, text: string) => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
/** Хуки, с которыми движок запустил процесс: событие → отборы с пределом. */
const hooksOf = (q: FakeQuery) => q.options.hooks as unknown as Record<string, Array<{ matcher?: string; timeout?: number }>>;
const edit = { tool_name: "Edit", tool_input: { file_path: "/repo/notes.md", old_string: "было", new_string: "стало" } };

describe("точки ядра: от хука Claude SDK до модуля и обратно", () => {
  // чьё: слово пользователя 2 дек. и эталон 25; род и общие поля — таблица родов переводчика (host/src/core/engine/translate.ts), та же, что у записей разговора
  it("перед инструментом: модулю — имя у харнеса, род действия и вход в общих полях рода; причина запрета — отказом хука с причиной, без причины — действие идёт", async () => {
    let why: string | undefined = "память пишут только сильные модели";
    const a = probe("probe", { before: () => why });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    expect(await proc.hook("PreToolUse", edit)).toEqual([{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "память пишут только сильные модели" } }]);
    expect(a.seen).toEqual([["before", { tool: "Edit", kind: "edit", input: { path: "/repo/notes.md", old: "было", new: "стало" } }]]);
    why = undefined;
    expect(await proc.hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).toEqual([{}]);
    expect(a.seen.at(-1)).toEqual(["before", { tool: "Bash", kind: "command", input: { command: "ls" } }]);
    // инструмент без общего рода — вход как у харнеса
    await proc.hook("PreToolUse", { tool_name: "mcp__fleet__board_do", tool_input: { do: "take", ticket: "site-w5" } });
    expect(a.seen.at(-1)).toEqual(["before", { tool: "mcp__fleet__board_do", kind: "other", input: { do: "take", ticket: "site-w5" } }]);
  });

  // чьё: слово пользователя 2 дек. и эталон 25
  it("после инструмента: вызов — в общих полях; тексты — добавкой события", async () => {
    const a = probe("probe", { after: ["документы изменились", "и ещё"] });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    expect(await proc.hook("PostToolUse", { tool_name: "Read", tool_input: { file_path: "/repo/notes.md", limit: 20 } })).toEqual([added("PostToolUse", "документы изменились\n\nи ещё")]);
    expect(a.seen).toEqual([["after", { tool: "Read", kind: "read", input: { path: "/repo/notes.md", limit: 20 } }]]);
  });

  // чьё: слово пользователя 2 дек. и эталон 25
  it("конец хода: слова возврата — блокировкой остановки с причиной", async () => {
    const a = probe("probe", { end: "сессия не убрана" });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    expect(await proc.hook("Stop", { stop_hook_active: false, last_assistant_message: "смотрю срезы" })).toEqual([{ decision: "block", reason: "сессия не убрана" }]);
    expect(a.seen).toEqual([["end"]]);
  });

  // чьё: код — слов возврата нет — ход кончается, блокировки нет
  it("конец хода без слов возврата: ход кончается", async () => {
    const a = probe("probe", { end: undefined });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    expect(await proc.hook("Stop", { stop_hook_active: false })).toEqual([{}]);
    expect(a.seen).toHaveLength(1);
  });

});

describe("точки ядра: ядро сводит точки модулей", () => {
  // чьё: слово пользователя 2 дек. — «юнификация, чтобы переиспользовать код модулей без дубликации»; дизайн «Gemini во флоте», эталон 25
  it("точки двух модулей: тексты — по порядку модулей; первый запрет выигрывает; первые слова возврата выигрывают — второго не спрашивают", async () => {
    const a = probe("first", { before: "запрет А", after: ["после А"], end: "слова А" });
    const b = probe("second", { before: "запрет Б", after: ["после Б"], end: "слова Б" });
    st = await stand({ modules: [a.module, b.module] });
    const { proc } = await st.open("site");
    expect((await proc.point("PostToolUse", edit)).texts).toEqual(["после А\n\nпосле Б"]);
    expect((await proc.point("PreToolUse", edit)).deny).toBe("запрет А");
    expect((await proc.point("Stop", { stop_hook_active: false })).back).toBe("слова А");
    expect(b.seen.map(([point]) => point)).toEqual(["after"]);
  });

  // чьё: то же — запрет и возврат дают те, кому есть что сказать: модуль без ответа их не гасит
  it("первый модуль молчит — отвечает второй: запрет и слова возврата второго доходят", async () => {
    const a = probe("first", { before: undefined, end: undefined });
    const b = probe("second", { before: "запрет Б", end: "слова Б" });
    st = await stand({ modules: [a.module, b.module] });
    const { proc } = await st.open("site");
    expect((await proc.point("PreToolUse", edit)).deny).toBe("запрет Б");
    expect((await proc.point("Stop", { stop_hook_active: false })).back).toBe("слова Б");
    expect(a.seen.map(([point]) => point)).toEqual(["before", "end"]);
  });

  // чьё: дизайн «Gemini во флоте», точка «перед инструментом» — «предел ответа называет подписчик точки, как у хука сейчас»; держит его Claude Code
  it("пределы точек: у сводной точки — наибольший из названных модулями; не назван — предела у хука нет", async () => {
    const a = probe("first", { before: undefined, after: [], end: undefined, limits: { before: 40, end: 30 } });
    const b = probe("second", { before: undefined, limits: { before: 240 } });
    st = await stand({ modules: [a.module, b.module] });
    const { q } = await st.open("site");
    const h = hooksOf(q);
    expect(h.PreToolUse!.map((m) => m.timeout)).toEqual([240]);
    expect(h.Stop!.map((m) => m.timeout)).toEqual([30]);
    expect(h.PostToolUse!.map((m) => m.timeout)).toEqual([undefined]);
    // отборов по именам инструментов у харнеса нет: о действии модуль судит сам, по роду
    expect(Object.values(h).flat().some((m) => m.matcher !== undefined)).toBe(false);
  });

  // чьё: устав — ошибку модуля ловит ядро, модуль выключается в этой сессии: строка журнала с модулем и сессией одна — на первую ошибку
  it("ошибка модуля в точке: строка журнала с модулем, сессией и точкой; модуль в сессии выключен — остальные его точки не зовутся, ответы остальных модулей доходят, ход идёт", async () => {
    const broken: Module = {
      name: "broken",
      compose: () => ({ points: {
        after: () => { throw new Error("сломан"); },
        before: async () => { throw new Error("сломан"); },
        end: () => { throw new Error("сломан"); },
      } }),
    };
    const b = probe("second", { after: ["заметка Б"], before: "запрет Б", end: undefined });
    st = await stand({ modules: [broken, b.module] });
    const { proc, s } = await st.open("site");
    expect((await proc.point("PostToolUse", edit)).texts).toEqual(["заметка Б"]);
    expect((await proc.point("PreToolUse", edit)).deny).toBe("запрет Б");
    expect(await proc.hook("Stop", { stop_hook_active: false })).toEqual([{}]);
    expect(st.journal().filter((l) => l.module === "broken")).toMatchObject([
      { level: "error", msg: "points.after", callsign: CS, word: "module_failed", why: "сломан" },
    ]);
    // ход идёт: сессия жива и ведёт следующий ход
    await st.turn(CS);
    expect(s.state).toBe("idle");
  });

  // чьё: дизайн «Gemini во флоте», шаг «Точки ядра для модулей» — «хуков SDK в модулях 0»
  it("хуков харнеса модуль не отдаёт: никто не подписан — у процесса только хук движка «после сжатия»; модуль с ключом hooks во вкладе — сессия не открывается, причина названа", async () => {
    st = await stand({ modules: [{ name: "quiet", compose: () => ({}) }] });
    const { proc, q } = await st.open("site");
    // свой хук движка — «после сжатия»: им он берёт сводку сжатия; точек модулей за ним нет
    expect(Object.keys(hooksOf(q))).toEqual(["PostCompact"]);
    expect(proc.hookEvents).toEqual(["PostCompact"]);
    await st.stop();
    st = await stand({ modules: [{ name: "sly", compose: () => ({ hooks: { Stop: [{ hooks: [async () => ({})] }] } }) }] });
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } })).toMatchObject({ ok: false, error: "open_failed", why: "sly: опция hooks — её держит ядро" });
  });
});

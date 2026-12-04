// Эталоны шва «точки ядра для модулей»: модуль отдаёт точки хода полем вклада в запуск, ядро сводит точки всех модулей в одну пятёрку, движок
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
/** Ответы обработчиков события, которым было что сказать харнесу. */
const said = (out: unknown[]) => out.filter((o) => Object.keys(o as object).length);
const added = (event: string, text: string) => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
/** Хуки, с которыми движок запустил процесс: событие → отборы с пределом. */
const hooksOf = (q: FakeQuery) => q.options.hooks as unknown as Record<string, Array<{ matcher?: string; timeout?: number }>>;
const edit = { tool_name: "Edit", tool_input: { file_path: "/repo/notes.md", old_string: "было", new_string: "стало" } };

describe("точки ядра: от хука Claude SDK до модуля и обратно", () => {
  // чьё: слово пользователя 2 дек. — «юнификация, чтобы переиспользовать код модулей без дубликации»; дизайн «Gemini во флоте», эталон 25 «модуль на точках ядра»
  it("контекст начат и перед ходом: первый ход процесса — fresh, затем turn; следующий — только turn; начало сессии — снова fresh; тексты — добавками события", async () => {
    const a = probe("probe", { fresh: ["оглавление 1", "оглавление 2"], turn: ["заметка"] });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    // на старте процесса Claude Code хук начала сессии не зовёт: fresh приходит с первым ходом
    expect(said(await proc.hook("UserPromptSubmit", { prompt: "привет" }))).toEqual([added("UserPromptSubmit", "оглавление 1"), added("UserPromptSubmit", "оглавление 2"), added("UserPromptSubmit", "заметка")]);
    expect(a.seen).toEqual([["fresh"], ["turn"]]);
    expect(said(await proc.hook("UserPromptSubmit", { prompt: "дальше" }))).toEqual([added("UserPromptSubmit", "заметка")]);
    expect(a.seen).toEqual([["fresh"], ["turn"], ["turn"]]);
    // сжатие или очистка: контекст начат заново
    expect(said(await proc.hook("SessionStart", { source: "compact" }))).toEqual([added("SessionStart", "оглавление 1"), added("SessionStart", "оглавление 2")]);
    expect(a.seen.at(-1)).toEqual(["fresh"]);
    // точку спросили один раз на событие, сколько бы обработчиков у события ни было
    expect(a.seen).toHaveLength(4);
  });

  // чьё: код — нынешнее поведение модуля документов: начало сессии до первого хода уже дало индекс, первый ход второй раз его не несёт
  it("fresh — один раз на начало контекста: начало сессии до первого хода — первый ход несёт только turn", async () => {
    const a = probe("probe", { fresh: ["оглавление"], turn: ["заметка"] });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    await proc.hook("SessionStart", { source: "startup" });
    expect(said(await proc.hook("UserPromptSubmit", { prompt: "привет" }))).toEqual([added("UserPromptSubmit", "заметка")]);
    expect(a.seen).toEqual([["fresh"], ["turn"]]);
  });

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
    await proc.hook("PreToolUse", { tool_name: "mcp__fleet__ticket_set", tool_input: { ticket: "site-5", verdict: "done" } });
    expect(a.seen.at(-1)).toEqual(["before", { tool: "mcp__fleet__ticket_set", kind: "other", input: { ticket: "site-5", verdict: "done" } }]);
  });

  // чьё: слово пользователя 2 дек. и эталон 25
  it("после инструмента: вызов — с вызовом в общих полях, граница пачки — без него; тексты — добавкой своего события", async () => {
    const a = probe("probe", { after: ["документы изменились", "и ещё"] });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    expect(await proc.hook("PostToolUse", { tool_name: "Read", tool_input: { file_path: "/repo/notes.md", limit: 20 } })).toEqual([added("PostToolUse", "документы изменились\n\nи ещё")]);
    expect(a.seen).toEqual([["after", { tool: "Read", kind: "read", input: { path: "/repo/notes.md", limit: 20 } }]]);
    expect(await proc.hook("PostToolBatch", { tool_calls: [] })).toEqual([added("PostToolBatch", "документы изменились\n\nи ещё")]);
    expect(a.seen.at(-1)).toEqual(["after", null]);
  });

  // чьё: слово пользователя 2 дек. и эталон 25; вход точки — как его сейчас читает модуль фабрики у хука остановки (чьё: код)
  it("конец хода: модулю — возвращали ли ход, последние слова и живы ли фон или побудка; слова возврата — блокировкой остановки с причиной", async () => {
    const a = probe("probe", { end: "тикет не сдан" });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    expect(await proc.hook("Stop", { stop_hook_active: false, last_assistant_message: "смотрю срезы", background_tasks: [], session_crons: [] })).toEqual([{ decision: "block", reason: "тикет не сдан" }]);
    expect(a.seen).toEqual([["end", { again: false, last: "смотрю срезы", pending: false }]]);
    await proc.hook("Stop", { stop_hook_active: true, background_tasks: [{ id: "b1" }] });
    expect(a.seen.at(-1)).toEqual(["end", { again: true, pending: true }]);
    await proc.hook("Stop", { stop_hook_active: false, session_crons: [{ id: "c1" }] });
    expect(a.seen.at(-1)).toEqual(["end", { again: false, pending: true }]);
  });

  // чьё: код — нынешнее поведение модуля фабрики: слов возврата нет — ход кончается, блокировки нет
  it("конец хода без слов возврата: ход кончается", async () => {
    const a = probe("probe", { end: undefined });
    st = await stand({ modules: [a.module] });
    const { proc } = await st.open("site");
    expect(await proc.hook("Stop", { stop_hook_active: false })).toEqual([{}]);
    expect(a.seen).toHaveLength(1);
  });

  // чьё: факт опыта 30 нояб. — у Claude Code добавок у события столько, сколько обработчиков, у каждой свой предел объёма; раскладка — дело движка
  it("текстов больше, чем обработчиков у события: по одному на обработчик, остаток — в последний; ни один текст не потерян", async () => {
    const pages = Array.from({ length: 12 }, (_, n) => `страница ${n + 1}`);
    const a = probe("probe", { fresh: pages });
    st = await stand({ modules: [a.module] });
    const { proc, q } = await st.open("site");
    const slots = hooksOf(q).SessionStart!.length;
    const out = said(await proc.hook("SessionStart", { source: "clear" })) as Array<{ hookSpecificOutput: { additionalContext: string } }>;
    expect(out).toHaveLength(slots);
    expect(out.slice(0, -1).map((o) => o.hookSpecificOutput.additionalContext)).toEqual(pages.slice(0, slots - 1));
    expect(out.at(-1)!.hookSpecificOutput.additionalContext).toBe(pages.slice(slots - 1).join("\n\n"));
  });

  // чьё: факт — тикет pmx6r0757-74: событие оборвалось на третьем обработчике из семи, следующее событие получало тексты прошлого
  it("событие оборвалось, не дойдя до всех обработчиков: следующее событие спрашивает точку заново и отдаёт свои тексты", async () => {
    const says = { turn: ["первая А", "первая Б", "первая В", "первая Г"] };
    const a = probe("probe", says);
    st = await stand({ modules: [a.module] });
    const { q } = await st.open("site");
    const handlers = (q.options.hooks as unknown as Record<string, Array<{ hooks: Array<(input: unknown, id: undefined, o: { signal: AbortSignal }) => Promise<unknown>> }>>).UserPromptSubmit!;
    const call = (n: number) => handlers[n]!.hooks[0]!({ hook_event_name: "UserPromptSubmit", prompt: "привет" }, undefined, { signal: new AbortController().signal });
    // первое событие: дошли три обработчика из всех
    expect(await Promise.all([call(0), call(1), call(2)])).toEqual(["первая А", "первая Б", "первая В"].map((x) => added("UserPromptSubmit", x)));
    expect(a.seen).toEqual([["turn"]]);
    // новое событие: его обработчики отдают тексты нового события, точку спросили второй раз — и один раз на всё событие
    says.turn = ["вторая А", "вторая Б"];
    expect(said(await Promise.all(handlers.map((_, n) => call(n))))).toEqual(["вторая А", "вторая Б"].map((x) => added("UserPromptSubmit", x)));
    expect(a.seen).toEqual([["turn"], ["turn"]]);
  });
});

describe("точки ядра: ядро сводит точки модулей", () => {
  // чьё: слово пользователя 2 дек. — «юнификация, чтобы переиспользовать код модулей без дубликации»; дизайн «Gemini во флоте», эталон 25
  it("точки двух модулей: тексты — по порядку модулей; первый запрет выигрывает; первые слова возврата выигрывают — второго не спрашивают", async () => {
    const a = probe("first", { fresh: ["индекс А"], turn: ["заметка А"], before: "запрет А", after: ["после А"], end: "слова А" });
    const b = probe("second", { fresh: ["индекс Б"], turn: ["заметка Б"], before: "запрет Б", after: ["после Б"], end: "слова Б" });
    st = await stand({ modules: [a.module, b.module] });
    const { proc } = await st.open("site");
    expect((await proc.point("UserPromptSubmit")).texts).toEqual(["индекс А", "индекс Б", "заметка А", "заметка Б"]);
    expect((await proc.point("PostToolBatch")).texts).toEqual(["после А\n\nпосле Б"]);
    expect((await proc.point("PreToolUse", edit)).deny).toBe("запрет А");
    expect((await proc.point("Stop", { stop_hook_active: false })).back).toBe("слова А");
    expect(b.seen.map(([point]) => point)).toEqual(["fresh", "turn", "after"]);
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
  it("пределы точек: у сводной точки — наибольший из названных модулями; у события с двумя точками подряд — их сумма; не назван — предела у хука нет", async () => {
    const a = probe("first", { fresh: [], turn: [], before: undefined, after: [], end: undefined, limits: { fresh: 15, turn: 15, before: 40, end: 30 } });
    const b = probe("second", { before: undefined, limits: { before: 240 } });
    st = await stand({ modules: [a.module, b.module] });
    const { q } = await st.open("site");
    const h = hooksOf(q);
    expect(h.PreToolUse!.map((m) => m.timeout)).toEqual([240]);
    expect(h.Stop!.map((m) => m.timeout)).toEqual([30]);
    expect(new Set(h.SessionStart!.map((m) => m.timeout))).toEqual(new Set([15]));
    expect(new Set(h.UserPromptSubmit!.map((m) => m.timeout))).toEqual(new Set([30]));
    expect(h.PostToolUse!.map((m) => m.timeout)).toEqual([undefined]);
    // отборов по именам инструментов у харнеса нет: о действии модуль судит сам, по роду
    expect(Object.values(h).flat().some((m) => m.matcher !== undefined)).toBe(false);
  });

  // чьё: устав — ошибку модуля ловит ядро; код — правило одно для любого вызова модуля вне запроса: строка журнала с модулем и сессией
  it("ошибка модуля в точке: строка журнала с модулем, сессией и точкой; точка идёт без его вклада — ответы остальных модулей доходят, ход идёт", async () => {
    const broken: Module = {
      name: "broken",
      compose: () => ({ points: {
        turn: () => { throw new Error("сломан"); },
        before: async () => { throw new Error("сломан"); },
        end: () => { throw new Error("сломан"); },
      } }),
    };
    const b = probe("second", { turn: ["заметка Б"], before: "запрет Б", end: undefined });
    st = await stand({ modules: [broken, b.module] });
    const { proc, s } = await st.open("site");
    expect((await proc.point("UserPromptSubmit")).texts).toEqual(["заметка Б"]);
    expect((await proc.point("PreToolUse", edit)).deny).toBe("запрет Б");
    expect(await proc.hook("Stop", { stop_hook_active: false })).toEqual([{}]);
    expect(st.journal().filter((l) => l.module === "broken")).toMatchObject([
      { level: "error", msg: "points.turn", callsign: CS, word: "module_failed", why: "сломан" },
      { level: "error", msg: "points.before", callsign: CS, word: "module_failed", why: "сломан" },
      { level: "error", msg: "points.end", callsign: CS, word: "module_failed", why: "сломан" },
    ]);
    // ход идёт: сессия жива и ведёт следующий ход
    await st.turn(CS);
    expect(s.state).toBe("idle");
  });

  // чьё: дизайн «Gemini во флоте», шаг «Точки ядра для модулей» — «хуков SDK в модулях 0»
  it("хуков харнеса модуль не отдаёт: никто не подписан — хуков у процесса нет; модуль с ключом hooks во вкладе — сессия не открывается, причина названа", async () => {
    st = await stand({ modules: [{ name: "quiet", compose: () => ({}) }] });
    const { proc, q } = await st.open("site");
    expect(hooksOf(q)).toEqual({});
    expect(proc.hookEvents).toEqual([]);
    await st.stop();
    st = await stand({ modules: [{ name: "sly", compose: () => ({ hooks: { Stop: [{ hooks: [async () => ({})] }] } }) }] });
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } })).toMatchObject({ ok: false, error: "open_failed", why: "sly: опция hooks — её держит ядро" });
  });
});

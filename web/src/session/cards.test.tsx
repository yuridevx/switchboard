// Оформление карточек ленты: правки, ошибки, автораскрытие, значки, тон строк, входящие, размышление, подсказки ввода.
import { fold } from "../chat/fold.ts";
import { editsOf } from "../chat/tools.ts";
import { reply, seated, use } from "../mock/convo.ts";
import { clampSplit } from "../lib/Split.tsx";
import { askedOf } from "../chat/answers.ts";
import { runningOf, runTime, startedOf } from "./Dock.tsx";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Row, Task, Tool, View } from "../chat/fold.ts";
import { FeedEnvProvider, Md, Rows } from "./Feed.tsx";
import { safeHref } from "./Markdown.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
afterEach(cleanup);

const tool = (t: Partial<Tool>): Tool => ({ id: "t1", steps: [], ...t });
const view = (tools: Tool[], tasks: Task[] = []): View => ({
  rows: [], tools: Object.fromEntries(tools.map((t) => [t.id, t])), tasks: Object.fromEntries(tasks.map((t) => [t.id, t])), hint: "", compacting: false, thinking: null, open: false,
});
// чьё: приёмка удаления фабрики 22 дек. — прежние входящие вида ticket остались в истории
it("прежнее входящее вида ticket: карточка обычного сообщения от службы с его текстом", () => {
  const v = fold(seated([{ kind: "in", id: "old-1", from: ".factory", text: "Место кончается", tag: { kind: "ticket", ticket: "site-7", on: "disk", key: "c:" } } as never], "site@laptop"));
  render(<MantineProvider><QueryClientProvider client={new QueryClient()}><FeedEnvProvider value={{ canAct: true }}><Rows rows={v.rows} view={v} /></FeedEnvProvider></QueryClientProvider></MantineProvider>);
  const card = screen.getByRole("group", { name: "Сообщение от .factory" });
  expect(card.textContent).toContain("Место кончается");
  expect(card.querySelector("a")).toBeNull();
});

/** Лента из одного ответа с вызовами инструментов. */
function feed(tools: Tool[], o: { tasks?: Task[]; waiting?: string; unable?: Record<string, string> } = {}) {
  const rows: Row[] = [{ k: "reply", key: "r", parts: tools.map((t) => ({ k: "tool" as const, id: t.id })) }];
  return render(<MantineProvider><QueryClientProvider client={new QueryClient()}><FeedEnvProvider value={{ canAct: true, waiting: o.waiting, unable: o.unable }}><Rows rows={rows} view={view(tools, o.tasks)} /></FeedEnvProvider></QueryClientProvider></MantineProvider>);
}
const rows = (list: Row[]) => render(<MantineProvider><QueryClientProvider client={new QueryClient()}><Rows rows={list} view={view([])} /></QueryClientProvider></MantineProvider>);
const line = () => screen.getAllByRole("button", { expanded: true })[0] ?? screen.getAllByRole("button")[0];

// чьё: слово владельца 24 дек. — «всякие сообщения и задания с кнопкой копировать акуратной икиконкой»
it("у каждой карточки ленты и у ответа один значок «Копировать»: кладёт в буфер только текст и отвечает галочкой", async () => {
  const put = vi.fn(async () => {});
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText: put } as never);
  const from = "site@laptop", inc = { k: "in", at: "12:04", text: "" } as const;
  rows([
    { k: "me", key: "m", uuid: "1", seq: 1, text: "Моё слово" },
    { ...inc, key: "a", via: "session", from, kind: "message", text: "Слово **соседа**" },
    { ...inc, key: "b", via: "session", from, kind: "task", ticket: "site-w4", text: "Поручение" },
    { ...inc, key: "c", via: "service", from: ".workshop", kind: "wake", text: "Побудка от службы" },
    { ...inc, key: "d", via: "service", from: "@laptop", text: "Слово машины" },
    { k: "reply", key: "r", parts: [{ k: "text", text: "Первое" }, { k: "text", text: "Второе" }] },
  ]);
  const all = screen.getAllByRole("button", { name: "Копировать" });
  for (const b of all) fireEvent.click(b);
  expect(put.mock.calls.map(([t]: unknown[]) => t)).toEqual(["Моё слово", "Слово **соседа**", "Поручение", "Побудка от службы", "Слово машины", "Первое\n\nВторое"]);
  expect(await screen.findAllByRole("button", { name: "Скопировано" })).toHaveLength(6);
  vi.restoreAllMocks();
});

describe("действие, которого харнес не умеет", () => {
  // чьё: слово ведущей 16 дек. — кнопка действия с причиной отказа у движка не активна и называет причину; причина — из строки сессии
  it("идущая команда: «В фон» у сессии с причиной отказа не активна и называет причину; без причины — активна", () => {
    const run = () => feed([tool({ id: "b", name: "exec_command", kind: "command", input: { command: "npm run dev" } })], { unable: { tasks: "в фон команду уводит сама модель" } });
    const { unmount } = run();
    const no = screen.getByRole<HTMLButtonElement>("button", { name: "В фон" });
    expect([no.disabled, no.title]).toEqual([true, "в фон команду уводит сама модель"]);
    unmount();
    feed([tool({ id: "b", name: "exec_command", kind: "command", input: { command: "npm run dev" } })]);
    const yes = screen.getByRole<HTMLButtonElement>("button", { name: "В фон" });
    expect([yes.disabled, yes.title]).toEqual([false, ""]);
  });
});

describe("правки", () => {
  it("вход действия «правка» разбирается в правки: одна замена, список замен, новый текст целиком", () => {
    expect(editsOf({ old: "a", new: "b" })).toEqual([{ before: "a", after: "b" }]);
    expect(editsOf({ edits: [{ old: "a", new: "b" }, { old: "c", new: "d" }] })).toEqual([{ before: "a", after: "b" }, { before: "c", after: "d" }]);
    expect(editsOf({ content: "x" })).toEqual([{ before: null, after: "x" }]);
    expect(editsOf({})).toEqual([]);
  });
  it("список замен раскрыт сам и показывает каждую правку; «все вхождения» — подсказкой", () => {
    feed([tool({ name: "MultiEdit", kind: "edit", input: { path: "a.ts", all: true, edits: [{ old: "один", new: "раз" }, { old: "два", new: "пара" }] }, result: { text: "ok", pics: [], error: false } })]);
    expect(document.querySelectorAll("pre.diff")).toHaveLength(2);
    expect(screen.getByText(/раз/)).toBeTruthy();
    expect(screen.getByText(/пара/)).toBeTruthy();
    expect(screen.getByText("все вхождения")).toBeTruthy();
  });
  it("ячейка блокнота свёрнута; раскрытая показывает новый текст", () => {
    feed([tool({ name: "NotebookEdit", kind: "edit", input: { path: "n.ipynb", content: "print(42)" } })]);
    expect(screen.queryByText("print(42)")).toBeNull();
    fireEvent.click(screen.getAllByRole("button")[0]);
    expect(screen.getByText("print(42)")).toBeTruthy();
  });
  it("ошибка правки видна текстом, а не одним словом; у списка дел — тоже", () => {
    feed([
      tool({ id: "e", name: "Edit", kind: "edit", input: { path: "a.ts", old: "a", new: "b" }, result: { text: "String to replace not found in file", pics: [], error: true } }),
      tool({ id: "w", name: "TodoWrite", kind: "todos", input: { todos: [{ content: "дело", status: "pending" }] }, result: { text: "InputValidationError: todos", pics: [], error: true } }),
    ]);
    expect(screen.getByText("String to replace not found in file").className).toBe("tool-err");
    expect(screen.getByText("InputValidationError: todos")).toBeTruthy();
  });
});

describe("раскрытие", () => {
  it("правка и список дел раскрыты сами, команда — нет; нажатие сворачивает раскрытое", () => {
    feed([
      tool({ id: "e", name: "Edit", kind: "edit", input: { path: "a.ts", old: "было", new: "стало" }, result: { text: "ok", pics: [], error: false } }),
      tool({ id: "b", name: "Bash", kind: "command", input: { command: "ls -la" }, result: { text: "итого 0", pics: [], error: false } }),
    ]);
    expect(screen.getByText(/стало/)).toBeTruthy();
    expect(screen.queryByText("итого 0")).toBeNull();
    fireEvent.click(line());
    expect(screen.queryByText(/стало/)).toBeNull();
  });
  it("субагент в ленте свёрнут и пока идёт, и с итогом — его шаги в блоке «Идут сейчас»; у идущего — чип типа и «сейчас: …»", () => {
    const task: Task = { id: "k", desc: "поиск", bg: false, started: Date.now(), last: "Grep", steps: 2 };
    const { unmount } = feed([tool({ name: "Agent", kind: "agent", task: "k", input: { subagent_type: "Explore", prompt: "найди вход" } })], { tasks: [task] });
    expect(screen.queryByText("найди вход")).toBeNull();
    expect(screen.getByText("Explore").className).toBe("toolchip");
    expect(screen.getByText("сейчас: Grep")).toBeTruthy();
    unmount();
    feed([tool({ name: "Agent", kind: "agent", input: { subagent_type: "Explore", prompt: "найди вход" }, result: { text: "нашёл", pics: [], error: false } })]);
    expect(screen.queryByText("найди вход")).toBeNull();
  });
  it("план ждёт одобрения и свёрнут, пока его показывает карточка вопроса; команда ждёт разрешения", () => {
    feed([tool({ id: "p", name: "ExitPlanMode", kind: "plan", input: { plan: "шаг первый" } }), tool({ id: "b", name: "Bash", kind: "command", input: { command: "rm x" } })], { waiting: "p" });
    expect(screen.getByText("ждёт одобрения")).toBeTruthy();
    expect(screen.queryByText("шаг первый")).toBeNull();
    cleanup();
    feed([tool({ id: "b", name: "Bash", kind: "command", input: { command: "rm x" } })], { waiting: "b" });
    expect(screen.getByText("ждёт разрешения")).toBeTruthy();
    cleanup();
    feed([tool({ id: "q", name: "AskUserQuestion", kind: "ask", input: { questions: [{ question: "Какой цвет?", options: [] }] } })], { waiting: "q" });
    expect(screen.queryByText("ждёт разрешения")).toBeNull();
    expect(screen.getAllByText("ждёт ответа").length).toBeGreaterThan(0);
  });
});

describe("подсказки ввода", () => {
  it("команда — описание и «$» у любого харнеса; у страницы из сети — что на ней искали", () => {
    feed([
      tool({ id: "b", name: "Bash", kind: "command", input: { command: "ls", description: "Список файлов" } }),
      tool({ id: "p", name: "run_command", kind: "command", input: { command: "dir" } }),
      tool({ id: "f", name: "WebFetch", kind: "fetch", input: { url: "https://example.com", prompt: "что на странице" } }),
    ]);
    for (const b of screen.getAllByRole("button", { expanded: false })) fireEvent.click(b);
    expect(screen.getByText("Список файлов").className).toBe("toolhint");
    expect(screen.getByText("$ ls")).toBeTruthy();
    expect(screen.getByText("$ dir")).toBeTruthy();
    expect(screen.getByText("что на странице").className).toBe("toolhint");
  });
});

describe("значки и тон", () => {
  it("у инструментов и строк свои значки, а не общий ключ; тон строки и баннера — классом", () => {
    rows([
      { k: "line", key: "1", icon: "gauge", tone: "wait", text: "Хук не сработал" },
      { k: "line", key: "2", icon: "archive", text: "локальная команда" },
      { k: "sys", key: "3", icon: "square", tone: "wait", text: "прервано" },
      { k: "ban", key: "4", tone: "bad", icon: "shield-off", title: "Модель отказалась отвечать" },
      { k: "ban", key: "5", tone: "wait", title: "Ждёт лимита" },
    ]);
    const icons = [...document.querySelectorAll("[data-icon]")].map((e) => e.getAttribute("data-icon"));
    expect(icons).toEqual(["gauge", "archive", "square", "shield-off", "info"]);
    expect(screen.getByText("Хук не сработал").closest(".sysline")!.className).toContain("tone-wait");
    expect(screen.getByText("прервано").closest(".sysline")!.className).toContain("tone-wait");
    expect(screen.getByRole("alert").className).toBe("ban bad");
    expect(screen.getByText("Ждёт лимита").closest(".ban")!.className).toBe("ban wait");
  });
});

// чьё: находка разбора страницы 22 дек. — смена аккаунта, харнеса и близкий лимит рисовались общим ключом
it("смена аккаунта и харнеса, близкий лимит: значок свой у каждой строки, которую строит свёртка", () => {
  const out = (account: string) => ({ kind: "out", harness: "claude", model: "claude-opus-5-5", account, parts: [{ t: "text", text: "Готово" }] });
  const v = fold(seated([out("claude/anya"), out("claude/yuri"), { kind: "mark", what: "open", harness: "codex", way: "history", was: "claude" }, { t: "note", what: "limit", text: "неделя 95 %" }] as never[], "site@laptop"));
  render(<MantineProvider><QueryClientProvider client={new QueryClient()}><Rows rows={v.rows} view={v} /></QueryClientProvider></MantineProvider>);
  const icons = [...document.querySelectorAll("[data-icon]")].map((e) => e.getAttribute("data-icon"));
  expect(icons).toEqual(["arrow-left-right", "arrow-left-right", "gauge"]);
});

describe("входящие и размышление", () => {
  it("сообщение сессии — разметкой, со значком; ждёт в очереди — помечено; длинное сворачивается обратно", async () => {
    rows([{ k: "in", key: "1", via: "session", kind: "message", from: "pen@wsl", text: "**готово** " + "я".repeat(1000), at: "12:00", state: "queued" }]);
    expect((await screen.findByText("готово")).tagName).toBe("STRONG");
    expect(document.querySelector('[data-icon="messages-square"]')).toBeTruthy();
    expect(screen.getByText(/12:00 · в очереди/)).toBeTruthy();
    expect(document.querySelector(".peer-clamp")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "показать всё" }));
    expect(document.querySelector(".peer-clamp")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "свернуть" }));
    expect(document.querySelector(".peer-clamp")).toBeTruthy();
  });
  it("письмо, которое хода не начинает, помечено «к сведению», а не «в очереди»; снятое — «снято с очереди»", async () => {
    const row = { k: "in", via: "session", kind: "message", from: "pen@wsl", text: "слито", at: "12:00", quiet: true } as const;
    rows([{ ...row, key: "1", state: "queued" }, { ...row, key: "2", state: "cancelled" }]);
    expect(await screen.findByText("12:00 · к сведению")).toBeTruthy();
    expect(screen.getByText("12:00 · снято с очереди")).toBeTruthy();
  });
  it("размышление раскрывается разметкой; пустое — строкой «Размышлял»; сводка сжатия — разметкой", async () => {
    rows([
      { k: "reply", key: "1", parts: [{ k: "think", text: "Сначала проверю\n\n- пункт плана" }, { k: "think", text: "" }] },
      { k: "sum", key: "2", stats: "сжато 120k → 20k", text: "## Итог сжатия" },
    ]);
    expect(screen.getByText("Размышлял")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Сначала проверю/ }));
    expect((await screen.findByText("пункт плана")).tagName).toBe("LI");
    fireEvent.click(screen.getByRole("button", { name: /сжато/ }));
    expect((await screen.findByText("Итог сжатия")).tagName).toBe("H2");
  });
});

describe("разметка", () => {
  it("сырой HTML проходит очистку: разрешённое остаётся, скрипт и обработчик — нет; сноска ведёт внутрь текста", async () => {
    render(<MantineProvider><Md text={'<mark>важно</mark> <img src="x.png" onerror="alert(1)"><script>alert(2)</script>\n\nТекст[^1].\n\n[^1]: Пояснение сноски'} /></MantineProvider>);
    expect((await screen.findByText("важно")).tagName).toBe("MARK");
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector("img")!.hasAttribute("onerror")).toBe(false);
    expect(screen.getByText("Пояснение сноски")).toBeTruthy();
    expect(document.querySelector("a[data-footnote-ref]")!.getAttribute("href")).toBe("#user-content-fn-1");
    expect(document.querySelector('[id="user-content-fn-1"]')).toBeTruthy();
  });
  it("ссылка из текста не принимает приглашение и не открывает экран этой страницы; чужой адрес остаётся", () => {
    expect(safeHref("https://x.test/#invite=abc")).toBeUndefined();
    expect(safeHref(location.origin + "/#/settings/passes")).toBeUndefined();
    expect(safeHref("https://x.test/doc#part")).toBe("https://x.test/doc#part");
    expect(safeHref("https://x.test/doc")).toBe("https://x.test/doc");
  });

describe("«Идут сейчас»: время и вид", () => {
  const T0 = Date.parse("2026-11-10T12:00:00Z"), MIN = 60_000;
  /** Вызов субагента записью ответа: время записи — время машины. */
  const agent = (id: string, at: number) => reply([use(id, "Task", "agent", { description: "Права службы оплаты", subagent_type: "Explore", prompt: "проверь" })], at);
  const feedOf = (events: Parameters<typeof seated>[0]) => fold(seated(events, "audit@server"));
  it("время строки — от начала работы на машине, а не от открытия страницы: началось 5 минут назад — «5 мин», и столько же после перечитывания ленты", () => {
    const events = [agent("ag1", T0 - 5 * MIN), { t: "task" as const, id: "t1", call: "ag1", title: "Права службы оплаты", agent: true, at: T0 - 5 * MIN }];
    const first = runningOf(feedOf(events));
    expect(first).toHaveLength(1);
    expect(startedOf(first[0])).toBe(T0 - 5 * MIN);
    expect(runTime(first[0], T0)).toBe(runTime({ id: "x", task: { id: "x", desc: "", bg: false, started: T0 - 5 * MIN } }, T0));
    expect(runTime(first[0], T0)).toMatch(/^5 мин/);
    // та же лента, свёрнутая позже (страницу открыли заново): начало то же
    expect(startedOf(runningOf(feedOf(events))[0])).toBe(T0 - 5 * MIN);
  });
  it("работа считает время от своего начала на машине; субагент без куска работы — от времени своего вызова; начала нет нигде — строка без времени, а не «0 с»", () => {
    const live = runningOf(feedOf([agent("ag2", T0 - 3 * MIN), { t: "task", id: "t2", call: "ag2", title: "x", agent: true, at: T0 - 2 * MIN }]));
    expect(startedOf(live[0])).toBe(T0 - 2 * MIN);
    const bare = runningOf(feedOf([agent("ag3", T0 - 4 * MIN)]));
    expect(startedOf(bare[0])).toBe(T0 - 4 * MIN);
    // фоновая работа, начала которой харнес не назвал
    const blind = runningOf(feedOf([{ t: "task", id: "bg", title: "npm run dev", bg: true }]));
    expect(startedOf(blind[0])).toBeUndefined();
    expect(runTime(blind[0], T0)).toBe("");
  });
  it("идущий инструмент в ленте считает время от своего вызова на машине", () => {
    feed([tool({ id: "b", name: "exec_command", kind: "command", input: { command: "npm test" }, at: Date.now() - 5 * MIN })]);
    expect(screen.getByText(/^идёт 5 мин/)).toBeTruthy();
  });
  it("граница панели держит пределы: панель не уже своей наименьшей, второй части остаётся её наименьшая", () => {
    expect(clampSplit(100, 1200, 280, 420)).toBe(280);
    expect(clampSplit(400, 1200, 280, 420)).toBe(400);
    expect(clampSplit(5000, 1200, 280, 420)).toBe(780);
    expect(clampSplit(400, 500, 280, 420)).toBe(280);
  });
  it("отвеченный вопрос: выбранный вариант выделен, свой ответ встаёт вариантом, разрешение — словами кнопок", () => {
    const q = { id: "q", kind: "question", text: "Ветка?", options: [{ label: "main" }, { label: "dev" }], at: 0 } as never;
    expect(askedOf(q, { answers: { "Ветка?": "dev" } })).toEqual([{ question: "Ветка?", options: ["main", "dev"], chosen: ["dev"] }]);
    expect(askedOf(q, { answers: { "Ветка?": "release-2" } })).toEqual([{ question: "Ветка?", options: ["main", "dev", "release-2"], chosen: ["release-2"] }]);
    const p = { id: "p", kind: "permission", text: "rm -rf dist", at: 0 } as never;
    expect(askedOf(p, { action: "allow_always" })[0]).toMatchObject({ chosen: ["Разрешать всегда"], options: ["Разрешить", "Разрешать всегда", "Отклонить"] });
    expect(askedOf(p, { action: "deny", message: "не трогай" })[0].chosen).toEqual(["Отклонить: не трогай"]);
    // чего вопрос не предлагал, того и на карточке нет
    expect(askedOf(p, { action: "allow" })[0].options).toEqual(["Разрешить", "Отклонить"]);
  });
});
});

// Вторая итерация на моке флота: вложения, итог вопроса, «Работа» и «Вам» — как их видит человек.
import { CallError, pointsList, sessionOpen, sessionRemove, sessionUpdate, type Ask, type SessionRow } from "@sb/protocol";
import { act as flush, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { svgUrl } from "../lib/files.ts";
import * as apiModule from "../api.ts";
import { setLocal } from "../lib/local.ts";
import type { Mock } from "../mock/fleet.ts";
import { reads } from "../reads.ts";
import { AskCard } from "./Ask.tsx";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { Conversation } from "./Conversation.tsx";
import { TaskOutput } from "./Dock.tsx";
import { Diff, TodoList } from "./Feed.tsx";
import { HtmlFrame } from "./html.tsx";
import { Inspector } from "./Inspector.tsx";
import { useFleet } from "../store/fleet.ts";
import type { Talk } from "./talk.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const T = Date.now();
let mock: Mock;

beforeEach(async () => {
  mock = await fleetUp("sample");
  // настройки устройства — как у нового человека
  for (const [k, v] of [["work.filter", "mine"], ["work.closed", []]] as const) setLocal(k, v as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const session = (c: string): SessionRow => mock.state.sessions[c];
const fakeTalk = (): Talk => ({ view: {} as never, events: [], loading: false, error: null, reread() {}, more: false, older: "idle", loadMore() {}, send: vi.fn(async () => true), cancel: vi.fn(async () => null), resend: async () => undefined, drop() {}, asides: [], aside: vi.fn(), dropAside() {} });

describe("ввод: вложения и возврат текста", () => {
  it("картинка до отправки видна превью, документ — именем; крестик убирает вложение", async () => {
    page(<Composer s={session("docs@laptop")} talk={fakeTalk()} />);
    const box = screen.getByLabelText("Сообщение сессии");
    const pic = new File([new Uint8Array([137, 80, 78, 71])], "снимок.png", { type: "image/png" }), svg = new File(["<svg/>"], "схема.svg", { type: "image/svg+xml;charset=utf-8" });
    const doc = new File(["текст"], "заметки.txt", { type: "text/plain" });
    fireEvent.paste(box, { clipboardData: { files: [pic, doc, svg] } });
    await waitFor(() => expect(screen.getByAltText("снимок.png")).toBeTruthy());
    await waitFor(() => expect(screen.getByAltText<HTMLImageElement>("схема.svg").src).toBe(svgUrl("<svg/>")));
    expect(screen.getByAltText<HTMLImageElement>("снимок.png").src).toMatch(/^blob:/);
    expect(screen.getByText("заметки.txt")).toBeTruthy();
    expect(screen.queryByAltText("заметки.txt")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Убрать снимок.png" }));
    expect(screen.queryByAltText("снимок.png")).toBeNull();
    expect(screen.getByText("заметки.txt")).toBeTruthy();
  });
  it("отменённое сообщение возвращается в поле, не затирая набранное; кнопки «/ команды» нет — хватает слеша в поле", async () => {
    const ref = createRef<ComposerHandle>();
    page(<Composer ref={ref} s={session("docs@laptop")} talk={fakeTalk()} />);
    const box = screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии");
    fireEvent.change(box, { target: { value: "уже пишу" } });
    flush(() => ref.current!.put("проверь ссылки"));
    expect(box.value).toBe("уже пишу\nпроверь ссылки");
    expect(screen.queryByRole("button", { name: "Команды сессии" })).toBeNull();
  });
});

describe("лента: правка, документ, список дел", () => {
  it("правка: общий кусок свёрнут строкой с числом; нажатие раскрывает правку целиком", () => {
    const before = Array.from({ length: 12 }, (_, i) => `строка ${i}`).join("\n");
    page(<Diff before={before} after={before.replace("строка 11", "новая 11")} />);
    expect(screen.getByRole("button", { name: /9 строк без изменений/ })).toBeTruthy();
    expect(screen.queryByText(/строка 3/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /9 строк без изменений/ }));
    expect(screen.getByText(/строка 3/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /без изменений/ })).toBeNull();
  });
  it("документ HTML, ушедший на другую страницу, снимается; «Показать снова» возвращает его", () => {
    page(<HtmlFrame html="<p>привет</p>" title="док" />);
    const frame = () => document.querySelector("iframe");
    fireEvent.load(frame()!);
    expect(frame()).toBeTruthy();
    fireEvent.load(frame()!);
    expect(frame()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Показать снова" }));
    expect(frame()).toBeTruthy();
  });
  it("список дел над вводом свёрнут до «N из M» и текущего дела; раскрывается списком и сворачивается обратно", () => {
    const todos = [{ content: "прочитать", status: "completed" }, { content: "править", activeForm: "Правлю шапку", status: "in_progress" }, { content: "проверить", status: "pending" }];
    page(<TodoList todos={todos} fold />);
    expect(screen.getByRole("button", { name: "Список дел" }).textContent).toContain("1 из 3");
    expect(screen.getByText(/Правлю шапку/)).toBeTruthy();
    expect(screen.queryByText(/проверить/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Список дел" }));
    expect(screen.getByText(/проверить/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /свернуть/ }));
    expect(screen.queryByText(/проверить/)).toBeNull();
  });
});

describe("вопрос: кто видит и кто ответил", () => {
  const ask = (a: Partial<Ask>): Ask => ({ id: "q1", kind: "question", text: "Какую ветку?", at: T, options: [{ label: "main" }], ...a });
  it("под вопросом — «Вопрос видят: …»", () => {
    page(<AskCard callsign="site@laptop" ask={ask({ to: "~yuri@example.com", seen: ["pult~yuri@example.com", "pult~anya@example.com"] })} />);
    expect(screen.getByText("Вопрос видят: вы (pult), pult anya")).toBeTruthy();
  });
  it("отвеченный вопрос остаётся в ленте карточкой: вопрос, варианты, выбранный выделен, кто ответил", async () => {
    page(<Conversation callsign="site-tests@laptop" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "main" })).toBeTruthy());
    const id = session("site-tests@laptop").ask!.id;
    await waitFor(() => mock.transport.call({ type: "answer", id: "r1", to: "site-tests@laptop", ask: id, answer: { answers: { "Какую ветку выкладывать на тестовый стенд?": "main" } } }));
    const card = await screen.findByRole("group", { name: "Отвеченный вопрос" });
    expect(card.textContent).toContain("Какую ветку выкладывать на тестовый стенд?");
    const chosen = [...card.querySelectorAll(".asked-opt[aria-current]")].map((e) => e.textContent);
    expect(chosen).toEqual(["main"]);
    expect(card.querySelectorAll(".asked-opt").length).toBeGreaterThan(1);
    expect(within(card).getByText(/^ответил /)).toBeTruthy();
    expect(screen.queryByText(/отвечено: main/)).toBeNull();
  });
});

describe("разговор и инспектор", () => {
  it("все действия разговора — в ряду под полем ввода; в шапке их нет; фокус — значком, сжатие — кольцом занятости контекста", async () => {
    page(<Conversation callsign="site@laptop" />);
    const acts = await screen.findByRole("group", { name: "Действия" });
    for (const name of ["Фокус", "Инспектор", "Ещё", "Очистить"]) expect(within(acts).getByRole("button", { name })).toBeTruthy();
    expect(document.querySelector(".conv-head")!.querySelectorAll("button:not(.namebtn)")).toHaveLength(0);
    // кольцо занятости контекста стоит среди значений сессии
    const ring = await within(screen.getByRole("group", { name: "Документ сессии" })).findByRole("button", { name: /^Контекст \d+% · сжать$/ });
    expect(ring.textContent).toMatch(/^\d+%$/);
    // нажатие на кольцо сжимает контекст — одним запросом сессии
    const calls = vi.spyOn(apiModule.api, "call");
    fireEvent.click(ring);
    await waitFor(() => expect(calls.mock.calls.some(([def, input]) => (def as { name: string }).name === "session.call" && (input as { method: string }).method === "compact")).toBe(true));
    const focus = within(acts).getByRole("button", { name: "Фокус" });
    expect(focus.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(focus);
    expect(focus.getAttribute("aria-pressed")).toBe("true");
  });
  it("«Обзор»: очищенные заголовок и стиль ответа уходят null — поле снимается", async () => {
    // источник: карточка web-Work-10
    const calls = vi.spyOn(apiModule.api, "call");
    Object.assign(session("docs@laptop").spec, { title: "шапка", style: "Explanatory" });
    page(<Inspector s={session("docs@laptop")} tab="doc" />);
    for (const [label, key] of [["Заголовок", "title"], ["Стиль ответа", "style"]] as const) {
      const input = await screen.findByLabelText(label);
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.blur(input);
      await waitFor(() => expect(session("docs@laptop").spec).not.toHaveProperty(key));
    }
    expect(calls.mock.calls.filter(([def]) => def === sessionUpdate).map(([, input]) => (input as { patch: unknown }).patch)).toEqual([{ title: null }, { style: null }]);
  });
  // чьё: договор «Машины и места», раздел 3 — предел ставит группа ОС; на Windows — задание (pmx6r0757-w1547); на macOS ставить нечем
  it("«Обзор»: предел памяти — поле у машины на Linux и Windows, пишется числом ГБ, пустое снимает его; на macOS поля нет", async () => {
    const calls = vi.spyOn(apiModule.api, "call"), os = (v: string) => flush(() => useFleet.setState((f) => ({ machines: { ...f.machines, laptop: { ...f.machines.laptop, os: v } } })));
    os("win32");
    for (const [value, ram] of [["12,5", 12.5], ["", undefined]] as const) {
      page(<Inspector s={session("docs@laptop")} tab="doc" />);
      const input = await screen.findByLabelText("Предел памяти, ГБ");
      fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
      await waitFor(() => expect(session("docs@laptop").spec.ram).toBe(ram));
      cleanup();
    }
    expect(calls.mock.calls.filter(([def]) => def === sessionUpdate).map(([, input]) => (input as { patch: unknown }).patch)).toEqual([{ ram: 12.5 }, { ram: null }]);
    os("darwin");
    page(<Inspector s={session("docs@laptop")} tab="doc" />);
    await screen.findByLabelText("Папка");
    expect(screen.queryByLabelText("Предел памяти, ГБ")).toBeNull();
  });
  // чьё: тикет «session.call: форма ответа по методу» — страница читает поля договора, строки готовы для показа
  it("вкладка «Контекст» инспектора на полях договора: занятость и части, серверы, правила, хуки, субагенты, состояние", async () => {
    page(<Inspector s={session("site@laptop")} tab="ctx" />);
    const text = () => document.body.textContent ?? "";
    await waitFor(() => expect(text()).toContain("Версия"));
    for (const seen of ["Разговор", "Инструменты MCP", "24 инструмента", "нужен вход", "сбой", "можно", "Bash(npm run *)", "настройки проекта", "PreToolUse", "node .claude/hooks/gate.mjs", "Explore", "Поиск по коду: только чтение", "2.1.321"]) expect(text(), seen).toContain(seen);
    // процент страница считает сама из used и max
    expect(text()).toContain("420 тыс из 1,0 млн · 42%");
  });
  it("карточка вывода фоновой задачи: полный вывод — без строки о размере; обрезанный — «конец вывода, всего … КБ»", async () => {
    page(<TaskOutput callsign="site@laptop" id="t1" />);
    await waitFor(() => expect(document.querySelector(".bg-out pre")!.textContent).toContain("VITE v8.3.7"));
    expect(document.querySelector(".bg-out")!.textContent).not.toContain("конец вывода");
    cleanup();
    page(<TaskOutput callsign="site@laptop" id="big-1" />);
    await waitFor(() => expect(document.querySelector(".bg-out")!.textContent).toContain("конец вывода, всего 47 КБ"));
    expect(document.querySelector(".bg-out pre")!.textContent).toContain("localhost:5173");
    cleanup();
    // чьё: рабочий флот 20 дек. 2026 — работа кончилась, пока вывод открывали: «get_task_output: no shell or Monitor task with that task_id»
    vi.spyOn(apiModule.api, "call").mockRejectedValue(new CallError("sdk_error", "site@laptop: taskOutput — get_task_output: no shell or Monitor task with that task_id in this session", undefined, []));
    page(<TaskOutput callsign="site@laptop" id="gone" />);
    await waitFor(() => expect(document.querySelector(".bg-out pre")!.textContent).toBe("Работа кончилась: вывода её больше нет"));
    cleanup();
    reads.clear();
    // прочая ошибка Claude концом работы не называется: поломку должны заметить
    vi.mocked(apiModule.api.call).mockRejectedValue(new CallError("sdk_error", "site@laptop: taskOutput — ответ харнеса мимо формы договора", undefined, []));
    page(<TaskOutput callsign="site@laptop" id="gone" />);
    await waitFor(() => expect(document.querySelector(".bg-out pre")!.textContent).toBe("Ошибка Claude: site@laptop: taskOutput — ответ харнеса мимо формы договора"));
    vi.mocked(apiModule.api.call).mockRestore();
  });
});

describe("память сессии в архиве находится по постоянному номеру", () => {
  /** Ответ мока: он отвечает по часам теста — их двигает ожидание. */
  const got = async <R,>(p: Promise<R>): Promise<R> => { let r: { v: R } | undefined; void p.then((v) => (r = { v })); await waitFor(() => expect(r).toBeDefined()); return r!.v; };

  // чьё: тикет pmx6r0757-w516 — страница брала запись архива по позывному и показывала память сессии, которая носила его раньше
  it("«Обзор» говорит, когда сессия сохранена, и ведёт в архив; позывной взяла другая сессия — прежней памяти у неё нет", async () => {
    const { unmount } = page(<Inspector s={session("site@laptop")} />);
    expect((await screen.findByText("В архиве")).nextElementSibling!.querySelector("a")!.getAttribute("href")).toBe("/archive/talk-site%40laptop");
    unmount();
    const was = (await got(apiModule.api.call(pointsList, { machine: "laptop" }))).sessions.find((a) => a.callsign === "site@laptop")!;
    await got(apiModule.api.call(sessionRemove, { to: "site@laptop" }));
    await got(apiModule.api.call(sessionOpen, { to: "@laptop", spec: { name: "site", cwd: "~/projects/other", key: "claude", model: "claude-opus-5-5" } }));
    expect(session("site@laptop").serial).not.toBe(was.serial);
    page(<Inspector s={session("site@laptop")} />);
    // мок отвечает по порядку: ответ на тот же вопрос теста — после ответа странице
    expect((await got(apiModule.api.call(pointsList, { serial: session("site@laptop").serial }))).sessions).toEqual([]);
    expect(screen.queryByText("В архиве")).toBeNull();
  });
});

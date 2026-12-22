// Вторая итерация на моке флота: пара, вложения, итог вопроса, «Работа» и «Вам» — как их видит человек.
import { pointsList, sessionOpen, sessionRemove, sessionUpdate, type Ask, type SessionRow } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act as flush, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef, type ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { usePending, useUi } from "../common.tsx";
import { getLocal, setLocal } from "../lib/local.ts";
import type { Mock } from "../mock/fleet.ts";
import { Work } from "../screens/Work.tsx";
import { Steps } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { AskCard } from "./Ask.tsx";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { Conversation, pairKey } from "./Conversation.tsx";
import { TaskOutput } from "./Dock.tsx";
import { Diff, TodoList } from "./Feed.tsx";
import { HtmlFrame } from "./html.tsx";
import { Inspector } from "./Inspector.tsx";
import type { Talk } from "./talk.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const T = Date.now();
let mock: Mock;

function page(ui: ReactNode, at = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter></QueryClientProvider></MantineProvider>);
}

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  // первый кадр мока: waitFor двигает часы теста, пока он не придёт
  await waitFor(() => new Promise<void>((done) => {
    const link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), link.close(), done()) });
  }));
  usePending.setState({ items: {} });
  localStorage.clear();
  // настройки устройства — как у нового человека
  for (const [k, v] of [["work.filter", "mine"], ["work.view", "list"], ["work.closed", []], ["work.group", "project"], ["work.nested", true], [pairKey("lead@laptop"), "lead"]] as const) setLocal(k, v as never);
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), mock.stop()));

const session = (c: string): SessionRow => mock.state.sessions[c]!;
const fakeTalk = (): Talk => ({ view: {} as never, events: [], loading: false, error: null, more: false, older: "idle", loadMore() {}, send: vi.fn(async () => true), cancel: vi.fn(async () => null), resend() {}, drop() {}, asides: [], aside: vi.fn(), dropAside() {} });

describe("ввод: вложения и возврат текста", () => {
  it("картинка до отправки видна превью, документ — именем; крестик убирает вложение", async () => {
    page(<Composer s={session("docs@laptop")} talk={fakeTalk()} />);
    const box = screen.getByLabelText("Сообщение сессии");
    const pic = new File([new Uint8Array([137, 80, 78, 71])], "снимок.png", { type: "image/png" });
    const doc = new File(["текст"], "заметки.txt", { type: "text/plain" });
    fireEvent.paste(box, { clipboardData: { files: [pic, doc] } });
    await waitFor(() => expect(screen.getByAltText("снимок.png")).toBeTruthy());
    expect((screen.getByAltText("снимок.png") as HTMLImageElement).src).toMatch(/^blob:/);
    expect(screen.getByText("заметки.txt")).toBeTruthy();
    expect(screen.queryByAltText("заметки.txt")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Убрать снимок.png" }));
    expect(screen.queryByAltText("снимок.png")).toBeNull();
    expect(screen.getByText("заметки.txt")).toBeTruthy();
  });
  it("отменённое сообщение возвращается в поле, не затирая набранное; кнопки «/ команды» нет — хватает слеша в поле", async () => {
    const ref = createRef<ComposerHandle>();
    page(<Composer ref={ref} s={session("docs@laptop")} talk={fakeTalk()} />);
    const box = screen.getByLabelText("Сообщение сессии") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "уже пишу" } });
    flush(() => ref.current!.giveBack("проверь ссылки"));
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

describe("пара", () => {
  it("шапка пары одна на обоих: два участника с лампой, именем и делом; показанный ещё раз — обе стороны, ведущий слева; инспектор при «обе» открывается у одной стороны и закрытие возвращает обе", async () => {
    page(<Routes><Route path="/work/:c" element={<Conversation callsign="lead@laptop" />} /></Routes>, "/work/lead@laptop");
    const bar = await screen.findByRole("group", { name: "Пара" });
    expect(document.querySelectorAll(".conv")).toHaveLength(1);
    // своей шапки у колонки нет — участники не повторяются
    expect(document.querySelector(".conv .conv-head")).toBeNull();
    const lead = within(bar).getByRole("button", { name: "Ведущий lead@laptop" }), wing = within(bar).getByRole("button", { name: "Ведомый wing@laptop" });
    expect(lead.getAttribute("aria-pressed")).toBe("true");
    expect(wing.getAttribute("aria-pressed")).toBe("false");
    // скрытая сторона видна в шапке: кто и чем занят
    expect(wing.textContent).toContain("Читает src/jobs/renew.ts");
    useUi.setState({ inspector: false });
    fireEvent.click(lead);
    await waitFor(() => expect(document.querySelectorAll(".conv")).toHaveLength(2));
    expect(getLocal(pairKey("lead@laptop"), "lead")).toBe("both");
    expect([...document.querySelectorAll(".conv")].map((e) => e.getAttribute("data-conv"))).toEqual(["lead@laptop", "wing@laptop"]);
    expect(wing.getAttribute("aria-pressed")).toBe("true");
    // инспектор стороны ведомого: остаётся её разговор и инспектор; закрытие — снова обе
    const insp = () => within(document.querySelector('[data-conv="wing@laptop"]') as HTMLElement).getByRole("button", { name: "Инспектор" });
    fireEvent.click(insp());
    await waitFor(() => expect(screen.getByRole("complementary", { name: "Инспектор" })).toBeTruthy());
    expect([...document.querySelectorAll(".conv")].map((e) => e.getAttribute("data-conv"))).toEqual(["wing@laptop"]);
    expect(lead.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(insp());
    await waitFor(() => expect(document.querySelectorAll(".conv")).toHaveLength(2));
    expect(screen.queryByRole("complementary", { name: "Инспектор" })).toBeNull();
  });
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
  it("«Обзор» и «Журнал» инспектора у пары — в две колонки: ведущий и ведомый", async () => {
    page(<Inspector s={session("lead@laptop")} other={session("wing@laptop")} tab="doc" />);
    const kv = await screen.findByLabelText("Пара");
    expect(within(kv).getByText("ведущий")).toBeTruthy();
    expect(within(kv).getByText("▸ ведомый")).toBeTruthy();
    expect(within(kv).getByText("Состояние")).toBeTruthy();
    cleanup();
    page(<Inspector s={session("lead@laptop")} other={session("wing@laptop")} tab="log" />);
    await waitFor(() => expect(document.querySelectorAll(".pairlog > div")).toHaveLength(2));
    expect(document.querySelector(".pairlog")!.textContent).toContain("▸ wing@laptop");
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
  });
  it("в «Работе» пара — одной строкой «ведущий ▸ ведомый»; своей строки у ведомого нет; строка объясняет, почему она моя", async () => {
    setLocal("work.filter", "all");
    page(<Routes><Route path="*" element={<Work />} /></Routes>, "/work");
    const list = within(await screen.findByLabelText("Работа"));
    await waitFor(() => expect(list.getByText("Замена клиента оплаты")).toBeTruthy());
    const lead = document.querySelector('[aria-label="Работа"] [data-call="lead@laptop"]')!;
    expect(lead.textContent).toContain("▸");
    expect(lead.textContent).toContain("Поиск вызовов старого клиента");
    expect(document.querySelector('[aria-label="Работа"] [data-call="wing@laptop"]')).toBeNull();
    expect(lead.getAttribute("title")).toBe("вы открыли");
  });
});

describe("точки сессии: её записи архив находит по постоянному номеру", () => {
  /** Ответ мока: он отвечает по часам теста — их двигает ожидание. */
  const got = async <R,>(p: Promise<R>): Promise<R> => { let r: { v: R } | undefined; void p.then((v) => (r = { v })); await waitFor(() => expect(r).toBeDefined()); return r!.v; };

  // чьё: тикет pmx6r0757-w516 — страница брала запись архива по позывному и удаляла точки сессии, которая носила его раньше
  it("позывной раньше носила другая сессия: её точек во вкладке нет, а «не сохранять точки» их не трогает", async () => {
    const was = (await got(apiModule.api.call(pointsList, { machine: "laptop" }))).sessions.find((a) => a.callsign === "site@laptop")!;
    await got(apiModule.api.call(sessionRemove, { to: "site@laptop" }));
    await got(apiModule.api.call(sessionOpen, { to: "@laptop", spec: { name: "site", cwd: "~/projects/other", key: "claude", model: "claude-opus-5-5", backup: true } }));
    expect(session("site@laptop").serial).not.toBe(was.serial);
    page(<><Steps /><Inspector s={session("site@laptop")} tab="points" /></>);
    await screen.findByText("Точек пока нет");
    cleanup();

    page(<><Steps /><Inspector s={session("site@laptop")} tab="doc" /></>);
    const calls = vi.spyOn(apiModule.api, "call");
    fireEvent.click(await screen.findByLabelText("Сохранять точки в архив"));
    fireEvent.change(await screen.findByLabelText(/Введите имя сессии/), { target: { value: "site" } });
    fireEvent.click(screen.getByRole("button", { name: "Удалить из архива" }));
    await waitFor(() => expect(calls.mock.calls.filter(([d]) => d.name === "points.delete").map(([, input]) => input)).toEqual([{ serial: session("site@laptop").serial }]));
    await waitFor(() => expect(screen.queryByLabelText(/Введите имя сессии/)).toBeNull());
    expect((await got(apiModule.api.call(pointsList, { sid: was.sid }))).sessions[0]!.points).toBe(was.points);
  });
});

// Разговор с сессией на моке флота: вопрос, ввод, лента и шапка — как их видит человек.
import { ACTION_WORD, answer, type Ask, CallError, type SessionRow } from "@sb/protocol";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { UNDO_MS, usePending } from "../common.tsx";
import { stIn, wordOf } from "../lib/state.tsx";
import type { Mock } from "../mock/fleet.ts";
import { groupOf, useFleet, waitsYou } from "../store/fleet.ts";
import type { Hearing } from "../speech/contract.ts";
import * as speechModule from "../speech/index.ts";
import { AskCard, typed } from "./Ask.tsx";
import { Composer } from "./Composer.tsx";
import { Chat, Conversation } from "./Conversation.tsx";
import { Inspector } from "./Inspector.tsx";
import { draft, type Talk } from "./talk.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

// страница без адреса флота говорит с моком; ?still — мок без своего таймера
vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  // поле ввода Mantine слушает загрузку шрифтов: в тестовой среде документа шрифтов нет
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const T = Date.now();
let mock: Mock;

beforeEach(async () => (typed.clear(), void (mock = await fleetUp("sample"))));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const ask = (a: Partial<Ask>): Ask => ({ id: "q1", kind: "question", text: "Какую ветку?", at: T, ...a });
const labels = (kind: "permission" | "plan") => Object.values(ACTION_WORD[kind]).map((label) => ({ label }));
const pending = () => Object.values(usePending.getState().items);

describe("вопрос сессии", () => {
  it("несколько вопросов — карточка на каждый, все видны сразу; выбор нескольких — флажками; ответ собран по всем и уходит, когда отвечены все", () => {
    page(<AskCard callsign="site@laptop" ask={ask({ input: { questions: [{ question: "Ветка?", options: [{ label: "main" }, { label: "release" }] }, { question: "Что проверить?", multiSelect: true, options: [{ label: "тесты" }, { label: "снимки" }] }] } })} />);
    expect(screen.getByRole("group", { name: "Вопрос 1 из 2" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Вопрос 2 из 2" })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Ответить" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "main" }));
    expect(pending()).toEqual([]);
    expect(screen.getByText("Отвечено 1 из 2")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("тесты"));
    fireEvent.click(screen.getByLabelText("снимки"));
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    expect(pending()).toEqual(["site@laptop: отвечено «main; тесты, снимки»"]);
  });
  it("один вопрос с одним выбором уходит нажатием варианта; свой ответ — полем", () => {
    const { unmount } = page(<AskCard callsign="site@laptop" ask={ask({ options: [{ label: "main", about: "зелёный коммит" }, { label: "release" }] })} />);
    fireEvent.click(screen.getByRole("button", { name: "main" }));
    expect(pending()).toEqual(["site@laptop: отвечено «main»"]);
    unmount();
    usePending.setState({ items: {} });
    page(<AskCard callsign="site@laptop" ask={ask({ id: "q9", options: [{ label: "main" }] })} />);
    fireEvent.change(screen.getByLabelText("Свой ответ"), { target: { value: "hotfix" } });
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    expect(pending()).toEqual(["site@laptop: отвечено «hotfix»"]);
  });
  // чьё: слово code-front 23 дек. — набранное не стирать, пока ответ не принят (w797)
  it("ответ не ушёл — карточка снова на месте с набранным, и об этом сказано; ушёл — набранное забыто", async () => {
    const real = apiModule.api.call.bind(apiModule.api), got: unknown[] = [];
    let cut = true;
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: { name: string }, input: { answer: unknown }) => {
      if (def.name !== "answer") return real(def as never, input as never);
      if (cut) throw new CallError("offline", "Failed to fetch");
      return got.push(input.answer), {};
    }) as never);
    const q = ask({ id: "q-cut", options: [{ label: "main" }] }), field = () => screen.getByLabelText<HTMLInputElement>("Свой ответ");
    useFleet.getState().setLink("closed");
    page(<AskCard callsign="site@laptop" ask={q} />);
    fireEvent.change(field(), { target: { value: "hotfix, вторая ветка" } });
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS + 10));
    expect((await screen.findByText("Ответ не ушёл")).parentElement!.textContent).toContain("Нет связи с флотом");
    expect(field().value).toBe("hotfix, вторая ветка");
    // ушли с экрана и вернулись — тоже
    cleanup();
    cut = false;
    page(<AskCard callsign="site@laptop" ask={q} />);
    expect(field().value).toBe("hotfix, вторая ветка");
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS + 10));
    expect(JSON.stringify(got)).toContain("hotfix, вторая ветка");
    await waitFor(() => expect(field().value).toBe(""));
  });
  it("разрешение: слова для человека; отказ — с причиной; «Весь ввод» раскрывает ввод инструмента", () => {
    page(<AskCard callsign="deploy@server" ask={ask({ kind: "permission", text: "rm -rf dist", input: { command: "rm -rf dist", timeout: 5 }, options: labels("permission") })} />);
    expect(screen.getByRole("button", { name: "Разрешить" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Разрешать всегда" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Весь ввод" }));
    expect(screen.getByText(/"timeout": 5/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Отклонить" }));
    fireEvent.change(screen.getByLabelText("Причина"), { target: { value: "не трогай dist" } });
    fireEvent.click(screen.getByRole("button", { name: "Отклонить" }));
    expect(pending()).toEqual(["deploy@server: отвечено «Отклонить: не трогай dist»"]);
  });
  // чьё: тикет pmx6r0757-w822 — Gemini и GPT разрешения не запоминают, а кнопка обещала
  it("запоминать нечего — «Разрешать всегда» в вопросе нет, остальные действия на месте", () => {
    page(<AskCard callsign="deploy@server" ask={ask({ kind: "permission", text: "rm -rf dist", options: labels("permission").filter((o) => o.label !== ACTION_WORD.permission.allow_always) })} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Разрешить", "Отклонить"]);
  });
  it("план: «Одобрить и разрешать правки»", () => {
    page(<AskCard callsign="api@server" ask={ask({ kind: "plan", text: "## План\n\n1. Шаг", options: labels("plan") })} />);
    fireEvent.click(screen.getByRole("button", { name: "Одобрить и разрешать правки" }));
    expect(pending()).toEqual(["api@server: отвечено «Одобрить и разрешать правки»"]);
  });
});

describe("ввод", () => {
  const session = (): SessionRow => mock.state.sessions["docs@laptop"];
  const fake = (): Talk => ({ view: {} as never, events: [], loading: false, error: null, reread() {}, more: false, older: "idle", loadMore() {}, send: vi.fn(async () => true), cancel: vi.fn(async () => null), resend() {}, drop() {}, asides: [], aside: vi.fn(), dropAside() {} });
  it("«/» показывает команды сессии из списка SDK; черновик переживает уход; Enter отправляет; «/btw» спрашивает сбоку", async () => {
    const talk = fake();
    const { unmount } = page(<Composer s={session()} talk={talk} />);
    const box = screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии");
    fireEvent.change(box, { target: { value: "/re" } });
    await waitFor(() => expect(screen.getByText("/review")).toBeTruthy());
    fireEvent.change(box, { target: { value: "Допиши раздел" } });
    expect(draft.get("docs@laptop")).toBe("Допиши раздел");
    unmount();
    page(<Composer s={session()} talk={talk} />);
    const again = screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии");
    expect(again.value).toBe("Допиши раздел");
    fireEvent.keyDown(again, { key: "Enter" });
    await waitFor(() => expect(talk.send).toHaveBeenCalledWith("Допиши раздел", undefined, undefined));
    expect(draft.get("docs@laptop")).toBe("");
    fireEvent.change(again, { target: { value: "/btw а ссылки проверены?" } });
    fireEvent.keyDown(again, { key: "Enter" });
    await waitFor(() => expect(talk.aside).toHaveBeenCalledWith("а ссылки проверены?"));
  });
  it("подсказка следующего сообщения берётся кликом; у занятой сессии — две кнопки отправки и «Прервать ход»", () => {
    const { unmount } = page(<Composer s={session()} talk={fake()} hint="Покажи, что изменилось" />);
    fireEvent.click(screen.getByText("Покажи, что изменилось"));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии").value).toBe("Покажи, что изменилось");
    unmount();
    page(<Composer s={mock.state.sessions["site@laptop"]} talk={fake()} />);
    for (const name of ["Отправить следующим", "Отправить сейчас", "Прервать ход"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    expect(screen.queryByLabelText("Когда взять сообщение")).toBeNull();
  });
});

describe("разговор на моке", () => {
  // чьё: дизайн «непрерываемый флот», секция «Перезапуск — просьба, и она ждёт тишины» (слово владельца 11 дек.)
  it("кнопка «Перезапустить» шлёт просьбу, а не остановку и запуск: сессия посреди хода работает дальше, у кнопки знак ожидания", async () => {
    page(<Conversation callsign="site@laptop" />);
    const button = await screen.findByRole("button", { name: "Перезапустить сессию" });
    expect(button.querySelector(".after-turn")).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(mock.state.sessions["site@laptop"].later).toEqual(["restart"]));
    expect(mock.state.sessions["site@laptop"].state).toBe("busy");
    // строка сессии дошла до страницы кадром картины: знак — из неё
    useFleet.getState().apply({ type: "roster.delta", sessions: [{ callsign: "site@laptop", row: mock.state.sessions["site@laptop"] }] });
    await waitFor(() => expect(screen.getByRole("button", { name: "Перезапустить сессию" }).querySelector(".after-turn")).toBeTruthy());
  });

  // чьё: дизайн «непрерываемый флот», секция «Обновление флота процесс не трогает»: что ждёт нового процесса — знак, страница читает его из строки
  it("процесс пережил обновление флота: у кнопки перезапуска знак, в «Обзоре» словами — что встанет с новым процессом; нечему — ни знака, ни строки", async () => {
    const row = (later?: string[]) => act(() => useFleet.getState().apply({ type: "roster.delta", sessions: [{ callsign: "site@laptop", row: { ...mock.state.sessions["site@laptop"], later } }] }));
    page(<><Conversation callsign="site@laptop" /><Inspector s={mock.state.sessions["site@laptop"]} /></>);
    const button = await screen.findByRole("button", { name: "Перезапустить сессию" });
    expect(button.querySelector(".after-turn")).toBeNull();
    expect(screen.queryByText("С новым процессом")).toBeNull();
    row(["build", "sdk", "project"]);
    await waitFor(() => expect(button.querySelector(".after-turn")).toBeTruthy());
    cleanup();
    page(<Inspector s={useFleet.getState().sessions["site@laptop"]} />);
    expect((await screen.findByText("С новым процессом")).nextElementSibling!.textContent).toBe("новая сборка, новая версия движка, проект");
  });

  it("лента, действующая модель в шапке, список дел и своё сообщение со статусом «в очереди» и отменой", async () => {
    page(<Conversation callsign="site@laptop" />);
    await waitFor(() => expect(screen.getByText(/Шапка больше не ломается/)).toBeTruthy());
    await waitFor(() => expect(screen.getByLabelText("Модель").textContent).toContain("Fable 5.2"));
    const box = screen.getByLabelText("Сообщение сессии");
    fireEvent.change(box, { target: { value: "И подвал тоже" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(screen.getAllByText("в очереди").length).toBeGreaterThan(0));
    expect(screen.queryByText(/после хода/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Отменить" }));
    await waitFor(() => expect(screen.getByText(/снято с очереди/)).toBeTruthy());
  });
  it("сессия со сбоем: карточка «не запустилась» с «Почему» открывает журнал сессии", async () => {
    page(<Conversation callsign="hotfix@laptop" />);
    await waitFor(() => expect(screen.getByText("Сессия не запустилась")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Почему" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Журнал" }).getAttribute("aria-selected")).toBe("true"));
  });
  // источник: w1186 — у колонки чужого экрана журнала нет, и «Почему» нажималась впустую
  it("та же сессия колонкой другого экрана: причина в карточке, кнопки «Почему» нет", async () => {
    page(<Chat callsign="hotfix@laptop" slot={{}} />);
    await waitFor(() => expect(screen.getByText("Сессия не запустилась")).toBeTruthy());
    expect(screen.getByText(useFleet.getState().sessions["hotfix@laptop"].error!)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Почему" })).toBeNull();
  });
  // источник: w1183 — сказанное и набранное пропадало: на вопрос из нескольких частей машина строку не принимает
  it("ответ голосом не принят — сказанное и набранное снова в поле; принят — поле пусто", async () => {
    let hearing!: Hearing, refuse = true;
    vi.spyOn(speechModule, "speech").mockReturnValue({ name: "fake", able: () => true, listen: (on) => ((hearing = on), { stop() {} }), speak: () => ({ add() {}, end() {}, hush() {}, stop() {} }) });
    const c = Object.values(useFleet.getState().sessions).find((s) => s.ask?.kind === "question" && !s.ask.gone)!.callsign, real = apiModule.api.call.bind(apiModule.api);
    const spy = vi.spyOn(apiModule.api, "call").mockImplementation(((def: unknown, i: never) => (def === answer ? (refuse ? Promise.reject(new CallError("bad_input", "ответьте на каждую часть")) : Promise.resolve({})) : real(def as never, i))) as never);
    page(<Conversation callsign={c} />);
    const box = await screen.findByLabelText<HTMLTextAreaElement>("Сообщение сессии"), said = () => spy.mock.calls.filter(([d]) => (d as unknown) === answer).length;
    fireEvent.change(box, { target: { value: "ветка" } });
    fireEvent.click(screen.getByRole("button", { name: "Разговор голосом" }));
    act(() => hearing.turn("main"));
    await waitFor(() => expect(box.value).toBe("ветка main"));
    refuse = false;
    act(() => hearing.turn("точно"));
    await waitFor(() => expect(said()).toBe(2));
    expect(box.value).toBe("");
  });
});

// чьё: слово code-chief и code-front 23 дек. — «по первому уведомлению он должен найти то, ради чего пришёл»: вопрос остаётся в ленте без кнопок, ответ — сообщением
describe("процесс умер, пока ждал ответа человека", () => {
  const WHY = "Процесс сессии перезапустился — ответьте сообщением";
  const gone = () => document.querySelector<HTMLElement>("[data-ask]")!;
  const row = (c: string) => useFleet.getState().sessions[c];

  it("вопрос стоит в ленте с вариантами и без единой кнопки, сессия — в «Ждёт вас»; ответ уходит сообщением, а с новым ходом зова уже нет", async () => {
    const C = "site-tests@laptop", spy = vi.spyOn(apiModule.api, "call"), me = useFleet.getState().you!.person;
    page(<Conversation callsign={C} />, `/work/${C}`);
    await screen.findByRole("button", { name: "main" });
    act(() => mock.die(C));
    await screen.findByText(WHY);
    expect(document.querySelectorAll("[data-ask]")).toHaveLength(1);
    expect(gone().querySelectorAll("button, input, a, [role=button]")).toHaveLength(0);
    expect(gone().textContent).toContain("Какую ветку выкладывать");
    expect([...gone().querySelectorAll("li b")].map((x) => x.textContent)).toEqual(row(C).ask!.options!.map((o) => o.label));
    // лента, открытая заново, встаёт на него так же, как на живой вопрос
    expect(gone().dataset.open).toBe("");
    const st = stIn(useFleet.getState(), row(C));
    expect([row(C).state, st, wordOf(row(C), st), groupOf(row(C), me), waitsYou({ ...useFleet.getState(), sessions: { [C]: row(C) } })]).toEqual(["idle", "ask", "ждёт вас", "wait", true]);
    const box = screen.getByLabelText("Сообщение сессии");
    fireEvent.change(box, { target: { value: "main" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(row(C).ask ?? null).toBeNull());
    const sent = spy.mock.calls.map(([def, f]) => [(def as { name: string }).name, (f as { text?: string }).text]);
    expect(sent.filter(([n]) => n === "message" || n === "answer")).toEqual([["message", "main"]]);
    // вопрос остаётся историей: без зова и без просьбы ответить
    await waitFor(() => expect(screen.queryByText(WHY)).toBeNull());
    expect(gone().textContent).toContain("Процесс сессии перезапустился");
    expect(gone().dataset.open).toBeUndefined();
  });

  it.each([["разрешение", "deploy@server"], ["план", "api@server"], ["форма", "forms@anya-pc"]])("%s: текст вопроса на месте, действий нет", async (_, C) => {
    page(<Conversation callsign={C} />, `/work/${C}`);
    await waitFor(() => expect(gone()).toBeTruthy());
    act(() => mock.die(C));
    await screen.findByText(WHY);
    expect(document.querySelectorAll("[data-ask]")).toHaveLength(1);
    expect(gone().querySelectorAll("button, input, a, [role=button]")).toHaveLength(0);
    expect(gone().textContent.length).toBeGreaterThan(WHY.length + 20);
  });
});

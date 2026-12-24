// Разговор на странице: история записями из службы истории, подписка с места последней записи, кадры ленты по местам.
// Эталоны 26 и 28 дизайна «Gemini во флоте: один разговор, любые харнесы» — часть страницы. Флот — мок: история и машина в нём — разные запросы,
// как на флоте; отставание истории от машины тест задаёт подменой ответа истории.
import { CallError, type FeedEvent, isRecord, notice, READ_MS, sessionHistory, sessionOpen, sessionRewind, type TalkRecord } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { type Event, fold } from "../chat/fold.ts";
import { reply, say, seated, text } from "../mock/convo.ts";
import { useUi } from "../common.tsx";
import type { Mock } from "../mock/fleet.ts";
import { useFleet } from "../store/fleet.ts";
import { Conversation } from "./Conversation.tsx";
import { insert, placed, useTalk, useTalks } from "./talk.ts";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

/** Чем рисовали инспектор: строка сессии на каждую отрисовку. */
const drawn = vi.hoisted(() => [] as unknown[]);
vi.mock("./Inspector.tsx", () => ({ Inspector: ({ s }: { s: unknown }) => (drawn.push(s), <div data-testid="insp" />) }));

const C = "arch@laptop";
let mock: Mock;
/** запросы страницы флоту: имя и ввод — по порядку */
let calls: Array<{ name: string; input: any; done?: true }>;
/** подмена ответа запроса: имя → что вернуть вместо ответа мока */
let stub: (name: string, input: any, real: () => Promise<any>) => Promise<any>;

beforeEach(async () => {
  mock = await fleetUp("sample");
  calls = [];
  stub = (_name, _input, real) => real();
  const call = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) => {
    const asked: (typeof calls)[number] = { name: def.name, input };
    calls.push(asked);
    return stub(def.name, input, () => call(def, input, o)).finally(() => (asked.done = true));
  }) as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

/** Запрос моку вне страницы: ответ приходит по часам теста. */
const ask = async <T,>(p: Promise<T>): Promise<T> => (await vi.runAllTimersAsync(), p);
/** Довести разговор сессии до n записей: вести от машины — по записи на каждую. */
async function grow(n: number) {
  const have = (await ask(apiModule.api.call(sessionHistory, { to: C, limit: 200 }))).records.length;
  await ask(Promise.all(Array.from({ length: n - have }, (_, i) => apiModule.api.call(notice, { to: C, kind: "news", text: `весть ${have + i + 1}` }))));
  calls.length = 0;
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const places = (events: readonly Event[]) => events.filter((e): e is TalkRecord => "kind" in e).map((r) => r.seq);
const asked = (name: string) => calls.filter((c) => c.name === name).map((c) => c.input);
/** История флота отстаёт от машины: отдаёт записи не дальше места upto. */
const lag = (upto: () => number) => {
  stub = async (name, _input, real) => {
    const r = await real();
    return name === "session.history" ? { ...r, records: r.records.filter((x: TalkRecord) => x.seq <= upto()) } : r;
  };
};

describe("отрезок истории", () => {
  // чьё: дизайн «Gemini во флоте» — эталон 28: беда сессии стоит в ленте на своём месте — за записью, после которой пришла
  it("эталон 28 · беда из истории встаёт между записями: after 41 — между 41 и 42; after 0 — раньше первой записи отрезка", () => {
    const records = seated([say("раз", 1), reply([text("два")], 2), say("три", 3)], C, 40) as TalkRecord[];
    const trouble = (after: number, why: string) => ({ after, level: "warn" as const, msg: "call", why, at: 5 });
    const list = placed(records, [trouble(0, "до отрезка"), trouble(41, "вызов модели отклонён"), trouble(43, "после отрезка")]);
    expect(list.map((e) => (isRecord(e) ? e.seq : e.t === "trouble" ? e.why : ""))).toEqual(["до отрезка", 41, "вызов модели отклонён", 42, 43, "после отрезка"]);
    // место беды — её положение в ленте: в живом куске его нет
    expect(list[2]).toEqual({ t: "trouble", level: "warn", msg: "call", why: "вызов модели отклонён", at: 5 });
  });
});

describe("лента страницы по местам записей", () => {
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: история флота и машина сходятся в ленте по местам записей
  it("эталон 26 · история дала места 1…40, подписка с места 40 — 41…47: в ленте 1…47 без повторов и дыр; новая запись кадром — на месте 48", async () => {
    await grow(47);
    lag(() => 40);
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 47)));
    expect(asked("session.history")).toEqual([{ to: C, limit: 80 }]);
    expect(asked("session.watch")).toEqual([{ to: C, after: 40 }]);
    await act(() => ask(apiModule.api.call(notice, { to: C, kind: "news", text: "весть 48" })));
    expect(places(result.current.events)).toEqual(range(1, 48));
    expect(result.current.view.rows.at(-1)).toMatchObject({ k: "in", text: "весть 48", key: "48:0" });
  });

  // чьё: разбор первой страницы (w585, w632) — экран разговора рисовался на каждом событии ленты ради данных, которых инспектор не читает
  it("событие ленты рисует ленту, а не инспектор рядом: он рисуется только на новую строку сессии", async () => {
    useUi.setState({ inspector: true });
    render(<MantineProvider env="test"><QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[`/work/${C}`]}><Routes><Route path="/work/:c" element={<Conversation callsign={C} />} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
    await screen.findByTestId("insp");
    // часы кэша в ряду тикают без конца: время идёт шагами, а не «до последнего таймера»
    await act(() => vi.advanceTimersByTimeAsync(1000));
    drawn.length = 0;
    for (const n of [1, 2, 3]) await act(async () => (void apiModule.api.call(notice, { to: C, kind: "news", text: `весть ${n}` }), await vi.advanceTimersByTimeAsync(1000)));
    expect(screen.getByText("весть 3")).toBeTruthy();
    expect(drawn).toHaveLength(new Set(drawn).size);
  });

  // чьё: договор — «gap: true — следующей за ней записи у машины уже нет: дочитать историю и назвать новое место»
  it("эталон 26 · gap: страница дочитывает историю после своего места и подписывается с нового", async () => {
    await grow(47);
    // история отстаёт при первом чтении; машина записей 41…47 уже не помнит — их отдаёт только история
    let upto = 40;
    lag(() => upto);
    const real = stub;
    stub = async (name, input, call) => {
      if (name !== "session.watch" || input.after !== 40) return real(name, input, call);
      upto = 47;
      return { seq: 47, gap: true };
    };
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 47)));
    expect(asked("session.history")).toEqual([{ to: C, limit: 80 }, { talk: expect.any(String), after: 39, limit: 200 }]);
    expect(asked("session.watch")).toEqual([{ to: C, after: 40 }, { to: C, after: 47 }]);
    expect(result.current.error).toBeNull();
  });

  // чьё: договор — «seq — место последней записи разговора»: кадр, место которого дальше ленты страницы, — дыра
  it("кадр с местом дальше следующего — дыра: подписка заново с последнего места приносит пропущенное, лента без повторов и дыр", async () => {
    await grow(20);
    // соединение зрителя, которое теряет один кадр ленты по слову теста
    let drop = false;
    const open = mock.transport.open.bind(mock.transport);
    vi.spyOn(mock.transport, "open").mockImplementation((role, o) => open(role, role === "watch" ? { ...o, onFrame: (f) => (drop && f.type === "session.events" ? void (drop = false) : o.onFrame(f)) } : o));
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.watch")).toEqual([{ to: C, after: 20 }]));
    calls.length = 0;
    // кадр с записью 21 потерян; следующий несёт запись 22
    drop = true;
    await act(() => ask(apiModule.api.call(notice, { to: C, kind: "news", text: "весть 21" })));
    expect(places(result.current.events)).toEqual(range(1, 20));
    await act(() => ask(apiModule.api.call(notice, { to: C, kind: "news", text: "весть 22" })));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 22)));
    expect(asked("session.watch")).toEqual([{ to: C, after: 20 }]);
    expect(asked("session.history")).toEqual([]);
  });

  // чьё: устав — ожидаемая ветка «соединение с объектом машины оборвалось — клиенты переподключаются»
  it("после обрыва соединения — подписка заново с последнего места: записи за время обрыва дочитаны, в ленте 1…N без повторов и дыр", async () => {
    await grow(20);
    // соединение зрителя, которое тест рвёт и возвращает: пока оно оборвано, кадры ленты до страницы не доходят
    let cut = false, back: () => void = () => {};
    const open = mock.transport.open.bind(mock.transport);
    vi.spyOn(mock.transport, "open").mockImplementation((role, o) => {
      if (role !== "watch") return open(role, o);
      back = () => o.onState?.("open");
      return open(role, { ...o, onFrame: (f) => void (cut || o.onFrame(f)) });
    });
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.watch")).toEqual([{ to: C, after: 20 }]));
    cut = true;
    await act(() => ask(Promise.all([21, 22].map((n) => apiModule.api.call(notice, { to: C, kind: "news", text: `весть ${n}` })))));
    expect(places(result.current.events)).toEqual(range(1, 20));
    calls.length = 0;
    cut = false;
    act(back);
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 22)));
    expect(asked("session.watch")).toEqual([{ to: C, after: 20 }]);
    expect(asked("session.history")).toEqual([]);
    // лента идёт дальше с нового места
    await act(() => ask(apiModule.api.call(notice, { to: C, kind: "news", text: "весть 23" })));
    expect(places(result.current.events)).toEqual(range(1, 23));
  });

  // чьё: слово code-front 23 дек. — полоса связи и лента не расходятся (w797); обрывы в коробке: лента молчала ещё до 23 с
  it("картина ожила, сеть вернулась, страницу снова видно — соединение ленты проверяется сейчас, а не в свой такт; ушли — нет", async () => {
    await grow(20);
    let wakes = 0;
    const open = mock.transport.open.bind(mock.transport);
    vi.spyOn(mock.transport, "open").mockImplementation((role, o) => (role === "watch" ? { ...open(role, o), wake: () => void wakes++ } : open(role, o)));
    const { unmount } = renderHook(() => useTalk(C)), page = (s: "open" | "closed") => act(() => useFleet.getState().setLink(s));
    page("open");
    await waitFor(() => expect(asked("session.watch")).toEqual([{ to: C, after: 20 }]));
    wakes = 0;
    page("closed");
    expect(wakes).toBe(0);
    page("open");
    expect(wakes).toBe(1);
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(wakes).toBe(3);
    unmount();
    window.dispatchEvent(new Event("online"));
    expect(wakes).toBe(3);
  });

  // чьё: коробка 23 дек. (w797) — после сна картина зелёная, а лента молчала дольше минуты без слов: просьба о подписке пропала
  it("подписка осталась без ответа — слова на месте ленты и новая просьба сама; удалась — записи догнаны, слов нет", async () => {
    await grow(20);
    let lost = 2;
    stub = (name, _input, go) => (name !== "session.watch" || !lost ? go() : --lost ? new Promise(() => {}) : Promise.reject(new CallError("offline", "Failed to fetch")));
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(lost).toBe(1));
    await act(() => vi.advanceTimersByTimeAsync(READ_MS));
    expect(String((result.current.error as Error).message)).toContain("лента не ответила");
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(lost).toBe(0);
    await act(() => ask(apiModule.api.call(notice, { to: C, kind: "news", text: "весть 21" })));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 21)));
    expect(result.current.error).toBeNull();
  });

  // чьё: перебор ленты, code-front-coder 23 дек. (w797) — слова снимала прочитанная история, а лента оставалась глухой до следующего обрыва
  it("прошлое прочитано, а в подписке отказано словом — слова стоят; «Повторить» просит подписку, и лента живая", async () => {
    await grow(20);
    let back: () => void = () => {}, down = true, no = false;
    const open = mock.transport.open.bind(mock.transport);
    vi.spyOn(mock.transport, "open").mockImplementation((role, o) => (role === "watch" && (back = () => o.onState?.("open")), open(role, o)));
    stub = async (name, _input, real) => {
      if (name === "session.history" && down) throw new Error("нет истории");
      if (name === "session.watch" && no) throw new CallError("forbidden", "нельзя", "t1", []);
      return real();
    };
    const { result } = renderHook(() => useTalk(C));
    // подписка удалась и назвала место машины, история — нет; связь моргнула, и теперь наоборот
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    await waitFor(() => expect(calls.every((c) => c.done)).toBe(true));
    expect(String(result.current.error)).toContain("нет истории");
    down = false;
    no = true;
    act(back);
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 20)));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(String(result.current.error)).toContain("нельзя");
    no = false;
    act(() => result.current.reread());
    await waitFor(() => expect(result.current.error).toBeNull());
    await act(() => ask(apiModule.api.call(notice, { to: C, kind: "news", text: "весть 21" })));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 21)));
  });

  // чьё: тот же перебор — удачная просьба по таймеру прошлое не дочитывала, и слова стояли над живой лентой до нажатия или новой записи
  it("подписка удалась со второй просьбы, а прошлое ещё не прочитано — дочитано следом, слов нет, нажимать не нужно", async () => {
    await grow(20);
    let down = true, lost = true;
    stub = async (name, _input, real) => {
      if (name === "session.history" && down) throw new Error("нет истории");
      if (name === "session.watch" && lost) throw ((lost = false), new CallError("offline", "Failed to fetch"));
      return real();
    };
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(lost).toBe(false));
    await waitFor(() => expect(result.current.error).toBeTruthy());
    down = false;
    await act(() => vi.advanceTimersByTimeAsync(1000));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 20)));
    expect(result.current.error).toBeNull();
  });

  // чьё: дизайн «Gemini во флоте» — эталон 28, часть страницы: беда из истории стоит в ленте между своими записями
  it("эталон 28 · беда из истории стоит в ленте страницы между записями 41 и 42", async () => {
    await grow(41);
    mock.trouble(C, "warn", "call", "вызов модели отклонён (400)");
    await grow(43);
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 43)));
    const list = result.current.events as FeedEvent[];
    const at = list.findIndex((e) => !isRecord(e) && e.t === "trouble");
    expect([list[at - 1], list[at + 1]]).toMatchObject([{ seq: 41 }, { seq: 42 }]);
    const rows = result.current.view.rows;
    const line = rows.findIndex((r) => r.k === "line" && r.log);
    expect(rows.slice(line - 1, line + 2)).toMatchObject([{ key: "41:0" }, { k: "line", text: "вызов модели отклонён (400)", tone: "wait" }, { key: "42:0" }]);
  });

  // чьё: договор — hiddenBy: одно правило на флот — им считают и чтение истории, и лента страницы
  it("отметка отката, пришедшая кадром, убирает из ленты записи после своего «до»: перечитывать историю незачем", async () => {
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    const before = result.current.view.rows;
    const last = before.findLast((r) => r.k === "me")!;
    expect(before.at(-1)!.k).toBe("res");
    calls.length = 0;
    await act(() => ask(apiModule.api.call(sessionRewind, { to: C, upto: (last as { uuid: string }).uuid })));
    const rows = result.current.view.rows;
    expect(rows.some((r) => r.key === last.key)).toBe(false);
    expect(rows.at(-1)).toMatchObject({ k: "sys", text: expect.stringContaining(`Откат к «${(last as { text: string }).text.slice(0, 20)}`) });
    // всё, что было до выбранного сообщения, на месте — теми же строками
    expect(rows.slice(0, -1)).toEqual(before.slice(0, before.indexOf(last)));
    expect(asked("session.history")).toEqual([]);
  });
});

describe("страница раньше", () => {
  const talkAt = (callsign: string) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/work/${callsign}`]}><Routes><Route path="/work/:c" element={<Conversation callsign={callsign} />} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  };
  const earlier = () => asked("session.history").filter((i) => i.before !== undefined).map((i) => i.before);
  /** запросы страницы раньше, которые ждут ответа: тест отпускает их сам */
  let held: Array<{ go(): void; fail(): void }>;
  /** Страница истории в тесте — восемь записей вместо восьмидесяти: листать есть что, а рисовать мало. */
  const PAGE = 8;
  const hold = () => {
    held = [];
    stub = (name, input, real) => {
      if (name !== "session.history") return real();
      const page = async () => { const r = await real(); return r.records.length > PAGE ? { ...r, records: r.records.slice(-PAGE), cut: true } : r; };
      return input.before === undefined ? page() : new Promise((ok, no) => held.push({ go: () => ok(page()), fail: () => no(new Error("ClickHouse не ответил")) }));
    };
  };

  // чьё: слово владельца 8 дек. — тикет «автоподгрузка истории»: «один запрос за раз, без повторов при дрожании прокрутки»
  it("один запрос за раз: пока страница раньше идёт, новые просьбы не уходят; пришла — встала перед лентой без повторов и дыр", async () => {
    await grow(20);
    hold();
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(13, 20)));
    expect(result.current).toMatchObject({ more: true, older: "idle" });
    act(() => { for (let i = 0; i < 5; i++) result.current.loadMore(); });
    expect(result.current.older).toBe("loading");
    act(() => result.current.loadMore());
    expect(earlier()).toEqual([13]);
    await act(() => ask(Promise.resolve(held[0].go())));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(5, 20)));
    expect(result.current).toMatchObject({ more: true, older: "idle" });
    expect(earlier()).toEqual([13]);
  });

  it("страница раньше не загрузилась: отказ словами, сам запрос не повторяется; повтор — по просьбе", async () => {
    await grow(12);
    hold();
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(5, 12)));
    act(() => result.current.loadMore());
    await act(async () => held[0].fail());
    await waitFor(() => expect(result.current.older).toEqual({ failed: "ClickHouse не ответил" }));
    expect(places(result.current.events)).toEqual(range(5, 12));
    expect(earlier()).toEqual([5]);
    act(() => result.current.loadMore());
    await act(() => ask(Promise.resolve(held[1].go())));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 12)));
    expect(result.current).toMatchObject({ more: false, older: "idle" });
  });

  // лента у верха (в тесте окно выше содержимого): страницы идут сами, по одной, до начала разговора
  it("лента у верха читает страницы раньше сама, по одной, с индикатором; у начала разговора — метка, запросов больше нет", async () => {
    await grow(20);
    hold();
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    talkAt(C);
    await waitFor(() => expect(earlier()).toEqual([13]));
    expect(document.querySelector('[data-edge="loading"]')?.textContent).toContain("загружаю раньше");
    // дрожание прокрутки, пока страница идёт: второй запрос не уходит
    for (let i = 0; i < 5; i++) fireEvent.scroll(document.querySelector(".feed")!);
    expect(earlier()).toEqual([13]);
    await act(async () => held[0].go());
    await waitFor(() => expect(earlier()).toEqual([13, 5]));
    expect(held).toHaveLength(2);
    await act(async () => held[1].go());
    await waitFor(() => expect(document.querySelector('[data-edge="start"]')?.textContent).toBe("начало разговора"));
    for (let i = 0; i < 5; i++) fireEvent.scroll(document.querySelector(".feed")!);
    expect(earlier()).toEqual([13, 5]);
    expect(screen.queryByText("Раньше")).toBeNull();
  });

  it("страница раньше не загрузилась: «не загрузилось · повторить» на краю ленты, прокрутка запрос не повторяет, кнопка — повторяет", async () => {
    await grow(12);
    hold();
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    talkAt(C);
    await waitFor(() => expect(earlier()).toEqual([5]));
    await act(async () => held[0].fail());
    await waitFor(() => expect(document.querySelector('[data-edge="failed"]')?.textContent).toBe("не загрузилось · повторить"));
    for (let i = 0; i < 5; i++) fireEvent.scroll(document.querySelector(".feed")!);
    expect(earlier()).toEqual([5]);
    fireEvent.click(screen.getByText("повторить"));
    expect(earlier()).toEqual([5, 5]);
    await act(async () => held[1].go());
    await waitFor(() => expect(document.querySelector('[data-edge="start"]')).toBeTruthy());
  });

  // чьё: находка совета 8 дек. — лента смотрела только за высотой строк: окно сжималось под полем ввода, и низ уходил под него
  it("окно ленты стало ниже — поле ввода выросло, встала клавиатура телефона: лента у низа остаётся у низа", async () => {
    await grow(20);
    const watched: Array<{ on: Element[]; changed(): void }> = [];
    vi.stubGlobal("ResizeObserver", class {
      on: Element[] = [];
      changed: () => void;
      constructor(changed: () => void) { this.changed = changed; watched.push(this); }
      observe(el: Element) { this.on.push(el); }
      disconnect() {}
    });
    talkAt(C);
    const feed = await waitFor(() => document.querySelector<HTMLElement>(".feed")!);
    await waitFor(() => expect(document.querySelectorAll(".feed-in > *").length).toBeGreaterThan(5));
    const seen = watched.find((w) => w.on.includes(feed));
    expect(seen, "за высотой окна ленты никто не смотрит").toBeTruthy();
    // окно стало ниже на 300: до низа содержимого теперь 300
    let top = 1400;
    Object.defineProperties(feed, { scrollHeight: { get: () => 2000 }, clientHeight: { get: () => 300 }, scrollTop: { get: () => top, set: (v: number) => void (top = Math.min(v, 1700)) } });
    act(() => seen!.changed());
    expect(top).toBe(1700);
    vi.unstubAllGlobals();
  });

  // чьё: проход дев-флота 23 дек., телефон — отправили сообщение, поле ввода сжалось, и лента осталась выше: своего сообщения не видно
  it("отправил сообщение — лента встаёт у низа, где бы ни стояла", async () => {
    await grow(20);
    let top = 0;
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".feed") ? 300 : 0; });
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".feed") ? 2000 : 0; });
    vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(() => top);
    vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation((v) => void (top = Math.min(v, 1700)));
    talkAt(C);
    await screen.findByText("весть 20");
    top = 900;
    fireEvent.scroll(document.querySelector(".feed")!);
    expect(await screen.findByText("К последнему")).toBeTruthy();
    const box = screen.getByLabelText("Сообщение сессии");
    fireEvent.change(box, { target: { value: "Моё" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(top).toBe(1700));
    expect(screen.queryByText("К последнему")).toBeNull();
  });

  // чьё: находка снимков 22 дек. — вопрос уместился без прокрутки, потом под лентой выросла панель идущих работ, и кнопки ушли за край
  it("лента открылась на вопросе, а окно стало ниже — конец вопроса с кнопками остаётся виден", async () => {
    const watched: Array<{ on: Element[]; changed(): void }> = [];
    vi.stubGlobal("ResizeObserver", class {
      on: Element[] = [];
      changed: () => void;
      constructor(changed: () => void) { this.changed = changed; watched.push(this); }
      observe(el: Element) { this.on.push(el); }
      disconnect() {}
    });
    let height = 600;
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".feed") ? height : 0; });
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".feed") ? 500 : 0; });
    // как у браузера: место не сменилось — события прокрутки нет
    let top = 0;
    vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(() => top);
    vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation((v) => void (top = Math.max(0, Math.min(v, 500 - height))));
    talkAt("audit@server");
    // разговор пришёл — лента встала на вопрос
    await screen.findByText(/Раздаю проверку трём субагентам/);
    expect(document.querySelector("[data-ask][data-open]")).toBeTruthy();
    const feed = document.querySelector<HTMLElement>(".feed")!;
    height = 300;
    act(() => watched.find((w) => w.on.includes(feed))!.changed());
    expect(top).toBe(200);
    vi.unstubAllGlobals();
  });

  // чьё: находка совета 8 дек. — недочитанный разрыв прятал край ленты: отказ страницы раньше оставался без «повторить»
  it("разрыв после подписки не дочитан, страница раньше отказала: край ленты стоит над словами отказа и повторяет запрос", async () => {
    await grow(12);
    hold();
    // машина ушла на 17, а записей 13…17 у неё и у истории нет: разрыв не дочитывается
    const paged = stub;
    stub = (name, input, real) => (name === "session.watch" && input.after === 12 ? Promise.resolve({ seq: 17, gap: true }) : paged(name, input, real));
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    talkAt(C);
    expect(await screen.findByText(/История разговора отстала от машины/)).toBeTruthy();
    await waitFor(() => expect(earlier()).toEqual([5]));
    expect(document.querySelector('[data-edge="loading"]')).toBeTruthy();
    await act(async () => held[0].fail());
    await waitFor(() => expect(document.querySelector('[data-edge="failed"]')?.textContent).toBe("не загрузилось · повторить"));
    fireEvent.click(screen.getByText("повторить"));
    expect(earlier()).toEqual([5, 5]);
    await act(async () => held[1].go());
    await waitFor(() => expect(document.querySelector("[data-edge]")).toBeNull());
    expect(screen.getByText(/История разговора отстала от машины/)).toBeTruthy();
  });
});

// чьё: находка соседки 23 дек. (w997) — история отвечает раньше машины, и пустая она у разговора, который уже начался
describe("разговор, которого в истории ещё нет", () => {
  // чьё: приёмка code-think 24 дек. — страница прошлого чужого разговора уже шла, когда машина назвала свой: ответ ложился в новую ленту
  it("прежняя сессия с тем же позывным была копией, и её прошлое ещё читается: в новую ленту оно не ложится", async () => {
    await grow(20);
    let named = () => {}, late = () => {};
    const watch = new Promise<void>((r) => (named = r)), page = new Promise<void>((r) => (late = r));
    const foreign = (what: string, talk: string) => seated([say(what, 1)], C).map((x) => ({ ...x, talk }));
    stub = async (name, input, real) => {
      if (name === "session.watch") await watch;
      const r = await real();
      if (name !== "session.history") return r;
      if (input.talk === "t-src") return await page, { talk: "t-src", cut: true, records: foreign("прошлое чужого", "t-src") };
      return input.talk ? r : { talk: "t-old", cut: false, records: [{ ...foreign("", "t-old")[0], kind: "mark", what: "open", way: "own", from: "t-src", upto: 1 }] };
    };
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.history").some((i) => i.talk === "t-src")).toBe(true));
    named();
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 20)));
    late();
    await waitFor(() => expect(calls.find((c) => c.input.talk === "t-src")!.done).toBe(true));
    await act(async () => {});
    expect(JSON.stringify(result.current.view)).not.toContain("прошлое чужого");
    expect(result.current.more).toBe(false);
  });

  // источник: дев-флот 24 дек. — новая сессия под именем убранной: история по позывному отдала разговор прежней, и новый не появлялся вовсе
  it.each([["длиннее", 60], ["короче", 1]])("прежняя сессия носила тот же позывной, её разговор %s: в ленте только свой, прошлое читается по его номеру", async (_w, n) => {
    await grow(20);
    const old = "t-old";
    stub = async (name, input, real) => {
      const r = await real();
      return name === "session.history" && !input.talk ? { talk: old, cut: false, records: seated(Array.from({ length: n }, (_, i) => say(`чужое ${i}`, i + 1)), C).map((x) => ({ ...x, talk: old })) } : r;
    };
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.watch").length).toBeGreaterThan(1));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 20)));
    expect(JSON.stringify(result.current.events)).not.toContain("чужое");
    expect([result.current.loading, result.current.error]).toEqual([false, null]);
    expect(asked("session.history").at(-1)).toMatchObject({ talk: `talk-${C}` });
  });
  const talkAt = (callsign: string) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/work/${callsign}`]}><Routes><Route path="/work/:c" element={<Conversation callsign={callsign} />} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  };
  const EMPTY = "Сообщений пока нет";
  const none = () => screen.queryByText(EMPTY), feed = () => document.querySelector(".feed-in")!.textContent;
  /** История пуста, а подписку отвечает тест: go — ответ машины, no — отказ. */
  const silent = (o: { bare?: boolean } = {}) => {
    let go!: () => void, no!: () => void;
    const held = new Promise<void>((ok, bad) => ((go = ok), (no = () => bad(new CallError("not_allowed", "нельзя")))));
    stub = async (name, input, real) => {
      if (name === "session.watch") return held.then(real).then((r) => (o.bare ? { ...r, events: [], live: [], seq: 0, gap: undefined } : r));
      const r = await real();
      return name === "session.history" && !input.talk ? { ...r, records: [], troubles: [], cut: false } : r;
    };
    return { go: () => act(async () => void go()), no: () => act(async () => void no()) };
  };
  const row = (o: object) => act(() => useFleet.setState((f) => ({ sessions: { ...f.sessions, [C]: { ...f.sessions[C], ...o } } })));
  const read = () => waitFor(() => expect(calls.some((c) => c.name === "session.history" && c.done)).toBe(true));

  it("новая: пока машина не ответила, лента читается, слов «сообщений нет» нет; ответила — сообщения на месте", async () => {
    const { go } = silent();
    talkAt(C);
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    expect([none(), !!document.querySelector(".feed-in .mantine-Loader-root")]).toEqual([null, true]);
    await go();
    await waitFor(() => expect(document.querySelectorAll(".feed-in .me, .feed-in .res").length).toBeGreaterThan(0));
    expect(none()).toBeNull();
  });
  it("и правда пусто — машина ответила, и слова встают", async () => {
    const { go } = silent({ bare: true });
    talkAt(C);
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    expect(none()).toBeNull();
    await go();
    expect(await screen.findByText(EMPTY)).toBeTruthy();
  });
  it("свежая копия: слов нет и после ответа машины — разговор исходной ещё читается", async () => {
    const { callsign } = (await ask(apiModule.api.call(sessionOpen, { to: "@laptop", spec: {}, source: { session: C } }))) as { callsign: string };
    calls.length = 0;
    let page!: () => void;
    const { go } = silent(), was = stub, held = new Promise<void>((r) => (page = r));
    stub = (name, input, real) => was(name, input, name === "session.history" && input.talk ? () => held.then(real) : real);
    talkAt(callsign);
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    expect(none()).toBeNull();
    await go();
    await waitFor(() => expect(asked("session.history").some((i) => i.talk)).toBe(true));
    expect(none()).toBeNull();
    await act(async () => void page());
    await waitFor(() => expect(document.querySelectorAll(".feed-in .me, .feed-in .res").length).toBeGreaterThan(0));
  });
  it("давняя: история ответила — разговор виден, машину не ждут", async () => {
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    stub = (name, _input, real) => (name === "session.watch" ? held.then(real) : real());
    talkAt(C);
    await waitFor(() => expect(document.querySelectorAll(".feed-in .me, .feed-in .res").length).toBeGreaterThan(0));
    await act(async () => void go());
  });
  it("машина отказала — её слова, а не вечное чтение", async () => {
    const { no } = silent();
    talkAt(C);
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    await no();
    await waitFor(() => expect(feed()).toContain("нельзя"));
    expect(document.querySelector(".feed-in .mantine-Loader-root")).toBeNull();
  });
  it("ответа не будет — машина не на связи, сессия остановлена, папка: слова сразу, как прочитана история", async () => {
    const name = C.split("@")[1];
    for (const o of [{ state: "stopped" }, { state: "stopped", fresh: true }, null]) {
      useTalks.setState({}, true);
      silent();
      if (o) row(o);
      else (row({ state: "idle", fresh: undefined }), act(() => useFleet.setState((f) => ({ machines: { ...f.machines, [name]: { ...f.machines[name], online: false } } }))));
      calls.length = 0;
      const { unmount } = talkAt(C);
      await read();
      expect(await screen.findByText(EMPTY)).toBeTruthy();
      unmount();
    }
  });
  it("соединение оборвалось, и подписаться не на чем — слова встают, чтение не вечно", async () => {
    let state!: (s: "closed") => void;
    const open = mock.transport.open.bind(mock.transport);
    vi.spyOn(mock.transport, "open").mockImplementation((role, o) => (role === "watch" ? ((state = (s) => o.onState?.(s)), { close() {}, wake() {} } as never) : open(role, o)));
    silent();
    talkAt(C);
    await read();
    expect(none()).toBeNull();
    act(() => state("closed"));
    expect(await screen.findByText(EMPTY)).toBeTruthy();
  });
});

describe("история отказала", () => {
  const talkAt = (callsign: string) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/work/${callsign}`]}><Routes><Route path="/work/:c" element={<Conversation callsign={callsign} />} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  };
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: отказ истории не отнимает живую сессию
  it("слова отказа на месте ленты; живая лента идёт с места машины и ввод работает", async () => {
    mock.setAnalyticsDown(true);
    talkAt("site@laptop");
    expect(await screen.findByText(/Аналитика недоступна/)).toBeTruthy();
    // подписка без места: история не прочитана — место называет машина
    await waitFor(() => expect(calls.filter((c) => c.name === "session.watch" && c.done).map((c) => c.input)).toEqual([{ to: "site@laptop" }]));
    // сессия работает: её ответ приходит кадром и встаёт в ленту под словами отказа
    await act(async () => void mock.tick());
    expect(await screen.findByText(/Берусь: подвал сайта/)).toBeTruthy();
    expect(screen.getByText(/Аналитика недоступна/)).toBeTruthy();
    // ввод работает: сообщение уходит занятой сессии и встаёт в очередь
    const box = screen.getByLabelText("Сообщение сессии");
    fireEvent.change(box, { target: { value: "И подвал" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(document.querySelector('.me[data-state="queued"]')?.textContent).toContain("И подвал"));
    expect(document.querySelectorAll(".me")).toHaveLength(1);
  });

  /** Соединение зрителя, которое тест возвращает после обрыва. */
  const reopened = () => {
    let back = () => {};
    const open = mock.transport.open.bind(mock.transport);
    vi.spyOn(mock.transport, "open").mockImplementation((role, o) => (role === "watch" && (back = () => o.onState?.("open")), open(role, o)));
    return () => act(() => ask(Promise.resolve(back())));
  };
  const news = (n: number) => act(() => ask(apiModule.api.call(notice, { to: C, kind: "news", text: `весть ${n}` })));
  const DOWN = "ClickHouse не ответил";
  /** история отказывает, пока down */
  const downWhile = (down: () => boolean) => void (stub = (name, _input, real) => (name === "session.history" && down() ? Promise.reject(new Error(DOWN)) : real()));

  // чьё: факт — прогон 51184134372 дев-флота: база истории полминуты отвечала отказом, прошлого в ленте не было, пока её не открыли заново
  it("история отказала дважды и ответила: с каждой записью ленты прошлое просится снова, встаёт перед живыми записями без повторов", async () => {
    await grow(20);
    let left = 2;
    downWhile(() => left-- > 0);
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.watch")).toEqual([{ to: C }]));
    expect(result.current.error).toMatchObject({ message: DOWN });
    await news(21);
    expect(places(result.current.events)).toEqual([21]);
    expect(result.current.error).toMatchObject({ message: DOWN });
    await news(22);
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 22)));
    expect(result.current.error).toBeNull();
    // прошлое сошлось с живыми записями: подписка та же, и больше страница ничего не просит
    await news(23);
    expect(places(result.current.events)).toEqual(range(1, 23));
    expect(asked("session.history")).toEqual([{ to: C, limit: 80 }, ...Array(2).fill({ talk: `talk-${C}`, limit: 80 })]);
    expect(asked("session.watch")).toEqual([{ to: C }]);
  });

  it("соединение вернулось — прошлое дочитано само; оно отстало от живых записей — недостающие между ними отдаёт машина", async () => {
    await grow(20);
    let down = true;
    stub = async (name, _input, real) => {
      if (name !== "session.history") return real();
      if (down) throw new Error(DOWN);
      const r = await real();
      return { ...r, records: r.records.filter((x: TalkRecord) => x.seq <= 15) };
    };
    const back = reopened();
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.watch").length).toBe(1));
    await news(21);
    expect(places(result.current.events)).toEqual([21]);
    down = false;
    await back();
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 21)));
    expect(result.current.error).toBeNull();
    expect(asked("session.watch")).toEqual([{ to: C }, { to: C, after: 21 }, { to: C, after: 15 }]);
  });

  // чьё: договор — gap: дочитку истории после обрыва просят снова тем же правилом, что первый отрезок
  it("разрыв после подписки не дочитан — история отказала: следующая запись просит его снова, он встаёт на своё место", async () => {
    await grow(20);
    let down = false;
    downWhile(() => down);
    const plain = stub;
    // записей 21…23 машина уже не помнит
    stub = (name, input, real) => (name === "session.watch" && input.after === 20 ? real().then(() => ({ seq: 23, gap: true })) : plain(name, input, real));
    let cut = false, back = () => {};
    const open = mock.transport.open.bind(mock.transport);
    vi.spyOn(mock.transport, "open").mockImplementation((role, o) => {
      if (role !== "watch") return open(role, o);
      back = () => o.onState?.("open");
      return open(role, { ...o, onFrame: (f) => void (cut || o.onFrame(f)) });
    });
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.watch")).toEqual([{ to: C, after: 20 }]));
    await act(() => ask(Promise.resolve()));
    cut = down = true;
    for (const n of [21, 22, 23]) await news(n);
    cut = false;
    await act(() => ask(Promise.resolve(back())));
    await waitFor(() => expect(result.current.error).toMatchObject({ message: DOWN }));
    down = false;
    await news(24);
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 24)));
    expect(result.current.error).toBeNull();
    expect(asked("session.history").slice(1).every((i) => i.after === 19)).toBe(true);
  });

  it("пока недостающее прошлое читается, живая лента его не ждёт, и второй запрос не уходит", async () => {
    await grow(20);
    let first = true, go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    stub = (name, _input, real) => {
      if (name !== "session.history") return real();
      if (first) return (first = false), Promise.reject(new Error(DOWN));
      return held.then(real);
    };
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    for (const n of [21, 22, 23]) await news(n);
    act(() => result.current.reread());
    expect(places(result.current.events)).toEqual([21, 22, 23]);
    expect(asked("session.history")).toHaveLength(2);
    await act(() => ask(Promise.resolve(go())));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 23)));
  });

  // чьё: условие хозяйки страницы 23 дек. (w1136) — чтение истории висит до полуминуты, и всё это время живая лента не должна молчать
  it("история молчит, а связь моргнула — подписка идёт сразу, и новые записи встают, не дожидаясь истории", async () => {
    await grow(20);
    let first = true, go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    stub = (name, _input, real) => (name !== "session.history" ? real() : first ? ((first = false), Promise.reject(new Error(DOWN))) : held.then(real));
    const back = reopened();
    const { result } = renderHook(() => useTalk(C));
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    await news(21);
    expect(asked("session.history")).toHaveLength(2);
    await back();
    expect(asked("session.watch")).toHaveLength(2);
    await news(22);
    expect(places(result.current.events)).toEqual([21, 22]);
    expect(result.current.error).toMatchObject({ message: DOWN });
    await act(() => ask(Promise.resolve(go())));
    await waitFor(() => expect(places(result.current.events)).toEqual(range(1, 22)));
    expect(result.current.error).toBeNull();
  });

  it("«Повторить» у слов отказа читает прошлое; пока его нет, «начало разговора» лента не говорит", async () => {
    await grow(12);
    let down = true;
    downWhile(() => down);
    talkAt(C);
    expect(await screen.findByText(DOWN)).toBeTruthy();
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    expect(document.querySelector('[data-edge="start"]')).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("весть 12")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(DOWN)).toBeNull());
    expect(document.querySelector('[data-edge="start"]')).toBeTruthy();
  });

  it("у копии разговора после отказа над её началом встаёт и прошлое исходной", async () => {
    const { callsign } = (await ask(apiModule.api.call(sessionOpen, { to: "@laptop", spec: {}, source: { session: C } }))) as { callsign: string };
    await ask(apiModule.api.call(sessionHistory, { to: callsign }));
    calls.length = 0;
    let down = true;
    downWhile(() => down);
    const { result } = renderHook(() => useTalk(callsign));
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    expect(result.current.view.rows).toEqual([]);
    down = false;
    act(() => result.current.reread());
    await waitFor(() => expect(result.current.view.rows.length).toBeGreaterThan(3));
    expect(asked("session.history").filter((i) => i.talk)).toHaveLength(1);
    expect(result.current.error).toBeNull();
  });

  // источник: w1157, дев-флот 23 дек. — «Копия разговора» вставала первой и уезжала вниз на 380 точек; у копии копии — дважды
  it("копия копии открывается сразу целиком: пока источники читаются — загрузка, верх показанной ленты больше не меняется", async () => {
    const copy = async (session: string) => ((await ask(apiModule.api.call(sessionOpen, { to: "@laptop", spec: {}, source: { session } }))) as { callsign: string }).callsign;
    const callsign = await copy(await copy(C)), tops = new Set<string>();
    calls.length = 0;
    const { result } = renderHook(() => { const t = useTalk(callsign); if (!t.loading) tops.add(t.view.rows[0]?.key ?? ""); return t; });
    await waitFor(() => expect(result.current.more).toBe(false));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.view.rows.length).toBeGreaterThan(3);
    expect([...tops]).toHaveLength(1);
    expect(asked("session.history").filter((i) => i.talk)).toHaveLength(2);
  });
  it("источник не прочитался — копия видна без него, со словами отказа", async () => {
    const { callsign } = (await ask(apiModule.api.call(sessionOpen, { to: "@laptop", spec: {}, source: { session: C } }))) as { callsign: string };
    stub = (name, input, real) => (name === "session.history" && input.talk ? Promise.reject(new Error("история молчит")) : real());
    const { result } = renderHook(() => useTalk(callsign));
    await waitFor(() => expect(result.current.older).toEqual({ failed: "история молчит" }));
    expect([result.current.loading, result.current.view.rows.length]).toEqual([false, 1]);
  });

  // источник: w1211, коробка 24 дек. — закрыли разговор в одной вкладке, и вторая молча переставала получать записи: зритель у машины один на устройство
  it("разговор открыт дважды: ушли в одном месте — второе слушает дальше; ушли и там — «не смотрю» сказано один раз", async () => {
    const two = [renderHook(() => useTalk(C)), renderHook(() => useTalk(C))];
    await waitFor(() => expect(asked("session.watch")).toHaveLength(2));
    two[0].unmount();
    await act(async () => {});
    expect(asked("session.unwatch")).toEqual([]);
    two[1].unmount();
    await waitFor(() => expect(asked("session.unwatch")).toHaveLength(1));
  });

  it("отрезок истории снимает своё сообщение страницы, запись которого он принёс, и живые записи до своего конца", () => {
    const [a, b, c] = seated([say("раз", 1), say("два", 2), say("три", 3)], C, 0) as TalkRecord[];
    const mine = { local: (b as { id: string }).id, text: "два", state: "sent" } as Event, lost = { local: "local-2", text: "не ушло", state: "lost" } as Event;
    expect(insert([mine, lost, b, c], [a, b], 0)).toEqual([a, lost, b, c]);
  });

  // чьё: взгляд на дев-флот 23 дек. (w1136) — история вернулась, и под конченным ходом снова «шёл» его же ответ
  it("отрезок истории уносит и куски ответа, чьи записи заменил; куски после них — идущий ответ — остаются", () => {
    const [a, b] = seated([say("раз", 1), reply([text("два")], 2)], C, 0) as TalkRecord[], piece = (text: string) => ({ t: "delta", part: "text", text }) as Event;
    const shown = (list: Event[]) => fold(list).rows.map((r) => (r.k === "reply" ? r.parts.map((p) => (p.k === "text" ? `${p.text}${p.live ? "…" : ""}` : p.k)).join() : r.k === "me" ? r.text : r.k));
    expect(shown(insert([piece("дв"), piece("а"), b, piece("тр")], [a, b], 0))).toEqual(["раз", "два", "тр…"]);
    expect(shown(insert([a, piece("дв"), piece("а")], [b], 1))).toEqual(["раз", "два"]);
    // отрезок до них не дошёл — ответ ещё идёт
    expect(shown(insert([piece("дв")], [a], 0))).toEqual(["раз", "дв…"]);
  });

  // чьё: факт — чтение w743: второй разрыв во время перечитывания оставил дыру 12…14 без слов. Случай здесь — любой порядок: машина, история и
  // связь отвечают, отстают, рвутся и забывают вперемешку, порядок задаёт зерно. История молчит сколько угодно — живой ленты это не держит (w1136)
  it("слов отказа нет — значит, места записей идут подряд, при любом порядке ответов и обрывов; слова стоят — новая запись видна сразу; всё починилось — лента целая, свои сообщения по разу", async () => {
    for (let seed = 1; seed <= 300; seed++) {
      useTalks.setState({}, true);
      let x = seed;
      const pick = (n: number) => ((x = (x * 48271) % 2147483647), x % n);
      let recs: TalkRecord[] = [], told = 0, kept = 0, down = pick(2) === 0, mute = false, up = true, on = false;
      const link: { onFrame?: (f: any) => void; onState?: (s: any) => void } = {};
      let pend: Array<{ from: string; go: () => void }> = [];
      const steps: string[] = [], wait = (from: string, go: () => void) => void pend.push({ from, go });
      const add = (id = `r${recs.length}`) => {
        const seq = recs.length + 1, r = { ...(seated([say("весть", seq)], C, seq - 1) as TalkRecord[])[0], id } as TalkRecord;
        recs = [...recs, r];
        if (up && on) link.onFrame?.({ type: "session.events", callsign: C, seq, events: [r] });
      };
      for (let i = 0; i < 10; i++) add();
      told = 10;
      vi.spyOn(mock.transport, "open").mockImplementation(((_role: string, o: any) => (Object.assign(link, o), { close() {} })) as never);
      stub = (name, input) => new Promise((ok, no) => {
        const seq = recs.length, all = recs.filter((r) => r.seq <= told && r.seq > (input.after ?? 0));
        if (name === "session.history") wait(name, down ? () => no(new Error(DOWN)) : () => ok({ talk: "t", records: all, cut: false }));
        else if (name === "session.watch") {
          if (up) on = true;
          const r = input.after === undefined ? { seq } : input.after < kept ? { seq, gap: true } : { seq, events: recs.slice(input.after) };
          wait(name, up ? () => ok(r) : () => no(new Error("нет связи")));
        } else if (name === "message") wait(name, () => (ok({ uuid: input.uuid }), add(input.uuid)));
        else ok({});
      });
      const { result, unmount } = renderHook(() => useTalk(C));
      const whole = () => { const p = places(result.current.events); return p.every((seq, i) => !i || seq === p[i - 1] + 1); };
      const step = async (name: string, go: () => void) => {
        steps.push(name);
        await act(async () => (go(), void (await vi.advanceTimersByTimeAsync(0))));
        if (!result.current.error) expect(whole(), `зерно ${seed}: ${steps.join(" · ")} → ${places(result.current.events)}`).toBe(true);
      };
      const answer = () => step("ответ", () => {
        const able = pend.filter((x) => !mute || x.from !== "session.history"), one = able[pick(able.length || 1)];
        pend = pend.filter((x) => x !== one);
        one?.go();
      });
      const news = async () => {
        await step("запись", () => add());
        // зритель у машины есть, подписка не идёт, о прошлом сказано словами — запись уже в ленте
        if (result.current.error && up && on && !pend.some((x) => x.from === "session.watch")) expect(places(result.current.events).at(-1), `зерно ${seed}: ${steps.join(" · ")}`).toBe(recs.length);
      };
      const back = () => step("связь", () => up || ((up = true), link.onState!("open")));
      const moves = [
        news, answer, answer, answer, back,
        () => step("история молчит или заговорила", () => void (mute = !mute)),
        () => step("связь моргнула", () => { if (up) (on = false, link.onState!("closed"), link.onState!("open")); }),
        () => step("обрыв", () => void (up = on = false)),
        () => step("история догнала", () => void (told = Math.min(recs.length, told + 1 + pick(5)))),
        () => step("история лежит или встала", () => void (down = !down)),
        () => step("машина забыла", () => void (kept = Math.max(kept, recs.length - pick(4)))),
        () => step("повторить", () => result.current.reread()),
        () => step("пишу", () => void result.current.send("моё")),
      ];
      await step("открыта", () => link.onState!("open"));
      for (let i = 0; i < 16; i++) await moves[pick(moves.length)]();
      down = mute = false;
      await back();
      for (let n = 0; n < 3; n++) {
        while (pend.length) (await answer(), (told = recs.length));
        await news();
      }
      while (pend.length) (told = recs.length, await answer());
      const end = `зерно ${seed}: ${steps.join(" · ")}`;
      expect(places(result.current.events), end).toEqual(range(1, recs.length));
      expect(result.current.error, end).toBeNull();
      expect(result.current.events.filter((e) => "local" in e && recs.some((r) => "id" in r && r.id === e.local)), end).toEqual([]);
      unmount();
    }
  });

  // чьё: факт — дев-флот, выкладка 47438433851: страница ушла с сессии, пока шла её история, и через 2 с подписалась на неё — уже с экрана другой
  it("ушли с сессии, пока читалась её история: подписки на неё страница не ставит", async () => {
    let open!: () => void;
    const held = new Promise<void>((r) => (open = r));
    stub = (name, input, real) => (name === "session.history" && input.to === C ? held.then(real) : real());
    const { rerender } = renderHook(({ to }) => useTalk(to), { initialProps: { to: C } });
    await waitFor(() => expect(asked("session.history")).toEqual([{ to: C, limit: 80 }]));
    await act(() => vi.runAllTimersAsync());
    rerender({ to: "site@laptop" });
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    await act(async () => (open(), void (await vi.runAllTimersAsync())));
    await waitFor(() => expect(calls.every((c) => c.done)).toBe(true));
    expect(asked("session.watch").map((i) => i.to)).toEqual(["site@laptop"]);
  });

  // чьё: факт — 23 дек. (w857), компьютер вышел на связь, и лента, собранная заново, стёрла ждущее сообщение; так же пропало бы и «не ушло» с набранным
  it("машина ушла и вернулась — неушедшее сообщение осталось в ленте; в другом разговоре его нет", async () => {
    stub = (name, _input, real) => (name === "message" ? Promise.reject(new Error("отказ")) : real());
    const { result, rerender } = renderHook(({ to }) => useTalk(to), { initialProps: { to: C } });
    const lost = () => result.current.view.rows.filter((r) => r.k === "me" && r.state === "lost").length;
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    act(() => void result.current.send("не потеряй"));
    await waitFor(() => expect(lost()).toBe(1));
    const name = C.split("@")[1], link = (online: boolean) => act(() => useFleet.setState((f) => ({ machines: { ...f.machines, [name]: { ...f.machines[name], online } } })));
    link(false);
    await act(() => vi.runAllTimersAsync());
    link(true);
    await waitFor(() => expect(asked("session.watch")).toHaveLength(2));
    await act(() => vi.runAllTimersAsync());
    const rows = result.current.view.rows;
    expect([lost(), rows.length > 1 && rows.at(-1)!.k]).toEqual([1, "me"]);
    rerender({ to: "site@laptop" });
    await act(() => vi.runAllTimersAsync());
    expect(lost()).toBe(0);
  });

  // чьё: факт — коробка на Windows без истории (прогон ci 46811418376): страница отправила сообщение раньше подписки и его записей не увидела
  it("своё сообщение уходит после подписки на ленту: пока её нет, запрос message не идёт", async () => {
    mock.setAnalyticsDown(true);
    let open!: () => void;
    const held = new Promise<void>((r) => (open = r));
    stub = (name, _input, real) => (name === "session.watch" ? held.then(real) : real());
    talkAt("site@laptop");
    const box = await screen.findByLabelText("Сообщение сессии");
    fireEvent.change(box, { target: { value: "Раньше подписки" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    // строка «уходит» уже в ленте, а запроса ещё нет
    await waitFor(() => expect(document.querySelector(".me")?.textContent).toContain("Раньше подписки"));
    expect(asked("message")).toEqual([]);
    await act(async () => void open());
    await waitFor(() => expect(asked("message")).toEqual([{ to: "site@laptop", text: "Раньше подписки", uuid: expect.any(String) }]));
  });

  // чьё: решение code-front 23 дек. (w797) — коробка: ответ на отправку потерян, сообщение дошло, в ленте стояли две строки, одна «не ушло»
  it("ответ на отправку потерян: сообщение дошло — строка одна; не дошло — «ещё раз» идёт с тем же номером; два одинаковых слова — два сообщения", async () => {
    await grow(3);
    let reach = true;
    stub = async (name, _input, real) => {
      if (name !== "message") return real();
      if (reach) await real();
      throw new CallError("offline", "Failed to fetch");
    };
    const { result } = renderHook(() => useTalk(C)), mine = () => result.current.view.rows.filter((r) => r.k === "me" && r.text === "да").map((r) => (r as { state: string }).state);
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    act(() => void result.current.send("да"));
    await waitFor(() => expect(asked("message")).toHaveLength(1));
    await waitFor(() => expect(result.current.events.some((e) => "kind" in e && e.kind === "in" && e.text === "да")).toBe(true));
    await act(async () => {});
    expect([mine().length, mine().includes("lost")]).toEqual([1, false]);
    reach = false;
    act(() => void result.current.send("да"));
    await waitFor(() => expect(mine().at(-1)).toBe("lost"));
    stub = (_name, _input, real) => real();
    const row = result.current.view.rows.findLast((r) => r.k === "me") as { uuid: string };
    act(() => void result.current.resend(row.uuid));
    await waitFor(() => expect(mine()).toHaveLength(2));
    expect(mine()).not.toContain("lost");
    const [first, second, third] = asked("message").map((i) => i.uuid);
    expect([second === third, first === second]).toEqual([true, false]);
  });

  // чьё: приёмка w940 — письмо ждёт у службы, и машина о снятом не скажет: строку убирает сама страница
  it("письмо спящему принято без номера, «Отменить» — строки в ленте нет, текст вернулся в поле", async () => {
    stub = (name, _input, real) => (name === "message" ? Promise.resolve({ queued: true }) : name === "message.cancel" ? Promise.resolve({ cancelled: true }) : real());
    talkAt(C);
    const box = await screen.findByLabelText<HTMLTextAreaElement>("Сообщение сессии");
    fireEvent.change(box, { target: { value: "Разбуди и проверь" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Отменить" }));
    await waitFor(() => expect(box.value).toBe("Разбуди и проверь"));
    expect([...document.querySelectorAll(".me")].filter((e) => e.textContent.includes("Разбуди"))).toEqual([]);
    expect(asked("message.cancel").map((i) => i.uuid)).toEqual(asked("message").map((i) => i.uuid));
  });

  // чьё: приёмка w940 — отправленное стоит в ленте один раз и до ответа машины, и после
  it("машина сказала о сообщении раньше, чем ответила на отправку: строка одна и до ответа, и после", async () => {
    await grow(3);
    let answer!: () => void;
    stub = async (name, _input, real) => { const r = await real(); if (name === "message") await new Promise<void>((go) => (answer = go)); return r; };
    const { result } = renderHook(() => useTalk(C)), mine = () => result.current.view.rows.filter((r) => r.k === "me" && r.text === "раз");
    await waitFor(() => expect(asked("session.watch")).toHaveLength(1));
    act(() => void result.current.send("раз"));
    expect(mine()).toHaveLength(1);
    await waitFor(() => expect(result.current.events.some((e) => "kind" in e && e.kind === "in" && e.text === "раз")).toBe(true));
    expect([answer !== undefined, mine().length]).toEqual([true, 1]);
    await act(async () => answer());
    expect(mine()).toHaveLength(1);
  });
});

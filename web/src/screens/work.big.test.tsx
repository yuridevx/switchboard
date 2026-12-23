/// <reference types="node" />
// «Работа» на проекте в 88 сессий с досками мастерской: счёт и карта, занятые строками, свободные под складкой, знак вставшей работы, место открытой строки.
// Источник: дизайн «большой проект на экране „Работа“», принят владельцем 22 дек. 2026.
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&stock");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

// лента открытой сессии здесь не проверяется, а рисуется дольше списка
vi.mock("../session/Conversation.tsx", () => ({ Conversation: () => null }));

import * as apiModule from "../api.ts";
import { setLocal } from "../lib/local.ts";
import { failedReads } from "../shell/FailedBar.tsx";
import { useFleet } from "../store/fleet.ts";
import { Work } from "./Work.tsx";
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function work(at = "/work/stock-own-dock@server") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><At /><Routes><Route path="/work/:callsign?" element={<Work />} /><Route path="*" element={null} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  return qc;
}
const project = () => document.querySelector<HTMLElement>('[data-drop-group="stock"]')!;
const rows = () => [...project().querySelectorAll("[data-call]")].map((x) => x.getAttribute("data-call")!.replace(/^stock-|@server$/g, ""));
const row = (c: string) => project().querySelector<HTMLElement>(`[data-call="stock-${c}@server"]`);
const fold = (word: string) => [...project().querySelectorAll<HTMLElement>(".grp.sp .grp-name")].find((x) => x.textContent.startsWith(word))!;
const at = () => screen.getByTestId("at").textContent;
/** Что случилось с сессией: кадр картины. */
const change = (c: string, o: object) => act(() => { const ss = useFleet.getState().sessions, k = `stock-${c}@server`; useFleet.setState({ sessions: { ...ss, [k]: { ...ss[k], ...o } } }); });
const read = (c: string) => change(c, { unread: [] });

beforeEach(async () => {
  await fleetUp();
  for (const [k, v] of [["work.filter", "all"], ["work.view", "list"], ["work.closed", []], ["work.group", "project"], ["work.nested", true], ["work.spaces", true]] as const) setLocal(k, v as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));
/** Список собран: доски прочитаны, знаки стоят. */
const ready = () => waitFor(() => expect(project().querySelector(".stuck")).toBeTruthy());

describe("«Работа»: большой проект", () => {
  // чьё: код — на широком экране «Работа» без сессии в адресе сразу открывает её: пустого разговора нет
  it("под фильтром пусто, выбрали «Все» — разговор открывается сразу, а не со следующим кадром картины", async () => {
    act(() => useFleet.setState((f) => ({ you: { ...f.you!, person: "~nobody@x", addr: "~nobody@x" } })));
    setLocal("work.filter", "mine");
    work("/work");
    await waitFor(() => expect(document.body.textContent).toContain("Сессий нет"));
    expect(at()).toBe("/work");
    act(() => setLocal("work.filter", "all"));
    await waitFor(() => expect(at()).toMatch(/^\/work\/./));
  });
  it("счёт и карта — по всем сессиям, вопрос с доски — карточкой; строками — закончившая, вставшие и работающие, остальные — под складками", async () => {
    work();
    await ready();
    expect(project().querySelector(".pcount")!.textContent).toBe("ждут вас 1закончили 1встали 2работают 17свободны 66");
    expect(project().querySelectorAll(".pmap button")).toHaveLength(88);
    expect(project().querySelector(".pask")!.textContent).toContain("Закрыть старые ворота на время ремонта?");
    expect(rows()).toHaveLength(20);
    expect(rows().slice(0, 4)).toEqual(["lead", "duty", "own-return", "own-dock"]);
    expect([fold("Держат").querySelector(".n")!.textContent, fold("Свободны").querySelector(".n")!.textContent]).toEqual(["2", "66"]);
  });
  // чьё: договор «Работа не встаёт молча» — срок делает тикет ждущим; ссылок у такого тикета нет
  it("держит тикет, который ничего не ждёт и службой стоящим не назван, — под «Держат тикет», а не среди свободных: строка называет его", async () => {
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const r: any = await call(def, input, o);
      return def.name === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map(({ stands, ...t }: any) => (t.holder === "stock-own-return@server" ? t : { ...t, ...(stands ? { stands } : {}) })) })) } : r;
    }) as never);
    setLocal("work.closed", ["+stock/~waits"] as never);
    work();
    await ready();
    expect(project().querySelector(".pcount")!.textContent).toContain("встали 1");
    expect(fold("Держат").querySelector(".n")!.textContent).toBe("3");
    expect(row("own-return")!.querySelector(".sub")!.textContent).toBe("держит: Возврат висит без места двое суток · own-return@server");
  });
  it("держит тикет, который ждёт только срока, — под «Держат тикет», строка называет час и тикет", async () => {
    const call = apiModule.api.call.bind(apiModule.api), term = { at: new Date().setHours(23, 59, 0, 0), or: "снять замер суток" };
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const r: any = await call(def, input, o);
      return def.name === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map(({ waits, ...t }: any) => (waits ? { ...t, term } : t)) })) } : r;
    }) as never);
    setLocal("work.closed", ["+stock/~waits"] as never);
    work();
    await ready();
    expect(fold("Держат").querySelector(".n")!.textContent).toBe("2");
    expect([...project().querySelectorAll(".sub")].filter((x) => x.textContent.startsWith("ждёт до 23:59: "))).toHaveLength(2);
  });
  // чьё: просьба хозяйки страницы 22 дек. — доска есть у каждого проекта, а чтений не больше, чем проектов в списке
  it("доски читаются по разу у проектов, чьи сессии в списке, — и без своего определения; без тикетов — ни вопросов, ни отказа чтения", async () => {
    const spy = vi.spyOn(apiModule.api, "call"), qc = work();
    await ready();
    const asked = spy.mock.calls.filter(([d]) => (d as { name: string }).name === "board.get").map(([, i]) => (i as { project: string }).project);
    expect(asked.sort()).toEqual([...new Set(Object.values(useFleet.getState().sessions).flatMap((s) => s.spec.project ?? []))].sort());
    expect(asked).toContain("site");
    expect(document.querySelector('[data-drop-group="site"]')!.querySelector(".pask")).toBeNull();
    expect(failedReads(qc, [])).toEqual([]);
  });
  it("у занятой и вставшей первым стоит дело, позывной — за ним; у свободной без дела — только позывной", async () => {
    setLocal("work.closed", ["+stock/~free"] as never);
    work();
    await ready();
    expect(row("own-dock")!.querySelector(".sub")!.textContent).toBe("сводит правку в общую ветку · own-dock@server");
    expect(row("own-return")!.querySelector(".sub")!.textContent).toBe("Возврат висит без места двое суток · own-return@server");
    expect(row("critic")!.querySelector(".sub")!.textContent).toBe("critic@server");
  });
  it("закончившая и не прочитанная говорит, чем кончила, — строкой без разметки; прочитали — итог уходит, строка на месте; ход и вопрос сильнее итога, итог сильнее вставшего", async () => {
    work();
    await ready();
    const sub = (c: string) => row(c)!.querySelector(".sub")!.textContent, place = rows();
    expect(sub("lead")).toBe("Приёмка быстрее на треть: 41 паллета в час против 31.\nсканер dock больше не читает дважды · lead@server");
    fireEvent.click(row("lead")!);
    await waitFor(() => expect(at()).toBe("/work/stock-lead@server"));
    read("lead");
    expect(sub("lead")).toBe("lead@server");
    expect(rows()).toEqual(place);
    const me = useFleet.getState().you!.person, done = { result: "Готово", unread: [me] };
    change("duty", done);
    change("own-dock", done);
    expect([sub("duty"), sub("own-dock")]).toEqual(["Готово · duty@server", "сводит правку в общую ветку · own-dock@server"]);
    expect(row("duty")!.querySelector(".stuck")).toBeTruthy();
  });
  it("знак вставшей работы: один тикет — открывает его, несколько — доски; разговор при этом не открывается", async () => {
    work();
    await ready();
    expect(row("duty")!.querySelector(".stuck")!.textContent).toBe("стоп 2");
    fireEvent.click(row("own-return")!.querySelector(".stuck")!);
    await waitFor(() => expect(at()).toBe("/workshop/stock/t/stock-w41"));
    cleanup();
    work();
    await ready();
    fireEvent.click(row("duty")!.querySelector(".stuck")!);
    await waitFor(() => expect(at()).toBe("/workshop/stock/boards"));
  });
  it("Enter на знаке вставшей работы разговор не открывает: клавиша — ссылке, а не строке", async () => {
    work();
    await ready();
    fireEvent.keyDown(row("own-return")!.querySelector(".stuck")!, { key: "Enter" });
    expect(at()).toBe("/work/stock-own-dock@server");
    fireEvent.keyDown(row("own-return")!, { key: "Enter" });
    await waitFor(() => expect(at()).toBe("/work/stock-own-return@server"));
  });
  it("клетка карты список не прокручивает; после щелчка по клетке уже открытой следующая открытая строка прокручивается на вид", async () => {
    work();
    await ready();
    const seen = vi.spyOn(Element.prototype, "scrollIntoView");
    const cell = (c: string) => project().querySelector(`[data-of="stock-${c}@server"]`)!;
    fireEvent.click(cell("duty"));
    await waitFor(() => expect(at()).toBe("/work/stock-duty@server"));
    fireEvent.click(cell("duty"));
    expect(seen).not.toHaveBeenCalled();
    fireEvent.click(row("lead")!);
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
  });
  it("клетка карты открывает сессию; свободная встаёт строкой, пока открыта, и возвращается в складку", async () => {
    work();
    await ready();
    fireEvent.click(project().querySelector('[data-of="stock-critic@server"]')!);
    await waitFor(() => expect(at()).toBe("/work/stock-critic@server"));
    expect(rows().at(-1)).toBe("critic");
    fireEvent.click(row("own-dock")!);
    await waitFor(() => expect(row("critic")).toBeNull());
  });
  it("строку двигает то, что случилось с сессией, а не то, что вы её открыли", async () => {
    work();
    await ready();
    const place = rows();
    fireEvent.click(row("lead")!);
    await waitFor(() => expect(at()).toBe("/work/stock-lead@server"));
    read("lead");
    expect(rows()).toEqual(place);
    // ушли на вставшую — прочитанная места не бросает, и нажатая строка не едет
    fireEvent.click(row("duty")!);
    await waitFor(() => expect(at()).toBe("/work/stock-duty@server"));
    expect(rows()).toEqual(place);
    // новый ход — встаёт к работающим; вопрос — наверх
    change("lead", { state: "busy", last: Date.now() });
    expect(rows().slice(0, 3)).toEqual(["duty", "own-return", "lead"]);
    change("own-return", { state: "waiting", ask: { id: "q", kind: "question", text: "Куда?", at: 1, to: useFleet.getState().you!.person } });
    expect(rows()[0]).toBe("own-return");
  });
  it("ушли с «Работы» и вернулись — порядок обычный: прочитанная уходит к свободным", async () => {
    work("/work/stock-lead@server");
    await ready();
    read("lead");
    fireEvent.click(row("own-dock")!);
    await waitFor(() => expect(at()).toBe("/work/stock-own-dock@server"));
    expect(row("lead")).toBeTruthy();
    cleanup();
    work();
    await ready();
    expect(row("lead")).toBeNull();
  });
});

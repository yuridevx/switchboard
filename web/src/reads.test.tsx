/// <reference types="node" />
// Эталоны дизайна «Страница узнаёт об изменении», шаг страницы: кэш чтений слушает кадр «изменилось» и повторный снимок картины.
// Страница — настоящая: соединение openPage, кэш reads, экраны; флот — мок. Чьё: дизайн «Страница узнаёт об изменении», тикет pmx6r0757-142.
import { MantineProvider } from "@mantine/core";
import { emptyPicture, keysList, keysRoute, peopleSet, prefsGet, prefsSet, memoryBook, projectSet, CallError, strategyGet } from "@sb/protocol";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "./test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import type { AskName } from "./lib/asks.ts";
import * as apiModule from "./api.ts";
import { useCall, useMyPrefs } from "./common.tsx";
import type { Mock } from "./mock/fleet.ts";
import { reads, staleBy } from "./reads.ts";
import { Docs } from "./screens/Docs.tsx";
import { People } from "./screens/settings/People.tsx";
import { Workshop } from "./screens/shop/Shop.tsx";
import { closePage, openPage } from "./shell/link.ts";
import { useFleet } from "./store/fleet.ts";

let mock: Mock;
const show = (ui: ReactNode, to = "/") => render(<MantineProvider env="test"><QueryClientProvider client={reads}><MemoryRouter initialEntries={[to]}>{ui}</MemoryRouter></QueryClientProvider></MantineProvider>);
/** Картина пришла: первый снимок соединения страницы. */
const picture = () => waitFor(() => expect(useFleet.getState().you).not.toBeNull());
/** Все чтения кэша получили ответ и новых запросов не идёт. */
const settled = () => waitFor(() => expect(reads.isFetching()).toBe(0));
/** Запрос не от экрана — с другого устройства того же флота: мок отвечает по часам теста. */
const elsewhere = async <T,>(asked: Promise<T>): Promise<T> => (await vi.advanceTimersByTimeAsync(200), asked);
/** Запросы страницы к флоту: имена по порядку. */
const spyCalls = () => {
  const spy = vi.spyOn(apiModule.api, "call");
  return { names: () => spy.mock.calls.map((c) => (c[0] as { name: string }).name), count: (name: string) => spy.mock.calls.filter((c) => (c[0] as { name: string }).name === name).length, clear: () => spy.mockClear() };
};

beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

/** Открытые чтения служб: настройки, память проекта, план подписок, ключи. */
function Reads() {
  const a = useCall(prefsGet, {}), b = useCall(memoryBook, { project: "bot" }), c = useCall(strategyGet, { from: 0, to: 1 }), d = useCall(keysList, {});
  return <output data-testid="got">{[a, b, c, d].every((q) => q.data) ? "все" : ""}</output>;
}

describe("кэш чтений слушает кадр «изменилось»", () => {
  it("чужая правка видна: запись о человеке изменилась — открытый список людей показывает новую строку по кадру, а не по опросу", async () => {
    show(<People />);
    await screen.findAllByText("Аня");
    const anya = mock.state.people.find((p) => p.name === "Аня")!;
    await elsewhere(apiModule.api.call(peopleSet, { person: anya.person, name: "Анна Сергеевна" }));
    // до опроса (он шёл раз в 20 с) часы не доходят: ожидание идёт не дольше секунды
    expect((await screen.findAllByText("Анна Сергеевна")).length).toBeGreaterThan(0);
  });

  // чьё: код — счёт 24 дек.: три открытые страницы шли за досками 75 тысяч раз в сутки, и модели ждали их в очереди к базе
  it("вкладка скрыта — кадры её чтения только помечают; открыли снова — помеченное перечитано один раз, непомеченное — нет", async () => {
    show(<Reads />);
    await waitFor(() => expect(screen.getByTestId("got").textContent).toBe("все"));
    await settled();
    const calls = spyCalls(), view = vi.spyOn(document, "visibilityState", "get"), turn = (to: "hidden" | "visible") => { view.mockReturnValue(to); document.dispatchEvent(new Event("visibilitychange")); };
    turn("hidden");
    for (let i = 0; i < 3; i++) staleBy({ type: "changed", from: ".memory" }, false);
    await waitFor(() => expect(reads.getQueryState([memoryBook.name, { project: "bot" }])?.isInvalidated).toBe(true));
    await settled();
    expect(calls.names()).toEqual([]);
    turn("visible");
    await waitFor(() => expect(calls.names()).toEqual([memoryBook.name]));
    await settled();
  });

  // чьё: дизайн «Единый API», вторая пачка — на каждый вход чужой страницы все открытые перечитывали людей и проекты
  it("вошла чужая страница или сменила связь машина — перечитаны только пропуска: список людей и проектов прежний", async () => {
    show(<People />);
    await screen.findAllByText("Аня");
    await settled();
    const calls = spyCalls();
    staleBy({ type: "changed", from: ".fleet", what: "presence" }, false);
    await waitFor(() => expect(calls.count("passes")).toBe(1));
    await settled();
    expect(calls.names()).toEqual(["passes"]);
  });

  // чьё: приёмка договора 24 дек. (code-think-api) — прежний кадр без вида лечил отказы, когда машина возвращалась на связь
  it("машины не было на связи, и она вернулась — отказавшее ей чтение перечитано без нажатия; отказ службы и удачные чтения — нет", async () => {
    let away = true;
    const asked: string[] = [], said = (name: string, no: boolean) => (asked.push(name), no ? Promise.reject(new CallError("offline", "машина не на связи")) : Promise.resolve(name));
    const Open = () => {
      const book = useQuery({ queryKey: [memoryBook.name, { project: "bot" }], queryFn: () => said("память", away), retry: false });
      useQuery({ queryKey: [memoryBook.name, { project: "site" }], queryFn: () => said("другая память", false), retry: false });
      useQuery({ queryKey: [prefsGet.name, {}], queryFn: () => said("настройки", true), retry: false });
      return <output data-testid="book">{book.error ? "отказ" : book.data}</output>;
    };
    show(<Open />);
    await waitFor(() => expect(screen.getByTestId("book").textContent).toBe("отказ"));
    await settled();
    asked.length = 0;
    away = false;
    staleBy({ type: "changed", from: ".fleet", what: "presence" }, false);
    await waitFor(() => expect(screen.getByTestId("book").textContent).toBe("память"));
    await settled();
    expect(asked).toEqual(["память"]);
  });

  it("кадр во время первой загрузки: запрос ушёл до записи — его ответ снят, чтение взято заново", async () => {
    const anya = mock.state.people.find((p) => p.name === "Аня")!;
    const calls = spyCalls();
    const write = apiModule.api.call(peopleSet, { person: anya.person, name: "Анна Сергеевна" });
    await vi.advanceTimersByTimeAsync(50);
    // список открыт, пока запись в пути: кадр о ней застаёт первый запрос списка без ответа
    show(<People />);
    expect(calls.count("people.list")).toBe(1);
    await vi.advanceTimersByTimeAsync(60);
    await write;
    await screen.findAllByText("Анна Сергеевна");
    await settled();
    expect(calls.count("people.list")).toBe(2);
  });

  it("только свой модуль: кадр службы ключей перечитывает ключи и план подписок, собранный из них; документы и настройки — нет", async () => {
    show(<Reads />);
    await waitFor(() => expect(screen.getByTestId("got").textContent).toBe("все"));
    const calls = spyCalls();
    await elsewhere(apiModule.api.call(keysRoute, { project: "site", all: true }));
    await waitFor(() => expect(calls.count("strategy.get")).toBe(1));
    await settled();
    expect([calls.count("keys.list"), calls.count("strategy.get"), calls.count("memory.book"), calls.count("prefs.get")]).toEqual([1, 1, 0, 0]);
  });

  // чьё: находка совета о выкладке (тикет pmx6r0757-828): словарь проекта называет применённое определение мастерской;
  // папка памяти и адрес сайта из git — запись проекта
  it("чтения памяти, словарь и адрес сайта: запись проекта изменилась (project_set) — перечитаны все; мастерская применила определение (workshop_apply) — словарь, остальное — нет", async () => {
    const NAMES = ["memory.book", "memory.text", "work.dictionary", "site.get"] as const;
    const asked: string[] = [];
    const Open = () => (NAMES.forEach((name) => useQuery({ queryKey: [name, "bot"], queryFn: async () => (asked.push(name), name), staleTime: Infinity, retry: false })), null);
    show(<Open />);
    await waitFor(() => expect(asked.length).toBe(4));
    await settled();
    asked.length = 0;
    await elsewhere(apiModule.api.call(projectSet, { project: "bot", name: "Бот", repo: "team/roles/bot" }));
    await waitFor(() => expect([...asked].sort()).toEqual([...NAMES].sort()));
    await settled();
    asked.length = 0;
    // чьё: факт 23 дек. 2026, дев-флот — на каждый вход чужой страницы экран перечитывал всю память проекта из git
    staleBy({ type: "changed", from: ".fleet", what: "presence" }, false);
    await settled();
    expect(asked).toEqual([]);
    // кадр хозяина записей — мастерской: его шлёт применение определения
    staleBy({ type: "changed", from: ".workshop" }, false);
    await waitFor(() => expect(asked).toEqual(["work.dictionary"]));
    await settled();
    expect(asked).toHaveLength(1);
  });

  // чьё: факт 23 дек. 2026, рабочий флот — открытый список сессий читал доски 65 раз в минуту: любая перемена перечитывала все 14 проектов
  it("мастерская изменилась у одного проекта — перечитаны его доски и тикеты без имени проекта; определение, словарь и доски других — нет", async () => {
    const READS: Array<[AskName, { project?: string; ticket?: string } | undefined]> = [["board.get", { project: "bot" }], ["board.get", { project: "site" }], ["book.get", { project: "site" }], ["work.dictionary", { project: "bot" }], ["board.get", { ticket: "site-w1" }], ["workshop.get", undefined], ["people.list", {}]];
    const word = ([name, input]: (typeof READS)[number]) => `${name} ${input?.project ?? input?.ticket ?? "—"}`, asked: string[] = [];
    const Open = () => (READS.forEach((r) => useQuery({ queryKey: r[1] ? r : [r[0]] as const, queryFn: async () => (asked.push(word(r)), 1), staleTime: Infinity, retry: false })), null);
    show(<Open />);
    await waitFor(() => expect(asked).toHaveLength(READS.length));
    await settled();
    asked.length = 0;
    staleBy({ type: "changed", from: ".workshop", what: "workshop/bot" }, false);
    await settled();
    await vi.advanceTimersByTimeAsync(100);
    expect([...asked].sort()).toEqual(["board.get bot", "board.get site-w1"]);
    // применили определение или сменили паузу: кадр без проекта — устарело всё, что читали у мастерской
    asked.length = 0;
    staleBy({ type: "changed", from: ".workshop" }, false);
    await settled();
    await vi.advanceTimersByTimeAsync(100);
    expect([...asked].sort()).toEqual(["board.get bot", "board.get site", "board.get site-w1", "work.dictionary bot", "workshop.get —"]);
  });

  it.each([
    ["мастерской", "/workshop/arena/boards", <Routes key="f"><Route path="/workshop/:project?/:tab?" element={<Workshop />} /><Route path="*" element={null} /></Routes>],
    ["документов", "/docs/bot", <Routes key="d"><Route path="/docs/:project?" element={<Docs />} /><Route path="*" element={null} /></Routes>],
  ])("минута простоя — 0: экран %s открыт, кадров нет, сессия закончила ход — запросов нет", async (_name, to, ui) => {
    show(ui, to);
    // экран открылся целиком: с лентой рабочей сессии и её списками
    await vi.advanceTimersByTimeAsync(5000);
    await settled();
    expect(reads.getQueryCache().getAll().length).toBeGreaterThan(2);
    const calls = spyCalls();
    vi.advanceTimersByTime(60_000);
    // рабочая сессия проекта закончила ход: картина сказала «работает», потом «свободна»
    const s = useFleet.getState().sessions["show@server"];
    for (const state of ["busy", "idle"] as const) {
      useFleet.getState().apply({ type: "roster.delta", sessions: [{ callsign: s.callsign, row: { ...s, state } }] });
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(useFleet.getState().sessions["show@server"].state).toBe("idle");
    expect(calls.names()).toEqual([]);
  });

  it("повторный снимок: первый снимок картины чтений не трогает; второй перечитывает каждое открытое чтение служб по разу, байты файла — нет", async () => {
    // страница до входа: картины ещё нет, чтения уже открыты
    closePage();
    useFleet.setState(emptyPicture);
    const bytes = vi.fn(async () => "байты");
    const File = () => (useQuery({ queryKey: ["files.bytes", "h1"], queryFn: bytes, staleTime: Infinity, retry: false }), null);
    show(<><Reads /><File /></>);
    await waitFor(() => expect(screen.getByTestId("got").textContent).toBe("все"));
    const calls = spyCalls();
    openPage();
    await picture();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls.names()).toEqual([]);
    // связь рвалась и вернулась: соединение открыто заново, снимок пришёл второй раз
    const was = useFleet.getState().sessions;
    openPage();
    await waitFor(() => expect(useFleet.getState().sessions).not.toBe(was));
    await waitFor(() => expect(calls.names().length).toBe(4));
    await settled();
    expect(calls.names().sort()).toEqual(["keys.list", "memory.book", "prefs.get", "strategy.get"]);
    expect(bytes).toHaveBeenCalledTimes(1);
  });

  it("отказ записи личной настройки: в кэше остаётся прежнее значение, незаписанного нет", async () => {
    await elsewhere(apiModule.api.call(prefsSet, { name: "work.view", value: "прежнее" }));
    let save!: ReturnType<typeof useMyPrefs>["save"];
    const Prefs = () => { const p = useMyPrefs(); save = p.save; return <output data-testid="view">{String(p.values["work.view"] ?? "")}</output>; };
    show(<Prefs />);
    await waitFor(() => expect(screen.getByTestId("view").textContent).toBe("прежнее"));
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) => (def === prefsSet ? Promise.reject(new CallError("forbidden", "запись закрыта")) : call(def, input, o))) as never);
    void save("work.view", () => "новое");
    // запись видна сразу — до ответа флота
    await waitFor(() => expect(screen.getByTestId("view").textContent).toBe("новое"));
    await waitFor(() => expect(screen.getByTestId("view").textContent).toBe("прежнее"));
    expect((reads.getQueryData([prefsGet.name, {}]) as { values: Record<string, unknown> }).values["work.view"]).toBe("прежнее");
  });
});

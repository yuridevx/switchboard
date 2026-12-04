/// <reference types="node" />
// Эталоны дизайна «Страница узнаёт об изменении», шаг форм, окна и документа: форма настроек показывает кэш чтений и держит
// только правки человека; окно ряда времени кончается минутой запроса; рамка документа перемонтируется с новой версией.
// Страница — настоящая: соединение openPage, кэш reads, экраны; флот — мок. Чьё: дизайн page-feed, тикет pmx6r0757-144.
import { MantineProvider } from "@mantine/core";
import { docBook, docPut, obsSeries, obsStats, pricesGet, pricesSet, rewriteGet, rewriteSet } from "@sb/protocol";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
// график в тесте — список своих точек: настоящий рисует по размеру окна браузера, которого у теста нет
vi.mock("@mantine/charts", () => {
  const Chart = ({ data }: { data: Array<{ t: string; at?: number }> }) => <ol data-chart>{data.map((p, i) => <li key={i} data-at={p.at}>{p.t}</li>)}</ol>;
  return { AreaChart: Chart, BarChart: Chart, LineChart: Chart };
});

import * as apiModule from "./api.ts";
import type { Mock } from "./mock/fleet.ts";
import { reads } from "./reads.ts";
import { Docs } from "./screens/Docs.tsx";
import { Observe } from "./screens/Observe.tsx";
import { Fleetwide } from "./screens/settings/Fleetwide.tsx";
import { ProxyRules } from "./screens/settings/Proxy.tsx";
import { pageDown, pageUp } from "./test-page.ts";

let mock: Mock;
const show = (ui: ReactNode, to = "/") => render(<MantineProvider env="test"><QueryClientProvider client={reads}><MemoryRouter initialEntries={[to]}>{ui}</MemoryRouter></QueryClientProvider></MantineProvider>);
/** Запрос не от экрана — вторая форма того же флота на другом устройстве: мок отвечает по часам теста. */
const elsewhere = async <T,>(asked: Promise<T>): Promise<T> => (await vi.advanceTimersByTimeAsync(200), asked);
/** Запросы страницы к флоту: с чем она звала запрос. */
const spyCalls = () => {
  const spy = vi.spyOn(apiModule.api, "call");
  return { of: (def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any) };
};
const button = (word: string) => screen.getByText(word).closest("button") as HTMLButtonElement;

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  await pageUp();
  localStorage.clear();
});
afterEach(() => (cleanup(), pageDown(), vi.restoreAllMocks(), mock.stop()));

describe("форма настроек не копирует ответ", () => {
  const input = (model: string) => screen.getByLabelText(`Ввод: ${model}`) as HTMLInputElement;
  /** Цены флота сейчас — и те же с новой ценой ввода одной модели: так пишет вторая форма. */
  const otherSaves = async (model: string, price: number) => {
    const { prices } = await elsewhere(apiModule.api.call(pricesGet, {}));
    await elsewhere(apiModule.api.call(pricesSet, { prices: { ...prices, [model]: { ...prices[model], input: price } } }));
  };

  it("две формы: первая сохранила цены — вторая без правок показывает новые", async () => {
    show(<Fleetwide />);
    await waitFor(() => expect(screen.getAllByLabelText("Модель")).toHaveLength(3));
    expect(input("glm").value).not.toBe("77");
    await otherSaves("glm", 77);
    await waitFor(() => expect(input("glm").value).toBe("77"));
    expect(screen.queryByText("Настройка изменилась на флоте")).toBeNull();
  });

  it("две формы: вторая с правками видит «настройка изменилась на флоте» и до выбора не пишет; «взять новое» ставит цены флота", async () => {
    const calls = spyCalls();
    show(<Fleetwide />);
    await waitFor(() => expect(screen.getAllByLabelText("Модель")).toHaveLength(3));
    fireEvent.change(input("claude-sonnet"), { target: { value: "5" } });
    await otherSaves("glm", 77);
    await screen.findByText("Настройка изменилась на флоте");
    // свои правки на месте, чужая не подмешана; кнопки «Сохранить» у цен нет — осталась одна, у оповещений
    expect([input("claude-sonnet").value, input("glm").value === "77"]).toEqual(["5", false]);
    expect(screen.getAllByText("Сохранить")).toHaveLength(1);
    const written = calls.of(pricesSet).length;
    fireEvent.click(button("Взять новое"));
    await waitFor(() => expect(screen.queryByText("Настройка изменилась на флоте")).toBeNull());
    expect([input("glm").value, input("claude-sonnet").value === "5"]).toEqual(["77", false]);
    expect(calls.of(pricesSet)).toHaveLength(written);
  });

  it("«записать своё» пишет черновик человека поверх нового; после записи форма снова идёт за флотом", async () => {
    const calls = spyCalls();
    show(<Fleetwide />);
    await waitFor(() => expect(screen.getAllByLabelText("Модель")).toHaveLength(3));
    fireEvent.change(input("claude-sonnet"), { target: { value: "5" } });
    await otherSaves("glm", 77);
    await screen.findByText("Настройка изменилась на флоте");
    fireEvent.click(button("Записать своё"));
    await waitFor(() => expect(calls.of(pricesSet).at(-1).prices["claude-sonnet"].input).toBe(5));
    await waitFor(() => expect(screen.queryByText("Настройка изменилась на флоте")).toBeNull());
    // записан черновик целиком: чужая цена им затёрта — это выбор человека
    expect((await elsewhere(apiModule.api.call(pricesGet, {}))).prices.glm!.input).not.toBe(77);
    await otherSaves("glm", 88);
    await waitFor(() => expect(input("glm").value).toBe("88"));
    expect([input("claude-sonnet").value, screen.queryByText("Настройка изменилась на флоте")]).toEqual(["5", null]);
  });

  it("правила прокси: без правок список идёт за флотом; с правками — выбор, и «Сохранить» до него нет", async () => {
    const calls = spyCalls();
    show(<ProxyRules />);
    const cards = () => screen.getByLabelText("Правило «Номера карт» включено") as HTMLInputElement;
    await waitFor(() => expect(cards().checked).toBe(false));
    const { rules } = await elsewhere(apiModule.api.call(rewriteGet, {}));
    await elsewhere(apiModule.api.call(rewriteSet, { rules: rules.map((r) => (r.name === "Номера карт" ? { ...r, on: true } : r)) }));
    await waitFor(() => expect(cards().checked).toBe(true));
    expect(screen.queryByText("Есть несохранённые правки")).toBeNull();
    // человек выключил обратно — на флоте тем временем правило переименовали
    fireEvent.click(cards());
    expect(screen.getByText("Есть несохранённые правки")).toBeTruthy();
    await elsewhere(apiModule.api.call(rewriteSet, { rules: rules.map((r) => (r.name === "Номера карт" ? { ...r, name: "Карты" } : r)) }));
    await screen.findByText("Настройка изменилась на флоте");
    expect(screen.queryByText("Сохранить")).toBeNull();
    const written = calls.of(rewriteSet).length;
    fireEvent.click(button("Взять новое"));
    await screen.findByLabelText("Правило «Карты» включено");
    expect(calls.of(rewriteSet)).toHaveLength(written);
  });
});

describe("окно времени едет с запросом", () => {
  it("прошло 30 минут: obs.stats ушёл с новым until, и новая точка obs.series стоит на графике чисел машины", async () => {
    const calls = spyCalls();
    show(<Routes><Route path="/observe/:tab?" element={<Observe />} /></Routes>, "/observe/series");
    /** Время последней точки на графиках чисел машины. */
    const last = () => Math.max(...[...document.querySelectorAll<HTMLElement>("[data-chart] li[data-at]")].map((li) => Number(li.dataset.at)));
    await waitFor(() => expect(last()).toBeGreaterThan(0));
    const was = { until: calls.of(obsStats).at(-1).until as number, series: calls.of(obsSeries).at(-1).until as number, last: last() };
    await act(() => vi.advanceTimersByTimeAsync(30 * 60_000));
    const now = { until: calls.of(obsStats).at(-1).until as number, series: calls.of(obsSeries).at(-1).until as number };
    // опрос идёт раз в минуту: последний запрос ушёл не раньше, чем за минуту до конца получаса
    expect(Math.min(now.until - was.until, now.series - was.series)).toBeGreaterThanOrEqual(29 * 60_000);
    // точка новее прежнего конца окна дошла до графика: её не отбросила старая граница
    await waitFor(() => expect(last()).toBeGreaterThanOrEqual(was.last + 25 * 60_000));
  });
});

describe("рамка открытого документа", () => {
  it("у документа новая версия при том же адресе страницы — рамка перемонтирована", async () => {
    show(<Routes><Route path="/docs/:project/page/:page" element={<Docs />} /><Route path="*" element={null} /></Routes>, "/docs/bot/page/flow-bug");
    const frame = () => document.querySelector<HTMLIFrameElement>("iframe.siteframe");
    const first = await waitFor(() => { expect(frame()).toBeTruthy(); return frame()!; });
    const row = (await elsewhere(apiModule.api.call(docBook, { project: "bot" }))).docs.find((r) => r.id === "flow-bug")!;
    // мок играет за службу документов: ему версию кладут строкой документа, а не файлом сессии
    await elsewhere(apiModule.api.call(docPut, { project: "bot", doc: row.id, place: row.place, kind: row.kind, title: row.title, about: row.about, page: row.page, why: "новая версия" } as never));
    await waitFor(() => expect(frame()).not.toBe(first));
    expect(frame()!.src).toBe(first.src);
  });
});

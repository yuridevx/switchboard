// «Найти»: тикеты всех проектов — открытые и закрытые, словами службы; остальное страница ищет у себя.
// чьё: дизайн «Мастерская» с нуля (d-shop) и слово хозяйки страницы 23 дек. 2026 — «закрытые тикеты поиск тоже находит»
import { boardGet } from "@sb/protocol";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Find } from "./Find.tsx";

const At = () => <output data-testid="at">{useLocation().pathname}</output>;
const type = (q: string) => fireEvent.change(screen.getByRole("textbox", { name: "Найти" }), { target: { value: q } });
/** Найденные тикеты: строка и слова под её названием. */
const tickets = () => screen.queryAllByRole("option").map((x) => [x, x.querySelector(".sub")?.textContent ?? ""] as const).filter(([, about]) => about.startsWith("Тикет "));
let asked: () => unknown[];

beforeEach(async () => {
  await fleetUp();
  const spy = vi.spyOn(apiModule.api, "call");
  asked = () => spy.mock.calls.filter(([d]) => (d as unknown) === boardGet).map(([, i]) => i);
  page(<><At /><Find /></>, "/find");
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("тикеты в поиске", () => {
  it("открытый — раньше закрытого, у закрытого назван исход; нажатие открывает тикет", async () => {
    type("стен");
    await waitFor(() => expect(tickets().length).toBeGreaterThan(1));
    const about = tickets().map(([, x]) => x), shut = about.map((x) => /· (сделано|снято|дубль|ложная тревога)$/.test(x));
    expect(about.every((x) => /^Тикет w\d+ · Арена · /.test(x))).toBe(true);
    expect([shut.includes(true), shut.includes(false)]).toEqual([true, true]);
    expect(shut).toEqual([...shut].sort((a, b) => Number(a) - Number(b)));
    const id = /w\d+/.exec(about[0])![0];
    fireEvent.click(tickets()[0][0]);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe(`/workshop/arena/t/arena-${id}`));
  });
  it("номер находит тикет, полный и короткий; ввод открывает его страницу", async () => {
    for (const id of ["arena-w52", "w52"]) { type(id); await waitFor(() => expect(tickets().map(([, x]) => x)).toEqual(["Тикет w52 · Арена · Проблемы"])); }
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Найти" }), { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/workshop/arena/t/arena-w52"));
  });
  it("служба спрошена, когда человек перестал печатать, а не на каждую букву; пустое поле и одна буква — без вопроса", async () => {
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    for (const q of ["д", "дв", "две", "двер"]) { type(q); await act(async () => void (await vi.advanceTimersByTimeAsync(100))); }
    await waitFor(() => expect(tickets().length).toBeGreaterThan(0));
    expect([...new Set(asked().map((i) => (i as { find?: string }).find))]).toEqual(["двер"]);
  });
  it("пока ответ идёт, «Ничего не нашлось» не сказано", async () => {
    type("нет-такого-слова");
    expect(screen.queryByText("Ничего не нашлось")).toBeNull();
    await waitFor(() => expect(screen.getByText("Ничего не нашлось")).toBeTruthy());
  });
});

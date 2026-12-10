/// <reference types="node" />
// Сценарии плана тестов страницы — «Работа»: доска не открывает сессию сама, пара открывается последней стороной, перенос строки в проект.
// Жест перетаскивания подменён: тест зовёт то, что «Работа» делает, когда строка упала (сам жест держат тесты lib/drag и живой сценарий).
import { prefsSet, sessionUpdate } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act as flush, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dragged = vi.hoisted(() => ({ drop: null as null | ((d: { id: string; before: string | null; group: string }) => void) }));
vi.mock("../lib/drag.ts", () => ({
  useRowDrag: (o: { onDrop: (d: { id: string; before: string | null; group: string }) => void }) => {
    dragged.drop = o.onDrop;
    return { dragging: null, line: null, onPointerDown: () => () => {} };
  },
}));
vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import type { Mock } from "../mock/fleet.ts";
import { pairKey } from "../session/Conversation.tsx";
import { useFleet } from "../store/fleet.ts";
import { Work } from "./Work.tsx";

let mock: Mock;
// соединение страницы остаётся открытым: изменения флота доходят до картины, как на настоящей странице
let link: { close(): void } | null = null;
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function work(at = "/work") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><At /><Routes><Route path="/work/:callsign?" element={<Work />} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
}
const groupOf = (callsign: string) => document.querySelector(`[aria-label="Работа"] [data-call="${callsign}"]`)?.closest("[data-drop-group]")?.getAttribute("data-drop-group");

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  // первый кадр мока: waitFor двигает часы теста, пока он не придёт
  await waitFor(() => new Promise<void>((done) => {
    link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), done()) });
  }));
  localStorage.clear();
  for (const [k, v] of [["work.filter", "all"], ["work.view", "list"], ["work.closed", []], ["work.group", "project"], ["work.nested", true]] as const) setLocal(k, v as never);
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), link?.close(), mock.stop()));

describe("«Работа»", () => {
  it("1 · вид «Доска» — сессия сама не открывается; вид «Список» на широком экране открывает", async () => {
    // источник: слово пользователя «работа сразу должна открывать последнюю сессию»; доска — чьё: код
    setLocal("work.view", "board" as never);
    work();
    // барьер: доска показала картину флота — решение «открыть ли сессию» принято тем же показом
    await waitFor(() => expect(document.querySelector(".board .tile")).toBeTruthy());
    expect(screen.getByTestId("at").textContent).toBe("/work");
    cleanup();
    setLocal("work.view", "list" as never);
    work();
    await waitFor(() => expect(screen.getByTestId("at").textContent).toMatch(/^\/work\/.+@/));
  });

  it("2 · пара из списка открывается той стороной, которую человек смотрел последней", async () => {
    // источник: чьё: код
    setLocal("work.last", "docs@laptop" as never);
    setLocal(pairKey("lead@laptop"), "wing" as never);
    work("/work/docs@laptop");
    const list = within(await screen.findByLabelText("Работа"));
    await waitFor(() => expect(list.getByText("Замена клиента оплаты")).toBeTruthy());
    fireEvent.click(document.querySelector('[aria-label="Работа"] [data-call="lead@laptop"]')!);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/wing@laptop"));
    cleanup();
    setLocal(pairKey("lead@laptop"), "lead" as never);
    work("/work/docs@laptop");
    await waitFor(() => expect(document.querySelector('[aria-label="Работа"] [data-call="lead@laptop"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[aria-label="Работа"] [data-call="lead@laptop"]')!);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/lead@laptop"));
  });

  it("4 · ширина списка меняется границей и помнится на устройстве: после нового открытия — та же", async () => {
    // источник: слово пользователя «ресайз ширины с возможностью заперсистить на девайсе»
    // у поддельной страницы нет раскладки: ширину окна задаём сами
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1400);
    work("/work/docs@laptop");
    const edge = await screen.findByRole("separator", { name: "Ширина списка" });
    const was = Number(edge.getAttribute("aria-valuenow"));
    fireEvent.keyDown(edge, { key: "ArrowRight" });
    await waitFor(() => expect(Number(screen.getByRole("separator", { name: "Ширина списка" }).getAttribute("aria-valuenow"))).toBe(was + 16));
    expect(getLocal("work.listw", 0)).toBe(was + 16);
    cleanup();
    work("/work/docs@laptop");
    expect(Number((await screen.findByRole("separator", { name: "Ширина списка" })).getAttribute("aria-valuenow"))).toBe(was + 16);
  });

  it("3 · строка упала в другой проект — уходит запрос на документ сессии, строка встаёт в новую группу", async () => {
    // источник: чьё: код
    work("/work/docs@laptop");
    await waitFor(() => expect(groupOf("docs@laptop")).toBe("site"));
    const spy = vi.spyOn(apiModule.api, "call");
    flush(() => dragged.drop!({ id: "docs@laptop", before: null, group: "infra" }));
    await waitFor(() => expect(groupOf("docs@laptop")).toBe("infra"));
    expect(spy.mock.calls.filter(([def]) => def === sessionUpdate).map(([, input]) => input)).toMatchObject([{ to: "docs@laptop", patch: { project: "infra" } }]);
    // в «Без проекта» — проект снимается: null, а не пустая строка
    spy.mockClear();
    flush(() => dragged.drop!({ id: "docs@laptop", before: null, group: "" }));
    await waitFor(() => expect(groupOf("docs@laptop")).toBe(""));
    expect(spy.mock.calls.filter(([def]) => def === sessionUpdate).map(([, input]) => input)).toEqual([{ to: "docs@laptop", patch: { project: null } }]);
    flush(() => dragged.drop!({ id: "docs@laptop", before: null, group: "infra" }));
    await waitFor(() => expect(groupOf("docs@laptop")).toBe("infra"));
    // в ту же группу — запроса на документ нет
    spy.mockClear();
    flush(() => dragged.drop!({ id: "docs@laptop", before: null, group: "infra" }));
    // барьер: тот же сброс записал порядок строк — запрос на документ, будь он, ушёл бы рядом
    await waitFor(() => expect(spy.mock.calls.filter(([def]) => def === prefsSet)).toHaveLength(1));
    expect(spy.mock.calls.filter(([def]) => def === sessionUpdate)).toHaveLength(0);
  });

  it("5 · бросок в чужую папку своего проекта не принимается: порядок не сохраняется; в своей папке — сохраняется", async () => {
    // источник: дизайн, секция «Сессии видят те же папки и поиск» — перенос в другую папку есть смена позывного; на странице строку туда не переносят
    work("/work/docs@laptop");
    await waitFor(() => expect(groupOf("coders-2@server")).toBe("infra"));
    // audit — одиночная строка проекта, coders-2 и coders-3 лежат в папке coders
    const single = "audit@server";
    expect(document.querySelector('[data-drop-group="infra"] .space')).toBeTruthy();
    const spy = vi.spyOn(apiModule.api, "call");
    const saves = () => spy.mock.calls.filter(([def]) => def === prefsSet);
    // одиночная строка проекта — в папку coders, строка папки — к одиночным
    flush(() => dragged.drop!({ id: single, before: "coders-2@server", group: "infra" }));
    flush(() => dragged.drop!({ id: "coders-3@server", before: single, group: "infra" }));
    // барьер: бросок внутри папки записал порядок — запись чужих бросков, будь она, ушла бы раньше
    flush(() => dragged.drop!({ id: "coders-3@server", before: "coders-2@server", group: "infra" }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    const saved = (saves()[0]![1] as { value: string[] }).value;
    expect(saved.indexOf("coders-3@server")).toBe(saved.indexOf("coders-2@server") - 1);
  });

  it("4 · строка упала под фильтром «Мои» — сохранённый порядок держит все сессии флота, а не только показанные", async () => {
    // источник: замечание совета 10 дек. — порядок сохранялся из показанных строк, остальные теряли место
    setLocal("work.filter", "mine" as never);
    work("/work/docs@laptop");
    await waitFor(() => expect(groupOf("docs@laptop")).toBe("site"));
    const everyone = Object.keys(useFleet.getState().sessions);
    const seen = [...document.querySelectorAll('[aria-label="Работа"] [data-call]')].map((x) => x.getAttribute("data-call")!);
    expect(seen.length).toBeLessThan(everyone.length);
    const spy = vi.spyOn(apiModule.api, "call");
    const wrap = document.querySelector('[aria-label="Работа"] [data-drag-id="docs@laptop"]')!;
    const near = [...wrap.parentElement!.querySelectorAll("[data-drag-id]")].map((x) => x.getAttribute("data-drag-id")!).find((c) => c !== "docs@laptop")!;
    flush(() => dragged.drop!({ id: "docs@laptop", before: near, group: "site" }));
    await waitFor(() => expect(spy.mock.calls.filter(([def]) => def === prefsSet)).toHaveLength(1));
    const saved = (spy.mock.calls.find(([def]) => def === prefsSet)![1] as { value: string[] }).value;
    expect([...saved].sort()).toEqual([...everyone].sort());
    expect(saved.indexOf("docs@laptop")).toBe(saved.indexOf(near) - 1);
  });
});

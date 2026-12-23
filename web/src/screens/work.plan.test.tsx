/// <reference types="node" />
// Сценарии плана тестов страницы — «Работа»: вход открывает сессию, ширина списка. Перенос строки — work.place.test.tsx.
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import { getLocal, setLocal } from "../lib/local.ts";
import { Work } from "./Work.tsx";
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function work(at = "/work") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><At /><Routes><Route path="/work/:callsign?" element={<Work />} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
}

beforeEach(async () => {
  await fleetUp();
  for (const [k, v] of [["work.filter", "all"], ["work.closed", []]] as const) setLocal(k, v as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("«Работа»", () => {
  it("1 · вход на широком экране сразу открывает сессию — и там, где устройство помнит снятый вид «Доска»", async () => {
    // источник: слово пользователя «работа сразу должна открывать последнюю сессию»; доски больше нет — слово владельца 23 дек.
    setLocal("work.view", "board" as never);
    work();
    await waitFor(() => expect(screen.getByTestId("at").textContent).toMatch(/^\/work\/.+@/));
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
});

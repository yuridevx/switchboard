// Экран машины под потоком картины: пачка кадров приходит разом, а график, как настоящий, после каждой отрисовки пишет своё состояние.
// Источник: тикет «Основная страница изредка падает под потоком изменений картины флота» (22 дек., коробка: ошибка React 185 на экране машины).
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { createElement, useEffect, useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => void (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still"));
const drawn = vi.hoisted(() => ({ n: 0 }));
vi.mock("@mantine/charts", () => {
  const Chart = (props: object) => {
    const [, wrote] = useState<object>({});
    useEffect(() => wrote(props), [props]);
    drawn.n++;
    return createElement("i", { "data-chart": true });
  };
  return { AreaChart: Chart, BarChart: Chart, LineChart: Chart };
});

import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { useFleet } from "../store/fleet.ts";
import { pageDown, pageUp } from "../test-page.ts";
import { Machine } from "./Machine.tsx";

beforeEach(async () => { apiModule.connect(); await pageUp(); });
afterEach(() => (cleanup(), pageDown(), apiModule.mock!.stop()));

it("восемьдесят кадров картины подряд: экран машины цел, графики не перерисованы", async () => {
  render(<MantineProvider><QueryClientProvider client={reads}><MemoryRouter initialEntries={["/machine/server"]}><Routes><Route path="/machine/:name" element={<Machine />} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  await waitFor(() => expect(document.querySelectorAll("[data-chart]")).toHaveLength(3));
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }, was = drawn.n, call = "audit@server";
  // кадры приходят из соединения, а не из теста: React рисует каждый сам, между кадрами — только микрозадачи
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    for (let i = 1; i <= 80; i++) {
      useFleet.getState().apply({ type: "roster.delta", sessions: [{ callsign: call, row: { ...useFleet.getState().sessions[call], last: i } }] });
      await Promise.resolve();
    }
  } finally { env.IS_REACT_ACT_ENVIRONMENT = true; }
  expect(useFleet.getState().sessions[call].last).toBe(80);
  expect(drawn.n).toBe(was);
});

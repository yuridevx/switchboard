// Экран машины под потоком картины: пачка кадров приходит разом, а график, как настоящий, после каждой отрисовки пишет своё состояние.
// Источник: тикет «Основная страница изредка падает под потоком изменений картины флота» (22 дек., коробка: ошибка React 185 на экране машины).
import { waitFor } from "@testing-library/react";
import { createElement, useEffect, useState } from "react";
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

import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Machine } from "./Machine.tsx";

beforeEach(() => fleetUp());
afterEach(fleetDown);

it("восемьдесят кадров картины подряд: экран машины цел, графики не перерисованы", async () => {
  page(<Machine />, "/machine/server", "/machine/:name");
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

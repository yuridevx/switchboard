// Журнал флота по дням и ClickHouse.
import { createApi, ledgerRead } from "@sb/protocol";
import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { byDay, dayWord } from "../lib/time.ts";
import { createMock, type Mock } from "../mock/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Analytics, ledgerMatches } from "./Observe.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("журнал флота", () => {
  const T = 1_800_000_000_000;
  const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
  const ask = (m: Mock) => createApi(m.transport);
  it("журнал флота: поиск по тексту, событию и машине", async () => {
    const { events } = await ask(quiet()).call(ledgerRead, {});
    const found = events.filter((e) => ledgerMatches(e, "base2"));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((e) => e.machine === "base2" || /base2/.test(e.text ?? ""))).toBe(true);
    expect(ledgerMatches(events[0], "такого-нет")).toBe(false);
  });
  it("по дням: «Сегодня», «Вчера», дальше — датой; порядок внутри дня сохраняется", () => {
    const now = new Date(2026, 10, 10, 12).getTime(), h = 3_600_000;
    expect([dayWord(now - h, now), dayWord(now - 20 * h, now), dayWord(now - 50 * h, now)]).toEqual(["Сегодня", "Вчера", "8 нояб."]);
    expect(byDay([now - h, now - 2 * h, now - 20 * h], (x) => x, now).map(([w, l]) => [w, l.length])).toEqual([["Сегодня", 2], ["Вчера", 1]]);
  });
});

describe("ClickHouse в наблюдении", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  it("отвечает: время ответа, записей разговоров всего и по машинам", async () => {
    page(<Analytics />);
    await waitFor(() => expect(screen.getByText(/^отвечает · 180 мс$/)).toBeTruthy());
    expect(screen.getByText("записей разговоров").previousSibling?.textContent?.replace(/\s/g, "")).toBe("27730");
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });
  it("не отвечает: причина словом, таблицы нет", async () => {
    apiModule.mock!.setAnalyticsDown(true);
    page(<Analytics />);
    await waitFor(() => expect(screen.getByText("не отвечает")).toBeTruthy());
    expect(screen.getByText("ClickHouse не ответил за 10 с")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    apiModule.mock!.setAnalyticsDown(false);
  });
});

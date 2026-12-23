// Картина мастерской на живом флоте: кадров о чужих сессиях несколько в секунду, и считать её заново на каждый незачем.
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Mock } from "../../mock/fleet.ts";
import { useFleet } from "../../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import type { Shop } from "./model.ts";
import { TicketRow } from "./Row.tsx";
import { useShop } from "./useShop.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
let mock: Mock;
beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

// чьё: приёмка code-front 23 дек. — на рабочем флоте 270 сессий и 619 открытых тикетов: чужая смена состояния картину не трогает
it("чужая сессия сменила состояние шестьдесят раз — картина та же; держатель сменил — новая; прошла минута — новая: в ней возраст", async () => {
  const seen: Shop[] = [];
  let rows = 0;
  const Row = ({ s }: { s: Shop }) => (rows++, <TicketRow x={s.items.get("arena-w57")!} s={s} />);
  const See = () => { const { s } = useShop("arena"); if (s && seen.at(-1) !== s) seen.push(s); return s ? <Row s={s} /> : null; };
  page(<See />);
  await waitFor(() => expect(seen.length).toBeGreaterThan(0));
  const put = (callsign: string, state: "busy" | "idle") => act(() => { mock.setRow(callsign, { state, doing: undefined }); });
  // сессии держателя в образцах мока нет: заводим её строкой чужой
  const alien = "docs@laptop", at = { ...useFleet.getState().sessions[alien], callsign: "coder-2@server" };
  await act(() => { useFleet.setState((f) => ({ sessions: { ...f.sessions, "coder-2@server": at } })); });
  const was = seen.length, drawn = rows;
  for (let i = 0; i < 60; i++) await put(alien, i % 2 ? "idle" : "busy");
  expect([seen.length - was, rows - drawn]).toEqual([0, 0]);
  await act(() => { useFleet.setState((f) => ({ sessions: { ...f.sessions, "coder-2@server": { ...at, state: "failed" } } })); });
  expect(seen.length - was).toBe(1);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(seen.length - was).toBe(2);
});

// Инспектор при переходе к другой сессии: первая вкладка, журнал прежней вкладкой не спрашивается, фокус клавиатуры стоит где стоял.
import { machineJournal, sessionCall } from "@sb/protocol";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes, useNavigate, useParams } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { useUi } from "../common.tsx";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";

vi.hoisted(() => { if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } }); });
let mock: Awaited<ReturnType<typeof fleetUp>>;
beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

let go: ReturnType<typeof useNavigate>;
const Talk = () => ((go = useNavigate()), <Conversation callsign={useParams().c!} />);

it("переход к другой сессии: инспектор снова на «Обзоре», её журнал не спрошен, фокус клавиатуры остался на вкладке", async () => {
  page(<Routes><Route path="/work/:c" element={<Talk />} /></Routes>, "/work/site@laptop");
  act(() => useUi.setState({ inspector: true }));
  const tab = await screen.findByRole("tab", { name: "Журнал" });
  fireEvent.click(tab);
  tab.focus();
  await waitFor(() => expect(tab.getAttribute("aria-selected")).toBe("true"));
  const call = vi.spyOn(apiModule.api, "call");
  act(() => void go("/work/docs@laptop"));
  await waitFor(() => expect(document.querySelector('[data-conv="docs@laptop"]')).toBeTruthy());
  await waitFor(() => expect(screen.getByRole("tab", { name: "Обзор" }).getAttribute("aria-selected")).toBe("true"));
  expect.soft(call.mock.calls.filter((c) => (c[0] as unknown) === machineJournal)).toEqual([]);
  expect.soft(document.activeElement).toBe(screen.getByRole("tab", { name: "Журнал" }));
});

// чьё: приёмка code-front 23 дек. — открывшая переехала, и ссылка вела на «Такой сессии нет»
it("«Открыл» ведёт на нынешний адрес открывшей; её во флоте нет — остаётся прежний", async () => {
  await waitFor(() => expect(useFleet.getState().sessions["docs@laptop"]).toBeTruthy());
  const seat = (serial: string) => act(() => useFleet.setState((f) => ({ sessions: { ...f.sessions, "site@laptop": { ...f.sessions["site@laptop"], serial }, "docs@laptop": { ...f.sessions["docs@laptop"], by: "site@server", openerSerial: "s-мать" } } })));
  seat("s-мать");
  page(<Routes><Route path="/work/:c" element={<Talk />} /></Routes>, "/work/docs@laptop");
  act(() => useUi.setState({ inspector: true }));
  expect((await screen.findByRole("link", { name: "site@laptop" })).getAttribute("href")).toBe("/work/site@laptop");
  seat("s-другая");
  expect((await screen.findByRole("link", { name: "site@server" })).getAttribute("href")).toBe("/work/site@server");
});

// чьё: факт — Host отказывает вызову, пока процесс не готов (host/test/page-asks.test.ts, «остановлена: вызов»)
it("сессия встаёт: процесс не спрашивают и отказа на экране нет, сжать и перезапустить нельзя; встала — контекст на месте", async () => {
  const to = "docs@laptop", state = async (x: "starting" | "idle") => { act(() => void mock.setRow(to, { state: x })); await waitFor(() => expect(useFleet.getState().sessions[to]?.state).toBe(x)); };
  await state("starting");
  const calls = vi.spyOn(apiModule.api, "call"), asked = () => calls.mock.calls.filter((c) => (c[0] as unknown) === sessionCall).length;
  page(<Routes><Route path="/work/:c" element={<Talk />} /></Routes>, `/work/${to}`);
  act(() => useUi.setState({ inspector: true }));
  fireEvent.click(await screen.findByRole("tab", { name: "Контекст" }));
  const shut = () => [screen.getByRole("button", { name: /· сжать$/ }), screen.getByRole("button", { name: "Перезапустить сессию" })].map((x) => (x as HTMLButtonElement).disabled);
  await waitFor(() => expect(shut()).toEqual([true, true]));
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(asked()).toBe(0);
  await state("idle");
  expect(await screen.findByRole("progressbar", { name: "Занятость контекста" })).toBeTruthy();
  expect(shut()).toEqual([false, false]);
});

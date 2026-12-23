// Открытая сессия под потоком кадров: пачка приходит быстрее, чем страница рисует, — между кадрами только микрозадачи.
// Источник: тикет pmx6r0757-w778 (22 дек., дев-флот: ошибка React 185 на странице сессии). Каждое событие ленты ставило состояние экрану
// вокруг неё через эффект: пока кадры шли подряд, React не доходил до отрисовки без новой записи и бросал на пятидесятой.
import type { Frame } from "@sb/protocol";
import { act, screen } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { useUi } from "../common.tsx";
import { say } from "../mock/convo.ts";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";

const C = "arch@laptop";
let push: (f: Frame) => void;
beforeEach(async () => {
  await fleetUp();
  const t = apiModule.api.transport, open = t.open.bind(t);
  t.open = (role, o) => { if (role === "watch") push = o.onFrame; return open(role, o); };
  useUi.setState({ inspector: true });
});
afterEach(fleetDown);

/** Кадр картины о сессии: она в ходу. */
const row = (i: number) => useFleet.getState().apply({ type: "roster.delta", sessions: [{ callsign: C, row: { ...useFleet.getState().sessions[C], state: "busy", doing: `шаг ${i}`, last: i } }] });
/** Восемьдесят кадров подряд, как их отдаёт соединение: не из теста, а мимо act — React рисует каждый сам, между кадрами только микрозадачи. */
async function burst(frame: (i: number) => void) {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try { for (let i = 1; i <= 80; i++) { frame(i); await Promise.resolve(); } } finally { env.IS_REACT_ACT_ENVIRONMENT = true; }
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
}
async function opened() {
  page(<Routes><Route path="/work/:c" element={<Conversation callsign={C} />} /></Routes>, `/work/${C}`);
  await screen.findByLabelText("Сообщение сессии");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
}

it("ход пишет ленту и меняет строку сессии быстрее, чем страница рисует: восемьдесят кадров — разговор на месте", async () => {
  await opened();
  await burst((i) => (push({ type: "session.events", callsign: C, seq: i, events: [{ ...say(`весть ${i}`, 1000 + i), seq: i }] }), row(i)));
  expect(screen.getByText("весть 80")).toBeTruthy();
  expect(screen.getByLabelText("Сообщение сессии")).toBeTruthy();
});

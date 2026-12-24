// Лента идёт кадрами по десять в секунду, а ответов в ней сотни: разобранный текст не разбирается заново, пока он тот же.
import type { Frame } from "@sb/protocol";
import { act, screen } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reply, say } from "../mock/convo.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";
// разметка страницы грузится отдельным куском; здесь — сразу: ожидание теста крутит его часы, а загрузка идёт по настоящим
import "./Markdown.tsx";

const parsed = vi.hoisted(() => [] as string[]);
vi.mock("react-markdown", async (orig) => {
  const m = await orig<typeof import("react-markdown")>();
  return { ...m, default: (p: { children: string }) => (parsed.push(p.children), m.default(p)) };
});

const C = "arch@laptop";
let push: (f: Frame) => void;
beforeEach(async () => {
  await fleetUp();
  const t = apiModule.api.transport, open = t.open.bind(t);
  t.open = (role, o) => {
    if (role === "watch") push = o.onFrame;
    return open(role, o);
  };
});
afterEach(fleetDown);

// чьё: замер 23 дек. 2026 — 26 ходов, один кадр ленты стоил 180–225 мс, набор в поле отставал на 190
it("модель печатает ответ: прошлые ответы заново не разбираются", async () => {
  page(<Routes><Route path="/work/:c" element={<Conversation callsign={C} />} /></Routes>, `/work/${C}`);
  await screen.findByLabelText("Сообщение сессии");
  const feed = async (events: unknown[], seq: number) => act(async () => {
    push({ type: "session.events", callsign: C, seq, events });
    await vi.advanceTimersByTimeAsync(100);
  });
  let seq = 0;
  for (let i = 1; i <= 5; i++) {
    await feed([{ ...say(`вопрос ${i}`, i), seq: ++seq }], seq);
    await feed([{ ...reply([{ t: "text", text: `ответ **${i}**` }], i), seq: ++seq }], seq);
  }
  await screen.findByText("5", { selector: "strong" });
  parsed.length = 0;
  for (let i = 0; i < 4; i++) await feed([{ t: "delta", part: "text", text: ` слово${i}` }], seq);
  expect(parsed.length).toBeGreaterThan(0);
  expect(parsed.filter((t) => !t.includes("слово"))).toEqual([]);
});

// Кусок печати рисует свой ответ, а не всю ленту.
import type { Frame } from "@sb/protocol";
import { act, screen } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { got, reply, say, use } from "../mock/convo.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";

/** Строки вызовов, которые страница рисовала: облик вызова спрашивает каждая. */
const drawn = vi.hoisted(() => [] as string[]);
vi.mock("../chat/tools.ts", async (orig) => { const m = await orig<typeof import("../chat/tools.ts")>(); return { ...m, toolLook: (t: { id: string }) => (drawn.push(t.id), m.toolLook(t as never)) }; });

const C = "arch@laptop";
let push: (f: Frame) => void;
beforeEach(async () => {
  await fleetUp();
  const t = apiModule.api.transport, open = t.open.bind(t);
  t.open = (role, o) => { if (role === "watch") push = o.onFrame; return open(role, o); };
});
afterEach(fleetDown);

it("модель печатает ответ: строки прежних вызовов заново не рисуются; вызов получил итог — рисуется он один", async () => {
  page(<Routes><Route path="/work/:c" element={<Conversation callsign={C} />} /></Routes>, `/work/${C}`);
  await screen.findByLabelText("Сообщение сессии");
  let seq = 0;
  const feed = async (...events: unknown[]) => act(async () => { push({ type: "session.events", callsign: C, seq: (seq += events.filter((e) => "kind" in (e as object)).length), events: events.map((e, i) => ("kind" in (e as object) ? { ...(e as object), seq: seq - events.length + i + 1 } : e)) }); await vi.advanceTimersByTimeAsync(100); });
  for (let i = 1; i <= 8; i++) await feed(say(`вопрос ${i}`, i), reply([use(`c${i}`, "Bash", "command", { command: `ls ${i}` })], i), ...(i < 8 ? [got(`c${i}`, "ok", i)] : []));
  drawn.length = 0;
  for (let i = 0; i < 4; i++) await feed({ t: "delta", part: "text", text: ` слово${i}` });
  expect(document.body.textContent).toContain("слово3");
  // у идущего вызова свои часы
  expect(drawn.filter((id) => id !== "c8")).toEqual([]);
  drawn.length = 0;
  await feed(got("c8", "ok", 9));
  expect([...new Set(drawn)]).toEqual(["c8"]);
});

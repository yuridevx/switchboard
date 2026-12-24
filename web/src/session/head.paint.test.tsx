// Шапка разговора под потоком картины: путь верхних стоит в ней, а кадр о чужой сессии её заново не рисует.
// чьё: тикет «Открытая „Работа“ на большом флоте занимает целое ядро процессора» (22 дек.) и решение хозяйки страницы 23 дек.
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
/** Кого шапка назвала в своём пути: каждая отрисовка зовёт имя заново. */
const named = vi.hoisted(() => [] as string[]);
vi.mock("@sb/protocol", async (load) => { const real = await load<typeof import("@sb/protocol")>(); return { ...real, nameOfRow: (s: Parameters<typeof real.nameOfRow>[0] & { callsign?: string }) => (named.push(s?.callsign ?? ""), real.nameOfRow(s)) }; });

import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";

beforeEach(() => fleetUp());
afterEach(fleetDown);

it("чужой кадр шапку не рисует; сменилась верхняя — в пути новое имя", async () => {
  const at = (c: string) => useFleet.getState().sessions[c], set = (c: string, o: object) => act(async () => useFleet.getState().apply({ type: "roster.delta", sessions: [{ callsign: c, row: { ...at(c), ...o } }] }));
  page(<Conversation callsign="docs@laptop" />);
  const path = () => document.querySelector(".conv-head .undername a")?.textContent;
  await waitFor(() => expect(document.querySelector(".conv-head .undername")).toBeTruthy());
  await set("docs@laptop", { spec: { ...at("docs@laptop").spec, under: at("survey@laptop").serial } });
  await waitFor(() => expect(path()).toBe(at("survey@laptop").title));
  await act(async () => {});
  named.length = 0;
  await set("landing@anya-pc", { doing: "пишет тест" });
  expect(named).toEqual([]);
  await set("survey@laptop", { title: "Имя сменилось" });
  expect([path(), named.includes("survey@laptop")]).toEqual(["Имя сменилось", true]);
});

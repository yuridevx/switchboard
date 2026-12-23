// Список «Работы» под потоком картины: кадр об одной сессии рисует заново одну её строку.
// чьё: тикет «Открытая „Работа“ на большом флоте занимает целое ядро процессора» (22 дек.)
import type { SessionRow } from "@sb/protocol";
import { act, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
/** Нарисованные строки: у каждой сессии теста своя модель, а значок модели стоит в каждой строке. */
const drawn = vi.hoisted(() => [] as string[]);
vi.mock("../lib/ModelIcon.tsx", async (load) => ({ ...await load<object>(), ModelIcon: ({ model }: { model?: string }) => (drawn.push(model ?? ""), createElement("i")) }));
/** Разговор рядом со списком: сколько раз его нарисовали заново. */
const talk = vi.hoisted(() => ({ n: 0 }));
vi.mock("../session/index.ts", async (load) => ({ ...await load<object>(), Conversation: () => (talk.n++, createElement("main")) }));

import { setLocal } from "../lib/local.ts";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Work } from "./Work.tsx";

beforeEach(async () => { await fleetUp(); setLocal("work.closed", ["+site/live"]); });
afterEach(() => (fleetDown(), vi.useRealTimers()));

const N = 40, name = (i: number) => `live-${i}@laptop`, line = (i: number) => document.querySelector<HTMLElement>(`[data-call="${name(i)}"]`)!;
const send = (rows: SessionRow[]) => act(async () => useFleet.getState().apply({ type: "roster.delta", sessions: rows.map((row) => ({ callsign: row.callsign, row })) }));
/** Список из сорока работающих сессий; открыта первая. */
async function list(): Promise<SessionRow[]> {
  page(<Routes><Route path="/work/:callsign?" element={<Work />} /></Routes>, `/work/${name(0)}`);
  const like = await waitFor(() => { const s = useFleet.getState().sessions["site@laptop"]; expect(s).toBeTruthy(); return s; });
  const rows = Array.from({ length: N }, (_, i): SessionRow => ({ ...like, callsign: name(i), title: `Проба ${i}`, state: "busy", doing: "собирает", last: Date.now(), ask: undefined, unread: undefined, spec: { ...like.spec, name: `live-${i}`, title: undefined, parent: undefined, model: `m-${i}` } }));
  await send(rows);
  await waitFor(() => expect(line(N - 1)).toBeTruthy());
  await act(async () => {});
  return rows;
}

it("сменилось дело одной сессии — нарисована одна её строка; разговор рядом стоит", async () => {
  const rows = await list();
  drawn.length = 0, talk.n = 0;
  await send([{ ...rows[7], doing: "пишет тест" }]);
  expect(line(7).textContent).toContain("пишет тест");
  expect(drawn).toEqual(["m-7"]);
  expect(talk.n).toBe(0);
});

// чьё: слово владельца 23 дек. — занятость есть визуал поверх сессии: строка на месте, меняются её знаки
it("сессия кончила ход — нарисована одна её строка, и стоит она там же; клетка карты своя", async () => {
  setLocal("work.row", { map: true } as never);
  const rows = await list();
  const at = () => [...document.querySelectorAll<HTMLElement>("[data-call^=live-]")].map((x) => x.dataset.call), was = at();
  expect(was).toHaveLength(N);
  drawn.length = 0;
  await send([{ ...rows[7], state: "idle", doing: undefined, unread: [useFleet.getState().you!.person], result: "Готово" }]);
  expect(at()).toEqual(was);
  expect(drawn).toEqual(["m-7"]);
  expect(line(7).querySelector(".newdot")).toBeTruthy();
  expect(document.querySelector(`[data-of="${name(7)}"]`)!.getAttribute("data-cell")).toBe("new");
  expect(document.querySelectorAll('[data-of^="live-"][data-cell="run"]')).toHaveLength(N - 1);
});

it("время в строках идёт: на первом же кадре после минуты слово сменилось у всех, хотя сами сессии прежние", async () => {
  const rows = await list(), was = line(9).querySelector(".ago")!.textContent;
  vi.setSystemTime(Date.now() + 5 * 60_000);
  await send([{ ...rows[7], doing: "пишет тест" }]);
  expect(line(9).querySelector(".ago")!.textContent).not.toBe(was);
  expect(screen.getAllByRole("button", { name: /Закрепить|Открепить/ }).length).toBeGreaterThan(N - 1);
});

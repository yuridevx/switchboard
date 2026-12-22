// Узкие места и ход тикета. Образец цепочки снят с доски живого проекта 22 дек. 2026: десяток сессий ждёт друг друга, а держат всех двое.
import type { WsBoard, WsRow } from "@sb/protocol";
import { expect, test } from "vitest";
import { heldBy, jamsOf, paceOf, type Shop, ticketsOf } from "./shop.ts";

const row = (id: string, waits: string[] = [], more: Partial<WsRow> = {}): WsRow => ({ id, board: "work", title: "дело " + id, state: "taken", holder: id + "@box", since: 1, moved: 1, ...(waits.length ? { waits } : {}), ...more });
const board = (tickets: WsRow[], more: Partial<WsBoard> = {}): WsBoard => ({ name: "work", title: "Дела", about: "", owner: "lead", closed: {}, tickets, ...more });
const jams = (...rows: WsRow[]) => jamsOf(ticketsOf([board(rows)]), (k) => k).map((j) => [j.on.key, j.first.map((t) => t.id), j.then.map((t) => t.id)]);

test("узкое место — конец цепочки; за ним видно ждущих прямо и через них, каждый один раз", () => {
  expect(jams(
    row("reserve"), row("gear"), row("journal", ["reserve"]), row("city", ["reserve"]), row("points", ["journal"]),
    row("gold", ["gear"]), row("sockets", ["gear"]), row("tail", ["gold"]), row("route", ["tail"]), row("whole", ["journal", "route", "gold"]),
  )).toEqual([
    ["gear", ["gold", "sockets"], ["tail", "whole", "route"]],
    ["reserve", ["journal", "city"], ["points", "whole"]],
  ]);
});

test("держать может и не тикет: запрос на слияние, событие, число", () => {
  expect(jams(row("a", ["acme/shop#12"]), row("b", ["acme/shop#12", "wait:new-carts"]), row("c", ["wait:new-carts"]))).toEqual([["acme/shop#12", ["a", "b"], []], ["wait:new-carts", ["b", "c"], []]]);
});

test("один ждущий — не узкое место; встречные ссылки не зацикливают счёт", () => {
  expect(jams(row("a"), row("b", ["a"]))).toEqual([]);
  expect(jams(row("a"), row("b", ["a", "c"]), row("c", ["b"]), row("d", ["b"]))).toEqual([["a", ["b"], ["c", "d"]]]);
});

test("ход: движется — держатель работает, стоит — нет; ожидание важнее обоих", () => {
  const busy = (c: string) => c === "on@box";
  expect([row("on"), row("off"), row("on", ["x"]), row("f", [], { state: "free", holder: undefined }), row("f", ["x"], { state: "free", holder: undefined })].map((t) => paceOf(t, busy))).toEqual(["moves", "stuck", "waits", "ready", "waits"]);
});

test("за сессией числится стоящее и ждущее её работы, но не доска человека", () => {
  const boards = [board([row("off"), row("w", ["x"], { holder: "off@box" })]), board([row("q", [], { board: "human", holder: "off@box" })], { name: "human", owner: "human" })];
  const held = heldBy({ boards, tickets: ticketsOf(boards), pace: (t) => paceOf(t, () => false) } as Shop);
  expect([...held].map(([c, x]) => [c, x.stuck.map((t) => t.id), x.waits.map((t) => t.id)])).toEqual([["off@box", ["off"], ["w"]]]);
});

// Узкие места: корень и счёт приходят от служб. Образец цепочки снят с доски живого проекта 22 дек. 2026: десяток сессий ждёт друг друга, а держат всех двое.
import { type WsBoard, type WsRow } from "@sb/protocol";
import { expect, test } from "vitest";
import { heldBy, jamsOf, type Shop, ticketsOf } from "./shop.ts";

const row = (id: string, waits: string[] = [], more: Partial<WsRow> = {}): WsRow => ({ id, board: "work", title: "дело " + id, state: "taken", holder: id + "@box", since: 1, moved: 1, ...(waits.length ? { waits } : {}), ...more });
const board = (tickets: WsRow[], more: Partial<WsBoard> = {}): WsBoard => ({ name: "work", title: "Дела", about: "", owner: "lead", closed: {}, tickets, ...more });
const jams = (...rows: WsRow[]) => jamsOf(ticketsOf([board(rows)])).map((j) => [j.on.id, j.behind.map((t) => t.id)]);

test("узкое место — корень, за которым двое и больше; сверху тот, за кем больше; звено цепочки местом не считается", () => {
  const on = (id: string, root: string, behind?: number) => row(id, ["x"], { root, ...(behind ? { behind } : {}) });
  expect(jams(row("reserve", [], { behind: 2 }), row("gear", [], { behind: 3 }), row("alone", [], { behind: 1 }), on("journal", "reserve", 1), on("points", "reserve"), on("gold", "gear", 2), on("tail", "gear", 1), on("route", "gear"), on("one", "alone"), row("calm")))
    .toEqual([["gear", ["gold", "tail", "route"]], ["reserve", ["journal", "points"]]]);
});

test("за сессией числится стоящее и остальное в её руках, и взятое на доске человека", () => {
  const boards = [board([row("off", [], { stands: 5 }), row("w", ["x"], { holder: "off@box" })]), board([row("q", [], { board: "human", holder: "off@box", stands: 5 })], { name: "human", owner: "human" })];
  const held = heldBy({ boards, tickets: ticketsOf(boards), pace: (t) => (t.stands ? "stuck" : "work") } as Shop);
  expect([...held].map(([c, x]) => [c, x.stuck.map((t) => t.id), x.holds.map((t) => t.id)])).toEqual([["off@box", ["off", "q"], ["w"]]]);
});

// Жест перетаскивания у списка одной группы: группу несёт сам список, а не заголовок внутри него.
// Чьё: тикет pmx6r0757-409 — строка бралась, но линии места не было и порядок не менялся.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { dragRow, layRows } from "../test-drag.ts";
import { Sortable } from "./Sortable.tsx";

afterEach(() => (cleanup(), vi.restoreAllMocks()));

it("Sortable: строка, взятая мышью за ручку и отпущенная над первой, встаёт первой", async () => {
  layRows();
  const orders: string[][] = [];
  const { container, getByLabelText } = render(<Sortable ids={["a", "b", "c"]} onOrder={(o) => orders.push(o)} row={(id) => id} label={(id) => id} />);
  await dragRow(container.querySelector(".dragbox")!, getByLabelText("Порядок: c"), 0);
  expect(orders).toEqual([["c", "a", "b"]]);
});

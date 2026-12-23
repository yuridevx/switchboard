// Дерево сессий на своём входе. чьё: слово владельца 23 дек. 2026 — «папки и сессии паренты и вложеность была нативно на уровне моделей», «позицию неотьемлемой части модели иерархии».
import { describe, expect, it } from "vitest";
import { aboveOf, atBefore, type Branch, type Seated, treeOf } from "./place.ts";

const s = (n: string, spec: Seated["spec"] = {}, since = Number(n.replace(/\D/g, "")) || 0): Seated => ({ callsign: `${n}@m`, serial: `s-${n}`, since, spec });
const shape = (list: Branch<Seated>[]): unknown[] => list.map((b) => (b.kids.length ? { [b.s.serial!.slice(2)]: shape(b.kids) } : b.s.serial!.slice(2)));

describe("место сессии", () => {
  it("под кем стоит — по постоянному номеру, на любую глубину; без места — по часу открытия, новая последней", () => {
    expect(shape(treeOf([s("4", { under: "s-2" }), s("3", { under: "s-2" }), s("5", { under: "s-3" }), s("2"), s("1")]))).toEqual(["1", { 2: [{ 3: ["5"] }, "4"] }]);
  });
  it("верхней нет или она в другом проекте — в корне; кольцо строк не теряет", () => {
    expect(shape(treeOf([s("1", { under: "s-9" }), s("2", { project: "a" }), s("3", { under: "s-2", project: "b" })]))).toEqual(["1", "2", "3"]);
    expect(shape(treeOf([s("1", { under: "s-2" }), s("2", { under: "s-1" }), s("3", { under: "s-3" })]))).toEqual(["3", { 1: ["2"] }]);
  });
  it("равные места дают один порядок у всех: второй ключ — постоянный номер", () => {
    const a = s("1", { at: 7 }), b = s("2", { at: 7 });
    expect(shape(treeOf([b, a]))).toEqual(shape(treeOf([a, b])));
  });
  it("перед соседом — между ним и тем, кто выше; перед первым — выше всех", () => {
    const [a, b, c] = [s("1", { at: 1 }), s("2", { at: 2 }), s("3", { at: 4 })];
    expect([atBefore([a, b, c], c), atBefore([a, b, c], a)]).toEqual([3, 0]);
  });
  it("все над сессией — от корня", () => {
    const rows = [s("1"), s("2", { under: "s-1" }), s("3", { under: "s-2" })];
    expect(aboveOf(rows, rows[2]!).map((x) => x.serial)).toEqual(["s-1", "s-2"]);
  });
});

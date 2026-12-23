// Дерево сессий на своём входе. чьё: слово владельца 23 дек. 2026 — «папки и сессии паренты и вложеность была нативно на уровне моделей», «позицию неотьемлемой части модели иерархии».
import { describe, expect, it } from "vitest";
import { aboveOf, atBefore, atLast, type Branch, branchOf, overOf, peersOf, type Seated, treeOf } from "./place.ts";
import { Place, SpecEdit } from "./contracts/session.ts";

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
  it("последней — по часу; у соседа часы спешили — после него", () => {
    expect([atLast([], 100), atLast([s("1", { at: 7 })], 100), atLast([s("1", { at: 700 })], 100)]).toEqual([100, 100, 701]);
  });
  it("пока сессия переезжает, строк с её номером две: верхней считается живая, в каком бы порядке они ни пришли", () => {
    const old = { ...s("1"), callsign: "1@old", state: "stopped" }, now = { ...s("1"), callsign: "1@new", state: "busy" }, kid = s("2", { under: "s-1" });
    for (const rows of [[old, now, kid], [now, old, kid]]) expect(overOf(rows)(kid)?.callsign).toBe("1@new");
  });
  it("строка без документа стоит в корне и никого не роняет", () => {
    expect(shape(treeOf([{ callsign: "1@m", serial: "s-1", since: 1 }, s("2", { under: "s-1" })]))).toEqual([{ 1: ["2"] }]);
  });
  it("место в запросе — одно из двух: под кем или перед кем; прежнее parent — отказ с готовым вызовом", () => {
    const ok = (v: unknown) => Place.safeParse(v).success;
    expect([{ under: "a@m" }, { under: null }, { before: "a@m" }, {}, { under: "a@m", before: "b@m" }, { under: null, before: "b@m" }].map(ok)).toEqual([true, true, true, false, false, false]);
    expect(SpecEdit.safeParse({ parent: null }).error?.issues[0]?.message).toContain("place: {under: null}");
  });
  it("все над сессией — от корня", () => {
    const rows = [s("1"), s("2", { under: "s-1" }), s("3", { under: "s-2" })];
    expect(aboveOf(rows, rows[2]!).map((x) => x.serial)).toEqual(["s-1", "s-2"]);
  });
  it("ветка — сессия и все под ней, где бы она ни стояла; соседи — кто прямо под той же верхней, по порядку", () => {
    const rows = [s("5", { under: "s-3" }), s("4", { under: "s-2" }), s("3", { under: "s-2" }), s("2"), s("1")], of = (list?: Seated[]) => list?.map((x) => x.serial);
    expect([of(branchOf(rows, "2@m")?.all), of(branchOf(rows, "3@m")?.all), branchOf(rows, "9@m")]).toEqual([["s-3", "s-5", "s-4"], ["s-5"], undefined]);
    expect([of(peersOf(rows, rows[3])), of(peersOf(rows, undefined))]).toEqual([["s-3", "s-4"], ["s-1", "s-2"]]);
  });
});

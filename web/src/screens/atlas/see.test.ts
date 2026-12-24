import { describe, expect, it } from "vitest";
import { after, drop, join, name, type Sketch, svgOf, unlike } from "./see.ts";

const s = (id: string, y: number, x = 10) => ({ id, x, y, w: 200, h: 40, t: id });
const run: Sketch = { steps: [s("раз", 10), s("два?", 90), s("три", 170), s("отказ", 90, 240)], ways: [{ a: "раз", b: "два?" }, { a: "два?", b: "три", word: "да" }, { a: "два?", b: "отказ", word: "нет" }], ink: [] };
describe("«Вижу так»: правки хода", () => {
  it("убрали шаг — ход не рвётся: прежний ведёт к следующему; вернули — как было", () => {
    const k = drop(run, "два?");
    expect(unlike(k)).toEqual(["убрано: «два?»", "проведено: «раз» → «три»"]);
    expect(unlike(drop(k, "два?"))).toEqual([]);
  });
  it("шаг после — встаёт в ход и сдвигает то, что ниже; свой убрали — связь снова прямая", () => {
    const k = name(after(run, run.steps[0], "new"), "new", "предупредить");
    expect(unlike(k)).toEqual(["добавлено: «предупредить»", "связь снята: «раз» → «два?»", "проведено: «раз» → «предупредить»", "проведено: «предупредить» → «два?»"]);
    expect(k.steps.find((x) => x.id === "три")!.y).toBeGreaterThan(170);
    expect(unlike(drop(k, "new"))).toEqual([]);
  });
  it("шаг после, когда следующий убран, ведёт к живому, а не к зачёркнутому", () => {
    const k = name(after(drop(run, "два?"), run.steps[0], "new"), "new", "предупредить");
    expect(unlike(k)).toEqual(["убрано: «два?»", "добавлено: «предупредить»", "проведено: «раз» → «предупредить»", "проведено: «предупредить» → «три»"]);
  });
  it("прежнее имя вернули — разницы нет; рисунок экранирует слова человека", () => {
    expect(unlike(name(name(run, "раз", "иначе"), "раз", "раз"))).toEqual([]);
    expect(svgOf(name(run, "раз", "<script>")) ).not.toContain("<script>");
    expect(join(run, "раз", "два?")).toBe(run);
  });
});

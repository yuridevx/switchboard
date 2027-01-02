// Слова целей: число, дорога до цели, место в очереди и слова у мест карты. Чистые функции на моке «Лавки». Чьё: дизайн page/d-workshop-lead, «Экран», принятый словом «делай».
import { describe, expect, it } from "vitest";
import { yardHandlers } from "../../mock/yard.ts";
import { type Mark, marksBy, marksOf, onMap, seatOf } from "./marks.ts";
import { valueWord } from "../shop/Spark.tsx";
import { briefOf, heldWord, leadOf, led, nearWord, nthOf, numberWord, pathOf, share, wordsOf, yardOf } from "./model.ts";

const answer = (f: object = { page: true }) => yardHandlers(1_800_000_000_000, {})["yard.get"]({ project: "lavka", ...f }) as any, y = yardOf(answer().page, "Лавка"), g = (tag: string) => y.of.get(tag)!;
const words = (m: Record<string, Mark>) => Object.fromEntries(Object.entries(m).map(([at, { bits }]) => [at, bits.map((b) => b.text).join(" ")]));

describe("цель словами", () => {
  it("число — с целью, у одинаковых — сколько из них; дорога — часть пройденного, у «ноль» её нет", () => {
    expect([numberWord(g("search")), numberWord(g("cities")), numberWord(g("return")), numberWord(g("speed"))]).toEqual([{ now: "61 %", to: "→ 80 %" }, { now: "8", to: "из 14" }, { now: "6", to: "→ 3 дн" }, undefined]);
    // взятая цель на карте стоит без «→ 1 дн», поэтому единица — у самого значения; сотые доли — словом, но не когда и цель в сотых
    expect(([[6, "≤ 7 дн"], [0, "≤ 1 дн"], [0.01, "≤ 1 дн"], [0.03, "≤ 1 %"], [0.03, "≤ 0.05 %"], [0.05, "= 0"], [3, "= 0"]] as const).map(([value, goal]) => valueWord({ value, goal }))).toEqual(["6 дн", "0 дн", "почти 0 дн", "почти 0 %", "0,03 %", "0,05", "3"]);
    expect([nearWord(6, "≤ 3 дн"), nearWord(0.01, "≤ 1 дн"), nearWord(3, "= 0"), nearWord(61, "≥ 80 %")]).toEqual(["6", "почти 0", "3", "61 %"]);
    expect([share(40, "≥ 80 %"), share(10, "≤ 5"), share(90, "≥ 80 %"), share(3, "= 0"), share(0, "= 0"), share(0, "≥ 60")]).toEqual([0.5, 0.5, 1, undefined, 1, 0]);
  });
  it("ведёт своя ведущая, нет её — ближайшая сверху; ветка — до следующей ведущей; путь — от проекта", () => {
    expect([leadOf(g("night"))!.tag, leadOf(g("search"))!.tag]).toEqual(["delivery", "project"]);
    expect([led(g("project")).some((x) => x.tag === "couriers"), led(g("delivery")).some((x) => x.tag === "night")]).toEqual([false, true]);
    expect(pathOf(g("night")).map((x) => x.tag)).toEqual(["project", "delivery", "couriers"]);
  });
  it("слова о цели, когда ведущая молчит: место в очереди — среди целей; стоит — за чем", () => {
    expect([wordsOf(y, g("cart")), wordsOf(y, g("yards")), nthOf(y, g("yards"))]).toEqual(["Ждёт рук: 1-я в очереди", "Ждёт рук: 3-я в очереди", 3]);
    expect([wordsOf(y, g("letters")), wordsOf(y, g("stock")), wordsOf(y, g("points"))]).toEqual(["На паузе", "В цели", ""]);
    expect(wordsOf(y, { ...g("cart"), state: "idle" })).toBe("Вне цели, а дел нет");
    expect(wordsOf(y, g("pay"))).toBe("Ждёт вас: Подключать второй банк?");
    expect([1, 2, 5, 11, 21, 22].map(heldWord)).toEqual(["держит 1 цель", "держит 2 цели", "держит 5 целей", "держит 11 целей", "держит 21 цель", "держит 22 цели"]);
  });
  it("проект строкой: пока кто-то работает — идёт; иначе — что с верхней целью; сделанное за сутки и вопросы — рядом", () => {
    expect(briefOf(answer({}), true)).toEqual({ word: { word: "идёт", tone: "go" }, done: 3, asks: [expect.objectContaining({ id: "lavka-y18" }), expect.objectContaining({ id: "lavka-y22" })] });
    expect(briefOf(answer({}), false)!.word).toEqual({ word: "в работе", tone: "ok" });
    expect(briefOf({ goals: [{ tag: "project", title: "весь проект", state: "blank" }] }, false)).toBeUndefined();
  });
});

describe("слова на карте", () => {
  it("адрес места: область — на общем листе, запись — на листе области, лист записи — на ней самой", () => {
    expect(["lavka/pay", "lavka/delivery.couriers", "lavka/delivery.couriers~night"].map((p) => seatOf(p, "lavka"))).toEqual([{ leaf: "", addr: "at/lavka/pay" }, { leaf: "lavka/delivery", addr: "page/couriers" }, { leaf: "lavka/delivery.couriers", addr: "#night" }]);
  });
  it("общий лист: своё число или скольких держит; рук столько, сколько дел в ветке; без числа и рук — ничего; чужого листа слов нет", () => {
    const all = words(marksOf(y, "lavka", ""));
    expect(all).toMatchObject({ "at/lavka/search": "61 % → 80 % ●", "at/lavka/delivery": "14 % → 5 % ● ●", "at/lavka/speed": "держит 4 цели", "at/lavka/stock": "✓ почти 0 дн", "page/couriers": "9 % → 4 % ●" });
    expect([all["page/points"], all["#night"], words(marksOf(y, "lavka", "lavka/delivery.couriers"))["#night"]]).toEqual([undefined, undefined, "✓ 96 %"]);
  });
  it("выбрана цель — видно, что держит её со всем, что под ней; выбрано место — кого держит оно; в порядке — не гаснет, но и не горит", () => {
    const by = marksBy(y, "lavka", g("delivery"));
    expect(words(by)).toEqual({ "at/lavka/delivery": "14 % → 5 %", "at/lavka/speed": "4 → 2 с", "at/lavka/stock": "Курьеры 71 % → 95 %", "at/lavka/letters": "58 % → 90 %" });
    expect([by["at/lavka/delivery"].glow, by["at/lavka/speed"].glow, by["at/lavka/speed"].tag]).toEqual(["blue", "amber", "speed"]);
    const held = marksBy(y, "lavka", g("speed"));
    expect(words(held)).toMatchObject({ "at/lavka/speed": "держит 4 цели", "at/lavka/search": "Поиск 900 → 300 мс", "at/lavka/catalog": "✓" });
    expect([held["at/lavka/catalog"].glow, held["at/lavka/catalog"].lit, held["at/lavka/search"].tag]).toEqual([undefined, true, "search"]);
    expect([onMap(g("delivery")), onMap(g("speed")), onMap(g("night"))]).toEqual([true, true, false]);
  });
});

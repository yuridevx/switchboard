import { expect, it } from "vitest";
import { layOf, runsOf } from "./flow.ts";

const MD = `---
name: "Архив"
---
Слова.

## Сохраняется сама

1. Сессия изменилась. Ход кончился. (код: a.ts · on)
2. Есть что сохранить? Сравнивается с прошлой. (код: a.ts · put)
   - нет → новой точки нет. Прежняя и есть последняя. (код: a.ts · same)
   - да → шаг 3: чего нет, загружается.
3. Архив принял?
   - нет → повтор. Каждые 2 минуты.
      - → шаг 2: снова.
   - да → шаг 4: место записано.
4. [Точка в архиве](#keep). Старые редеют.

- Подпись не спасает.

## Сколько живёт {#keep}

1. Первый день. Все.
2. Дальше. Одна в день.
`;

it("ход — из строк: шаги, исходы, возврат; адреса кода человеку нет", () => {
  const [run, ...rest] = runsOf(MD);
  expect(rest).toEqual([]); // раздел, который открывает шаг, — свой лист
  expect(run.steps.map((s) => [s.id, s.title, s.kind])).toEqual([["1", "Сессия изменилась", undefined], ["2", "Есть что сохранить?", "ask"], ["2.0", "новой точки нет", "stop"], ["3", "Архив принял?", "ask"], ["3.0", "повтор", undefined], ["4", "Точка в архиве", "good"]]);
  expect(run.steps.map((s) => s.tip).join()).not.toContain("код:");
  expect(run.steps.at(-1)!.open).toBe("#keep");
  expect(run.ways.map((w) => w.word?.t)).toEqual([undefined, "да", "да", "нет", "нет", undefined]);
});
it("раздел — свой лист; ходов несколько — в ряд, на узком столбиком", () => {
  expect(runsOf(MD, "keep").map((r) => r.title)).toEqual(["Сколько живёт"]);
  const two = [...runsOf(MD), ...runsOf(MD, "keep")];
  expect(new Set(layOf(two, { w: 1000, h: 500 }, true).at.map((a) => a.y)).size).toBe(1);
  expect(new Set(layOf(two, { w: 390, h: 600 }, false).at.map((a) => a.x)).size).toBe(1);
});

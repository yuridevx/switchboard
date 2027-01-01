// Таблица «что хранится × что делают с делом», когда свободной руки нет: сказанное ждёт её, пока с делом делают всё остальное. Прочее — yard-table.test.ts и yard-table-edits.test.ts.
// чьё: тринадцатый круг совета, 1 янв. 2027, — оба его стопа жили в этом столбце.
import { afterEach, describe, expect, it, vi } from "vitest";
import { acted, deeds, every, outcomes, ROOT, sent } from "../../test/yard-acts.ts";
import { CLEAN, commit, hisNo, objections, refusals, SPLIT } from "../../test/yard-rows.ts";
import { read } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());

describe("свободных рук нет", () => {
  objections(false, ["когда его спросили", "раньше, чем спросили"]);
  hisNo(false);
  refusals(false);
  it("ведущая велела «сделай ещё»: что бы с делом ни сделали, та, кто его делает, слышит", async () => {
    const b = await deeds(() => [CLEAN], ([first]) => first), { x, all } = b, WHY = "угол не обойдён";
    await sent(x, all, commit);
    await b.hands(0);
    for (const d of all) await x.does(ROOT, { do: "task", ticket: d.id, title: WHY });
    await x.run();
    const at = await acted(b);
    await b.hands(99);
    await x.run();
    expect(await outcomes(at, async (id) => (read(x, `${id}@laptop`).includes(WHY) ? "слышит" : "не слышит"))).toEqual(every(at, "слышит", { [SPLIT]: "слышит" }));
  }, 60_000);
});

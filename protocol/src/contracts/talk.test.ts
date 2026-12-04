import { describe, expect, it } from "vitest";
import { hiddenBy, visible } from "./talk.ts";

describe("правило отката", () => {
  type Rec = { seq: number; kind: string; what?: string; upto?: number };
  const talk = (n: number, marks: Record<number, Partial<Rec>>): Rec[] => Array.from({ length: n }, (_, i) => ({ seq: i + 1, kind: marks[i + 1] ? "mark" : "say", ...marks[i + 1] }));
  const seen = (records: Rec[]) => visible(records).map((r) => r.seq);

  it("очистка скрывает всё до себя; сама отметка и записи после неё видны", () => {
    const records = talk(6, { 4: { what: "clear" } });
    expect(hiddenBy(records)).toEqual([[0, 4]]);
    expect(seen(records)).toEqual([4, 5, 6]);
  });
  it("«открыт до N» на месте M скрывает записи между ними; записи на местах N и M видны", () => {
    const records = talk(7, { 5: { what: "open", upto: 2 } });
    expect(hiddenBy(records)).toEqual([[2, 5]]);
    expect(seen(records)).toEqual([1, 2, 5, 6, 7]);
  });
  it("вложенные откаты: скрытое любым из них скрыто; отметка без отката не скрывает ничего", () => {
    const records = talk(10, { 3: { what: "compact" }, 4: { what: "open" }, 6: { what: "open", upto: 4 }, 9: { what: "open", upto: 1 } });
    expect(hiddenBy(records)).toEqual([[4, 6], [1, 9]]);
    expect(seen(records)).toEqual([1, 9, 10]);
    expect(seen(talk(8, { 3: { what: "compact" }, 4: { what: "open" }, 6: { what: "open", upto: 4 } }))).toEqual([1, 2, 3, 4, 6, 7, 8]);
  });
});

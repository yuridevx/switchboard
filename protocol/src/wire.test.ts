import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GO, HOLD, holdAdopt, type HoldCursor, holdFrame, holdFrames, holdReader, holdUnit, newSid, parseHoldUnit, Sid } from "./wire.ts";

type GoldenFrame = { name: string; type: string; hex: string; json?: unknown; seq?: number; text?: string };
type Run = { greet: { start: number; acked: number }; sent: number[]; processed?: number; ackSent?: number; takes?: string[]; ack?: number };
const golden = JSON.parse(readFileSync(new URL("../golden/wire.json", import.meta.url), "utf8")) as {
  structs: Record<string, unknown[]>;
  frames: GoldenFrame[];
  crash: { units: { seq: number; text: string; records: number }[]; first: Run; second: Run; records: number };
};
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const text = (s: string) => new TextEncoder().encode(s);

describe("договор машины", () => {
  it("эталон каждой структуры проходит схему без потерь; у каждой структуры эталон есть", () => {
    for (const [name, schema] of Object.entries(GO.structs)) {
      expect(golden.structs[name]?.length, name).toBeGreaterThan(0);
      for (const sample of golden.structs[name]!) expect(schema.parse(sample), name).toEqual(sample);
    }
  });

  it("кадры держателя: байты эталона — в обе стороны, поток режется на те же кадры при любой нарезке", () => {
    const data = (f: GoldenFrame) => (f.json ? text(JSON.stringify(f.json)) : f.seq !== undefined ? holdUnit(f.seq, text(f.text ?? "")) : text(f.text ?? ""));
    for (const f of golden.frames) expect(hex(holdFrame(f.type, data(f))), f.name).toBe(f.hex);
    const stream = Buffer.from(golden.frames.map((f) => f.hex).join(""), "hex");
    for (const step of [1, 7, stream.length]) {
      const got: string[] = [];
      const feed = holdFrames((type, d) => got.push(hex(holdFrame(type, d))));
      for (let at = 0; at < stream.length; at += step) feed(stream.subarray(at, at + step));
      expect(got, `нарезка по ${step}`).toEqual(golden.frames.map((f) => f.hex));
    }
    const tail = golden.frames.find((f) => f.name === "output-tail")!;
    const unit = parseHoldUnit(Buffer.from(tail.hex, "hex").subarray(5));
    expect([unit.seq, new TextDecoder().decode(unit.bytes)]).toEqual([tail.seq, tail.text]);
    expect(() => holdFrames(() => {})(holdFrame("o").fill(0xff, 1, 5))).toThrow(/больше/);
    expect(HOLD.unitMax + 8).toBe(HOLD.frameMax);
  });

  it("Host упал после обработки куска до подтверждения: новый Host не дублирует записи и не застревает на служебном куске", () => {
    const { units, first, second, records } = golden.crash;
    // хранилище хозяина переживает Host: записи и курсор
    const store: { records: number[]; cursor?: HoldCursor } = { records: [] };
    const host = (run: Run, upto: number) => {
      const cur = holdAdopt(store.cursor, run.greet);
      if (cur === "lost") throw new Error("lost");
      store.cursor = cur;
      const take = holdReader(run.greet.acked);
      const takes: string[] = [];
      for (const seq of run.sent) {
        const t = take(seq, cur.seen);
        takes.push(t);
        if (t !== "take" || seq > upto) continue;
        // «обработан»: всё, что кусок породил, и его номер записаны — вместе
        for (let i = 0; i < units[seq - 1]!.records; i++) store.records.push(seq);
        cur.seen = seq;
      }
      return takes;
    };
    expect(host(first, first.processed!)).toEqual(["take", "take", "take"]);
    expect(store.cursor!.seen).toBe(first.processed);
    // держатель получил подтверждение только по ackSent: остальное уйдёт новому хозяину заново
    expect(second.greet.acked).toBe(first.ackSent);
    expect(host(second, Infinity)).toEqual(second.takes);
    expect(store.cursor!.seen).toBe(second.ack);
    expect(store.records.length).toBe(records);
    expect(store.records).toEqual(units.flatMap((u) => Array(u.records).fill(u.seq)));
  });

  it("курсор: другой держатель — счёт с его подтверждённого; держатель помнит больше хозяина — lost; пропуск номера — gap", () => {
    expect(holdAdopt({ start: 1, seen: 9 }, { start: 2, acked: 0 })).toEqual({ start: 2, seen: 0 });
    expect(holdAdopt(undefined, { start: 2, acked: 4 })).toEqual({ start: 2, seen: 4 });
    expect(holdAdopt({ start: 2, seen: 3 }, { start: 2, acked: 4 })).toBe("lost");
    const take = holdReader(4);
    expect([take(5, 4), take(7, 5)]).toEqual(["take", "gap"]);
  });

  it("номер сессии: s-<uuid>, каждый раз новый", () => {
    const a = newSid();
    expect(Sid.safeParse(a).success).toBe(true);
    expect(newSid()).not.toBe(a);
    for (const bad of ["site@laptop", "s-1", "host"]) expect(Sid.safeParse(bad).success).toBe(false);
  });
});

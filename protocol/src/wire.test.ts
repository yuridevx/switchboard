import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GO, HOLD, holdAdopt, type HoldCursor, holdFrame, holdFrames, holdReader, holdSent, holdUnit, newSerial, parseHoldUnit, Serial } from "./wire.ts";
import { hello } from "./contracts/fleet.ts";
import { contract } from "./define.ts";
import "./index.ts";

type GoldenFrame = { name: string; kind: keyof typeof HOLD.frames; hex: string; json?: unknown; seq?: number; text?: string };
type Run = {
  greet: { start: number; acked: number };
  sent: number[];
  /** первый Host: after — упал после сохранения этого куска; at и written — упал посреди куска, записав столько его записей */
  stop?: { after?: number; at?: number; written?: number; afterExit?: boolean };
  ackSent?: number;
  ackFirst?: number;
  takes?: string[];
  exit?: number;
  exitTake?: string;
  ack?: number;
};
type Unit = { seq: number; text: string; records: number };
type Crash = { first: Run; second: Run; records: number; exits?: number };
const golden = JSON.parse(readFileSync(new URL("../golden/wire.json", import.meta.url), "utf8")) as {
  structs: Record<string, unknown[]>;
  frames: GoldenFrame[];
  crash: { units: Unit[]; afterSave: Crash; afterSaveIdle: Crash; midUnit: Crash; exitSaved: Crash };
  inputOnce: { about: string; mark: { start: number; seq: number }; greet: { start: number; in: number }; is: string }[];
  inputCut: { lines: string[]; first: { greet: { in: number }; sentHex: string }; holder: { in: number; pipe: string }; second: { greet: { in: number }; sentHex: string }; pipe: string };
};
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const text = (s: string) => new TextEncoder().encode(s);

/** Хозяин по договору: хранилище переживает Host. Запись разговора несёт источник «кусок.номер» — по нему она не пишется второй раз. */
function owner(units: Unit[]) {
  const store: { records: string[]; exits: number; cursor?: HoldCursor } = { records: [], exits: 0 };
  return {
    store,
    /** одно соединение: возвращает решения по кускам, первое подтверждение и последнее */
    run(run: Run) {
      const cur = holdAdopt(store.cursor, run.greet);
      if (cur === "lost") throw new Error("lost");
      store.cursor = cur;
      const acks: number[] = [];
      const take = holdReader(run.greet.acked);
      const takes: string[] = [];
      for (const seq of run.sent) {
        const t = take(seq, cur.seen);
        takes.push(t);
        // хозяин помнил больше, чем подтверждено: подтверждает, как только дошёл повтор последнего обработанного куска
        if (t === "skip" && seq === cur.seen && cur.seen > run.greet.acked) acks.push(seq);
        if (t !== "take") continue;
        const all = Array.from({ length: units[seq - 1]!.records }, (_, i) => `${seq}.${i}`);
        const limit = run.stop?.at === seq ? run.stop.written! : all.length;
        for (const r of all.slice(0, limit)) if (!store.records.includes(r)) store.records.push(r);
        if (run.stop?.at === seq) break; // упал посреди куска: курсор не сдвинут
        cur.seen = seq; // «обработан»: всё, что кусок породил, и его номер записаны
        if (run.stop?.after === seq) break; // упал до подтверждения
        acks.push(seq);
      }
      let exitTake: string | undefined;
      if (run.exit !== undefined) {
        exitTake = take(run.exit, cur.seen);
        // выход — такая же единица: сохранить один раз; повтор уже сохранённого — только подтвердить
        if (exitTake === "take") {
          store.exits++;
          cur.seen = run.exit;
          if (!run.stop?.afterExit) acks.push(run.exit);
        } else if (exitTake === "skip" && run.exit === cur.seen && cur.seen > run.greet.acked) acks.push(run.exit);
      }
      return { takes, acks, exitTake };
    },
  };
}

describe("договор машины", () => {
  it("эталон каждой структуры проходит схему без потерь; у каждой структуры эталон есть", () => {
    for (const [name, schema] of Object.entries(GO.structs)) {
      expect(golden.structs[name]?.length, name).toBeGreaterThan(0);
      for (const sample of golden.structs[name]!) expect(schema.parse(sample), name).toEqual(sample);
    }
  });

  it("вход соединения описан один раз: кадр hello берёт схему договора машины; без версии конверта — не по схеме", () => {
    const h = golden.structs.Hello![1] as Record<string, unknown>;
    expect(hello.payload).toBe(GO.structs.Hello);
    expect(hello.payload.parse(h)).toEqual(h);
    expect(hello.payload.safeParse({ ...h, proto: 2.5 }).success).toBe(false);
    expect(hello.payload.safeParse({ ...h, proto: undefined }).success).toBe(false);
  });

  it("схема есть только у кадра, который сверяют: вход, снимок и строка от Host, картина у страницы; кадры посредника сверяет его канал перед отправкой; «изменилось» — вид из таблицы CHANGED", () => {
    const checked = contract.all().filter((d) => d.kind === "frame" && "payload" in d).map((d) => d.name).sort();
    expect(checked).toEqual(["changed", "hello", "machine.hello", "proxy.called", "proxy.probe", "proxy.seat", "roster", "roster.delta", "session.state"]);
  });

  it("кадры держателя: буква — из договора по смыслу кадра, байты — эталона; поток режется на те же кадры при любой нарезке", () => {
    const data = (f: GoldenFrame) => (f.json ? text(JSON.stringify(f.json)) : f.seq !== undefined ? holdUnit(f.seq, text(f.text ?? "")) : text(f.text ?? ""));
    for (const f of golden.frames) expect(hex(holdFrame(HOLD.frames[f.kind], data(f))), f.name).toBe(f.hex);
    expect(new Set(golden.frames.map((f) => f.kind))).toEqual(new Set(Object.keys(HOLD.frames)));
    const stream = Buffer.from(golden.frames.map((f) => f.hex).join(""), "hex");
    for (const step of [1, 3, 7, stream.length]) {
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
    expect(HOLD.lineMax).toBe(2 * HOLD.unitMax);
    expect(HOLD.lineMax).toBeLessThanOrEqual(HOLD.bufferMax);
    expect(Math.min(HOLD.bufferMax, HOLD.inputMax)).toBeGreaterThanOrEqual(HOLD.frameMax);
  });

  it("Host упал после обработки куска до подтверждения: новый Host не дублирует записи и не застревает на служебном куске", () => {
    const { units, afterSave: c } = golden.crash;
    const o = owner(units);
    o.run(c.first);
    // до держателя дошло подтверждение только по ackSent: с него он и здоровается с новым хозяином
    expect(c.second.greet.acked).toBe(c.first.ackSent);
    expect(o.store.cursor!.seen).toBe(c.first.stop!.after);
    const second = o.run(c.second);
    expect(second.takes).toEqual(c.second.takes);
    expect([second.acks[0], second.acks.at(-1)]).toEqual([c.second.ackFirst, c.second.ack]);
    expect(o.store.records.length).toBe(c.records);
    expect(o.store.records).toEqual(units.flatMap((u) => Array.from({ length: u.records }, (_, i) => `${u.seq}.${i}`)));
  });

  it("то же без новых кусков: подтверждение уходит с повтором последнего обработанного куска, выход принят и подтверждён своим номером", () => {
    const { units, afterSaveIdle: c } = golden.crash;
    const o = owner(units);
    o.run(c.first);
    const second = o.run(c.second);
    expect(second.takes).toEqual(c.second.takes);
    expect(second.acks[0]).toBe(c.second.ackFirst);
    expect([second.exitTake, second.acks.at(-1)]).toEqual([c.second.exitTake, c.second.ack]);
    expect(o.store.records.length).toBe(c.records);
  });

  it("Host сохранил выход и упал до подтверждения: повтор выхода не обрабатывается второй раз, но подтверждается — держатель может уйти", () => {
    const { units, exitSaved: c } = golden.crash;
    const o = owner(units);
    expect(o.run(c.first).acks.at(-1)).toBe(c.first.ackSent);
    expect([o.store.cursor!.seen, o.store.exits]).toEqual([c.first.exit, 1]);
    const second = o.run(c.second);
    expect([second.exitTake, second.acks]).toEqual([c.second.exitTake, [c.second.ack]]);
    expect([o.store.exits, o.store.records.length]).toEqual([c.exits, c.records]);
  });

  it("Host упал посреди куска: кусок приходит снова, записанное не повторяется, недописанное дописывается", () => {
    const { units, midUnit: c } = golden.crash;
    const o = owner(units);
    o.run(c.first);
    expect([o.store.cursor!.seen, o.store.records.length]).toEqual([c.first.stop!.at! - 1, 1 + c.first.stop!.written!]);
    const second = o.run(c.second);
    expect(second.takes).toEqual(c.second.takes);
    expect(second.acks.at(-1)).toBe(c.second.ack);
    expect(o.store.records.length).toBe(c.records);
    expect(new Set(o.store.records).size).toBe(c.records);
  });

  it("обрыв посреди кадра ввода: в трубе процесса только целые строки, новый хозяин досылает с номера из приветствия — каждая строка ровно один раз", () => {
    const c = golden.inputCut;
    // держатель по договору: принимает только целый кадр и только следующий номер; принятое идёт в трубу
    const holder = { in: 0, pipe: "" };
    const connect = (sentHex: string) => {
      const feed = holdFrames((type, data) => {
        expect(type).toBe(HOLD.frames.input);
        const u = parseHoldUnit(data);
        expect(u.seq).toBe(holder.in + 1);
        holder.in = u.seq;
        holder.pipe += new TextDecoder().decode(u.bytes);
      });
      expect(sentHex.length % 2, "эталон — целые байты: Go нечётную строку не разберёт").toBe(0);
      feed(Buffer.from(sentHex, "hex"));
    };
    connect(c.first.sentHex);
    expect(holder).toEqual(c.holder);
    expect(c.second.greet.in).toBe(holder.in);
    // новый хозяин шлёт строки с номера in + 1 — ровно то, что в эталоне
    const resend = c.lines.slice(holder.in).map((l, i) => hex(holdFrame(HOLD.frames.input, holdUnit(holder.in + 1 + i, text(l))))).join("");
    expect(resend).toBe(c.second.sentHex);
    connect(c.second.sentHex);
    expect(holder.pipe).toBe(c.pipe);
    expect(holder.pipe).toBe(c.lines.join(""));
  });

  it("строка ввода, отмеченная перед отправкой: не принята — слать, принята — не повторять, держатель другой — исход неизвестен", () => {
    for (const c of golden.inputOnce) expect(holdSent(c.mark, c.greet), c.about).toBe(c.is);
    expect(new Set(golden.inputOnce.map((c) => c.is))).toEqual(new Set(["send", "sent", "unknown"]));
  });

  it("курсор: другой держатель — счёт с начала; держатель подтвердил больше, чем помнит хозяин, — lost; пропуск номера — gap", () => {
    expect(holdAdopt({ start: 1, seen: 9 }, { start: 2, acked: 0 })).toEqual({ start: 2, seen: 0 });
    expect(holdAdopt(undefined, { start: 2, acked: 0 })).toEqual({ start: 2, seen: 0 });
    expect(holdAdopt(undefined, { start: 2, acked: 4 })).toBe("lost");
    expect(holdAdopt({ start: 1, seen: 9 }, { start: 2, acked: 4 })).toBe("lost");
    expect(holdAdopt({ start: 2, seen: 3 }, { start: 2, acked: 4 })).toBe("lost");
    expect(holdAdopt({ start: 2, seen: 4 }, { start: 2, acked: 3 })).toEqual({ start: 2, seen: 4 });
    const take = holdReader(4);
    expect([take(5, 4), take(7, 5)]).toEqual(["take", "gap"]);
  });

  it("номер сессии: s-<uuid>, каждый раз новый; запись о процессе принимает только его, host и proxy", () => {
    const a = newSerial();
    expect(Serial.safeParse(a).success).toBe(true);
    expect(newSerial()).not.toBe(a);
    for (const bad of ["site@laptop", "s-1", "host"]) expect(Serial.safeParse(bad).success).toBe(false);
    const rec = golden.structs.ProcRecord![0] as Record<string, unknown>;
    for (const id of [a, "host", "proxy"]) expect(GO.structs.ProcRecord.safeParse({ ...rec, id }).success, id).toBe(true);
    expect(GO.structs.ProcRecord.safeParse({ ...rec, id: "site@laptop" }).success).toBe(false);
  });
});

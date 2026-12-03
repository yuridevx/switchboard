// Эталоны поддельного держателя v2: тест говорит с ним кадрами как хозяин, без ядра Host. Байты его кадров — эталонные (frames),
// сценарии обрыва хозяина (crash), обрыва кадра ввода (inputCut) и номера ввода (inputOnce) — из protocol/golden/wire.json.
// чьё: договор protocol/src/wire.ts, комментарий «Держатель».
import { readFileSync } from "node:fs";
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { HOLD, holdFrame, holdFrames, holdSent, holdUnit, parseHoldUnit } from "@sb/protocol";
import { FakeHeld, type HeldBy } from "../stand/held.ts";
import { signal, until } from "../stand/signal.ts";

const golden = JSON.parse(readFileSync(new URL("../../protocol/golden/wire.json", import.meta.url), "utf8"));
const F = HOLD.frames;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const START = 1796300000000;

/** Процесс под держателем: помнит строки ввода, вывод пишет тест. */
class Proc extends FakeHeld {
  got: string[] = [];
  protected line(x: unknown): void {
    this.got.push(JSON.stringify(x) + "\n");
    signal();
  }
  say(textLine: string): void {
    this.write(JSON.parse(textLine));
  }
}

type Got = { type: string; data: Uint8Array; hex: string };
/** Хозяин стенда: соединение и кадры держателя по порядку. */
class Owner {
  frames: Got[] = [];
  closed = false;
  sock: net.Socket;
  constructor(port: number) {
    this.sock = net.connect(port, "127.0.0.1");
    this.sock.on("error", () => {});
    this.sock.on("data", holdFrames((type, data) => (this.frames.push({ type, data: Uint8Array.from(data), hex: hex(holdFrame(type, data)) }), signal())));
    this.sock.on("close", () => ((this.closed = true), signal()));
  }
  key(key: string, proto: number = HOLD.proto): this {
    this.sock.write(holdFrame(F.key, new TextEncoder().encode(JSON.stringify({ proto, key }))));
    return this;
  }
  /** Приветствие держателя. */
  async greet(): Promise<{ proto: number; pid: number; start: number; acked: number; in: number }> {
    const f = await until(() => this.frames.find((x) => x.type === F.greet || x.type === F.refuse), "приветствие держателя");
    if (f.type !== F.greet) throw new Error(`держатель отказал: ${Buffer.from(f.data).toString()}`);
    return JSON.parse(Buffer.from(f.data).toString("utf8"));
  }
  /** Номера единиц вывода по порядку приёма: куски и выход. */
  seqs(): number[] {
    return this.frames.flatMap((f) => (f.type === F.output ? [parseHoldUnit(f.data).seq] : f.type === F.exit ? [JSON.parse(Buffer.from(f.data).toString()).seq as number] : []));
  }
  texts(): string {
    return this.frames.filter((f) => f.type === F.output).map((f) => Buffer.from(parseHoldUnit(f.data).bytes).toString("utf8")).join("");
  }
  refusal(): Promise<string> {
    return until(() => this.frames.find((x) => x.type === F.refuse), "отказ держателя").then((f) => Buffer.from(f.data).toString("utf8"));
  }
  ack(seq: number): void {
    this.sock.write(holdFrame(F.ack, holdUnit(seq)));
  }
  input(seq: number, line: string): void {
    this.sock.write(holdFrame(F.input, holdUnit(seq, new TextEncoder().encode(line))));
  }
  /** Хозяин упал: соединение снято; возврат — когда держатель это увидел. */
  async drop(p: Proc): Promise<void> {
    this.sock.destroy();
    await until(() => p.sock === null, "держатель увидел обрыв хозяина");
  }
}

describe("поддельный держатель v2 говорит по договору", () => {
  let by: HeldBy & { left: FakeHeld[] };
  let procs: Proc[] = [];
  const held = async (o: { pid?: number; key?: string } = {}): Promise<Proc> => {
    by = { ops: [], left: [], gone: (p) => (by.left.push(p), signal()), v2: true, boot: "3e1f0c5a-boot", start: () => START };
    const p = await new Proc(by, "s-6f1c2a9e-0b7d-4c3a-9e2f-5d8a1b4c7e90", o.pid ?? 4101, { key: o.key ?? "6b6579" }).listen();
    procs.push(p);
    return p;
  };
  afterEach(async () => {
    for (const p of procs.splice(0)) await p.close();
  });
  const frame = (name: string): string => golden.frames.find((f: { name: string }) => f.name === name).hex;

  it("байты кадров — эталонные: приветствие, кусок вывода, выход, отказ; эталонные кадры хозяина он понимает", async () => {
    const p = await held();
    expect(p.file).toMatchObject({ proto: HOLD.proto, owner: "host", pid: 4101, start: START, boot: "3e1f0c5a-boot", key: "6b6579", programs: [] });
    const o = new Owner(p.port);
    o.sock.write(Buffer.from(frame("key"), "hex"));
    expect(await o.greet()).toEqual(golden.frames.find((f: { name: string }) => f.name === "greet").json);
    expect(o.frames[0]!.hex).toBe(frame("greet"));
    o.sock.write(Buffer.from(frame("input"), "hex"));
    await until(() => p.got.length === 1, "строка ввода у процесса");
    expect(p.got).toEqual(['{"type":"user"}\n']);
    for (const u of golden.crash.units) p.say(u.text);
    await until(() => o.seqs().length === 4, "четыре куска");
    expect(o.frames[1]!.hex).toBe(frame("output"));
    o.sock.write(Buffer.from(frame("ack"), "hex"));
    o.sock.write(Buffer.from(frame("close"), "hex"));
    await until(() => o.seqs().length === 5, "выход");
    expect(o.frames.at(-1)!.hex).toBe(frame("exit"));
    expect(by.ops.map((x) => x.op)).toEqual(["attach", "close_input"]);
    // выход подтверждён — держателя больше нет
    expect(by.left).toEqual([]);
    o.ack(5);
    await until(() => by.left.length === 1 && o.closed, "держатель ушёл после подтверждения выхода");
    // «убей» и отказ: номер ввода не следующий
    const q = await held();
    const o2 = new Owner(q.port).key(q.key);
    await o2.greet();
    o2.input(2, "мимо\n");
    expect(await o2.refusal()).toBe("bad_seq");
    expect(o2.frames.at(-1)!.hex).toBe(frame("refuse"));
    const o3 = new Owner(q.port).key(q.key);
    expect((await o3.greet()).in).toBe(0);
    o3.sock.write(Buffer.from(frame("kill"), "hex"));
    await until(() => o3.seqs().length === 1, "выход после «убей»");
    expect(JSON.parse(Buffer.from(o3.frames.at(-1)!.data).toString())).toMatchObject({ seq: 1, code: null, signal: "SIGKILL", left: 0 });
  });

  it("чужой ключ — bad_key, чужой номер протокола — proto; подтверждение того, чего хозяину не отдавали, — bad_seq", async () => {
    const p = await held();
    expect(await new Owner(p.port).key("00").refusal()).toBe("bad_key");
    expect(await new Owner(p.port).key(p.key, HOLD.proto - 1).refusal()).toBe("proto");
    const o = new Owner(p.port).key(p.key);
    await o.greet();
    o.ack(1);
    expect(await o.refusal()).toBe("bad_seq");
    expect(by.ops.filter((x) => x.op === "attach").length).toBe(1);
  });

  for (const name of ["afterSave", "afterSaveIdle", "midUnit", "exitSaved"] as const) {
    it(`обрыв хозяина, сценарий ${name}: новому хозяину — приветствие с подтверждённым и заново всё после него`, async () => {
      const c = golden.crash[name];
      const text = (seq: number): string => golden.crash.units[seq - 1].text;
      const p = await held();
      const first = new Owner(p.port).key(p.key);
      expect((await first.greet()).acked).toBe(c.first.greet.acked);
      for (const seq of c.first.sent) p.say(text(seq));
      if (c.first.exit) p.exit(0);
      const firstUnits = [...c.first.sent, ...(c.first.exit ? [c.first.exit] : [])];
      await until(() => first.seqs().length === firstUnits.length, "прежний хозяин получил свои единицы");
      expect(first.seqs()).toEqual(firstUnits);
      first.ack(c.first.ackSent);
      // барьер: кадр, на который держатель отвечает отказом, — подтверждение перед ним он уже взял
      first.ack(1e9);
      expect(await first.refusal()).toBe("bad_seq");
      await first.drop(p);
      const second = new Owner(p.port).key(p.key);
      expect(await second.greet()).toMatchObject({ acked: c.second.greet.acked, start: START });
      // чего прежний хозяин не видел, процесс пишет уже при новом
      for (const seq of c.second.sent) if (seq > c.first.sent.at(-1)) p.say(text(seq));
      if (c.second.exit && !c.first.exit) p.exit(0);
      const secondUnits = [...c.second.sent, ...(c.second.exit ? [c.second.exit] : [])];
      await until(() => second.seqs().length === secondUnits.length, "новый хозяин получил единицы после подтверждённого");
      expect(second.seqs()).toEqual(secondUnits);
      expect(second.texts()).toBe(c.second.sent.map(text).join(""));
      second.ack(c.second.ack);
      if (c.second.exit) {
        await until(() => by.left.length === 1, "держатель ушёл после подтверждения выхода");
        return;
      }
      second.ack(1e9);
      await second.refusal();
      await second.drop(p);
      expect((await new Owner(p.port).key(p.key).greet()).acked).toBe(c.second.ack);
      expect(p.buffered).toBe(0);
    });
  }

  it("кадр ввода оборван посреди: у процесса только целая строка, приветствие называет её номер, досылка — обе строки по разу", async () => {
    const c = golden.inputCut;
    const p = await held();
    const first = new Owner(p.port).key(p.key);
    expect((await first.greet()).in).toBe(c.first.greet.in);
    first.sock.write(Buffer.from(c.first.sentHex, "hex"));
    await until(() => p.got.length === 1, "первая строка у процесса");
    await first.drop(p);
    expect(p.got.join("")).toBe(c.holder.pipe);
    const second = new Owner(p.port).key(p.key);
    expect((await second.greet()).in).toBe(c.holder.in);
    second.sock.write(Buffer.from(c.second.sentHex, "hex"));
    await until(() => p.got.length === 2, "вторая строка у процесса");
    expect(p.got.join("")).toBe(c.pipe);
    expect(p.got).toEqual(c.lines);
  });

  it("строка ввода уходит один раз: по приветствию хозяин судит о своей отметке — слать, принята или исход неизвестен", async () => {
    const p = await held();
    let o = new Owner(p.port).key(p.key);
    let greet = await o.greet();
    for (const c of golden.inputOnce) {
      if (c.mark.start !== c.greet.start) {
        // держатель другой: старт в его приветствии другой
        by.start = () => START + 1;
        const other = await new Proc(by, "s-00000000-0000-4000-8000-000000000002", 4102).listen();
        procs.push(other);
        const g = await new Owner(other.port).key(other.key).greet();
        expect([g.start, g.in, holdSent({ start: START, seq: c.mark.seq }, g)], c.about).toEqual([START + 1, c.greet.in, c.is]);
        continue;
      }
      for (let seq = greet.in + 1; seq <= c.greet.in; seq++) o.input(seq, JSON.stringify({ n: seq }) + "\n");
      await until(() => p.got.length === c.greet.in, `у процесса ${c.greet.in} строк`);
      await o.drop(p);
      o = new Owner(p.port).key(p.key);
      greet = await o.greet();
      expect([greet.in, holdSent(c.mark, greet)], c.about).toEqual([c.greet.in, c.is]);
    }
  });

  it("прежний и новый держатели рядом: каждый говорит своим протоколом, запись прежнего — без proto", async () => {
    const p = await held();
    const old = await new Proc({ ...by, v2: false }, "site@laptop", 4200).listen();
    procs.push(old);
    expect(old.file).toEqual({ id: "site@laptop", owner: "host", pid: 4200, port: old.port, key: old.key });
    expect("proto" in old.file).toBe(false);
    // хозяин v2 прежнему держателю не свой: его ключ — JSON, прежний ждёт строку ключа
    expect(await new Owner(old.port).key(old.key).refusal()).toBe("bad_key");
    expect((await new Owner(p.port).key(p.key).greet()).proto).toBe(HOLD.proto);
  });
});

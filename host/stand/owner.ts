// Хозяин стенда: говорит с поддельным держателем кадрами договора (protocol/src/wire.ts), как Host, — для эталонов самого держателя и
// рычагов стенда, без ядра Host.
import net from "node:net";
import { HOLD, holdFrame, holdFrames, holdUnit, parseHoldUnit } from "@sb/protocol";
import type { FakeHeld } from "./held.ts";
import { signal, until } from "./signal.ts";

const F = HOLD.frames;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

type Got = { type: string; data: Uint8Array; hex: string };
/** Хозяин стенда: соединение и кадры держателя по порядку. */
export class Owner {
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
  async drop(p: FakeHeld): Promise<void> {
    this.sock.destroy();
    await until(() => p.sock === null, "держатель увидел обрыв хозяина");
  }
}

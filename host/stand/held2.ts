// Провод поддельного держателя по договору v2 (protocol/src/wire.ts, комментарий «Держатель»): кадры и их разбор — только функциями
// договора. Приветствие {proto, pid, start, acked, in}; вывод — целая строка с номером, новому хозяину заново всё после подтверждённого;
// подтверждение накопительное и освобождает буфер; ввод — только следующим номером; выход — последняя нумерованная единица, держатель
// уходит после её подтверждения. Пределы буфера и очереди ввода подделка не ведёт: её процесс ввод читает всегда.
import net from "node:net";
import { HOLD, HOLD_WORDS, HoldKey, holdFrame, holdFrames, holdUnit, parseHoldUnit, type HoldExit, type HoldGreet, type ProcRecord } from "@sb/protocol";
import type { ExitInfo, FakeHeld, HeldBy, HeldWire } from "./held.ts";
import { signal } from "./signal.ts";

const F = HOLD.frames;
const text = (s: string) => new TextEncoder().encode(s);

export class Held2 implements HeldWire {
  /** неподтверждённые куски: первый — номер acked + 1, последний — last */
  private units: Buffer[] = [];
  /** последняя единица вывода, которую хозяин подтвердил */
  acked = 0;
  /** последняя строка вывода процесса */
  last = 0;
  /** рычаг «обрыв»: старшее подтверждение оборванного хозяина, которого держатель не услышал, — тот сохранил всё по этот номер */
  missed = 0;
  /** номер последней принятой строки ввода */
  in = 0;
  private exitInfo: HoldExit | null = null;
  /** следующая единица нынешнему хозяину */
  private next = 1;
  private p: FakeHeld;
  private boot: string;
  readonly start: number;

  constructor(p: FakeHeld, k: HeldBy) {
    this.p = p;
    this.boot = k.boot;
    this.start = k.start();
  }

  get buffered(): number {
    return this.units.reduce((n, b) => n + b.length, 0);
  }

  /** Запись о процессе по договору. */
  get file(): ProcRecord {
    const p = this.p;
    return { id: p.serial, owner: "host", proto: HOLD.proto, holder: p.pid + 100_000, pid: p.pid, start: this.start, boot: this.boot, port: p.port, key: p.key, programs: (p.program ? [{ ...p.program, path: p.command }] : []) as never };
  }

  private refuse(sock: net.Socket, word: keyof typeof HOLD_WORDS): void {
    sock.end(holdFrame(F.refuse, text(word)));
  }

  accept(sock: net.Socket): void {
    const p = this.p;
    sock.on("error", () => {});
    let authed = false;
    const take = holdFrames((t, data) => {
      if (!authed) {
        let key: { proto: number; key: string } | undefined;
        try {
          key = t === F.key ? HoldKey.parse(JSON.parse(Buffer.from(data).toString("utf8"))) : undefined;
        } catch {
          key = undefined;
        }
        if (!key) return this.refuse(sock, "bad_key");
        if (key.proto !== HOLD.proto) return this.refuse(sock, "proto");
        if (key.key !== p.key) return this.refuse(sock, "bad_key");
        authed = true;
        // новый хозяин вытесняет прежнего и получает заново всё после подтверждённого
        p.attached(sock, { acked: this.acked, in: this.in });
        const greet: HoldGreet = { proto: HOLD.proto, pid: p.pid, start: this.start, acked: this.acked, in: this.in };
        sock.write(holdFrame(F.greet, text(JSON.stringify(greet))));
        this.next = this.acked + 1;
        this.send();
        return;
      }
      // кадр вытесненного или оборванного хозяина не применяется
      if (!p.hears(sock)) {
        if (t === F.ack) this.missed = Math.max(this.missed, parseHoldUnit(data).seq);
        return;
      }
      if (t === F.input) {
        const u = parseHoldUnit(data);
        if (u.seq !== this.in + 1) return this.refuse(sock, "bad_seq");
        this.in = u.seq;
        p.input(u.bytes);
      } else if (t === F.ack) {
        const { seq } = parseHoldUnit(data);
        // подтвердить можно только то, что этому хозяину отдано
        if (seq >= this.next) return this.refuse(sock, "bad_seq");
        const n = Math.min(seq, this.last) - this.acked;
        if (n > 0) (this.units.splice(0, n), (this.acked += n));
        signal(); // подтверждение дошло
        if (this.exitInfo && seq === this.exitInfo.seq) {
          sock.end();
          p.left();
        }
      } else if (t === F.close) p.closeInput();
      else if (t === F.kill) p.kill();
    });
    sock.on("data", (chunk: Buffer) => {
      try {
        take(chunk);
      } catch {
        sock.destroy(); // кадр больше предела
      }
    });
    sock.on("close", () => {
      if (p.sock === sock) p.sock = null;
      signal(); // хозяин ушёл: держатель это увидел
    });
  }

  /** Отдать хозяину всё, чего он ещё не получил: куски по порядку, за ними выход. */
  private send(): void {
    const sock = this.p.sock;
    if (!sock || sock.destroyed) return;
    for (; this.next <= this.last; this.next++) {
      sock.write(holdFrame(F.output, holdUnit(this.next, this.units[this.next - this.acked - 1]!)));
      this.p.gave(this.next);
    }
    if (this.exitInfo && this.next === this.exitInfo.seq) {
      sock.write(holdFrame(F.exit, text(JSON.stringify(this.exitInfo))));
      this.p.gave(this.next++);
    }
  }

  write(b: Buffer): void {
    this.units.push(b);
    this.last++;
    this.send();
  }

  /** рычаг теста: столько процессов держатель назовёт оставшимися в группе ОС после снятия */
  left = 0;

  exit(x: ExitInfo): void {
    this.exitInfo = { seq: this.last + 1, code: x.code, signal: x.signal, stderr: x.stderr, ...(x.os_stop ? { os_stop: true } : {}), left: this.left };
    this.send();
  }
}

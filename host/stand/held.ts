// Транспорт поддельного процесса у держателя: свой TCP на 127.0.0.1 с протоколом держателя (кадры), ввод строками, вывод, выход.
// Процесс живёт, пока его не убили: без Host копит вывод и выход и отдаёт их следующему подключению. Что процесс говорит —
// у наследника: поддельный claude (holders.ts) или поддельный agy (agy.ts). Каким протоколом говорит держатель — его провод: прежним
// (Held1, здесь) или по договору v2 (held2.ts); процессу всё равно.
import { randomBytes } from "node:crypto";
import net from "node:net";
import { frame, frames } from "../src/core/holders.ts";
import type { HoldFile } from "../src/core/holders.ts";
import { Held2 } from "./held2.ts";
import { signal } from "./signal.ts";
import { lineReader } from "./wire.ts";

/** Держатели глазами процесса: журнал кадров Host и уход процесса из списка; v2 — новые держатели говорят по договору v2; boot и start —
 *  метка загрузки и время старта держателя для его записи о процессе. */
export type HeldBy = { ops: Array<Record<string, unknown>>; gone(p: FakeHeld): void; v2?: boolean; boot?: string; start?(): number };
export type ExitInfo = { code: number | null; signal: string | null; stderr: string; os_stop?: boolean };
/** Провод держателя: протокол между хозяином и процессом. */
export interface HeldWire {
  /** подключение хозяина */
  accept(sock: net.Socket): void;
  /** строка вывода процесса */
  write(b: Buffer): void;
  /** процесс вышел */
  exit(x: ExitInfo): void;
  /** байт вывода, которые держатель ещё хранит */
  readonly buffered: number;
  /** запись держателя о процессе */
  readonly file: HoldFile;
}

export abstract class FakeHeld {
  readonly id: string;
  readonly pid: number;
  readonly command: string;
  readonly args: string[];
  readonly cwd?: string;
  readonly env: Record<string, string | undefined>;
  alive = true;
  /** закрытие ввода не завершает процесс: выйдет только от kill */
  noClose = false;
  /** и kill не завершает процесс: держатель не отвечает */
  noKill = false;
  /** нынешний хозяин */
  sock: net.Socket | null = null;
  protected holders: HeldBy;
  readonly key: string;
  port = 0;
  readonly wire: HeldWire;
  private server: net.Server | null = null;
  private lines = lineReader((x) => this.line(x));

  constructor(k: HeldBy, id: string, pid: number, o: { command?: string; args?: string[]; cwd?: string; env?: Record<string, string | undefined>; key?: string; v2?: boolean } = {}) {
    this.holders = k;
    this.id = id;
    this.pid = pid;
    this.command = o.command ?? "claude";
    this.args = o.args ?? [];
    this.cwd = o.cwd;
    this.env = o.env ?? {};
    this.key = o.key ?? randomBytes(16).toString("hex");
    this.wire = (o.v2 ?? k.v2) ? new Held2(this, k) : new Held1(this);
  }

  /** Строка ввода процесса — JSON. */
  protected abstract line(x: any): void;

  get buffered(): number {
    return this.wire.buffered;
  }

  /** Держатель процесса: порт от ОС. */
  async listen(): Promise<this> {
    this.server = net.createServer((sock) => this.wire.accept(sock));
    await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this;
  }

  get file(): HoldFile {
    return this.wire.file;
  }

  /* ===== что провод держателя делает с процессом ===== */

  /** Хозяин подключился: прежний вытеснен. */
  attached(sock: net.Socket, about: Record<string, unknown>): void {
    if (this.sock && this.sock !== sock && !this.sock.destroyed) this.sock.destroy();
    this.sock = sock;
    this.holders.ops.push({ op: "attach", id: this.id, ...about });
    signal();
  }

  /** Байты ввода процессу: строки JSON. */
  input(data: Uint8Array): void {
    this.lines(Buffer.from(data));
  }

  /** Ввод закрыт — процесс выходит сам с кодом 0. */
  closeInput(): void {
    this.holders.ops.push({ op: "close_input", id: this.id });
    signal();
    if (!this.noClose) this.exit(0);
  }

  kill(): void {
    this.holders.ops.push({ op: "kill", id: this.id });
    signal();
    if (!this.noKill) this.exit(null, "", "SIGKILL");
  }

  /** Выход отдан хозяину: держателя больше нет. */
  left(): void {
    this.holders.gone(this);
    this.server?.close();
  }

  /* ===== процесс ===== */

  /** Строка вывода процесса: Host подключён — сразу, нет — копится. */
  protected write(x: unknown): void {
    if (!this.alive) return;
    this.wire.write(Buffer.from(JSON.stringify(x) + "\n"));
  }

  /** Процесс вышел: держатель отдаёт остаток вывода и выход; Host нет — хранит выход до подключения. */
  exit(code: number | null = 1, stderr = "", signal: string | null = null, os_stop?: boolean): void {
    if (!this.alive) return;
    this.alive = false;
    this.wire.exit({ code, signal, stderr, ...(os_stop ? { os_stop } : {}) });
  }

  async close(): Promise<void> {
    this.sock?.destroy();
    if (this.server) await new Promise<void>((r) => this.server!.close(() => r()));
  }
}

/** Провод прежнего протокола: ключ строкой, hello {pid, buffered}, вывод без номеров, выход — последним кадром. */
class Held1 implements HeldWire {
  private out: Buffer[] = [];
  /** выход, ещё не отданный Host */
  private exitInfo: ExitInfo | null = null;
  private p: FakeHeld;

  constructor(p: FakeHeld) {
    this.p = p;
  }

  get buffered(): number {
    return this.out.reduce((n, b) => n + b.length, 0);
  }

  get file(): HoldFile {
    return { id: this.p.id, owner: "host", pid: this.p.pid, port: this.p.port, key: this.p.key };
  }

  /** Подключение Host: ключ → hello, накопленное, затем живой поток; вышел — выход сразу. */
  accept(sock: net.Socket): void {
    const p = this.p;
    sock.on("error", () => {});
    let authed = false;
    sock.on(
      "data",
      frames((t, data) => {
        if (!authed) {
          if (t !== "a" || data.toString("utf8") !== p.key) {
            sock.end(frame("e", "bad_key"));
            return;
          }
          authed = true;
          // новый хозяин вытесняет прежнего
          p.attached(sock, { buffered: this.buffered });
          sock.write(frame("h", JSON.stringify({ pid: p.pid, buffered: this.buffered })));
          for (const b of this.out.splice(0)) sock.write(frame("o", b));
          if (this.exitInfo) this.deliverExit();
          return;
        }
        if (t === "i") p.input(data);
        else if (t === "c") p.closeInput();
        else if (t === "k") p.kill();
      }),
    );
    sock.on("close", () => {
      if (p.sock === sock) p.sock = null;
    });
  }

  private deliverExit(): void {
    const sock = this.p.sock;
    if (!sock || sock.destroyed || !this.exitInfo) return;
    sock.end(frame("x", JSON.stringify(this.exitInfo)));
    this.exitInfo = null;
    this.p.left();
  }

  write(b: Buffer): void {
    const sock = this.p.sock;
    if (sock && !sock.destroyed) sock.write(frame("o", b));
    else this.out.push(b);
  }

  exit(x: ExitInfo): void {
    this.exitInfo = x;
    this.deliverExit();
  }
}

// Транспорт поддельного процесса у держателя: свой TCP на 127.0.0.1 с протоколом держателя (кадры), ввод строками, вывод, выход.
// Процесс живёт, пока его не убили: без Host копит вывод и выход и отдаёт их следующему подключению. Что процесс говорит —
// у наследника: поддельный claude (holders.ts) или поддельный agy (agy.ts).
import { randomBytes } from "node:crypto";
import net from "node:net";
import { frame, frames } from "../src/core/holders.ts";
import type { HoldFile } from "../src/core/holders.ts";
import { signal } from "./signal.ts";
import { lineReader } from "./wire.ts";

/** Держатели глазами процесса: журнал кадров Host и уход процесса из списка. */
export type HeldBy = { ops: Array<Record<string, unknown>>; gone(p: FakeHeld): void };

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
  sock: net.Socket | null = null;
  private out: Buffer[] = [];
  protected holders: HeldBy;
  readonly key = randomBytes(16).toString("hex");
  port = 0;
  private server: net.Server | null = null;
  /** выход, ещё не отданный Host */
  private exitInfo: { code: number | null; signal: string | null; stderr: string; os_stop?: boolean } | null = null;

  constructor(k: HeldBy, id: string, pid: number, o: { command?: string; args?: string[]; cwd?: string; env?: Record<string, string | undefined> } = {}) {
    this.holders = k;
    this.id = id;
    this.pid = pid;
    this.command = o.command ?? "claude";
    this.args = o.args ?? [];
    this.cwd = o.cwd;
    this.env = o.env ?? {};
  }

  /** Строка ввода процесса — JSON. */
  protected abstract line(x: any): void;

  get buffered(): number {
    return this.out.reduce((n, b) => n + b.length, 0);
  }

  /** Держатель процесса: порт от ОС. */
  async listen(): Promise<this> {
    this.server = net.createServer((sock) => this.accept(sock));
    await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this;
  }

  get file(): HoldFile {
    return { id: this.id, owner: "host", pid: this.pid, port: this.port, key: this.key };
  }

  /** Подключение Host: ключ → hello, накопленное, затем живой поток; вышел — выход сразу. */
  private accept(sock: net.Socket): void {
    sock.on("error", () => {});
    let authed = false;
    const lines = lineReader((x) => this.line(x));
    sock.on(
      "data",
      frames((t, data) => {
        if (!authed) {
          if (t !== "a" || data.toString("utf8") !== this.key) {
            sock.end(frame("e", "bad_key"));
            return;
          }
          // новый хозяин вытесняет прежнего
          if (this.sock && !this.sock.destroyed) this.sock.destroy();
          authed = true;
          this.holders.ops.push({ op: "attach", id: this.id, buffered: this.buffered });
          signal();
          this.sock = sock;
          sock.write(frame("h", JSON.stringify({ pid: this.pid, buffered: this.buffered })));
          for (const b of this.out.splice(0)) sock.write(frame("o", b));
          if (this.exitInfo) this.deliverExit();
          return;
        }
        if (t === "i") lines(data);
        else if (t === "c") {
          this.holders.ops.push({ op: "close_input", id: this.id });
          signal();
          // ввод закрыт — процесс выходит сам с кодом 0
          if (!this.noClose) this.exit(0);
        } else if (t === "k") {
          this.holders.ops.push({ op: "kill", id: this.id });
          signal();
          if (!this.noKill) this.exit(null, "", "SIGKILL");
        }
      }),
    );
    sock.on("close", () => {
      if (this.sock === sock) this.sock = null;
    });
  }

  private deliverExit(): void {
    const sock = this.sock;
    if (!sock || sock.destroyed || !this.exitInfo) return;
    sock.end(frame("x", JSON.stringify(this.exitInfo)));
    this.exitInfo = null;
    this.holders.gone(this);
    this.server?.close();
  }

  /** Строка вывода процесса: Host подключён — сразу, нет — копится. */
  protected write(x: unknown): void {
    if (!this.alive) return;
    const b = Buffer.from(JSON.stringify(x) + "\n");
    if (this.sock && !this.sock.destroyed) this.sock.write(frame("o", b));
    else this.out.push(b);
  }

  /** Процесс вышел: держатель отдаёт остаток вывода и выход; Host нет — хранит выход до подключения. */
  exit(code: number | null = 1, stderr = "", signal: string | null = null, os_stop?: boolean): void {
    if (!this.alive) return;
    this.alive = false;
    this.exitInfo = { code, signal, stderr, ...(os_stop ? { os_stop } : {}) };
    this.deliverExit();
  }

  async close(): Promise<void> {
    this.sock?.destroy();
    if (this.server) await new Promise<void>((r) => this.server!.close(() => r()));
  }
}

// Транспорт поддельного процесса у держателя: свой TCP на 127.0.0.1 с протоколом держателя (кадры), ввод строками, вывод, выход.
// Процесс живёт, пока его не убили: без Host копит вывод и выход и отдаёт их следующему подключению. Что процесс говорит —
// у наследника: поддельный claude (holders.ts) или поддельный agy (agy.ts). Каким протоколом говорит держатель — его провод: по договору
// (held2.ts) или прежним (Held1, здесь) — тот остался рычагом эталона «запись старого держателя»: Host к такому не подключается.
// Рычаг «обрыв Host» (cut, cutAfter): держатель перестаёт слышать нынешнего хозяина — как при смерти Host. Вывод тому по-прежнему идёт:
// прежнее ядро стенда доделывает начатое на своей папке, а его подтверждения, ввод, «закрой» и «убей» до держателя не доходят.
import { randomBytes } from "node:crypto";
import net from "node:net";
import { holdFrame, holdFrames } from "@sb/protocol";
import { Held2 } from "./held2.ts";
import { signal } from "./signal.ts";
import { lineReader } from "./wire.ts";

/** Держатели глазами процесса: журнал кадров Host и уход процесса из списка; boot и start — метка загрузки и время старта держателя (по
 *  часам стенда, у каждого своё) для его записи о процессе. */
export type HeldBy = { ops: Array<Record<string, unknown>>; gone(p: FakeHeld): void; boot: string; start(): number };
// прежний протокол: те же кадры [тип][длина][данные], данные — строкой
const frame = (type: string, data: string | Uint8Array = ""): Uint8Array => holdFrame(type, typeof data === "string" ? new TextEncoder().encode(data) : data);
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
  /** запись держателя о процессе, как она лежит в procs/ */
  readonly file: Record<string, unknown>;
}

export abstract class FakeHeld {
  /** позывной сессии: по нему процесс находит тест */
  readonly id: string;
  /** id записи о процессе: постоянный номер сессии */
  readonly serial: string;
  readonly pid: number;
  readonly command: string;
  /** программа сессии, как её назвал хозяин при запуске: имя харнеса и версия */
  readonly program?: { name: string; version: string };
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
  /** рычаг «обрыв»: хозяин, которого держатель больше не слышит */
  private deaf: net.Socket | null = null;
  /** после единицы вывода с этим номером держатель перестаёт слышать хозяина */
  private cutAt = 0;
  /** кадры оборванного хозяина, которые держатель не услышал */
  unheard = 0;
  protected holders: HeldBy;
  /** ключ держателя: после обрыва — новый, прежнему хозяину он не известен */
  key: string;
  port = 0;
  readonly wire: HeldWire;
  private server: net.Server | null = null;
  /** все соединения держателя, не только хозяин: остановка закрывает каждое, а пришедшее после неё — сразу */
  private socks = new Set<net.Socket>();
  private closed = false;
  private lines = lineReader((x) => this.line(x));

  constructor(k: HeldBy, id: string, pid: number, o: { command?: string; args?: string[]; cwd?: string; env?: Record<string, string | undefined>; key?: string; serial?: string; old?: boolean; program?: { name: string; version: string } } = {}) {
    this.holders = k;
    this.id = id;
    this.serial = o.serial ?? id;
    this.pid = pid;
    this.command = o.command ?? "claude";
    this.program = o.program;
    this.args = o.args ?? [];
    this.cwd = o.cwd;
    this.env = o.env ?? {};
    this.key = o.key ?? randomBytes(16).toString("hex");
    this.wire = o.old ? new Held1(this) : new Held2(this, k);
  }

  /** Строка ввода процесса — JSON. */
  protected abstract line(x: any): void;

  get buffered(): number {
    return this.wire.buffered;
  }

  /** Держатель процесса: порт от ОС. */
  async listen(): Promise<this> {
    this.server = net.createServer((sock) => {
      if (this.closed) return void sock.destroy();
      this.socks.add(sock);
      sock.on("close", () => this.socks.delete(sock));
      this.wire.accept(sock);
    });
    await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this;
  }

  get file(): Record<string, unknown> {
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

  /** Слышит ли держатель кадр этого соединения: оно нынешнее и не оборвано рычагом. */
  hears(sock: net.Socket): boolean {
    if (this.sock !== sock) return false;
    if (this.deaf !== sock) return true;
    this.unheard++;
    signal();
    return false;
  }

  /** Единица вывода с этим номером отдана хозяину. */
  gave(n: number): void {
    if (n === this.cutAt) this.cut();
  }

  /** Рычаг «обрыв Host» с этого момента: кадры нынешнего хозяина держатель больше не слышит, и заново тот не подключится — ключ сменён
   *  (иначе прежнее ядро стенда вернулось бы и вытеснило новое). Новый хозяин берёт ключ из записи о процессе. */
  cut(): void {
    this.cutAt = 0;
    this.deaf = this.sock;
    this.key = randomBytes(16).toString("hex");
    this.holders.ops.push({ op: "cut", id: this.id });
    signal();
  }

  /** Рычаг «обрыв Host» с единицы вывода: единица n отдана хозяину — после неё его кадры не слышны. Номер — как у держателя по договору:
   *  строки вывода с 1, выход — следующий за последней; прежний держатель номеров не шлёт, счёт тот же. */
  cutAfter(n: number): void {
    this.cutAt = n;
  }

  /** Байты ввода процессу: строки JSON. */
  input(data: Uint8Array): void {
    this.lines(Buffer.from(data));
  }

  /** Ввод закрыт — процесс выходит сам с кодом 0. */
  closeInput(): void {
    this.holders.ops.push({ op: "close_input", id: this.id });
    signal();
    if (!this.noClose && !this.held()) this.exit(0);
  }

  /** Держит ли процесс своя работа: с ней он по закрытию ввода не выходит. */
  protected held(): boolean {
    return false;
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
    this.closed = true;
    for (const sock of this.socks) sock.destroy();
    if (this.server) await new Promise<void>((r) => this.server!.close(() => r()));
  }
}

/** Провод прежнего протокола: ключ строкой, hello {pid, buffered}, вывод без номеров, выход — последним кадром. */
class Held1 implements HeldWire {
  private out: Buffer[] = [];
  /** выход, ещё не отданный Host */
  private exitInfo: ExitInfo | null = null;
  /** сколько единиц вывода отдано хозяевам: номеров прежний протокол не несёт, счёт — для рычага «обрыв» */
  private given = 0;
  private p: FakeHeld;

  constructor(p: FakeHeld) {
    this.p = p;
  }

  get buffered(): number {
    return this.out.reduce((n, b) => n + b.length, 0);
  }

  /** Запись прежнего держателя: под позывным, без номера протокола. */
  get file(): Record<string, unknown> {
    return { id: this.p.id, owner: "host", pid: this.p.pid, port: this.p.port, key: this.p.key };
  }

  /** Подключение Host: ключ → hello, накопленное, затем живой поток; вышел — выход сразу. */
  accept(sock: net.Socket): void {
    const p = this.p;
    sock.on("error", () => {});
    let authed = false;
    sock.on(
      "data",
      holdFrames((t, data) => {
        if (!authed) {
          if (t !== "a" || Buffer.from(data).toString("utf8") !== p.key) {
            sock.end(frame("e", "bad_key"));
            return;
          }
          authed = true;
          // новый хозяин вытесняет прежнего
          p.attached(sock, { buffered: this.buffered });
          sock.write(frame("h", JSON.stringify({ pid: p.pid, buffered: this.buffered })));
          for (const b of this.out.splice(0)) this.give(sock, b);
          if (this.exitInfo) this.deliverExit();
          return;
        }
        if (!p.hears(sock)) return;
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
    this.p.gave(++this.given);
    this.p.left();
  }

  private give(sock: net.Socket, b: Buffer): void {
    sock.write(frame("o", b));
    this.p.gave(++this.given);
  }

  write(b: Buffer): void {
    const sock = this.p.sock;
    if (sock && !sock.destroyed) this.give(sock, b);
    else this.out.push(b);
  }

  exit(x: ExitInfo): void {
    this.exitInfo = x;
    this.deliverExit();
  }
}

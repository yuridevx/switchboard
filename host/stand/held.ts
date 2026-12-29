// Транспорт поддельного процесса у держателя: свой TCP на 127.0.0.1 с протоколом держателя (кадры), ввод строками, вывод, выход.
// Процесс живёт, пока его не убили: без Host копит вывод и выход и отдаёт их следующему подключению. Что процесс говорит —
// у наследника: поддельный claude (holders.ts) или поддельный agy (agy.ts); протокол держателя — провод (held2.ts).
// Рычаг «обрыв Host» (cut, cutAfter): держатель перестаёт слышать нынешнего хозяина — как при смерти Host. Вывод тому по-прежнему идёт:
// прежнее ядро стенда доделывает начатое на своей папке, а его подтверждения, ввод, «закрой» и «убей» до держателя не доходят.
import { randomBytes } from "node:crypto";
import net from "node:net";
import { Held2 } from "./held2.ts";
import { signal } from "./signal.ts";
import { tapedPort } from "./tape.ts";
import { lineReader } from "./wire.ts";

/** Держатели глазами процесса: журнал кадров Host и уход процесса из списка; boot и start — метка загрузки и время старта держателя (по
 *  часам стенда, у каждого своё) для его записи о процессе. */
export type HeldBy = { ops: Array<Record<string, unknown>>; gone(p: FakeHeld): void; boot: string; start(): number };
export type ExitInfo = { code: number | null; signal: string | null; stderr: string; os_stop?: boolean };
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
  /** протокол между хозяином и процессом */
  readonly wire: Held2;
  private server: net.Server | null = null;
  /** все соединения держателя, не только хозяин: остановка закрывает каждое, а пришедшее после неё — сразу */
  private socks = new Set<net.Socket>();
  private closed = false;
  private lines = lineReader((x) => this.line(x));

  constructor(k: HeldBy, id: string, pid: number, o: { command?: string; args?: string[]; cwd?: string; env?: Record<string, string | undefined>; key?: string; serial?: string; program?: { name: string; version: string } } = {}) {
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
    this.wire = new Held2(this, k);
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
    tapedPort(this, this.holders);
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

  /** Рычаг «обрыв Host» с единицы вывода: единица n отдана хозяину — после неё его кадры не слышны. Строки вывода — с 1, выход —
   *  следующий за последней. */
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

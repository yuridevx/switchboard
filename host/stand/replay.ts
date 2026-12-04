// Проигрыватель записи: процесс claude глазами настоящего SDK — шов spawnClaudeCodeProcess. Идёт по событиям записи по порядку:
// строку ввода ждёт от SDK, строку вывода отдаёт, подключение ждёт от теста. Знает одно: номер входящего управляющего запроса SDK
// придумывает сам — проигрыватель ставит его в записанный ответ. Протокол Claude он не понимает: играет только записанные сценарии.
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import type { Event } from "./recorded.ts";
import { lineReader } from "./wire.ts";

/** Процесс глазами SDK, как у держателя Host: kill SDK не слышит. Строки вывода и ввода — с номерами, как куски держателя: вывод идёт
 *  через отвод onUnit, строка ввода — через шлюз gate (SDK пишет строку ввода одной записью). */
class Tap extends EventEmitter {
  stdout = new PassThrough();
  stdin: Writable;
  killed = false;
  exitCode: number | null = null;
  onUnit: (seq: number, bytes: Uint8Array) => void | false = () => {};
  gate: (seq: number, line: Uint8Array) => Promise<void> = async () => {};
  /** сколько строк вывода отдано и сколько строк ввода принято */
  out = 0;
  in = 0;
  constructor(onLine: (x: Record<string, any>) => void) {
    super();
    const lines = lineReader(onLine);
    this.stdin = new Writable({ write: (chunk: Buffer, _enc, done) => void this.gate(++this.in, chunk).then(() => (lines(chunk), done()), done), final: (done) => done() });
  }
  /** Строка вывода процесса — следующим куском. */
  say(line: string): void {
    const bytes = Buffer.from(line);
    if (this.onUnit(++this.out, bytes) !== false) this.stdout.write(bytes);
  }
  kill(): boolean {
    return false;
  }
}

export class Replay {
  /** запись сыграна до конца; расхождение ввода SDK с записью — отказ со словами, где */
  readonly done: Promise<void>;
  private taps: Tap[] = [];
  private got: Array<Record<string, any>> = [];
  private wake: (() => void) | null = null;

  constructor(events: Event[]) {
    this.done = this.play(events);
    this.done.catch(() => {});
  }

  /** spawnClaudeCodeProcess: первый раз — запуск, дальше — подключение к тому же процессу; ввод прежнего хозяина процесс больше не слышит. */
  hold = (): Tap => {
    const tap: Tap = new Tap((x) => {
      if (this.taps.at(-1) !== tap) return;
      this.got.push(x);
      this.wake?.();
    });
    this.taps.push(tap);
    this.wake?.();
    return tap;
  };

  /** Процесс вышел: вывод закрыт у всех хозяев. */
  exit(): void {
    for (const t of this.taps) {
      t.exitCode = 0;
      t.stdout.end();
      t.emit("exit", 0, null);
    }
  }

  private async until<T>(cond: () => T | undefined): Promise<T> {
    for (;;) {
      const v = cond();
      if (v !== undefined) return v;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = null;
    }
  }

  private async play(events: Event[]): Promise<void> {
    /** номер запроса в записи → номер, который дал SDK */
    const ids = new Map<string, string>();
    let held = 1;
    await this.until(() => this.taps[0]);
    for (const [n, e] of events.entries()) {
      if (e.at === "attach") await this.until(() => this.taps[held]).then(() => held++);
      else if (e.at === "in") {
        const x = await this.until(() => this.got.shift());
        const kind = (l: Record<string, any>) => [l.type, l.request?.subtype ?? l.response?.subtype].join(" ");
        if (kind(x) !== kind(e.line)) throw new Error(`проигрыватель: на событии ${n} запись ждёт от SDK «${kind(e.line)}», пришло «${kind(x)}»`);
        if (x.type === "control_request") ids.set(e.line.request_id, x.request_id);
        else if (x.type === "control_response" && x.response.request_id !== e.line.response.request_id) throw new Error(`проигрыватель: на событии ${n} SDK ответил на запрос ${x.response.request_id}, запись — на ${e.line.response.request_id}`);
      } else if (e.at === "out") {
        const own = e.line.type === "control_response" ? ids.get(e.line.response.request_id) : undefined;
        const line = own ? { ...e.line, response: { ...e.line.response, request_id: own } } : e.line;
        this.taps.at(-1)!.say(JSON.stringify(line) + "\n");
      }
    }
  }
}

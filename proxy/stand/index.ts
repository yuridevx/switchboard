// Стенд посредника: настоящая программа на своей папке данных и подделках соседей — Host (клиент канала), сервер инструментов флота
// и часы. Тест ждёт сигнал стенда, а не время: строку канала, запрос у сервера инструментов, кусок ответа.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logger, PROTO, PROXY_DOOR, ProxyDoor, type Frame, type LogLine, type Reply, type RequestDef, type InputOf, type OutputOf, type Timer } from "@sb/protocol";
import { start, type Proxy } from "../src/proxy.ts";

type Wait = { what: string; check(): boolean };
const waits = new Set<Wait>();
/** Событие на границе посредника: ожидания теста перепроверяют свои условия. */
export function signal(): void {
  setImmediate(() => {
    for (const w of [...waits]) if (w.check()) waits.delete(w);
  });
}
/** Дождаться условия: проверка — сразу и на каждый сигнал стенда. Предел один — предел теста. */
export function until<T>(cond: () => T | undefined | null | false, what: string): Promise<T> {
  return new Promise<T>((resolve) => {
    const check = () => {
      const v = cond();
      if (v) resolve(v);
      return !!v;
    };
    if (!check()) waits.add({ what, check });
  });
}
/** Чего тест не дождался. */
export const unmet = (): string[] => {
  const what = [...waits].map((w) => w.what);
  waits.clear();
  return what;
};

/** Часы теста: таймеры посредника идут только по advance(). */
export class FakeClock implements Timer {
  private t = 0;
  private seq = 0;
  private timers: Array<{ at: number; fn(): void; id: number }> = [];
  setTimeout(fn: () => void, ms: number): unknown {
    this.timers.push({ at: this.t + ms, fn, id: ++this.seq });
    signal();
    return this.seq;
  }
  clearTimeout(h: unknown): void {
    this.timers = this.timers.filter((x) => x.id !== h);
  }
  /** Сколько осталось до каждого поставленного таймера. */
  pending(): number[] {
    return this.timers.map((x) => x.at - this.t);
  }
  advance(ms: number): void {
    this.t += ms;
    const due = this.timers.filter((x) => x.at <= this.t);
    this.timers = this.timers.filter((x) => x.at > this.t);
    for (const x of due) x.fn();
  }
}

/** Запрос, дошедший до поддельного сервера инструментов: что пришло и чем ответить. */
export type Seen = { req: IncomingMessage; res: ServerResponse; body: string; closed: boolean };

/** Поддельный сервер инструментов флота: запросы складывает, отвечает тест. */
export async function toolsServer(): Promise<{ base: string; seen: Seen[]; close(): void }> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const s: Seen = { req, res, body: "", closed: false };
    req.on("data", (c: Buffer) => (s.body += c.toString("utf8")));
    req.on("end", () => (seen.push(s), signal()));
    res.on("close", () => ((s.closed = true), signal()));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, seen, close: () => (server.closeAllConnections(), server.close()) };
}

/** Поддельный Host: клиент канала. Ключ и порт — из файла двери, как у настоящего. */
export class FakeHost {
  frames: Frame[] = [];
  closed = false;
  private sock!: net.Socket;
  private replies = new Map<string, (r: Reply) => void>();
  private seq = 0;

  static async open(data: string, key?: string): Promise<FakeHost> {
    const door = ProxyDoor.parse(JSON.parse(readFileSync(join(data, PROXY_DOOR), "utf8")));
    const h = new FakeHost();
    h.sock = net.connect(door.channel.port, "127.0.0.1");
    let rest = "";
    h.sock.setEncoding("utf8");
    h.sock.on("data", (chunk: string) => {
      rest += chunk;
      for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
        const f = JSON.parse(rest.slice(0, at)) as Frame;
        rest = rest.slice(at + 1);
        if (f.type === "reply") h.take(f as Reply);
        else h.frames.push(f);
      }
      signal();
    });
    h.sock.on("error", () => {});
    h.sock.on("close", () => ((h.closed = true), signal()));
    await new Promise<void>((done) => h.sock.once("connect", () => done()));
    h.sock.write(JSON.stringify({ type: "hello", proto: PROTO, key: key ?? door.channel.key }) + "\n");
    return h;
  }
  private take(r: Reply): void {
    this.replies.get(r.id)?.(r);
    this.replies.delete(r.id);
  }
  /** Запрос договора по каналу: ответ или отказ словом. */
  call<D extends RequestDef<any, any>>(def: D, input: InputOf<D>): Promise<OutputOf<D>> {
    const id = `q${++this.seq}`;
    return new Promise((done, refuse) => {
      this.replies.set(id, (r) => (r.ok ? done(r.result as OutputOf<D>) : refuse(new Error(`${r.error}: ${r.why ?? ""}`))));
      this.sock.write(JSON.stringify({ ...(input as object), type: def.name, id }) + "\n");
    });
  }
  /** Оборвать канал, как при падении Host. */
  drop(): void {
    this.sock.destroy();
  }
}

export type Stand = { data: string; home: string; proxy: Proxy; clock: FakeClock; tools: Awaited<ReturnType<typeof toolsServer>>; journal: LogLine[]; restart(): Promise<void> };

/** Посредник на своей папке данных. Пропуск машины лежит файлом, как на машине. */
export async function stand(o: { data?: string; idleMs?: number } = {}): Promise<Stand> {
  const home = mkdtempSync(join(tmpdir(), "sb-proxy-"));
  const data = o.data ?? join(home, "proxy", "data");
  writeFileSync(join(home, "machine.key"), PASS);
  const clock = new FakeClock();
  const journal: LogLine[] = [];
  const tools = await toolsServer();
  const up = () => start({ data, base: tools.base, pass: () => readFileSync(join(home, "machine.key"), "utf8").trim(), clock, log: logger("proxy", (l) => (journal.push(l), signal())), ...(o.idleMs ? { idleMs: o.idleMs } : {}) });
  const s: Stand = { data, home, proxy: await up(), clock, tools, journal, restart: async () => void (await s.proxy.stop("перезапуск"), (s.proxy = await up())) };
  return s;
}

export const PASS = "home:7:machine-pass-secret";

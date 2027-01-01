// Настоящие agy и Codex на стенде: программа у держателя стенда — живая либо её запись. Ядро, движок, дверь хуков и держатель в обоих
// случаях одни; сценарий (test/programs.test.ts) тоже один: с записью он идёт всегда, с живой программой — когда запись делают заново.
// Запись — host/stand/recorded/<программа>-<версия>/<сценарий>.jsonl, по событию на строку, в порядке, в котором их увидел держатель:
//   in, out — строка ввода и вывода процесса; hook — событие хука-команды и ответ двери Host; attach — к процессу подключился новый Host.
// Номера, времена и пути заменены постоянными. Порядок строк, которые друг от друга не зависят (заголовок разговора, счёт токенов), у самой
// программы меняется от прогона к прогону; остальная разница двух записей — смена её поведения.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream";
import { createZstdDecompress } from "node:zlib";
import { ANTIGRAVITY, CODEX_PROGRAM, CODEX_VERSION } from "@sb/protocol";
import { FakeHeld, type HeldBy } from "./held.ts";
import type { FakeHolders } from "./holders.ts";
import { signal, until } from "./signal.ts";

type Msg = Record<string, any>;
export type Seen = { at: "in" | "out"; line: Msg } | { at: "hook"; event: Msg; answer: Msg } | { at: "attach" };
export type Harness = "agy" | "codex";
const VERSION: Record<Harness, string> = { agy: ANTIGRAVITY.version, codex: CODEX_VERSION };
/** Папка данных программы внутри папки Host и её файл хуков — их пишет движок. */
const HOOKS: Record<Harness, string> = { agy: "agy/config/hooks.json", codex: "codex/hooks.json" };
const fileOf = (h: Harness, name: string) => join(import.meta.dirname, "recorded", `${h}-${VERSION[h]}`, `${name}.jsonl`);

/** Процесс и всё, что через него прошло. */
export interface Program {
  readonly seen: Seen[];
  /** запись сыграна до конца, а живая программа — записана */
  done(): Promise<void>;
}

/** Запись сценария вместо процесса. Порядок держит запись: строку вывода процесс говорит, когда дошло всё, что в записи стоит раньше. */
class Played extends FakeHeld implements Program {
  readonly seen: Seen[];
  private got: Msg[] = [];
  private hosts = 0;
  private over = false;
  private door: () => { url: string; key: string };
  private played: Promise<void>;

  constructor(k: HeldBy, id: string, pid: number, o: ConstructorParameters<typeof FakeHeld>[3], seen: Seen[], door: () => { url: string; key: string }) {
    super(k, id, pid, o);
    this.seen = seen;
    this.door = door;
    this.played = this.play();
    // отказ услышит done()
    this.played.catch(() => {});
  }

  protected line(x: Msg): void {
    this.got.push(x);
    signal();
  }
  override attached(...a: Parameters<FakeHeld["attached"]>): void {
    this.hosts++;
    super.attached(...a);
  }

  private async play(): Promise<void> {
    /** номер запроса или сообщения Host в записи → номер, который он дал сейчас */
    const ids = new Map<unknown, unknown>();
    const said = (line: Msg): Msg => { const item = line.params?.item; return ids.has(item?.clientId) ? { ...line, params: { ...line.params, item: { ...item, clientId: ids.get(item.clientId) } } } : line; };
    let hosts = 1;
    for (const [n, e] of this.seen.entries()) {
      const where = `запись, строка ${n + 1}`;
      if (e.at === "attach") hosts++, await until(() => this.hosts === hosts, `${where}: подключение нового Host`);
      else if (e.at === "out") this.write(e.line.method === undefined && ids.has(e.line.id) ? { ...e.line, id: ids.get(e.line.id) } : said(e.line));
      else if (e.at === "hook") {
        const { url, key } = this.door();
        const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(e.event) });
        const now = JSON.stringify(await r.json());
        if (now !== JSON.stringify(e.answer)) throw new Error(`${where}: дверь ответила хуку ${now}, в записи — ${JSON.stringify(e.answer)}`);
      } else {
        const x = await until(() => this.got.shift(), `${where}: ввод ${kindOf(e.line)}`);
        if (kindOf(x) !== kindOf(e.line)) throw new Error(`${where}: запись ждёт «${kindOf(e.line)}», Host прислал «${kindOf(x)}»`);
        if (x.id !== undefined && x.method !== undefined) ids.set(e.line.id, x.id);
        if (x.params?.clientUserMessageId) ids.set(e.line.params.clientUserMessageId, x.params.clientUserMessageId);
      }
    }
    this.over = true;
    signal();
  }
  async done(): Promise<void> {
    await Promise.race([this.played, until(() => this.over, "запись сыграна до конца")]);
    if (this.got.length) throw new Error(`Host прислал лишнее: ${this.got.map(kindOf).join(" · ")}`);
  }
}
/** Чем строка ввода отличается по делу: запрос — методом, ответ на вопрос программы — номером и самим решением. */
const kindOf = (x: Msg): string => x.method ?? `ответ ${x.id} ${JSON.stringify(x.result ?? x.error)}`;

/** Живая программа: дочерний процесс, его строки — в запись. */
class Live extends FakeHeld implements Program {
  readonly seen: Seen[] = [];
  private child: ChildProcess;
  private hosts = 0;
  private save: () => void;

  constructor(k: HeldBy, id: string, pid: number, o: NonNullable<ConstructorParameters<typeof FakeHeld>[3]>, home: string, save: (seen: Seen[]) => void) {
    super(k, id, pid, o);
    this.save = () => save(this.seen);
    const { PATH } = process.env, { CODEX_HOME, AGY_CLI_DISABLE_AUTO_UPDATE } = o.env ?? {};
    // своя домашняя папка: личных настроек и входов человека программа не видит
    this.child = spawn(o.command!, o.args!, { cwd: o.cwd, env: { PATH, HOME: home, ...(CODEX_HOME ? { CODEX_HOME } : {}), ...(AGY_CLI_DISABLE_AUTO_UPDATE ? { AGY_CLI_DISABLE_AUTO_UPDATE } : {}) }, stdio: ["pipe", "pipe", "ignore"] });
    let rest = "";
    this.child.stdout!.setEncoding("utf8").on("data", (d: string) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop()!;
      for (const l of lines) if (l.trim()) this.seen.push({ at: "out", line: JSON.parse(l) }), this.write(JSON.parse(l));
    });
    this.child.on("exit", (code, sig) => this.exit(code, "", sig));
  }
  protected line(x: Msg): void {
    this.seen.push({ at: "in", line: x });
    this.child.stdin!.write(JSON.stringify(x) + "\n");
    signal();
  }
  override attached(...a: Parameters<FakeHeld["attached"]>): void {
    if (this.hosts++) this.seen.push({ at: "attach" });
    super.attached(...a);
  }
  override closeInput(): void {
    this.child.stdin!.end();
  }
  override kill(): void {
    this.child.kill("SIGKILL");
  }
  override async close(): Promise<void> {
    this.kill();
    await super.close();
  }
  async done(): Promise<void> {
    this.save();
  }
}

/** now — нынешний процесс; door — дверь посредника, за которой двойник модели; task — просьба выполнить команду и ответить словами; started —
 *  Host поднялся. */
type OnStand = { now(): Program; door?: string; task(command: string, last: string): string; started(): void; close(): void };

/** Поставить программу на стенд. record — живая: её файл — закреплённый выпуск из кэша сборщика, модель — двойник коробки. */
export async function program(h: Harness, name: string, home: string, holders: FakeHolders, record: boolean): Promise<OnStand> {
  let now: Program | undefined;
  const hooks = join(home, HOOKS[h]);
  const url = () => /https?:\/\/[^\s"\\]+/.exec(readFileSync(hooks, "utf8"))![0];
  const door = () => ({ url: url(), key: readFileSync(join(home, h, "fleet-hook.key"), "utf8") });
  if (!record) {
    const file = fileOf(h, name);
    if (!existsSync(file)) throw new Error(`записи ${h} ${VERSION[h]} нет: SB_RECORD=1 npx vitest run test/programs.test.ts в host/`);
    const seen = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Seen);
    holders.program = (k, id, pid, o) => (now = new Played(k, id, pid, o, seen, door));
    // модель уже ответила — в записи: слова просьбы программе не важны
    return { now: () => now!, task: (command) => command, started() {}, close() {} };
  }
  const live = await alive(h);
  // хук-команда программы шлёт событие сюда, отсюда — в дверь Host: событие и ответ встают в запись
  const tap = createServer(async (req, res) => {
    let raw = "";
    for await (const d of req.setEncoding("utf8")) raw += d;
    const { transcriptPath: _path, transcript_path: _file, ...event } = JSON.parse(raw) as Msg;
    const at: Seen = { at: "hook", event, answer: {} };
    now!.seen.push(at);
    const r = await fetch(real, { method: "POST", headers: { "content-type": "application/json", authorization: req.headers.authorization! }, body: raw });
    const text = await r.text();
    at.answer = JSON.parse(text);
    res.writeHead(r.status, { "content-type": "application/json" }).end(text);
  });
  const port = await listen(tap);
  let real = "";
  holders.program = (k, id, pid, o) => (now = new Live(k, id, pid, { ...o, command: live.bin }, live.home, (seen) => {
    mkdirSync(dirname(fileOf(h, name)), { recursive: true });
    writeFileSync(fileOf(h, name), plain(seen, { [home]: "/rec/host", [live.home]: "/rec/home", [live.dir]: "/rec/bin", [process.execPath]: "/rec/node", [hostname()]: "rec-machine" }));
  }));
  return {
    now: () => now!, door: live.door, task: live.task,
    // движок на старте Host пишет в файл хуков адрес своей двери
    started() {
      real = url();
      writeFileSync(hooks, readFileSync(hooks, "utf8").replaceAll(real, `http://127.0.0.1:${port}/`));
    },
    close: () => (tap.close(), live.close()),
  };
}

const listen = (s: Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as { port: number }).port)));

/** Файл закреплённого выпуска и дверь к двойнику модели: из адреса сессии снято то, что снимает посредник машины. */
async function alive(h: Harness): Promise<{ bin: string; dir: string; home: string; door: string; task: OnStand["task"]; close(): void }> {
  const root = join(import.meta.dirname, "..", "..");
  const { packed, pins } = await import(join(root, "tools/build/programs.mjs"));
  const { serve } = await import(join(root, "tools/box/model.mjs"));
  const { say, tool, turn } = await import(join(root, "tools/fleet/turn.mjs"));
  const run = (command: string) => (h === "agy" ? tool("run_command", { toolSummary: "Команда", CommandLine: command, WaitMsBeforeAsync: 3_600_000 }) : tool("exec_command", { cmd: command, yield_time_ms: 30_000 }));
  const temp = (p: string) => realpathSync.native(mkdtempSync(join(tmpdir(), p)));
  const dir = temp("sb2-rec-bin-"), home = temp("sb2-rec-home-");
  const version = h === "agy" ? ANTIGRAVITY.version : CODEX_PROGRAM;
  const pin = pins(root).find((p: { name: string; version: string; platform: string }) => p.name === h && p.version === version && p.platform === `${process.platform}-${process.arch}`);
  if (!pin) throw new Error(`выпуска ${h} ${version} под ${process.platform}-${process.arch} среди закреплённых нет`);
  const { file } = await packed(pin);
  await new Promise<void>((ok, no) => spawn("tar", ["-xzf", file, "-C", dir], { stdio: "inherit" }).on("exit", (c) => (c ? no(new Error(`архив ${h} не распакован: код ${c}`)) : ok())));
  const probe = createServer(), free = await listen(probe);
  await new Promise((r) => probe.close(r));
  const model = await serve(free);
  const proxy = createServer((req, res) => {
    const path = req.url!.replace(/^\/agy\/[^/]+/, "").replace(/^\/codex\/[^/]+\/codex/, "/backend-api/codex").replace(/^\/codex\/[^/]+/, "");
    // тело вызова Codex сжимает: двойник модели читает текст, у посредника машины тело раскрыто тоже
    const { "content-encoding": packed, "content-length": _size, ...headers } = req.headers;
    const on = request({ host: "127.0.0.1", port: free, path, method: req.method, headers }, (r) => (res.writeHead(r.statusCode!, r.headers), pipeline(r, res, () => {}))); // обрыв у двойника — обрыв и у программы
    if (packed === "zstd") req.pipe(createZstdDecompress()).pipe(on);
    else req.pipe(on);
  });
  // смену протокола дверь посредника не ведёт: на 426 Codex сам идёт обычным запросом
  proxy.on("upgrade", (_req, socket) => void socket.end("HTTP/1.1 426 Upgrade Required\r\nconnection: close\r\ncontent-length: 0\r\n\r\n"));
  const door = `http://127.0.0.1:${await listen(proxy)}`;
  return { bin: join(dir, h), dir, home, door, task: (command, last) => turn(run(command), say(last)), close: () => (proxy.close(), model.close?.(), rmSync(dir, { recursive: true, force: true }), rmSync(home, { recursive: true, force: true })) };
}

/** Постоянные номера, времена и пути вместо случайных. */
function plain(seen: Seen[], paths: Record<string, string>): string {
  let text = seen.map((e) => JSON.stringify(e)).join("\n");
  for (const [from, to] of Object.entries(paths)) text = text.replaceAll(from, to);
  const order = (re: RegExp, to: (n: number) => string) => {
    const was = new Map<string, string>();
    text = text.replace(re, (m) => was.get(m) ?? (was.set(m, to(was.size + 1)), was.get(m)!));
  };
  order(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
  order(/(?<="id":")[0-9a-f]{8}:\d+/g, (n) => `rpc-${n}`);
  // номер куска вывода и время команды Codex пишет в текст итога
  text = text.replace(/Chunk ID: [0-9a-f]+/g, "Chunk ID: 0").replace(/Wall time: [\d.]+/g, "Wall time: 0").replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:1")
    .replace(/sessions\/[\d/]+\/rollout-[\dT-]{19}/g, "sessions/2026/01/01/rollout-2026-01-01T00-00-00");
  order(/\btoolu_box_[a-z0-9]+/g, (n) => `toolu_box_${n}`);
  const fix = (v: unknown, key = ""): unknown => {
    if (Array.isArray(v)) return v.map((x) => fix(x, key));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x, k)]));
    if (typeof v === "number" && /(ms|At|_at|timestamp|pid)$/i.test(key)) return 0;
    if (key === "processId" && v) return "1";
    if (typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(v)) return "2026-01-01T00:00:00.000Z";
    return v;
  };
  return text.split("\n").map((l) => JSON.stringify(fix(JSON.parse(l)))).join("\n") + "\n";
}

// Лента стенда: всё, что ядро сделало в каждом эталоне, — чтобы сверить две сборки ядра, у которых поведение обязано быть одним.
//   node host/stand/tapes.mjs <копия на прежнем коммите> <копия на новом>   → итог: сошлось или эталон, поток и первая строка отличия
// Запись включает переменная SB2_TAPE=<папка>; без неё его функции сразу выходят. Лента — на каждый stand() теста: у crashed() следующий номер.
// Потоки раздельны: порядок между ними решают сокеты, а внутри потока он — поведение. Случайное (номера, порты, папки, хэши) заменено номером
// первой встречи в потоке; время стенда — часы теста, оно остаётся. Кадры держателю пишутся со стороны ядра, в миг отправки.
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { HOLD, holdFrames, parseHoldUnit, type LogLine } from "@sb/protocol";
import { expect } from "vitest";
import type { FakeHeld, HeldBy } from "./held.ts";
import type { Stand } from "./index.ts";
import { beat } from "./signal.ts";

const DIR = process.env.SB2_TAPE ? resolve(process.env.SB2_TAPE) : undefined;
const DAY = 24 * 60 * 60_000, F = HOLD.frames, REPO = resolve(import.meta.dirname, "../..");

/** Значение — одной строкой: порядок полей поведением не бывает, функция и чужой объект — своим именем. */
function line(v: unknown): string {
  const seen = new Set<unknown>();
  const flat = (x: unknown): unknown => {
    if (typeof x === "function") return "ƒ";
    if (x instanceof Uint8Array) return Buffer.from(x).toString("utf8");
    if (x === null || typeof x !== "object") return x;
    if (seen.has(x)) return "↑";
    seen.add(x);
    const own = Object.getPrototypeOf(x) as object | null;
    const r = Array.isArray(x) ? x.map(flat)
      : own && own !== Object.prototype && Object.getPrototypeOf(own) ? `‹${x.constructor.name}›`
      : Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, y]) => [k, flat(y)]));
    seen.delete(x);
    return r;
  };
  return JSON.stringify(flat(v)) ?? "нет";
}

const flatPath = (p: string) => p.replace(/[^a-zA-Z0-9]/g, "-");
/** Случайное в строке: вид и как оно выглядит. Папки копии и прогона — именем: у двух копий они разные. */
const RANDOM: Array<[string, RegExp]> = [
  ["папка", /(?<=[a-z0-9]-)[A-Za-z0-9]{6}(?=[/"\\ ':,)-]|$)/g],
  ["номер", /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g],
  ["просьба", /(?<![0-9a-zA-Z])(?<=[^0-9a-zA-Z])[a-z]{1,2}(?:[0-7][0-9a-z]){6}[0-9a-z](?![0-9a-zA-Z])/g],
  // свой номер у провода JSON-RPC каждого запуска; номер точки — от настоящих часов
  ["провод", /(?<=")[0-9a-f]{8}(?=:\d)/g],
  // ключи keyish.test.ts случайны на прогон нарочно: настоящих и похожих на них в репозитории нет
  ["ключ", /aZ0918[A-Za-z0-9]*/g],
  ["точка", /(?<![0-9a-zA-Z])p(?=[a-z]*\d)[0-9a-z]{8}(?![0-9a-zA-Z])/g],
  ["порт", /(?<=127\.0\.0\.1:|localhost:|на порту )\d+/g],
  ["хэш", /(?<![0-9a-zA-Z](?<!\\[nt]))(?:[0-9a-f]{64}|[0-9a-f]{40})(?![0-9a-zA-Z])/g],
  // короткий номер коммита: отличить его от слова и числа можно по букве, по длине или по полю
  ["коммит", /(?<![0-9a-zA-Z-])(?:(?=\d*[a-f])[0-9a-f]{7,8}|\d{8}|(?<="commit":")\d{7})(?![0-9a-zA-Z-])/g],
];
/** То же без номера: значение берётся с настоящих часов или выбирается ОС, и одинаковым не бывает. Часы стенда стоят в октябре 2026 года. */
const LOOSE: Array<[RegExp, string]> = [
  [/(?<=\.jsonl":)\d+/g, "<байт>"],
  [/(?<=держатель пропал: )(?:соединение закрыто|(?:read|write) E[A-Z]+)/g, "<обрыв>"],
  [/(?<!\d)1\d{12}(?!\d)/g, "<час>"],
];
/** Строки потока без случайного: одно и то же случайное — один номер. */
function plain(lines: string[]): string[] {
  const met = new Map<string, string>(), count = new Map<string, number>(), tmp = tmpdir();
  const mark = (kind: string) => (x: string) => {
    const was = met.get(x);
    if (was) return was;
    const n = (count.get(kind) ?? 0) + 1, name = `<${kind} ${n}>`;
    count.set(kind, n);
    met.set(x, name);
    return name;
  };
  const [folder, ...rest] = RANDOM;
  return lines.map((l) => {
    let s = l;
    // папка стенда названа случайным хвостом mkdtemp: он бывает только после папки прогона
    for (const [root, name] of [[tmp, "<tmp>"], [flatPath(tmp), "<tmp>"], [REPO, "<repo>"], [flatPath(REPO), "<repo>"]] as const) s = s.replaceAll(root, name);
    s = s.split("<tmp>").map((x, i) => (i ? x.replace(/^[^"\\ ]*?(?=["\\ ]|$)/, (p) => p.replace(folder![1], mark("папка"))) : x)).join("<tmp>");
    for (const [kind, re] of rest) s = s.replace(re, mark(kind));
    for (const [re, to] of LOOSE) s = s.replace(re, (x) => (to === "<час>" && Number(x) < Date.now() - DAY ? x : to));
    return s;
  });
}

class Tape {
  private streams = new Map<string, unknown[]>();
  private over = false;
  private from: { proxy: number; spawns: number; limits: number };
  private readonly name: string;
  private readonly test: string;
  private st: Stand;

  constructor(st: Stand, name: string, test: string) {
    this.st = st;
    this.name = name;
    this.test = test;
    this.from = { proxy: st.proxy.calls.length, spawns: st.holders.spawns.length, limits: st.holders.limits.length };
  }

  add(stream: string, v: unknown): void {
    if (this.over) return;
    if (!this.streams.has(stream)) this.streams.set(stream, []);
    this.streams.get(stream)!.push(v);
  }

  on = (holders: HeldBy): boolean => this.st.holders === holders;

  /** Последнее значение потока: в ленту — им одним. */
  last(stream: string, v: unknown): void {
    if (!this.over) this.streams.set(`${stream} · граница`, [v]);
  }

  /** Строка журнала Host: без часов и длительности — они настоящие, и без места в коде. */
  said({ t: _t, ms: _ms, stack: _stack, ...l }: LogLine): void {
    this.add(`журнал ${String(l.callsign ?? "")} ${l.module ?? ""}`, l);
  }

  /** Ядро кончило: остальное лежит у подделок стенда и в базе. Дальше лента не пишется — прежнее ядро после обрыва доделывает своё без свидетелей. */
  close(): void {
    if (this.over) return;
    const { st, from } = this, { holders } = st;
    for (const f of st.link.sent) if (f.type === "session.state") this.add(`строка ${String(f.callsign)}`, f); else if (f.type === "machine.hello") this.add("строка машины", f);
    for (const { env, ...s } of holders.spawns.slice(from.spawns)) this.add(`подъёмы ${s.id}`, { ...s, env: Object.keys(env ?? {}).sort() });
    for (const l of holders.limits.slice(from.limits)) this.add(`память ${l.callsign}`, l);
    const nth = new Map<string, number>();
    for (const q of st.sdk.queries) {
      const who = q.id === undefined ? "без процесса" : (st.sdk.who(q.id) ?? q.id), n = (nth.get(who) ?? 0) + 1, { env, ...options } = q.options;
      nth.set(who, n);
      for (const x of [{ options, env: Object.keys(env ?? {}).sort() }, ...q.calls]) this.add(`движок ${who} ${n}`, x);
    }
    for (const c of st.sdk.fnCalls) this.add("функции движка", c);
    for (const { env, ...c } of st.sdk.cliCalls) this.add("команда движка", { ...c, env: Object.keys(env).sort() });
    for (const f of st.proxy.calls.slice(from.proxy)) this.add("посредник", f);
    // просьбы модулей друг от друга не зависят. log.write — те же журнал и разговоры, что стоят своими потоками: их пачки режут часы
    for (const f of st.services.calls) if (f.type !== "log.write") this.add(`службы ${f.type} ${String(f.callsign ?? f.from ?? "")}`, f);
    this.store();
    this.over = true;
    this.write();
  }

  /** Хранилище, каким его оставило ядро. */
  private store(): void {
    const own = (this.st.kernel.disk as unknown as { db: DatabaseSync }).db;
    const db = own.isOpen ? own : new DatabaseSync(join(this.st.home, "store", "host.db"), { readOnly: true });
    try {
      const all = (sql: string) => db.prepare(sql).all() as Array<Record<string, any>>;
      const names = new Map(all("select serial, callsign from session").map((r) => [r.serial, r.callsign]));
      for (const r of all("select callsign, rec from session order by callsign")) this.add(`база ${r.callsign}`, { запись: JSON.parse(r.rec) });
      for (const r of all("select serial, id, value from input order by serial, n")) this.add(`база ${names.get(r.serial) ?? "без сессии"}`, { ввод: r.id, value: JSON.parse(r.value) });
      for (const r of all("select owner, serial, value from section order by owner")) this.add(`база ${r.serial ? (names.get(r.serial) ?? "без сессии") : "машины"}`, { раздел: r.owner, value: JSON.parse(r.value) });
      for (const r of all("select value from removed order by n")) this.add("база убранных", JSON.parse(r.value));
      for (const r of all("select key, talk is not null as told, at from dead order by at, key, told")) this.add("база ушедших", r);
    } finally {
      if (db !== own) db.close();
    }
  }

  private write(): void {
    const body = [...this.streams].map(([s, v]) => [`## ${plain([s])[0]}`, ...plain(v.map(line))].join("\n")).sort();
    mkdirSync(dirname(join(DIR!, this.name)), { recursive: true });
    writeFileSync(join(DIR!, this.name), `# ${this.test}\n${body.join("\n")}\n`);
  }
}

/** Ленты идущего эталона, по стендам; сколько стендов уже было у эталона с таким именем. */
const tapes: Tape[] = [], stands = new Map<string, number>();
/** Чья лента слышит держателей: ленту ставит каждый новый стенд на тех же держателях. */
const hears = new WeakMap<HeldBy, Tape>();
/** Порт держателя → процесс и который он по счёту у своей сессии. */
const ports = new Map<number, { p: FakeHeld; n: number }>(), born = new WeakMap<HeldBy, Map<string, number>>();

/** Лента нового стенда; записи не просили — нет. */
export function taped(st: Stand): Tape | undefined {
  if (!DIR) return undefined;
  const { testPath = "", currentTestName: test = "вне эталона" } = expect.getState();
  const path = relative(resolve(import.meta.dirname, ".."), testPath).replaceAll("\\", "/"), file = path.replace(/^test\/|\.test\.ts$/g, ""), n = (stands.get(test) ?? 0) + 1;
  stands.set(test, n);
  const tape = new Tape(st, join(file, `${test.replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 80)} ${createHash("md5").update(test).digest("hex").slice(0, 6)}.${n}`), `${path} > ${test}`);
  tapes.push(tape);
  hears.set(st.holders, tape);
  return tape;
}

/** Стенд закрывает держателей, а на них работает и другой стенд теста: его лента кончается раньше, чем у него пропадут процессы. */
export const tapesOn = (holders: HeldBy, mine: Tape): void => tapes.forEach((t) => t !== mine && t.on(holders) && t.close());
/** Эталон кончился: ленты стендов, которых никто не остановил, — тоже. */
export const tapesOver = (): void => tapes.splice(0).forEach((t) => t.close());

/** Держатель слушает порт. */
export function tapedPort(p: FakeHeld, k: HeldBy): void {
  if (!DIR) return;
  const all = born.get(k) ?? new Map<string, number>(), n = (all.get(p.id) ?? 0) + 1;
  born.set(k, all.set(p.id, n));
  ports.set(p.port, { p, n });
}

/** Соединения ядра с держателями: сторона ядра и процесс, у которого вторая сторона. */
const wires = new Set<{ sock: net.Socket; p: FakeHeld }>();
/** Всё, что отправлено одной стороной, другая прочла. */
function delivered(): boolean {
  for (const w of wires) {
    const { sock, p } = w, far = p.sock;
    if (sock.destroyed) wires.delete(w);
    else if (sock.connecting || !far) return false;
    else if (far.remotePort === sock.localPort && (sock.bytesWritten !== far.bytesRead || far.bytesWritten !== sock.bytesRead)) return false;
  }
  return true;
}

/** Перед остановкой стенда ядро доделывает начатое: иначе конец ленты решал бы случай. Тихо — у стенда нет событий, между ядром и держателями
 *  ничего не в пути, у процесса нет работы с диском и дочерних программ. */
export async function quiet(): Promise<void> {
  const busy = () => !delivered() || process.getActiveResourcesInfo().some((r) => /^FSReq|^ProcessWrap$/.test(r));
  for (let calm = 0, was = beat.n, left = 400; calm < 10 && left > 0; left--) {
    await new Promise((r) => setTimeout(r, 3));
    calm = beat.n === was && !busy() ? calm + 1 : 0;
    was = beat.n;
  }
}

if (DIR) {
  // кадры ядра держателю — в миг отправки: дошли ли они до обрыва, решает сокет, а не ядро
  const connect = net.connect;
  net.connect = ((...a: Parameters<typeof net.connect>) => {
    const sock = (connect as (...x: unknown[]) => net.Socket)(...a), to = ports.get(a[0] as unknown as number);
    if (to) wires.add({ sock, p: to.p });
    const tape = to && hears.get((to.p as unknown as { holders: HeldBy }).holders);
    if (!tape) return sock;
    const stream = `процесс ${to.p.id} ${to.n}`, write = sock.write.bind(sock) as (...x: unknown[]) => boolean;
    const take = holdFrames((t, data) => {
      if (t === F.key) tape.add(stream, "подключение");
      else if (t === F.close) tape.add(stream, "закрыть ввод");
      else if (t === F.kill) tape.add(stream, "убить");
      // сколько подтверждений слито в одно и какое легло между строками ввода, решает сокет: поведение — докуда подтверждено
      else if (t === F.ack) tape.last(stream, { подтверждено: parseHoldUnit(data).seq });
      else if (t === F.input) {
        const { seq, bytes } = parseHoldUnit(data);
        tape.add(stream, { ввод: seq, line: JSON.parse(Buffer.from(bytes).toString("utf8")) });
      }
    });
    sock.write = ((b: Uint8Array, ...x: unknown[]) => (take(b), write(b, ...x)));
    return sock;
  }) as typeof net.connect;
}

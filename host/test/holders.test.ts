// Эталоны клиента держателя в Host (src/core/holders.ts): хозяин по договору держателя. Держатель здесь — соединение, которым управляет
// тест: что он получил от клиента и в каком порядке, видно по кадрам; последний describe — ядро на стенде.
// чьё: договор protocol/src/wire.ts, комментарии «Держатель» и «Запись о процессе».
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HOLD, holdFrame, holdFrames, holdUnit, parseHoldUnit, type HoldExit, type ProcRecord } from "@sb/protocol";
import { Hold, Holders, realHolders, seen, type HoldFile } from "../src/core/holders.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { FakeClock } from "../stand/clock.ts";
import { crashed, signal, stand, until, type Stand } from "../stand/index.ts";

const F = HOLD.frames;
const START = 1796300000000;
const ID = "s-6f1c2a9e-0b7d-4c3a-9e2f-5d8a1b4c7e90";
const text = (s: string) => new TextEncoder().encode(s);
const str = (b: Uint8Array) => Buffer.from(b).toString("utf8");

/** Держатель, которым управляет тест: кадры хозяина по порядку приёма; что слать хозяину, говорит тест. */
class Wire {
  got: Array<{ type: string; data: Uint8Array }> = [];
  conns = 0;
  closed = false;
  port = 0;
  private sock: net.Socket | null = null;
  private server = net.createServer((sock) => {
    this.conns++;
    this.sock = sock;
    sock.on("error", () => {});
    sock.on("data", holdFrames((type, data) => (this.got.push({ type, data: Uint8Array.from(data) }), signal())));
    sock.on("close", () => ((this.closed = true), signal()));
    signal();
  });
  async listen(): Promise<this> {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this;
  }
  get file(): ProcRecord {
    return { id: ID, owner: "host", proto: HOLD.proto, holder: 9, pid: 4101, start: START, boot: "boot-1", port: this.port, key: "6b6579", programs: [] };
  }
  /** Кадры хозяина словами: вид и, у кадра с номером, номер и текст. */
  said(): string[] {
    return this.got.map((f) => (f.type === F.input || f.type === F.ack ? `${f.type}${parseHoldUnit(f.data).seq}${str(parseHoldUnit(f.data).bytes)}` : f.type === F.key ? `${f.type}${str(f.data)}` : f.type));
  }
  send(type: string, data: Uint8Array = new Uint8Array(0)): void {
    this.sock!.write(holdFrame(type, data));
  }
  greet(o: { acked?: number; in?: number; pid?: number; start?: number } = {}): void {
    this.send(F.greet, text(JSON.stringify({ proto: HOLD.proto, pid: 4101, start: START, acked: 0, in: 0, ...o })));
  }
  /** Приветствие ушло в сокет — Host его ещё не читал: обещание исполняется раньше, чем цикл дойдёт до чтения. */
  greeted(): Promise<void> {
    return new Promise((r) => this.sock!.write(holdFrame(F.greet, text(JSON.stringify({ proto: HOLD.proto, pid: 4101, start: START, acked: 0, in: 0 }))), () => r()));
  }
  unit(seq: number, line: string): void {
    this.send(F.output, holdUnit(seq, text(line)));
  }
  exit(x: Partial<HoldExit> & { seq: number }): void {
    this.send(F.exit, text(JSON.stringify({ code: 0, signal: null, stderr: "", left: 0, ...x })));
  }
  async close(): Promise<void> {
    this.sock?.destroy();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

let wires: Wire[] = [];
let holds: Hold[] = [];
afterEach(async () => {
  for (const h of holds.splice(0)) h.detach();
  for (const w of wires.splice(0)) await w.close();
});
const wire = async (): Promise<Wire> => {
  const w = await new Wire().listen();
  wires.push(w);
  return w;
};
/** Клиент у держателя теста; что он отдал в stdout — в out. */
const client = (file: HoldFile, o: { clock?: FakeClock; cursor?: { start: number; seen: number }; reap?: boolean } = {}) => {
  const h = new Hold(file.id, Promise.resolve(file), o.clock ?? new FakeClock(), o.cursor, o.reap);
  holds.push(h);
  const out: string[] = [];
  const units: Array<[number, string]> = [];
  h.stdout.on("data", (b: Buffer) => (out.push(b.toString("utf8")), signal()));
  h.onUnit = (seq, bytes) => void units.push([seq, str(bytes)]);
  void h.exited.then(() => signal());
  void h.hello.then(() => signal());
  return { h, out, units };
};
const write = (h: Hold, s: string | Buffer): Promise<Error | null | undefined> => new Promise((r) => h.stdin.write(s, (e) => (r(e), signal())));

describe("клиент держателя: ключ, приветствие, ввод", () => {
  it("первым кадром — ключ с номером протокола; ввод до приветствия не уходит, после — целыми строками с номерами от in + 1, каждая через шлюз", async () => {
    const w = await wire();
    const { h } = client(w.file);
    const gates: Array<{ seq: number; line: string; open: () => void }> = [];
    h.gate = (seq, line) => new Promise<void>((open) => (gates.push({ seq, line: str(line), open }), signal()));
    // запись SDK: полторы строки двумя кусками — до приветствия
    void write(h, "первая ст");
    void write(h, "рока\nвтор");
    await until(() => w.got.length === 1, "ключ у держателя");
    // барьер: «убей» идёт тем же соединением сразу — будь ввод отправлен, он стоял бы перед ним
    h.destroy();
    await until(() => w.got.length === 2, "барьер у держателя");
    expect(w.said()).toEqual([`${F.key}${JSON.stringify({ proto: HOLD.proto, key: "6b6579" })}`, F.kill]);
    w.greet({ in: 7 });
    expect(await h.hello).toEqual({ start: START, acked: 0, in: 7 });
    // шлюз держит строку: номер известен ядру до записи в соединение
    await until(() => gates.length === 1, "строка у шлюза");
    expect([gates[0]!.seq, gates[0]!.line]).toEqual([8, "первая строка\n"]);
    h.ack(0);
    await until(() => w.got.length === 3, "барьер у держателя");
    expect(w.said().at(-1)).toBe(`${F.ack}0`);
    gates[0]!.open();
    await until(() => w.got.length === 4, "строка ввода у держателя");
    expect(w.said().at(-1)).toBe(`${F.input}8первая строка\n`);
    // хвост без перевода строки ждёт его; конец ввода отдаёт хвост и закрывает ввод
    void write(h, "ая\n");
    await until(() => gates.length === 2, "вторая строка у шлюза");
    gates[1]!.open();
    h.stdin.end("хвост");
    await until(() => gates.length === 3, "хвост у шлюза");
    gates[2]!.open();
    await until(() => w.got.length === 7, "ввод закрыт");
    expect(w.said().slice(4)).toEqual([`${F.input}9вторая\n`, `${F.input}10хвост`, F.close]);
  });

  it("строка ввода длиннее предела — отказ до отправки: держателю она не уходит", async () => {
    const w = await wire();
    const { h } = client(w.file);
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet();
    await h.hello;
    const e = await write(h, Buffer.concat([Buffer.alloc(HOLD.unitMax + 1, 0x61), Buffer.from("\n")]));
    expect(String(e?.message)).toContain("too_large");
    h.ack(0);
    await until(() => w.got.length === 2, "барьер у держателя");
    expect(w.said().slice(1)).toEqual([`${F.ack}0`]);
  });

  /** Host работает и ждёт столько: каждый его ход настаёт в свой час. Встал — часы ушли вперёд разом: clock.advance. */
  const wait = async (clock: FakeClock, ms: number) => { for (let left = ms; left > 0; left -= 250) await clock.due(250); };

  it("приветствия нет за срок по часам ядра — отказ словом timeout", async () => {
    const w = await wire();
    const clock = new FakeClock();
    const { h } = client(w.file, { clock });
    await until(() => w.got.length === 1, "ключ у держателя");
    await wait(clock, HOLD.greetMs);
    expect(await h.exited).toMatchObject({ code: null, word: "timeout" });
    await until(() => w.closed, "соединение закрыто");
    // процесс без хозяина не остаётся: держателю ушло «убей»
    expect(w.said().slice(1)).toEqual([F.kill]);
  });

  // чьё: факт — прод 4 дек., hz-ex44-1: Host, поднимая 39 сессий, 7,5 с не доходил до сокетов; 10 держателей получили ключ позже срока
  // и ответили за 130 мс, а срок шёл с вызова подключения
  it("срок приветствия идёт с подключения: время, пока Host не дошёл до сокета, держателю не засчитано", async () => {
    const w = await wire();
    const clock = new FakeClock();
    const { h } = client(w.file, { clock });
    // подключение вызвано, до сокета Host ещё не дошёл — а срок по часам уже прошёл
    for (let i = 0; i < 5; i++) await Promise.resolve();
    clock.advance(HOLD.greetMs);
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet();
    expect(await Promise.race([h.hello.then(() => "приветствие"), h.exited.then((x) => x.word)])).toBe("приветствие");
  });

  // чьё: опыт code-4, 23 дек. 2026 (pmx6r0757-w838) — Host встал на 6 секунд сразу после подключения и снял 10 живых процессов из 10; слово
  // code-chief — «срок приветствия, вышедший из-за собственной остановки Host, не довод снимать процесс»
  it("Host подключился и встал на 20 секунд, раз и ещё раз: держатель ответил потом — процесс принят, «убей» ему не ушло", async () => {
    const w = await wire(), clock = new FakeClock(), { h } = client(w.file, { clock });
    await until(() => w.got.length === 1, "ключ у держателя");
    for (let i = 0; i < 2; i++) await until(() => clock.pending().length > 0 || h.exitCode !== null, "срок идёт"), clock.advance(20_000);
    w.greet();
    expect(await Promise.race([h.hello.then(() => "приветствие"), h.exited.then((x) => x.word)])).toBe("приветствие");
    expect(w.said().slice(1)).toEqual([]);
  });

  // чьё: факт — опыт w818, 23 дек.: Host стоял 6 с сразу после подключения и снимал живой процесс, 10 из 10 — часы срабатывали раньше чтения сокета
  it("Host встал на последнем ходе срока, а приветствие уже лежит в сокете — сперва прочитано, потом судят", async () => {
    const w = await wire(), clock = new FakeClock(), { h } = client(w.file, { clock });
    await until(() => w.got.length === 1, "ключ у держателя");
    await until(() => clock.pending().length > 0, "срок идёт");
    // до последнего хода — без чтения сокета: Host занят, а держатель отвечает
    for (let i = 1; i < HOLD.greetMs / 250; i++) clock.advance(250);
    await w.greeted();
    clock.advance(20_000);
    expect(await Promise.race([h.hello.then(() => "приветствие"), h.exited.then((x) => x.word)])).toBe("приветствие");
  });

  it("Host встал раньше, чем ушёл ключ, и держатель отказал по своему сроку — Host подключается снова; тот же отказ сразу — конец", async () => {
    const w = await wire(), clock = new FakeClock(), { h } = client(w.file, { clock });
    await until(() => w.got.length === 1, "ключ у держателя");
    clock.advance(HOLD.keyMs);
    w.send(F.refuse, text("bad_key"));
    await until(() => w.got.length === 2, "ключ второй раз");
    w.greet();
    await h.hello;
    expect(w.said()).toEqual([w.said()[0], w.said()[0]]);
    const near = await wire(), other = client(near.file).h;
    await until(() => near.got.length === 1, "ключ у второго держателя");
    near.send(F.refuse, text("bad_key"));
    expect(await other.exited).toMatchObject({ code: null, word: "bad_key" });
  });

  it("приветствие называет другой процесс или другой старт, чем запись, — отказ, ввод не уходит", async () => {
    const w = await wire();
    const { h } = client(w.file);
    void write(h, "строка\n");
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet({ start: START + 1 });
    expect(await h.exited).toMatchObject({ word: "bad_key" });
    await until(() => w.closed, "соединение закрыто");
    expect(w.got).toHaveLength(1);
  });

  // карточка качества hostcore-holders-1: причина обрыва — в словах выхода
  it("порт держателя закрыт — слова выхода называют причину системы", async () => {
    const w = await wire();
    const file = w.file;
    await w.close();
    wires = [];
    const { h } = client(file);
    expect((await h.exited).stderr).toMatch(/^держатель пропал: .*ECONNREFUSED/);
  });
});

describe("клиент держателя: вывод, подтверждения, выход", () => {
  it("куски идут в отвод и в stdout по порядку с номерами; подтверждает хозяин — накопительно, сам клиент взятое не подтверждает", async () => {
    const w = await wire();
    const { h, out, units } = client(w.file);
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet();
    await h.hello;
    w.unit(1, '{"n":1}\n');
    w.unit(2, '{"n":2}\n');
    w.unit(3, '{"n":3}\n');
    await until(() => units.length === 3, "куски у хозяина");
    // хозяин сохранил первые два: подтверждение одно, накопительное; третий ждёт
    h.ack(2);
    await until(() => w.got.length === 2, "подтверждение у держателя");
    expect([out.join(""), units, w.said().slice(1)]).toEqual(['{"n":1}\n{"n":2}\n{"n":3}\n', [[1, '{"n":1}\n'], [2, '{"n":2}\n'], [3, '{"n":3}\n']], [`${F.ack}2`]]);
  });

  it("отвод вернул false — кусок в stdout не идёт", async () => {
    const w = await wire();
    const { h, out, units } = client(w.file);
    const tap = h.onUnit;
    h.onUnit = (seq, bytes) => (tap(seq, bytes), seq === 1 ? false : undefined);
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet();
    await h.hello;
    w.unit(1, "мимо\n");
    w.unit(2, "в stdout\n");
    await until(() => units.length === 2, "куски у хозяина");
    expect(out.join("")).toBe("в stdout\n");
  });

  it("курсор хозяина больше подтверждённого держателем: повтор не обрабатывается заново, подтверждение — как только пришёл кусок с номером курсора", async () => {
    const w = await wire();
    const { h, out } = client(w.file, { cursor: { start: START, seen: 3 } });
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet({ acked: 1 });
    await h.hello;
    w.unit(2, "два\n");
    // барьер: подтверждения куска 2 нет — раньше куска с номером курсора оно не шлётся
    h.destroy();
    await until(() => w.got.length === 2, "барьер у держателя");
    expect(w.said().at(-1)).toBe(F.kill);
    w.unit(3, "три\n");
    w.unit(4, "четыре\n");
    await until(() => out.length === 1, "новый кусок у хозяина");
    h.ack(4);
    await until(() => w.got.length === 4, "подтверждения у держателя");
    expect([out.join(""), w.said().slice(2)]).toEqual(["четыре\n", [`${F.ack}3`, `${F.ack}4`]]);
  });

  it("держатель подтвердил больше, чем помнит хозяин, — lost; номер не подряд — bad_seq: отказ словом, процесс снят", async () => {
    const a = await wire();
    const lost = client(a.file, { cursor: { start: START, seen: 3 } });
    await until(() => a.got.length === 1, "ключ у держателя");
    a.greet({ acked: 5 });
    expect(await lost.h.exited).toMatchObject({ code: null, word: "lost" });
    await until(() => a.got.length === 2, "«убей» у держателя");
    expect(a.said().at(-1)).toBe(F.kill);

    const b = await wire();
    const gap = client(b.file);
    await until(() => b.got.length === 1, "ключ у держателя");
    b.greet();
    b.unit(2, "два\n");
    expect(await gap.h.exited).toMatchObject({ code: null, word: "bad_seq" });
    await until(() => b.got.length === 2, "«убей» у держателя");
    expect([b.said().at(-1), gap.out]).toEqual([F.kill, []]);
  });

  // чьё: замечание хозяйки клиента к тикету pmx6r0757-65 — снятие процесса без сессии не судит приветствие курсором
  it("процесс взят, чтобы снять: держатель уже подтверждал вывод, курсора нет — не lost; куски не разбираются, выход приходит с номером и ждёт подтверждения", async () => {
    const w = await wire();
    const { h, out, units } = client(w.file, { reap: true });
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet({ acked: 5 });
    await h.hello;
    h.destroy();
    await until(() => w.got.length === 2, "«убей» у держателя");
    w.unit(6, "хвост\n");
    w.exit({ seq: 7, code: null, signal: "SIGKILL", stderr: "", left: 0 });
    expect(await h.exited).toMatchObject({ signal: "SIGKILL", seq: 7 });
    expect([out, units, w.closed]).toEqual([[], [], false]);
    h.ack(7);
    await until(() => w.closed, "соединение закрыто хозяином");
    expect(w.said().slice(1)).toEqual([F.kill, `${F.ack}7`]);
  });

  // чьё: прод 21 дек. — строка вывода Codex длиннее 16 МиБ; договор держателя — длинная строка идёт кусками без перевода строки
  it("строка длиннее предела кусками: отвод и stdout получают её целой под номером последнего куска; начало не подтверждено; хвост перед выходом — с выходом", async () => {
    const w = await wire();
    const { h, out, units } = client(w.file);
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet();
    await h.hello;
    w.unit(1, "нач");
    w.unit(2, "ало ");
    w.unit(3, "конец\n");
    await until(() => units.length === 1, "строка у отвода");
    h.ack(3);
    await until(() => w.said().at(-1) === `${F.ack}3`, "подтверждение у держателя");
    expect(w.said().slice(1), "подтверждает только ядро, когда сохранит строку целиком").toEqual([`${F.ack}3`]);
    expect([units, out.join("")]).toEqual([[[3, "начало конец\n"]], "начало конец\n"]);
    w.unit(4, "хвост");
    w.exit({ seq: 5, code: 0, signal: null, stderr: "", left: 0 });
    await h.exited;
    expect([units.at(-1), out.join("")]).toEqual([[4, "хвост"], "начало конец\nхвост"]);
  });

  // чьё: находка совета prod61 (Neon) — склейка без предела растила память единственного на машине Host
  it("строка в два куска доходит целой и при несохранённом выводе до неё; строка, не кончившаяся за два куска, — процесс снят словом too_large", async () => {
    const w = await wire();
    const { h, units } = client(w.file);
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet();
    await h.hello;
    const piece = "a".repeat(HOLD.unitMax);
    // самая длинная строка одним куском, ядро её ещё не подтвердило, — на предел следующей она не влияет
    w.unit(1, piece.slice(1) + "\n");
    w.unit(2, piece);
    w.unit(3, piece.slice(1) + "\n");
    await until(() => units.length === 2, "длинная строка у отвода");
    expect(units.map(([seq, line]) => [seq, line.length])).toEqual([[1, HOLD.unitMax], [3, 2 * HOLD.unitMax]]);
    for (const seq of [4, 5]) w.unit(seq, piece);
    expect(await h.exited).toMatchObject({ code: null, word: "too_large" });
    await until(() => w.said().includes(F.kill), "процесс снят");
  });

  it("выход — последняя нумерованная единица: соединение живёт до подтверждения его номера; остаток группы — в выходе", async () => {
    const w = await wire();
    const { h, out } = client(w.file);
    await until(() => w.got.length === 1, "ключ у держателя");
    w.greet();
    await h.hello;
    w.unit(1, "строка\n");
    w.exit({ seq: 2, code: null, signal: "SIGKILL", stderr: "конец", left: 3 });
    expect(await h.exited).toEqual({ code: null, signal: "SIGKILL", stderr: "конец", left: 3, seq: 2 });
    expect(w.closed, "выход не подтверждён — соединение живёт").toBe(false);
    // хозяин сохранил выход: подтверждает его номер — соединение закрыто
    h.ack(2);
    await until(() => w.closed, "соединение закрыто хозяином");
    expect([out.join(""), w.said().slice(1)]).toEqual(["строка\n", [`${F.ack}2`]]);
  });
});

describe("клиент держателя: запись о процессе", () => {
  it("сверка записи: чужая метка загрузки — stale, без proto или не по договору — foreign; подключаются только к записи этой загрузки и этого протокола", async () => {
    const w = await wire();
    const { proto: _, ...old } = { ...w.file, id: "site@laptop" };
    expect(seen(w.file, "boot-1")).toEqual({ id: ID, pid: 4101, file: w.file });
    expect(seen(w.file, "boot-2")).toMatchObject({ id: ID, off: { word: "stale" } });
    expect(seen(old, "boot-1")).toMatchObject({ id: "site@laptop", pid: 4101, off: { word: "foreign" } });
    expect(seen({ ...w.file, start: "давно" }, "boot-1")).toMatchObject({ off: { word: "foreign" } });
    expect(seen(w.file, undefined)).toMatchObject({ off: { word: "foreign" } });
    expect(seen({ ...w.file, owner: "keeper" }, "boot-1")).toBeNull();

    // настоящий читатель: файлы procs/ папки флота
    const home = mkdtempSync(join(tmpdir(), "sb2-procs-"));
    mkdirSync(join(home, "procs"));
    writeFileSync(join(home, "procs", `${ID}.json`), JSON.stringify(w.file));
    writeFileSync(join(home, "procs", "site@laptop.json"), JSON.stringify(old));
    writeFileSync(join(home, "procs", "host.json"), JSON.stringify({ ...w.file, id: "host", owner: "keeper" }));
    const clock = new FakeClock();
    const api = realHolders(home, undefined, "boot-2", clock, undefined);
    expect(api.records().map((r) => [r.id, r.off?.word]).sort()).toEqual([[ID, "stale"], ["site@laptop", "foreign"]]);

    // запись прежней загрузки и запись прежнего протокола: клиент не подключается — отказ словом
    const holders = new Holders(api, clock);
    const stale = await holders.attach(ID).exited;
    const foreign = await holders.attach("site@laptop").exited;
    expect([stale.stderr, foreign.stderr]).toEqual([expect.stringContaining("stale"), expect.stringContaining("foreign")]);
    expect(w.conns).toBe(0);
    holders.close();
  });
});

describe("Host на стенде: перезапуск посреди вывода", () => {
  const CS = "site@laptop";
  let stands: Stand[] = [];
  afterEach(async () => {
    for (const st of stands.splice(0)) await st.stop();
  });
  const keep = (st: Stand): Stand => (stands.push(st), st);
  const said = (t: string) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: t }] }, parent_tool_use_id: null, session_id: "sid", uuid: `u-${t}` });

  it("Host исчез посреди хода: что процесс сказал без хозяина, держатель хранит и отдаёт новому Host после подтверждённого — записи разговора не теряются, процесс тот же", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { proc } = await st.open("site");
    const w = proc.wire;
    await st.request("message", { to: CS, text: "раз" });
    await st.settle(CS);
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => st.kernel.sessions.get(CS)!.state === "busy" && w.acked === w.last, "ход идёт, вывод подтверждён");
    const acked = w.acked;
    // прежний Host исчез: копия его папки — на этот момент; новый ещё не запущен
    const next = keep(await crashed(st, { modules: [chat()], start: false }));
    expect(next.talk()).toEqual([]);
    // взятое сообщение называют первый ответ хода и его итог
    const took = proc.take();
    proc.send({ ...said("ответ"), ...took });
    proc.play("tool", (m) => m.type === "result", { result: "готово", ...took });
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    expect([w.acked, w.last]).toEqual([acked, acked + 4]);
    await next.kernel.start();
    const s = next.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle" && w.acked === w.last, "новый Host взял и подтвердил всё после подтверждённого");
    expect(next.talk().map((r) => r.kind)).toEqual(["in", "out", "end"]);
    expect([next.holders.procs.get(CS) === proc, next.holders.spawns.length]).toEqual([true, 1]);
    expect(next.holders.ops.filter((o) => o.op === "attach").at(-1)).toMatchObject({ id: CS, acked });
  });
});

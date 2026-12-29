// Память убранной сессии уходит с диска, только когда каждый её файл подтвердил архив. Не подтвердил — файлы на месте, причина в журнале, а
// последняя точка дописывается потом: следующим проходом или подъёмом этой сессии.
// чьё: слово пользователя 22 дек. — «Удалять с диска»; проба совета прода 66, 23 дек. — архив отказал последней точке, а память стёрта, и поднять
// сессию нечем; условие vizmem-lead — архив отказал, файлы на месте, сессия поднимается со всем прошлым.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Refusal, visible } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine, SHIP_MS } from "../src/modules/machine/machine.ts";
import { make as persist } from "../src/modules/persist/persist.ts";
import { make as points } from "../src/modules/points/points.ts";
import { CODEX_BIN, crashed, memoryDir, signal, stand, until, type Stand } from "../stand/index.ts";

const PULT = "pult~yuri@example.com", CS = "site@laptop", KID = "019b0000-1111-7222-8333-444444444444";
let stands: Stand[] = [], servers: Server[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
  for (const s of servers.splice(0)) s.closeAllConnections(), await new Promise((r) => s.close(r));
});
const put = (file: string, text: string) => (mkdirSync(join(file, ".."), { recursive: true }), writeFileSync(file, text), file);
const db = (file: string, text: string) => {
  put(file, "");
  const d = new DatabaseSync(file);
  d.exec(`create table if not exists steps (text text); insert into steps values ('${text}')`);
  d.close();
  return file;
};
/** Слова разговора в файле его памяти. */
const words = (file: string) => {
  if (!file.endsWith(".db")) return readFileSync(file, "utf8");
  const d = new DatabaseSync(file, { readOnly: true });
  try {
    return (d.prepare("select text from steps").all() as { text: string }[]).map((r) => r.text).join(" ");
  } finally {
    d.close();
  }
};
const DAY = join("sessions", "2026", "12", "16");
const head = (id: string, more: object = {}) => JSON.stringify({ type: "session_meta", payload: { id, ...more } }) + "\n";
/** Память харнеса: talk — файл разговора со словами; add — разговор пошёл дальше; kid — файлы его субагента. */
const HARNESS = {
  claude: {
    doc: {},
    talk: (st: Stand, id: string, text: string, cwd = st.dir) => put(join(memoryDir(cwd), `${id}.jsonl`), `{"слова":"${text}"}\n`),
    add: (file: string, text: string) => writeFileSync(file, `${readFileSync(file, "utf8")}{"слова":"${text}"}\n`),
    kid: (st: Stand, id: string) => [put(join(memoryDir(st.dir), id, "subagents", "agent-1.jsonl"), '{"слова":"субагент"}\n')],
  },
  agy: {
    doc: { key: "gemini", model: "gemini-4-neon-low" },
    talk: (st: Stand, id: string, text: string) => db(join(st.home, "agy", "antigravity-cli", "conversations", `${id}.db`), text),
    add: (file: string, text: string) => void db2(file, text),
    kid: (st: Stand, id: string) => { const root = join(st.home, "agy", "antigravity-cli"); return [put(join(root, "brain", id, ".system_generated", "subagents", `${KID}.json`), "{}"), db(join(root, "conversations", `${KID}.db`), "субагент")]; },
  },
  codex: {
    doc: { key: "chatgpt", model: "gpt-6-luna" },
    talk: (st: Stand, id: string, text: string) => put(join(st.home, "codex", DAY, `rollout-1-${id}.jsonl`), head(id) + `{"слова":"${text}"}\n`),
    add: (file: string, text: string) => writeFileSync(file, `${readFileSync(file, "utf8")}{"слова":"${text}"}\n`),
    kid: (st: Stand, id: string) => [put(join(st.home, "codex", DAY, `rollout-1-${KID}.jsonl`), head(KID, { source: { subagent: { thread_spawn: { parent_thread_id: id } } } }))],
  },
} as const;
function db2(file: string, text: string): void {
  const d = new DatabaseSync(file);
  d.exec(`insert into steps values ('${text}')`);
  d.close();
}
type H = keyof typeof HARNESS;
const ALL = ["claude", "agy", "codex"] as const;

/** Флот с архивом: answer — принимает он точки, отказывает или молчит; saved — принятые, новые последними. */
class Fleet {
  /** сколько байт несёт пачка отправки журнала */
  batch: number | undefined;
  answer: "принимает" | "отказывает" | "молчит" = "принимает";
  /** чьи точки архив не принимает, что бы ни отвечал остальным: номера разговоров харнеса */
  refused = new Set<string>();
  saved: any[] = [];
  bin = CODEX_BIN;
  /** молчавший архив отозвался отказом */
  free = () => {};
  private silent = new Promise<void>((r) => (this.free = r));
  private blocks = new Map<string, Buffer>();
  private url = "";
  /** история флота: принятые записи разговоров по местам; скрытое откатом она не показывает */
  private talks = new Map<string, Map<number, any>>();
  /** какие записи до истории не дошли */
  lost: (r: any) => boolean = () => false;
  async up(...more: Module[]): Promise<Stand> {
    const s = createServer((req, res) => {
      const body: Buffer[] = [];
      req.on("data", (d: Buffer) => body.push(d)).on("end", () => (req.method === "PUT" && this.blocks.set(req.url!, Buffer.concat(body)), res.writeHead(200).end(req.method === "PUT" ? "{}" : this.blocks.get(req.url!))));
    });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(s.address() as { port: number }).port}/`;
    return this.wire(await stand({ modules: [chat(), machine({ batch: this.batch }), points(), ...more], codex: () => this.bin }));
  }
  /** Host исчез и встал снова на той же папке. */
  async again(st: Stand): Promise<Stand> {
    return this.wire(await crashed(st, { modules: [chat(), machine(), points()] }));
  }
  wire(st: Stand): Stand {
    stands.push(st);
    const on = st.services.handlers;
    on["log.write"] = (f: any) => { for (const l of f.lines ?? f.files.flatMap((x: any) => x.lines)) { const r = JSON.parse(l); if (r.talk && r.seq) (this.talks.get(r.talk) ?? this.talks.set(r.talk, new Map()).get(r.talk)!).set(r.seq, r); } return {}; };
    on["session.history"] = (f: any) => {
      const all = visible([...(this.talks.get(f.talk)?.values() ?? [])].sort((a, b) => a.seq - b.seq)).filter((r) => !this.lost(r) && (!f.before || r.seq < f.before)), n = f.limit ?? 80;
      return { talk: f.talk, records: all.slice(-n), cut: all.length > n };
    };
    on["points.put"] = (f: any) => {
      if (this.answer === "отказывает" || this.refused.has(f.sid)) throw { word: "store_failed", message: "хранилище ответило 503" };
      if (this.answer === "молчит") return this.silent.then(() => { throw { word: "store_failed", message: "хранилище ответило 503" }; });
      const upload = Object.fromEntries(f.files.flatMap((x: any) => x.blocks).filter((b: string) => !this.blocks.has(`/${b}`)).map((b: string) => [b, this.url + b]));
      if (Object.keys(upload).length) return { upload, done: false };
      this.saved.push(f);
      return { upload: {}, done: true };
    };
    on["points.get"] = (f: any) => {
      const p = this.saved.filter((x) => (f.sid ? x.sid === f.sid : f.talk ? x.talk === f.talk : x.callsign === f.session)).at(-1);
      if (!p) throw { word: "not_found", message: "точек нет" };
      return {
        session: { sid: p.sid, machine: "laptop", callsign: p.callsign, cwd: p.cwd, serial: p.serial, point: p.point, last: 1, bytes: 0, spec: p.spec, ...(p.talk ? { talk: p.talk, seq: p.seq } : {}) },
        files: p.files.map((x: any) => ({ path: x.path, size: x.size, blocks: x.blocks.map((hash: string) => ({ hash, url: this.url + hash })) })),
      };
    };
    // команду delete программы codex изображает Node: пока на разговор ссылается другой, она отказывает
    put(join(st.home, "codex", "delete.js"), `const fs = require("fs"), id = process.argv[3]; if (fs.readdirSync("sessions", { recursive: true }).some((f) => f.endsWith(".jsonl") && !f.includes(id) && fs.readFileSync("sessions/" + f, "utf8").split("\\n")[0].includes('"history_base":{"thread_id":"' + id))) throw new Error("на разговор ссылаются"); for (const f of fs.readdirSync("sessions", { recursive: true })) if (f.endsWith(".jsonl") && (f.includes(id) || fs.readFileSync("sessions/" + f, "utf8").split("\\n")[0].includes('"parent_thread_id":"' + id))) fs.rmSync("sessions/" + f)`);
    return st;
  }
  /** Блок с этим текстом — в хранилище. */
  block(text: string): string {
    const hash = createHash("sha256").update(text).digest("hex");
    this.blocks.set(`/${hash}`, gzipSync(text));
    return hash;
  }
  /** Текст файла точки: из её блоков. */
  text(p: any, path: string): string {
    const f = p.files.find((x: any) => x.path === path);
    return Buffer.concat(f.blocks.map((b: string) => gunzipSync(this.blocks.get(`/${b}`)!))).toString("utf8");
  }
}
const logged = (st: Stand, msg = "memory_drop") => (st.journal() as any[]).filter((l) => l.msg === msg);
/** Проходы удаления — такт за тактом отправки журнала, — пока не случится what. Пока проход идёт, часы стоят: иначе под нагрузкой они пробегают
 *  его пределы раньше, чем ответит архив. */
const pass = (st: Stand, what: () => boolean, name: string) => until(() => what() || ((st.kernel.removed as any).cleaning || st.clock.advance(SHIP_MS), false), name);
/** Сутки прошли, и наступил час обхода: часы стенда не гоняют — за сутки у них тысячи чужих тактов. */
const aged = (st: Stand) => {
  (st.kernel.disk as any).db.exec("update dead set at = 0");
  (st.kernel.removed as any).next = 0;
};
/** Такт за тактом, сутки за сутками, пока не случится done. Точка, которую дописывать не нужно, строки в журнале не даёт: ждать нечего, кроме хода самих файловых операций. */
const later = async (st: Stand, what: string, done: () => boolean) => {
  for (let n = 0; !done(); n++) {
    if (n > 50_000) throw new Error(`не дождался — ${what}: ${JSON.stringify(logged(st))}`);
    aged(st);
    // отправка и обход идут — часы стоят: иначе они пробегают их пределы раньше ответа
    if (!(st.kernel.removed as any).cleaning && st.clock.pending().includes(SHIP_MS)) st.clock.advance(SHIP_MS);
    await new Promise((r) => setImmediate(r));
  }
};
/** Обход снял память разговора. */
const gone = (st: Stand, id: string) => later(st, `память ${id} убрана`, () => logged(st).some((l) => l.level === "info" && l.why.includes(id)));
const stayed = (st: Stand, id: string) => pass(st, () => logged(st).some((l) => l.word === "memory_kept" && l.why.includes(id)), `причина, почему память ${id} осталась`);
const remove = async (f: Fleet, st: Stand, cs = CS) => {
  expect((await st.request("session.remove", { to: cs }, PULT)).ok).toBe(true);
  f.bin = process.execPath;
};
/** Команда codex delete начата и стоит, пока её не отпустят. */
const held = (st: Stand) => {
  const dir = join(st.home, "codex"), script = join(dir, "delete.js"), at = (name: string) => join(dir, name);
  put(script, `require("fs").writeFileSync("entered", ""); while (!require("fs").existsSync("release")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); ${readFileSync(script, "utf8")}`);
  return { entered: async () => { while (!existsSync(at("entered"))) await new Promise((r) => setImmediate(r)); }, release: () => void put(at("release"), "") };
};
const pathOf = (p: any) => p.files.map((x: any) => x.path as string);

describe.each(ALL)("память убранной сессии и архив · %s", (h: H) => {
  const M = HARNESS[h];
  const open = async (f: Fleet) => {
    const st = await f.up(), { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "начало");
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    return { st, id, file };
  };

  it("архив принял — памяти на диске нет, с нею ушли субагенты: их файлы в последней точке; память соседнего разговора цела, строк убранной сессии не осталось", async () => {
    const f = new Fleet(), { st, id, file } = await open(f), kid = M.kid(st, id), { s: near } = await st.open("near", M.doc), theirs = M.talk(st, near.rec.sessionId, "сосед");
    await remove(f, st);
    await gone(st, id);
    expect([file, ...kid].filter(existsSync)).toEqual([]);
    expect(existsSync(theirs)).toBe(true);
    const last = f.saved.filter((p) => p.sid === id).at(-1), root = h === "claude" ? memoryDir(st.dir) : h === "agy" ? join(st.home, "agy", "antigravity-cli") : join(st.home, "codex");
    for (const k of [file, ...kid]) expect(pathOf(last)).toContain(relative(root, k).split("\\").join("/"));
    await until(() => st.kernel.disk.removedAll().length === 0, "список пуст");
  });

  it("архив отказал последней точке — файлы на месте, причина в журнале один раз; новый Host дописал точку со всеми словами, и тогда память ушла", async () => {
    const f = new Fleet(), { st, id, file } = await open(f);
    M.add(file, "последние слова");
    f.answer = "отказывает";
    await remove(f, st);
    await stayed(st, id);
    for (let i = 0; i < 5; i++) st.clock.advance(SHIP_MS), await st.request("machine.info", { to: "@laptop" }, PULT);
    expect(existsSync(file)).toBe(true);
    expect(logged(st).filter((l) => l.why.includes(id))).toMatchObject([{ level: "warn", word: "memory_kept", why: expect.stringContaining("503") }]);
    expect(st.kernel.disk.removedAll()).toMatchObject([{ session: { sessionId: id } }]);
    f.answer = "принимает";
    const next = await f.again(st), copied = file.replace(st.home, next.home);
    if (h === "codex") return void (await pass(next, () => f.saved.at(-1).files.length > 1 && f.text(f.saved.at(-1), pathOf(f.saved.at(-1))[0]).includes("последние слова"), "точка дописана"));
    await gone(next, id);
    expect(existsSync(copied)).toBe(false);
    if (h === "claude") expect(f.text(f.saved.at(-1), `${id}.jsonl`)).toContain("последние слова");
    expect(JSON.parse(f.text(f.saved.at(-1), "session.json"))).toMatchObject({ session: { sessionId: id, callsign: CS } });
  });

  it("архив отказал последней точке, а раньше принял другую — подъём сперва дописывает последнюю: сессия встаёт со всем прошлым, а не с ранней точкой поверх", async () => {
    const f = new Fleet(), { st, id, file } = await open(f);
    M.add(file, "последние слова");
    f.answer = "отказывает";
    await remove(f, st);
    await stayed(st, id);
    f.bin = CODEX_BIN;
    // архив ещё отказывает — подъём тоже: ранняя точка стёрла бы последние слова
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "back" }, source: { session: CS } }, PULT)).toMatchObject({ ok: false, error: "store_failed" });
    expect(words(file)).toContain("последние слова");
    f.answer = "принимает";
    const r = await st.request("session.open", { to: "@laptop", spec: { name: "back" }, source: { session: CS } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { callsign: "back@laptop" } });
    expect(r.result).not.toHaveProperty("failed");
    expect(words(file)).toContain("последние слова");
  });

  // чьё: проба приёмки 127-го поезда, 29 дек. (pmx6r0757-w1616) — признак переноса пропускал последнюю точку и здесь, на прежней машине
  it("отпускали на другую машину, а архив точку не принял, и сессию убрали: последние слова дописаны", async () => {
    const f = new Fleet(), { st, id, file } = await open(f);
    M.add(file, "последние слова");
    f.answer = "отказывает";
    expect((await st.request("points.save", { to: CS, move: true }, PULT)).ok).toBe(false);
    f.answer = "принимает";
    const n = f.saved.length;
    await remove(f, st);
    await st.kernel.removed.settled({ id });
    expect(f.saved.length - n).toBe(1);
    const last = f.saved.at(-1), path = pathOf(last).find((p: string) => p.includes(id))!;
    expect(last.files.find((x: any) => x.path === path).size).toBe(statSync(file).size);
  });

  it("точек не было ни одной: первая и последняя — та, что дописана при удалении", async () => {
    const f = new Fleet();
    f.answer = "отказывает";
    const st = await f.up(), { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "единственные слова");
    await remove(f, st);
    await stayed(st, id);
    expect([existsSync(file), f.saved.length]).toEqual([true, 0]);
    f.answer = "принимает";
    f.bin = CODEX_BIN;
    const { s: near } = await st.open("near", M.doc);
    await remove(f, st, near.callsign);
    await gone(st, id);
    expect(f.saved.filter((p) => p.sid === id)).toHaveLength(1);
  });

  // чьё: сведение pmx6r0757-w942 и w1155 — пустая точка вставала бы поверх последней с памятью, и подъём шёл бы без неё
  it("файлов памяти на диске уже нет, а архив к уходу не отвечал: последней остаётся точка с памятью", async () => {
    const f = new Fleet(), { st, id, file } = await open(f), good = f.saved.at(-1).point;
    f.answer = "отказывает";
    rmSync(file);
    await remove(f, st);
    f.answer = "принимает";
    await st.kernel.removed.settled({ id });
    expect([f.saved.filter((p) => p.sid === id).at(-1).point, st.kernel.disk.removedAll()]).toEqual([good, []]);
  });

  it("последняя точка уже несёт всю память: удаление ничего не дописывает", async () => {
    const f = new Fleet(), { st, id } = await open(f);
    await remove(f, st);
    await gone(st, id);
    expect(logged(st, "point").filter((l) => String(l.why).includes("дописана"))).toEqual([]);
  });

  // чьё: факт, 22 дек. — Codex хранит копию ссылкой на исходный разговор, копия Claude до своего первого хода стоит на нём же
  it("исходную убрали, копия жива: её память на месте, и копия поднимается новым процессом; ушла копия — ушла и память исходной", async () => {
    const f = new Fleet(), { st, id, file } = await open(f);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).result).toEqual({ callsign: "copy@laptop" });
    const { s: near } = await st.open("near", M.doc), theirs = M.talk(st, near.rec.sessionId, "сосед");
    await remove(f, st);
    await remove(f, st, near.callsign);
    // соседняя убрана после исходной: дошли до неё — исходную проход миновал
    await gone(st, near.rec.sessionId);
    expect([existsSync(theirs), existsSync(file)]).toEqual([false, true]);
    f.bin = CODEX_BIN;
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? [] : {}) });
    expect((await st.request("session.stop", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    await remove(f, st, "copy@laptop");
    await gone(st, id);
    expect(existsSync(file)).toBe(false);
  });

  it("копию убрали раньше исходной: разговор исходной уходит один раз и записей не остаётся", async () => {
    const f = new Fleet(), { st, id, file } = await open(f);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).result).toEqual({ callsign: "copy@laptop" });
    await remove(f, st, "copy@laptop");
    M.add(file, "после копии");
    await remove(f, st);
    await gone(st, id);
    expect([existsSync(file), logged(st).filter((l) => l.why.includes(id)).length, st.kernel.disk.removedAll()]).toEqual([false, 1, []]);
  });

  it("архив молчит дольше предела — это отказ: файлы на месте", async () => {
    const f = new Fleet(), { st, id, file } = await open(f);
    M.add(file, "последние слова");
    f.answer = "молчит";
    await remove(f, st);
    st.clock.advance(SHIP_MS);
    await st.clock.due(600_000);
    await stayed(st, id);
    expect(logged(st).at(-1).why).toContain("архив не принял последнюю точку за 10 мин");
    expect(existsSync(file)).toBe(true);
    f.free();
  });
});

// чьё: случайный опыт w884, 23 дек. 2026 — архив держит блоки отрезками по именам точек: имя назад, и уборка прежней точки портит новую
it("часы компьютера ушли назад на час: имя следующей точки всё равно позже прежнего", async () => {
  const f = new Fleet(), st = await f.up(), { s } = await st.open("site"), file = HARNESS.claude.talk(st, s.rec.sessionId, "начало");
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  const now = Date.now(), clock = vi.spyOn(Date, "now").mockImplementation(() => now - 3_600_000);
  try {
    HARNESS.claude.add(file, "ещё слова");
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  } finally {
    clock.mockRestore();
  }
  const [was, next] = f.saved.filter((p) => p.sid === s.rec.sessionId).slice(-2);
  expect(next.point > was.point).toBe(true);
});

// чьё: код — память убранной сессии бывает в сотни мегабайт, а на остановку у Host 30 секунд: недописанное начнёт следующий
it("архив молчит, пока дописывается точка убранной сессии: остановка Host её не ждёт", async () => {
  const f = new Fleet(), was = await f.up(), id = (await was.open("site")).s.rec.sessionId;
  HARNESS.claude.talk(was, id, "начало");
  f.answer = "отказывает";
  await remove(f, was);
  await stayed(was, id);
  f.answer = "молчит";
  const st = await f.again(was);
  await pass(st, () => st.services.of("points.put").length > 0, "точка дописывается");
  await st.kernel.shutdown("SIGTERM");
  expect(st.exits).toEqual([0]);
  f.free();
});

it("папку живой сессии сменили, процесс пишет в прежнюю: память в точке, и после удаления она там же", async () => {
  const f = new Fleet(), st = await f.up(), { s } = await st.open("site"), id = s.rec.sessionId, file = HARNESS.claude.talk(st, id, "начало");
  const other = realpathSync(mkdtempSync(join(tmpdir(), "sb-other-")));
  expect((await st.request("session.update", { to: CS, patch: { cwd: other } }, PULT)).ok).toBe(true);
  HARNESS.claude.add(file, "после смены папки");
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  expect(f.text(f.saved.at(-1), `${id}.jsonl`)).toContain("после смены папки");
  await remove(f, st);
  await gone(st, id);
  expect(existsSync(file)).toBe(false);
});

// чьё: решение code-chief, 23 дек. 2026 (pmx6r0757-w827) — разговор хранит флот, память модели на машине — ускорение; факт — дев-флот, 55 разговоров
// из 291 остались на диске: перед сменой прежняя модель дописывает суть, и в архиве её файла уже нет
it("прошлые разговоры сессии, до очистки: ушли вместе с ней, хоть архив и видел не всё", async () => {
  const f = new Fleet(), st = await f.up(), { s, proc } = await st.open("site"), ids = [s.rec.sessionId];
  const files = [HARNESS.claude.talk(st, ids[0]!, "первый")];
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  for (const n of [1, 2]) {
    const fresh = `1111111${n}-2222-4333-8444-555555555555`;
    proc.send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
    await until(() => s.rec.sessionId === fresh, "новый разговор");
    ids.push(fresh);
    files.push(HARNESS.claude.talk(st, fresh, `разговор ${n}`));
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  }
  HARNESS.claude.add(files[1]!, "хвост, которого архив не видел");
  await remove(f, st);
  for (const id of ids) await gone(st, id);
  expect(files.map(existsSync)).toEqual([false, false, false]);
});

describe.each(ALL)("сессия сменила программу и убрана · с %s", (h: H) => {
  const M = HARNESS[h], next = ALL[(ALL.indexOf(h) + 1) % ALL.length]!, N = HARNESS[next];
  /** Сессия начала на h и перешла на следующую программу; прежний файл архив не видел. */
  const moved = async (f: Fleet, said = "дальше") => {
    const st = await f.up(), { s } = await st.open("site", M.doc), was = s.rec.sessionId, old = M.talk(st, was, "начало");
    s.record({ kind: "in", from: PULT, text: "кодовое слово ГРАНАТ" });
    s.record({ kind: "in", from: PULT, text: said });
    s.record({ kind: "end", stop: "done" });
    expect((await st.request("session.update", { to: CS, patch: { key: "claude", model: "claude-fable-5-2", ...N.doc } }, PULT)).ok).toBe(true);
    await until(() => s.harness === next && s.state === "idle", "новая программа");
    const file = N.talk(st, s.rec.sessionId, "дальше");
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    return { st, s, was, old, file };
  };

  it("памяти обоих разговоров на диске нет; поднята из архива — на нынешней программе, а возврат к прежней начинается с сути, без ошибки", async () => {
    const f = new Fleet(), { st, s, was, old, file } = await moved(f), id = s.rec.sessionId;
    await remove(f, st);
    for (const x of [was, id]) await gone(st, x);
    expect([old, file].map(existsSync)).toEqual([false, false]);
    f.bin = CODEX_BIN;
    expect((await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, move: true } }, PULT)).result).toEqual({ callsign: CS });
    const live = st.kernel.sessions.get(CS)!;
    await until(() => live.state === "idle", "поднята");
    expect(live.harness).toBe(next);
    // ответ о смене приходит, когда ход о сути начат
    const back = st.request("session.update", { to: CS, patch: { key: "claude", model: "claude-fable-5-2", ...M.doc } }, PULT);
    // суть пишет нынешняя модель: разговора прежней на диске нет, и отдать его ей больше неоткуда
    const asked = () => JSON.stringify(next === "claude" ? st.proc(CS).inputs : next === "agy" ? st.agy(CS).prompts : st.codex(CS).turns).includes("gist");
    await until(asked, "просьба о сути");
    if (next === "claude") await st.turn(CS, [{ type: "assistant", uuid: "g1", message: { id: "m1", model: "claude-fable-5-2", content: [{ type: "text", text: "СУТЬ: слово ГРАНАТ" }] } }], "СУТЬ: слово ГРАНАТ");
    else for (const p of [next === "agy" ? st.agy(CS) : st.codex(CS)]) p.say("СУТЬ: слово ГРАНАТ"), p.end();
    expect((await back).ok).toBe(true);
    await until(() => live.harness === h && live.state === "idle", "прежняя программа");
    expect(live.rec.sessionId).not.toBe(was);
    expect((await st.request("message", { to: CS, text: "Какое слово?" }, PULT)).ok).toBe(true);
    const given = () => JSON.stringify(h === "claude" ? st.proc(CS).inputs : h === "agy" ? st.agy(CS).prompts : st.codex(CS).turns);
    await until(() => given().includes("Какое слово?"), "первый ввод прежней программы");
    expect(given()).toContain("СУТЬ: слово ГРАНАТ");
    expect(st.journal().filter((l: any) => l.level === "error")).toEqual([]);
  });

  // чьё: условие code-chief, 23 дек. — последняя запись дошла, а запись перед ней нет: разговор в истории не весь. Так бывает с записью длиннее пачки
  it("запись посреди разговора длиннее пачки: в истории её нет — прежняя память на месте и через сутки, нынешнюю подтвердил архив, и она ушла", async () => {
    const f = new Fleet();
    f.batch = 16_000;
    const { st, s, was, old, file } = await moved(f, "ы".repeat(20_000));
    await remove(f, st);
    await gone(st, s.rec.sessionId);
    expect([existsSync(old), existsSync(file)]).toEqual([true, false]);
    expect(logged(st, "log_ship")).toMatchObject([{ word: "line_too_long" }]);
    expect(logged(st).find((l) => l.word === "memory_kept" && l.why.includes(was)).why).toMatch(/в истории флота нет записи \d+/);
  });
});

// чьё: условие code-chief, 23 дек. — память прежней программы не уходит раньше, чем разговор целиком принят историей
it("история не принимает журнал машины: память ушедших разговоров ждёт на диске, сколько бы суток ни прошло; приняла — уходит", async () => {
  const f = new Fleet(), st = await f.up(), M = HARNESS.claude, { s, proc } = await st.open("site", M.doc), was = s.rec.sessionId, old = M.talk(st, was, "начало"), fresh = "11111111-2222-4333-8444-555555555555";
  proc.send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
  await until(() => s.rec.sessionId === fresh, "новый разговор");
  const write = st.services.handlers["log.write"]!;
  st.services.handlers["log.write"] = () => { throw { word: "analytics_unavailable", message: "ClickHouse ответил 503" }; };
  s.record({ kind: "end", stop: "done" });
  await remove(f, st);
  for (let n = 0; n < 50; n++) aged(st), st.clock.advance(60_000), await new Promise((r) => setImmediate(r));
  expect([existsSync(old), logged(st)]).toEqual([true, []]);
  st.services.handlers["log.write"] = write;
  for (let n = 0; !logged(st).some((l) => l.why.includes(was)) && n < 50_000; n++) aged(st), st.clock.advance(60_000), await new Promise((r) => setImmediate(r));
  expect(existsSync(old)).toBe(false);
});

// чьё: разбор code-4 и code-tests, 23 дек. — поднятая сессия снова называет разговор, и удаление его не касается
it.each(ALL)("убрали и подняли из архива раньше обхода: память на месте и через сутки; убрали снова — уходит · %s", async (h: H) => {
  const f = new Fleet(), st = await f.up(), M = HARNESS[h], { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "начало");
  s.record({ kind: "mark", what: "clear" });
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  await remove(f, st);
  f.bin = CODEX_BIN;
  expect((await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, move: true } }, PULT)).result).toEqual({ callsign: CS });
  // обход уже ходил: соседней, убранной вместе с нею, нет
  const { s: near } = await st.open("near", M.doc), theirs = M.talk(st, near.rec.sessionId, "сосед");
  await remove(f, st, near.callsign);
  await gone(st, near.rec.sessionId);
  expect([existsSync(theirs), existsSync(file)]).toEqual([false, true]);
  await remove(f, st);
  await gone(st, id);
  expect(existsSync(file)).toBe(false);
});

// чьё: чтение code-3, 23 дек. — обход застаёт разговор между укладкой его файлов и записью сессии, которая их назовёт
it.each(ALL)("обход прошёл, пока убранную поднимают из архива · %s: положенные файлы на месте; подъём не вышел — через сутки их нет", async (h: H) => {
  const f = new Fleet(), M = HARNESS[h];
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  let hold = false, fail = false;
  const slow: Module = { name: "slow", doc: async () => { if (hold) await gate; if (fail) throw new Refusal("bad_input", "не вышло"); } };
  const st = await f.up(slow), { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "начало");
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  await remove(f, st);
  await st.kernel.removed.settled({ id });
  aged(st);
  f.bin = CODEX_BIN;
  hold = true;
  const opened = st.request("session.open", { to: "@laptop", spec: { name: "back" }, source: { session: CS } }, PULT);
  await until(() => st.services.of("points.get").length > 0, "точку спросили");
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  f.bin = process.execPath;
  await st.kernel.removed.clean();
  expect(existsSync(file)).toBe(true);
  fail = true;
  release();
  expect((await opened).ok).toBe(false);
  await gone(st, id);
  expect(existsSync(file)).toBe(false);
});

// чьё: приёмка pmx6r0757-w942 (code-triage, 23 дек.) — подъём кладёт те же файлы, пока обход их снимает: память без отметки лежала бы вечно
it("пока обход снимал память, её положили заново: номер остаётся в списке ушедших со своим новым часом", async () => {
  const f = new Fleet(), st = await f.up(), M = HARNESS.claude, { s } = await st.open("site", M.doc), id = s.rec.sessionId, { disk, removed } = st.kernel, { key } = s.rec.spec;
  M.talk(st, id, "начало");
  await remove(f, st);
  await removed.settled({ id });
  aged(st);
  const now = st.clock.now(), engine = (st.kernel as any).engine({ key }), drop = engine.memory.drop;
  engine.memory.drop = async (x: string) => (await drop(x), disk.bury([{ id: x, key }], now));
  await removed.clean();
  engine.memory.drop = drop;
  expect(disk.dead(now)).toEqual([{ id, key, at: now }]);
});

/** Непрерывная сессия со сводкой V1 в архиве; пишет V2, и её убирают, пока архив отказывает: последняя точка ждёт. more — дальше точки
 *  ушёл и разговор. */
const owing = async (f: Fleet, st: Stand, more = false) => {
  const M = HARNESS.claude, { s } = await st.open("site", { ...M.doc, persist: st.clock.now() + 8 * 3_600_000 }), { serial, sessionId: id } = s.rec, sheet = join(st.home, "persist", `${serial}.md`);
  const file = M.talk(st, id, "начало");
  writeFileSync(sheet, "V1");
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  writeFileSync(sheet, "V2");
  if (more) M.add(file, "дальше");
  f.answer = "отказывает";
  await remove(f, st);
  await pass(st, () => logged(st).some((l) => l.word === "memory_kept" && l.why.includes(id)), "архив отказал последней точке");
  return { serial, id, sheet, path: `host/persist/${serial}.md` };
};

// чьё: совет prod97 (Astra), 25 дек. — изменилась одна сводка, и архив счёл прежнюю точку последней (pmx6r0757-w1511)
it("с прошлой точки изменилась одна сводка: в архиве — новая, и только потом файл снят", async () => {
  const f = new Fleet(), st = await f.up(persist()), { sheet, path } = await owing(f, st);
  expect(readFileSync(sheet, "utf8")).toBe("V2");
  f.answer = "принимает";
  await pass(st, () => !st.kernel.disk.removedAll().length, "последняя точка принята");
  expect(f.text(f.saved.at(-1), path)).toBe("V2");
  expect(existsSync(sheet)).toBe(false);
});

// чьё: совет prod97 (Astra), 25 дек. — сессию перенесли и вернули, а прежняя её запись здесь ещё ждала архива (pmx6r0757-w1511)
it.each(["на другой машине у неё начат новый разговор харнеса", "проход по убранным уже шёл"])("уборка прежней записи не трогает сводку вернувшейся сессии · %s", async (how) => {
  const f = new Fleet(), st = await f.up(persist()), { disk, removed } = st.kernel, passing = how.startsWith("проход");
  if (passing) {
    // её запись — раньше: проход стоит на ней, пока возвращается другая
    const { s } = await st.open("early", HARNESS.claude.doc);
    HARNESS.claude.talk(st, s.rec.sessionId, "начало");
    f.refused.add(s.rec.sessionId);
    await remove(f, st, "early@laptop");
    f.bin = CODEX_BIN;
  }
  const { serial, id, sheet, path } = await owing(f, st, true), there = "site@server";
  await until(() => !(removed as any).cleaning, "проход кончился");
  // точка, которую сняла другая машина: сводка в ней уже третья
  f.answer = "принимает";
  const last = f.saved.findLast((x) => x.serial === serial), sid = passing ? id : randomUUID();
  const back = { ...last, callsign: there, sid, point: "p-there", files: last.files.map((x: any) => (x.path === path ? { ...x, size: 2, blocks: [f.block("V3")] } : x)) };
  f.saved.push(back);
  st.services.handlers["points.save"] = () => ({ point: back.point });
  st.services.handlers["session.remove"] = () => ({});
  let release = () => {}, held: Promise<void> | undefined;
  if (passing) {
    const { archive } = (st.kernel as any).sole("archive"), was = archive.put, gate = new Promise<void>((r) => (release = r));
    archive.put = async (image: any) => {
      if (image.who.serial !== serial) await gate;
      return was(image);
    };
    (removed as any).refused.clear();
    (removed as any).owing = true;
    held = removed.clean();
  }
  expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: there, move: true } }, PULT)).toMatchObject({ ok: true, result: { callsign: CS } });
  expect(st.kernel.sessions.get(CS)!.rec.serial).toBe(serial);
  release();
  aged(st);
  await (held ?? removed.clean());
  expect(disk.removedAll().map((r) => r.session.serial)).not.toContain(serial);
  expect(readFileSync(sheet, "utf8")).toBe("V3");
});

// чьё: случай code-3, 23 дек. — сессия сама запустила программу модели: разговор флот не вёл, в архиве и истории его нет
it.each(ALL)("разговор, которого флот не вёл, обход не трогает · %s", async (h: H) => {
  const f = new Fleet(), st = await f.up(), M = HARNESS[h], { s } = await st.open("site", M.doc), id = s.rec.sessionId, alien = "019b0000-7777-7222-8333-444444444444";
  const file = M.talk(st, id, "начало"), theirs = M.talk(st, alien, "чужой");
  await remove(f, st);
  await gone(st, id);
  expect([existsSync(file), existsSync(theirs)]).toEqual([false, true]);
});

// чьё: проба code-2, 23 дек. 2026, dev-lin — исходный разговор копии на agy остался на диске навсегда: agy при запуске переписал его служебный файл;
// условия code-chief — исходный уходит с последней копией, и только тот, что положила из архива сама машина
it.each(ALL)("копия поднята из точки, её программа переписала исходный разговор · %s: копия жива — исходный на месте, и она встаёт новым процессом; убрана последняя — ушло всё", async (h: H) => {
  const f = new Fleet(), st = await f.up(), M = HARNESS[h], { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "начало");
  s.record({ kind: "mark", what: "clear" });
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  await remove(f, st);
  await gone(st, id);
  f.bin = CODEX_BIN;
  const sid = f.saved.at(-1).sid;
  for (const name of ["one", "two"]) expect((await st.request("session.open", { to: "@laptop", spec: { name }, source: { session: CS } }, PULT)).result).toEqual({ callsign: `${name}@laptop` });
  expect([sid, existsSync(file)]).toEqual([id, true]);
  M.add(file, "строка самой программы");
  const wipes = () => logged(st).filter((l) => l.level === "info" && l.why.includes(id)).length, first = st.kernel.sessions.get("one@laptop")!.rec.sessionId;
  await remove(f, st, "one@laptop");
  await gone(st, first);
  f.bin = CODEX_BIN;
  expect([wipes(), existsSync(file)]).toEqual([1, true]);
  for (const type of ["session.stop", "session.start"]) expect((await st.request(type, { to: "two@laptop" }, PULT)).ok).toBe(true);
  const two = st.kernel.sessions.get("two@laptop")!;
  await until(() => two.state === "idle", "копия встала новым процессом");
  await remove(f, st, "two@laptop");
  await later(st, "исходный убран", () => wipes() === 2);
  expect(existsSync(file)).toBe(false);
  await pass(st, () => st.kernel.disk.removedAll().length === 0, "записей нет");
});

// чьё: условие code-chief, 23 дек. 2026 (pmx6r0757-w835) — прошлая память уходит у каждой программы и от каждой причины, и вернуться к ней можно
describe.each(ALL.flatMap((h) => (["очистка", "откат", "смена программы"] as const).map((why) => [h, why] as const)))("прошлый разговор убранной сессии · %s · %s", (h, why) => {
  const M = HARNESS[h];
  /** Память разговора на диске: Codex стенда пишет её сам, за Claude и Antigravity пишет тест. */
  const fileOf = (st: Stand, id: string) => {
    if (h !== "codex") return M.talk(st, id, "слово ГРАНАТ");
    const dir = join(st.home, "codex", "sessions");
    return join(dir, (readdirSync(dir, { recursive: true }) as string[]).find((f) => f.endsWith(`${id}.jsonl`))!);
  };
  const turn = async (st: Stand, text: string) => {
    const s = st.kernel.sessions.get(CS)!, ends = () => st.talk().filter((r) => r.kind === "end").length, was = ends();
    expect((await st.request("message", { to: CS, text }, PULT)).ok).toBe(true);
    if (h === "claude") await st.settle(CS), await st.turn(CS, [{ type: "assistant", uuid: randomUUID(), message: { id: randomUUID(), model: "claude-fable-5-2", content: [{ type: "text", text: "ок" }] } }], "ок");
    else {
      const p = h === "codex" ? st.codex(CS) : st.agy(CS);
      await until(() => p.busy, "ход начат");
      p.say("ок"), p.end();
    }
    await until(() => ends() > was && s.state === "idle", "ход кончен");
  };

  it("файлов разговора на диске нет, хоть архив и не видел конца прошлого", async () => {
    const f = new Fleet(), st = await f.up(), { s } = await st.open("site", M.doc);
    await turn(st, "слово ГРАНАТ");
    await turn(st, "лишнее");
    const was = s.rec.sessionId, old = fileOf(st, was);
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    const ins = st.talk().filter((r) => r.kind === "in").map((r) => r.id!);
    if (h === "claude") (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionMessages" ? ins.flatMap((uuid, n) => [{ type: "user", uuid, message: { role: "user", content: `слово ${n}` } }, { type: "assistant", uuid: `a${n}`, message: { role: "assistant", content: [{ type: "text", text: "ок" }] } }]) : {}) });
    if (why === "смена программы") {
      const moved = st.request("session.update", { to: CS, patch: { key: "claude", model: "claude-fable-5-2", ...HARNESS[h === "claude" ? "agy" : "claude"].doc } }, PULT);
      // прежняя модель сперва пишет суть
      await until(() => JSON.stringify(h === "claude" ? st.proc(CS).inputs : h === "agy" ? st.agy(CS).prompts : st.codex(CS).turns).includes("gist"), "просьба о сути");
      if (h === "claude") await st.turn(CS, [{ type: "assistant", uuid: "g1", message: { id: "m1", model: "claude-fable-5-2", content: [{ type: "text", text: "СУТЬ" }] } }], "СУТЬ");
      else for (const p of [h === "codex" ? st.codex(CS) : st.agy(CS)]) await until(() => p.busy, "суть пишется"), p.say("СУТЬ"), p.end();
      expect((await moved).ok).toBe(true);
    } else expect(await st.request("session.rewind", { to: CS, ...(why === "откат" ? { upto: ins[1] } : {}) }, PULT)).toMatchObject({ ok: true });
    // новый разговор после очистки Claude Code называет сам процесс
    if (h === "claude" && why === "очистка") st.proc(CS).send({ type: "system", subtype: "init", session_id: "11111111-2222-4333-8444-555555555555", model: "m" });
    // откат у Claude Code и Codex остаётся в том же разговоре, у Antigravity он — ветка; остальное начинает новый у всех
    const same = why === "откат" && h !== "agy";
    await until(() => s.state === "idle" && (s.rec.sessionId === was) === same, "перемена");
    expect((s.rec.old ?? []).some((o) => o.id === was)).toBe(!same);
    M.add(old, "конец, которого архив не видел");
    await remove(f, st);
    for (const x of new Set([was, s.rec.sessionId])) await gone(st, x);
    expect(existsSync(old)).toBe(false);
    expect(st.journal().filter((l: any) => l.level === "error")).toEqual([]);
  });
});

// чьё: условие code-chief, 23 дек. 2026 (pmx6r0757-w835); факт — дев-флот: за 10 минут убрано 60 сессий, а стёрто 0 — проход перечитывал старые отказы
it("память, которой отказано, не стоит впереди свежей: проход стирает свежую, а из отказанных перечитывает одну — ту, что ждёт дольше; причина ушла — уходят все", async () => {
  const f = new Fleet(), st = await f.up(), M = HARNESS.claude, stuck: string[] = [], over = () => until(() => !(st.kernel.removed as any).cleaning, "проход кончен");
  for (const name of ["one", "two", "three"]) {
    const { s } = await st.open(name, M.doc), id = s.rec.sessionId, file = M.talk(st, id, name);
    expect((await st.request("points.save", { to: s.callsign }, PULT)).ok).toBe(true);
    M.add(file, "конец");
    f.answer = "отказывает";
    await remove(f, st, s.callsign);
    await stayed(st, id);
    await over();
    f.answer = "принимает";
    stuck.push(id);
  }
  // чьи файлы проход читает: точка живой сессии субагентов не берёт
  const memory = st.kernel.engine(M.doc).memory, files = memory.files.bind(memory), read: string[] = [];
  memory.files = (id, kids) => (kids && read.push(id), files(id, kids));
  // первую не пробовали дольше всех; вторую перечитал проход, на котором отказали третьей
  for (const [n, next] of [stuck[0], stuck[2]].entries()) {
    const { s } = await st.open(`fresh${n}`, M.doc), id = s.rec.sessionId;
    M.talk(st, id, "свежий");
    expect((await st.request("points.save", { to: s.callsign }, PULT)).ok).toBe(true);
    const put = st.services.handlers["points.put"]!;
    st.services.handlers["points.put"] = (x: any) => { if (stuck.includes(x.sid)) throw { word: "store_failed", message: "хранилище ответило 503" }; return put(x); };
    read.length = 0;
    await remove(f, st, s.callsign);
    await gone(st, id);
    await over();
    expect(read).toEqual([id, next]);
    st.services.handlers["points.put"] = put;
  }
  const { s } = await st.open("last", M.doc);
  await remove(f, st, s.callsign);
  for (const id of stuck) await gone(st, id);
});

// чьё: факт — гонка, найденная под нагрузкой 23 дек. 2026: пачка журнала уже в пути, сессия пишет последнюю запись и уходит; проход после этой пачки
// конца разговора в истории не находил, и память ждала удаления другой сессии
it.each(ALL)("сессию убрали, пока пачка журнала в пути · %s: последняя запись уйдёт следующей — это не отказ, память уходит сама", async (h) => {
  const f = new Fleet(), st = await f.up(), { s } = await st.open("site", HARNESS[h].doc), id = s.rec.sessionId, file = HARNESS[h].talk(st, id, "начало");
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  const write = st.services.handlers["log.write"]!;
  let go!: () => void, held = false;
  const passed = new Promise<void>((r) => (go = r));
  st.services.handlers["log.write"] = async (x: any) => { held ||= JSON.stringify(x).includes("пачка в пути"); signal(); await passed; return write(x); };
  s.record({ kind: "in", from: PULT, text: "пачка в пути" });
  s.record({ kind: "end", stop: "done" });
  await until(() => held || (st.clock.advance(SHIP_MS), false), "пачка в пути");
  s.record({ kind: "mark", what: "clear" });
  await remove(f, st);
  go();
  await gone(st, id);
  expect(existsSync(file)).toBe(false);
  expect(logged(st).filter((l) => l.level === "warn")).toEqual([]);
});

// чьё: факт — `codex delete` отказывает, пока на разговор ссылается более поздний, чей бы он ни был (опыт 22 дек. 2026)
it("codex: на разговоре убранной сессии стоит чужой более поздний — он ждёт, а с уходом того уходит", async () => {
  const f = new Fleet(), st = await f.up(), M = HARNESS.codex, root = "019b0000-3333-7222-8333-444444444444";
  /** Разговор, начатый на другом: первая строка называет, чьё у него начало. */
  const on = (id: string, base: string) => put(M.talk(st, id, ""), head(id, { history_base: { thread_id: base, end_byte_offset: statSync(M.talk(st, base, base)).size } }) + `{"слова":"${id}"}\n`);
  const first = M.talk(st, root, root), { s } = await st.open("site", M.doc), { s: late } = await st.open("late", M.doc);
  const id = s.rec.sessionId, files = [first, on(id, root)];
  files.push(put(M.talk(st, late.rec.sessionId, ""), head(late.rec.sessionId, { history_base: { thread_id: id, end_byte_offset: statSync(files[1]!).size } }) + '{"слова":"поздний"}\n'));
  for (const to of [CS, late.callsign]) expect((await st.request("points.save", { to }, PULT)).ok).toBe(true);
  await remove(f, st);
  await later(st, "codex отказал", () => logged(st).some((l) => l.word === "memory_kept" && l.why.includes(id)));
  expect(files.map(existsSync)).toEqual([true, true, true]);
  await remove(f, st, late.callsign);
  await gone(st, id);
  // начало цепочки флот не вёл: оно остаётся
  expect(files.map(existsSync)).toEqual([true, false, false]);
});

// чьё: проба code-triage, 23 дек. — «последняя точка убранной» дописывалась за живую сессию: с её нынешними файлами, но старым местом
it.each(ALL)("убрали и сразу подняли ею же, она пошла дальше, рядом открыли её копию · %s: за живую сессию ничего не дописано, её память и после прохода на месте", async (h: H) => {
  const f = new Fleet(), st = await f.up(), M = HARNESS[h], { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "начало");
  s.record({ kind: "mark", what: "clear" });
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  const first = f.saved.at(-1);
  expect((await st.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
  expect((await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, move: true } }, PULT)).result).toEqual({ callsign: CS });
  const live = st.kernel.sessions.get(CS)!, lead = live.rec.sessionId;
  expect(st.kernel.disk.removedAll()).toEqual([]);
  M.add(file, "новые слова живой");
  for (let i = 0; i < 6; i++) live.record({ kind: "mark", what: "clear" });
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  const n = f.saved.length;
  expect(f.saved.at(-1)).toMatchObject({ sid: lead, seq: live.rec.seq });
  M.add(file, "самое новое, точки ещё нет");
  await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { talk: first.talk } }, PULT);
  for (let i = 0; i < 4; i++) st.clock.advance(SHIP_MS), await st.request("machine.info", { to: "@laptop" }, PULT);
  expect(f.saved.slice(n).filter((p) => p.sid === lead && p.seq < live.rec.seq!)).toEqual([]);
  expect(words(file)).toContain("самое новое");
});

// чьё: приёмка code-triage, 23 дек. — битая память на диске отказывала в подъёме навсегда, хотя хорошая точка в архиве есть
it.each(["agy", "codex"] as const)("память убранной сессии на диске битая · %s: причина названа, а подъём идёт из последней точки архива — с предупреждением", async (h) => {
  const f = new Fleet(), st = await f.up(), M = HARNESS[h], { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "хорошие слова");
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  f.answer = "отказывает";
  await remove(f, st);
  if (h === "agy") writeFileSync(file, "не база");
  else writeFileSync(file.replace(id, `${id}_019b0000-8888-7222-8333-444444444444`), head(id, { history_base: { thread_id: "019b0000-9999-7222-8333-444444444444", end_byte_offset: 1 } }));
  await stayed(st, id);
  f.answer = "принимает";
  f.bin = CODEX_BIN;
  const r = await st.request("session.open", { to: "@laptop", spec: { name: "back" }, source: { session: CS } }, PULT);
  expect(r.result).toEqual({ callsign: "back@laptop" });
  expect(logged(st).filter((l) => l.word === "memory_broken")).toMatchObject([{ level: "warn", why: expect.stringContaining("подъём идёт из последней точки архива") }]);
  expect(words(file)).toContain("хорошие слова");
});

// чьё: совет prod67 (Opus), 23 дек. — имена проб и кодеров повторяются, и отказ архива по давней тёзке не давал поднять свежую
describe.each(ALL)("две убранные с одним именем · %s", (h) => {
  const M = HARNESS[h];
  async function pair(): Promise<{ f: Fleet; st: Stand; old: string; id: string; file: string }> {
    const f = new Fleet(), st = await f.up(), one = async (word: string) => {
      const { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, `${word}: начало`);
      expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
      M.add(file, `${word}: последнее`);
      f.refused.add(id);
      await remove(f, st);
      await stayed(st, id);
      f.bin = CODEX_BIN;
      return { id, file };
    };
    const { id: old } = await one("давняя");
    return { f, st, old, ...(await one("свежая")) };
  }
  const raise = (st: Stand) => st.request("session.open", { to: "@laptop", spec: { name: "back" }, source: { session: CS } }, PULT);

  it.each([["ещё в списке", false], ["уже в архиве, и записи о ней нет", true]])("архив отказывает давней, свежая %s — по имени поднимается свежая", async (_what, passed) => {
    const { f, st, old, id, file } = await pair();
    f.refused.delete(id);
    if (passed) {
      const { s: near } = await st.open("near", M.doc);
      await remove(f, st, near.callsign);
      await gone(st, id);
      f.bin = CODEX_BIN;
      expect(st.kernel.disk.removedAll().map((r) => r.session.sessionId)).toEqual([old]);
    }
    expect((await raise(st)).result).toEqual({ callsign: "back@laptop" });
    expect(f.saved.at(-1).sid).toBe(id);
    expect(words(file)).toContain("свежая: последнее");
  });

  it("архив отказывает давней, а с её именем идёт живая — копия живой по имени открывается", async () => {
    const f = new Fleet(), st = await f.up(), { s } = await st.open("site", M.doc);
    M.talk(st, s.rec.sessionId, "давняя");
    f.refused.add(s.rec.sessionId);
    await remove(f, st);
    await stayed(st, s.rec.sessionId);
    f.bin = CODEX_BIN;
    const { s: live } = await st.open("site", M.doc);
    M.talk(st, live.rec.sessionId, "живая");
    live.record({ kind: "mark", what: "clear" });
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).result).toEqual({ callsign: "copy@laptop" });
  });

  // чьё: проба приёмки code-triage, 23 дек. — точка архива ложилась поверх слов, которых он не принял, и их не оставалось нигде
  it.each([["живая", true], ["убранная", false]])("копия давней по разговору, её имя теперь носит %s: архив отказал — отказ, слова и запись целы; принял — дописана и открыта", async (_what, live) => {
    const f = new Fleet(), st = await f.up(), { s } = await st.open("site", M.doc), old = s.rec.sessionId, file = M.talk(st, old, "давняя: начало");
    s.record({ kind: "mark", what: "clear" });
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    const { talk } = s.rec;
    M.add(file, "давняя: последнее");
    f.refused.add(old);
    await remove(f, st);
    await stayed(st, old);
    f.bin = CODEX_BIN;
    const { s: next } = await st.open("site", M.doc);
    M.talk(st, next.rec.sessionId, "новая");
    if (!live) {
      await remove(f, st);
      f.bin = CODEX_BIN;
    }
    const copy = () => st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { talk } }, PULT);
    expect(await copy()).toMatchObject({ ok: false, error: "store_failed" });
    expect(words(file)).toContain("давняя: последнее");
    expect(st.kernel.disk.removedAll().map((r) => r.session.sessionId)).toContain(old);
    f.refused.delete(old);
    const n = f.saved.filter((p) => p.sid === old).length;
    expect((await copy()).result).toEqual({ callsign: "copy@laptop" });
    expect(f.saved.filter((p) => p.sid === old)).toHaveLength(n + 1);
  });

  it("архив отказывает свежей — подъём по имени отказан: давнюю вместо неё не поднимают", async () => {
    const { f, st, old } = await pair();
    f.refused.delete(old);
    expect((await raise(st)).error).toBe("store_failed");
  });
});

// чьё: приёмка code-triage, 23 дек. — прежняя машина дописывала субагентов своей точкой, когда сессия уже шла на новой
it.each(["agy", "codex"] as const)("перенос сессии с субагентом · %s: точка переноса несёт и его, после удаления прежняя машина ничего не дописывает", async (h) => {
  const f = new Fleet(), st = await f.up(), M = HARNESS[h], { s } = await st.open("site", M.doc), id = s.rec.sessionId;
  M.talk(st, id, "начало");
  const kid = M.kid(st, id);
  expect((await st.request("points.save", { to: CS, move: true }, PULT)).ok).toBe(true);
  const n = f.saved.length;
  expect(pathOf(f.saved.at(-1)).some((p: string) => p.includes(KID))).toBe(true);
  await remove(f, st);
  await gone(st, id);
  expect([kid.filter(existsSync), f.saved.length]).toEqual([[], n]);
});

// чьё: проба code-3, 23 дек. 2026 — принятые записи убраны через трое суток, а проход считал последнюю неотправленной вечно
it.each(ALL)("сессия молчала пять суток, её записей на машине уже нет, и её убрали: память уходит · %s", async (h: H) => {
  const f = new Fleet(), st = await f.up(), M = HARNESS[h], { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "начало");
  s.record({ kind: "in", from: PULT, text: "привет" });
  s.record({ kind: "end", stop: "done" });
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  const { s: near } = await st.open("near", M.doc);
  const tick = (what: () => boolean, name: string) => until(() => what() || (st.clock.advance(SHIP_MS), false), name);
  st.clock.advance(5 * 86_400_000);
  near.record({ kind: "end", stop: "done" });
  await tick(() => st.kernel.talk.end(s.rec.talk!).seq === 0, "записи убраны с машины");
  await remove(f, st);
  await gone(st, id);
  expect(existsSync(file)).toBe(false);
});

// чьё: слово владельца 22 дек. — «Удалять с диска»: память убранной сессии лежит ещё сутки, потом уходит сама
describe.each(ALL)("убранная сессия до и после срока · %s", (h: H) => {
  const M = HARNESS[h];
  const open = async (said: string) => {
    const f = new Fleet();
    const st = await f.up(), { s } = await st.open("site", M.doc), id = s.rec.sessionId, file = M.talk(st, id, "начало");
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    M.add(file, said);
    return { f, st, id, file };
  };

  it("сутки не прошли — файлы и её, и субагента целы, хоть обход и был; прошли — их нет, а последняя точка несёт последние слова", async () => {
    const { f, st, id, file } = await open("последние слова"), kid = M.kid(st, id);
    await remove(f, st);
    await st.kernel.removed.settled({ id });
    // час обхода пришёл, а сутки с ухода — нет
    (st.kernel.removed as any).next = 0;
    await st.kernel.removed.clean();
    expect((st.kernel.removed as any).next).toBeGreaterThan(0);
    expect([file, ...kid].map(existsSync)).toEqual([file, ...kid].map(() => true));
    await gone(st, id);
    expect(existsSync(file)).toBe(false);
    const last = f.saved.filter((p) => p.sid === id).at(-1);
    expect(f.text(last, pathOf(last)[0])).toContain("последние слова");
  });
});

// чьё: приёмка code-trim 23 дек. 2026: по позывному архив отдаёт давнюю, когда у её новой тёзки своей точки нет
describe.each(ALL)("убранная и её тёзка · %s", (h) => {
  it("архив отказал обеим, новая ушла без единого ответа; архив ожил — подъём по имени последних слов давней не теряет", async () => {
    const M = HARNESS[h], f = new Fleet(), st = await f.up(), { s } = await st.open("site", M.doc), old = s.rec.sessionId, file = M.talk(st, old, "давняя: начало");
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    M.add(file, "давняя: последнее");
    f.answer = "отказывает";
    await remove(f, st);
    await stayed(st, old);
    f.bin = CODEX_BIN;
    await st.open("site", M.doc);
    await remove(f, st);
    f.bin = CODEX_BIN;
    f.answer = "принимает";
    await st.request("session.open", { to: "@laptop", spec: { name: "back" }, source: { session: CS } }, PULT);
    const kept = f.saved.filter((x) => x.sid === old).some((x) => pathOf(x).some((p: string) => p.includes(old) && f.text(x, p).includes("последнее")));
    expect(words(file).includes("давняя: последнее") || kept).toBe(true);
  });
});

// чьё: факт, 26 дек. 2026 — пробы совета перед выкладкой: обход снимал с диска память, которую в это время поднимали
describe("обход и подъём того же разговора", () => {
  const back = (st: Stand) => st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, move: true } }, PULT);
  /** Сессия Codex убрана, и обход уже снимает её память: команда стоит. */
  const dropping = async (...more: Module[]) => {
    const f = new Fleet(), st = await f.up(...more), { s } = await st.open("site", HARNESS.codex.doc), id = s.rec.sessionId, file = HARNESS.codex.talk(st, id, "начало");
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    await remove(f, st);
    await st.kernel.removed.settled({ id });
    const hold = held(st);
    aged(st);
    const sweep = st.kernel.removed.clean();
    await hold.entered();
    return { f, st, id, file, hold, sweep };
  };

  it("пока снимали соседа, разговор поднимали: его сутки начались заново, обход его миновал", async () => {
    const f = new Fleet(), st = await f.up(), { s: near } = await st.open("near", HARNESS.codex.doc), { s } = await st.open("site"), id = s.rec.sessionId;
    HARNESS.codex.talk(st, near.rec.sessionId, "сосед");
    const file = HARNESS.claude.talk(st, id, "начало"), { disk, removed } = st.kernel;
    await remove(f, st, near.callsign);
    await removed.settled({ id: near.rec.sessionId });
    st.clock.advance(1);
    await remove(f, st);
    await removed.settled({ id });
    const hold = held(st);
    // сосед — раньше: обход идёт от давних
    (disk as any).db.exec("update dead set at = at - (select min(at) from dead)");
    (removed as any).next = 0;
    const sweep = removed.clean();
    await hold.entered();
    const raised = back(st);
    await until(() => st.clock.pending().includes(30_000), "подъём ждёт");
    hold.release();
    await sweep;
    expect((await raised).ok).toBe(true);
    expect([near.rec.sessionId, id].map((x) => logged(st).some((l) => l.why.includes(x)))).toEqual([true, false]);
    expect(existsSync(file)).toBe(true);
  });

  it("память снимают, а её сессию поднимают: подъём ждёт конца; не дождался за 30 с — отказ, а не разговор на полустёртом", async () => {
    const { f, st, id, file, hold, sweep } = await dropping(), late = back(st);
    await st.clock.due(30_000);
    expect(await late).toMatchObject({ ok: false, error: "timeout" });
    const next = back(st);
    await until(() => st.clock.pending().includes(30_000), "подъём ждёт");
    hold.release();
    await sweep;
    f.bin = CODEX_BIN;
    expect((await next).ok).toBe(true);
    expect([words(file).includes("начало"), st.kernel.sessions.get(CS)!.rec.sessionId]).toEqual([true, id]);
  });

  // чьё: факт, 27 дек. 2026 — Codex хранит копию ссылкой на исходный разговор, и его команда проверяет ссылки до удаления, а не в нём
  it("копию поднимают, пока снимают соседа, а следующей снимут её исходную: копия ждёт соседа и ложится раньше — исходную программа не отдаёт, копия встаёт новым процессом", async () => {
    const f = new Fleet(), st = await f.up(), { s } = await st.open("site", HARNESS.codex.doc), { s: near } = await st.open("near", HARNESS.codex.doc), { removed, disk } = st.kernel, copy = "copy@laptop";
    const talk = async (to: string) => {
      expect((await st.request("message", { to, text: "слово" }, PULT)).ok).toBe(true);
      await until(() => st.codex(to).busy, "взял");
      st.codex(to).say("ответ"), st.codex(to).end();
      await until(() => st.kernel.sessions.get(to)!.state === "idle", "ход кончен");
    };
    for (const to of [CS, near.callsign]) await talk(to);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    await talk(copy);
    const ids = [s.rec.sessionId, st.kernel.sessions.get(copy)!.rec.sessionId], there = () => ids.map((id) => (readdirSync(join(st.home, "codex", "sessions"), { recursive: true }) as string[]).some((x) => x.endsWith(`${id}.jsonl`)));
    await remove(f, st, copy);
    await gone(st, ids[1]!);
    for (const [cs, id] of [[near.callsign, near.rec.sessionId], [CS, ids[0]!]] as const) {
      await remove(f, st, cs);
      await removed.settled({ id });
      st.clock.advance(1);
    }
    expect(there()).toEqual([true, false]);
    const hold = held(st);
    (disk as any).db.exec("update dead set at = at - (select min(at) from dead)");
    (removed as any).next = 0;
    const sweep = removed.clean();
    await hold.entered();
    const raised = st.request("session.open", { to: "@laptop", spec: {}, source: { session: copy, move: true } }, PULT);
    await until(() => st.clock.pending().includes(30_000), "копия ждёт");
    expect(there()).toEqual([true, false]);
    // программу спросят дважды: снять исходную, затем запустить копию
    const bins = [process.execPath];
    Object.defineProperty(f, "bin", { get: () => bins.shift() ?? CODEX_BIN });
    hold.release();
    await sweep;
    expect((await raised).ok).toBe(true);
    expect([there(), logged(st).filter((l) => l.word === "memory_kept").map((l) => l.why.includes(ids[0]))]).toEqual([[true, true], [true]]);
    expect((await st.request("session.stop", { to: copy }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: copy }, PULT)).ok).toBe(true);
  });

  it("память снимают, а Host останавливают: он ждёт конца, работающей команды за ним не остаётся", async () => {
    let there: boolean | undefined, path = "";
    // до остановки модулей доходит, когда начатое кончено
    const { st, file, hold } = await dropping({ name: "witness", stop: () => void (there = existsSync(path)) });
    path = file;
    const stop = st.kernel.shutdown("SIGTERM");
    await until(() => st.clock.pending().includes(30_000), "остановка ждёт");
    hold.release();
    await stop;
    expect([there, st.exits]).toEqual([false, [0]]);
  });
});

// чьё: факт, 26 дек. 2026 — проба совета: копия, уйдя, снимала с прежнего разговора слово о том, в каком разговоре флота он записан
it("прежний разговор в истории не весь, и на нём стояла копия: ушла и она — его память на месте", async () => {
  const f = new Fleet();
  f.batch = 16_000;
  const st = await f.up(), { s } = await st.open("site"), id = s.rec.sessionId, file = HARNESS.claude.talk(st, id, "начало"), fresh = randomUUID();
  expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
  s.record({ kind: "in", from: PULT, text: "ы".repeat(20_000) });
  s.record({ kind: "end", stop: "done" });
  st.proc(CS).send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
  await until(() => s.rec.sessionId === fresh, "новый разговор");
  HARNESS.claude.talk(st, fresh, "дальше");
  s.record({ kind: "in", from: PULT, text: "дальше" });
  await remove(f, st);
  await gone(st, fresh);
  await remove(f, st, "copy@laptop");
  // причину пишет обход, а он берёт память через сутки после ухода копии: сутки перескакивает later
  await later(st, `причина, почему память ${id} осталась`, () => logged(st).some((l) => l.word === "memory_kept" && l.why.includes(id)));
  expect(existsSync(file)).toBe(true);
});

// Открытие из архива и удаление памяти убранной сессии с диска — об одном разговоре и разом: память, которую положило открытие, цела.
// чьё: факт — 23 дек. 2026, коробка, «движок codex: жизнь процесса», Ф18: сессию убрали и сразу открыли из точки, `codex delete` начался раньше
// и снёс положенное («no rollout found»); слово code-chief — «пока стирание не кончилось, открытие его дожидается, с пределом и отказом словом».
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine, SHIP_MS } from "../src/modules/machine/machine.ts";
import { make as points } from "../src/modules/points/points.ts";
import { CODEX_BIN, memoryDir, signal, stand, until, type Stand } from "../stand/index.ts";

const PULT = "pult~yuri@example.com", CS = "site@laptop";
let st: Stand | undefined, store: Server | undefined;
afterEach(async () => {
  await st?.stop();
  store?.closeAllConnections();
  await new Promise((r) => (store ? store.close(r) : r(null)));
  st = store = undefined;
});
/** Ворота: held — до них дошли, open — пропустить. */
const gate = () => {
  let open!: () => void;
  const g = { held: false, open: () => open(), wait: async () => ((g.held = true), signal(), await passed) }, passed = new Promise<void>((r) => (open = r));
  return g;
};
const put = (file: string, text: string) => (mkdirSync(join(file, ".."), { recursive: true }), writeFileSync(file, text), file);

const bytes = (file: string) => readFileSync(file, "utf8");
/** Память разговора харнеса на диске: где главный файл и что в нём. */
const HARNESS = {
  claude: { doc: {}, read: bytes, lay: (s: Stand, id: string) => put(join(memoryDir(s.dir), `${id}.jsonl`), '{"type":"user","uuid":"u1","message":{"role":"user","content":"привет"}}\n') },
  agy: {
    doc: { key: "gemini", model: "gemini-4-neon-low" },
    // базу в точку копирует SQLite: слова те же, байты могут отличаться
    read(file: string) {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        return JSON.stringify(db.prepare("select text from steps").all());
      } finally {
        db.close();
      }
    },
    lay(s: Stand, id: string) {
      const file = put(join(s.home, "agy", "antigravity-cli", "conversations", `${id}.db`), "");
      const db = new DatabaseSync(file);
      db.exec("create table steps (text text); insert into steps values ('привет')");
      db.close();
      return file;
    },
  },
  codex: {
    doc: { key: "chatgpt", model: "gpt-6-luna" },
    read: bytes,
    lay: (s: Stand, id: string) => put(join(s.home, "codex", "sessions", "2026", "12", "16", `rollout-1-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id } }) + "\n"),
  },
} as const;

/** Сессия с памятью и точкой в архиве; удаление её памяти с диска идёт через ворота drop, посадка перенесённой — через ворота parts: память уже
 *  положена, записи сессии ещё нет. */
async function scene(h: keyof typeof HARNESS) {
  const kept = new Map<string, Buffer>(), drop = gate(), parts = gate();
  store = createServer((req, res) => {
    const body: Buffer[] = [];
    req.on("data", (d: Buffer) => body.push(d)).on("end", () => (req.method === "PUT" && kept.set(req.url!, Buffer.concat(body)), res.writeHead(200).end(req.method === "PUT" ? "{}" : kept.get(req.url!))));
  });
  await new Promise<void>((r) => store!.listen(0, "127.0.0.1", r));
  const url = (hash: string) => `http://127.0.0.1:${(store!.address() as { port: number }).port}/${hash}`;
  // программу codex у команды delete изображает Node: слово delete для него — имя файла в папке данных
  let bin = CODEX_BIN, moving = false;
  const slow: Module = { name: "slow", doc: () => (moving ? parts.wait() : Promise.resolve()) };
  st = await stand({ modules: [chat(), machine(), points(), slow], codex: () => bin });
  st.kernel.removed.erasing = true;
  let last = 1, point: any;
  st.services.handlers["log.write"] = (f: any) => (f.files.flatMap((x: any) => x.lines).forEach((l: string) => (last = Math.max(last, JSON.parse(l).kind ? (JSON.parse(l).seq ?? 0) : 0))), {});
  st.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: [{ talk: f.talk, seq: last, at: 1, session: CS, kind: "end", stop: "done" }], cut: false });
  st.services.handlers["points.put"] = (f: any) => ((point = f), f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries(f.files.flatMap((x: any) => x.blocks).map((b: string) => [b, url(b)])), done: false });
  const { s } = await st.open("site", HARNESS[h].doc), id = s.rec.sessionId;
  // в разговоре есть запись: удаление сверяет её с историей флота
  s.rec.seq = 1;
  s.save();
  const file = HARNESS[h].lay(st, id), text = HARNESS[h].read(file);
  put(join(st.home, "codex", "delete.js"), `const fs = require("fs"); for (const f of fs.readdirSync("sessions/2026/12/16")) if (f.includes(process.argv[3])) fs.rmSync("sessions/2026/12/16/" + f)`);
  expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
  st.services.handlers["points.get"] = () => ({
    session: { sid: id, machine: "laptop", callsign: CS, cwd: st!.dir, serial: point.serial, point: point.point, last: 1, bytes: 0, talk: "t-old", seq: 1, spec: point.spec },
    files: point.files.map((x: any) => ({ path: x.path, size: x.size, blocks: x.blocks.map((hash: string) => ({ hash, url: url(hash) })) })),
  });
  const memory = st.kernel.engine(s.rec.spec).memory, real = memory.drop.bind(memory);
  memory.drop = async (x) => (await drop.wait(), (bin = process.execPath), await real(x).finally(() => (bin = CODEX_BIN)));
  const remove = async () => {
    expect((await st!.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    await until(() => (st!.journal() as any[]).filter((l) => l.msg === "point").length > 1, "последняя точка записана");
    st!.clock.advance(SHIP_MS);
  };
  const open = () => st!.request("session.open", { to: "@laptop", spec: { name: "back" }, source: { session: CS } }, PULT);
  /** Та же сессия возвращается с другой машины. */
  const move = () => {
    st!.services.handlers["points.save"] = () => ({ point: point.point });
    st!.services.handlers["session.remove"] = () => ({});
    const here = st!.services.handlers["points.get"]!;
    st!.services.handlers["points.get"] = (f: any) => { const got = here(f) as any; return { ...got, session: { ...got.session, machine: "server", callsign: "site@server" } }; };
    moving = true;
    return st!.request("session.open", { to: "@laptop", spec: {}, source: { session: "site@server", move: true } }, PULT);
  };
  /** Обмены с хранилищем по сети, как у самого открытия: за них неверный порядок успел бы случиться; случился — ждать дальше нечего. */
  const turns = async (wrong?: () => boolean) => { for (let i = 0; i < 300 && !wrong?.(); i++) await (await fetch(url("none"))).arrayBuffer(); };
  const whole = () => existsSync(file) && HARNESS[h].read(file) === text;
  return { id, file, whole, drop, parts, remove, open, move, turns };
}
const wiped = (id: string) => until(() => (st!.journal() as any[]).some((l) => l.msg === "memory_drop" && l.level === "info" && l.why.includes(id)), "память убрана");

describe.each(["claude", "agy", "codex"] as const)("открытие из архива и удаление памяти убранной сессии · %s", (h) => {
  it("удаление началось раньше и ещё идёт: открытие его дожидается — у сессии, которая открылась, прошлое цело", async () => {
    const x = await scene(h);
    await x.remove();
    await until(() => x.drop.held, "удаление началось");
    let up = false;
    const opened = x.open().finally(() => (up = true));
    await x.turns(() => up);
    expect(up).toBe(false);
    x.drop.open();
    // сессия встала: сбой запуска открытие называет в том же ответе
    expect((await opened).result).toEqual({ callsign: "back@laptop" });
    await wiped(x.id);
    expect(x.whole()).toBe(true);
    // и новый процесс поднимается на ней же
    (st!.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? [] : {}) });
    expect((await st!.request("session.stop", { to: "back@laptop" }, PULT)).ok).toBe(true);
    expect(await st!.request("session.start", { to: "back@laptop" }, PULT)).toMatchObject({ ok: true });
  });

  // чьё: разбор code-4, 23 дек. — перенос на машину, где эту сессию раньше убрали: память уже положена, запись сессии появится после сверок
  it("перенос положил память, а записи сессии ещё нет: удаление не начинается; сессию убрали снова — память уходит", async () => {
    const x = await scene(h);
    x.drop.open();
    // удаление дошло до сверки с историей и ждёт её ответа, пока память кладут
    const history = gate(), asked = st!.services.handlers["session.history"]!;
    st!.services.handlers["session.history"] = async (f: any) => (await history.wait(), asked(f));
    await x.remove();
    await until(() => history.held, "удаление сверяется с историей");
    const moved = x.move();
    await until(() => x.parts.held, "память положена, сессия садится");
    expect(x.whole()).toBe(true);
    history.open();
    await x.turns(() => x.drop.held);
    expect([x.drop.held, x.whole()]).toEqual([false, true]);
    x.parts.open();
    expect(await moved).toMatchObject({ ok: true, result: { callsign: CS } });
    st!.clock.advance(SHIP_MS);
    await x.turns();
    expect(x.whole()).toBe(true);
    expect((await st!.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    // пока проход идёт, часы стоят: иначе под нагрузкой они пробегают его предел раньше, чем ответит архив
    await until(() => !existsSync(x.file) || ((st!.kernel.removed as any).cleaning || st!.clock.advance(SHIP_MS), false), "память убрана с диска");
  });
});

// чьё: находка code-tests, 23 дек. 2026, dev-win — копия не открылась, пока стиралась память другой сессии; слово code-chief — «открытие вправе ждать
// только стирание тех файлов, которые ему самому нужны, чужое держать его не должно вовсе»
it.each(["claude", "agy", "codex"] as const)("удаляется память другой сессии: копия живой соседки открывается сразу, и само удаление доходит до конца · %s", async (h) => {
  const x = await scene(h), { s: near } = await st!.open("near", HARNESS[h].doc), file = HARNESS[h].lay(st!, near.rec.sessionId);
  near.record({ kind: "in", from: PULT, text: "привет" });
  near.record({ kind: "end", stop: "done" });
  await x.remove();
  await until(() => x.drop.held, "удаление началось");
  const opened = st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: "near@laptop" } }, PULT);
  expect((await opened).result).toEqual({ callsign: "copy@laptop" });
  expect(existsSync(x.file)).toBe(true);
  x.drop.open();
  await wiped(x.id);
  expect([existsSync(x.file), existsSync(file)]).toEqual([false, true]);
});

it("удаляется память другой сессии: подъём из точки архива её не ждёт", async () => {
  const x = await scene("claude"), id = "99999999-2222-4333-8444-555555555555", got = st!.services.handlers["points.get"]!;
  st!.services.handlers["points.get"] = (f: any) => { const g = got(f) as any; return { ...g, session: { ...g.session, sid: id }, files: g.files.map((y: any) => ({ ...y, path: y.path.replace(x.id, id) })) }; };
  await x.remove();
  await until(() => x.drop.held, "удаление началось");
  expect((await x.open()).result).toEqual({ callsign: "back@laptop" });
  expect(existsSync(x.file)).toBe(true);
  x.drop.open();
  await wiped(x.id);
});

it("удаление не кончилось за предел: открытие — отказ timeout словами, сессии нет", async () => {
  const x = await scene("codex");
  await x.remove();
  await until(() => x.drop.held, "удаление началось");
  const opened = x.open();
  await x.turns();
  st!.clock.advance(10_000);
  expect(await opened).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("память этого разговора ещё удаляется") });
  expect(st!.kernel.sessions.has("back@laptop")).toBe(false);
  x.drop.open();
});

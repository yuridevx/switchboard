// Открыть разговор: session.open с source — один вход копии, переноса и подъёма из точки архива.
// Дизайн «Gemini во флоте: один разговор, любые харнесы», флоу «открыть разговор тем же харнесом» (cross-open-same-harness).
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { VIEW_HEAD, type TalkRecord } from "@sb/protocol";
import { sha256 } from "../src/modules/files/contract.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as points } from "../src/modules/points/points.ts";
import { make as work } from "../src/modules/work/work.ts";
import { make as persist } from "../src/modules/persist/persist.ts";
import { amend, memoryDir, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
const servers: Server[] = [];
afterEach(async () => {
  await st?.stop();
  st = undefined;
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

const PULT = "pult~yuri@example.com";
const CS = "site@laptop";
/** Что дано самой сессии, а не её разговору: переносится с ней, копии не достаётся. */
const HIS = { human: "~yuri@example.com", persist: Date.UTC(2027, 0, 1) };
const user = (uuid: string, content: unknown) => ({ type: "user", uuid, message: { role: "user", content } });
const bot = (uuid: string, text: string) => ({ type: "assistant", uuid, message: { role: "assistant", content: [{ type: "text", text }] } });

/** Функции SDK отвечают этими записями памяти харнеса. */
function withMemory(s: Stand, said: unknown[]): void {
  const calls = s.sdk.fnCalls;
  (s.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async (...args: unknown[]) => (calls.push({ name, args }), name === "getSessionMessages" ? said : {}) });
}

/** Ходы по сообщениям человека: у каждого входящее, ответ и конец хода. Ответ — номера входящих. */
async function talk(s: Stand, words: string[], at = 0): Promise<string[]> {
  const ids: string[] = [];
  for (const [n, text] of words.entries()) {
    ids.push(((await s.request("message", { to: CS, text }, PULT)).result as { uuid: string }).uuid);
    await s.settle(CS);
    await s.turn(CS, [bot(`a${at + n + 1}`, "сделано")]);
  }
  return ids;
}

/** Записи разговора флота с этим номером. */
const recordsOf = (s: Stand, talkId: string | undefined) => s.talk().filter((r) => r.talk === talkId);

/** Хранилище блоков: PUT кладёт тело, GET отдаёт положенное или заданное. */
async function blobs(fixed?: Buffer): Promise<{ url: string; seen: Array<{ method: string; url: string }> }> {
  const kept = new Map<string, Buffer>();
  const seen: Array<{ method: string; url: string }> = [];
  const s = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({ method: req.method!, url: req.url! });
      if (req.method === "PUT") kept.set(req.url!, Buffer.concat(chunks));
      res.writeHead(200).end(req.method === "PUT" ? "{}" : (fixed ?? kept.get(req.url!) ?? ""));
    });
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, seen };
}

/** Точка сессии docs@server в хранилище: её память, строки и файлы модулей; rec — поверх записи, которую сняла прежняя машина. */
async function pointOf(store: { url: string }, o: { spec: Record<string, unknown>; rec?: Record<string, unknown>; section?: Record<string, unknown>; input?: unknown[]; files?: Record<string, string>; text?: string }) {
  const session = { serial: MOVED, callsign: "docs@server", spec: o.spec, cwd: "/srv/docs", sessionId: "sid-x", sdk: "0", stopped: true, by: PULT, since: 1, talk: "t-old", seq: 7, ...o.rec };
  const all = { ...(o.text === undefined ? {} : { "sid-x.jsonl": o.text }), ...o.files, "session.json": JSON.stringify({ session, section: o.section ?? {}, input: o.input ?? [] }) };
  return Promise.all(Object.entries(all).map(async ([path, text]) => {
    const hash = sha256(Buffer.from(text)), url = `${store.url}/b/${hash}`;
    await fetch(url, { method: "PUT", body: gzipSync(Buffer.from(text)) });
    return { path, size: Buffer.byteLength(text), blocks: [{ hash, url }] };
  }));
}
/** Постоянный номер сессии, которую переносят или копируют с другой машины. */
const MOVED = "s-0a1b2c3d-0000-4000-8000-000000000007", TOP = "s-0a1b2c3d-0000-4000-8000-000000000001";

const G1 = "g1@example.com";
const GEMINI = { key: "gemini", model: "gemini-4-neon-high" };

/** Стенд с аккаунтом Antigravity у служб, каталогом провайдера gemini; модули чата, «модель сессии» и точек. */
async function geminiStand(): Promise<Stand> {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  const s = await stand({ home, modules: [chat(), model(), points()] });
  s.services.handlers["keys.list"] = () => ({ keys: [{ name: G1, protocol: "gemini", at: 1, tail: "tail" }] });
  s.services.handlers["keys.models"] = () => ({ models: [{ id: GEMINI.model, window: 1_000_000 }] });
  return s;
}

describe("снятие сессии и посредник", () => {
  // чьё: тикет pmx6r0757-261, п. 1 (дизайн «посредник — часть машины», блок «канал»): снятие считается законченным только после ответа посредника на снимок
  it("session.remove не отвечает, пока посредник не ответил на снимок без этой сессии", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    const serial = s.rec.serial;
    let release!: () => void, seen = 0, replied = false;
    const held = new Promise<void>((r) => (release = r));
    st.proxy.handlers["proxy.sessions"] = async (f: any) => {
      if (!f.sessions.some((x: any) => x.serial === serial)) (seen++, await held);
      return { seats: f.sessions.map((x: any) => ({ serial: x.serial })) };
    };
    const done = st.request("session.remove", { to: CS }, PULT).then((r) => ((replied = true), r));
    await until(() => seen > 0, "снимок без сессии у посредника");
    expect(replied).toBe(false);
    release();
    expect((await done).ok).toBe(true);
    expect(st.kernel.sessions.has(CS)).toBe(false);
  });
});

describe("копия своей памятью харнеса", () => {
  // чьё: код — копия сессии этой машины (sessions.ts, openFrom и keptUpto); дизайн «Gemini во флоте: один разговор, любые харнесы», эталон 10
  it("эталон 10 · копия до записи N: свой разговор, первой записью — отметка «из разговора T до N» способом own; процесс — копией памяти до сообщения перед входящим N+1; исходная не тронута", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    const words = ["Почини меню", "Теперь подвал", "И шапку"];
    const ids = await talk(st, words);
    const T = s.rec.talk!;
    expect(recordsOf(st, T).map((r) => [r.seq, r.kind])).toEqual([[1, "in"], [2, "out"], [3, "end"], [4, "in"], [5, "out"], [6, "end"], [7, "in"], [8, "out"], [9, "end"]]);
    // память харнеса знает входящие под теми же номерами
    withMemory(st, ids.flatMap((id, n) => [user(id, words[n]), bot(`a${n + 1}`, "сделано")]));
    const r = await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS, upto: 3 } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { callsign: "copy@laptop" } });
    const copy = st.kernel.sessions.get("copy@laptop")!;
    expect(copy.rec.talk).toBeDefined();
    expect(copy.rec.talk).not.toBe(T);
    expect(recordsOf(st, copy.rec.talk)).toMatchObject([{ seq: 1, kind: "mark", what: "open", way: "own", from: T, upto: 3, harness: "claude", by: PULT }]);
    // запись 4 — входящее ids[1]: память копии кончается ответом a1 перед ним
    expect(st.sdk.last("copy@laptop")!.options).toMatchObject({ resume: s.rec.sessionId, forkSession: true, sessionId: copy.rec.sessionId, resumeSessionAt: "a1" });
    expect(copy.rec.sessionId).not.toBe(s.rec.sessionId);
    expect(copy.rec.spec.cwd).toBe(s.rec.spec.cwd);
    // исходная: тот же процесс, тот же разговор, записей не прибавилось
    expect(st.sdk.of(CS)).toHaveLength(1);
    expect(s.state).toBe("idle");
    expect(recordsOf(st, T).map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  // чьё: приёмка code-trim, 23 дек. — «Форк отсюда» и «Откатить сюда» у сообщения, запись которого с машины уже ушла в историю
  it("записи с машины ушли в историю: копия до записи и откат к сообщению находят место там, лента после отката лишнего не показывает", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    const words = ["Почини меню", "Теперь подвал", "И шапку"], ids = await talk(st, words), T = s.rec.talk!, all = recordsOf(st, T), log = st.kernel.talk;
    withMemory(st, ids.flatMap((id, n) => [user(id, words[n]), bot(`a${n + 1}`, "сделано")]));
    st.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: all.filter((r) => r.talk === f.talk && r.seq < (f.before ?? Infinity)), cut: false });
    log.sent([...log.unsent()].at(-1)!.n, []);
    log.drop("9999");
    expect(recordsOf(st, T)).toEqual([]);
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS, upto: 3 } }, PULT)).toMatchObject({ ok: true });
    expect(st.sdk.last("copy@laptop")!.options).toMatchObject({ resumeSessionAt: "a1" });
    expect(await st.request("session.rewind", { to: CS, upto: ids[1] }, PULT)).toMatchObject({ ok: true });
    expect(recordsOf(st, T)).toMatchObject([{ seq: 10, kind: "mark", what: "open", upto: 3 }]);
  });

  // чьё: тикет pmx6r0757-223 (hostcore-session-10) — очищенный разговор копии не возвращается
  it("копия → очистка → остановка до первого хода → запуск: разговор пустой, не копия снова", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    await talk(st, ["Почини меню"]);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    const copy = st.kernel.sessions.get("copy@laptop")!;
    expect(st.sdk.last("copy@laptop")!.options).toMatchObject({ resume: s.rec.sessionId, forkSession: true });
    // /clear: харнес начал свой разговор заново
    const fresh = "11111111-2222-4333-8444-555555555555";
    st.proc("copy@laptop").send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
    await until(() => copy.rec.sessionId === fresh, "новый разговор харнеса в записи");
    // до первого хода файла нового разговора у харнеса нет
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? [] : {}) });
    expect((await st.request("session.stop", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    await until(() => copy.state === "idle" && st!.sdk.of("copy@laptop").length === 2, "копия запущена снова");
    const options = st.sdk.last("copy@laptop")!.options as Record<string, unknown>;
    expect([options.sessionId, options.resume, options.forkSession]).toEqual([fresh, undefined, undefined]);
    expect(copy.rec.fork).toBeUndefined();
  });

  // чьё: код — копия целиком: имя источника с первым свободным номером, если не названо (sessions.ts, openFrom)
  it("копия целиком: имя источника с номером, отметка «из разговора T» с местом — его последней записью при копии, память — вся", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    await talk(st, ["Почини меню"]);
    const r = await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { callsign: "site-1@laptop" } });
    const copy = st.kernel.sessions.get("site-1@laptop")!;
    const [first] = recordsOf(st, copy.rec.talk);
    expect(first).toMatchObject({ seq: 1, kind: "mark", what: "open", way: "own", from: s.rec.talk, harness: "claude" });
    // место — граница прошлого копии: что источник скажет позже, лежит за ней и в ленту копии не идёт
    const taken = s.rec.seq!;
    expect(first).toMatchObject({ upto: taken });
    await talk(st, ["А теперь подвал"]);
    const later = recordsOf(st, s.rec.talk).filter((x) => x.seq > taken);
    expect(later.length).toBeGreaterThan(0);
    expect(recordsOf(st, s.rec.talk).filter((x) => x.seq <= (first as { upto: number }).upto)).toHaveLength(taken);
    const options = st.sdk.last("site-1@laptop")!.options as Record<string, unknown>;
    expect(options).toMatchObject({ resume: s.rec.sessionId, forkSession: true });
    expect(options.resumeSessionAt).toBeUndefined();
  });

  // чьё: совет о сборке прода 100 — граница копии берётся в момент копии памяти, а не до проверок открытия
  it("копия целиком, источник пишет запись, пока копия открывается, — место отметки включает её: память копии её знает", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    await talk(st, ["Почини меню"]);
    const before = s.rec.seq!;
    const parts = st.kernel.parts.bind(st.kernel);
    st.kernel.parts = async (x) => {
      if (x !== s) s.record({ kind: "mark", what: "clear" });
      return parts(x);
    };
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    const copy = st.kernel.sessions.get("site-1@laptop")!;
    expect(s.rec.seq).toBe(before + 1);
    expect(recordsOf(st, copy.rec.talk)[0]).toMatchObject({ what: "open", from: s.rec.talk, upto: before + 1 });
  });

  // чьё: находка совета о выкладке на прод 12 дек. — с местом 0 лента копии не показывала прошлого, хотя память цела
  it("копия целиком, у разговора источника счёта записей нет — отметка без места: лента копии читает разговор источника весь", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    await talk(st, ["Почини меню"]);
    amend(s, (rec) => (rec.seq = undefined));
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    const first = recordsOf(st, st.kernel.sessions.get("site-1@laptop")!.rec.talk)[0];
    expect(first).toMatchObject({ what: "open", from: s.rec.talk });
    expect(first).not.toHaveProperty("upto");
  });

  // чьё: закреплённое дизайна «Форк сессии у сообщения» — «Разговор режется по границе хода… Посреди хода, между вызовами инструментов, форка нет»;
  // находка совета 12 дек. — отметка и память копии должны называть одно место
  it("копия целиком, источник посреди хода — режется по границе хода: отметка — запись перед входящим хода, память — до сообщения перед ним; что ход допишет, в копию не идёт", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    const ids = await talk(st, ["Почини меню"]);
    const T = s.rec.talk!, done = s.rec.seq!;
    const now = ((await st.request("message", { to: CS, text: "Теперь подвал" }, PULT)).result as { uuid: string }).uuid;
    await st.settle(CS);
    // процесс взял сообщение и ведёт ход: ответ ещё не кончен
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    proc.send({ type: "assistant", uuid: "a2-part", user_message_uuids: [proc.inputs.at(-1)!.uuid], message: { content: [{ type: "text", text: "смотрю подвал" }] } });
    await until(() => !!s.rec.turn?.since, "ход начат");
    expect(s.rec.turn).toMatchObject({ since: done + 1 });
    withMemory(st, [user(ids[0]!, "Почини меню"), bot("a1", "сделано"), user(now, "Теперь подвал"), bot("a2-part", "смотрю подвал")]);
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    const copy = st.kernel.sessions.get("copy@laptop")!;
    expect(recordsOf(st, copy.rec.talk)[0]).toMatchObject({ what: "open", way: "own", from: T, upto: done });
    expect(st.sdk.last("copy@laptop")!.options).toMatchObject({ resume: s.rec.sessionId, forkSession: true, resumeSessionAt: "a1" });
  });

  // чьё: код — «следующая за ней запись должна быть входящим: разговор режется по началу хода» (sessions.ts, keptUpto)
  it("копия до записи, за которой не входящее, — отказ bad_input; копии нет, память харнеса не спрашивали", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await talk(st, ["Почини меню", "Теперь подвал"]);
    const asked = st.sdk.fnCalls.length;
    // запись 2 — ответ модели: место 1 режет ход посередине
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS, upto: 1 } }, PULT)).toMatchObject({ ok: false, error: "bad_input" });
    expect(st.kernel.sessions.has("copy@laptop")).toBe(false);
    expect(st.sdk.fnCalls.slice(asked).filter((c) => c.name === "getSessionMessages")).toEqual([]);
  });

  // чьё: код — «уже на этой машине: перенос — на другую машину» (sessions.ts, openFrom)
  it("перенос сессии этой машины — отказ bad_input; источник работает дальше", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, move: true } }, PULT)).toMatchObject({ ok: false, error: "bad_input" });
    expect(st.kernel.sessions.size).toBe(1);
    expect(st.sdk.of(CS)).toHaveLength(1);
    expect(s.state).toBe("idle");
  });

  // чьё: код — «source: назовите session — позывной сессии — или talk — номер разговора» (sessions.ts, openFrom)
  it("source без session и talk — отказ bad_input; ничего не открыто", async () => {
    st = await stand({ modules: [chat()] });
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "copy", cwd: st.dir }, source: { upto: 2 } }, PULT)).toMatchObject({ ok: false, error: "bad_input" });
    expect(st.kernel.sessions.size).toBe(0);
    expect(st.sdk.queries).toHaveLength(0);
  });

  it("памяти разговора на машине нет и модуля точек в Host нет — отказ no_memory; ничего не открыто", async () => {
    st = await stand({ modules: [chat()] });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server" } }, PULT)).toMatchObject({ ok: false, error: "no_memory" });
    expect(st.sdk.queries).toHaveLength(0);
  });
});

describe("открытие из точки архива", () => {
  // чьё: факт — дизайн «поручение», 22 дек.: держатель тикета записан постоянным номером; дизайн мастерской — «перенесённую находит постоянный номер»
  // чьё: вопрос code-tests, 22 дек. — под одним номером две сессии ужиться не должны: строка базы Host у номера одна
  it("перенос на машину, где прежняя запись с этим номером не убрана: отказ conversation_taken, она цела, прежняя машина запускает свою", async () => {
    const text = JSON.stringify(user("u1", "привет")) + "\n", store = await blobs();
    st = await stand({ modules: [chat(), points()] });
    const { s: left } = await st.open("left");
    const asked: string[] = [], serial = left.rec.serial, files = await pointOf(store, { spec: { name: "docs", cwd: st.dir }, rec: { serial }, text });
    st.services.handlers["points.save"] = () => ({ point: "p9" });
    st.services.handlers["session.start"] = (f) => (asked.push(`start ${String(f.to)}`), {});
    st.services.handlers["points.get"] = () => ({
      session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } },
      files,
    });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT)).toMatchObject({ ok: false, error: "conversation_taken", why: expect.stringContaining("left@laptop") });
    expect([...st.kernel.sessions.keys()]).toEqual(["left@laptop"]);
    expect(asked).toEqual(["start docs@server"]);
  });

  it("перенос не удался после открытия: процесс здесь не встал — сессия отсюда убрана, прежняя машина запускает свою; номер в картине один, об уходе мастерской не сказано", async () => {
    const text = JSON.stringify(user("u1", "привет")) + "\n", store = await blobs();
    st = await stand({ modules: [chat(), points(), work()] });
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
    st.services.handlers["board.turn"] = () => ({});
    const asked: string[] = [], files = await pointOf(store, { spec: { name: "docs", cwd: st.dir, project: "site" }, text });
    st.services.handlers["points.save"] = () => ({ point: "p9" });
    st.services.handlers["session.start"] = (f) => (asked.push(`start ${String(f.to)}, здесь сессий ${st!.kernel.sessions.size}`), {});
    st.services.handlers["points.get"] = () => ({
      session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir, project: "site" } },
      files,
    });
    (st.sdk as any).query = () => { throw new Error("программа не поднялась"); };
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT)).toMatchObject({ ok: false, error: "open_failed", why: expect.stringContaining("программа не поднялась") });
    expect(asked).toEqual(["start docs@server, здесь сессий 0"]);
    expect(st.services.of("board.turn")).toEqual([]);
  });

  // чьё: проба совета 126-й выкладки, 29 дек. (pmx6r0757-w1611) — перенос отказан, а у живой сессии под тем же номером память и сводка были уже чужие
  it.each([["имя занято", "docs", "name_taken"], ["разговор занят", "left", "conversation_taken"]])("перенос отказан, %s: память и сводка живой сессии с этим номером прежние", async (_name, name, error) => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points(), persist()] });
    const { s: { rec: { serial, sessionId: sid, cwd } } } = await st.open(name);
    const mine = [join(st.home, "persist", `${serial}.md`), join(memoryDir(cwd), `${sid}.jsonl`)];
    for (const f of mine) mkdirSync(join(f, ".."), { recursive: true }), writeFileSync(f, "моё\n");
    const files = await pointOf(store, { spec: { name: "docs", cwd }, rec: { serial, sessionId: sid }, files: { [`host/persist/${serial}.md`]: "чужое\n", [`${sid}.jsonl`]: "чужое\n" } });
    Object.assign(st.services.handlers, {
      "points.save": () => ({ point: "p9" }), "session.start": () => ({}),
      "points.get": () => ({ session: { sid, machine: "server", callsign: "docs@server", cwd, serial, point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd } }, files }),
    });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT)).toMatchObject({ ok: false, error });
    expect(mine.map((f) => readFileSync(f, "utf8"))).toEqual(["моё\n", "моё\n"]);
  });

  // чьё: та же проба — точка несостоявшейся новой сессии вставала в архиве новее живой, и следующий перенос брал её
  it.each([["сразу", ""], ["успев дописать память", "дописано"]])("перенос сорвался, программа упала %s: своей точки эта машина не пишет", async (_name, added) => {
    const store = await blobs(), saved: unknown[] = [];
    st = await stand({ modules: [chat(), points()] });
    const files = await pointOf(store, { spec: { name: "docs", cwd: st.dir }, text: `${JSON.stringify(user("u1", "привет"))}\n` }), memory = join(memoryDir(st.dir), "sid-x.jsonl");
    Object.assign(st.services.handlers, {
      "points.save": () => ({ point: "p9" }), "session.start": () => ({}),
      "points.put": (f: any) => (f.commit ? (saved.push(f), { upload: {}, done: true }) : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${store.url}/b/${h}`])), done: false }),
      "points.get": () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: MOVED, point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } }, files }),
    });
    (st.sdk as any).query = () => { if (added) appendFileSync(memory, `${JSON.stringify(user("u2", added))}\n`); throw new Error("программа не поднялась"); };
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT)).toMatchObject({ ok: false, error: "open_failed" });
    await st.kernel.removed.clean();
    expect(st.kernel.disk.removedAll()).toEqual([]);
    expect(saved).toEqual([]);
  });

  // чьё: приёмка code-trim, 23 дек. — отметка сорванной посадки занимала место записи, и второй переезд машина не принимала
  it("перенос сорвался на запуске и повторён: вторая посадка проходит, от первой в разговоре ничего нет", async () => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points()] });
    const files = await pointOf(store, { spec: { name: "docs", cwd: st.dir }, rec: { seq: 7 }, text: `${JSON.stringify(user("u1", "привет"))}\n` }), query = st.sdk.query;
    st.services.handlers["points.save"] = () => ({ point: "p9" });
    for (const what of ["session.start", "session.remove"]) st.services.handlers[what] = () => ({});
    st.services.handlers["points.get"] = () => ({
      session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } },
      
      files,
    });
    const move = () => st!.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT);
    (st.sdk as any).query = () => { throw new Error("программа не поднялась"); };
    expect(await move()).toMatchObject({ ok: false, error: "open_failed" });
    (st.sdk as any).query = query;
    expect(await move()).toMatchObject({ ok: true, result: { callsign: "docs@laptop" } });
    expect(recordsOf(st, "t-old")).toMatchObject([{ seq: 8, kind: "mark", what: "open" }]);
  });

  // чьё: приёмка w658, 22 дек. — прежняя машина сессию уже остановила: чем бы перенос ни кончился, она запускает её снова
  it.each([
    ["архив не отдал свежую точку", { get: true }, { error: "no_memory", why: expect.stringContaining("архив молчит") }, ["start docs@server"]],
    ["прежняя машина не уложилась в срок", { save: "timeout" }, { error: "timeout", why: expect.stringContaining("запускается там снова") }, ["start docs@server"]],
    ["прежняя машина не сохранила точку", { save: "r2_failed" }, { error: "r2_failed" }, ["start docs@server"]],
    ["прежняя машина не на связи — запускать некому", { save: "offline" }, { error: "offline", why: expect.stringContaining("осталась за ней") }, []],
  ] as Array<[string, { get?: true; save?: string }, object, string[]]>)("перенос не удался до посадки: %s", async (_what, broken, answer, calls) => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points()] });
    const asked: string[] = [], files = await pointOf(store, { spec: { name: "docs", cwd: st.dir }, text: `${JSON.stringify(user("u1", "привет"))}\n` });
    let freed = false;
    st.services.handlers["points.save"] = () => {
      if (broken.save) throw { word: broken.save, why: "нет" };
      freed = true;
      return { point: "p9" };
    };
    st.services.handlers["session.start"] = (f) => (asked.push(`start ${String(f.to)}`), {});
    st.services.handlers["points.get"] = (f) => {
      if (freed && broken.get) throw { word: "offline", message: "архив молчит" };
      return { session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } }, files };
    };
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT)).toMatchObject({ ok: false, ...answer });
    expect(asked).toEqual(calls);
    expect(st.kernel.sessions.size).toBe(0);
  });

  // чьё: факт — тикет pmx6r0757-w1684: поднятая из архива своей точки ещё не имеет, и просьба с номером прежней её не находила — рядом вставала старая копия
  it.each([
    ["позывной — кто под ним сейчас: номера в просьбе нет", { session: "docs@server" }, undefined],
    ["разговор — только его сессия: номер в просьбе есть", { talk: "t-old" }, "s-00000000-0000-4000-8000-0000000000aa"],
  ])("кого просят отпустить: %s", async (_what, source, serial) => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points()] });
    const files = await pointOf(store, { spec: { name: "docs", cwd: st.dir }, text: `${JSON.stringify(user("u1", "привет"))}\n` });
    st.services.handlers["points.save"] = () => ({ point: "p9" });
    st.services.handlers["session.remove"] = () => ({});
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } }, files });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { ...source, move: true } }, PULT)).toMatchObject({ ok: true });
    expect(st.services.of("points.save").map((f: any) => [f.to, f.move, f.serial])).toEqual([["docs@server", true, serial]]);
  });

  // чьё: тикет pmx6r0757-w713 — память сессии короче разговора: новая модель ещё не взяла того, что было без неё
  it("перенос сразу после смены модели: записи, которых модель не взяла, приходят ей на новой машине с первым сообщением", async () => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points()] });
    const files = await pointOf(store, { spec: { name: "docs", cwd: "~/docs" }, text: `${JSON.stringify(user("u1", "привет"))}\n`, rec: { view: { after: 3 } } });
    for (const type of ["points.save", "session.remove"]) st.services.handlers[type] = () => (type === "points.save" ? { point: "p9" } : {});
    const said = [{ kind: "in", id: "g1", from: PULT, text: "слово БЕРЁЗА" }, { kind: "out", harness: "codex", model: "gpt-6-astra", parts: [{ t: "text", text: "записала" }] }, { kind: "end", stop: "done" }];
    Object.assign(st.services.handlers, {
      "points.get": () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } }, files }),
      "session.history": (f: any) => ({ talk: f.talk, records: said.map((r, i) => ({ ...r, talk: "t-old", seq: 5 + i, at: 1, session: "docs@server" })), cut: false }),
    });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT)).toMatchObject({ ok: true });
    // отметки «с человеком» у приехавшей нет — и строки о ней тоже
    expect(st.journal().filter((l) => l.msg === "update")).toEqual([]);
    await st.request("message", { to: "docs@laptop", text: "Назови слово" }, PULT);
    await until(() => JSON.stringify(st!.proc("docs@laptop")?.inputs ?? []).includes("Назови слово"), "сообщение дошло");
    const heard = JSON.stringify(st.proc("docs@laptop").inputs);
    expect(heard).toContain("слово БЕРЁЗА");
    expect(heard).toContain("[другая модель] записала");
    expect(st.sdk.last("docs@laptop")!.options).toMatchObject({ resume: "sid-x" });
  });

  // слово пользователя 2 дек. — «Claude → Claude, Gemini → Gemini — нейтив формат»; дизайн «Gemini во флоте: один разговор, любые харнесы», эталон 8
  it("эталон 8 · перенос с другой машины: память харнеса на месте до запуска, процесс возобновляет тот же разговор харнеса, разговор флота прежний и продолжается со следующего места; прежней — session.remove", async () => {
    const text = JSON.stringify(user("u1", "привет")) + "\n", store = await blobs();
    st = await stand({ modules: [chat(), points(), persist()] });
    const rest = { until: st.clock.now() + 3_600_000, text: "проверить сборку" }, sheet = "- **Задача** — убрать дубли\n";
    const files = await pointOf(store, {
      spec: { name: "docs", cwd: "~/docs", under: TOP, at: 12.5, parent: "lead@server", memory: true, pieces: ["team/kit/base"], ...HIS }, text, files: { [`host/persist/${MOVED}.md`]: sheet },
      section: { "host-persist": { rest, gave: ["sid-x"], spent: 5, seen: 7 }, "host-chat": { unread: ["~yuri@example.com"] } },
      input: [["m-1", { at: 1, content: "и подвал", opts: { priority: "next" }, rec: { kind: "in", id: "m-1", from: PULT, text: "и подвал" } }], ["a-1", { at: 1, content: "прежнее вложение", opts: { attach: "memory" } }]],
    });
    const asked: string[] = [];
    st.services.handlers["points.save"] = (f) => (asked.push(`save ${String(f.to)} move=${String(f.move)}`), { point: "p9" });
    st.services.handlers["session.remove"] = (f) => (asked.push(`remove ${String(f.to)}`), {});
    st.services.handlers["session.start"] = (f) => (asked.push(`start ${String(f.to)}`), {});
    const gets: any[] = [];
    st.services.handlers["points.get"] = (f) => {
      gets.push(f);
      return {
        session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir, ...HIS } },
        files,
      };
    };
    // память харнеса — на месте до запуска процесса
    const memory = join(memoryDir(st.dir), "sid-x.jsonl");
    const query = st.sdk.query;
    let atLaunch: boolean | undefined;
    (st.sdk as any).query = (p: any) => ((atLaunch ??= existsSync(memory)), query(p));
    const r = await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { callsign: "docs@laptop" } });
    expect(atLaunch).toBe(true);
    expect(readFileSync(memory, "utf8")).toBe(text);
    // прежняя машина сняла свежую точку и отпустила; здесь взята именно она; там сессия убрана
    expect(gets[0]).toMatchObject({ session: "docs@server", move: true, by: PULT });
    expect(gets[1]).toMatchObject({ session: "docs@server" });
    expect(asked).toEqual(["save docs@server move=true", "remove docs@server"]);
    // тот же разговор харнеса — возобновлением, не копией
    const s = st.kernel.sessions.get("docs@laptop")!;
    const options = st.sdk.last("docs@laptop")!.options as Record<string, unknown>;
    expect(options.resume).toBe("sid-x");
    expect(options.forkSession).toBeUndefined();
    expect(s.rec.sessionId).toBe("sid-x");
    // сессия та же: постоянный номер прежний — взятые ею тикеты остаются за ней
    expect(s.rec.serial).toBe(MOVED);
    // и отметка «с человеком», и срок непрерывного режима — её же; отметка названа в журнале под новым позывным (чьё: pmx6r0757-w909)
    expect(s.rec.spec).toMatchObject(HIS);
    expect(st.journal().filter((l) => l.msg === "update")).toMatchObject([{ callsign: "docs@laptop", keys: ["human"] }]);
    // разговор флота прежний: первая запись этой машины — отметка открытия памятью на следующем месте, дальше — следующие места
    expect(s.rec.talk).toBe("t-old");
    expect(recordsOf(st, "t-old")).toMatchObject([{ seq: 8, kind: "mark", what: "open", way: "memory", harness: "claude", text: "Сессия перенесена с server" }]);
    expect(recordsOf(st, "t-old")[0]).not.toHaveProperty("from");
    // место в дереве прежнее: под той же верхней и между теми же соседями; очередь, отдых и сводка непрерывного режима приехали с сессией
    expect(s.rec.spec).toMatchObject({ under: TOP, at: 12.5 });
    // точка прежней сборки несёт ключи, которых в договоре больше нет: документ поднят без них
    expect(Object.keys(s.rec.spec).filter((k) => ["memory", "pieces", "parent"].includes(k))).toEqual([]);
    expect(st.kernel.disk.section<{ rest: unknown }>("host-persist", MOVED).get()!.rest).toEqual(rest);
    expect(readFileSync(join(st.home, "persist", `${MOVED}.md`), "utf8")).toBe(sheet);
    // первым ходом — текст режима со здешним путём сводки и одно уведомление о переезде, затем само сообщение
    await st.settle("docs@laptop");
    const first = JSON.stringify(st.proc("docs@laptop").inputs);
    expect(first).toContain(JSON.stringify(join(st.home, "persist", `${MOVED}.md`)).slice(1, -1)); // ввод — текст JSON: косые Windows в нём удвоены
    expect(first.split("Ты перенесена на новую машину").length).toBe(2);
    expect(first).not.toContain("прежнее вложение");
    await st.turn("docs@laptop", [bot("a9", "продолжаю")]);
    expect(recordsOf(st, "t-old").map((x) => [x.seq, x.kind])).toEqual([[8, "mark"], [9, "in"], [10, "out"], [11, "end"]]);
  });

  // чьё: код — подъём из точки: блоки → память харнеса → сессия (points.ts, source и bringUp); решение дизайна (подъём из архива):
  // «остановленная или удалённая сессия открывается так же, как живая, — родной памятью из последней точки»; дизайн «Gemini во флоте», эталон 7
  it("эталон 7 · подъём убранной сессии из точки: папки нет — создана пустой, память харнеса на месте, сессия открыта; пакет git прежней точки не скачивается", async () => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points(), persist()] });
    const { s } = await st.open("site");
    const sid = s.rec.sessionId;
    const memory = join(memoryDir(s.rec.cwd), `${sid}.jsonl`);
    const text = JSON.stringify(user("u1", "привет")) + "\n";
    mkdirSync(memoryDir(s.rec.cwd), { recursive: true });
    writeFileSync(memory, text);
    // архив стенда: точка — то, что прислала машина; блоки — в хранилище стенда
    let put: any;
    st.services.handlers["points.put"] = (f) => {
      put = f;
      return f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${store.url}/b/${h}`])), done: false };
    };
    const saved = (await st.request("points.save", { to: CS }, PULT)).result as { point: string }, point = put;
    st.services.handlers["points.get"] = (f) => {
      expect(f).toMatchObject({ session: CS });
      return {
        session: { sid, machine: "laptop", callsign: CS, cwd: point.cwd, serial: "s-00000000-0000-4000-8000-0000000000aa", point: saved.point, last: 1, bytes: 0, spec: { ...point.spec, ...HIS } },
        files: [...(point.files as any[]).map((x) => ({ path: x.path, size: x.size, blocks: x.blocks.map((h: string) => ({ hash: h, url: `${store.url}/b/${h}` })) })), { path: "git.bundle", size: 9, blocks: [{ hash: "0".repeat(64), url: `${store.url}/b/bundle` }] }],
      };
    };
    // сессию убрали; в памяти прежней папки осталась копия того же разговора, ушедшая дальше точки. Поднимают в папку, которой нет, —
    // как на машине, где папки сессии не осталось
    expect((await st.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    const later = text + JSON.stringify(user("u2", "после точки")) + "\n";
    writeFileSync(memory, later);
    const back = join(st.dir, "site-back");
    const r = await st.request("session.open", { to: "@laptop", spec: { cwd: back }, source: { session: CS } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { callsign: CS } });
    expect(readdirSync(back)).toEqual([]);
    // память точки — в месте, которое назвал движок для новой папки
    expect(readFileSync(join(memoryDir(back), `${sid}.jsonl`), "utf8")).toBe(text);
    // чьё: тикет pmx6r0757-63, изменение 5 — прежние копии того же разговора в памяти других папок удаляются: харнес находит разговор
    // по номеру во всех папках и взял бы старую (engine/memory.ts, memoryPlace)
    expect(readdirSync(memoryDir(s.rec.cwd)).filter((n) => n.startsWith(sid))).toEqual([]);
    const raised = st.kernel.sessions.get(CS)!;
    // копии человек ещё не писал и срока непрерывного режима ей не давал
    expect(Object.keys(raised.rec.spec).filter((k) => k in HIS)).toEqual([]);
    await until(() => raised.state === "idle", "поднятая сессия готова");
    expect(st.sdk.last(CS)!.options).toMatchObject({ resume: sid, forkSession: true });
    // чьё: pmx6r0757-w1191 — та же сессия или вторая, говорит её отметка: у копии слов нет, поднятая (move) названа поднятой
    expect(recordsOf(st, raised.rec.talk)[0]).not.toHaveProperty("text");
    expect((await st.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    expect(await st.request("session.open", { to: "@laptop", spec: { cwd: back }, source: { session: CS, move: true } }, PULT)).toMatchObject({ ok: true, result: { callsign: CS } });
    expect(recordsOf(st, st.kernel.sessions.get(CS)!.rec.talk)[0]).toMatchObject({ kind: "mark", what: "open", way: "memory", text: "Сессия поднята из архива" });
  });

  // чьё: факт — 22 дек. 2026 на Windows открытие упало на базе agy, которую в этот миг читала последняя точка только что убранной сессии
  it.each(["позывным", "разговором"])("сессию убрали и сразу открыли из архива, назвав её %s: открытие ждёт её последнюю точку и поднимает именно её", async (by) => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points(), persist()] });
    const { s } = await st.open("site");
    await st.request("message", { to: CS, text: "привет" }, PULT);
    await st.settle(CS);
    await st.turn(CS, [bot("a1", "ок")]);
    const sid = s.rec.sessionId, talk = s.rec.talk!, memory = join(memoryDir(s.rec.cwd), `${sid}.jsonl`);
    const early = JSON.stringify(user("u1", "привет")) + "\n", whole = early + JSON.stringify(user("u2", "сказано перед удалением")) + "\n";
    mkdirSync(memoryDir(s.rec.cwd), { recursive: true });
    writeFileSync(memory, early);
    // архив стенда: поздние точки сессии записываются, когда тест разрешит
    let put: any, release!: () => void, held = false;
    const gate = new Promise<void>((r) => (release = r));
    st.services.handlers["points.put"] = async (f) => {
      if (!f.commit) return { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${store.url}/b/${h}`])), done: false };
      if (put) (held = true), await gate;
      put = f;
      return { upload: {}, done: true };
    };
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    let asked = 0;
    st.services.handlers["points.get"] = () => (asked++, {
      session: { sid, machine: "laptop", callsign: CS, cwd: put.cwd, serial: "s-00000000-0000-4000-8000-0000000000aa", point: put.point, last: 2, bytes: 0, spec: put.spec },
      files: (put.files as any[]).map((x) => ({ path: x.path, size: x.size, blocks: x.blocks.map((h: string) => ({ hash: h, url: `${store.url}/b/${h}` })) })),
    });
    writeFileSync(memory, whole);
    expect((await st.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    const opened = st.request("session.open", { to: "@laptop", spec: {}, source: by === "позывным" ? { session: CS } : { talk } }, PULT);
    await until(() => held, "последняя точка убранной сессии пишется");
    expect(asked).toBe(0);
    release();
    expect(await opened).toMatchObject({ ok: true, result: { callsign: CS } });
    expect(readFileSync(memory, "utf8")).toBe(whole);
  });

  // чьё: факт — 25 дек. 2026 точки двух убранных непрерывных сессий не снялись: файла сводки уже не было (pmx6r0757-w1508)
  it("непрерывную сессию со сводкой убрали и подняли: сводка у неё, прежний файл снят с диска, последняя точка легла без ошибки", async () => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points(), persist()] });
    const till = st.clock.now() + 8 * 3_600_000;
    const { s } = await st.open("site", { persist: till });
    await st.request("message", { to: CS, text: "привет" }, PULT);
    await st.settle(CS);
    await st.turn(CS, [bot("a1", "ок")]);
    mkdirSync(memoryDir(s.rec.cwd), { recursive: true });
    writeFileSync(join(memoryDir(s.rec.cwd), `${s.rec.sessionId}.jsonl`), JSON.stringify(user("u1", "привет")) + "\n");
    const sheet = (serial: string) => join(st!.home, "persist", `${serial}.md`), was = s.rec.serial;
    writeFileSync(sheet(was), "осталось проверить выкладку");
    let put: any;
    st.services.handlers["points.put"] = (f) => (f.commit ? ((put = f), { upload: {}, done: true }) : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${store.url}/b/${h}`])), done: false });
    st.services.handlers["points.get"] = () => ({
      session: { sid: put.sid, machine: "laptop", callsign: CS, cwd: put.cwd, serial: put.serial, point: put.point, last: 2, bytes: 0, spec: put.spec },
      files: (put.files as any[]).map((x) => ({ path: x.path, size: x.size, blocks: x.blocks.map((h: string) => ({ hash: h, url: `${store.url}/b/${h}` })) })),
    });
    expect((await st.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    const raise = () => st!.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, move: true } }, PULT), dir = join(st.home, "persist");
    // сводку положить некуда: отказ, и имя свободно (чьё: совет prod97, Opus, 25 дек. — pmx6r0757-w1511)
    await st.kernel.removed.settled({ session: CS });
    rmSync(dir, { recursive: true });
    writeFileSync(dir, "");
    expect((await raise()).ok).toBe(false);
    expect(st.kernel.sessions.has(CS)).toBe(false);
    rmSync(dir);
    expect(await raise()).toMatchObject({ ok: true, result: { callsign: CS } });
    const raised = st.kernel.sessions.get(CS)!;
    expect(raised.rec.spec.persist).toBe(till);
    expect((await st.request("session.sheet", { to: CS }, PULT)).result).toEqual({ text: "осталось проверить выкладку" });
    expect([was, raised.rec.serial].map((x) => existsSync(sheet(x)))).toEqual([false, true]);
    expect((st.journal() as any[]).filter((l) => l.word === "memory_broken")).toEqual([]);
  });

  // решение дизайна «Gemini во флоте»: «тот же харнес открывается родной памятью, история вложением — только другому харнесу»
  it("подъём из точки провайдером другого харнеса: память точки не кладётся, прошлое до места точки — вложением в первый ход; отметка open способом history называет прежний харнес", async () => {
    const text = JSON.stringify(user("u1", "Запомни кодовое слово ГРАНАТ")) + "\n";
    const hash = sha256(Buffer.from(text));
    const store = await blobs(gzipSync(Buffer.from(text)));
    st = await geminiStand();
    // разговор флота точки: её место — 3; ход после места в прошлое не входит
    const said: TalkRecord[] = [
      { talk: "t-old", seq: 1, at: 1, session: "docs@server", kind: "in", from: PULT, text: "Запомни кодовое слово ГРАНАТ" },
      { talk: "t-old", seq: 2, at: 2, session: "docs@server", kind: "out", harness: "claude", model: "claude-fable-5-2", parts: [{ t: "text", text: "Запомнил ГРАНАТ" }] },
      { talk: "t-old", seq: 3, at: 3, session: "docs@server", kind: "end", stop: "done" },
      { talk: "t-old", seq: 4, at: 4, session: "docs@server", kind: "in", from: PULT, text: "Теперь слово ЯШМА" },
      { talk: "t-old", seq: 5, at: 5, session: "docs@server", kind: "out", harness: "claude", model: "claude-fable-5-2", parts: [{ t: "text", text: "Запомнил ЯШМА" }] },
      { talk: "t-old", seq: 6, at: 6, session: "docs@server", kind: "end", stop: "done" },
    ];
    st.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: said.filter((r) => r.talk === f.talk), cut: false });
    // точку сняла сессия Claude Code: в документе ключа нет
    st.services.handlers["points.get"] = (f) => ({
      session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 3, spec: { name: "docs", cwd: st!.dir } },
      files: [{ path: "sid-x.jsonl", size: text.length, blocks: [{ hash, url: `${store.url}/b/${hash}` }] }],
    });
    const r = await st.request("session.open", { to: "@laptop", spec: GEMINI, source: { talk: "t-old" } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { callsign: "docs@laptop" } });
    const s = st.kernel.sessions.get("docs@laptop")!;
    // харнес — agy, новым разговором; процесса Claude Code нет
    const agy = st.agy("docs@laptop");
    expect(agy.requests.map((x) => x.method)).toEqual(["initialize", "session/new", "session/set_model"]);
    expect(st.sdk.of("docs@laptop")).toHaveLength(0);
    // память точки не легла ни в папку данных agy, ни в память Claude Code этой папки
    expect(existsSync(join(agy.dir, "antigravity-cli", "sid-x.jsonl"))).toBe(false);
    expect(existsSync(join(memoryDir(st.dir), "sid-x.jsonl"))).toBe(false);
    // свой разговор флота: первая запись — отметка «из разговора t-old до 3» историей от Claude Code
    expect(s.rec.talk).toBeDefined();
    expect(s.rec.talk).not.toBe("t-old");
    expect(recordsOf(st, s.rec.talk)[0]).toMatchObject({ seq: 1, kind: "mark", what: "open", way: "history", was: "claude", from: "t-old", upto: 3, harness: "agy", by: PULT });
    expect(st.services.of("session.history")).toMatchObject([{ talk: "t-old" }]);
    // первый ход agy: прошлое до места точки — вложением перед словами человека
    expect((await st.request("message", { to: "docs@laptop", text: "Какое слово?" }, PULT)).ok).toBe(true);
    await until(() => agy.prompts.length === 1, "первый ход agy");
    const prompt = agy.prompts[0]!.prompt as any[];
    expect(prompt).toHaveLength(2);
    const past = prompt[0].resource.text as string;
    expect(past.startsWith(`${VIEW_HEAD}\n\n`)).toBe(true);
    expect(past).toContain(`[${PULT}] Запомни кодовое слово ГРАНАТ`);
    expect(past).toContain("[ты] Запомнил ГРАНАТ");
    expect(past).not.toContain("ЯШМА");
    expect(prompt[1]).toEqual({ type: "text", text: "Какое слово?" });
  });

  // решение дизайна «Gemini во флоте»: «тот же харнес открывается родной памятью, история вложением — только другому харнесу»; перенос везёт память
  it("перенос с провайдером другого харнеса — отказ bad_input; прежнюю машину не просили отпустить сессию", async () => {
    st = await geminiStand();
    st.services.handlers["points.save"] = () => ({ point: "p9" });
    st.services.handlers["session.start"] = () => ({});
    st.services.handlers["session.remove"] = () => ({});
    st.services.handlers["points.get"] = (f) => ({
      session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } },
      files: [],
    });
    const r = await st.request("session.open", { to: "@laptop", spec: GEMINI, source: { session: "docs@server", move: true } }, PULT);
    expect(r).toMatchObject({ ok: false, error: "bad_input" });
    expect(st.services.of("points.save")).toEqual([]);
    expect(st.kernel.sessions.size).toBe(0);
    expect(st.holders.agys.size).toBe(0);
  });

  // чьё: код; условие page/d-session-image — памяти, которую ядро брать не станет, никто не качает: она бывает в сотни мегабайт
  it("разговор снимка уже ведёт сессия этой машины: копия встаёт на истории, и память снимка не качается", async () => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points()] });
    const { s } = await st.open("site"), text = `${JSON.stringify(user("u1", "привет"))}\n`;
    await st.turn(CS, [bot("a1", "привет")]);
    const files = await pointOf(store, { spec: { name: "docs", cwd: "~/docs" }, text }), hashOf = (path: string) => files.find((f) => f.path === path)!.blocks[0]!.hash;
    st.services.handlers["points.get"] = () => ({ session: { sid: s.rec.sessionId, machine: "server", callsign: "docs@server", cwd: st!.dir, serial: MOVED, point: "p9", last: 1, bytes: 0, talk: s.rec.talk, seq: s.rec.seq, spec: { name: "docs", cwd: st!.dir } }, files });
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: "docs@server" } }, PULT)).toMatchObject({ ok: true });
    const asked = store.seen.filter((x) => x.method === "GET").map((x) => x.url.split("/").at(-1));
    expect([asked.includes(hashOf("session.json")), asked.includes(hashOf("sid-x.jsonl"))]).toEqual([true, false]);
  });

  // чьё: код; условие page/d-session-image — не зная своей точки, архив слал бы всю память заново
  it("убранную подняли на той же машине: архив знает, из какой точки она встала, и новой точки сразу не пишет", async () => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points()] });
    const files = await pointOf(store, { spec: { name: "docs", cwd: "~/docs" }, text: `${JSON.stringify(user("u1", "привет"))}\n` });
    st.services.handlers["points.put"] = () => ({ upload: {}, done: true });
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "laptop", callsign: "docs@laptop", cwd: st!.dir, serial: MOVED, point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } }, files });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@laptop", move: true } }, PULT)).toMatchObject({ ok: true, result: { callsign: "docs@laptop" } });
    await until(() => st!.kernel.sessions.get("docs@laptop")!.state === "idle", "поднята");
    await st.settle("docs@laptop");
    expect(st.services.of("points.put")).toEqual([]);
    expect(st.stored("host-points").sessions["docs@laptop"]).toMatchObject({ point: "p9" });
  });

  // чьё: тикет pmx6r0757-w863 — место отпустили насовсем: возвращать сессию некому, и машину заново не ставят
  it("перенос с машины, которой во флоте больше нет: отпустить никого не просят, здесь встаёт копия последней точки", async () => {
    const store = await blobs(), asked: string[] = [];
    st = await stand({ modules: [chat(), points()] });
    const files = await pointOf(store, { spec: { name: "docs", cwd: "~/docs" }, text: `${JSON.stringify(user("u1", "привет"))}\n` });
    for (const type of ["points.save", "session.remove", "session.start"]) st.services.handlers[type] = () => (asked.push(type), {});
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } }, files, gone: true });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT)).toMatchObject({ ok: true, result: { callsign: "docs@laptop" } });
    expect(asked).toEqual([]);
    expect(st.kernel.sessions.get("docs@laptop")!.rec.serial).not.toBe(MOVED);
  });

  // устав: «система ловит, агент чинит» — без запасных режимов; дизайн «Gemini во флоте», сценарий «памяти харнеса нет»
  // чьё: тикет pmx6r0757-w863 и договор места — рядом с исходной встаёт копия, чья исходная во флоте есть; до ушедшей машины картина не достаёт
  it("копия сессии с машины, которой во флоте больше нет: картина флота отвечает отказом, а копия открывается — в корне", async () => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points()] });
    const files = await pointOf(store, { spec: { name: "docs", cwd: "~/docs" }, text: `${JSON.stringify(user("u1", "привет"))}\n` });
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p9", last: 1, bytes: 0, talk: "t-old", seq: 7, spec: { name: "docs", cwd: st!.dir } }, files, gone: true });
    st.services.handlers["fleet.list"] = (f) => {
      if ((f as { machine?: string }).machine) throw { word: "forbidden", message: "до машины server вы не достаёте" };
      return { machines: [], people: [], sessions: [] };
    };
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: "docs@server" } }, PULT)).toMatchObject({ ok: true, result: { callsign: "copy@laptop" } });
    expect(st.kernel.sessions.get("copy@laptop")!.rec.spec.under).toBeUndefined();
  });

  // устав: «система ловит, агент чинит» — без запасных режимов; дизайн «Gemini во флоте», сценарий «памяти харнеса нет»
  it("у разговора нет точек — отказ no_memory; прежнюю машину не просили отпустить сессию", async () => {
    st = await stand({ modules: [chat(), points()] });
    st.services.handlers["points.get"] = () => {
      throw { word: "not_found", message: "сессии docs@server в архиве нет" };
    };
    const r = await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } }, PULT);
    expect(r).toMatchObject({ ok: false, error: "no_memory" });
    expect(st.services.of("points.save")).toEqual([]);
    expect(st.kernel.sessions.size).toBe(0);
  });

  // чьё: договор «Машины и места», раздел 1, и стыки со сменой модели и непрерывным режимом — сессия встаёт на другой машине из этих строк
  it("session.json точки: запись сессии с местом вида и прежними разговорами, разделы модулей с отдыхом и сроком, сообщение, которого ход не взял; своей отметки архива нет", async () => {
    const store = await blobs();
    st = await stand({ modules: [chat(), points(), persist()] });
    const { s } = await st.open("site");
    expect((await st.request("session.update", { to: CS, patch: { persist: st.clock.now() + 3_600_000 } }, PULT)).ok).toBe(true);
    amend(s, (rec) => Object.assign(rec, { view: { after: 7 }, old: [{ id: "sid-was", key: "gemini", seq: 5 }] }));
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    st.kernel.disk.putInput(s.rec.serial, "m9", { at: 1, content: "и подвал" });
    let put: any;
    st.services.handlers["points.put"] = (f) => ((put = f), f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${store.url}/b/${h}`])), done: false });
    expect((await st.request("points.save", { to: CS }, PULT)).ok).toBe(true);
    const file = put.files.at(-1);
    expect(file.path).toBe("session.json");
    const rows = JSON.parse(gunzipSync(Buffer.from(await (await fetch(`${store.url}/b/${file.blocks[0]}`)).arrayBuffer())).toString("utf8"));
    expect(rows.session).toMatchObject({ serial: s.rec.serial, callsign: CS, view: { after: 7 }, old: [{ id: "sid-was", key: "gemini", seq: 5 }], spec: { persist: expect.any(Number) } });
    expect(rows.section["host-persist"]).toEqual(st.kernel.disk.section("host-persist", s.rec.serial).get());
    expect(rows.section["host-persist"]).toBeTruthy();
    expect(rows.section).not.toHaveProperty("host-points");
    expect(rows.input).toContainEqual(["m9", { at: 1, content: "и подвал" }]);
  });

  // чьё: код — точка несёт место в разговоре флота; points.save с move отвечает им новой машине (points.ts, snap и saveNow)
  it("точка несёт разговор флота и место сессии; points.save с move останавливает её", async () => {
    st = await stand({ modules: [chat(), points()] });
    const { s } = await st.open("site");
    await talk(st, ["Почини меню"]);
    mkdirSync(memoryDir(s.rec.cwd), { recursive: true });
    writeFileSync(join(memoryDir(s.rec.cwd), `${s.rec.sessionId}.jsonl`), JSON.stringify(user("u1", "Почини меню")) + "\n");
    const puts: any[] = [];
    st.services.handlers["points.put"] = (f) => (puts.push(f), { upload: {}, done: true });
    const r = await st.request("points.save", { to: CS, move: true }, PULT);
    expect(s.rec.seq).toBeGreaterThanOrEqual(3);
    expect(r).toMatchObject({ ok: true, result: { point: expect.stringMatching(/^p/) } });
    expect(puts[0]).toMatchObject({ talk: s.rec.talk, seq: s.rec.seq });
    expect(s.state).toBe("stopped");
  });

  // чьё: факт — тикет pmx6r0757-w1671: подъём убранной сессии на другой машине прерывал ход новой с тем же именем
  it("просят отпустить убранную, а под её именем уже другая: отказ not_found, другая работает", async () => {
    st = await stand({ modules: [chat(), points()] });
    const { s } = await st.open("site"), before = s.state;
    expect(await st.request("points.save", { to: CS, move: true, serial: "s-00000000-0000-4000-8000-0000000000aa" }, PULT)).toMatchObject({ ok: false, error: "not_found" });
    expect(s.state).toBe(before);
    expect(before).not.toBe("stopped");
  });
});

// чьё: устав — «у всех операций должен быть лимит» (слово пользователя 2 нояб.); предел тот же, что у вклада и старта модуля
describe("модуль не вернулся из проверки документа", () => {
  it("doc модуля не возвращается — session.open отказывает словом timeout за 12 с, сессии нет", async () => {
    const stuck = { name: "stuck", doc: () => new Promise<void>(() => {}) };
    st = await stand({ modules: [stuck] });
    const asked = st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }, PULT);
    await st.clock.due(12_000);
    expect(await asked).toMatchObject({ ok: false, error: "timeout" });
    expect(st.kernel.sessions.has(CS)).toBe(false);
  });
});

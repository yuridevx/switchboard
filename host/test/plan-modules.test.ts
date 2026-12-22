// План тестов v2, модули машины: отказы словом и ожидаемые ветки, которых не держал ни один тест.
// Источник свойств — устав («система ловит», graceful shutdown) и код (помечено «чьё: код»).
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as points, SAVE_MS } from "../src/modules/points/points.ts";
import { memoryDir, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const accept = () => void (st!.services.handlers["points.put"] = () => ({ upload: {}, done: true }));

describe("план v2: машина", () => {
  it("machine.dirs: путь не от ~ и не полный — отказ bad_dir", async () => {
    st = await stand({ modules: [machine()] });
    expect(await st.request("machine.dirs", { to: "@laptop", path: "projects/site" })).toMatchObject({ ok: false, error: "bad_dir" });
  });

  // чьё: код — договор: «before — время, до которого читать»
  it("журнал машины страницами: limit строк и cut; следующая страница по before — без повтора", async () => {
    st = await stand({ modules: [machine()] });
    for (let i = 0; i < 5; i++) {
      await st.request("session.stop", { to: `ghost${i}@laptop` });
      st.clock.advance(10);
    }
    const one = (await st.request("machine.journal", { to: "@laptop", limit: 2 })).result as { lines: Array<{ t: number; trace?: string; msg: string }>; cut: boolean };
    expect(one.lines).toHaveLength(2);
    expect(one.cut).toBe(true);
    const two = (await st.request("machine.journal", { to: "@laptop", limit: 2, before: one.lines.at(-1)!.t })).result as typeof one;
    expect(two.lines).toHaveLength(2);
    expect(two.lines.every((l) => l.t < one.lines.at(-1)!.t)).toBe(true);
  });
});

describe("план v2: точки", () => {
  const talk = (s: { rec: { cwd: string; sessionId: string } }) => {
    const dir = memoryDir(s.rec.cwd);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${s.rec.sessionId}.jsonl`), JSON.stringify({ type: "user", uuid: "u1", message: { content: "шаг" } }) + "\n");
  };

  // чьё: договор «Машины и места», раздел 1 — «первый снимок — при открытии; памяти харнеса ещё нет — в снимке только session.json»
  it("сессия открыта — первая точка сама: памяти разговора ещё нет, в точке строки сессии; из такой точки сессия не поднимается — no_memory", async () => {
    const s0 = await stand({ modules: [points()] });
    st = s0;
    accept();
    const { s } = await s0.open("site");
    await until(() => s0.services.of("points.put").length === 1, "первая точка");
    const put = s0.services.of("points.put")[0] as any;
    expect(put.files.map((f: { path: string }) => f.path)).toEqual(["session.json"]);
    s0.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: s0.dir, points: 1, last: 1 }, point: { point: "p1", at: 1 }, files: [{ path: "session.json", size: 1, blocks: [] }] });
    expect(await s0.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server" } })).toMatchObject({ ok: false, error: "no_memory" });
    expect(s0.kernel.sessions.size).toBe(1);
    expect(s.state).toBe("idle");
  });

  // дизайн «Gemini во флоте: один разговор, любые харнесы» — точка: место в разговоре, память харнеса и строки сессии; разговор точка не хранит.
  // чьё: код — какие файлы память, говорит движок (memory.of): сам разговор и всё в папке рядом с ним (разговоры субагентов)
  it("точка несёт файлы памяти, которые назвал движок: разговор и файлы субагентов рядом, без чужого разговора той же папки; функций SDK о разговоре не зовёт", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    talk(s);
    const dir = memoryDir(s.rec.cwd), sid = s.rec.sessionId;
    mkdirSync(join(dir, sid, "subagents"), { recursive: true });
    writeFileSync(join(dir, sid, "subagents", "agent-a1.jsonl"), JSON.stringify({ type: "user", uuid: "s1", message: { content: "субагент" } }) + "\n");
    writeFileSync(join(dir, "sid-other.jsonl"), JSON.stringify({ type: "user", uuid: "o1", message: { content: "чужой разговор" } }) + "\n");
    const puts: any[] = [];
    st.services.handlers["points.put"] = (f) => (puts.push(f), { upload: {}, done: true });
    const asked = st.sdk.fnCalls.length;
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(puts.at(-1).files.map((f: { path: string }) => f.path)).toEqual([`${sid}.jsonl`, `${sid}/subagents/agent-a1.jsonl`, "session.json"]);
    expect(st.sdk.fnCalls.slice(asked)).toEqual([]);
    // сводки разговора и текста для поиска в точке нет: разговор отдаёт история флота
    for (const gone of ["title", "model", "turns", "tokens", "text"]) expect(puts[0]).not.toHaveProperty(gone);
  });

  // чьё: код — договор: «stop — после точки остановить сессию»
  it("points.save stop: точка записана, сессия остановлена", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    talk(s);
    accept();
    expect((await st.request("points.save", { to: CS, stop: true })).result).toMatchObject({ point: expect.stringMatching(/^p/) });
    await until(() => s.state === "stopped", "stopped");
  });

  // чьё: код — «остановите её перед откатом» (points.ts, bringUp)
  it("открытие из точки: сессия этого разговора идёт на машине — отказ running, процесс не тронут", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    st.services.handlers["points.get"] = () => ({ session: { sid: s.rec.sessionId, machine: "laptop", callsign: CS, cwd: st!.dir, points: 1, last: 1 }, point: { point: "p1", at: 1 }, files: [{ path: "sid-x.jsonl", size: 0, blocks: [] }] });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, point: "p1" } })).toMatchObject({ ok: false, error: "running" });
    expect(s.state).toBe("idle");
    expect(st.holders.spawns).toHaveLength(1);
  });

  // устав: «соединение оборвалось» — ожидаемая ветка; чьё: код — «машина могла умереть»;
  // дизайн «Gemini во флоте: один разговор, любые харнесы», сценарий «прежняя машина не на связи» — у разговора одна пишущая машина (решение слепого архитектора)
  it("перенос: прежняя машина не на связи — здесь копия последней точки архива со своим разговором и отметкой «из разговора T до N»; session.start прежней не звали", async () => {
    st = await stand({ modules: [points()] });
    const asked: string[] = [];
    st.link.answers["points.save"] = (f) => (asked.push("save"), { type: "reply", id: f.id!, ok: false, error: "offline", why: "машина server не на связи" });
    st.link.answers["session.start"] = (f) => (asked.push("start"), { type: "reply", id: f.id!, ok: true, result: {} });
    st.link.answers["session.remove"] = (f) => (asked.push("remove"), { type: "reply", id: f.id!, ok: true, result: {} });
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, points: 2, last: 1, spec: { name: "docs", cwd: st!.dir, model: "m", memory: true, pieces: ["team/kit/base"] } }, point: { point: "p9", at: 1, talk: "t-old", seq: 6 }, files: [{ path: "sid-x.jsonl", size: 0, blocks: [] }] });
    const r = await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } });
    expect(r).toMatchObject({ ok: true, result: { callsign: "docs@laptop" } });
    expect(asked).not.toContain("start");
    expect(st.journal().some((l) => l.msg === "raise_release" && l.word === "offline")).toBe(true);
    // копия: свой разговор флота, первой записью — отметка «из разговора T до N»; в прежний разговор эта машина не пишет
    const s = st.kernel.sessions.get("docs@laptop")!;
    expect(s.rec.talk).toBeDefined();
    // точка прежней сборки несёт ключи, которых в договоре больше нет: документ поднят без них, остальное на месте
    expect(Object.keys(s.rec.spec).filter((k) => ["model", "memory", "pieces"].includes(k))).toEqual(["model"]);
    expect(s.rec.talk).not.toBe("t-old");
    expect(st.talk().filter((x) => x.talk === "t-old")).toEqual([]);
    expect(st.talk().filter((x) => x.talk === s.rec.talk)[0]).toMatchObject({ seq: 1, kind: "mark", what: "open", way: "memory", from: "t-old", upto: 6, harness: "claude" });
  });
});

describe("план v2: точки сами", () => {
  const line = (n: number) => JSON.stringify({ type: "user", uuid: `u${n}`, message: { content: `шаг ${n}` } }) + "\n";
  const fileOf = (s: { rec: { cwd: string; sessionId: string } }) => {
    const dir = memoryDir(s.rec.cwd);
    mkdirSync(dir, { recursive: true });
    return join(dir, `${s.rec.sessionId}.jsonl`);
  };

  const files = () => st!.services.of("points.put").filter((f) => (f as any).commit).map((f) => (f as any).files as Array<{ path: string; size: number }>);

  // чьё: эталон 1 «Машин и мест» — код пропускал конец хода раньше двух минут от прошлой точки, и снимка он не получал никогда: 170 сессий из 174 за сутки
  it("ход кончился через 10 с после снимка — следующий снимок не позже 2 минут, и в нём этот ход; ничего не менялось — снимка нет", async () => {
    st = await stand({ modules: [points()] });
    st.services.handlers["points.put"] = (f) => ({ upload: {}, done: !!f.commit });
    const { s } = await st.open("site");
    const file = fileOf(s), saved = () => files().length;
    await until(() => saved() === 1, "точка при открытии");
    writeFileSync(file, line(1));
    await st.turn(CS);
    await st.clock.due(SAVE_MS);
    await until(() => saved() === 2, "точка хода");
    st.clock.advance(10_000);
    writeFileSync(file, line(1) + line(2));
    await st.turn(CS);
    expect(saved()).toBe(2);
    await st.clock.due(SAVE_MS);
    await until(() => saved() === 3, "точка второго хода");
    expect(files().at(-1)![0]).toMatchObject({ path: `${s.rec.sessionId}.jsonl`, size: Buffer.byteLength(line(1) + line(2)) });
    await until(() => st!.journal().filter((l) => l.msg === "point").length === 3, "строки журнала");
    expect(st.journal().filter((l) => l.msg === "point").map((l) => l.waited)).toEqual([0, SAVE_MS, SAVE_MS]);
    expect(st.clock.pending()).not.toContain(SAVE_MS);
  });

  // чьё: договор «Машины и места», раздел 1 — «взятый ввод, правка записи»; не взятое сообщение обязано пережить смерть машины (эталон 5)
  it("сообщение в очереди занятой сессии и правка документа — тоже снимок: строки сессии в нём", async () => {
    st = await stand({ modules: [chat(), points()] });
    st.services.handlers["points.put"] = (f) => ({ upload: {}, done: !!f.commit });
    const { s, proc } = await st.open("site");
    await until(() => files().length === 1, "точка при открытии");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход идёт");
    expect((await st.request("message", { to: CS, text: "и подвал" }, "pult~yuri@example.com")).ok).toBe(true);
    await st.clock.due(SAVE_MS);
    await until(() => files().length === 2, "точка очереди");
    expect((await st.request("session.update", { to: CS, patch: { title: "Сайт" } }, "pult~yuri@example.com")).ok).toBe(true);
    await st.clock.due(SAVE_MS);
    await until(() => files().length === 3, "точка правки");
  });

  // чьё: приёмка очереди «короткие раньше», 22 дек. — файлы Antigravity исчезают под чтением: сессия без размера не должна выпасть из очереди
  it("размер памяти в срок не посчитался — сессия снимается всё равно, и следующие перемены тоже", async () => {
    st = await stand({ modules: [points()] });
    accept();
    const { s } = await st.open("site"), puts = () => st!.services.of("points.put").length;
    await st.turn(CS);
    await until(() => puts() === 1, "точка при открытии");
    writeFileSync(fileOf(s), line(1));
    const memory = (st.kernel as any).engineOf(s).memory, files = memory.files;
    memory.files = (...x: unknown[]) => { memory.files = files; throw new Error(`ENOENT: ${x[0]}`); };
    await st.clock.due(SAVE_MS);
    await until(() => puts() === 2, "снимок после сбоя счёта");
    writeFileSync(fileOf(s), line(1) + line(2));
    await st.turn(CS);
    await st.clock.due(SAVE_MS);
    await until(() => puts() === 3, "снимок следующей перемены");
  });

  // чьё: вопрос выкладки, 22 дек. — после обновления снимка ждут все сессии машины разом, и в ту же минуту сверяют, что они живы
  it("срок пришёл у многих сессий разом — снимки идут по одному, короткие раньше; просьба человека очереди не ждёт; Host уходит — начатый доводит, остальных не начинает", async () => {
    st = await stand({ modules: [points()] });
    accept();
    const names = ["a", "b", "c", "d"];
    for (const n of names) {
      await st.open(n);
      await st.turn(`${n}@laptop`);
    }
    await until(() => st!.services.of("points.put").length === names.length, "точки при открытии");
    // память у «a» самая длинная, у «c» — самая короткая
    for (const [n, lines] of [["a", 9], ["b", 5], ["c", 1], ["d", 7]] as const) writeFileSync(fileOf(st.kernel.sessions.get(`${n}@laptop`)!), line(1).repeat(lines));
    const free: Array<() => void> = [], begun: string[] = [];
    st.services.handlers["points.put"] = (f) => new Promise((r) => (begun.push(String(f.callsign)), free.push(() => r({ upload: {}, done: true }))));
    await st.clock.due(SAVE_MS);
    await until(() => begun.length === 1, "первый снимок");
    const asked = st.request("points.save", { to: "d@laptop" });
    await until(() => begun.length === 2, "снимок по просьбе");
    expect(begun).toEqual(["c@laptop", "d@laptop"]);
    free[1]!();
    expect((await asked).ok).toBe(true);
    free[0]!();
    await until(() => begun.length === 3, "следующий снимок");
    expect(begun[2]).toBe("b@laptop");
    const down = st.kernel.shutdown("SIGTERM");
    await until(() => st!.clock.pending().includes(30_000), "остановка ждёт снимок");
    free[2]!();
    await down;
    expect(begun).toHaveLength(3);
  });

  // чьё: слово владельца 22 дек. — «хранить нужно только сессию, без файлов»; эталон 2 «Машин и мест»
  it("снимок не читает и не пишет в папке сессии: папки нет вовсе — точка снята, папка не появилась", async () => {
    st = await stand({ modules: [points()] });
    accept();
    const { s } = await st.open("site");
    writeFileSync(fileOf(s), line(1));
    rmSync(s.rec.cwd, { recursive: true });
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(existsSync(s.rec.cwd)).toBe(false);
  });

  // чьё: договор «Машины и места», третий проход архитектора — сессия, чей снимок отстал, ждать своей следующей перемены не должна
  it("новый Host: разговор ушёл дальше места точки или прежняя сборка места не записала — снимок не позже 2 минут после старта; точка на месте — снимка нет", async () => {
    st = await stand({ modules: [points()] });
    accept();
    const { s } = await st.open("site");
    await st.turn(CS);
    expect((await st.request("session.stop", { to: CS })).ok).toBe(true);
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    const home = st.home, mark = () => st!.kernel.disk.section<Record<string, unknown>>("host-points", s.rec.serial);
    const next = async () => {
      await st!.stop();
      st = await stand({ home, modules: [points()] });
      accept();
    };
    await next();
    expect(st.clock.pending()).not.toContain(SAVE_MS);
    for (const old of [{ point: "p1" }, { point: "p1", digest: "d", seq: s.rec.seq! - 1 }]) {
      mark().set(old);
      await next();
      await st.clock.due(SAVE_MS);
      await until(() => st!.services.of("points.put").length === 1, "точка нового Host");
      expect((st.services.of("points.put")[0] as any).serial).toBe(s.rec.serial);
      await until(() => mark().get()?.seq === s.rec.seq, "место точки записано");
    }
  });

  // устав: graceful shutdown — «доводит или отдаёт текущее»
  it("штатная остановка Host: идущая точка записана в архив до выхода", async () => {
    st = await stand({ modules: [points()] });
    accept();
    const { s } = await st.open("site");
    await until(() => st!.journal().some((l) => l.msg === "point"), "точка при открытии");
    writeFileSync(fileOf(s), line(1));
    let release = () => {};
    let written = false;
    st.services.handlers["points.put"] = () => new Promise((r) => (release = () => ((written = true), r({ upload: {}, done: true }))));
    const saving = st.request("points.save", { to: CS });
    await until(() => st!.services.of("points.put").length === 2, "точка пошла");
    const down = st.kernel.shutdown("SIGTERM");
    await until(() => st!.clock.pending().includes(30_000), "остановка ждёт точку");
    expect(st.exits).toEqual([]);
    release();
    await down;
    expect(written).toBe(true);
    expect((await saving).ok).toBe(true);
    expect(st.exits).toEqual([0]);
  });
});

// План тестов v2, модули машины: отказы словом и ожидаемые ветки, которых не держал ни один тест.
// Источник свойств — устав («система ловит», graceful shutdown) и код (помечено «чьё: код»).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as points } from "../src/modules/points/points.ts";
import { memoryDir, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const row = (cs: string) => st!.link.rows(cs).at(-1)!.row as any;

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
  const accept = () => {
    st!.services.handlers["points.put"] = () => ({ upload: {}, done: true });
  };

  // чьё: код — «файла разговора ещё нет — не сбой»; дизайн «Gemini во флоте: один разговор, любые харнесы» — файлы памяти называет движок:
  // разговора на диске нет — файлов нет, и точке нечего нести
  it("points.save: разговора на диске ещё нет — отказ no_file, точка в архив не ушла, причины сбоя в строке сессии нет", async () => {
    st = await stand({ modules: [points()] });
    await st.open("site", { backup: true });
    expect(await st.request("points.save", { to: CS })).toMatchObject({ ok: false, error: "no_file" });
    expect(st.services.of("points.put")).toEqual([]);
    expect(row(CS).archiveError).toBeUndefined();
  });

  // дизайн «Gemini во флоте: один разговор, любые харнесы» — точка: место в разговоре, память харнеса и снимок папки; разговор точка не хранит.
  // чьё: код — какие файлы память, говорит движок (memory.of): сам разговор и всё в папке рядом с ним (разговоры субагентов)
  it("точка несёт файлы памяти, которые назвал движок: разговор и файлы субагентов рядом, без чужого разговора той же папки; функций SDK о разговоре не зовёт", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    talk(s);
    const dir = memoryDir(s.rec.cwd), sid = s.rec.sessionId;
    mkdirSync(join(dir, sid, "subagents"), { recursive: true });
    writeFileSync(join(dir, sid, "subagents", "agent-a1.jsonl"), JSON.stringify({ type: "user", uuid: "s1", message: { content: "субагент" } }) + "\n");
    writeFileSync(join(dir, "sid-other.jsonl"), JSON.stringify({ type: "user", uuid: "o1", message: { content: "чужой разговор" } }) + "\n");
    const puts: any[] = [];
    st.services.handlers["points.put"] = (f) => (puts.push(f), { upload: {}, done: true });
    const asked = st.sdk.fnCalls.length;
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(puts[0].files.map((f: { path: string }) => f.path)).toEqual([`${sid}.jsonl`, `${sid}/subagents/agent-a1.jsonl`]);
    expect(st.sdk.fnCalls.slice(asked)).toEqual([]);
    // сводки разговора и текста для поиска в точке нет: разговор отдаёт история флота
    for (const gone of ["title", "model", "turns", "tokens", "text"]) expect(puts[0]).not.toHaveProperty(gone);
  });

  // чьё: код — договор: «stop — после точки остановить сессию»
  it("points.save stop: точка записана, сессия остановлена", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    talk(s);
    accept();
    expect((await st.request("points.save", { to: CS, stop: true })).result).toMatchObject({ point: expect.stringMatching(/^p/) });
    await until(() => s.state === "stopped", "stopped");
  });

  // чьё: код — «остановите её перед откатом» (points.ts, bringUp)
  it("открытие из точки: сессия этого разговора идёт на машине — отказ running, процесс не тронут", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    st.services.handlers["points.get"] = () => ({ session: { sid: s.rec.sessionId, machine: "laptop", callsign: CS, cwd: st!.dir, points: 1, last: 1 }, point: { point: "p1", at: 1 }, files: [] });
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
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, points: 2, last: 1, spec: { name: "docs", cwd: st!.dir, model: "m", memory: true, pieces: ["team/kit/base"] } }, point: { point: "p9", at: 1, talk: "t-old", seq: 6 }, files: [] });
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

  // чьё: код — «конец хода — точка не чаще раза в 2 мин»
  it("конец хода — точка сама; следующий ход кончился сразу — второй точки нет, хотя разговор изменился", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    const file = fileOf(s);
    writeFileSync(file, line(1));
    let puts = 0;
    st.services.handlers["points.put"] = () => (puts++, { upload: {}, done: true });
    await st.turn(CS);
    await until(() => puts === 1, "точка после хода");
    writeFileSync(file, line(1) + line(2));
    await st.turn(CS);
    // барьер — та же очередь точек сессии: точка по запросу записана — точка конца хода, будь она, записана раньше неё
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(st.journal().filter((l) => l.msg === "point")).toHaveLength(2);
  });

  // чьё: код — «не чаще раза в 2 мин»: такт идёт по часам ядра
  it("ход кончился через 2 минуты после прошлой точки — точка снимается снова", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    const file = fileOf(s);
    writeFileSync(file, line(1));
    let puts = 0;
    st.services.handlers["points.put"] = () => (puts++, { upload: {}, done: true });
    await st.turn(CS);
    await until(() => puts === 1, "точка после хода");
    st.clock.advance(2 * 60_000);
    writeFileSync(file, line(1) + line(2));
    await st.turn(CS);
    await until(() => puts === 2, "точка через 2 минуты");
  });

  // чьё: код — «ход идёт 10 мин — точка посреди хода»
  it("долгий ход: каждые 10 минут — точка посреди хода; ход кончился — такт снят", async () => {
    st = await stand({ modules: [points()] });
    const { s, proc } = await st.open("site", { backup: true });
    const file = fileOf(s);
    writeFileSync(file, line(1));
    let puts = 0;
    st.services.handlers["points.put"] = () => (puts++, { upload: {}, done: true });
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход идёт");
    st.clock.advance(10 * 60_000);
    await until(() => puts === 1, "точка на десятой минуте");
    writeFileSync(file, line(1) + line(2));
    st.clock.advance(10 * 60_000);
    await until(() => puts === 2, "точка на двадцатой минуте");
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle" });
    await until(() => s.state === "idle", "ход кончился");
    st.clock.advance(10 * 60_000);
    // барьер — та же очередь точек сессии: точка по запросу записана — точка такта, будь она, записана раньше неё
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(st.journal().filter((l) => l.msg === "point")).toHaveLength(3);
  });

  // устав: graceful shutdown — «доводит или отдаёт текущее»
  it("штатная остановка Host: идущая точка записана в архив до выхода", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    writeFileSync(fileOf(s), line(1));
    let release = () => {};
    let written = false;
    st.services.handlers["points.put"] = () => new Promise((r) => (release = () => ((written = true), r({ upload: {}, done: true }))));
    const saving = st.request("points.save", { to: CS });
    await until(() => st!.services.of("points.put").length === 1, "точка пошла");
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

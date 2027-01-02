// Эталоны машины для Верфи: задача дела приходит с номером и один раз, остановленную поднимает только запуск по имени, правила и отказы — о делах, а не о досках.
// чьё: 11 — слово владельца о сроках; остальное — дизайн page/d-workshop-lead, «Машина», принятый словом «делай».
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CALL_MS, RULES, type SessionRow, YARD_RULES } from "@sb/protocol";
import { modeText } from "../src/modules/persist/mode.ts";
import { fleetPrompt } from "../src/core/prompt.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as work } from "../src/modules/work/work.ts";
import { type FakeProc, stand, type Stand, until } from "../stand/index.ts";

let st: Stand;
afterEach(() => st?.stop());
const YARD = ".yard", CS = "site-y1@laptop", PULT = "pult~yuri@example.com";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lastInput = (p: FakeProc) => String(p.inputs.at(-1)!.message.content);
/** Флот с проектом site; Верфь зовёт работника дела site-y1. */
async function yard() {
  st = await stand({ modules: [chat(), work()] });
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  st.services.handlers["work.turn"] = () => ({});
  const spec = { name: "site-y1", cwd: join(st.dir, "site"), project: "site" };
  const task = (n: number, text: string, o: object = {}) => st.request("role.wake", { to: "@laptop", name: "site-y1", text, ticket: "site-y1", uuid: uuid(n), ...o }, YARD);
  const row = () => st.kernel.sessions.get(CS)!.row();
  return { task, row, open: () => task(1, "Обойди столб", { spec }) };
}

describe("Верфь зовёт сессию", () => {
  it("задача дела открывает работника и приходит тегом task с номером; повтор с тем же номером ввода второй раз не приходит", async () => {
    const { open, row } = await yard(), r = await open();
    expect(r).toMatchObject({ ok: true, result: { callsign: CS, serial: row().serial } });
    const p = st.proc(CS);
    await until(() => p.inputs.length === 1, "задача во вводе");
    expect(lastInput(p)).toBe('<fleet from=".yard" kind="task" ticket="site-y1">\nОбойди столб\n</fleet>');
    expect(row().by).toBe(YARD);
    // ответ до Верфи не дошёл — она шлёт то же ещё раз, и посреди хода, и после него
    expect(await open()).toMatchObject({ ok: true, result: { serial: row().serial } });
    await st.turn(CS);
    expect(await open()).toMatchObject({ ok: true });
    await st.settle(CS);
    expect(p.inputs).toHaveLength(1);
  });

  // чьё: вопрос владельца 1 янв. 2027 — куча сессий внизу списка (y61): работниц держит папка под корневой
  it("Верфь заводит папку под названной сессией: процесса у неё нет, в картине она остановлена и ни разу не запущена; занятое имя — отказ", async () => {
    const { open, row } = await yard();
    await open();
    const folder = () => st.request("session.open", { to: "@laptop", spec: { name: "site-hands", title: "Работники Верфи", cwd: join(st.dir, "site"), project: "site" }, place: { under: CS }, stopped: true }, YARD);
    expect(await folder()).toMatchObject({ ok: true, result: { callsign: "site-hands@laptop" } });
    expect(st.kernel.sessions.get("site-hands@laptop")!.row()).toMatchObject({ state: "stopped", fresh: true, by: YARD, halt: { why: "folder", by: YARD }, spec: { title: "Работники Верфи", under: row().serial } });
    expect(await folder()).toMatchObject({ ok: false, error: "name_taken" });
  });
  // чьё: восьмой круг совета, 1 янв. 2027, 43 — картина службы отстаёт, и задачу прочла бы другая сессия под тем же именем
  it("под этим именем уже другая сессия: ни ввода, ни запуска, ни остановки ей не достаётся; номера нет или он её — всё как прежде", async () => {
    const { open, row, task } = await yard();
    await open();
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    await st.turn(CS);
    const mine = { serial: row().serial }, other = { serial: "s-00000000-0000-4000-8000-000000000009" }, note = { to: CS, kind: "task", ticket: "site-y1", text: "не тебе", uuid: uuid(8) };
    for (const r of [await task(7, "не тебе", other), await st.request("notice", { ...note, ...other }, YARD), ...(await Promise.all(["session.start", "session.stop", "session.remove"].map((t) => st.request(t, { to: CS, ...other }, YARD)))), await st.request("session.call", { to: CS, method: "compact", ...other }, YARD)])
      expect(r).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("другая сессия") });
    expect([row().state, st.proc(CS).inputs.length]).toEqual(["idle", 1]);
    expect(await st.request("role.wake", { to: "@laptop", name: "site-y2", text: "не тебе", spec: { name: "site-y2", cwd: join(st.dir, "site"), project: "site" }, ...other }, YARD)).toMatchObject({ ok: false, error: "not_found" });
    expect(st.kernel.sessions.has("site-y2@laptop")).toBe(false);
    expect((await st.request("notice", { ...note, ...mine }, YARD)).ok).toBe(true);
    await until(() => st.proc(CS).inputs.length === 2, "своя взяла");
    await st.turn(CS);
    expect((await st.request("session.stop", { to: CS, ...mine }, YARD)).ok).toBe(true);
    expect((await st.request("session.start", { to: CS }, YARD)).ok).toBe(true);
  });
  // чьё: девятый круг совета, 1 янв. 2027, 86 и 87 — удаление ушедшей в другой проект не вернуть
  it("сессия та же, а проект уже другой: кадр прежнего проекта её не трогает, и тот, что ждал, пока она уходила, — тоже", async () => {
    const { open, row, task } = await yard(), site = () => ({ serial: row().serial, project: "site" }), move = (project: string) => st.request("session.update", { to: CS, patch: { project } }, PULT);
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }, { id: "other", name: "Другой", members: [] }] });
    await open();
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    await st.turn(CS);
    await st.settle(CS);
    const { roots } = st.kernel, keep = roots.keep.bind(roots);
    for (const type of ["session.stop", "session.remove"]) {
      roots.keep = async (...a) => { roots.keep = keep; await move("other"); return keep(...a); };
      expect(await st.request(type, { to: CS, calm: true, ...site() }, YARD), type).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("не в проекте site") });
      expect((await move("site")).ok).toBe(true);
    }
    await move("other");
    const note = { to: CS, text: "не тебе", uuid: uuid(8), ...site() };
    for (const r of [await task(7, "не тебе", site()), await task(7, "не тебе", { ...site(), ticket: undefined }), await st.request("notice", { ...note, kind: "task", ticket: "site-y1" }, YARD), await st.request("message", { ...note, priority: "quiet" }, YARD), ...(await Promise.all(["session.start", "session.stop", "session.remove"].map((t) => st.request(t, { to: CS, ...site() }, YARD))))])
      expect(r).toMatchObject({ ok: false, error: "not_found" });
    expect([row().state, st.proc(CS).inputs.length]).toEqual(["idle", 1]);
  });
  // чьё: десятый круг совета, 1 янв. 2027, 110 — нашли все трое
  it.each(["session.stop", "session.remove"])("%s без номера: пока спрашивали о корневой, сессия ушла, а под её именем встала другая — ту не трогают; не встала — отказ словом", async (type) => {
    const { open, row, task } = await yard(), { roots } = st.kernel, keep = roots.keep.bind(roots);
    await open();
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    await st.turn(CS);
    await st.settle(CS);
    const meanwhile = (next: () => Promise<unknown>) => void (roots.keep = async (...a) => { roots.keep = keep; await st.request("session.remove", { to: CS }, YARD); await next(); return keep(...a); });
    meanwhile(() => open());
    expect(await st.request(type, { to: CS }, PULT)).toMatchObject({ ok: false, error: "not_found" });
    await until(() => st.proc(CS).inputs.length === 1, "другая взяла свою задачу");
    await st.turn(CS);
    await st.settle(CS);
    expect(row().state).toBe("idle");
    meanwhile(async () => {});
    expect(await st.request(type, { to: CS }, PULT)).toMatchObject({ ok: false, error: "not_found" });
    expect((await task(5, "ещё")).ok).toBe(false);
  });
  // чьё: одиннадцатый круг совета, 1 янв. 2027, 120
  it.each(["session.stop", "session.remove"])("%s без номера и проекта: пока спрашивали о корневой, сессия ушла в другой проект — её не трогают", async (type) => {
    const { open, row } = await yard(), { roots } = st.kernel, keep = roots.keep.bind(roots);
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }, { id: "other", name: "Другой", members: [] }] });
    await open();
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    await st.turn(CS);
    await st.settle(CS);
    roots.keep = async (...a) => { roots.keep = keep; await keep(...a); await st.request("session.update", { to: CS, patch: { project: "other" } }, PULT); };
    expect(await st.request(type, { to: CS }, PULT)).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("сменила проект") });
    expect([row().state, row().spec.project]).toEqual(["idle", "other"]);
    expect((await st.request(type, { to: CS }, PULT)).ok).toBe(true);
  });
  // чьё: двенадцатый круг совета, 1 янв. 2027, 136
  it.each([["до конца хода", true], ["до конца хода", false], ["пока спрашивали о корневой", true]])("убрать просили после хода, а сессия ушла в другой проект %s, номер и проект названы — %s: её не трогают, и просившему — причина", async (when, named) => {
    const { open, row } = await yard(), { roots } = st.kernel, keep = roots.keep.bind(roots), move = () => st.request("session.update", { to: CS, patch: { project: "other" } }, PULT);
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }, { id: "other", name: "Другой", members: [] }] });
    await open();
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    const s = st.kernel.sessions.get(CS)!;
    st.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход идёт");
    expect((await st.request("session.remove", { to: CS, after_turn: true, ...(named ? { serial: row().serial, project: "site" } : {}) }, YARD)).result).toEqual({ after_turn: true });
    if (when === "до конца хода") await move();
    else roots.keep = async (...a) => { roots.keep = keep; await keep(...a); await move(); };
    await st.turn(CS);
    await until(() => !s.leaves || !st.kernel.sessions.has(CS), "просьба решена");
    expect([st.kernel.sessions.get(CS) === s, s.state, s.rec.spec.project]).toEqual([true, "idle", "other"]);
  });
  it("эталон 12 · остановленной ввода не дать, кто бы её ни остановил; Верфь запустила её по имени — задача приходит в тот же разговор", async () => {
    const { open, task, row } = await yard();
    await open();
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    await st.turn(CS);
    const { serial } = row(), talk = st.kernel.sessions.get(CS)!.rec.sessionId;
    expect((await st.request("session.stop", { to: CS }, YARD)).ok).toBe(true);
    expect(row()).toMatchObject({ state: "stopped", halt: { by: YARD } });
    expect(await task(2, "«нет»: блокер")).toMatchObject({ ok: false, error: "stopped" });
    expect((await st.request("session.start", { to: CS }, YARD)).ok).toBe(true);
    expect(await task(2, "«нет»: блокер")).toMatchObject({ ok: true, result: { callsign: CS, serial } });
    await until(() => st.proc(CS).inputs.length === 1, "задача у нового процесса");
    expect([lastInput(st.proc(CS)), st.kernel.sessions.get(CS)!.rec.sessionId]).toEqual([expect.stringContaining("«нет»: блокер"), talk]);
    await st.turn(CS);
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect(await task(3, "ещё раз")).toMatchObject({ ok: false, error: "stopped" });
    expect(row().state).toBe("stopped");
  });

  it("сводка ведущей — побудкой после хода; повтор с тем же номером — один раз; чужому адресу — отказ", async () => {
    const { open } = await yard();
    await open();
    const p = st.proc(CS), digest = (n: number, from = YARD) => st.request("role.wake", { to: "@laptop", name: "site-y1", text: "Сводка цели", uuid: uuid(n) }, from);
    await until(() => p.inputs.length === 1, "задача во вводе");
    await st.turn(CS);
    expect(await digest(7, "root@laptop")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await digest(7)).toMatchObject({ ok: true, result: { queued: false } });
    await until(() => p.inputs.length === 2, "сводка во вводе");
    expect(lastInput(p)).toBe('<fleet from=".yard" kind="wake">\nСводка цели\n</fleet>');
    await st.turn(CS);
    expect(await digest(7)).toMatchObject({ ok: true });
    await st.settle(CS);
    expect(p.inputs).toHaveLength(2);
  });
});

// На этих фактах стоит поддельная машина служб (services/test/yard-machine.ts): разошлись — правят оба места. чьё: стопы совета 1 янв. 2027 — стенд служб дважды прятал ошибку Верфи
describe("что видят службы", () => {
  // чьё: стоп совета 1 янв. 2027 — побудка ведущей уходила чужой сессии того же имени, а её модель меняли
  it("имя занято сессией другого проекта: ни задачи, ни сводки, ни модели ей не дают", async () => {
    const { open, task, row } = await yard();
    await open();
    const p = st.proc(CS);
    await until(() => p.inputs.length === 1, "задача во вводе");
    await st.turn(CS);
    const was = row(), other = { spec: { name: "site-y1", cwd: join(st.dir, "site"), project: "shop", model: "claude-haiku-5-5" } };
    for (const o of [other, { ...other, ticket: undefined }]) expect(await task(9, "Ты ведущая", o)).toMatchObject({ ok: false, error: "name_taken", why: expect.stringContaining("сессия проекта site") });
    await st.settle(CS);
    expect([p.inputs.length, row().spec.model]).toEqual([1, was.spec.model]);
  });

  const says = (text: string) => ({ type: "assistant", uuid: text, message: { role: "assistant", content: [{ type: "text", text }] } });
  /** строка сессии, какой она ушла в картину последней */
  const shown = () => st.link.rows(CS).at(-1)!.row as SessionRow | null, rows = () => st.link.rows(CS).map((f) => (f.row as SessionRow | null)?.state);
  /** работница сделала первый ход, и прошёл час: last — его конец */
  async function rested() {
    const y = await yard();
    await y.open();
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    await st.turn(CS, [says("сделано")]);
    const last = shown()!.last!;
    st.clock.advance(3_600_000);
    return { ...y, last, give: (n: number, from = YARD) => st.request("notice", { to: CS, kind: "result", ticket: "site-y2", text: `ответ ${n}`, uuid: uuid(n) }, from) };
  }

  it("открыта — «запускается», потом «свободна», и часа работы ещё нет: его ставит конец хода", async () => {
    const { open } = await yard();
    await open();
    expect([...new Set(rows())]).toEqual(["starting", "idle"]);
    expect(shown()).not.toHaveProperty("last");
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    await st.turn(CS, [says("сделано")]);
    expect(shown()).toMatchObject({ state: "idle", last: st.clock.now() });
  });

  it("ввод принят, а ход ещё не начался: в картине она свободна, с прежним часом работы; начался — занята, и только конец двигает час", async () => {
    const { give, last } = await rested();
    expect((await give(2)).ok).toBe(true);
    await until(() => st.proc(CS).inputs.length === 2, "ответ во вводе");
    expect(shown()).toMatchObject({ state: "idle", last });
    st.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => shown()!.state === "busy", "занята");
    expect(shown()!.last).toBe(last);
    await st.turn(CS, [says("прочла")]);
    expect(shown()).toMatchObject({ state: "idle", last: st.clock.now() });
  });

  it("остановили раньше, чем прочла: ввод цел и ждёт запуска; новому — отказ, повтору принятого — нет; запуск часа работы не двигает", async () => {
    const { give, last } = await rested();
    await give(2);
    await until(() => st.proc(CS).inputs.length === 2, "ответ во вводе");
    expect((await st.request("session.stop", { to: CS }, YARD)).ok).toBe(true);
    expect(shown()).toMatchObject({ state: "stopped", last, halt: { by: YARD } });
    expect([await give(2), await give(3)]).toMatchObject([{ ok: true }, { ok: false, error: "stopped" }]);
    const before = rows().length;
    expect((await st.request("session.start", { to: CS }, YARD)).ok).toBe(true);
    expect([rows().slice(before), shown()]).toMatchObject([["starting", "idle"], { state: "idle", last }]);
    expect(shown()).not.toHaveProperty("halt");
    await until(() => st.proc(CS).inputs.length === 1, "непрочитанное у нового процесса");
    expect(lastInput(st.proc(CS))).toContain("ответ 2");
  });

  it("убрали раньше, чем прочла: ввод пропал вместе с ней, и новой под тем же именем он не достанется", async () => {
    const { give, task } = await rested(), { serial } = shown()!;
    await give(2);
    await until(() => st.proc(CS).inputs.length === 2, "ответ во вводе");
    expect((await st.request("session.remove", { to: CS }, YARD)).ok).toBe(true);
    expect(st.link.rows(CS).at(-1)!.row).toBeNull();
    expect([await give(3), await st.request("session.stop", { to: CS }, YARD), await task(3, "без документа")]).toMatchObject([{ error: "not_found" }, { error: "not_found" }, { error: "no_session" }]);
    await task(4, "заново", { spec: { name: "site-y1", cwd: join(st.dir, "site"), project: "site" } });
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    expect([shown()!.serial === serial, lastInput(st.proc(CS))]).toEqual([false, expect.stringContaining("заново")]);
  });

  // на этом стоит вход действия Верфи: вызов, написанный до новых слов о деле, службы не исполняют
  it("прочла ли ввод, говорит повтор его номера: пришёл посреди хода — ждёт (queued), пока ход его не возьмёт", async () => {
    const { give } = await rested(), queued = async (n: number) => ((await give(n)).result as { queued?: boolean }).queued, { kernel } = st;
    expect(await queued(2)).toBe(false);
    await until(() => st.proc(CS).inputs.length === 2, "ответ во вводе");
    st.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => shown()!.state === "busy", "занята");
    expect([await queued(3), await queued(3)]).toEqual([true, true]);
    await until(() => st.proc(CS).inputs.length === 3, "второй ответ во вводе");
    st.proc(CS).start(uuid(3));
    await until(() => !kernel.sessions.get(CS)!.messages().includes(uuid(3)), "ход взял");
    expect(await queued(3)).toBe(false);
  });

  // чьё: пятый круг совета — давшая переехала, и повтор её задачи получал отказ: службы считали взятое недошедшим
  it("давшую переименовали или её уже нет: повтор номера — о прежнем вводе; сообщение с номером чужого — отказ", async () => {
    const { give } = await rested(), id = uuid(9), letter = (from: string) => st.request("message", { to: CS, text: "к сведению", priority: "quiet", uuid: id }, from);
    expect([await give(2, "boss@laptop"), await give(2, "boss@server"), await give(2)].map((r) => r.ok)).toEqual([true, true, true]);
    await until(() => st.proc(CS).inputs.length === 2, "ответ во вводе");
    await st.settle(CS);
    expect(st.proc(CS).inputs).toHaveLength(2);
    expect([await letter("boss@laptop"), await letter("chief@laptop")].map((r) => r.error)).toEqual([undefined, "not_owner"]);
  });

  it("упала: ввода не берёт, а запуск по имени её поднимает", async () => {
    const { give, task } = await rested(), dud = () => { const p = st.proc(CS); return p?.failInit && p.alive ? p : undefined; };
    st.holders.failInitNext = 1;
    st.proc(CS).exit(1);
    // и новый процесс до готовности не дошёл
    await until(() => !!dud(), "неготовый процесс");
    dud()!.exit(1);
    await until(() => shown()!.state === "failed", "упала");
    expect([await give(2), await task(3, "ещё")]).toMatchObject([{ error: "stopped" }, { error: "failed" }]);
    expect(st.kernel.sessions.get(CS)!.quiet("убрать")).toBeUndefined();
    expect((await st.request("session.start", { to: CS }, YARD)).ok).toBe(true);
    expect([shown()!.state, (await give(2)).ok]).toEqual(["idle", true]);
  });

  it("просили спокойную (calm): ввод не прочитан, идёт ход или жива фоновая работа — отказ busy, и она цела; прочла и кончила — можно", async () => {
    const { give } = await rested(), ask = async () => [await st.request("session.stop", { to: CS, calm: true }, YARD), await st.request("session.remove", { to: CS, calm: true }, YARD)].map((r) => r.error);
    await give(2);
    await until(() => st.proc(CS).inputs.length === 2, "ответ во вводе");
    expect(await ask()).toEqual(["busy", "busy"]);
    st.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => shown()!.state === "busy", "занята");
    expect(await ask()).toEqual(["busy", "busy"]);
    await st.turn(CS, [says("прочла"), { type: "system", subtype: "task_started", task_id: "bg1", tool_use_id: "tu1", description: "сборка", task_type: "local_bash" }]);
    expect([shown()!.background, await ask()]).toEqual([true, ["busy", "busy"]]);
    st.proc(CS).send({ type: "system", subtype: "task_notification", task_id: "bg1", status: "completed", output_file: "", summary: "готово" });
    await until(() => !shown()!.background, "фоновая работа кончилась");
    // итога модель ещё не взяла: остановили бы — он пропал бы
    expect(await ask()).toEqual(["busy", "busy"]);
    await st.turn(CS, [says("собрано")]);
    expect(await ask()).toEqual([undefined, undefined]);
  });

  // чьё: совет о сборке 175, 1 янв. 2027, пункт 1 — просьба ехала, а человек успел написать и получить ответ
  it("человек только что говорил: спокойную (calm) не остановить и не убрать, а с его пометкой — не убрать и позже; без calm — как прежде", async () => {
    await rested();
    const ask = async (type: string) => (await st.request(type, { to: CS, calm: true }, YARD)).error;
    await st.request("message", { to: CS, text: "проверь данные" }, PULT);
    await until(() => st.proc(CS).inputs.length === 2, "слово человека во вводе");
    await st.turn(CS);
    await until(() => !!shown()!.spec.human, "с человеком");
    expect([await ask("session.stop"), await ask("session.remove"), shown()!.state]).toEqual(["busy", "busy", "idle"]);
    st.clock.advance(CALL_MS);
    expect([await ask("session.remove"), await ask("session.stop"), shown()!.state]).toEqual(["busy", undefined, "stopped"]);
    expect([await ask("session.remove"), (await st.request("session.remove", { to: CS }, PULT)).ok]).toEqual(["busy", true]);
  });

  it("человек отпустил её: пометки нет, слова его давние — спокойная уходит", async () => {
    const { row } = await rested();
    await st.request("message", { to: CS, text: "проверь данные" }, PULT);
    await until(() => st.proc(CS).inputs.length === 2, "слово человека во вводе");
    await st.turn(CS);
    await until(() => !!row().spec.human, "с человеком");
    expect((await st.request("session.update", { to: CS, patch: { human: null } }, CS)).ok).toBe(true);
    const remove = () => st.request("session.remove", { to: CS, calm: true }, YARD);
    expect((await remove()).error).toBe("busy");
    st.clock.advance(CALL_MS);
    expect((await remove()).ok).toBe(true);
  });

  it.each(["session.stop", "session.remove"])("%s: человек написал и получил ответ, пока сверяли корневую, — отказ, и она цела", async (type) => {
    await rested();
    const people = st.services.handlers["people.list"]!;
    let asked = false, go!: () => void;
    const held = new Promise<void>((done) => { go = done; });
    st.services.handlers["people.list"] = async (...a) => { st.services.handlers["people.list"] = people; asked = true; await held; return people(...a); };
    const late = st.request(type, { to: CS, calm: true }, YARD);
    await until(() => asked, "сверяют корневую");
    await st.request("message", { to: CS, text: "проверь данные" }, PULT);
    await until(() => st.proc(CS).inputs.length === 2, "слово человека во вводе");
    await st.turn(CS);
    go();
    expect([(await late).error, shown()?.state]).toEqual(["busy", "idle"]);
  });

  it("корневую не остановить и не убрать", async () => {
    const { row } = await rested();
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], root: row().serial }] });
    for (const type of ["session.stop", "session.remove"]) expect(await st.request(type, { to: CS }, YARD)).toMatchObject({ ok: false, error: "root" });
  });
});

describe("что машина говорит Верфи и сессии", () => {
  it("эталон 11 · час слова человека — в строке сессии; слово другой сессии его не ставит", async () => {
    const { open, row } = await yard();
    await open();
    await until(() => st.proc(CS).inputs.length === 1, "задача во вводе");
    await st.turn(CS);
    expect((await st.request("message", { to: CS, text: "как дела?" }, "root@laptop")).ok).toBe(true);
    expect(row().humanAt).toBeUndefined();
    expect((await st.request("message", { to: CS, text: "как дела?" }, PULT)).ok).toBe(true);
    expect(row().humanAt).toBe(st.clock.now());
  });

  it("конец хода при фоновой работе: об этом сказано — ждёт она не молча", async () => {
    const { open } = await yard();
    await open();
    const p = st.proc(CS), asked = () => st.services.of("work.turn").at(-1);
    await until(() => p.inputs.length === 1, "задача во вводе");
    p.send({ type: "system", subtype: "session_state_changed", state: "running" });
    // ход взял задачу: о той, которой сессия ещё не читала, Верфь не спрашивают
    p.send({ type: "assistant", uuid: "a1", message: { role: "assistant", content: [{ type: "text", text: "беру" }] }, user_message_uuids: [p.inputs[0]!.uuid] });
    await p.settle();
    await p.point("Stop", { stop_hook_active: false });
    expect(asked()).toMatchObject({ project: "site", serial: st.kernel.sessions.get(CS)!.rec.serial });
    expect(asked()).not.toHaveProperty("background");
    p.send({ type: "system", subtype: "task_started", task_id: "bg1", tool_use_id: "tu1", description: "сборка", task_type: "local_bash" });
    await until(() => st.kernel.sessions.get(CS)!.rec.tasks?.length === 1, "фоновая работа идёт");
    await p.point("Stop", { stop_hook_active: false });
    expect(asked()).toMatchObject({ project: "site", background: true });
  });

  it("правила и текст непрерывного режима у проекта на Верфи — о делах: досок в них нет, и длиннее они не стали", () => {
    expect(fleetPrompt("a@laptop", { yard: true })).toContain(YARD_RULES);
    expect(fleetPrompt("a@laptop", { yard: false })).toContain(RULES);
    for (const text of [YARD_RULES, modeText(true)]) expect(text).not.toMatch(/board_|role_knock|тикет/);
    expect(modeText(true)).toContain('yard_do {do: "task", to: свой позывной');
    expect(YARD_RULES.length).toBeLessThanOrEqual(4096);
  });
});

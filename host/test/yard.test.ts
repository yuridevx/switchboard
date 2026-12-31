// Эталоны машины для Верфи: задача дела приходит с номером и один раз, остановленную поднимает только запуск по имени, правила и отказы — о делах, а не о досках.
// чьё: 11 — слово владельца о сроках; остальное — дизайн page/d-workshop-lead, «Машина», принятый словом «делай».
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RULES, YARD_RULES } from "@sb/protocol";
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

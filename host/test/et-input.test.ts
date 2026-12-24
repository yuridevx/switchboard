// Эталоны очереди ввода (поток 5, изменение 4): принятый ввод лежит строкой базы целиком, пока ход его не взял; отметка «отдаётся» —
// запуск держателя и номер строки ввода — ставится до отправки; что стало с отмеченным после смены процесса, судит договор держателя.
// Источник свойств — дизайн «База и сессия: ядро Host», блок «Принятый ввод — в базе, вместе с содержимым», принятый советом, и задача
// программы «качество по модулям» hostcore-session-1 — id стоит у теста. Подмена Host: et-crash-input (Claude) и agy.test (agy).
// Стенд: настоящее ядро, поддельные SDK, держатели и часы.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { callEnd, stand, until, type FakeProc, type Stand } from "../stand/index.ts";

const all: Stand[] = [];
afterEach(async () => {
  for (const s of all.splice(0)) await s.stop();
});
const PULT = "pult~yuri@example.com";
const CS = "site@laptop";
const running = { type: "system", subtype: "session_state_changed", state: "running", session_id: "s" };

async function opened(): Promise<{ st: Stand; proc: FakeProc; rows(): Array<[string, boolean]>; said(text: string, from?: string): Promise<string> }> {
  const st = await stand({ modules: [chat()] });
  all.push(st);
  const { s, proc } = await st.open("site");
  return {
    st, proc,
    /** строки ввода сессии в базе: номер сообщения и стоит ли отметка «отдаётся» */
    rows: () => st.kernel.disk.inputs(s.rec.serial).map(([id, w]) => [id, !!w.given]),
    async said(text, from = PULT) {
      const r = await st.request("message", { to: CS, text }, from);
      expect(r).toMatchObject({ ok: true });
      return (r.result as { uuid: string }).uuid;
    },
  };
}
/** Процесс сессии упал; новый поднят и на initialize пока молчит: ввод, принятый сейчас, процессу не отдан. */
async function fallen(st: Stand, proc: FakeProc): Promise<FakeProc> {
  st.holders.failInitNext = 1;
  proc.exit(1);
  await until(() => st.proc(CS) !== proc && st.proc(CS)?.initializes === 1, "новый процесс поднимается");
  return st.proc(CS);
}
const uuids = (p: FakeProc) => p.inputs.map((i) => i.uuid);

describe("очередь ввода — строки базы", () => {
  // hostcore-session-1, проверка 1 (в чтении совета потока 5); плитка «исход неизвестен»
  it("процесс упал: отданное ему и не взятое ходом снято как «исход неизвестен» — строкой журнала с номером сообщения; неотданное ушло новому процессу один раз, исходным содержимым с обёрткой флота", async () => {
    const { st, proc, rows, said } = await opened();
    const first = await said("первое");
    await until(() => proc.inputs.length === 1, "первое у процесса");
    expect(rows()).toEqual([[first, true]]);
    const next = await fallen(st, proc);
    const second = await said("второе", "boss@laptop");
    expect(rows()).toEqual([[first, true], [second, false]]);
    next.init();
    await until(() => next.inputs.length === 1, "ввод у нового процесса");
    await st.settle(CS);
    expect(uuids(next)).toEqual([second]);
    const content = JSON.stringify(next.inputs[0]!.message.content);
    expect([content.includes("<fleet"), content.includes("boss@laptop"), content.includes("второе")]).toEqual([true, true, true]);
    expect(st.journal().filter((l) => l.msg === "input_unknown")).toMatchObject([{ callsign: CS, message: first, why: expect.stringContaining("исход неизвестен") }]);
    // карточки «в очереди» у снятого нет: зритель видит только второе
    expect(((await st.request("session.watch", { to: CS }, PULT)).result as { live: Array<{ id: string }> }).live.map((l) => l.id)).toEqual([second]);
    expect(rows()).toEqual([[second, true]]);
    await st.turn(CS);
    expect(st.talk().flatMap((r) => (r.kind === "in" ? [r.text] : []))).toEqual(["второе"]);
    expect(rows()).toEqual([]);
  });

  // чьё: pmx6r0757-w1266, рабочий флот 23–24 дек. 2026 — список взятого у программы кончается на 64 номерах за ход: 34 и 131 сообщение остались вне разговора,
  // а после перезапуска названы потерянными. Порядок кадров — с настоящей программы 0.3.357: «взято» у каждого своё и раньше ответа
  it("семьдесят сообщений посреди одного хода: все в разговоре, каждое перед ответом на него; очередь пуста, потерянных нет", async () => {
    const { st, proc, rows, said } = await opened();
    const answer = (n: number) => {
      proc.send({ type: "assistant", uuid: `a-${n}`, session_id: "s", message: { id: `msg_${n}`, model: "claude-opus-5-6", content: [{ type: "text", text: `ответ ${n}` }] } });
      proc.send(callEnd());
    };
    const taken = [await said("задача")];
    await until(() => proc.inputs.length === 1, "задача у процесса");
    proc.send(running);
    proc.start(taken[0]!);
    answer(0);
    for (const part of [1, 2]) {
      const ids: string[] = [];
      for (let i = 1; i <= 35; i++) ids.push(await said(`слово ${part}-${i}`, i % 2 ? PULT : "boss@laptop"));
      await until(() => proc.inputs.length === 1 + part * 35, "слова у процесса");
      for (const id of ids) proc.start(id);
      answer(part);
      taken.push(...ids);
    }
    proc.send({ type: "result", subtype: "success", uuid: "r-1", session_id: "s", result: "всё", user_message_uuids: taken.slice(0, 64) });
    proc.send({ ...running, state: "idle" });
    await until(() => st.kernel.sessions.get(CS)!.state === "idle", "ход кончен");
    const words = (part: number) => Array.from({ length: 35 }, (_, i) => `слово ${part}-${i + 1}`);
    expect(st.talk().flatMap((r) => (r.kind === "in" ? [r.text] : r.kind === "out" ? r.parts.map((p) => (p.t === "text" ? p.text : p.t)) : []))).toEqual(["задача", "ответ 0", ...words(1), "ответ 1", ...words(2), "ответ 2"]);
    expect(rows()).toEqual([]);
    proc.exit(1);
    await until(() => st.proc(CS) !== proc && st.kernel.sessions.get(CS)!.state === "idle", "новый процесс");
    expect(st.journal().filter((l) => l.msg === "input_unknown")).toEqual([]);
    expect(st.talk().filter((r) => r.kind === "mark" && r.what === "dropped")).toEqual([]);
  });

  // на одну сборку: прежняя события «взято» не читала и узнавала о взятом из списка на кадрах хода
  it("сборка сменилась посреди хода: вставленное, о котором процесс сказал ещё прежней, встаёт в разговор по списку", async () => {
    const { st, proc, rows, said } = await opened();
    const first = await said("задача");
    await until(() => proc.inputs.length === 1, "задача у процесса");
    proc.send(running);
    proc.start(first);
    const id = await said("слово");
    await until(() => proc.inputs.length === 2, "слово у процесса");
    proc.told([id]);
    await st.turn(CS);
    expect(st.talk().flatMap((r) => (r.kind === "in" ? [r.text] : []))).toEqual(["задача", "слово"]);
    expect(rows()).toEqual([]);
  });

  // плитка «после хода ждёт в базе до „свободна“»
  it("срочность «после хода»: занятому процессу сообщение не отдаётся и ждёт в базе; процесс упал — оно ушло новому, свободному", async () => {
    const { st, proc, rows } = await opened();
    const s = st.kernel.sessions.get(CS)!;
    proc.send(running);
    await until(() => s.state === "busy", "занята");
    const id = randomUUID();
    s.input("после хода", { priority: "later", uuid: id, from: PULT });
    // барьер: всё, что ядро отдало бы процессу, уже у него
    await st.settle(CS);
    expect([uuids(proc), rows()]).toEqual([[], [[id, false]]]);
    proc.exit(1);
    await until(() => st.proc(CS) !== proc && st.proc(CS)?.inputs.length === 1, "сообщение у нового процесса");
    expect([uuids(st.proc(CS)), s.state, rows()]).toEqual([[id], "idle", [[id, true]]]);
  });

  // плитка «команды Host: строка снимается при отдаче»
  it("команда Host харнесу: пока не отдана — строка базы, зрителю в очереди не видна; отдана — строки нет, «ход взял» она не ждёт", async () => {
    const { st, proc, rows } = await opened();
    const s = st.kernel.sessions.get(CS)!;
    proc.send(running);
    await until(() => s.state === "busy", "занята");
    s.input("/compact", { priority: "later" });
    expect(rows()).toHaveLength(1);
    expect((await st.request("session.watch", { to: CS }, PULT)).result).not.toHaveProperty("live");
    proc.play("tool", (m) => m.type === "result");
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    await until(() => proc.inputs.length === 1, "команда у процесса");
    expect([proc.inputs[0]!.message.content, rows()]).toEqual(["/compact", []]);
  });

  // плитка «отмена: неотданное снимается в базе»
  it("отмена сообщения, которое процессу не отдано: строка снята, харнес не зван, процесс его не получил", async () => {
    const { st, proc, rows, said } = await opened();
    const next = await fallen(st, proc);
    const id = await said("передумал");
    expect(rows()).toEqual([[id, false]]);
    expect((await st.request("message.cancel", { to: CS, uuid: id }, PULT)).result).toEqual({ cancelled: true });
    expect([rows(), st.sdk.last(CS)!.calls.some((c) => c.name === "cancelAsyncMessage")]).toEqual([[], false]);
    next.init();
    await until(() => st.kernel.sessions.get(CS)!.state === "idle", "новый процесс готов");
    await st.settle(CS);
    expect(next.inputs).toEqual([]);
  });
});

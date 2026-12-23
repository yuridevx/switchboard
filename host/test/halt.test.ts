// Эталоны «у каждой остановки есть кто и почему»: прерванный ход, остановленная и убранная сессия, снятый процесс. Причина — слово из закрытого списка,
// одно и то же в записи конца хода, в строке сессии и в журнале.
// чьё: слово владельца 23 дек. 2026 — «часто у сессий появляется стоп и не понятно почему - все стопы в логи долны быть с причинами чо именно стопнуло»;
// замер того дня: 78 прерванных ходов, 85 остановок и 66 удалений за сутки, автора и причины нет ни у одной
import { afterEach, describe, expect, it } from "vitest";
import { type Halt, haltWord, TalkRecord } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import { KILLED } from "../src/core/broken.ts";
import { stand, until, type FakeProc, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop", PULT = "pult~yuri@example.com", BOSS = "boss@desk", ME = "@laptop";
const session = () => st!.kernel.sessions.get(CS)!;
const logged = (msg: string) => st!.journal().filter((l) => l.msg === msg);
const running = { type: "system", subtype: "session_state_changed", state: "running" };
/** Ход человека идёт. before — что сделать со стендом до открытия сессии. */
async function busy(before?: (x: Stand) => void): Promise<FakeProc> {
  st = await stand({ modules: [chat()] });
  before?.(st);
  const { proc } = await st.open("site", {}, PULT);
  await st.request("message", { to: CS, text: "задача" }, PULT);
  await until(() => proc.inputs.length === 1, "задача у процесса");
  proc.send(running);
  proc.send({ type: "assistant", uuid: "11111111-1111-4111-8111-111111111111", user_message_uuids: [proc.inputs[0]!.uuid], message: { id: "m-1", role: "assistant", content: [{ type: "text", text: "делаю" }] } });
  await until(() => !!session().rec.turn?.since, "ход идёт");
  return proc;
}
/** Процесс снял ход сам. Прерванный по просьбе поддельный процесс кончает сам, как Claude. */
const aborted = (proc: FakeProc) => {
  proc.send({ type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_streaming", session_id: "s" });
  proc.send({ ...running, state: "idle" });
};
const ended = () => until(() => st!.talk().find((r) => r.kind === "end"), "конец хода записан");
/** Что об остановке хода сказали запись конца и строки журнала. */
const said = async () => {
  const end = await ended();
  return [end.kind === "end" && [end.stop, end.halt], logged("turn_stop").map((l) => [l.callsign, l.stop, l.word, l.by, l.why])];
};
/** Оба говорят одно. */
const both = (halt: Halt) => [["interrupted", halt], [[CS, true, halt.why, halt.by, haltWord(halt)]]];

describe("прерванный ход", () => {
  it.each([["человек", PULT], ["другая сессия", BOSS]])("просили прервать — %s", async (_who, by) => {
    await busy();
    expect((await st!.request("session.call", { to: CS, method: "interrupt" }, by)).ok).toBe(true);
    expect(await said()).toEqual(both({ why: "asked", by }));
  });

  it.each([["соседа", BOSS], ["человека", PULT]])("срочное сообщение %s", async (_who, by) => {
    await busy();
    expect((await st!.request("message", { to: CS, text: "стой", priority: "now" }, by)).ok).toBe(true);
    expect(await said()).toEqual(both({ why: "message", by }));
  });

  it("прервал сосед, следом человек — и обратно: назван человек", async () => {
    for (const order of [[BOSS, PULT], [PULT, BOSS]]) {
      await busy();
      for (const from of order) from === PULT ? await st!.request("session.call", { to: CS, method: "interrupt" }, PULT) : await st!.request("message", { to: CS, text: "стой", priority: "now" }, BOSS);
      expect(await said()).toEqual(both({ why: "asked", by: PULT }));
      await st!.stop();
    }
  });

  it("откат разговора", async () => {
    const proc = await busy(), id = String(proc.inputs[0]!.uuid);
    (st!.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionMessages" ? [{ type: "user", uuid: id, message: { role: "user", content: "задача" } }] : {}) });
    const asked = st!.request("session.rewind", { to: CS, upto: id }, PULT);
    expect(await said()).toEqual(both({ why: "rewind", by: PULT }));
    await asked;
  });

  it("не просил никто — сняла сама программа модели", async () => {
    aborted(await busy());
    expect(await said()).toEqual(both({ why: "harness", by: ME }));
  });

  // чьё: факт — разбор 23 дек. 2026 (pmx6r0757-w1147): человеку приходило «закончила» с пустым текстом о ходе, который он сам и прервал
  it.each([
    ["прервал человек", () => st!.request("session.call", { to: CS, method: "interrupt" }, PULT), 0],
    ["срочно написал сосед", () => st!.request("message", { to: CS, text: "стой", priority: "now" }, BOSS), 0],
    ["сняла сама программа модели", (proc: FakeProc) => aborted(proc), 1],
  ] as const)("%s: зовут ли человека, что сессия закончила", async (_how, stop, calls) => {
    const proc = await busy();
    await stop(proc);
    await ended();
    await until(() => session().state === "idle", "сессия свободна");
    await proc.settle();
    expect([st!.services.of("reach.send").length, (st!.link.rows(CS).at(-1)!.row as { unread: string[] }).unread.length]).toEqual([calls, calls]);
  });

  it("процесс умер — чем кончился, словами", async () => {
    // чьё: приёмка code-front 23 дек. — «код null, сигнал SIGKILL» человеку ничего не говорит, и о смерти говорили две строки ленты; код — в журнале
    (await busy()).exit(null, "хвост", "SIGKILL");
    expect(await said()).toEqual(both({ why: "died", by: ME, text: KILLED }));
    expect(logged("session_exited")).toMatchObject([{ level: "info", exit: "код null, сигнал SIGKILL: хвост" }]);
    expect(st!.journal().filter((l) => l.callsign === CS && (l.level === "warn" || l.level === "error"))).toEqual([]);
  });

  // чьё: приёмка code-triage 23 дек. (w1009) — SIGKILL шлёт и сам Host, и тогда слова о памяти — неправда: ни человеку, ни сессии
  it("поток сообщений процесса сломался, и снял его Host: так и сказано, о памяти — ни слова", async () => {
    let tear = (_: Error) => {};
    const broken = new Promise<never>((_, no) => (tear = no));
    broken.catch(() => {});
    const was = await busy((x) => {
      const engine = (x.kernel as any).engines.claude, start = engine.start.bind(engine);
      engine.start = (o: object) => {
        const wire = start(o), steps = wire.steps[Symbol.asyncIterator]();
        engine.start = start;
        return Object.assign(Object.create(wire), { steps: { [Symbol.asyncIterator]: () => ({ next: () => Promise.race([broken, steps.next()]) }) } });
      };
    });
    tear(new Error("строка не разобрана"));
    const text = "снят машиной: поток его сообщений сломался: строка не разобрана";
    expect(await said()).toEqual(both({ why: "died", by: ME, text }));
    expect(logged("session_exited")).toMatchObject([{ exit: expect.stringContaining("SIGKILL") }]);
    await until(() => st!.proc(CS) !== was && st!.proc(CS)?.inputs.length === 1, "весть у нового процесса");
    const news = JSON.stringify(st!.proc(CS).inputs[0]);
    expect([news.includes(text), news.includes("память")]).toEqual([true, false]);
  });

  // чьё: приёмка code-triage 23 дек. — такую запись конца договор не принимал, и история её теряла; совместимость — только о живом процессе (page/d-nonstop-fleet)
  it("ход велели прервать при прежней сборке, она писала «да» без автора: новая называет просьбу прервать и пишет конец по договору", async () => {
    await busy();
    const { home, holders } = st!, s = session();
    s.edit(() => (s.rec.turn!.stopped = true as unknown as Halt));
    await st!.kernel.shutdown("подмена");
    st = await stand({ modules: [chat()], home, holders });
    await until(() => session()?.launched === "attach" && session().state !== "starting", "ход подхвачен");
    aborted(st.proc(CS));
    expect(await said()).toEqual(both({ why: "asked", by: ME }));
    expect(TalkRecord.safeParse(await ended()).success).toBe(true);
  });

  // чьё: приёмка code-triage 23 дек.
  it("просили прервать, пока ход ничего не взял, и процесс умер: следующий ход прежнего автора не несёт", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site", {}, PULT);
    proc.noInterrupt = true;
    await st.request("message", { to: CS, text: "задача" }, PULT);
    await until(() => proc.inputs.length === 1, "задача у процесса");
    proc.send(running);
    await until(() => session().state === "busy", "занята");
    expect((await st.request("session.call", { to: CS, method: "interrupt" }, PULT)).ok).toBe(true);
    proc.exit(null, "", "SIGKILL");
    await until(() => st!.proc(CS) !== proc && session().state === "idle", "новый процесс готов");
    await st.request("message", { to: CS, text: "ещё" }, PULT);
    const next = st.proc(CS);
    await until(() => next.inputs.length > 0, "ввод у нового процесса");
    next.send(running);
    next.send({ type: "assistant", uuid: "22222222-2222-4222-8222-222222222222", user_message_uuids: [next.inputs.at(-1)!.uuid], message: { id: "m-2", role: "assistant", content: [{ type: "text", text: "делаю" }] } });
    await until(() => !!session().rec.turn?.since, "новый ход идёт");
    aborted(next);
    await until(() => logged("turn_stop").length > 0, "прерывание в журнале");
    expect(logged("turn_stop").at(-1)).toMatchObject({ word: "harness", by: ME });
  });
});

describe("остановленная сессия", () => {
  const stopped = () => until(() => session()?.state === "stopped", "остановлена");
  const row = () => st!.link.rows(CS).at(-1)!.row as { state?: string; halt?: Halt } | null;

  it("просили остановить посреди хода: одно и то же у хода, в строке сессии и в журнале; запуск причину снимает", async () => {
    const halt: Halt = { why: "stop", by: BOSS };
    await busy();
    expect((await st!.request("session.stop", { to: CS }, BOSS)).ok).toBe(true);
    await stopped();
    expect(await said()).toEqual(both(halt));
    expect(row()).toMatchObject({ state: "stopped", halt });
    expect(logged("stop")).toMatchObject([{ callsign: CS, stop: true, word: "stop", by: BOSS, why: haltWord(halt) }]);
    await st!.request("session.start", { to: CS }, PULT);
    await until(() => session().state === "idle", "запущена");
    expect(row()).not.toHaveProperty("halt");
  });

  it("убрали: кто — в строке об остановке и в строке об удалении", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site", {}, PULT);
    expect((await st.request("session.remove", { to: CS }, BOSS)).ok).toBe(true);
    for (const msg of ["stop", "remove"]) expect(logged(msg)).toMatchObject([{ callsign: CS, stop: true, word: "remove", by: BOSS, why: haltWord({ why: "remove" }) }]);
  });

  it("открыта без запуска; остановлена выключением компьютера", async () => {
    st = await stand({ modules: [chat()] });
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir }, stopped: true }, PULT)).ok).toBe(true);
    expect(row()).toMatchObject({ state: "stopped", halt: { why: "folder", by: PULT } });
    await st.stop();
    const proc = await busy();
    proc.exit(0, "", null, true);
    await stopped();
    // чьё: проба 23 дек. на дев-флоте — сессия говорила «компьютер выключается», а её ход рядом «процесс умер»
    const halt: Halt = { why: "system", by: ME };
    expect(row()).toMatchObject({ state: "stopped", halt });
    expect(logged("session_os_stop")).toMatchObject([{ stop: true, word: "system", by: ME, why: haltWord(halt), exit: "код 0" }]);
    expect(await said()).toEqual(both(halt));
  });
});

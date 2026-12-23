// Вид строки журнала «остановка» называет тот, кто пишет строку: строка ниже уровня error несёт отметку stop.
// Каждая из восьми таких строк Host берётся из журнала стенда — как её пишет код, а не копией строки в тесте.
// Источник свойства — дизайн «Договор: три формы», блок 1 (совет: «делай»).
import { lineKind, type LogLine } from "@sb/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { FakeHolders, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const PULT = "pult~yuri@example.com";
const CS = "site@laptop";
/** Строка журнала стенда по имени события: её уровень и вид. */
const seen = (msg: string) => st!.journal().filter((l) => l.msg === msg).map((l: LogLine) => ({ level: l.level, kind: lineKind(l) }));

describe("строки Host об остановке ниже уровня error — вид stop", () => {
  it("session_os_stop: процесс остановила ОС", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    proc.exit(0, "", null, true);
    await until(() => s.state === "stopped", "stopped");
    expect(seen("session_os_stop")).toEqual([{ level: "info", kind: "stop" }]);
  });

  it("session_exited: процесс вышел сам", async () => {
    st = await stand();
    const { proc } = await st.open("site");
    proc.exit(1, "сбой");
    await until(() => seen("session_exited").length > 0, "строка о выходе процесса");
    expect(seen("session_exited")[0]).toEqual({ level: "warn", kind: "stop" });
  });

  it("stop и stop_late: остановка сессии и остановка, не успевшая за предел", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    proc.busy = true;
    proc.noInterrupt = true;
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "busy");
    const stopping = st.request("session.stop", { to: CS }, PULT);
    await until(() => proc.interrupts === 1, "прерывание ушло");
    st.clock.advance(30_000);
    expect(await stopping).toMatchObject({ ok: true });
    expect(seen("stop_late")[0]).toEqual({ level: "warn", kind: "stop" });
    expect(seen("stop")).toEqual([{ level: "info", kind: "stop" }]);
  });

  it("orphan_kill: процесс у держателя без сессии", async () => {
    const holders = new FakeHolders();
    await holders.addProcess("ghost@laptop");
    st = await stand({ holders, sessions: [{ callsign: "own@laptop", stopped: true }] });
    expect(seen("orphan_kill")).toEqual([{ level: "warn", kind: "stop" }]);
  });

  it("shutdown и exit: остановка Host и выход 0", async () => {
    st = await stand();
    await st.kernel.shutdown("SIGTERM");
    expect(seen("shutdown")).toEqual([{ level: "info", kind: "stop" }]);
    expect(seen("exit")).toEqual([{ level: "info", kind: "stop" }]);
  });

  it("turn_stop: ход прерван человеком", async () => {
    st = await stand();
    const { proc } = await st.open("site");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => st!.kernel.sessions.get(CS)!.state === "busy", "ход идёт");
    await st.request("session.call", { to: CS, method: "interrupt" }, PULT);
    await until(() => proc.interrupts === 1, "прерывание у процесса");
    await until(() => seen("turn_stop").length > 0, "строка о прерванном ходе");
    expect([seen("turn_stop"), seen("sdk.result")]).toEqual([[{ level: "info", kind: "stop" }], []]);
  });
});

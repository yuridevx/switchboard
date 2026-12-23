// Проба: новая сборка застаёт живой процесс с записью прежней (135) посреди хода; и что прежняя увидит в новой записи.
import { expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { crashed, FakeHolders, stand, until } from "../stand/index.ts";
const CS = "site@laptop", PULT = "pult~yuri@example.com", running = { type: "system", subtype: "session_state_changed", state: "running" };
it("запись прежней сборки посреди хода: ход назван, прерванное сообщение уходит обычными словами, конец хода снимает его", async () => {
  const holders = new FakeHolders(); let st = await stand({ holders, modules: [chat()] }); await st.open("site");
  const a = await st.request("message", { to: CS, text: "раз" }, PULT); expect(a).toMatchObject({ ok: true }); await st.settle(CS);
  const p = st.proc(CS); p.send(running); p.send({ type: "assistant", uuid: "11111111-1111-4111-8111-111111111111", user_message_uuids: [p.inputs[0]!.uuid], message: { content: [{ type: "text", text: "иду" }] } });
  const s = () => st.kernel.sessions.get(CS)!; await until(() => !!s().rec.turn?.since, "ход");
  // как это лежало бы у 135: service и turn рядом, у строки ввода — cut с номером хода
  Object.assign(s().rec, { turn: { from: PULT, since: s().rec.turn!.since } }); s().save();
  st.kernel.disk.putInput(s().rec.serial, "22222222-2222-4222-8222-222222222222", { at: 1, content: "обычные слова", cut: { turn: 0, content: "слова прервавшего" }, rec: { kind: "in", id: "22222222-2222-4222-8222-222222222222", text: "два" } } as never);
  st = await crashed(st, { modules: [chat()] }); await until(() => s().state === "busy", "подключилась");
  expect(s().facade(st.kernel.mods[0]!).info.turn).toMatchObject({ from: PULT });
  st.proc(CS).send({ type: "result", subtype: "success", result: "готово", session_id: "s" }); st.proc(CS).send({ ...running, state: "idle", session_id: "s" });
  await until(() => s().state === "idle" && !s().rec.turn, "кончился"); await st.settle(CS);
  await until(() => st.proc(CS).inputs.some((i) => String(i.message.content) === "обычные слова"), "ушло обычными словами");
  await st.stop();
});

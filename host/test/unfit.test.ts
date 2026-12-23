// Разговор не помещается в окно модели и не сжимается: сессия не шлёт его целиком на каждую побудку, а останавливается со словами причины.
// чьё: решение vizmem-lead 23 дек. (pmx6r0757-w1011) — «два отказа подряд — стоп и слово человеку»; факт — 11–12 дек. две сессии девять и четыре часа
// слали разговор в 5,2 и 2,5 млн токенов: 186 отказов, 31 оборванный ход. Порядок сообщений — из журнала рабочего флота, 12 дек. 05:28 UTC.
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { FakeHolders, stand, until, type FakeProc, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const CS = "site@laptop", BOSS = "boss@desk", TOO_LONG = "Prompt is too long";
const S = (st: Stand) => st.kernel.sessions.get(CS)!;
const refused = (why: string) => ({ type: "system", subtype: "status", status: null, compact_result: "failed", compact_error: why });

/** Ход по сообщению соседа: взят, сжатие отвечено словом no (null — отказа нет), итог — сбой или обычный. Состояние «свободна» не называется. */
async function turn(st: Stand, no: string | null, result: Record<string, unknown> = { is_error: true, result: TOO_LONG }): Promise<FakeProc> {
  const proc = st.proc(CS), n = proc.inputs.length, state = (to: string) => proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === to);
  expect(await st.request("message", { to: CS, text: `побудка ${n}` }, BOSS)).toMatchObject({ ok: true });
  await until(() => proc.inputs.length === n + 1, "сообщение у процесса");
  state("running");
  proc.send({ ...(proc.inputs[n] as object), isReplay: true });
  await until(() => !!S(st).rec.turn, "ход идёт");
  if (no) proc.send(refused(no));
  proc.play("tool", (m) => m.type === "result", result);
  state("idle");
  await until(() => !S(st).rec.turn, "ход кончен");
  return proc;
}
const open = async (holders = new FakeHolders()): Promise<Stand> => {
  const st = await stand({ holders, modules: [chat()] });
  stands.push(st);
  await st.open("site");
  return st;
};
const idle = (st: Stand) => until(() => S(st).state === "idle", "свободна");
const fallen = (st: Stand) => until(() => S(st).state === "failed", "стоит со сбоем");
const started = async (st: Stand) => {
  expect(await st.request("session.start", { to: CS }, BOSS)).toMatchObject({ ok: true });
  await idle(st);
};

describe("разговор не помещается и не сжимается", () => {
  it.each(["too_few_groups", "exhausted"])("второй ход подряд, сорванный этим (%s): процесс снят, причина в строке, побудку сессия не берёт; поднята без перемен — встаёт на первом же", async (why) => {
    const st = await open();
    await turn(st, why);
    await idle(st);
    const proc = await turn(st, why), sent = proc.inputs.length, spawns = st.holders.spawns.length;
    await fallen(st);
    expect(S(st).row().error).toMatch(new RegExp(`больше окна модели.*\\(${why}\\).*очистка или откат`));
    expect(st.journal().filter((l) => l.msg === "session_failed")).toHaveLength(1);
    expect(await st.request("message", { to: CS, text: "ещё побудка" }, BOSS)).toMatchObject({ ok: false });
    expect([proc.inputs.length, st.holders.spawns.length]).toEqual([sent, spawns]);
    await started(st);
    await turn(st, why);
    await fallen(st);
  });

  it("ход без сбоя между ними счёт снимает; отказ сжатия, после которого ход дошёл, — не сбой", async () => {
    const st = await open();
    for (const [no, result] of [["exhausted", undefined], [null, { result: "ок" }], ["exhausted", undefined], ["too_few_groups", { result: "ок" }]] as const) {
      await turn(st, no, result);
      await idle(st);
    }
    expect(S(st).rec.unfit).toBe(1);
  });

  it("обрыв связи, прерывание и лимит аккаунта при сжатии — не отказ по размеру; ход, упавший по другой причине, — тоже", async () => {
    const st = await open();
    for (const no of ["aborted", "API Error: Connection lost mid-response. The response above may be incomplete.", "API Error: Request was aborted.", null]) {
      await turn(st, no);
      await idle(st);
    }
    expect(S(st).rec.unfit).toBeUndefined();
  });

  it("очистка начинает новый разговор: прежний счёт к нему не относится", async () => {
    const st = await open();
    await turn(st, "exhausted");
    await idle(st);
    st.proc(CS).send({ type: "conversation_reset", new_conversation_id: "22222222-2222-4222-8222-222222222222" });
    await until(() => S(st).rec.sessionId === "22222222-2222-4222-8222-222222222222", "разговор новый");
    await turn(st, "exhausted");
    await idle(st);
  });
});

// Эталоны «процесс умер не по просьбе»: новый узнаёт об этом одним вводом и продолжает ход; принятые сообщения не пропадают без следа.
// чьё: слово code-chief 23 дек. — «сообщение о смерти процесса идёт тем же путём, каким сессия уже узнаёт о подъёме, одним вводом; называем его, а не
// шлём второй раз»; закреплённая секция «Новый процесс — по просьбе или после смерти» — «второй сбой подряд — стоп, сессия зовёт человека».
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { crashed, FakeHolders, stand, until, type FakeProc, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const CS = "site@laptop", PULT = "pult~yuri@example.com", BOSS = "boss@desk";
const keep = (st: Stand) => (stands.push(st), st);
const texts = (p: FakeProc) => p.inputs.map((i) => (typeof i.message.content === "string" ? i.message.content : (i.message.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")));
const tell = async (st: Stand, text: string, from = PULT, more = {}) => expect(await st.request("message", { to: CS, text, ...more }, from)).toMatchObject({ ok: true });
const dropped = (st: Stand) => st.talk().flatMap((r) => (r.kind === "mark" && r.what === "dropped" ? [[r.from, r.text]] : []));
const running = { type: "system", subtype: "session_state_changed", state: "running" };
/** Ход взял первое сообщение и идёт. */
async function busy(st: Stand, proc: FakeProc): Promise<void> {
  const n = proc.inputs.length - 1;
  proc.send(running);
  proc.send({ type: "assistant", uuid: `11111111-1111-4111-8111-11111111111${st.holders.spawns.length}`, user_message_uuids: [proc.inputs[n]!.uuid], message: { content: [] } });
  await until(() => !!st.kernel.sessions.get(CS)!.rec.turn, "ход идёт");
}
async function working(holders = new FakeHolders()): Promise<Stand> {
  const st = keep(await stand({ holders, modules: [chat()] }));
  const { proc } = await st.open("site");
  await tell(st, "задача", BOSS);
  await until(() => proc.inputs.length === 1, "задача у процесса");
  await busy(st, proc);
  return st;
}
/** Процесс убит; новый готов. */
async function killed(st: Stand): Promise<FakeProc> {
  const was = st.proc(CS), s = st.kernel.sessions.get(CS)!;
  was.exit(null, "", "SIGKILL");
  await until(() => st.proc(CS) !== was && s.state !== "starting" && s.state !== "busy", "новый процесс готов");
  return st.proc(CS);
}

describe("процесс умер посреди хода", () => {
  it("новый получает один ввод: почему, что продолжить и что до прежнего не дошло; ход кончился — сказанного больше нет", async () => {
    const st = await working();
    await tell(st, "и логи посмотри");
    await until(() => st.proc(CS).inputs.length === 2, "второе у процесса");
    await st.settle(CS);
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    const [news] = texts(next);
    expect(news).toMatch(/^<fleet from="@laptop" kind="news">\nТвой прежний процесс умер посреди хода: код null, сигнал SIGKILL/);
    expect(news).toContain("Продолжи с места");
    expect(news).toContain(`— ${PULT}: и логи посмотри`);
    expect(news).not.toContain("задача");
    expect(dropped(st)).toEqual([[PULT, "и логи посмотри"]]);
    await st.turn(CS, [], "готово");
    await until(() => st.kernel.sessions.get(CS)!.state === "idle", "ход кончен");
    expect(st.kernel.sessions.get(CS)!.rec.broken).toBeUndefined();
    expect(next.inputs).toHaveLength(1);
  });

  it("умер у свободной сессии, ничего не унеся, — говорить не о чем", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    await st.open("site");
    const next = await killed(st);
    await st.settle(CS);
    expect([next.inputs.length, st.kernel.sessions.get(CS)!.rec.broken]).toEqual([0, undefined]);
  });

  it("новый умер, не кончив хода, — второй сбой подряд: сессия стоит с причиной, третьего процесса нет", async () => {
    const st = await working();
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    await busy(st, next);
    next.exit(null, "", "SIGKILL");
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "failed", "сессия стоит");
    expect(s.rec.error).toMatch(/второй раз подряд/);
    expect(st.holders.spawns).toHaveLength(2);
  });
});

describe("принятое не пропадает без следа", () => {
  it("остановка ОС посреди хода: сообщение, ждавшее конца хода, после загрузки у нового процесса, и он знает об оборванном ходе", async () => {
    const st = await working();
    st.kernel.sessions.get(CS)!.input("после хода", { priority: "later", uuid: "22222222-2222-4222-8222-222222222222", from: PULT });
    await st.settle(CS);
    st.proc(CS).exit(0, "", null, true);
    await until(() => st.kernel.sessions.get(CS)!.state === "stopped", "остановка ОС");
    await st.holders.reboot();
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => next.holders.procs.has(CS) && next.proc(CS).inputs.length > 0, "ввод у нового процесса");
    await next.settle(CS);
    const got = texts(next.proc(CS)).join("\n");
    expect(got.match(/после хода/g)).toHaveLength(1);
    expect(got).toContain("умер посреди хода: остановка ОС");
    expect(dropped(next)).toEqual([]);
  });

  it("сессию остановили, а сообщение ждало: его текст остаётся отметкой в разговоре", async () => {
    const st = await working();
    st.kernel.sessions.get(CS)!.input("после хода", { priority: "later", uuid: "22222222-2222-4222-8222-222222222222", from: PULT });
    const stopping = st.request("session.stop", { to: CS }, PULT);
    await until(() => st.holders.ops.some((o) => o.op === "close" || o.op === "kill") || !st.proc(CS).alive || st.proc(CS).interrupts > 0, "остановка у процесса");
    st.proc(CS).exit(0);
    await stopping;
    expect(dropped(st)).toEqual([[PULT, "после хода"]]);
  });
});

// Эталоны «процесс умер не по просьбе»: новый узнаёт об этом одним вводом и продолжает ход; принятые сообщения не пропадают без следа.
// чьё: слово code-chief 23 дек. — «сообщение о смерти процесса идёт тем же путём, каким сессия уже узнаёт о подъёме, одним вводом; называем его, а не
// шлём второй раз»; закреплённая секция «Новый процесс — по просьбе или после смерти» — «второй сбой подряд — стоп, сессия зовёт человека».
import { afterEach, describe, expect, it } from "vitest";
import type { HostApi, Module } from "../src/core/contract.ts";
import { type ChatApi, make as chat } from "../src/modules/chat/chat.ts";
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
async function working(holders = new FakeHolders(), from = BOSS): Promise<Stand> {
  const st = keep(await stand({ holders, modules: [chat()] }));
  const { proc } = await st.open("site");
  await tell(st, "задача", from);
  await until(() => proc.inputs.length === 1, "задача у процесса");
  await busy(st, proc);
  return st;
}
/** Процесс убит; новый готов. */
async function killed(st: Stand): Promise<FakeProc> {
  const was = st.proc(CS), s = st.kernel.sessions.get(CS)!;
  was.exit(null, "хвост вывода", "SIGKILL");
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
    expect(news).toMatch(/^<fleet from="@laptop" kind="news">\nТвой прежний процесс завершился посреди хода: код null, сигнал SIGKILL/);
    expect(news).not.toContain("хвост вывода");
    expect(news).toContain("Продолжи с места");
    expect(news).toContain("могла выполниться или ещё идёт, хотя её результата ты не видела. Сначала проверь это");
    expect(news).toContain(`— ${PULT}: и логи посмотри`);
    expect(news).not.toContain("задача");
    expect(dropped(st)).toEqual([[PULT, "и логи посмотри"]]);
    await st.turn(CS, [], "готово");
    await until(() => st.kernel.sessions.get(CS)!.state === "idle", "ход кончен");
    expect(st.kernel.sessions.get(CS)!.rec.broken).toBeUndefined();
    expect(next.inputs).toHaveLength(1);
  });

  // чьё: тикет pmx6r0757-w865 — «процесс умер, итога у команды не будет, а лента показывает „идёт 5 ч“»
  it("у оборванного хода есть конец — раньше вести и один; зрителю названо, что фоновых работ больше нет; остановка и перезагрузка — так же", async () => {
    const st = await working(), s = st.kernel.sessions.get(CS)!;
    const ends = (x: Stand) => x.talk().filter((r) => r.kind === "end"), kinds = (x: Stand) => x.talk().map((r) => r.kind).join(" ");
    expect(await st.request("session.watch", { to: CS }, PULT)).toMatchObject({ ok: true });
    st.proc(CS).send({ type: "system", subtype: "task_started", task_id: "bg-1", description: "жду CI" });
    await until(() => !!s.rec.tasks, "работа идёт");
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    await busy(st, next);
    expect(ends(st)).toMatchObject([{ stop: "interrupted", why: expect.stringContaining("SIGKILL") }]);
    expect(kinds(st)).toMatch(/^in (out )?end in/);
    st.clock.advance(1000);
    expect(st.link.of("session.events").flatMap((f) => f.events as Array<{ t?: string }>).filter((e) => e.t === "task")).toMatchObject([{ id: "bg-1" }, { id: "bg-1", end: "gone" }]);
    // новый ход тоже оборван — компьютером
    await st.settle(CS);
    await st.holders.reboot();
    const again = keep(await crashed(st, { modules: [chat()] }));
    await until(() => again.kernel.sessions.get(CS)!.state === "failed", "второй обрыв подряд — стоит");
    expect(ends(again)).toHaveLength(2);
    expect(await again.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await tell(again, "ещё раз");
    await until(() => again.proc(CS).inputs.length === 1, "сообщение у процесса");
    await busy(again, again.proc(CS));
    // остановка, на которую процесс не ответил концом хода
    const stopping = again.request("session.stop", { to: CS }, PULT);
    again.proc(CS).exit(0);
    await stopping;
    expect(ends(again)).toHaveLength(3);
  });

  // чьё: приёмка w865 — по концу хода память проекта узнаёт, по чьему слову он шёл: у конца от ядра ход ещё назван
  it("модуль, услышав конец оборванного хода, знает слово человека, по которому ход шёл", async () => {
    const heard: unknown[] = [];
    let host: HostApi;
    const ear: Module = { name: "ear", start: (h) => void (host = h), on: { record: (s, r) => void (r.kind === "end" && heard.push(host.module<ChatApi>("host-chat")!.word(s.callsign))) } };
    const st = keep(await stand({ modules: [chat(), ear] })), { proc } = await st.open("site");
    await tell(st, "поправь закреплённое");
    await until(() => proc.inputs.length === 1, "задача у процесса");
    await busy(st, proc);
    await killed(st);
    expect(heard).toMatchObject([{ who: PULT, words: "поправь закреплённое" }]);
  });

  it("умер у свободной сессии, ничего не унеся, — говорить не о чем", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    await st.open("site");
    const next = await killed(st);
    await st.settle(CS);
    expect([next.inputs.length, st.kernel.sessions.get(CS)!.rec.broken]).toEqual([0, undefined]);
  });

  // чьё: возврат приёмки w837 — свободная сессия ждала фоновую работу, процесс убит, новому ничего не сказано
  it("умер у свободной сессии, ждавшей фоновую работу: новый узнаёт, что итога не будет, и ход начинается", async () => {
    const st = await working(), s = st.kernel.sessions.get(CS)!, was = st.proc(CS);
    was.send({ type: "system", subtype: "task_started", task_id: "bg-1", description: "жду CI" });
    await until(() => !!s.rec.tasks, "работа идёт");
    was.play("tool", (m) => m.type === "result", {});
    was.send({ ...running, state: "idle" });
    await until(() => s.state === "idle", "свободна");
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    expect(texts(next)[0]).toMatch(/^<fleet from="@laptop" kind="news">\nТвой прежний процесс завершился: код null[^]*Итога фоновых работ прежнего процесса \(1\) не будет/);
    expect(texts(next)[0]).not.toContain("Продолжи");
  });

  const REBOOT = async (st: Stand) => {
    if (st.holders.procs.has(CS)) await st.settle(CS);
    await st.holders.reboot();
    return keep(await crashed(st, { modules: [chat()] }));
  };
  // чьё: слово code-chief 23 дек. (pmx6r0757-w931) — «один оборванный ход продолжается сам один раз», и перезагрузка счёта не сбрасывает
  it.each(["процесс умер", "компьютер погиб"])("%s, сессия продолжила, и посреди продолжения погиб компьютер: стоит с причиной, процесса нет и после следующей загрузки; запустил человек — работает", async (first) => {
    let st = await working();
    if (first === "процесс умер") await killed(st);
    else st = await REBOOT(st);
    await until(() => st.holders.procs.get(CS)?.inputs.length === 1, "весть у нового процесса");
    await busy(st, st.proc(CS));
    const spawns = st.holders.spawns.length, s = () => st.kernel.sessions.get(CS)!;
    for (let i = 0; i < 2; i++) {
      st = await REBOOT(st);
      await until(() => s().state !== "starting", "загрузка кончена");
      expect([s().state, st.holders.spawns.length - spawns]).toEqual(["failed", 0]);
      expect(s().row().error).toMatch(/второй раз подряд/);
    }
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await tell(st, "разберёмся");
    await until(() => st.proc(CS).inputs.length === 1, "сообщение у процесса");
    expect(texts(st.proc(CS))).toEqual(["разберёмся"]);
  });

  it("продолжение кончилось само, и компьютер погиб посреди следующего хода: счёт с начала — сессия продолжает", async () => {
    let st = await working();
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    await st.turn(CS, [], "готово");
    await tell(st, "ещё задача");
    await until(() => next.inputs.length === 2, "задача у процесса");
    await busy(st, next);
    st = await REBOOT(st);
    await until(() => st.holders.procs.get(CS)?.inputs.length === 1, "весть после загрузки");
    expect(texts(st.proc(CS))[0]).toContain("Продолжи с места");
  });

  it("компьютер погиб посреди хода, и первый подъём не вышел: второй состоялся, весть сказана", async () => {
    const st = await working();
    await st.settle(CS);
    await st.holders.reboot();
    const spawns = st.holders.spawns.length;
    st.holders.failInitNext = 1;
    const { holders } = st, starting = crashed(st, { modules: [chat()] });
    await until(() => holders.spawns.length === spawns + 1 && holders.procs.get(CS)!.initializes === 1, "первый подъём");
    holders.procs.get(CS)!.exit(1, "не поднялся");
    const again = keep(await starting), s = again.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle" || s.state === "failed", "подъём кончен");
    expect([s.state, again.holders.spawns.length - spawns]).toEqual(["idle", 2]);
    await until(() => again.proc(CS).inputs.length === 1, "весть сказана");
    expect(texts(again.proc(CS))[0]).toContain("завершился посреди хода");
  });

  // чьё: слово code-chief 23 дек. — «ход, который человек остановил или который ждал его ответа, сам не продолжается»
  it.each([["остановлен", "велели прервать"], ["ждал ответа", "ждал ответа человека"]] as const)("ход за человеком (%s): сам не продолжается, весть едет с его следующим сообщением; новая смерть у свободной — не второй сбой подряд", async (what, says) => {
    const st = await working(), was = st.proc(CS), s = st.kernel.sessions.get(CS)!;
    if (what === "остановлен") {
      was.noInterrupt = true;
      void st.request("session.call", { to: CS, method: "interrupt" }, PULT);
      await until(() => was.interrupts === 1, "прерывание у процесса");
    } else {
      was.send({ ...running, state: "requires_action" });
      void was.ask("AskUserQuestion", { questions: [{ question: "Дальше?", options: [{ label: "Да" }, { label: "Нет" }] }] }, "q-1").catch(() => {});
      await until(() => s.state === "waiting", "вопрос у человека");
    }
    const next = await killed(st);
    await st.settle(CS);
    expect([next.inputs.length, s.state, s.rec.broken]).toEqual([0, "idle", undefined]);
    const third = await killed(st);
    expect(s.state).toBe("idle");
    await tell(st, "продолжай");
    await until(() => third.inputs.length === 1, "сообщение у процесса");
    expect(texts(third)[0]).toContain(says);
    expect(texts(third)[0]).toContain("продолжай");
  });

  // чьё: слово code-chief 23 дек. — «второй раз не зовём, но по первому уведомлению он должен найти то, ради чего пришёл»; ответ — обычным вводом
  it.each(["процесс умер", "процесс умер, SDK снял вопрос сигналом", "компьютер погиб"])("вопрос человеку переживает процесс (%s): стоит в строке и в ленте, ответ сообщением приходит с его текстом, новый ход его снимает", async (how) => {
    let st = await working(undefined, PULT);
    const input = { questions: [{ question: "Дальше?", options: [{ label: "Да" }, { label: "Нет" }] }, { question: "Когда?", options: [{ label: "Сейчас" }] }] };
    const row = () => st.kernel.sessions.get(CS)!.row(), marks = () => st.talk().filter((r) => r.kind === "mark" && r.what === "answer" && r.asked.answer === "gone");
    st.proc(CS).send({ ...running, state: "requires_action" });
    void st.proc(CS).ask("AskUserQuestion", input, "q-1").catch(() => {});
    await until(() => row().state === "waiting" && !!row().ask, "вопрос у человека");
    expect(row().ask).not.toHaveProperty("gone");
    await st.settle(CS);
    if (how.includes("сигналом")) st.proc(CS).abortAsk("q-1"), await until(() => !row().ask, "сигнал дошёл");
    if (how === "компьютер погиб") {
      await st.holders.reboot();
      st = keep(await crashed(st, { modules: [chat()] }));
      await until(() => st.kernel.sessions.get(CS)?.state === "idle", "сессия поднята");
    } else await killed(st);
    await st.settle(CS);
    expect(row()).toMatchObject({ state: "idle", ask: { id: "q-1", kind: "question", gone: true, input } });
    expect(marks()).toMatchObject([{ id: "q-1", asked: { q: { id: "q-1" }, answer: "gone" } }]);
    expect(await st.request("answer", { to: CS, ask: "q-1", answer: "Да" }, PULT)).toMatchObject({ ok: false, error: "unknown_question", why: expect.stringContaining("ответьте сообщением") });
    await tell(st, "да, сейчас");
    const next = st.proc(CS);
    await until(() => next.inputs.length === 1, "ответ у процесса");
    for (const words of ["— Дальше? Варианты: Да · Нет", "— Когда? Варианты: Сейчас", "да, сейчас"]) expect(texts(next)[0]).toContain(words);
    await busy(st, next);
    await until(() => !row().ask, "вопрос снят");
    expect(marks()).toHaveLength(1);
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
    expect(got).toContain("завершился посреди хода: остановка ОС");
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

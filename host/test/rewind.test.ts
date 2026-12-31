// Откат разговора в той же сессии, инструменты и вести ведущей, поля вопроса, время живых событий.
import { afterEach, describe, expect, it } from "vitest";
import { visible } from "@sb/protocol";
import { make as chat, WINDOW_MS } from "../src/modules/chat/chat.ts";
import type { Session } from "../src/core/session.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const PULT = "pult~yuri@example.com";
const CS = "site@laptop";
const user = (uuid: string, content: unknown) => ({ type: "user", uuid, message: { role: "user", content } });
const bot = (uuid: string, text: string) => ({ type: "assistant", uuid, message: { role: "assistant", content: [{ type: "text", text }] } });
/** Разговор из 6 записей: три реплики человека и три ответа. */
const SIX = [user("h1", "Почини меню"), bot("a1", "починил"), user("h2", "Теперь подвал"), bot("a2", "сделал"), user("h3", "И шапку"), bot("a3", "готово")];

/** Стенд с разговором: функции SDK отвечают этими записями. */
function withTalk(s: Stand, said: unknown[]): void {
  const calls = s.sdk.fnCalls;
  (s.sdk as any).functions = new Proxy({}, {
    get: (_t, name: string) => async (...args: unknown[]) => {
      calls.push({ name, args });
      return name === "getSessionMessages" ? said : {};
    },
  });
}
/** Слова человека — и записями разговора флота: их возвращает откат. */
const told = (s: Session, said: ReturnType<typeof user>[]) => said.filter((m) => m.type === "user").forEach((m) => s.record({ kind: "in", id: m.uuid, from: PULT, text: String(m.message.content) }));
const events = (s: Stand) => s.link.of("session.events").flatMap((f) => f.events as any[]);

describe("откат разговора", () => {
  it("показ: уйдёт 2 хода и текст сообщения; разговор, процесс и файлы не тронуты", async () => {
    st = await stand({ modules: [chat()] });
    const { q, s } = await st.open("site");
    withTalk(st, SIX), told(s, SIX);
    const r = await st.request("session.rewind", { to: CS, upto: "h2", dry: true }, PULT);
    expect(r.result).toEqual({ gone: 2, text: "Теперь подвал" });
    expect(st.sdk.of(CS)).toHaveLength(1);
    expect(q.calls.filter((c) => c.name === "rewindFiles" || c.name === "interrupt" || c.name === "close")).toEqual([]);
  });

  // основание: опыт на настоящем разговоре Claude со сжатием (SDK 0.3.332) — сводка несёт isCompactSummary, чтение SDK начинается с границы;
  // дев-флот, сборка 231: откат к сообщению до сжатия — «No message found with message.uuid», сессия failed
  it("сообщение до сжатия разговора — отказ словом и в показе, и в откате: процесс и запись сессии прежние, сессия отвечает; к сообщению после сжатия откат идёт от сводки", async () => {
    st = await stand({ modules: [chat()] });
    const { q, s } = await st.open("site");
    const sum = { ...user("sum", "This session is being continued from a previous conversation…"), isCompactSummary: true };
    const after = [user("h3", "три"), bot("a3", "три"), user("h4", "четыре"), bot("a4", "четыре")];
    withTalk(st, [user("h1", "раз"), bot("a1", "раз"), user("h2", "два"), bot("a2", "два"), { type: "system", uuid: "b1", message: null }, sum, ...after]), told(s, after);
    for (const dry of [true, false]) {
      const r = await st.request("session.rewind", { to: CS, upto: "h2", ...(dry ? { dry } : {}) }, PULT);
      expect(r).toMatchObject({ ok: false, error: "bad_input" });
      expect(r.why).toContain("до сжатия");
    }
    // сама сводка — тоже до границы: память перед ней Claude не поднимает
    expect(await st.request("session.rewind", { to: CS, upto: "sum" }, PULT)).toMatchObject({ ok: false, error: "bad_input" });
    expect(st.sdk.of(CS)).toHaveLength(1);
    expect(q.calls.filter((c) => c.name === "interrupt" || c.name === "close")).toEqual([]);
    expect(s.rec.upto).toBeUndefined();
    expect(s.state).toBe("idle");
    expect((await st.request("session.rewind", { to: CS, upto: "h3", dry: true }, PULT)).result).toEqual({ gone: 2, text: "три" });
    expect((await st.request("session.rewind", { to: CS, upto: "h4" }, PULT)).result).toEqual({ gone: 1, text: "четыре" });
    expect(st.sdk.last(CS)!.options).toMatchObject({ resumeSessionAt: "a3" });
  });

  it("только разговор: та же сессия поднята на разговоре, обрезанном до последней оставшейся записи; файлы не трогались; в ленте — след отката отметкой", async () => {
    st = await stand({ modules: [chat()] });
    const { q, s } = await st.open("site");
    const id = s.rec.sessionId;
    withTalk(st, SIX), told(s, SIX);
    await st.request("session.watch", { to: CS }, PULT);
    const r = await st.request("session.rewind", { to: CS, upto: "h2" }, PULT);
    expect(r.result).toEqual({ gone: 2, text: "Теперь подвал" });
    // то же окно: позывной и разговор те же, процесс — новый, запущен с обрезкой
    expect(st.kernel.sessions.get(CS)).toBe(s);
    expect(st.sdk.of(CS)).toHaveLength(2);
    expect(st.sdk.last(CS)!.options).toMatchObject({ resume: id, resumeSessionAt: "a1" });
    expect(s.state).toBe("idle");
    expect(q.calls.some((c) => c.name === "rewindFiles")).toBe(false);
    await st.clock.due(WINDOW_MS);
    expect(events(st).find((e) => e.kind === "mark" && e.what === "open")).toMatchObject({ text: "Откат к «Теперь подвал»", by: PULT, way: "own", harness: "claude" });
  });

  it("обрезка держится до первого ответа после отката: упавший до него процесс поднимается с ней же, после ответа — без неё", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    withTalk(st, SIX);
    await st.request("session.rewind", { to: CS, upto: "h2" }, PULT);
    expect(s.rec.upto).toBe("a1");
    // повтор старой записи при запуске обрезку не снимает
    st.proc(CS).send({ ...user("h1", "Почини меню"), isReplay: true });
    await st.proc(CS).settle();
    expect(s.rec.upto).toBe("a1");
    st.proc(CS).exit(1, "упал");
    await until(() => st!.sdk.of(CS).length === 3 && s.state === "idle", "resume после сбоя");
    expect((st.sdk.last(CS)!.options as any).resumeSessionAt).toBe("a1");
    st.proc(CS).send(bot("a9", "продолжаю"));
    await until(() => s.rec.upto === undefined, "обрезка снята");
    await s.restart(PULT);
    expect((st.sdk.last(CS)!.options as any).resumeSessionAt).toBeUndefined();
  });

  it("разговор и файлы: сначала показ, потом файлы возвращены у живого процесса, потом перезапуск; в следе — число файлов", async () => {
    st = await stand({ modules: [chat()] });
    const { q, s } = await st.open("site");
    withTalk(st, SIX), told(s, SIX);
    (q as any).rewindFiles = async (...args: unknown[]) => (q.calls.push({ name: "rewindFiles", args }), { canRewind: true, filesChanged: ["/w/a.ts", "/w/b.ts", "/w/c.css"], insertions: 41, deletions: 17 });
    await st.request("session.watch", { to: CS }, PULT);
    const r = await st.request("session.rewind", { to: CS, upto: "h2", files: true }, PULT);
    expect(r.result).toMatchObject({ gone: 2, files: ["/w/a.ts", "/w/b.ts", "/w/c.css"], plus: 41, minus: 17 });
    const order = q.calls.map((c) => (c.name === "rewindFiles" ? `files:${(c.args[1] as any).dryRun}` : c.name)).filter((n) => n.startsWith("files") || n === "close");
    expect(order).toEqual(["files:true", "files:false", "close"]);
    expect(q.calls.find((c) => c.name === "rewindFiles")!.args[0]).toBe("h2");
    await st.clock.due(WINDOW_MS);
    expect(events(st).find((e) => e.kind === "mark" && e.what === "open").text).toBe("Откат к «Теперь подвал» · файлы возвращены: 3");
  });

  // чьё: договор смены, эталон 11 — прерванный откатом ход ещё не тишина
  it("ход идёт, перезапуск ждёт, пришёл откат с файлами: файлы вернулись прежним процессом, потом перезапуск", async () => {
    st = await stand({ modules: [chat()] });
    const { s, q, proc } = await st.open("site");
    withTalk(st, SIX);
    let alive: boolean | undefined;
    (q as any).rewindFiles = async (_at: string, o: { dryRun: boolean }) => {
      if (!o.dryRun) (await new Promise((r) => setImmediate(r)), (alive = proc.alive && !q.closed));
      return { canRewind: true, filesChanged: ["/w/a.ts"], insertions: 1, deletions: 1 };
    };
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    expect((await st.request("session.call", { to: CS, method: "restart" }, PULT)).ok).toBe(true);
    const asked = st.request("session.rewind", { to: CS, upto: "h2", files: true }, PULT);
    await until(() => q.calls.some((c) => c.name === "interrupt"), "прерывание");
    proc.send({ type: "result", subtype: "error_during_execution", is_error: true, session_id: "s" });
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    expect(await asked).toMatchObject({ ok: true, result: { files: ["/w/a.ts"] } });
    expect(alive).toBe(true);
    await until(() => !s.rec.after && s.state === "idle", "перезапуск");
    expect((st.sdk.last(CS)!.options as any).resumeSessionAt).toBe("a1");
  });

  // чьё: закреплённая секция «Не умеет — отказ с причиной, без обходов» (page/d-harness-parity) — отказ только о файлах, разговор откатывается
  it("снимка файлов нет — разговор откатан, причина о файлах в ответе и в отметке отката; возврата файлов не просили", async () => {
    st = await stand({ modules: [chat()] });
    const { q, s } = await st.open("site");
    withTalk(st, SIX), told(s, SIX);
    (q as any).rewindFiles = async (...args: unknown[]) => (q.calls.push({ name: "rewindFiles", args }), { canRewind: false, error: "no checkpoint" });
    await st.request("session.watch", { to: CS }, PULT);
    const said = { gone: 2, text: "Теперь подвал", nofiles: "no checkpoint" };
    expect((await st.request("session.rewind", { to: CS, upto: "h2", files: true, dry: true }, PULT)).result).toEqual(said);
    expect([st.sdk.of(CS).length, q.closed]).toEqual([1, false]);
    expect(await st.request("session.rewind", { to: CS, upto: "h2", files: true }, PULT)).toMatchObject({ ok: true, result: said });
    expect((st.sdk.last(CS)!.options as any).resumeSessionAt).toBe("a1");
    expect(q.calls.filter((c) => c.name === "rewindFiles").map((c) => (c.args[1] as any).dryRun)).toEqual([true, true]);
    await st.clock.due(WINDOW_MS);
    expect(events(st).find((e) => e.kind === "mark" && e.what === "open").text).toBe("Откат к «Теперь подвал» · файлы не возвращены: no checkpoint");
  });

  // чьё: код — снимок был, а возврат сорвался: это сбой, а не «не умеет»
  it("возврат файлов сорвался — отказ no_checkpoint, разговор и процесс прежние", async () => {
    st = await stand({ modules: [chat()] });
    const { q } = await st.open("site");
    withTalk(st, SIX);
    (q as any).rewindFiles = async (_at: string, o: { dryRun: boolean }) => (o.dryRun ? { canRewind: true, filesChanged: ["/w/a.ts"], insertions: 1, deletions: 1 } : { canRewind: false, error: "disk" });
    expect(await st.request("session.rewind", { to: CS, upto: "h2", files: true }, PULT)).toMatchObject({ ok: false, error: "no_checkpoint", why: expect.stringContaining("disk") });
    expect([st.sdk.of(CS).length, q.closed]).toEqual([1, false]);
  });

  it("идущий ход прерывается до отката", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    withTalk(st, SIX);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    expect((await st.request("session.rewind", { to: CS, upto: "h3" }, PULT)).ok).toBe(true);
    // второе прерывание — перед закрытием ввода: оно снимает фоновую работу хода, иначе процесс не выходит
    expect(proc.interrupts).toBe(2);
    expect(st.sdk.last(CS)!.options).toMatchObject({ resumeSessionAt: "a2" });
  });

  // чьё: факт — опыт w788: пока жив фоновый субагент, процесс claude 2.1.353 «свободна» не называет, хотя ход кончен
  it("ход кончен, а фоновый субагент жив: откат не ждёт — прежний процесс уходит вместе с субагентом", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    withTalk(st, SIX);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    proc.background = proc.helper = true;
    const seq = s.rec.seq ?? 0;
    proc.play("tool", (m) => m.type === "result");
    await until(() => (s.rec.seq ?? 0) > seq, "ход кончен");
    const t0 = st.clock.now();
    expect((await st.request("session.rewind", { to: CS, upto: "h3" }, PULT)).ok).toBe(true);
    expect([proc.alive, st.clock.now() - t0]).toEqual([false, 0]);
  });

  it("сообщение, ждавшее хода, уходит вместе с разговором: новому процессу не достаётся, зрителю — отменено", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    withTalk(st, SIX);
    await st.request("session.watch", { to: CS }, PULT);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    const sent = (await st.request("message", { to: CS, text: "а ещё вот это" }, PULT)).result as { uuid: string; queued: boolean };
    expect(sent.queued).toBe(true);
    expect((await st.request("session.rewind", { to: CS, upto: "h3" }, PULT)).ok).toBe(true);
    await st.clock.due(WINDOW_MS);
    expect(events(st).find((e) => e.t === "queue" && e.id === sent.uuid && e.status === "cancelled")).toBeDefined();
    await st.settle(CS);
    expect(st.proc(CS).inputs.some((i) => i.message.content === "а ещё вот это")).toBe(false);
  });

  // чьё: факт — pmx6r0757-w1101, 23 дек.: отправителю отвечено «принято», а сообщение, пришедшее, пока откат прерывал ход, снималось с прежней очередью
  it("сообщение, пришедшее, пока откат прерывает ход, — новому процессу; о ждавшем до просьбы в разговоре остаётся след", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    withTalk(st, SIX);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    const say = async (text: string) => ((await st!.request("message", { to: CS, text }, PULT)).result as { uuid: string }).uuid;
    const early = await say("до отката"), was = proc.interrupts;
    proc.noInterrupt = true;
    const back = st.request("session.rewind", { to: CS, upto: "h3" }, PULT);
    await until(() => proc.interrupts > was, "откат прерывает ход");
    await say("после просьбы");
    proc.play("interrupt", (m) => m.type === "result");
    proc.play("interrupt", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    expect((await back).ok).toBe(true);
    const next = st.proc(CS), heard = () => JSON.stringify(next.inputs.map((i) => i.message.content));
    await until(() => heard().includes("после просьбы"), "сообщение у нового процесса");
    expect([next === proc, heard().includes("до отката")]).toEqual([false, false]);
    expect(st.talk().flatMap((r) => (r.kind === "mark" && r.what === "dropped" ? [[r.id, r.text]] : []))).toEqual([[early, "до отката"]]);
  });

  it("без сообщения — очистка: в сессию ушёл ввод /clear; разговор сессии — новый; в ленте — одна отметка очистки", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    withTalk(st, SIX);
    await st.request("session.watch", { to: CS }, PULT);
    expect((await st.request("session.rewind", { to: CS }, PULT)).result).toEqual({ gone: 3 });
    await until(() => proc.inputs.some((i) => i.message.content === "/clear"), "ввод /clear");
    expect(st.sdk.of(CS)).toHaveLength(1);
    // процесс после /clear называет новый разговор в init — ядро пишет отметку; событие сброса от SDK о том же разговоре второй отметки не даёт
    proc.send({ type: "system", subtype: "init", session_id: "11111111-2222-4333-8444-555555555555", model: "m" });
    proc.send({ type: "conversation_reset", new_conversation_id: "11111111-2222-4333-8444-555555555555", trigger: "clear" });
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    expect(events(st).filter((e) => e.kind === "mark" && e.what === "clear")).toHaveLength(1);
    expect(s.rec.sessionId).toBe("11111111-2222-4333-8444-555555555555");
  });

  // дизайн «Gemini во флоте»: откат — отметка «разговор открыт до записи N» — чьё: код — история и лента скрывают ушедшее одним правилом
  it("откат пишет отметку open с местом записи перед сообщением: ушедших записей читатель больше не видит", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const words = ["Почини меню", "Теперь подвал", "И шапку"];
    const ids: string[] = [];
    for (const [n, text] of words.entries()) {
      ids.push(((await st.request("message", { to: CS, text }, PULT)).result as { uuid: string }).uuid);
      await st.settle(CS);
      await st.turn(CS, [bot(`a${n + 1}`, "сделано")]);
    }
    // по ходу на сообщение: входящее, ответ, конец хода
    expect(st.talk().map((r) => [r.seq, r.kind])).toEqual([[1, "in"], [2, "out"], [3, "end"], [4, "in"], [5, "out"], [6, "end"], [7, "in"], [8, "out"], [9, "end"]]);
    // файл разговора харнеса знает сообщения под теми же номерами
    withTalk(st, ids.flatMap((id, n) => [user(id, words[n]), bot(`a${n + 1}`, "сделано")]));
    expect((await st.request("session.rewind", { to: CS, upto: ids[1] }, PULT)).ok).toBe(true);
    const mark = st.talk().find((r) => r.kind === "mark");
    expect(mark).toMatchObject({ seq: 10, what: "open", upto: 3, way: "own", harness: "claude", by: PULT, text: "Откат к «Теперь подвал»" });
    expect(visible(st.talk()).map((r) => r.seq)).toEqual([1, 2, 3, 10]);
  });

  // чьё: код — pmx6r0757-w1669: память проекта уходит модели одним сообщением со словами человека, и в памяти харнеса они склеены
  it("с сообщением ушло вложение — вернутся одни слова человека, и когда они сами начинаются с «<»; сообщение сессии и сказанное голосом не вернутся", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    const back = async (text: string, from: string, more = {}) => {
      s.input(`<fleet kind="memory">\nпамять\n</fleet>`, { attach: "memory" });
      const { uuid } = (await st!.request("message", { to: CS, text, ...more }, from)).result as { uuid: string };
      await st!.settle(CS);
      const given = proc.inputs.at(-1)!.message.content;
      // вложение и слова — одним сообщением памяти харнеса
      expect(given).toMatchObject([{ text: expect.stringContaining("память") }, { text: expect.stringContaining(text) }]);
      await st!.turn(CS, [bot(`a-${uuid}`, "сделано")]);
      withTalk(st!, [user(uuid, given), bot(`a-${uuid}`, "сделано")]);
      return (await st!.request("session.rewind", { to: CS, upto: uuid, dry: true }, PULT)).result;
    };
    expect(await back("Почини меню", PULT)).toEqual({ gone: 1, text: "Почини меню" });
    expect(await back("<div> съехал", PULT)).toEqual({ gone: 1, text: "<div> съехал" });
    expect(await back("меню готово", "lead@laptop")).toEqual({ gone: 1 });
    expect(await back("Почини подвал", PULT, { voice: {} })).toEqual({ gone: 1 });
  });

  it("сообщения с таким номером нет — not_found; номер ответа инструмента — bad_input; сессия работает дальше", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    withTalk(st, [...SIX, user("t1", [{ type: "tool_result", tool_use_id: "x", content: "ok" }])]);
    expect(await st.request("session.rewind", { to: CS, upto: "нет" }, PULT)).toMatchObject({ ok: false, error: "not_found" });
    expect(await st.request("session.rewind", { to: CS, upto: "t1" }, PULT)).toMatchObject({ ok: false, error: "bad_input" });
    expect(s.state).toBe("idle");
    expect(st.sdk.of(CS)).toHaveLength(1);
  });
});

describe("родитель и дочь", () => {
  const LEAD = "lead@laptop", KID = "kid@laptop";
  const family = async () => {
    st = await stand({ modules: [chat()] });
    await st.open("lead");
    await st.open("kid", {}, LEAD);
    return st;
  };

  it("session.call и session.rewind инструментом: метод из закрытого списка исполнен у дочери, очистка — тоже; метод вне списка — отказ словом; странице доступен весь список", async () => {
    const s = await family();
    const q = s.sdk.last(KID)!;
    expect((await s.request("session.call", { to: KID, method: "mcpReconnect", args: ["github"] }, LEAD)).ok).toBe(true);
    expect(q.calls.find((c) => c.name === "reconnectMcpServer")!.args).toEqual(["github"]);
    expect((await s.request("session.call", { to: KID, method: "interrupt" }, LEAD)).ok).toBe(true);
    expect((await s.request("session.call", { to: KID, method: "compact" }, LEAD)).ok).toBe(true);
    await until(() => s.proc(KID).inputs.some((i) => i.message.content === "/compact"), "ввод /compact");
    expect(await s.request("session.call", { to: KID, method: "permissionRules" }, LEAD)).toMatchObject({ ok: false, error: "forbidden" });
    expect((await s.request("session.call", { to: KID, method: "permissionRules" }, PULT)).ok).toBe(true);
    expect((await s.request("session.rewind", { to: KID }, LEAD)).ok).toBe(true);
    await until(() => s.proc(KID).inputs.some((i) => i.message.content === "/clear"), "ввод /clear");
  });
});

describe("лента и вопросы", () => {
  it("живой кусок начала работы и запись разговора несут время машины; время в сообщении процесса записи не задаёт", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const t0 = st.clock.now();
    proc.send({ type: "system", subtype: "task_started", task_id: "t1", tool_use_id: "tu1", description: "ищу", task_type: "local_agent" });
    proc.send({ type: "user", uuid: "u1", timestamp: "2026-11-10T10:00:00.000Z", message: { role: "user", content: "из файла" } });
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    const got = events(st);
    expect(got.find((e) => e.t === "task").at).toBe(t0);
    expect(got.find((e) => e.kind === "in")).toMatchObject({ text: "из файла", at: t0 });
  });

  it("вопрос о разрешении несёт правило, путь и причину; отметка ответа несёт сам вопрос", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site", { mode: "ask" });
    await st.request("session.watch", { to: CS }, PULT);
    const SUGGEST = [
      { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "rm -rf dist *" }], behavior: "allow", destination: "localSettings" },
      { type: "addDirectories", directories: ["/tmp/walk"], destination: "session" }, { type: "setMode", mode: "acceptEdits", destination: "session" },
    ];
    void proc.askWith("Bash", { command: "cd ~/projects/site\nrm -rf dist", description: "Tidy up" }, { suggestions: SUGGEST, blockedPath: "~/projects/site/dist", decisionReason: "папка вне правил проекта" }, "toolu_p1");
    const row = await until(() => (st!.link.rows(CS).at(-1)?.row as any)?.ask, "вопрос в строке");
    expect(row).toMatchObject({ kind: "permission", title: "Команда", text: "cd ~/projects/site\nrm -rf dist", rule: "Команда: rm -rf dist *; папка /tmp/walk; режим «правки без вопросов»", blocked: "~/projects/site/dist", notes: "папка вне правил проекта" });
    await st.request("answer", { to: CS, ask: "toolu_p1", answer: { action: "allow" } }, PULT);
    await st.clock.due(WINDOW_MS);
    const done = events(st).find((e) => e.kind === "mark" && e.what === "answer");
    expect(done).toMatchObject({ id: "toolu_p1", by: PULT, asked: { answer: { action: "allow" }, q: { id: "toolu_p1", kind: "permission", rule: "Команда: rm -rf dist *; папка /tmp/walk; режим «правки без вопросов»" } } });
    expect(typeof done.at).toBe("number");
  });
});

describe("идут сейчас", () => {
  it("новый зритель получает начало идущих работ со временем машины; законченная работа в ответ не идёт", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    const t0 = st.clock.now();
    proc.send({ type: "system", subtype: "task_started", task_id: "t1", tool_use_id: "tu1", description: "Права службы оплаты", task_type: "local_agent" });
    proc.send({ type: "system", subtype: "task_started", task_id: "t2", description: "tail -f auth.log", task_type: "local_bash", is_backgrounded: true });
    proc.send({ type: "system", subtype: "task_notification", task_id: "t1", status: "completed" });
    await proc.settle();
    const r = (await st.request("session.watch", { to: CS }, PULT)).result as { live?: any[] };
    expect(r.live).toEqual([{ t: "task", id: "t2", title: "tail -f auth.log", bg: true, at: t0 }]);
    proc.send({ type: "system", subtype: "background_tasks_changed", tasks: [] });
    await proc.settle();
    expect(((await st.request("session.watch", { to: CS }, "phone~yuri@example.com")).result as { live?: any[] }).live).toBeUndefined();
  });
});

describe("разговор без сведений", () => {
  // чьё: факт — у разговора без заголовка, начатого задачей другой сессии, getSessionInfo отвечает пусто, а записи в файле есть (опыт на флоте в коробке 18 нояб.)
  it("сведений о сессии SDK не дал, записи есть: остановленная сессия продолжает тот же разговор", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    const said = [{ type: "user", uuid: "h1", message: { content: "<fleet from=\"lead@laptop\" kind=\"task\">сделай</fleet>" } }, { type: "assistant", uuid: "a1", message: { content: [{ type: "text", text: "принято" }] } }];
    const calls = st.sdk.fnCalls;
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async (...args: unknown[]) => (calls.push({ name, args }), name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? said : {}) });
    expect(await st.request("session.stop", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await until(() => s.state === "idle", "старт");
    expect((st.sdk.last(CS)!.options as any).resume).toBe(s.rec.sessionId);
  });
});

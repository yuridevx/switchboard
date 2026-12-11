// Эталоны очереди сессии (поток 5, изменение 3): у сессии одна очередь событий и таблица переходов; желаемое, отложенная операция
// «после хода» и отпечаток запуска лежат в записи сессии. Источник свойств — дизайн «Ядро Host: диск и переходы» (блок «Сессия: переходы
// по одному, по таблице», плитки блока «Эталоны»), принятый советом, и задачи программы «качество по модулям» — id стоит у теста.
// Стенд: настоящее ядро, поддельные SDK, держатели и часы.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Refusal } from "@sb/protocol";
import { afterEach, describe, expect, it } from "vitest";
import type { HostApi, Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { crashed, FakeHolders, stand, until, type Stand } from "../stand/index.ts";

const all: Stand[] = [];
const keep = (s: Stand): Stand => (all.push(s), s);
afterEach(async () => {
  for (const s of all.splice(0)) await s.stop();
});

const PULT = "pult~yuri@example.com";
const CS = "site@laptop";
const logged = (st: Stand, msg: string) => st.journal().filter((l) => l.msg === msg);
/** Запуски нового процесса без просьбы: правка настроек или набор запуска новой сборки Host — причина в строке launch. */
const restarts = (st: Stand) => logged(st, "launch").filter((l) => l.why === "settings" || l.why === "host");
const running = { type: "system", subtype: "session_state_changed", state: "running", session_id: "s" };
/** Конец хода: итог и «свободна». */
const endTurn = (st: Stand, cs = CS) => {
  st.proc(cs).play("tool", (m) => m.type === "result");
  st.proc(cs).play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
};
const busy = async (st: Stand, cs = CS) => {
  st.proc(cs).send(running);
  await until(() => st.kernel.sessions.get(cs)!.state === "busy", `${cs} занята`);
};
/** Ворота: работа за ними ждёт, пока тест их не откроет. */
function gate(): { wait: Promise<void>; open(): void } {
  let open!: () => void;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
}
/** Последняя строка сессии, ушедшая в картину. */
const row = (st: Stand, cs = CS) => st.link.rows(cs).at(-1)!.row as Record<string, unknown>;

describe("очередь сессии: остановка и запуск", () => {
  // плитка «стоп при запуске»; число тикета: остановка во время запуска — 30 с по часам ядра → 0
  it("стоп при запуске: остановка пришла, пока процесс поднимается, — запуск отменён, сессия остановлена, процесса нет; предел готовности не ждётся", async () => {
    const st = keep(await stand());
    st.holders.failInitNext = 1;
    const opening = st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }, PULT);
    await until(() => st.holders.procs.get(CS)?.initializes === 1, "процесс поднимается");
    const p = st.holders.procs.get(CS)!;
    // процесс не выходит и на закрытие ввода: до перестройки остановка ждала ступень 30 с
    p.noClose = true;
    const s = st.kernel.sessions.get(CS)!;
    const t0 = st.clock.now();
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect([s.state, s.rec.stopped, p.alive, st.clock.now() - t0]).toEqual(["stopped", true, false, 0]);
    expect(st.holders.ops.map((o) => o.op)).toEqual(["spawn", "attach", "kill"]);
    // открытие отвечает позывным и тем, что не вышло
    expect(await opening).toMatchObject({ ok: true, result: { callsign: CS, failed: expect.stringContaining("запуск отменён") } });
    expect(st.holders.spawns).toHaveLength(1);
  });

  // чьё: факт — опыт с настоящим процессом claude 2.1.332: с живой фоновой командой хода он по закрытию ввода не выходит (ждёт её конца),
  // прерывание перед закрытием её снимает; число тикета: остановка такой сессии — 30 с по часам ядра и kill → 0, без stop_late
  it("стоп с живой фоновой командой хода: процесс выходит сам по закрытию ввода — без ожидания ступени, без kill и stop_late", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    proc.background = true;
    const t0 = st.clock.now();
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect([s.state, proc.alive, st.clock.now() - t0]).toEqual(["stopped", false, 0]);
    expect(st.holders.ops.map((o) => o.op)).toEqual(["spawn", "attach", "close_input"]);
    expect(logged(st, "stop_late")).toEqual([]);
  });

  // чьё: факт — тот же опыт с процессом claude 2.1.332; перезапуск (смена модели, откат, перевод) снимает процесс тем же закрытием движка,
  // что и остановка: число — перезапуск такой сессии 30 с по часам ядра и kill → 0, без stop_late
  it("перезапуск с живой фоновой командой хода: прежний процесс выходит сам по закрытию ввода, новый поднят — без ожидания ступени, без kill и stop_late", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    proc.background = true;
    const t0 = st.clock.now();
    await s.restart();
    expect([s.state, proc.alive, st.proc(CS) !== proc, st.proc(CS).alive, st.clock.now() - t0]).toEqual(["idle", false, true, true, 0]);
    expect(st.holders.ops.map((o) => o.op)).toEqual(["spawn", "attach", "close_input", "spawn", "attach"]);
    expect(logged(st, "stop_late")).toEqual([]);
  });

  // hostcore-session-8
  it("стоп во время перезапуска: процесс снят, новый не поднят, сессия остановлена", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    proc.noClose = true;
    void s.restart().catch(() => {});
    await until(() => s.state === "starting" && st.holders.ops.some((o) => o.op === "close_input"), "процесс снимается перед подъёмом");
    const stopping = st.request("session.stop", { to: CS }, PULT);
    await until(() => s.state === "stopping", "снимается по остановке");
    await st.clock.due(30_000);
    expect((await stopping).ok).toBe(true);
    expect([s.state, st.holders.spawns.length, proc.alive]).toEqual(["stopped", 1, false]);
  });

  // hostcore-session-8
  it("стоп и старт за время сборки частей запуска: поднят один процесс", async () => {
    const g = gate();
    let slow = false;
    const mod: Module = { name: "slow", compose: async () => (slow && (await g.wait), {}) };
    const st = keep(await stand({ modules: [mod] }));
    const { s } = await st.open("site");
    await st.request("session.stop", { to: CS }, PULT);
    slow = true;
    const first = st.request("session.start", { to: CS }, PULT);
    await until(() => s.state === "starting", "первый запуск собирает части");
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    const second = st.request("session.start", { to: CS }, PULT);
    await until(() => s.state === "starting", "второй запуск собирает части");
    g.open();
    expect((await second).ok).toBe(true);
    expect((await first).ok).toBe(false);
    await st.proc(CS).settle();
    expect([s.state, st.holders.spawns.length]).toEqual(["idle", 2]);
  });

  // плитка «переход вне таблицы»
  it("переход вне таблицы: «снять и поднять» у сессии, которую останавливают, — отказ словом bad_state и строка журнала", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    proc.noClose = true;
    const stopping = st.request("session.stop", { to: CS }, PULT);
    await until(() => s.state === "stopping", "снимается");
    const refused = await s.renew(PULT).then(() => undefined, (e: unknown) => e);
    expect(refused).toBeInstanceOf(Refusal);
    expect((refused as Refusal).word).toBe("bad_state");
    expect(logged(st, "session_event").at(-1)).toMatchObject({ callsign: CS, word: "bad_state", why: expect.stringContaining("renew в состоянии stopping") });
    await st.clock.due(30_000);
    expect((await stopping).ok).toBe(true);
    expect(s.state).toBe("stopped");
  });

  // hostcore-session-9
  it("движок отказал запуску, не взяв держателя: сессия failed с причиной, старт Host идёт дальше", async () => {
    const st = keep(await stand({ sessions: [{ callsign: CS }, { callsign: "ok@laptop" }], start: false }));
    const engine = (st.kernel as any).engines.claude;
    const start = engine.start.bind(engine);
    engine.start = (o: { callsign: string }) => (o.callsign === CS ? { steps: (async function* () {})(), ready: async () => false, interrupt: async () => {}, close() {}, call: async () => ({}), act: async () => ({}), tune: async () => true, fit: async () => ({}) } : start(o));
    await st.kernel.start();
    const s = st.kernel.sessions.get(CS)!;
    expect([s.state, st.kernel.sessions.get("ok@laptop")!.state]).toEqual(["failed", "idle"]);
    expect(s.rec.error).toContain("второй сбой до готовности");
    expect(s.rec.error).toContain("движок отказал запуску");
    expect(st.holders.spawns.map((x) => x.id)).toEqual(["ok@laptop"]);
  });

  // hostcore-session-6
  it("память разговора при запуске не прочитана: эта сессия failed с причиной, соседняя idle, старт Host вернулся", async () => {
    const st = keep(await stand({ sessions: [{ callsign: CS }, { callsign: "ok@laptop" }], start: false }));
    const engine = (st.kernel as any).engines.claude;
    const has = engine.has.bind(engine);
    engine.has = (id: string) => (id === `sid-${CS}` ? Promise.reject(new Error("память не читается")) : has(id));
    await st.kernel.start();
    const s = st.kernel.sessions.get(CS)!;
    expect([s.state, st.kernel.sessions.get("ok@laptop")!.state]).toEqual(["failed", "idle"]);
    expect(s.rec.error).toContain("память не читается");
  });

  // hostcore-session-7
  it("сообщение «сейчас», а прерывание не ответило: сообщение во вводе через ступень 30 с по часам", async () => {
    const st = keep(await stand());
    const { s, q, proc } = await st.open("site");
    await busy(st);
    (q as any).interrupt = () => new Promise<void>(() => {});
    s.input("срочно", { priority: "now", uuid: "u-now" });
    await st.settle(CS);
    expect(proc.inputs).toHaveLength(0);
    await st.clock.due(30_000);
    await until(() => proc.inputs.length === 1, "срочное сообщение у процесса");
  });
});

describe("очередь сессии: открытие", () => {
  // hostcore-kernel-7
  it("процесс вышел до готовности при открытии с задачей: ответ несёт позывной и причину; после повтора запуска процесс получил задачу", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    st.holders.failInitNext = 1;
    const opening = st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir }, prompt: "Собери срез" }, PULT);
    await until(() => st.holders.procs.get(CS)?.initializes === 1, "первый процесс");
    st.holders.procs.get(CS)!.exit(1, "упал до готовности");
    expect(await opening).toMatchObject({ ok: true, result: { callsign: CS, failed: expect.stringContaining("упал до готовности") } });
    const s = st.kernel.sessions.get(CS)!;
    await until(() => st.holders.spawns.length === 2 && s.state === "idle" && st.proc(CS).inputs.length === 1, "задача у процесса после повтора запуска");
    expect(JSON.stringify(st.proc(CS).inputs[0]!.message.content)).toContain("Собери срез");
  });

  // hostcore-kernel-9
  it("два одновременных открытия одной памяти харнеса: один отказ conversation_taken и один процесс", async () => {
    const g = gate();
    const mod: Module = { name: "slow", doc: () => g.wait };
    const st = keep(await stand({ modules: [mod] }));
    const open = (name: string) => st.kernel.open({ name, cwd: st.dir }, { by: PULT, memory: { id: "mem-1" } }).then(() => "ok", (e: Refusal) => e.word);
    const first = open("a");
    const second = open("b");
    g.open();
    expect([await first, await second]).toEqual(["ok", "conversation_taken"]);
    expect(st.holders.spawns.map((x) => x.id)).toEqual(["a@laptop"]);
  });

  // п. 9 тикета: отметка «открыта из такого-то разговора» пишется до запуска процесса
  it("отметка открытия с прошлым стоит в разговоре раньше запуска процесса", async () => {
    const st = keep(await stand());
    st.holders.failInitNext = 1;
    const opening = st.kernel.open({ name: "site", cwd: st.dir }, { by: PULT, memory: { id: "mem-1" }, opened: { way: "memory", from: "t-old", upto: 3 } }).catch(() => {});
    await until(() => st.holders.procs.get(CS)?.initializes === 1, "процесс поднимается");
    expect(st.talk().filter((r) => r.kind === "mark")).toMatchObject([{ what: "open", way: "memory", from: "t-old", upto: 3 }]);
    st.holders.procs.get(CS)!.init();
    await opening;
  });
});

describe("очередь сессии: «после хода» — в записи сессии", () => {
  // плитка «после хода»; hostcore-session-2; web-session-5 (часть Host)
  it("правка cwd посреди хода, подмена Host, конец хода: запусков 2, процесс в новой папке; строка сессии называет ждущий ключ и снимает его", async () => {
    const first = keep(await stand());
    const { s } = await first.open("site");
    const dir = join(first.dir, "other");
    mkdirSync(dir);
    await busy(first);
    expect((await first.request("session.update", { to: CS, patch: { cwd: dir } }, PULT)).result).toEqual({ now: [], later: ["cwd"] });
    expect(s.rec.after).toMatchObject({ op: "restart", keys: ["cwd"] });
    expect(row(first).later).toEqual(["cwd"]);
    const st = keep(await crashed(first));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "busy", "подключение застало ход");
    expect(st.link.of("machine.hello").at(-1)!.sessions).toMatchObject([{ callsign: CS, later: ["cwd"] }]);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && again.state === "idle", "перезапуск после хода у нового Host");
    expect(st.holders.spawns[1]!.cwd).toBe(dir);
    // операция применилась: строка ушла заново, поля нет
    expect("later" in row(st)).toBe(false);
    expect(again.rec.after).toBeUndefined();
  });

  // плитка «после хода»: ход кончился, пока Host менялся
  it("ход кончился, пока Host менялся: новый Host видит «свободна» и перезапускает", async () => {
    const holders = new FakeHolders();
    const first = keep(await stand({ holders }));
    await first.open("site");
    const dir = join(first.dir, "other");
    mkdirSync(dir);
    await busy(first);
    expect((await first.request("session.update", { to: CS, patch: { cwd: dir } }, PULT)).result).toEqual({ now: [], later: ["cwd"] });
    await first.kernel.shutdown("подмена");
    endTurn(first);
    const st = keep(await stand({ holders, home: first.home }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => holders.spawns.length === 2 && again.state === "idle", "перезапуск у нового Host");
    expect(holders.spawns[1]!.cwd).toBe(dir);
  });

  // п. 3 тикета: предел ожидания считается от времени постановки и переживает Host
  it("ход не кончился за 6 ч от постановки: перезапуск отменён строкой журнала, строка сессии ключ больше не называет", async () => {
    const first = keep(await stand());
    await first.open("site");
    const dir = join(first.dir, "other");
    mkdirSync(dir);
    await busy(first);
    await first.request("session.update", { to: CS, patch: { cwd: dir } }, PULT);
    first.clock.advance(2 * 3_600_000);
    const st = keep(await crashed(first));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "busy", "подключение застало ход");
    // часы нового стенда начинают с того же времени, что часы первого: до предела от постановки — 6 ч
    await st.clock.due(6 * 3_600_000);
    expect(logged(st, "restart_late")).toHaveLength(1);
    expect([again.rec.after, "later" in row(st), st.holders.spawns.length]).toEqual([undefined, false, 1]);
  });

  // hostcore-sessions-9
  it("правка cwd, пока сессия подключается после подмены Host, и вторая подмена до готовности: ответ later [cwd], после готовности процесс перезапущен в новой папке", async () => {
    const holders = new FakeHolders();
    const first = keep(await stand({ holders }));
    await first.open("site");
    const dir = join(first.dir, "other");
    mkdirSync(dir);
    await first.kernel.shutdown("подмена");
    // процесс молчит на приветствие нового Host: сессия подключается
    holders.procs.get(CS)!.failInit = true;
    const second = keep(await stand({ holders, home: first.home, start: false }));
    void second.kernel.start();
    await until(() => second.kernel.sessions.get(CS)?.state === "starting" && holders.procs.get(CS)!.initializes === 2, "сессия подключается");
    expect((await second.request("session.update", { to: CS, patch: { cwd: dir } }, PULT)).result).toEqual({ now: [], later: ["cwd"] });
    const st = keep(await crashed(second, { start: false }));
    void st.kernel.start();
    await until(() => holders.procs.get(CS)!.initializes === 3, "второе подключение");
    holders.procs.get(CS)!.init();
    const again = st.kernel.sessions.get(CS)!;
    await until(() => holders.spawns.length === 2 && again.state === "idle", "перезапуск после готовности");
    expect(holders.spawns[1]!.cwd).toBe(dir);
  });

  it("удаление после хода переживает подмену Host: ход кончился — сессии нет, процесс снят", async () => {
    const first = keep(await stand());
    const { proc } = await first.open("site");
    await busy(first);
    expect((await first.request("session.remove", { to: CS, after_turn: true }, PULT)).result).toEqual({ after_turn: true });
    const st = keep(await crashed(first));
    await until(() => st.kernel.sessions.get(CS)?.state === "busy", "подключение застало ход");
    endTurn(st);
    await until(() => !st.kernel.sessions.has(CS) && !proc.alive, "сессия убрана после хода");
    expect(st.kernel.disk.records()).toEqual([]);
  });

  // п. 3 тикета: старшая операция вытесняет младшую
  it("старшая операция вытесняет младшую: перезапуск, затем удаление после хода — сессия убрана, второго процесса не было", async () => {
    const st = keep(await stand());
    const { s } = await st.open("site");
    const dir = join(st.dir, "other");
    mkdirSync(dir);
    await busy(st);
    await st.request("session.update", { to: CS, patch: { cwd: dir } }, PULT);
    await st.request("session.remove", { to: CS, after_turn: true }, PULT);
    expect(s.rec.after).toMatchObject({ op: "remove", by: PULT });
    // младшая старшую не вытесняет
    void s.restart().catch(() => {});
    expect(s.rec.after).toMatchObject({ op: "remove" });
    endTurn(st);
    await until(() => !st.kernel.sessions.has(CS), "сессия убрана");
    expect(st.holders.spawns).toHaveLength(1);
  });

  it("удаление, начатое прежним Host и оборванное: старт доводит — записи нет, процесс без хозяина снят", async () => {
    const holders = new FakeHolders();
    const p = await holders.addProcess(CS);
    const st = keep(await stand({ holders, sessions: [{ callsign: CS, remove: PULT }, { callsign: "ok@laptop", stopped: true }] }));
    expect([st.kernel.sessions.has(CS), p.alive]).toEqual([false, false]);
    expect(st.kernel.disk.records().map((r) => r.callsign)).toEqual(["ok@laptop"]);
  });
});

describe("очередь сессии: отпечаток запуска", () => {
  // условие ведущей потока: подмена Host без правок документов — перезапусков 0
  it("подмена Host без правок: набор запуска тот же — процесс остаётся, перезапусков 0", async () => {
    const holders = new FakeHolders();
    const mod = (): Module => ({ name: "env", compose: () => ({ env: { TOOL_HOME: "/opt/tool" }, mcpServers: { tool: { type: "http", url: "http://127.0.0.1:1" } }, plugins: [{ type: "local", path: "/opt/plugin" }] }) });
    const first = keep(await stand({ holders, modules: [mod()] }));
    const { s } = await first.open("site");
    const applied = s.rec.applied;
    await first.kernel.shutdown("подмена");
    const st = keep(await stand({ holders, home: first.home, modules: [mod()] }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "idle" && again.launched === "attach", "подключение");
    await st.proc(CS).settle();
    expect([holders.spawns.length, restarts(st).length, again.rec.after, again.rec.applied]).toEqual([1, 0, undefined, applied]);
  });

  // п. 4 тикета: желаемый набор не совпал с применённым — процесс снимается и поднимается
  it("новый Host собрал бы другой набор запуска (другое окружение от модуля): после подключения процесс перезапущен, в записи — новый отпечаток", async () => {
    const holders = new FakeHolders();
    const mod = (home: string): Module => ({ name: "env", compose: () => ({ env: { TOOL_HOME: home } }) });
    const first = keep(await stand({ holders, modules: [mod("/opt/tool-1")] }));
    const { s } = await first.open("site");
    const applied = s.rec.applied;
    await first.kernel.shutdown("подмена");
    const st = keep(await stand({ holders, home: first.home, modules: [mod("/opt/tool-2")] }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => holders.spawns.length === 2 && again.state === "idle", "перезапуск на новом наборе");
    expect(holders.spawns[1]!.env!.TOOL_HOME).toBe("/opt/tool-2");
    expect(again.rec.applied).not.toBe(applied);
    expect(restarts(st)).toHaveLength(1);
  });

  // чьё: находка совета о проде 4 дек. — срок ожидания «свободна» после итога хода не должен сработать посреди следующего хода
  it("итог хода без «свободна», процесс сам взял следующее сообщение: перезапуск после хода ждёт конца нового хода, ввод посреди него не закрыт", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    const dir = join(st.dir, "other");
    mkdirSync(dir);
    await busy(st);
    expect((await st.request("session.update", { to: CS, patch: { cwd: dir } }, PULT)).result).toEqual({ now: [], later: ["cwd"] });
    s.input("следующее", { priority: "next", uuid: "u-next", from: PULT, words: "следующее" });
    await until(() => proc.inputs.length === 1, "сообщение в очереди процесса");
    proc.play("tool", (m) => m.type === "result");
    await until(() => st.clock.pending().includes(30_000), "итог хода принят: сессия ждёт «свободна»");
    proc.send({ type: "assistant", uuid: "a-next", user_message_uuids: [proc.inputs[0]!.uuid], message: { content: [] } });
    await until(() => !!s.rec.turn, "новый ход идёт");
    st.clock.advance(30_000);
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.op]).toEqual([1, true, "restart"]);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "перезапуск после конца нового хода");
    expect(st.holders.spawns[1]!.cwd).toBe(dir);
  });

  // чьё: слово владельца 11 дек. — перезапуск после хода убил фоновых агентов сессии: «критикал баг»
  it("ход кончился, а фоновый агент ещё работает: перезапуск ждёт конца агента и ответа модели на его итог", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    const dir = join(st.dir, "other");
    mkdirSync(dir);
    await busy(st);
    proc.send({ type: "system", subtype: "task_started", task_id: "b1", description: "разбор", task_type: "local_agent", is_backgrounded: true });
    expect((await st.request("session.update", { to: CS, patch: { cwd: dir } }, PULT)).result).toEqual({ now: [], later: ["cwd"] });
    endTurn(st);
    await until(() => s.state === "idle", "ход кончился");
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.op]).toEqual([1, true, "restart"]);
    // агент кончил: процесс отдаёт его итог модели новым ходом — перезапуск ждёт и его
    proc.send({ type: "system", subtype: "task_notification", task_id: "b1", status: "completed", summary: "готово" });
    await busy(st);
    st.clock.advance(30_000);
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.op]).toEqual([1, true, "restart"]);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "перезапуск после ответа на итог агента");
    expect(restarts(st)).toHaveLength(1);
  });

  // чьё: находка совета о выкладке на прод 11 дек. — бессрочная фоновая команда держала бы перезапуск шесть часов
  it("фоновая команда перезапуск после хода не держит; агент, не начавший ход за ступень, — тоже", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    const dir = join(st.dir, "other");
    mkdirSync(dir);
    await busy(st);
    proc.send({ type: "system", subtype: "task_started", task_id: "c1", description: "tail -f", task_type: "local_bash", is_backgrounded: true });
    proc.send({ type: "system", subtype: "task_started", task_id: "b1", description: "разбор", task_type: "local_agent", is_backgrounded: true });
    expect((await st.request("session.update", { to: CS, patch: { cwd: dir } }, PULT)).result).toEqual({ now: [], later: ["cwd"] });
    endTurn(st);
    await until(() => s.state === "idle", "ход кончился");
    proc.send({ type: "system", subtype: "task_notification", task_id: "b1", status: "completed", summary: "готово" });
    await proc.settle();
    expect(st.holders.spawns).toHaveLength(1);
    // модель на итог не ответила за ступень: команда c1 ещё идёт, перезапуск её не ждёт
    st.clock.advance(30_000);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "перезапуск");
  });

  // чьё: находка 11 дек. (прод) — правка набора давала два перезапуска с разницей 2–4 с: просьбу хозяина ключа и отложенную операцию правки
  it("хозяин ключа просит перезапуск при правке: у свободной сессии перезапуск один", async () => {
    const mod: Module = { name: "own", spec: { backup: () => {} }, applied: (s, keys) => void (keys.includes("backup") && void s.restart()) };
    const st = keep(await stand({ modules: [mod] }));
    const { s } = await st.open("site");
    expect(await st.request("session.update", { to: CS, patch: { backup: true } }, PULT)).toMatchObject({ ok: true });
    await until(() => st.holders.spawns.length === 2 && s.state === "idle" && !s.rec.after, "перезапуск прошёл");
    await st.proc(CS).settle();
    expect([st.holders.spawns.length, restarts(st).length, s.rec.after]).toEqual([2, 1, undefined]);
  });

  // чьё: стоп совета о выкладке на прод 11 дек. — просьба о перезапуске во время сборки первого запуска оставляла открытие без ответа
  it("хозяин ключа просит перезапуск, пока запуск собирается: запуск отвечает, процесс один, перезапуска нет", async () => {
    let on = false, asked = 0;
    // части запуска собираются — модуль в этот миг просит перезапуск: новый запуск продолжает обещание прежнего
    const mod: Module = { name: "own", compose: async (s) => (on && !asked++ && (await new Promise<void>((r) => setImmediate(r)), void s.restart().catch(() => {})), {}) };
    const st = keep(await stand({ modules: [mod] }));
    const { s } = await st.open("site");
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    await until(() => s.state === "stopped", "остановлена");
    on = true;
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await until(() => s.state === "idle", "запущена");
    expect([asked > 0, st.holders.spawns.length, restarts(st).length]).toEqual([true, 2, 0]);
  });

  it("подключение застало ход, а набор запуска другой: перезапуск ждёт конца хода", async () => {
    const mod = (home: string): Module => ({ name: "env", compose: () => ({ env: { TOOL_HOME: home } }) });
    const first = keep(await stand({ modules: [mod("/opt/tool-1")] }));
    await first.open("site");
    await busy(first);
    const st = keep(await crashed(first, { modules: [mod("/opt/tool-2")] }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "busy" && again.rec.after?.op === "restart", "перезапуск ждёт хода");
    expect(st.holders.spawns).toHaveLength(1);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && again.state === "idle", "перезапуск после хода");
  });
});

describe("очередь сессии: что ядро называет модулям", () => {
  // hostb-chat-7
  it("способ подъёма назван до события «стартует»: перезапуск после подключения модуль видит как resume, а не attach", async () => {
    const holders = new FakeHolders();
    const seen: string[] = [];
    const mod = (): Module => ({ name: "watch", on: { state: (v, state) => void (state === "starting" && seen.push(String(v.info.launch))) } });
    const first = keep(await stand({ holders, modules: [mod()] }));
    await first.open("site");
    await first.kernel.shutdown("подмена");
    seen.length = 0;
    const st = keep(await stand({ holders, home: first.home, modules: [mod()] }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "idle" && again.launched === "attach", "подключение");
    await again.restart();
    expect([seen, again.launched, holders.spawns.length]).toEqual([["resume"], "resume", 2]);
  });

  // hostb-chat-6, часть ядра
  it("поле хода: кто начал ход и с какой записи идут взятые им сообщения — переживает подмену Host, снимается концом хода", async () => {
    let host!: HostApi;
    const mod = (): Module => ({ name: "watch", start: (h) => void (host = h) });
    const first = keep(await stand({ modules: [mod()] }));
    const { s, proc } = await first.open("site");
    s.input("привет", { uuid: "u-1", from: PULT });
    await first.settle(CS);
    // ход взял сообщение: процесс повторил его со своим номером
    proc.send({ type: "user", uuid: "u-1", session_id: "s", message: { role: "user", content: "привет" } });
    proc.send(running);
    // обрыв — когда ход начат; подтверждения вывода ждать не надо: неподтверждённое эхо держатель отдаст новому Host заново,
    // а тот узнает его запись по источнику и второй раз не напишет (тикет pmx6r0757-65)
    await until(() => !!(s.state === "busy" && s.rec.turn), "ход начат");
    const seq = first.talk().find((r) => r.kind === "in")!.seq;
    expect(host.session(CS)!.info.turn).toEqual({ from: PULT, since: seq });
    const st = keep(await crashed(first, { modules: [mod()] }));
    await until(() => st.kernel.sessions.get(CS)?.state === "busy", "подключение застало ход");
    expect(host.session(CS)!.info.turn).toEqual({ from: PULT, since: seq });
    // слова человека модуль берёт из записей разговора с этого места
    expect(host.session(CS)!.tail(seq - 1)).toMatchObject([{ kind: "in", from: PULT, text: "привет" }]);
    expect(st.talk().filter((r) => r.kind === "in")).toHaveLength(1);
    endTurn(st);
    await until(() => st.kernel.sessions.get(CS)!.state === "idle", "ход кончился");
    expect(host.session(CS)!.info.turn).toBeUndefined();
  });

  it("процесс ушёл без конца хода: поля хода нет", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    s.input("привет", { uuid: "u-1", from: PULT });
    await st.settle(CS);
    proc.send({ type: "user", uuid: "u-1", session_id: "s", message: { role: "user", content: "привет" } });
    proc.send(running);
    await until(() => s.state === "busy" && s.rec.turn, "ход начат");
    proc.exit(0, "", null, true);
    await until(() => s.state === "stopped", "остановка ОС");
    expect(s.rec.turn).toBeUndefined();
  });
});

// чьё: дизайн «непрерываемый флот», секция «У запуска — причина, у флота — число» (слово владельца 11 дек.)
describe("строка запуска процесса несёт причину", () => {
  const whys = (st: Stand) => logged(st, "launch").map((l) => [l.start, l.why, ...(l.by ? [l.by] : []), ...(l.keys ? [l.keys] : [])]);

  it("открыта, попросили запустить, откат — с тем, кто просил; правка настроек — с ключами; отдельной строки о перезапуске нет", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }, PULT)).ok).toBe(true);
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle", "открыта");
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    const dir = join(st.dir, "other");
    mkdirSync(dir);
    expect((await st.request("session.update", { to: CS, patch: { cwd: dir } }, PULT)).ok).toBe(true);
    await until(() => st.holders.spawns.length === 3 && s.state === "idle", "перезапуск по правке");
    expect(whys(st)).toEqual([["spawn", "open", PULT], ["resume", "asked", PULT], ["resume", "settings", ["cwd"]]]);
    expect(logged(st, "restart")).toEqual([]);
  });

  it("процесс вышел сам — died; держатель отказал Host — dropped", async () => {
    const st = keep(await stand());
    const { s } = await st.open("site");
    st.proc(CS).exit(1, "упал");
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "поднята после выхода");
    // держатель прислал единицу вывода не по порядку: Host его не принимает и снимает процесс
    (s as unknown as { run: { held: { refuse(word: string, why: string, kill: boolean): void } } }).run.held.refuse("bad_seq", "единица вывода не по порядку", true);
    await until(() => st.holders.spawns.length === 3 && s.state === "idle", "поднята после снятия");
    expect(whys(st).slice(1)).toEqual([["resume", "died"], ["resume", "dropped"]]);
  });

  it("новый Host: живой процесс — attach, другой набор запуска — host; процесса нет — boot", async () => {
    const mod = (home: string): Module => ({ name: "env", compose: () => ({ env: { TOOL_HOME: home } }) });
    const first = keep(await stand({ modules: [mod("/opt/tool-1")] }));
    await first.open("site");
    const second = keep(await crashed(first, { modules: [mod("/opt/tool-2")] }));
    const s = second.kernel.sessions.get(CS)!;
    await until(() => second.holders.spawns.length === 2 && s.state === "idle", "перезапуск на наборе новой сборки");
    expect(whys(second).slice(-2)).toEqual([["attach", "attach"], ["resume", "host"]]);
    // машина перезагружена: процесса нет — следующий Host поднимает сессию сам
    await second.holders.reboot();
    const third = keep(await crashed(second, { modules: [mod("/opt/tool-2")] }));
    await until(() => third.kernel.sessions.get(CS)!.state === "idle" && third.holders.procs.has(CS), "поднята при старте");
    expect(whys(third).slice(-1)).toEqual([["resume", "boot"]]);
  });
});

describe("очередь сессии: правки документа по одной", () => {
  // плитка «две правки»
  it("две правки документа подряд, первая с долгой проверкой: вторая начинается после ответа первой, в документе обе", async () => {
    const g = gate();
    let slow = false;
    const order: string[] = [];
    const mod: Module = { name: "slow", doc: async (_spec, keys) => (order.push(`проверка ${keys.join()}`), slow && ((slow = false), await g.wait), undefined) };
    const st = keep(await stand({ modules: [mod] }));
    const { s } = await st.open("site");
    order.length = 0;
    slow = true;
    const first = st.request("session.update", { to: CS, patch: { effort: "high" } }, PULT).then((r) => (order.push("ответ effort"), r));
    const second = st.request("session.update", { to: CS, patch: { title: "Имя" } }, PULT).then((r) => (order.push("ответ title"), r));
    await until(() => order.length === 1, "первая правка на проверке");
    g.open();
    expect([(await first).ok, (await second).ok]).toEqual([true, true]);
    expect(order).toEqual(["проверка effort", "ответ effort", "проверка title", "ответ title"]);
    expect(s.rec.spec).toMatchObject({ effort: "high", title: "Имя" });
  });

  // hostcore-sessions-8
  it("хозяин ключа отказал правке с режимом, заголовком и снятием ведомого: режим процесса, заголовок строки и запись прежние, ведомый жив", async () => {
    const mod: Module = { name: "own", spec: { backup: () => {} }, applied: (_s, keys) => void (keys.includes("backup") && (() => { throw new Refusal("nope", "хозяин отказал"); })()) };
    const st = keep(await stand({ modules: [mod] }));
    const opened = await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir, title: "Прежнее" }, pair: true }, PULT);
    expect(opened.result).toMatchObject({ callsign: CS, wing: "site-wing@laptop" });
    const s = st.kernel.sessions.get(CS)!;
    const before = structuredClone(s.rec.spec);
    const r = await st.request("session.update", { to: CS, patch: { mode: "plan", title: "Новое", wing: null, backup: true } }, PULT);
    expect(r).toMatchObject({ ok: false, error: "nope" });
    expect(st.sdk.last(CS)!.calls.map((c) => c.name)).not.toContain("setPermissionMode");
    expect(s.rec.spec).toEqual(before);
    expect(st.kernel.disk.records().find((x) => x.callsign === CS)!.spec).toEqual(before);
    expect(st.link.rows(CS).map((f) => (f.row as { title?: string }).title)).not.toContain("Новое");
    expect([st.kernel.sessions.has("site-wing@laptop"), st.proc("site-wing@laptop").alive]).toEqual([true, true]);
  });
});

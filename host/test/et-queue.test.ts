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
/** Кто просит перезапуск в этих эталонах: по нему строки запуска отличают перезапуск от запуска после остановки. */
const ASKER = "asker~yuri@example.com";
/** Перезапуски: новый процесс живой сессии по просьбе ядра стенда — строка launch с причиной asked без просившего. */
const restarts = (st: Stand) => logged(st, "launch").filter((l) => l.why === "asked" && l.by === ASKER);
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
/** Ход кончен, а его фоновый субагент жив: итог хода пришёл, «свободна» — нет (опыт w788 с процессом claude 2.1.353). */
const helped = async (st: Stand, ended = true) => {
  const p = st.proc(CS);
  await busy(st);
  p.background = p.helper = true;
  p.send({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "a1", task_type: "local_agent", description: "обзор" }], session_id: "s" });
  const { rec } = st.kernel.sessions.get(CS)!, seq = rec.seq ?? 0;
  if (ended) p.play("tool", (m) => m.type === "result");
  await until(() => rec.tasks?.length === 1 && (!ended || (rec.seq ?? 0) > seq), "субагент идёт");
  return p;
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
    await s.restart(ASKER);
    expect([s.state, proc.alive, st.proc(CS) !== proc, st.proc(CS).alive, st.clock.now() - t0]).toEqual(["idle", false, true, true, 0]);
    expect(st.holders.ops.map((o) => o.op)).toEqual(["spawn", "attach", "close_input", "spawn", "attach"]);
    expect(logged(st, "stop_late")).toEqual([]);
  });

  // чьё: факт — опыт w788 с процессом claude 2.1.353: прерывание снимает фоновых субагентов, если Host не объявил, что работы снимают по одной
  it("прерван ход с фоновым субагентом: ход кончен, субагент идёт дальше и снимается по номеру", async () => {
    const st = keep(await stand());
    const { s, q } = await st.open("site");
    await helped(st, false);
    expect((await st.request("session.call", { to: CS, method: "interrupt" }, PULT)).ok).toBe(true);
    await until(() => logged(st, "turn_stop").length === 1, "ход кончен");
    expect(s.rec.tasks).toMatchObject([{ id: "a1" }]);
    expect((await st.request("session.call", { to: CS, method: "taskStop", args: ["a1"] }, PULT)).ok).toBe(true);
    expect(q.calls.at(-1)).toMatchObject({ name: "stopTask", args: ["a1"] });
  });

  // чьё: факт — тот же опыт: у прерванного без идущего хода итога нет; число — остановка такой сессии 30 с по часам ядра и kill → 0
  it("стоп, когда ход кончен, а фоновый субагент жив: ввод закрыт сразу — без ожидания ступени, без kill и stop_late", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await helped(st);
    const t0 = st.clock.now();
    void st.request("session.stop", { to: CS }, PULT);
    await until(() => s.state === "stopped", "остановлена");
    expect([proc.alive, st.clock.now() - t0]).toEqual([false, 0]);
    expect(st.holders.ops.map((o) => o.op)).toEqual(["spawn", "attach", "close_input"]);
    expect(logged(st, "stop_late")).toEqual([]);
  });

  // hostcore-session-8
  it("стоп во время перезапуска: процесс снят, новый не поднят, сессия остановлена", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    proc.noClose = true;
    void s.restart(ASKER).catch(() => {});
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
    engine.start = (o: { callsign: string }) => {
      if (o.callsign === CS) throw new Error("движок отказал запуску");
      return start(o);
    };
    await st.kernel.start();
    const s = st.kernel.sessions.get(CS)!;
    expect([s.state, st.kernel.sessions.get("ok@laptop")!.state]).toEqual(["failed", "idle"]);
    expect(s.rec.error).toContain("второй сбой до готовности");
    expect(s.rec.error).toContain("движок отказал запуску");
    expect(st.holders.spawns.map((x) => x.id)).toEqual(["ok@laptop"]);
  });

  /** Сессия, чей движок по слову теста ломает поток шагов первого процесса. */
  async function torn(noKill: boolean) {
    const st = keep(await stand({ start: false })), engine = (st.kernel as any).engines.claude, start = engine.start.bind(engine);
    let tear = (_: Error) => {};
    const broken = new Promise<never>((_, no) => (tear = no));
    broken.catch(() => {});
    engine.start = (o: object) => {
      const wire = start(o), steps = wire.steps[Symbol.asyncIterator]();
      engine.start = start;
      return Object.assign(Object.create(wire), { steps: { [Symbol.asyncIterator]: () => ({ next: () => Promise.race([broken, steps.next()]) }) } });
    };
    await st.kernel.start();
    const { s, proc } = await st.open("site");
    proc.noKill = noKill;
    tear(new Error("строка процесса не разобрана"));
    await until(() => logged(st, "steps_failed").length === 1, "поток сломан");
    return { st, s };
  }
  // чьё: закрытый список веток — «держатель не принят, поток шагов сломан»: процесс снимает Host, поднимается один новый
  it("поток шагов сломался: процесс снят, новый поднят один, причина запуска — «снят Host»; сообщение, пришедшее при снятии, получает новый", async () => {
    const { st, s } = await torn(false);
    s.input("не потеряйся", { uuid: "u-torn" });
    await until(() => st.holders.spawns.length === 2 && st.proc(CS).inputs.length === 1, "сообщение у нового процесса");
    expect(logged(st, "launch").map((l) => l.why)).toEqual(["open", "dropped"]);
    expect(st.holders.spawns).toHaveLength(2);
  });
  // устав: «у всех операций должен быть лимит»
  it("поток шагов сломался, а процесс не вышел и после «убей»: через предел ступени failed с причиной, второго процесса нет", async () => {
    const { st, s } = await torn(true);
    await st.clock.due(30_000);
    await until(() => s.state === "failed", "failed");
    expect([s.rec.error, st.holders.spawns.length]).toEqual([expect.stringContaining("не вышел"), 1]);
  });
  // чьё: договор смены модели — предел у сути свой; процесс, писавший её, ушёл — предел уходит с ним
  it("процесс вышел, пока писал суть: предел сути ход нового процесса не прерывает", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    const brief = s.brief("запиши суть");
    await until(() => proc.inputs.length === 1, "просьба у процесса");
    await busy(st);
    expect(await brief).toBe(true);
    proc.exit(1);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "новый процесс");
    s.pause("move", false);
    await busy(st);
    st.clock.advance(120_000);
    await st.settle(CS);
    expect([st.proc(CS).interrupts, logged(st, "gist_late")]).toEqual([0, []]);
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
  it("правка, которой нужен новый процесс, посреди хода, подмена Host, конец хода: процесс тот же, перезапуска нет; ключ ждёт нового процесса в записи и строке сессии у обоих Host", async () => {
    const slow = (): Module => ({ name: "slow", spec: { tags: () => {} }, applied: async (_s, keys) => keys.filter((k) => k === "tags") });
    const first = keep(await stand({ modules: [slow()] }));
    const { s } = await first.open("site");
    await busy(first);
    expect((await first.request("session.update", { to: CS, patch: { tags: ["ui"] } }, PULT)).result).toEqual({ now: [], later: ["tags"] });
    expect([s.rec.after, s.rec.waits, row(first).later]).toEqual([undefined, ["tags"], ["tags"]]);
    const st = keep(await crashed(first, { modules: [slow()] }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "busy", "подключение застало ход");
    expect(st.link.of("machine.hello").at(-1)!.sessions).toMatchObject([{ callsign: CS, later: ["tags"] }]);
    endTurn(st);
    await until(() => again.state === "idle", "ход кончился");
    await st.proc(CS).settle();
    expect([st.holders.spawns.length, again.rec.waits, row(st).later]).toEqual([1, ["tags"], ["tags"]]);
  });

  // плитка «после хода»: ход кончился, пока Host менялся
  it("перезапуск попросили, ход кончился, пока Host менялся: новый Host видит «свободна» и перезапускает", async () => {
    const holders = new FakeHolders();
    const first = keep(await stand({ holders }));
    const { s } = await first.open("site");
    await busy(first);
    void s.restart(ASKER).catch(() => {});
    expect(s.rec.after?.restart).toBeDefined();
    await first.kernel.shutdown("подмена");
    endTurn(first);
    const st = keep(await stand({ holders, home: first.home }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => holders.spawns.length === 2 && again.state === "idle", "перезапуск у нового Host");
  });

  // п. 3 тикета: предел ожидания считается от времени постановки и переживает Host
  it("ход не кончился за 6 ч от постановки: перезапуск отменён строкой журнала, строка сессии ключ больше не называет", async () => {
    const first = keep(await stand());
    const { s } = await first.open("site");
    await busy(first);
    void s.restart(ASKER).catch(() => {});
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
  it("правка cwd, пока сессия подключается после подмены Host, и вторая подмена до готовности: ответ later [cwd], и после готовности процесс новый, в новой папке", async () => {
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
    await until(() => again.state === "idle", "готова");
    await until(() => holders.spawns.length === 2 && again.rec.cwd === dir && again.state === "idle", "перешла");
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
    await busy(st);
    void s.restart(ASKER).catch(() => {});
    await st.request("session.remove", { to: CS, after_turn: true }, PULT);
    expect(s.rec.after?.remove).toMatchObject({ by: PULT });
    // перезапуск просьбы убрать не стирает
    void s.restart(ASKER).catch(() => {});
    expect(s.rec.after?.remove).toBeDefined();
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
    const mod = (): Module => ({ name: "env", compose: () => ({ env: { TOOL_HOME: "/opt/tool" } }) });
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

  // чьё: дизайн «непрерываемый флот», секция «Обновление флота процесс не трогает» (слово владельца 11 дек.)
  it("новый Host собрал бы другой набор запуска и у него другая версия движка: процесс тот же, запусков нового 0, строка сессии называет, что ждёт; новый процесс ожидание стирает", async () => {
    const holders = new FakeHolders();
    const mod = (home: string): Module => ({ name: "env", compose: () => ({ env: { TOOL_HOME: home } }) });
    const first = keep(await stand({ holders, modules: [mod("/opt/tool-1")], sdkVersion: "0.3.320" }));
    const { s } = await first.open("site");
    const applied = s.rec.applied;
    await first.kernel.shutdown("подмена");
    const st = keep(await stand({ holders, home: first.home, modules: [mod("/opt/tool-2")], sdkVersion: "0.3.321" }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "idle" && again.launched === "attach" && !!again.rec.waits, "подключение");
    await st.proc(CS).settle();
    expect([holders.spawns.length, again.rec.after, again.rec.applied, again.rec.sdk, again.rec.waits]).toEqual([1, undefined, applied, "0.3.320", ["build", "sdk"]]);
    expect(logged(st, "launch").map((l) => l.start)).toEqual(["spawn", "attach"]);
    expect(row(st).later).toEqual(["build", "sdk"]);
    // новый процесс — по просьбе: он берёт набор и версию нового Host, ждать больше нечего
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    expect([holders.spawns.length, holders.spawns[1]!.env!.TOOL_HOME, again.rec.sdk, again.rec.waits, row(st).later]).toEqual([2, "/opt/tool-2", "0.3.321", undefined, undefined]);
  });

  // чьё: находка совета о проде 4 дек. — срок ожидания «свободна» после итога хода не должен сработать посреди следующего хода
  it("итог хода без «свободна», процесс сам взял следующее сообщение: перезапуск после хода ждёт конца нового хода, ввод посреди него не закрыт", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    void s.restart(ASKER).catch(() => {});
    s.input("следующее", { priority: "next", uuid: "u-next", from: PULT, words: "следующее" });
    await until(() => proc.inputs.length === 1, "сообщение в очереди процесса");
    proc.play("tool", (m) => m.type === "result");
    await until(() => st.clock.pending().includes(30_000), "итог хода принят: сессия ждёт «свободна»");
    proc.send({ type: "assistant", uuid: "a-next", user_message_uuids: [proc.inputs[0]!.uuid], message: { content: [] } });
    await until(() => !!s.rec.turn, "новый ход идёт");
    st.clock.advance(30_000);
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.restart && "restart"]).toEqual([1, true, "restart"]);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "перезапуск после конца нового хода");
  });

  // чьё: слово владельца 11 дек. — перезапуск после хода убил фоновых агентов сессии: «критикал баг»
  it("ход кончился, а фоновый агент ещё работает: перезапуск ждёт конца агента и ответа модели на его итог", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    proc.send({ type: "system", subtype: "task_started", task_id: "b1", description: "разбор", task_type: "local_agent", is_backgrounded: true });
    void s.restart(ASKER).catch(() => {});
    endTurn(st);
    await until(() => s.state === "idle", "ход кончился");
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.restart && "restart"]).toEqual([1, true, "restart"]);
    // агент кончил: процесс отдаёт его итог модели новым ходом — перезапуск ждёт и его
    proc.send({ type: "system", subtype: "task_notification", task_id: "b1", status: "completed", summary: "готово" });
    await busy(st);
    st.clock.advance(30_000);
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.restart && "restart"]).toEqual([1, true, "restart"]);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "перезапуск после ответа на итог агента");
    expect(restarts(st)).toHaveLength(1);
  });

  // чьё: закреплённая секция «Забытую сессию показывает число»: «ход кончен, фоновых работ нет» — мера читает это из истории флота
  it("фоновые работы сессии — в журнале: первая началась — строка «began», последняя кончила — «ended»; вторая работа рядом строк не добавляет", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    const started = (id: string) => proc.send({ type: "system", subtype: "task_started", task_id: id, description: "разбор", task_type: "local_agent", is_backgrounded: true });
    const done = (id: string) => proc.send({ type: "system", subtype: "task_notification", task_id: id, status: "completed", summary: "готово" });
    started("b1");
    started("b2");
    await until(() => s.rec.tasks?.length === 2, "две работы идут");
    done("b1");
    await until(() => s.rec.tasks?.length === 1, "первая кончила");
    expect(logged(st, "tasks").map((l) => [l.callsign, l.kind])).toEqual([[CS, "began"]]);
    done("b2");
    await until(() => !s.rec.tasks, "обе кончили");
    expect(logged(st, "tasks").map((l) => l.kind)).toEqual(["began", "ended"]);
  });

  // чьё: находки совета о выкладке на прод 11 дек. — три случая вокруг ступени ожидания ответа модели на итог фоновой работы
  it("«свободна» запоздала, агент кончил после итога хода: ступень после итога хода перезапуск не пускает — новый процесс после ответа модели", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    proc.send({ type: "system", subtype: "task_started", task_id: "b1", description: "разбор", task_type: "local_agent", is_backgrounded: true });
    void s.restart(ASKER).catch(() => {});
    proc.play("tool", (m) => m.type === "result");
    await until(() => st.clock.pending().includes(30_000), "итог хода принят: сессия ждёт «свободна»");
    st.clock.advance(20_000);
    proc.send({ type: "system", subtype: "task_notification", task_id: "b1", status: "completed", summary: "готово" });
    await until(() => !s.rec.tasks, "конец агента принят");
    // ступень после итога хода вышла, ступень ответа на итог агента ещё идёт
    st.clock.advance(10_000);
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.restart && "restart"]).toEqual([1, true, "restart"]);
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    await until(() => s.state === "idle", "«свободна» названа");
    await busy(st);
    st.clock.advance(60_000);
    await proc.settle();
    expect(st.holders.spawns).toHaveLength(1);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "новый процесс после ответа модели");
  });

  it("агент кончил внутри идущего хода: перезапуск сразу после конца хода, ступени ожидания нет", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    proc.send({ type: "system", subtype: "task_started", task_id: "b1", description: "разбор", task_type: "local_agent", is_backgrounded: true });
    void s.restart(ASKER).catch(() => {});
    proc.send({ type: "system", subtype: "task_notification", task_id: "b1", status: "completed", summary: "готово" });
    await until(() => !s.rec.tasks, "конец агента принят");
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "перезапуск без ожидания ступени");
  });

  // чьё: факт — pmx6r0757-w1109, дев-флот 23 дек.: человек нажал «сейчас», работу сняли, а новый процесс встал через 30 секунд
  // об агенте — проба на настоящем Claude Code 2.1.353 в коробке: о снятом он говорит модели новым ходом, о снятой команде молчит
  it("последней сняли команду: ждать нечего — перезапуск сразу; сняли агента или рядом кончила другая — сначала ответ модели", async () => {
    for (const other of [null, "команда рядом", "агент"]) {
      const st = keep(await stand());
      const { s, proc } = await st.open("site");
      await busy(st);
      const ids = other === "команда рядом" ? ["b0", "b1"] : ["b1"], end = (id: string, status: string) => proc.send({ type: "system", subtype: "task_notification", task_id: id, status, summary: "" });
      for (const id of ids) proc.send({ type: "system", subtype: "task_started", task_id: id, description: "разбор", is_backgrounded: true, ...(other === "агент" ? { task_type: "local_agent" } : {}) });
      void s.restart(ASKER).catch(() => {});
      endTurn(st);
      await until(() => s.state === "idle", "ход кончился");
      if (ids.length > 1) end("b0", "completed");
      end("b1", "stopped");
      await until(() => !s.rec.tasks, "работ нет");
      if (other) {
        await proc.settle();
        expect([st.holders.spawns.length, s.rec.after?.restart && "restart"]).toEqual([1, "restart"]);
        await busy(st);
        endTurn(st);
      }
      await until(() => st.holders.spawns.length === 2 && s.state === "idle", "новый процесс");
    }
  });

  // чьё: замечание совета о сборке прода 100 (11 дек.) — ступень ответа на итог работы срабатывала «как есть» посреди хода, который
  // процесс начал сам и не назвал «свободна» между ходами
  it("ход с итога работы без «свободна» между ходами: перезапуск ждёт конца этого хода, посреди него новых процессов 0", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    proc.send({ type: "system", subtype: "task_started", task_id: "b1", description: "разбор", task_type: "local_agent", is_backgrounded: true });
    void s.restart(ASKER).catch(() => {});
    proc.play("tool", (m) => m.type === "result");
    await until(() => st.clock.pending().includes(30_000), "итог хода принят: сессия ждёт «свободна»");
    proc.send({ type: "system", subtype: "task_notification", task_id: "b1", status: "completed", summary: "готово" });
    await until(() => !s.rec.tasks, "конец агента принят");
    // процесс взял итог агента сам: модель отвечает, состояние он не называл
    proc.play("tool", (m) => m.type === "assistant");
    await proc.settle();
    st.clock.advance(60_000);
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.restart && "restart"]).toEqual([1, true, "restart"]);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "новый процесс после конца хода");
    expect(restarts(st)).toHaveLength(1);
  });

  it("«снять и поднять» у процесса, который ещё не готов: тот, кто ждал запуск, получает исход нового — не «сессию остановили»", async () => {
    const st = keep(await stand());
    const { s } = await st.open("site");
    await st.request("session.stop", { to: CS }, PULT);
    st.holders.failInitNext = 1;
    const started = st.request("session.start", { to: CS }, PULT);
    await until(() => s.state === "starting" && st.holders.spawns.length === 2 && st.proc(CS).initializes === 1, "процесс есть, но не готов");
    void s.renew(PULT).catch(() => {});
    expect(await started).toMatchObject({ ok: true });
    expect([s.state, st.holders.spawns.length]).toEqual(["idle", 3]);
  });

  // чьё: закреплённая секция «Перезапуск — просьба, и она ждёт тишины»: «ход кончен и фоновых работ нет»; 4 дек. перезапуск
  // снял фоновые команды четырёх кодеров
  it("просьба о перезапуске при идущей фоновой команде: новых процессов 0 до её конца, затем один", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    proc.send({ type: "system", subtype: "task_started", task_id: "c1", description: "обучение", task_type: "local_bash", is_backgrounded: true });
    void s.restart(ASKER).catch(() => {});
    endTurn(st);
    await until(() => s.state === "idle", "ход кончился");
    await proc.settle();
    st.clock.advance(60_000);
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after?.restart && "restart", s.rec.tasks?.map((t) => t.id)]).toEqual([1, true, "restart", ["c1"]]);
    proc.send({ type: "system", subtype: "task_notification", task_id: "c1", status: "completed", summary: "готово" });
    await until(() => !s.rec.tasks, "конец команды принят");
    // модель на итог команды не ответила за ступень: просьба срабатывает
    st.clock.advance(30_000);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "перезапуск");
    expect(restarts(st)).toHaveLength(1);
  });

  // чьё: дизайн «непрерываемый флот», секция «Смена настроек не перезапускает» (слово владельца 11 дек.)
  it("хозяин ключа отвечает, что правка ждёт нового процесса: у свободной и у занятой сессии новых процессов 0, строка сессии называет ключ; остановка и запуск ожидание стирают", async () => {
    const mod: Module = { name: "own", spec: { tags: () => {} }, applied: (_s, keys) => keys.filter((key) => key === "tags") };
    const st = keep(await stand({ modules: [mod] }));
    const { s, proc } = await st.open("site");
    expect(await st.request("session.update", { to: CS, patch: { tags: ["ui"] } }, PULT)).toMatchObject({ ok: true, result: { now: [], later: ["tags"] } });
    await busy(st);
    expect(await st.request("session.update", { to: CS, patch: { tags: [] } }, PULT)).toMatchObject({ ok: true, result: { now: [], later: ["tags"] } });
    endTurn(st);
    await until(() => s.state === "idle", "ход кончился");
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.after, s.rec.waits, row(st).later]).toEqual([1, true, undefined, ["tags"], ["tags"]]);
    expect(logged(st, "launch")).toHaveLength(1);
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    expect([st.holders.spawns.length, s.rec.waits, row(st).later]).toEqual([2, undefined, undefined]);
  });

  // чьё: стоп совета о выкладке на прод 11 дек. — просьба о перезапуске во время сборки первого запуска оставляла открытие без ответа
  it("перезапуск попросили, пока запуск собирается: запуск отвечает, процесс один, перезапуска нет", async () => {
    let on = false, asked = 0;
    // части запуска собираются — модуль в этот миг просит перезапуск: новый запуск продолжает обещание прежнего
    const mod: Module = { name: "own", compose: async (s) => (on && !asked++ && (await new Promise<void>((r) => setImmediate(r)), void st.kernel.sessions.get(s.callsign)!.restart(ASKER).catch(() => {})), {}) };
    let st!: Stand;
    st = keep(await stand({ modules: [mod] }));
    const { s } = await st.open("site");
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    await until(() => s.state === "stopped", "остановлена");
    on = true;
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await until(() => s.state === "idle", "запущена");
    expect([asked > 0, st.holders.spawns.length, restarts(st).length]).toEqual([true, 2, 0]);
  });

});

// чьё: дизайн «непрерываемый флот», секция «Перезапуск — просьба, и она ждёт тишины» (слово владельца 11 дек.)
describe("перезапуск — просьба по имени", () => {
  const AGENT = { type: "system", subtype: "task_started", task_id: "b1", description: "разбор", task_type: "local_agent", is_backgrounded: true };
  const DONE = { type: "system", subtype: "task_notification", task_id: "b1", status: "completed", summary: "готово" };
  const ask = (st: Stand, from: string) => st.request("session.call", { to: CS, method: "restart" }, from);

  it("сессия просит себе перезапуск при фоновом агенте, вторая просьба — та же: агент кончил, модель ответила — один новый процесс с причиной и просившим", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    proc.send(AGENT);
    expect(await ask(st, CS)).toMatchObject({ ok: true, result: {} });
    expect(await ask(st, PULT)).toMatchObject({ ok: true });
    expect([s.rec.after, row(st).later]).toMatchObject([{ restart: { by: CS } }, ["restart"]]);
    endTurn(st);
    await until(() => s.state === "idle", "ход кончился");
    await proc.settle();
    expect([st.holders.spawns.length, proc.alive, s.rec.tasks?.map((t) => t.id)]).toEqual([1, true, ["b1"]]);
    proc.send(DONE);
    await busy(st);
    endTurn(st);
    await until(() => st.holders.spawns.length === 2 && s.state === "idle", "новый процесс после ответа на итог агента");
    expect(logged(st, "launch").slice(1).map((l) => [l.start, l.why, l.by])).toEqual([["resume", "asked", CS]]);
    expect([s.rec.after, s.rec.tasks, row(st).later]).toEqual([undefined, undefined, undefined]);
  });

  it("просьба и подмена Host, пока агент работает: у нового Host до конца агента новых процессов 0; агент кончил — перезапуск один", async () => {
    const holders = new FakeHolders();
    const first = keep(await stand({ holders }));
    const { proc } = await first.open("site");
    await busy(first);
    proc.send(AGENT);
    expect((await ask(first, PULT)).ok).toBe(true);
    endTurn(first);
    await until(() => first.kernel.sessions.get(CS)!.state === "idle", "ход кончился");
    await proc.settle();
    await first.kernel.shutdown("подмена");
    const st = keep(await stand({ holders, home: first.home }));
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle" && s.launched === "attach", "подключение");
    await st.proc(CS).settle();
    expect([holders.spawns.length, s.rec.after?.restart && "restart", s.rec.tasks?.map((t) => t.id), row(st).later]).toEqual([1, "restart", ["b1"], ["restart"]]);
    st.proc(CS).send(DONE);
    // модель на итог агента не ответила за ступень: просьба срабатывает
    await until(() => !s.rec.tasks, "конец агента принят");
    st.clock.advance(30_000);
    await until(() => holders.spawns.length === 2 && s.state === "idle", "перезапуск после конца агента");
    // журнал машины один на оба Host: открытие, подключение, один перезапуск по просьбе
    expect(logged(st, "launch").map((l) => [l.start, l.why])).toEqual([["spawn", "open"], ["attach", "attach"], ["resume", "asked"]]);
    expect(logged(st, "launch").at(-1)!.by).toBe(PULT);
  });
});

// чьё: замечание совета о сборке прода 100 (11 дек.) — счёт фоновых работ после подмены Host мог держать перезапуск до предела 6 ч
describe("счёт фоновых работ и подмена Host", () => {
  const AGENT = { type: "system", subtype: "task_started", task_id: "b1", description: "разбор", task_type: "local_agent", is_backgrounded: true };
  const DONE = { type: "system", subtype: "task_notification", task_id: "b1", status: "completed", summary: "готово" };
  /** Сессия с фоновым агентом и просьбой о перезапуске; ход кончен, Host остановлен. */
  const left = async () => {
    const holders = new FakeHolders();
    const first = keep(await stand({ holders }));
    const { s, proc } = await first.open("site");
    await busy(first);
    proc.send(AGENT);
    void s.restart(ASKER).catch(() => {});
    endTurn(first);
    await until(() => s.state === "idle", "ход кончился");
    await proc.settle();
    await first.kernel.shutdown("подмена");
    return { holders, first, proc };
  };

  it("работа кончилась без Host: новый Host узнаёт о её конце от держателя — перезапуск идёт после ступени, а не через 6 ч", async () => {
    const { holders, first, proc } = await left();
    proc.send(DONE);
    const st = keep(await stand({ holders, home: first.home }));
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.launched === "attach" && !s.rec.tasks, "подключение: конец агента принят");
    expect([holders.spawns.length, s.rec.after?.restart && "restart"]).toEqual([1, "restart"]);
    st.clock.advance(30_000);
    await until(() => holders.spawns.length === 2 && s.state === "idle", "перезапуск после конца агента");
    expect(restarts(st)).toHaveLength(1);
  });

  // чьё: код — то же без подмены Host: «агент кончил внутри идущего хода: перезапуск сразу после конца хода»
  it("Host сменился посреди хода, агент кончил внутри этого хода: перезапуск сразу после его конца, ступени ожидания нет", async () => {
    const holders = new FakeHolders();
    const first = keep(await stand({ holders }));
    const { s: was, proc } = await first.open("site");
    was.input("привет", { uuid: "u-1", from: PULT });
    await first.settle(CS);
    proc.send({ type: "user", uuid: "u-1", session_id: "s", message: { role: "user", content: "привет" } });
    await busy(first);
    proc.send(AGENT);
    void was.restart(ASKER).catch(() => {});
    await until(() => !!was.rec.turn && was.rec.tasks?.length === 1 && !!was.rec.after?.restart, "ход идёт, агент работает, перезапуск ждёт");
    await proc.settle();
    await first.kernel.shutdown("подмена");
    const st = keep(await stand({ holders, home: first.home }));
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "busy" && s.launched === "attach", "подключение застало ход");
    proc.send(DONE);
    await until(() => !s.rec.tasks, "конец агента принят");
    endTurn(st);
    await until(() => holders.spawns.length === 2 && s.state === "idle", "перезапуск без ожидания ступени");
  });

  it("процесс ушёл без Host: счёт работ прежнего процесса новому не достаётся — просьба не ждёт работ, которых нет", async () => {
    const { holders, first } = await left();
    await holders.reboot();
    const st = keep(await stand({ holders, home: first.home }));
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle" && !s.rec.after, "поднята при старте, просьба исполнена");
    expect(s.rec.tasks).toBeUndefined();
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
    await again.restart(ASKER);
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
  const whys = (st: Stand) => logged(st, "launch").map((l) => [l.start, l.why, ...(l.by ? [l.by] : [])]);

  it("открыта, попросили запустить — с тем, кто просил; правка настроек нового процесса не даёт, другая папка — даёт, с тем, кто просил; отдельной строки о перезапуске нет", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }, PULT)).ok).toBe(true);
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle", "открыта");
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    expect((await st.request("session.update", { to: CS, patch: { fast: true, title: "Шапка" } }, PULT)).ok).toBe(true);
    expect(whys(st)).toEqual([["spawn", "open", PULT], ["resume", "asked", PULT]]);
    const dir = join(st.dir, "other");
    mkdirSync(dir);
    expect((await st.request("session.update", { to: CS, patch: { cwd: dir } }, PULT)).ok).toBe(true);
    expect(whys(st)).toEqual([["spawn", "open", PULT], ["resume", "asked", PULT], ["resume", "asked", PULT]]);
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

  it("новый Host: живой процесс — attach, нового процесса нет и при другом наборе запуска; процесса нет — boot", async () => {
    const mod = (home: string): Module => ({ name: "env", compose: () => ({ env: { TOOL_HOME: home } }) });
    const first = keep(await stand({ modules: [mod("/opt/tool-1")] }));
    await first.open("site");
    const second = keep(await crashed(first, { modules: [mod("/opt/tool-2")] }));
    const s = second.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle" && !!s.rec.waits, "подключение");
    expect([second.holders.spawns.length, whys(second).slice(-1)]).toEqual([1, [["attach", "attach"]]]);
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
  it("хозяин ключа отказал правке с режимом и заголовком: режим процесса, заголовок строки и запись прежние", async () => {
    const mod: Module = { name: "own", spec: { tags: () => {} }, applied: (_s, keys) => void (keys.includes("tags") && (() => { throw new Refusal("changed", "хозяин отказал"); })()) };
    const st = keep(await stand({ modules: [mod] }));
    const opened = await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir, title: "Прежнее" } }, PULT);
    expect(opened.result).toMatchObject({ callsign: CS });
    const s = st.kernel.sessions.get(CS)!;
    const before = structuredClone(s.rec.spec);
    const r = await st.request("session.update", { to: CS, patch: { mode: "plan", title: "Новое", tags: ["ui"] } }, PULT);
    expect(r).toMatchObject({ ok: false, error: "changed" });
    expect(st.sdk.last(CS)!.calls.map((c) => c.name)).not.toContain("setPermissionMode");
    expect(s.rec.spec).toEqual(before);
    expect(st.kernel.disk.records().find((x) => x.callsign === CS)!.spec).toEqual(before);
    expect(st.link.rows(CS).map((f) => (f.row as { title?: string }).title)).not.toContain("Новое");
  });
});

// чьё: решение code-trim 22 дек. — страница должна отличать сессию, которая ждёт свой прогон, от стоящей
describe("фоновая работа в строке сессии", () => {
  const started = (id: string) => ({ type: "system", subtype: "task_started", task_id: id, description: "прогон", task_type: "local_bash", is_backgrounded: true });
  const done = (id: string) => ({ type: "system", subtype: "task_notification", task_id: id, status: "completed", summary: "готово" });
  const marks = (st: Stand, from = 0) => st.link.rows(CS).slice(from).map((f) => [(f.row as any).state, (f.row as any).background]);

  // чьё: факт прода 22 дек. — тысяча команд в час внутри ходов: строка на каждой была бы пустым потоком
  it("команды внутри хода строк не шлют: о ходе говорит состояние", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    const sent = st.link.rows(CS).length;
    for (const id of ["c1", "c2", "c3"]) {
      proc.send(started(id));
      await until(() => s.rec.tasks?.length === 1, `${id} идёт`);
      proc.send(done(id));
      await until(() => !s.rec.tasks, `${id} кончила`);
    }
    expect(marks(st, sent)).toEqual([]);
    endTurn(st);
    await until(() => s.state === "idle", "ход кончился");
    expect(row(st).background).toBeUndefined();
  });

  it("ход кончен, две работы идут — признак приходит со строкой конца хода и уходит одним кадром, когда кончила последняя", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    proc.send(started("b1")), proc.send(started("b2"));
    await until(() => s.rec.tasks?.length === 2, "две работы идут");
    const sent = st.link.rows(CS).length;
    endTurn(st);
    await until(() => row(st).background === true, "признак в строке");
    const waiting = st.link.rows(CS).length;
    expect(marks(st, sent).filter(([state]) => state === "idle")).toEqual([["idle", true]]);
    proc.send(done("b1"));
    await until(() => s.rec.tasks?.length === 1, "первая кончила");
    expect(marks(st, waiting)).toEqual([]);
    proc.send(done("b2"));
    await until(() => !s.rec.tasks, "обе кончили");
    expect(marks(st, waiting)).toEqual([["idle", undefined]]);
  });

  it("подмена Host: новый Host называет работу, которая идёт у держателя, и снимает признак с её концом", async () => {
    const holders = new FakeHolders(), first = keep(await stand({ holders }));
    const { proc } = await first.open("site");
    await busy(first);
    proc.send(started("b1"));
    endTurn(first);
    await until(() => row(first).background === true, "признак у прежнего Host");
    await first.kernel.shutdown("подмена");
    const st = keep(await stand({ holders, home: first.home })), s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle" && s.launched === "attach", "подключение");
    await until(() => row(st).background === true, "признак у нового Host");
    st.proc(CS).send(done("b1"));
    await until(() => row(st).background === undefined, "признак снят");
  });

  it("процесс умер вместе со своей работой — признака нет", async () => {
    const st = keep(await stand());
    const { s, proc } = await st.open("site");
    await busy(st);
    proc.send(started("b1"));
    endTurn(st);
    await until(() => row(st).background === true, "признак в строке");
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    await until(() => s.state === "stopped", "остановлена");
    expect(row(st)).not.toHaveProperty("background");
  });
});

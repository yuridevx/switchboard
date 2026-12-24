// Эталоны «у разговора один процесс»: связь Host с держателем оборвалась, а процесс жив — Host подключается к нему снова, как после смены
// Host; новый процесс встаёт только после выхода прежнего.
// чьё: факт — прод, hz-ex44-2, 22 дек. 2026: держатель закрыл соединение, Host поднял второй процесс, четыре секунды двое вели один разговор.
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { FakeHolders, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const whys = () => st!.journal().filter((l) => l.msg === "launch").map((l) => l.why);
const logged = (msg: string) => st!.journal().filter((l) => l.msg === msg);
const session = () => st!.kernel.sessions.get(CS)!;
const running = { type: "system", subtype: "session_state_changed", state: "running" };
/** Держатель закрыл соединение; процесс у него жив. */
const cutLink = (p: { sock: { destroy(): void } | null }) => p.sock!.destroy();
/** Подключений Host к держателю — не меньше n. */
const attached = (n: number) => until(() => st!.holders.ops.filter((o) => o.op === "attach").length >= n, `подключение ${n}`);

describe("связь с живым держателем оборвалась", () => {
  it("посреди хода: процесс прежний, ход, работа и вопрос человеку целы, сказанное без связи пришло один раз, ввод уходит ему же", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    await st.request("message", { to: CS, text: "задача" }, PULT);
    await until(() => proc.inputs.length === 1, "сообщение у процесса");
    proc.send(running);
    proc.play("tool", (m) => m.type === "assistant", { uuid: "11111111-1111-4111-8111-111111111111", user_message_uuids: [proc.inputs[0]!.uuid] });
    proc.send({ type: "system", subtype: "task_started", task_id: "bg-1", description: "фон" });
    const asked = proc.ask("AskUserQuestion", { questions: [{ question: "Дальше?", options: [{ label: "Да" }, { label: "Нет" }] }] }, "q-1");
    await until(() => s.state === "waiting" || st!.link.rows(CS).some((r) => (r.row as any).ask), "вопрос у человека");
    const turn = s.rec.turn, tasks = s.rec.tasks;
    expect(tasks).toHaveLength(1);

    cutLink(proc);
    await until(() => proc.sock === null, "связи нет");
    proc.play("tool", (m) => m.type === "assistant", { uuid: "22222222-2222-4222-8222-222222222222" });
    await attached(2);
    await until(() => logged("launch").length === 2 && s.state !== "starting", "подключение готово");

    expect([st.holders.spawns.length, whys(), proc.alive]).toEqual([1, ["open", "attach"], true]);
    expect([s.rec.turn, s.rec.tasks]).toEqual([turn, tasks]);
    const asks = () => (st!.link.rows(CS).at(-1)!.row as any).ask;
    await until(asks, "вопрос снова у человека");
    expect(await st.request("answer", { to: CS, ask: "q-1", answer: "Да" }, PULT)).toMatchObject({ ok: true });
    expect(await asked).toMatchObject({ behavior: "allow" });
    proc.play("tool", (m) => m.type === "result", {});
    proc.send({ ...running, state: "idle" });
    await until(() => st!.talk().some((r) => r.kind === "end"), "ход кончился");
    expect(st.talk().map((r) => r.kind)).toEqual(["in", "out", "out", "mark", "out", "end"]);
    await st.request("message", { to: CS, text: "ещё" }, PULT);
    await until(() => proc.inputs.length === 2, "следующее сообщение у того же процесса");
  });

  it("держателя больше нет: подключаться не к кому — один новый процесс, прежний ход и его работы кончились", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    await st.request("message", { to: CS, text: "задача" }, PULT);
    await until(() => proc.inputs.length === 1, "сообщение у процесса");
    proc.send(running);
    proc.play("tool", (m) => m.type === "assistant", { user_message_uuids: [proc.inputs[0]!.uuid] });
    await until(() => s.state === "busy" && !!s.rec.turn, "ход идёт");
    await proc.close();
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "новый процесс готов");
    expect([whys(), s.rec.turn, s.rec.tasks]).toEqual([["open", "attach", "died"], undefined, undefined]);
  });

  // чьё: находка совета prod67 (Opus), тикет pmx6r0757-w934 — 47 подключений за две секунды
  it("связь рвётся сразу после каждого подключения: второй обрыв подряд ведёт в обычную ветку — прежний процесс снят, новый один", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    for (let n = 1; proc.alive && n < 20; n++) {
      // подключение готово — и связь рвётся снова; больше не подключились — процесс снят
      await until(() => !proc.alive || (logged("launch").length === n && s.state === "idle"), `запуск ${n}`);
      if (proc.alive) cutLink(proc);
    }
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "новый процесс готов");
    expect([whys(), proc.alive, st.holders.spawns.length]).toEqual([["open", "attach", "dropped"], false, 2]);
  });

  it("между обрывами процесс говорил — счёт начат заново: процесс прежний", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    for (let n = 1; n <= 4; n++) {
      cutLink(proc);
      await attached(n + 1);
      await until(() => logged("launch").length === n + 1 && s.state !== "starting", "подключение готово");
      proc.send(running);
      await until(() => s.state === "busy", "процесс говорит");
      proc.send({ ...running, state: "idle" });
      await until(() => s.state === "idle", "свободен");
    }
    expect([st.holders.spawns.length, proc.alive, new Set(whys().slice(1))]).toEqual([1, true, new Set(["attach"])]);
  });

  it("держатель не принят (подтверждённое им Host не помнит): новый процесс — только после выхода прежнего", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    await proc.settle();
    const alive: boolean[] = [];
    const spawn = st.holders.spawn.bind(st.holders);
    st.holders.spawn = (x) => (alive.push(proc.alive), spawn(x));
    proc.wire.acked = proc.wire.last = proc.wire.last + 5;
    cutLink(proc);
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "новый процесс готов");
    expect([alive, whys()]).toEqual([[false], ["open", "attach", "dropped"]]);
  });

  it("прежний процесс не снять: второго рядом нет, сессия стоит с причиной; запуск по просьбе снова начинает с прежнего", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    await proc.settle();
    proc.noKill = true;
    proc.wire.acked = proc.wire.last = proc.wire.last + 5;
    cutLink(proc);
    await until(() => logged("orphan_kill").length === 1, "прежний снимается");
    await st.clock.due(30_000);
    await until(() => s.state === "failed", "сессия стоит");
    expect([st.holders.spawns.length, proc.alive]).toEqual([1, true]);
    expect(s.rec.error).toContain("прежний процесс не снят");
    proc.noKill = false;
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect([proc.alive, st.holders.spawns.length, s.state]).toEqual([false, 2, "idle"]);
  });
});

describe("процесс жив, а записи о нём на диске нет", () => {
  // чьё: тикет pmx6r0757-w1145 — смена Host молча поднимала рядом с живым второй процесс
  it("новый Host второго рядом не ставит: сессия стоит с причиной; процесса не стало — встаёт по просьбе", async () => {
    const holders = new FakeHolders(), spawn = holders.spawn.bind(holders);
    let asked = 0, alive = true;
    holders.spawn = (x) => (asked++, alive ? Promise.reject(Object.assign(new Error("держатель вышел с кодом 1: hold: locked"), { word: "locked" })) : spawn(x));
    st = await stand({ holders, sessions: [{ callsign: CS }] });
    await until(() => session().state === "failed", "сессия стоит");
    expect([asked, session().rec.error]).toEqual([1, expect.stringContaining("процесс этой сессии жив, а записи о нём нет")]);
    alive = false;
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect([session().state, holders.spawns.length]).toEqual(["idle", 1]);
  });
});

describe("процесс прежнего харнеса при старте Host", () => {
  // чьё: приёмка w818, 23 дек. — проба: прежний не снялся, запуск по просьбе поднимал второй рядом с живым
  it("не снять: второго рядом нет ни при старте, ни по просьбе; снялся — новый встаёт", async () => {
    const holders = new FakeHolders();
    const old = await holders.addProcess(CS);
    Object.assign(old, { program: { name: "agy", version: "1.6.1" }, noKill: true });
    st = await stand({ holders, sessions: [{ callsign: CS }], start: false });
    const starting = st.kernel.start();
    for (let n = 1; n <= 2; n++) {
      await until(() => logged("orphan_kill").length === n, `снятие ${n}`);
      await st.clock.due(30_000);
    }
    await starting;
    expect([session().state, holders.spawns.length, old.alive]).toEqual(["failed", 0, true]);
    old.noKill = false;
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect([session().state, holders.spawns.length, old.alive]).toEqual(["idle", 1, false]);
  });
});

describe("связь с живым держателем оборвалась у agy и Codex", () => {
  const fleet = async (keys: unknown[], models: unknown[]) => {
    st = await stand({ home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model()] });
    st.services.handlers["keys.list"] = () => ({ keys });
    st.services.handlers["keys.models"] = () => ({ models });
  };
  const ended = async () => {
    await until(() => st!.talk().some((r) => r.kind === "end") && session().state === "idle", "ход кончился");
    expect(st!.talk().map((r) => r.kind)).toEqual(["in", "out", "tool", "out", "end"]);
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "done", text: "сделано" });
    expect(whys()).toEqual(["open", "attach"]);
  };
  const again = () => until(() => logged("launch").length === 2 && session().state === "busy", "подключение посреди хода");

  it("agy: ход не кончается ошибкой — его ведёт то же подключённое снова", async () => {
    await fleet([{ name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" }], [{ id: "gemini-4-neon-high", window: 1_000_000 }]);
    await st!.open("site", { key: "gemini", model: "gemini-4-neon-high" });
    const agy = st!.agy(CS);
    await st!.request("message", { to: CS, text: "запусти echo" }, PULT);
    await until(() => agy.prompts.length === 1, "ход у agy");
    agy.say("запускаю");
    agy.call("t1", "run_command", "execute", { CommandLine: "echo 1" });
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись вызова");
    cutLink(agy);
    await again();
    agy.result("t1", "1");
    agy.say("сделано");
    agy.end("end_turn");
    await ended();
  });

  it("Codex: ход не кончается ошибкой — его ведёт то же подключённое снова", async () => {
    await fleet([{ name: "chatgpt/c1@example.com", protocol: "chatgpt", at: 1, tail: "tail" }], [{ id: "gpt-5.5", window: 258_400, efforts: ["low"] }]);
    await st!.open("site", { key: "chatgpt", model: "gpt-5.5" });
    const cx = st!.codex(CS);
    await st!.request("message", { to: CS, text: "запусти echo" }, PULT);
    await until(() => cx.turns.length === 1, "ход у Codex");
    cx.say("запускаю");
    cx.run("c1", "echo 1");
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись вызова");
    cutLink(cx);
    await again();
    cx.ran("c1", "echo 1", "1\n");
    cx.say("сделано");
    cx.end();
    await ended();
  });
});

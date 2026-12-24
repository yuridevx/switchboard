// План тестов v2, ядро Host: ожидаемые ветки запуска, сбоя процесса, обрыва связи и остановки, которых не держал ни один тест.
// Источник свойств — закрытый список веток восстановления и «система ловит» из устава; «чьё: код» помечено у теста.
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Ready, Refusal, machineDirs, UNDELIVERED } from "@sb/protocol";
import { afterEach, describe, expect, it } from "vitest";
import type { Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { FakeHolders, serialOf, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const PULT = "pult~yuri@example.com";
const CS = "site@laptop";
const logged = (msg: string) => st!.journal().filter((l) => l.msg === msg);

describe("план v2: запуск Host", () => {
  // устав: «После перезапуска Host модуль поднимает своё из хранилища»
  it("держателей нет: живая сессия поднята resume тем же разговором, остановленная остаётся остановленной", async () => {
    st = await stand({ sessions: [{ callsign: CS }, { callsign: "old@laptop", stopped: true }] });
    const site = st.kernel.sessions.get(CS)!;
    await until(() => site.state === "idle", "site idle");
    expect((st.sdk.last(CS)!.options as any).resume).toBe("sid-" + CS);
    expect(st.holders.spawns.map((s) => s.id)).toEqual([CS]);
    expect(st.kernel.sessions.get("old@laptop")!.state).toBe("stopped");
    expect(logged("ready")).toHaveLength(1);
  });

  // чьё: дизайн «непрерываемый флот» — другая версия движка у Host при прежней у процесса — знак, а не перезапуск
  it("версия SDK сменилась: процесс подхвачен и остаётся; в записи — прежняя версия и что ждёт нового процесса", async () => {
    const holders = new FakeHolders();
    const first = await stand({ holders, sdkVersion: "0.3.320" });
    await first.open("site");
    await first.kernel.shutdown("подмена");
    st = await stand({ holders, home: first.home, sdkVersion: "0.3.321" });
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "idle" && !!again.rec.waits, "подключение");
    expect(holders.ops.filter((o) => o.op === "attach").length).toBeGreaterThan(0);
    expect([holders.spawns.length, again.rec.sdk, again.rec.waits]).toEqual([1, "0.3.320", ["sdk"]]);
  });

  // устав: «система ловит» — останавливает и пишет в журнал с причиной
  it("процесс у держателя без сессии убит, в журнале orphan_kill с номером сессии из записи о процессе", async () => {
    const holders = new FakeHolders();
    const ghost = await holders.addProcess("ghost@laptop");
    // в базе есть своя сессия: пустая база при живых процессах — отказ старта, а не снятие (эталон 4 хранилища)
    st = await stand({ holders, sessions: [{ callsign: "own@laptop", stopped: true }] });
    expect(ghost.alive).toBe(false);
    expect(logged("orphan_kill")[0]).toMatchObject({ serial: serialOf("ghost@laptop") });
    expect(String(logged("orphan_kill")[0]!.why)).toContain(String(ghost.pid));
  });

  // чьё: факт выкладки 15 нояб. — сессия без провайдера в документе упала при подмене Host, а её прежний процесс остался у держателя
  it("сессия не поднялась на процессе, пережившем подмену Host: процесс снят, сессия failed с причиной; запуск начинает с разговора", async () => {
    const holders = new FakeHolders();
    const old = await holders.addProcess(CS);
    const refuse: Module = { name: "host-accounts", compose: () => { throw new Refusal("key_required", "не назван провайдер"); } };
    st = await stand({ holders, modules: [refuse], sessions: [{ callsign: CS }] });
    const s = st.kernel.sessions.get(CS)!;
    expect(s.state).toBe("failed");
    expect(old.alive).toBe(false);
    expect(logged("orphan_kill")[0]).toMatchObject({ callsign: CS });
    refuse.compose = () => ({});
    expect(await st.request("session.start", { to: CS })).toMatchObject({ ok: true });
    await until(() => s.state === "idle", "сессия поднята заново");
    expect(holders.procs.get(CS)!.pid).not.toBe(old.pid);
  });

  // чьё: слово владельца, дизайн «непрерываемый флот»: «Сессия со сбоем сама не поднимается: поднимает человек или сессия. Автоподъёма нет»
  it("сессия со сбоем после старта Host остаётся со сбоем и причиной: процесс не запущен; start по просьбе её поднимает", async () => {
    st = await stand({ sessions: [{ callsign: CS, state: "failed", error: "второй сбой до готовности" }, { callsign: "near@laptop" }] });
    const s = st.kernel.sessions.get(CS)!;
    await until(() => st!.kernel.sessions.get("near@laptop")!.state === "idle", "соседняя поднята");
    expect(s.state).toBe("failed");
    expect(s.rec.error).toBe("второй сбой до готовности");
    expect(st.holders.spawns.map((p) => p.id)).toEqual(["near@laptop"]);
    expect(logged("launch").map((l) => l.callsign)).toEqual(["near@laptop"]);
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await until(() => s.state === "idle", "поднята по просьбе");
    expect(logged("launch").at(-1)).toMatchObject({ callsign: CS, why: "asked" });
  });

  it("start модуля бросил — Host не стартует: check_failed с именем модуля, соединения с флотом нет", async () => {
    const bad: Module = { name: "bad", start() { throw new Error("порт занят"); } };
    // стенд, который сбоя не ждёт, падает сам и называет причину
    await expect(stand({ modules: [bad] })).rejects.toThrow("Host не встал — bad: порт занят");
    st = await stand({ modules: [bad], refused: true });
    expect(st.error).toBeDefined();
    expect(st.journal().filter((l) => l.word === "check_failed").some((l) => String(l.why).includes("bad") && String(l.why).includes("порт занят"))).toBe(true);
    expect(st.link.state).toBe("closed");
    expect(st.said).toEqual([]);
  });

  // чьё: дизайн «Host и Keeper», блок «„Готов“ говорит сама часть» (совет согласен) — «готов» о самой машине, без связи с облаком
  it("«готов»: одна строка договора с номером сборки и pid — после старта модулей, до соединения с флотом и запуска сессий", async () => {
    let started = false;
    const slow: Module = { name: "slow", async start() { await Promise.resolve(); started = true; } };
    const seen: boolean[] = [];
    const watch: Module = { name: "watch", start() { seen.push(started); } };
    st = await stand({ modules: [slow, watch], sessions: [{ callsign: CS }] });
    expect(seen).toEqual([true]);
    expect(st.said).toEqual([{ line: { type: "ready", part: "host", build: 1, pid: process.pid }, linked: false, procs: [] }]);
    expect(Ready.parse(st.said[0]!.line)).toEqual(st.said[0]!.line);
    // сессия и соединение — после строки
    await until(() => st!.kernel.sessions.get(CS)!.state === "idle", "site idle");
    expect([...st.holders.procs.keys()]).toEqual([CS]);
    expect(st.link.state).toBe("open");
  });

  it("вклад модуля в запуск одной сессии бросил — она failed с именем модуля в строке, вторая поднята", async () => {
    const picky: Module = { name: "picky", compose(s) { if (s.callsign === "a@laptop") throw new Error("нет набора"); return {}; } };
    st = await stand({ modules: [picky], sessions: [{ callsign: "a@laptop" }, { callsign: "b@laptop" }] });
    const a = st.kernel.sessions.get("a@laptop")!, b = st.kernel.sessions.get("b@laptop")!;
    await until(() => a.state === "failed" && b.state === "idle", "a failed, b idle");
    expect(st.link.rows("a@laptop").at(-1)!.row).toMatchObject({ state: "failed", error: expect.stringContaining("picky") });
    expect(logged("session_failed").some((l) => l.callsign === "a@laptop")).toBe(true);
  });
});

describe("план v2: процесс сессии", () => {
  // устав: «у всех операций должен быть лимит»; закрытый список: «процесс claude умер — один resume»
  it("процесс молчит на initialize: kill за предел, в журнале initialize_late, дальше один resume", async () => {
    st = await stand();
    st.holders.failInitNext = 1;
    const opening = st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }, PULT);
    await until(() => st!.holders.procs.get(CS)?.failInit && st!.holders.procs.get(CS)!.initializes === 1, "молчащий процесс");
    st.clock.advance(60_000);
    // сессия создана: открытие отвечает позывным и тем, что не вышло (hostcore-kernel-7)
    expect(await opening).toMatchObject({ ok: true, result: { callsign: CS, failed: expect.stringContaining("процесс не поднялся") } });
    expect(logged("initialize_late")[0]).toMatchObject({ callsign: CS });
    expect(st.holders.ops.some((o) => o.op === "kill" && o.id === CS)).toBe(true);
    const s = st.kernel.sessions.get(CS)!;
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "resume");
  });

  // чьё: совет о выкладке 25 дек. 2026 — страница звала отправить ещё раз задачу, которую повторный запуск уже получил
  it.each([["дошла", "Проверь отчёт", "процесс не поднялся", 1], ["не дошла: сейф не принял её ключ", `Проверь отчёт, ключ aZ0918${"a".repeat(38)}`, UNDELIVERED, 0]] as const)(
    "запуск сорвался, первая задача %s — failed говорит о доставке раньше, чем о запуске", async (_what, prompt, why, inputs) => {
      st = await stand({ modules: [chat()] });
      st.services.handlers["secret.put"] = () => { throw new Refusal("no_project", "вне проекта"); };
      st.holders.failInitNext = 1;
      const opening = st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir }, prompt }, PULT);
      await until(() => st!.holders.procs.get(CS)?.failInit && st!.holders.procs.get(CS)!.initializes === 1, "молчащий процесс");
      st.clock.advance(60_000);
      const { result } = await opening as { result: { failed: string } };
      expect(result.failed.startsWith(why)).toBe(true);
      await until(() => st!.holders.spawns.length === 2, "второй запуск");
      await st.settle(CS);
      expect(st.proc(CS).inputs).toHaveLength(inputs);
    });

  /** Процесс промолчал на initialize весь предел и на «убей» пока не вышел: его снимает Host. */
  async function dropping() {
    st = await stand();
    st.holders.failInitNext = 1;
    const opening = st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }, PULT);
    await until(() => st!.holders.procs.get(CS)?.initializes === 1, "молчащий процесс");
    const p = st.holders.procs.get(CS)!;
    p.noKill = true;
    st.clock.advance(60_000);
    await until(() => killed(1), "«убей» дошло");
    return { opening, p, s: st.kernel.sessions.get(CS)! };
  }
  const killed = (n: number) => st!.holders.ops.filter((o) => o.op === "kill" && o.id === CS).length === n;
  const why = () => logged("launch").map((l) => l.why);

  // чьё: факт 22 дек. 2026, дев-флот — проба выкладки приняла неудачное открытие за снятый живой процесс и остановила выкладку
  it("харнес отказал запуску: вторая попытка — «вышел сам», а не «снят Host»; после неё сессия стоит с его словами", async () => {
    st = await stand();
    st.holders.agyFailNew = "Unknown model ID";
    const r = await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir, key: "gemini", model: "gemini-4-neon-high" } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { failed: expect.stringContaining("Unknown model ID") } });
    await until(() => st!.kernel.sessions.get(CS)?.state === "failed", "вторая попытка кончилась");
    expect(why()).toEqual(["open", "died"]);
  });

  // договор session.stop: «Остановить процесс сессии»; остановка отменяет и подъём после сбоя
  it("стоп, пока молчащий процесс снимают: новый не поднят, запоздалое «готов» сессию не оживляет, открытие отвечает «остановили»", async () => {
    const { opening, p, s } = await dropping();
    const stopping = st!.request("session.stop", { to: CS }, PULT);
    await until(() => killed(2), "остановка дошла");
    p.init();
    await p.settle();
    expect(s.state).toBe("stopping");
    p.exit(null, "", "SIGKILL");
    expect(await stopping).toMatchObject({ ok: true });
    expect([s.state, s.rec.stopped, why()]).toEqual(["stopped", true, ["open"]]);
    expect(await opening).toMatchObject({ ok: true, result: { callsign: CS, failed: expect.stringContaining("сессию остановили") } });
  });

  // «снять и поднять» у процесса, который ещё не готов: кто ждал запуск, получает исход нового
  it("правка с новым процессом, пока молчащий снимают: новый процесс один, открытие получает его исход", async () => {
    const { opening, p, s } = await dropping();
    const renewing = s.renew(PULT);
    await until(() => killed(2), "правка дошла");
    p.exit(null, "", "SIGKILL");
    await renewing;
    expect([s.state, why()]).toEqual(["idle", ["open", "asked"]]);
    expect(((await opening) as { result: object }).result).toEqual({ callsign: CS });
  });

  // устав: «остановить, журнал»; жив процесс или нет, неизвестно — рядом ничего не поднимается, дальше решает агент
  it("молчащий процесс не вышел и после «убей»: через предел ступени failed с причиной, второго процесса нет", async () => {
    const { opening, s } = await dropping();
    await st!.clock.due(30_000);
    await until(() => s.state === "failed", "failed");
    expect(await opening).toMatchObject({ ok: true, result: { callsign: CS, failed: expect.stringContaining("не вышел") } });
    expect([s.rec.error, why()]).toEqual([expect.stringContaining("не вышел"), ["open"]]);
  });

  // удаление при живом процессе сняло бы запись, а процесс остался бы без хозяина
  it("удаление, а процесс не вышел и после «убей»: отказ с причиной, сессия на месте со сбоем", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    proc.noClose = proc.noKill = true;
    const removing = st.request("session.remove", { to: CS }, PULT);
    await until(() => st!.holders.ops.some((o) => o.op === "close_input"), "ввод закрыт");
    await st.clock.due(30_000);
    await until(() => killed(1), "«убей» дошло");
    await st.clock.due(30_000);
    expect(await removing).toMatchObject({ ok: false, why: expect.stringContaining("не вышел") });
    expect([st.kernel.sessions.get(CS), s.state, why()]).toEqual([s, "failed", ["open"]]);
  });

  /** Остановка готового процесса, который не выходит ни на закрытие ввода, ни на «убей»: «убей» ушло, предел ступени идёт. */
  async function stuck() {
    st = await stand();
    const { s, proc } = await st.open("site");
    proc.noClose = proc.noKill = true;
    const stopping = st.request("session.stop", { to: CS }, PULT);
    await until(() => st!.holders.ops.some((o) => o.op === "close_input"), "ввод закрыт");
    await st.clock.due(30_000);
    await until(() => killed(1), "«убей» дошло");
    return { s, stopping };
  }

  // устав: «ошибки — словами»; «готово» при сбое — ложь просившему
  it("стоп, а процесс не вышел и после «убей»: отказ с причиной, а не «готово»", async () => {
    const { s, stopping } = await stuck();
    await st!.clock.due(30_000);
    expect(await stopping).toMatchObject({ ok: false, why: expect.stringContaining("не вышел") });
    expect(s.state).toBe("failed");
  });

  it("старт, пока «убей» ждёт выхода, а процесс не вышел: отказ с причиной, второго процесса нет", async () => {
    const { s } = await stuck();
    const starting = st!.request("session.start", { to: CS }, PULT);
    await until(() => s.state === "starting", "запуск принят");
    await st!.clock.due(30_000);
    expect(await starting).toMatchObject({ ok: false, error: "open_failed", why: expect.stringContaining("не вышел") });
    expect([s.state, why()]).toEqual(["failed", ["open"]]);
  });

  it("правка с новым процессом, а прежний не вышел и после «убей»: отказ с причиной", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    proc.noClose = proc.noKill = true;
    const renewing = s.renew(PULT).then(() => "готово", (e: Error) => e.message);
    await until(() => st!.holders.ops.some((o) => o.op === "close_input"), "ввод закрыт");
    await st.clock.due(30_000);
    await until(() => killed(1), "«убей» дошло");
    await st.clock.due(30_000);
    expect(await renewing).toContain("не вышел");
  });

  // ядро уже послало «убей»: ввод, отданный такому процессу, пропал бы вместе с ним
  it("«готов» после «убей» за молчание: сессия не «свободна», сообщение получает новый процесс", async () => {
    const { p, s } = await dropping();
    p.init();
    await p.settle();
    s.input("задача");
    await p.settle();
    expect([s.state, p.inputs]).toEqual(["starting", []]);
    p.exit(null, "", "SIGKILL");
    await until(() => st!.holders.spawns.length === 2 && st!.proc(CS).inputs.length === 1, "новый процесс взял сообщение");
  });

  // «готово» раньше нового процесса обещало бы сессию, которой ещё нет
  it("старт, пока молчащий снимают: ответ — исход нового процесса; процесс не вышел — отказ с причиной", async () => {
    const { p, s } = await dropping();
    const started = st!.request("session.start", { to: CS }, PULT).then((r) => ({ r, state: s.state }));
    await p.settle();
    p.exit(null, "", "SIGKILL");
    expect(await started).toMatchObject({ r: { ok: true }, state: "idle" });
    expect(why()).toEqual(["open", "dropped"]);
    await st!.stop();
    const hung = await dropping();
    const refused = st!.request("session.start", { to: CS }, PULT);
    await hung.p.settle();
    await st!.clock.due(30_000);
    expect(await refused).toMatchObject({ ok: false, error: "open_failed", why: expect.stringContaining("не вышел") });
  });

  // закреплено: «Перезапуск … один новый процесс»; «снят Host» — ошибка продукта, её считает число
  it("перезапуск, пока молчащий снимают: новый процесс один, причина запуска — «снят Host»", async () => {
    const { p, s } = await dropping();
    const restarting = s.restart(PULT);
    await p.settle();
    p.exit(null, "", "SIGKILL");
    await restarting;
    await until(() => s.state === "idle", "новый процесс готов");
    await st!.proc(CS).settle();
    expect([s.state, why()]).toEqual(["idle", ["open", "dropped"]]);
  });

  // чьё: код — вторая попытка ничего не даст, причина прямо в строке
  // чьё: слово ведущей линии Host 10 дек. (прод: три «Session ID … is already in use» за сутки): предел проверки памяти — «не знаю», а не «памяти нет»
  it("процесс умер, проверка памяти разговора не ответила за предел: resume, как просили, а не spawn с занятым номером; в журнале memory_check_late", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    let asked = false;
    (st.sdk as any).functions = new Proxy({}, { get: () => () => ((asked = true), new Promise(() => {})) });
    proc.exit(1, "упал");
    await until(() => asked && st!.clock.pending().includes(30_000), "проверка памяти ждёт ответа");
    st.clock.advance(30_000);
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "resume");
    const options = st.sdk.last(CS)!.options as Record<string, unknown>;
    expect([options.resume, options.sessionId]).toEqual([s.rec.sessionId, undefined]);
    expect(logged("memory_check_late")).toHaveLength(1);
    expect(logged("memory_check_late")[0]).toMatchObject({ callsign: CS, level: "warn" });
  });

  it("папки сессии больше нет — failed сразу с причиной в строке, resume не было", async () => {
    st = await stand();
    const cwd = join(st.dir, "gone");
    mkdirSync(cwd);
    const { s, proc } = await st.open("site", { cwd });
    rmSync(cwd, { recursive: true });
    proc.exit(1, "spawn claude ENOENT: no such file or directory");
    await until(() => s.state === "failed", "failed");
    expect(st.link.rows(CS).at(-1)!.row).toMatchObject({ state: "failed", error: expect.stringContaining("папки сессии нет") });
    expect(st.holders.spawns).toHaveLength(1);
  });

  // чьё: код — машина выключается: это не сбой процесса
  it("процесс остановила ОС — сессия stopped, процесс не поднимается, в журнале session_os_stop", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    proc.exit(0, "", null, true);
    await until(() => s.state === "stopped", "stopped");
    // подъём начался бы в том же шаге, что stopped: последняя строка была бы starting
    expect((st.link.rows(CS).at(-1)!.row as any).state).toBe("stopped");
    expect(st.holders.spawns).toHaveLength(1);
    expect(logged("session_os_stop")[0]).toMatchObject({ callsign: CS });
  });

  // устав: «процесс claude умер — один resume, второй сбой до готовности — failed»
  it("session.open: процесс вышел до готовности — ответ с позывным и причиной, сессия в картине делает один resume; второй сбой — failed", async () => {
    st = await stand();
    st.holders.failInitNext = 2;
    const opening = st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }, PULT);
    await until(() => st!.holders.procs.get(CS)?.initializes === 1, "первый процесс");
    st.holders.procs.get(CS)!.exit(1, "упал до готовности");
    expect(await opening).toMatchObject({ ok: true, result: { callsign: CS, failed: expect.stringContaining("упал до готовности") } });
    const s = st.kernel.sessions.get(CS)!;
    await until(() => st!.holders.spawns.length === 2 && st!.holders.procs.get(CS)?.initializes === 1, "resume");
    st.holders.procs.get(CS)!.exit(1, "упал снова");
    await until(() => s.state === "failed", "failed");
    expect(st.link.rows(CS).at(-1)!.row).toMatchObject({ state: "failed", error: expect.stringContaining("второй сбой до готовности") });
    expect(st.holders.spawns).toHaveLength(2);
  });

  it("session.open: вклад модуля в запуск бросил — open_failed с именем модуля; сессии и процесса нет", async () => {
    const picky: Module = { name: "picky", compose() { throw new Error("нет набора"); } };
    st = await stand({ modules: [picky] });
    const r = await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }, PULT);
    expect(r).toMatchObject({ ok: false, error: "open_failed" });
    expect(String((r as any).why)).toContain("picky");
    expect(st.kernel.sessions.has(CS)).toBe(false);
    expect(st.holders.spawns).toHaveLength(0);
  });
});

describe("план v2: стоп и старт сессии", () => {
  // договор: «Остановить процесс сессии; разговор сохраняется», «Запустить остановленную сессию: разговор возобновляется»
  it("stop: процесс вышел, в записи stopped; start поднимает тот же разговор", async () => {
    st = await stand();
    const { s: lead } = await st.open("lead");
    const sid = lead.rec.sessionId;
    expect(await st.request("session.stop", { to: "lead@laptop" }, PULT)).toMatchObject({ ok: true });
    expect([lead.state, lead.rec.stopped]).toEqual(["stopped", true]);
    expect(st.holders.procs.get("lead@laptop")?.alive ?? false).toBe(false);
    expect(await st.request("session.start", { to: "lead@laptop" }, PULT)).toMatchObject({ ok: true });
    await until(() => lead.state === "idle", "сессия запущена");
    expect((st.sdk.last("lead@laptop")!.options as any).resume).toBe(sid);
    expect(lead.rec.stopped).toBe(false);
  });

  // устав: «второе падение — failed, дальше решает агент»; чистый перезапуск начинает с хранилища
  it("start сессии в failed — чистый перезапуск: процесс поднят, причины сбоя в строке нет", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    st.holders.failInitNext = 1;
    proc.exit(1, "упал");
    await until(() => st!.holders.procs.get(CS)?.failInit, "неготовый процесс");
    st.holders.procs.get(CS)!.exit(1, "не поднялся");
    await until(() => s.state === "failed", "failed");
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await until(() => s.state === "idle", "idle");
    expect((st.link.rows(CS).at(-1)!.row as any).error).toBeUndefined();
  });

  it("start: процесс не поднялся — open_failed; сессия не остаётся stopped: один resume, второй сбой — failed", async () => {
    st = await stand();
    const { s } = await st.open("site");
    await st.request("session.stop", { to: CS }, PULT);
    // держатель уходит, когда хозяин подтвердил выход
    await until(() => !st!.holders.procs.has(CS), "держатель остановленного процесса вышел");
    st.holders.failInitNext = 2;
    const starting = st.request("session.start", { to: CS }, PULT);
    await until(() => st!.holders.procs.get(CS)?.initializes === 1, "первый процесс");
    st.holders.procs.get(CS)!.exit(1, "упал до готовности");
    expect(await starting).toMatchObject({ ok: false, error: "open_failed" });
    await until(() => st!.holders.spawns.length === 3 && st!.holders.procs.get(CS)?.initializes === 1, "resume");
    st.holders.procs.get(CS)!.exit(1, "упал снова");
    await until(() => s.state === "failed", "failed");
  });

  // устав: graceful shutdown — «доводит или отдаёт текущее»
  it("stop посреди хода: ход прерван, затем ввод закрыт и процесс вышел", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    proc.busy = true;
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "busy");
    expect(await st.request("session.stop", { to: CS }, PULT)).toMatchObject({ ok: true });
    // второе прерывание — перед закрытием ввода: оно снимает фоновую работу хода, иначе процесс не выходит
    expect(proc.interrupts).toBe(2);
    const ops = st.holders.ops.filter((o) => o.id === CS).map((o) => o.op);
    expect([ops.at(-1), ops.includes("kill")]).toEqual(["close_input", false]);
    expect(s.state).toBe("stopped");
  });

  // чьё: задача качества hostcore-kernel-2 — запрос модуля к своей машине начат так же, как запрос из соединения
  it("остановка Host: запрос модуля к своей машине доведён до stop модулей", async () => {
    const order: string[] = [];
    let release = () => {};
    let host: Parameters<NonNullable<Module["start"]>>[0] | undefined;
    const slow: Module = {
      name: "host-machine",
      requests: { "machine.dirs": () => new Promise((r) => (release = () => (order.push("ответ"), r({ path: "/", dirs: [] })))) },
      stop: () => void order.push("stop host-machine"),
    };
    const asker: Module = { name: "asker", start: (h) => void (host = h), stop: () => void order.push("stop asker") };
    st = await stand({ modules: [slow, asker] });
    const asking = host!.call(machineDirs, { to: "@laptop" });
    const down = st.kernel.shutdown("SIGTERM");
    await until(() => st!.clock.pending().includes(30_000), "остановка ждёт начатое");
    expect(order).toEqual([]);
    release();
    expect(await asking).toMatchObject({ path: "/" });
    await down;
    expect(order).toEqual(["ответ", "stop asker", "stop host-machine"]);
    expect(st.exits).toEqual([0]);
  });

  // чьё: задача качества hostcore-kernel-3 — остановка во время старта модулей: старт возвращается, соединение не открывается
  it("остановка во время start модуля: start() вернулся, соединение не открыто, сессии не запущены", async () => {
    let entered = false;
    const slow: Module = { name: "slow", start: () => new Promise<void>(() => void (entered = true)) };
    st = await stand({ modules: [slow], sessions: [{ callsign: CS }], start: false });
    let connects = 0;
    const connect = st.link.connect;
    st.link.connect = (o) => (connects++, connect(o));
    const starting = st.kernel.start();
    await until(() => entered, "start модуля идёт");
    const down = st.kernel.shutdown("SIGTERM");
    await starting;
    await down;
    expect(connects).toBe(0);
    expect(st.holders.spawns).toEqual([]);
    expect(st.said).toEqual([]);
    expect(logged("ready")).toEqual([]);
    expect(st.exits).toEqual([0]);
  });

  // устав: «не успела — жёсткий выход, это ожидаемая ветка»
  it("stop: ход не кончился за предел ступени — kill, сессия stopped, в журнале stop_late", async () => {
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
    expect(st.holders.ops.some((o) => o.op === "kill" && o.id === CS)).toBe(true);
    expect(s.state).toBe("stopped");
    expect(logged("stop_late")[0]).toMatchObject({ callsign: CS });
  });

});

describe("план v2: связь и остановка Host", () => {
  // чьё: код; устав: «система ловит» — останавливает, пишет причину
  it("соединение закрыто без права переподключения — штатная остановка: link_stopped, выход 0, процессы живы", async () => {
    st = await stand();
    const { proc } = await st.open("site");
    st.link.stop();
    await until(() => st!.exits.length === 1, "выход");
    expect(st.exits).toEqual([0]);
    expect(logged("link_stopped")).toHaveLength(1);
    expect(proc.alive).toBe(true);
  });

  it("обрыв во время остановки: принятое заново соединение модули не будит, выход 0", async () => {
    let linked = 0, release = () => {};
    const waits: Module = { name: "waits", on: { linked: () => void linked++ }, stop: () => new Promise<void>((r) => (release = r)) };
    st = await stand({ modules: [waits] });
    const was = linked;
    void st.kernel.shutdown("SIGTERM");
    st.link.open();
    expect(linked).toBe(was);
    st.link.drop();
    await until(() => (release(), st!.exits.length === 1), "выход");
    expect(st.exits).toEqual([0]);
  });

  // устав: «не принимает новое → доводит или отдаёт текущее → … закрывает соединения»
  it("остановка Host: начатый запрос доведён и ответ ушёл до stop модулей; stop — в обратном порядке списка", async () => {
    const order: string[] = [];
    let release = () => {};
    const slow: Module = {
      name: "host-machine",
      requests: { "machine.dirs": () => new Promise((r) => (release = () => (order.push("ответ"), r({ path: "/", dirs: [] })))) },
      stop: () => void order.push("stop host-machine"),
    };
    const other: Module = { name: "other", stop: () => void order.push("stop other") };
    st = await stand({ modules: [slow, other] });
    // запрос дошёл до хозяина сразу: обработчик вызван в том же шаге
    const asking = st.request("machine.dirs", { to: "@laptop" });
    const down = st.kernel.shutdown("SIGTERM");
    await until(() => st!.clock.pending().includes(30_000), "остановка ждёт начатое");
    expect(order).toEqual([]);
    release();
    expect(await asking).toMatchObject({ ok: true, result: { path: "/" } });
    await down;
    expect(order).toEqual(["ответ", "stop other", "stop host-machine"]);
    expect(st.exits).toEqual([0]);
  });

  // устав: «не успела — жёсткий выход, это ожидаемая ветка»
  it("остановка не успела за предел — выход 1, в журнале shutdown_late с тем, чего ждала; процессы живы", async () => {
    const stuck: Module = { name: "stuck", stop: () => new Promise(() => {}) };
    st = await stand({ modules: [stuck] });
    const { proc } = await st.open("site");
    const down = st.kernel.shutdown("SIGTERM");
    await until(() => st!.clock.pending().includes(30_000), "предел остановки взведён");
    st.clock.advance(30_000);
    await down;
    expect(st.exits).toEqual([1]);
    expect(String(logged("shutdown_late")[0]!.why)).toContain("stuck");
    expect(proc.alive).toBe(true);
  });

  // устав: «система ловит» — не пускает ошибку дальше
  it("решение за человека бросило — инструмент не разрешён: deny module_failed, строка журнала, сессия работает", async () => {
    const judge: Module = { name: "judge", decide() { throw new Error("сломан"); } };
    st = await stand({ modules: [judge] });
    const { s, proc } = await st.open("site");
    expect(await proc.ask("Bash", { command: "ls" })).toEqual({ behavior: "deny", message: "module_failed" });
    expect(st.journal().some((l) => l.level === "error" && l.module === "judge")).toBe(true);
    await st.turn(CS);
    expect(s.state).toBe("idle");
  });
});

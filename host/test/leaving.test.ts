// Host уходит или компьютер засыпает: новых просьб не берут, а начатую доводят со всем, что она просит у этой же машины. И сбой процесса сессии —
// отказ тому, кто просил, а не ошибка его модуля.
// чьё: разбор договора ядра с модулями, code-think, 23 дек. (pmx6r0757-w1159, w1160)
import { afterEach, describe, expect, it } from "vitest";
import { HIRE } from "@sb/protocol";
import type { HostApi, Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { FakeHolders, stand, until, type Stand } from "../stand/index.ts";

const all: Stand[] = [], keep = (s: Stand) => (all.push(s), s);
afterEach(async () => {
  for (const s of all.splice(0).reverse()) await s.stop();
});
const CS = "site@laptop", PULT = "pult~yuri@example.com";
/** Модуль, чей вклад в запуск ждёт отмашки теста. */
function gate() {
  let open = () => {}, asked = 0;
  const m: Module = { name: "gate", compose: () => (asked++, new Promise((r) => (open = () => r({})))) };
  return { m, go: () => open(), asked: () => asked };
}
const open = (st: Stand) => st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir }, prompt: "сделай дело" }, PULT);

describe("Host обновляют посреди открытия сессии", () => {
  it("части запуска ещё собираются: открывший получает отказ, сессии нет, Host выходит сразу, а не по пределу", async () => {
    const g = gate(), st = keep(await stand({ modules: [chat(), g.m] })), opening = open(st);
    await until(() => g.asked() === 1, "части запуска собираются");
    void st.kernel.shutdown("обновление");
    g.go();
    expect(await opening).toMatchObject({ ok: false, error: "shutting_down" });
    await until(() => st.exits.length > 0, "Host вышел");
    expect([st.exits, st.kernel.sessions.size]).toEqual([[0], 0]);
  });

  it("сессия уже есть, процесс встаёт: Host выходит сразу, а задача доходит до неё на новом", async () => {
    const holders = new FakeHolders(), st = keep(await stand({ holders, modules: [chat()] })), opening = open(st);
    await until(() => st.kernel.sessions.has(CS), "сессия есть");
    expect(st.kernel.sessions.get(CS)!.state).toBe("starting");
    void st.kernel.shutdown("обновление");
    expect(await opening).toMatchObject({ ok: true, result: { callsign: CS, failed: expect.stringContaining("процесс поднимет новый") } });
    await until(() => st.exits.length > 0, "Host вышел");
    expect(st.exits).toEqual([0]);
    const next = keep(await stand({ holders, home: st.home, modules: [chat()] }));
    await until(() => next.holders.procs.get(CS)?.inputs.length === 1, "ввод у процесса");
    expect(JSON.stringify(next.proc(CS).inputs)).toContain("сделай дело");
  });

  it("остановленную сессию запускают: Host выходит сразу", async () => {
    const g = gate(), st = keep(await stand({ modules: [g.m], sessions: [{ callsign: CS, stopped: true }] }));
    const starting = st.request("session.start", { to: CS }, PULT);
    await until(() => g.asked() === 1, "части запуска собираются");
    void st.kernel.shutdown("обновление");
    g.go();
    expect(await starting).toMatchObject({ ok: false, error: "open_failed", why: expect.stringContaining("Host останавливается") });
    await until(() => st.exits.length > 0, "Host вышел");
    expect(st.exits).toEqual([0]);
  });
});

it("компьютер засыпает, пока открывают сессию: задача дошла, а новая просьба получает отказ", async () => {
  const g = gate(), st = keep(await stand({ modules: [chat(), g.m] })), opening = open(st);
  await until(() => g.asked() === 1, "части запуска собираются");
  void st.request("machine.sleep", { to: "@laptop" }, HIRE);
  expect(await st.request("session.open", { to: "@laptop", spec: { name: "docs", cwd: st.dir } }, PULT)).toMatchObject({ ok: false, error: "offline" });
  g.go();
  const r = await opening;
  expect(r).toMatchObject({ ok: true, result: { callsign: CS } });
  expect(r.result).not.toHaveProperty("failed");
});

it("процесс не снялся целиком: модулю, который останавливал сессию, — отказ словом, и он работает в ней дальше", async () => {
  let host!: HostApi;
  const asker: Module = { name: "host-points", requests: { "points.save": async ({ to }: { to: string }) => (await host.session(to)!.stop({ why: "move", by: PULT }), { point: "p1" }) }, start: (h) => void (host = h) };
  const st = keep(await stand({ modules: [asker] })), { s, proc } = await st.open("site");
  proc.wire.left = 2;
  proc.busy = proc.noInterrupt = true;
  proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
  await until(() => s.state === "busy", "ход идёт");
  const saving = st.request("points.save", { to: CS, move: true }, PULT);
  await until(() => proc.interrupts === 1, "прерывание ушло");
  st.clock.advance(30_000);
  expect([await saving, [...s.off.keys()]]).toMatchObject([{ ok: false, error: "failed" }, []]);
});

it("хозяин пары в сессии выключен: живую сессию посредник знает и дальше", async () => {
  let boom = false;
  const pair: Module = { name: "pair", spec: { key() {}, model() {} }, proxied: () => ({ pair: { key: "claude", model: "m", protocol: "claude" } }), on: { live: (_s, l) => { if (boom && l.t === "note") throw new Error("сломалось"); } } };
  const st = keep(await stand({ modules: [pair] })), { s } = await st.open("site");
  boom = true;
  s.tell({ t: "note", what: "retry" } as never);
  expect([...s.off.keys()]).toEqual(["pair"]);
  await st.open("docs");
  expect(st.proxy.sessions!.map((x) => x.callsign).sort()).toEqual(["docs@laptop", CS]);
});

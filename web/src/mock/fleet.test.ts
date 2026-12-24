// Мок флота: отвечает по договору. Что он говорит на экранах, держат тесты экранов.
import { analyticsQuery, analyticsState, buildsKeeper, buildsList, CLAUDE, createApi, type InputOf, keeperState, keysList, keysModels, ledgerRead, logQuery, machineDirs, machineJournal, obsHealth, obsRecent, obsSeries, obsStats, passes, peopleList, peopleSet, pointsList, pointsStats, prefsGet, reachBot, reachDevices, type RequestDef, rewriteGet, rulesTest, sessionCall, sessionHistory, sessionWatch, strategyGet, talkFind, whoami } from "@sb/protocol";
import { MACHINE_SAYS, walkMachine } from "@sb/protocol/testing";
import { describe, expect, it, vi } from "vitest";
import { createMock } from "./fleet.ts";

const T = 1_800_000_000_000;
const quiet = () => createMock({ now: () => T, live: false, latency: 0 });

describe("мок флота", () => {
  it("чтения страницы отвечены по договору; неизвестный запрос — отказ unknown_request", async () => {
    const m = quiet(), api = createApi(m.transport), to = "site@laptop", hour = { since: T - 3_600_000, until: T };
    const read = <D extends RequestDef<any, any>>(def: D, input: InputOf<D>) => [def.name, () => api.call(def, input)] as const;
    // форму ответа сверяет сам мок (call в mock/fleet.ts): ответ мимо схемы — отказ с именем поля
    for (const [name, call] of [
      read(whoami, {}), read(peopleList, {}), read(passes, {}),
      read(sessionHistory, { to }), read(sessionHistory, { talk: "talk-site@laptop" }), read(sessionWatch, { to }), read(sessionCall, { to, method: "contextUsage" }), read(talkFind, {}),
      read(machineDirs, { to: "@laptop" }), read(machineJournal, { to: "@server" }), read(keeperState, { to: ".keeper@server" }),
      read(buildsList, {}), read(buildsKeeper, { os: "windows" }), read(ledgerRead, {}), read(logQuery, { msg: "account." }), read(pointsList, {}), read(pointsStats, {}), read(reachDevices, {}), read(reachBot, {}), read(prefsGet, {}),
      read(keysList, {}), read(keysModels, { name: CLAUDE }), read(rewriteGet, {}), read(rulesTest, { text: "x" }), read(analyticsQuery, { by: "model", since: "2026-11-01", until: "2026-11-07" }), read(analyticsState, {}),
      read(obsRecent, {}), read(obsStats, hour), read(obsHealth, {}), read(obsSeries, { machine: "laptop", ...hour }), read(strategyGet, { from: 0, to: T }),
    ]) await expect(call(), name).resolves.toBeDefined();
    expect(await m.transport.call({ type: "nope.nope", id: "1" })).toMatchObject({ ok: false, error: "unknown_request" });
  });
  it("ответ мока — копия: следующая запись его не меняет", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const was = await api.call(peopleList, {});
    await api.call(peopleSet, { person: "~anya@example.com", projects: ["site", "infra"] });
    const now = await api.call(peopleList, {});
    expect(was.people.find((p) => p.person === "~anya@example.com")!.projects).toEqual(["site"]);
    expect(now.people.find((p) => p.person === "~anya@example.com")!.projects).toEqual(["site", "infra"]);
  });
  // чьё: факт — Host: host/src/core/sessions.ts, give; host/src/modules/chat/chat.ts, safe
  it("ключ в первой задаче: у сессии проекта он ушёл в сейф, вне проекта сессия открыта без задачи, причина — в failed", async () => {
    const m = quiet(), open = async (name: string, project?: string) => (await m.transport.call({ type: "session.open", id: "1", to: "@laptop", prompt: "ключ sk-ant-0123456789abcdef", spec: { name, cwd: "~/projects/site", key: "claude", model: "claude-fable-5-2", ...(project ? { project } : {}) } })).result;
    expect(await open("in", "site")).toEqual({ callsign: "in@laptop" });
    expect(await open("out")).toEqual({ callsign: "out@laptop", failed: expect.stringMatching(/^задача не доставлена: в сообщении ключ, а сейф его не принял — out@laptop вне проекта/) });
    expect(await open("late", "site")).toEqual({ callsign: "late@laptop", failed: expect.stringMatching(/^процесс не поднялся/) });
  });
  // чьё: факт — тем же списком проверен настоящий Host (host/test/page-asks.test.ts)
  it("на каждую просьбу страницы мок отвечает, как машина", async () => {
    const m = quiet();
    const got = await walkMachine((type, f) => m.transport.call({ type, id: "1", ...JSON.parse(JSON.stringify(f).replaceAll('"DIR2"', '"~/projects/docs"').replaceAll('"DIR"', '"~/projects/site"')) }),
      (callsign, state) => vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(100); expect(m.state.sessions[callsign]?.state).toBe(state); }));
    expect(got).toEqual(MACHINE_SAYS);
  });
  // чьё: факт — модель у спящего служба не сверяет (services/src/modules/hire.test.ts, «место на одну работу»)
  it("спящий компьютер: просьба открыть сессию ждёт подъёма; машина отказала — пустое место убрано с причиной, компьютер с сессиями на связи", async () => {
    const m = createMock({ now: () => T, live: false, latency: 0, hired: true }), ask = async (type: string, f: object) => (await m.transport.call({ type, id: "1", ...f })).result as any;
    const { name } = await ask("hire.order", { driver: "aws" });
    for (const to of [name, "night"]) {
      expect(await ask("session.open", { to: "@" + to, spec: { name: "x", cwd: "~/x", key: "claude", model: "claude-nope-1" } })).toEqual({ callsign: `x@${to}`, queued: true });
      await vi.advanceTimersByTimeAsync(7_000);
      expect(m.state.sessions[`x@${to}`]).toBeUndefined();
    }
    const orders = (await ask("hire.get", {})).orders as { name: string }[], of = (n: string) => orders.find((o) => o.name === n);
    expect(of(name)).toMatchObject({ state: "asleep", why: expect.stringContaining("машина отказала: no_model") });
    expect(of("night")).toMatchObject({ state: "up" });
    expect(of("night")).not.toHaveProperty("why");
  });
});

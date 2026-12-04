import { describe, expect, it } from "vitest";
import { checkOutcome, FactoryDef, measureOutcome, postSessions, stagePosts, termMs } from "./factory.ts";

describe("правила договора фабрики", () => {
  const check = { run: "npm test", for: "5m" };

  it("срок в миллисекунды: число на единицу — s, m, h, d", () => {
    expect(["90s", "20m", "2h", "3d"].map(termMs)).toEqual([90_000, 1_200_000, 7_200_000, 259_200_000]);
  });
  it("позывные сессий поста: первая — имя поста, дальше имя-2, имя-3; без size — одна", () => {
    expect(postSessions("code", { at: "@hz", size: 3 })).toEqual(["code@hz", "code-2@hz", "code-3@hz"]);
    expect(postSessions("code", { at: "@hz" })).toEqual(["code@hz"]);
  });
  it("исход проверки по коду: 0 — прошла; иначе — код и вывод в работу", () => {
    expect(checkOutcome(check, { state: "done", code: 0, out: "шум" })).toEqual({ good: true });
    expect(checkOutcome(check, { state: "failed", code: 2, out: " 1 failed\n" })).toEqual({ good: false, text: "проверка «npm test» не прошла: код 2\n1 failed" });
    expect(checkOutcome(check, { state: "done", code: 3 })).toEqual({ good: false, text: "проверка «npm test» не прошла: done" });
  });
  it("исход меры: код 0 — прошла, вывод — её число; код 75 — «рано»; остальное — не прошла", () => {
    expect(measureOutcome(check, { state: "done", code: 0, out: " красных 0 из 31\n" })).toEqual({ word: "pass", text: "красных 0 из 31" });
    expect(measureOutcome(check, { state: "failed", code: 75, out: "запусков 3 из 20" })).toMatchObject({ word: "early" });
    expect(measureOutcome(check, { state: "failed", code: 1, out: "красных 4 из 31" })).toEqual({ word: "fail", text: "проверка «npm test» не прошла: код 1\nкрасных 4 из 31" });
    expect(measureOutcome(check, { state: "timeout" })).toMatchObject({ word: "fail" });
  });
  it("исход проверки по пределу: не уложилась в свой срок", () => {
    expect(checkOutcome(check, { state: "timeout", out: "ждём" })).toEqual({ good: false, text: "проверка «npm test» не прошла: не уложилась в 5m\nждём" });
  });
  it("длинный вывод проверки: в работу идёт конец — последние 4000 знаков", () => {
    const got = checkOutcome(check, { state: "failed", code: 1, out: "a".repeat(1000) + "b".repeat(4000) });
    expect(got).toEqual({ good: false, text: "проверка «npm test» не прошла: код 1\n" + "b".repeat(4000) });
  });
  it("цикл в определении: этап — плоская форма с исполнителем post, council или check; rounds обязателен; чужих полей нет", () => {
    const stages = [
      { name: "do", title: "Причина и правка", post: "dev", text: "Сведи симптомы к причинам." },
      { name: "agree", council: { posts: ["neon", "astra"], pass: 2 }, back: "do" },
      { name: "gate", check: { at: "@hz", run: "node gate.mjs", for: "30s" }, in: "10m" },
      { name: "check", check: true, in: "1h", wait: "3d" },
    ];
    const def = (cycle: unknown, rule: unknown = { name: "tests", cycle: "code" }) => FactoryDef.safeParse({ project: "site", cycles: { code: cycle }, on: [rule] });
    const got = def({ title: "Цикл кода", rounds: 3, stages });
    expect(got.success).toBe(true);
    expect(got.data!.cycles!.code!.stages.map(stagePosts)).toEqual([["dev"], ["neon", "astra"], [], []]);
    expect(got.data!.on[0]).toEqual({ name: "tests", cycle: "code" });
    const path = (r: ReturnType<typeof def>) => r.error?.issues.map((i) => i.path.join("."));
    expect(path(def({ stages }))).toEqual(["cycles.code.rounds"]);
    expect(path(def({ rounds: 3, stages: [] }))).toEqual(["cycles.code.stages"]);
    // исполнитель полем by — форма наброска, в договоре её нет
    expect(path(def({ rounds: 3, stages: [{ name: "do", by: { post: "dev" } }] }))).toEqual(["cycles.code.stages.0"]);
    expect(path(def({ rounds: 3, stages: [{ name: "check", check: false }] }))).toEqual(["cycles.code.stages.0.check"]);
    // определение без циклов и правило с постом — как раньше
    expect(FactoryDef.parse({ project: "site", on: [{ name: "plain", to: "dev" }] })).toMatchObject({ on: [{ name: "plain", to: "dev" }] });
  });
});

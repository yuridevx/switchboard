import { describe, expect, it } from "vitest";
import { checkOutcome, postSessions, termMs } from "./factory.ts";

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
  it("исход проверки по пределу: не уложилась в свой срок", () => {
    expect(checkOutcome(check, { state: "timeout", out: "ждём" })).toEqual({ good: false, text: "проверка «npm test» не прошла: не уложилась в 5m\nждём" });
  });
  it("длинный вывод проверки: в работу идёт конец — последние 4000 знаков", () => {
    const got = checkOutcome(check, { state: "failed", code: 1, out: "a".repeat(1000) + "b".repeat(4000) });
    expect(got).toEqual({ good: false, text: "проверка «npm test» не прошла: код 1\n" + "b".repeat(4000) });
  });
});

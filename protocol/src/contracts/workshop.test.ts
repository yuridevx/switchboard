import { describe, expect, it } from "vitest";
import { inGoal } from "./book.ts";
import { checkOutcome, termMs } from "./workshop.ts";

describe("сроки и исход команды — правила договора мастерской", () => {
  const check = { run: "npm test", for: "5m" };

  it("срок в миллисекунды: число на единицу — s, m, h, d", () => {
    expect(["90s", "20m", "2h", "3d"].map(termMs)).toEqual([90_000, 1_200_000, 7_200_000, 259_200_000]);
  });
  it("код 0 — «да», вывод — его число; код 75 — «рано»; остальное — «нет» словами: код и вывод", () => {
    expect(checkOutcome(check, { state: "done", code: 0, out: " красных 0 из 31\n" })).toEqual({ word: "pass", text: "красных 0 из 31" });
    expect(checkOutcome(check, { state: "failed", code: 75, out: "запусков 3 из 20" })).toMatchObject({ word: "early" });
    expect(checkOutcome(check, { state: "failed", code: 2, out: " 1 failed\n" })).toEqual({ word: "fail", text: "проверка «npm test» не прошла: код 2\n1 failed" });
    expect(checkOutcome(check, { state: "done", code: 3 })).toEqual({ word: "fail", text: "проверка «npm test» не прошла: done" });
  });
  it("предел вышел — «нет»: не уложилась в свой срок", () => {
    expect(checkOutcome(check, { state: "timeout", out: "ждём" })).toEqual({ word: "fail", text: "проверка «npm test» не прошла: не уложилась в 5m\nждём" });
  });
  it("длинный вывод: в работу идёт конец — последние 4000 знаков", () => {
    expect(checkOutcome(check, { state: "failed", code: 1, out: "a".repeat(1000) + "b".repeat(4000) })).toEqual({ word: "fail", text: "проверка «npm test» не прошла: код 1\n" + "b".repeat(4000) });
  });
});

it("цель числа — знак и число: значение судит одно правило", () => {
  expect([inGoal(7.7, "≤ 7.7 в час"), inGoal(8.6, "<= 7,7"), inGoal(71, "≥ 60 %"), inGoal(59.9, ">= 60"), inGoal(0, "= 0"), inGoal(1, "< 1"), inGoal(2, "> 1")]).toEqual([true, false, true, false, true, false, true]);
});

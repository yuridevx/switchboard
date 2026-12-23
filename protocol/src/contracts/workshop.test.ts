import { describe, expect, it } from "vitest";
import type { SessionRow } from "./session.ts";
import { goalOf, inGoal } from "./book.ts";
import { checkOutcome, crewOf, isQuestion, RoleDef, termMs } from "./workshop.ts";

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
it("цель разобранной: знак одного вида, порог числом, единица — что стоит после", () => {
  expect([goalOf(">= 60 %"), goalOf("≤ 7,7 в час"), goalOf("= 0")]).toEqual([{ sign: "≥", at: 60, unit: "%" }, { sign: "≤", at: 7.7, unit: "в час" }, { sign: "=", at: 0, unit: "" }]);
});

// чьё: page/d-shop, «Договор» — кого показывать среди работников проекта, решает одно правило
describe("работники мастерской: роли по порядку определения, за ними — вне ролей с тикетом или с человеком", () => {
  const row = (callsign: string, more: { project?: string; human?: string } = {}) => ({ callsign, state: "idle", spec: { project: more.project ?? "site", human: more.human } }) as unknown as SessionRow;
  const role = (at: string, size?: number) => RoleDef.parse({ title: "роль", duties: "дело", boards: [], at, cwd: "~", key: "claude", model: "opus", ...(size ? { size } : {}) });
  const roles = { lead: role("@laptop"), coder: role("@laptop", 2) };
  const who = (sessions: SessionRow[], holds: string[] = []) => crewOf("site", roles, sessions, (s) => holds.includes(s.callsign)).map((x) => [x.role, x.s?.callsign]);

  it("работники стоят под своими ролями; у роли без сессии — строка без сессии", () => {
    expect(who([row("coder-2@laptop"), row("coder@laptop")])).toEqual([["lead", undefined], ["coder", "coder@laptop"], ["coder", "coder-2@laptop"]]);
  });
  it("сессия с именем работника, но другого проекта — не работник", () => {
    expect(who([row("lead@laptop", { project: "bot" })])).toEqual([["lead", undefined], ["coder", undefined]]);
  });
  it("вне ролей видны та, что держит тикет, — хоть из другого проекта, — и та, с которой говорит человек; прочие — нет", () => {
    expect(who([row("judge@server", { project: "bot" }), row("talk@laptop", { human: "~a@b.c" }), row("probe@laptop")], ["judge@server"]).slice(2)).toEqual([[undefined, "judge@server"], [undefined, "talk@laptop"]]);
  });
  it("работник с тикетом стоит один раз — под своей ролью", () => {
    expect(who([row("lead@laptop")], ["lead@laptop"])).toEqual([["lead", "lead@laptop"], ["coder", undefined]]);
  });
});

it("вопрос или дело: спросила сессия — слово человека закрывает; завела служба или он сам — нет", () => {
  expect([isQuestion({ by: "coder@laptop" }), isQuestion({ by: ".book" }), isQuestion({ by: "~a@b.c" }), isQuestion({})]).toEqual([true, false, false, false]);
});

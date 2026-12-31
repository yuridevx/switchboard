// Договор Верфи: номер дела, кто отвечает на строку «готово», определение. Чьё: дизайн page/d-workshop-lead, принятый словом «делай».
import { describe, expect, it } from "vitest";
import { z } from "../define.ts";
import { isAbove } from "./work.ts";
import { askerOf, caseId, caseOf, ReadyLine, YardDef, yardDo } from "./yard.ts";

describe("договор Верфи", () => {
  it("номер дела: полный и короткий; тикет мастерской и чужое слово делом не читаются", () => {
    expect([caseOf("site-y12"), caseOf("y12"), caseOf(caseId("my-site", 3))]).toEqual([{ project: "site", n: 12 }, { n: 12 }, { project: "my-site", n: 3 }]);
    for (const id of ["site-w12", "w12", "y0", "12", "y12a", "team/site#12"]) expect(caseOf(id), id).toBeUndefined();
  });
  it("ответчик строки: каждый вид; чужое слово — отказ с перечнем", () => {
    expect(["pr", "human", "session", "session:openai/gpt-6.2-astra", "check:tests", "number:deaths", "number:bosses/Старый кузнец", "y12", "site-y12"].map(askerOf)).toEqual([
      { kind: "pr" }, { kind: "human" }, { kind: "session" }, { kind: "session", key: "openai", model: "gpt-6.2-astra" }, { kind: "check", name: "tests" }, { kind: "number", name: "deaths" }, { kind: "number", name: "bosses", part: "Старый кузнец" }, { kind: "case", id: "y12" }, { kind: "case", id: "site-y12" },
    ]);
    for (const ask of ["", "coder", "session:openai", "check:", "w12", "human:yuri"]) expect(ReadyLine.safeParse({ text: "условие", ask }).success, ask).toBe(false);
  });
  it("определению хватает проекта; незнакомое поле — отказ, а не молчание", () => {
    expect(YardDef.parse({ project: "site" })).toMatchObject({ project: "site", tags: [], numbers: {}, checks: {} });
    for (const bad of [{ project: "site", roles: {} }, { project: "site", tags: [{ name: "road", size: 4 }] }, { project: "site", pace: { quiet: "час" } }]) expect(YardDef.safeParse(bad).success).toBe(false);
  });
  it("место выше места: часть — под своей областью; сосед с тем же началом имени — нет", () => {
    expect([["system/endgame", "system/endgame.sekhema"], ["system", "system/walk"], ["system/walk", "system/walk~stuck"], ["system/walk", "system/walks"], ["system/walk", "system/walk"]].map(([a, b]) => isAbove(a!, b!))).toEqual([true, true, true, false, false]);
  });
  it("номер дела в действии зовётся ticket: id занят номером самого запроса", () => {
    const fields = Object.keys((z.toJSONSchema(yardDo.input, { io: "input" }) as { properties: object }).properties);
    expect([fields.includes("ticket"), fields.includes("id")]).toEqual([true, false]);
  });
});

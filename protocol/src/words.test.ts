import { describe, expect, it } from "vitest";
import { KIND_WORD, KINDS } from "./contracts/keys.ts";
import { MachinePart } from "./wire.ts";
import { MACHINE_PART_WORD, modelName, utcOf, utcWord } from "./words.ts";

describe("подпись модели", () => {
  it.each([
    ["claude-opus-5-5[1m]", "Opus 5.5"],
    ["claude-fable-5-2", "Fable 5.2"],
    ["claude-haiku-4-5-20251001", "Haiku 4.5"],
    ["claude-opus-5", "Opus 5"],
    ["claude-sonnet-5[1m]", "Sonnet 5"],
    ["gpt-5.1-codex", "gpt-5.1-codex"],
    ["gemini-3-pro", "gemini-3-pro"],
    ["my-claude-opus-5-5", "my-claude-opus-5-5"],
    [undefined, ""],
  ])("%s → %s", (model, name) => expect(modelName(model)).toBe(name));
});

// чьё: слово владельца в закреплённых секциях «Ресурсы и план» — аккаунт зовётся Gemini, Antigravity — харнес; тикет pmx6r0757-w526
it("у каждого вида аккаунта и каждой части машины — своё слово; час — с поясом", () => {
  expect(KINDS.map((k) => KIND_WORD[k])).toEqual(["Claude", "ChatGPT", "Gemini", "Kimi"]);
  expect(MachinePart.options.map((p) => MACHINE_PART_WORD[p])).toEqual(["Keeper", "Host", "Посредник"]);
  expect(utcWord(Date.UTC(2026, 11, 22, 9, 5))).toBe("2026-12-22 09:05 UTC");
  // чьё: page/d-shop — час называет и проверка проекта, тем же видом: службы читают его из её слов
  expect([utcOf("до 2026-12-22 09:05 UTC: прошло 4 ч из 24"), utcOf("прошло 4 ч из 24"), utcOf("до 2026-99-99 09:05 UTC")]).toEqual([Date.UTC(2026, 11, 22, 9, 5), undefined, undefined]);
});

import { describe, expect, it } from "vitest";
import { effortCarry, effortPick, effortsOf, type Model } from "./services.ts";

// Правило уровня усилия — дизайн «Усилие у каждого харнеса», слово владельца 21 дек.: «добей неизвестности и делай».
// Каталог — как его отдаёт служба ключей: уровни параметром у Claude и Codex, линия у Antigravity.
const opus: Model = { id: "claude-opus-5-5", efforts: ["low", "medium", "high", "xhigh", "max"] };
const sonnet: Model = { id: "claude-sonnet-4-6", efforts: ["low", "medium", "high", "max"] };
const haiku: Model = { id: "claude-haiku-4-5" };
const neon = ["low", "medium", "high", "xhigh"].map((level): Model => ({ id: `neon-${level}`, line: { name: "Neon", level, ...(level === "high" ? { main: true } : {}) } }));
const carbon = ["low", "high"].map((level): Model => ({ id: `carbon-${level}`, line: { name: "Carbon", level, ...(level === "low" ? { main: true } : {}) } }));
const all = [opus, sonnet, haiku, ...neon, ...carbon];

describe("уровень усилия — одно правило договора", () => {
  it("уровни модели: параметром — она сама; линия — модели линии; уровней нет — пусто", () => {
    expect(effortsOf(all, "claude-opus-5-5").map((l) => l.level)).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(effortsOf(all, "neon-low")).toEqual(neon.map((m) => ({ level: m.line!.level, model: m.id })));
    expect(effortsOf(all, "claude-haiku-4-5")).toEqual([]);
  });

  it("выбор уровня: у модели с параметром — effort, у линии — соседняя модель; чужой уровень — undefined (отказ bad_effort)", () => {
    expect(effortPick(all, "claude-opus-5-5", "xhigh")).toEqual({ effort: "xhigh" });
    expect(effortPick(all, "neon-high", "low")).toEqual({ model: "neon-low" });
    expect(effortPick(all, "claude-sonnet-4-6", "xhigh")).toBeUndefined();
    expect(effortPick(all, "claude-haiku-4-5", "low")).toBeUndefined();
  });

  it("смена модели: тот же уровень, если он у новой есть; нет — снят, у линии — её уровень по умолчанию", () => {
    expect(effortCarry(all, "claude-sonnet-4-6", "high")).toEqual({ model: "claude-sonnet-4-6", effort: "high" });
    expect(effortCarry(all, "claude-sonnet-4-6", "xhigh")).toEqual({ model: "claude-sonnet-4-6", effort: null });
    expect(effortCarry(all, "claude-haiku-4-5", "high")).toEqual({ model: "claude-haiku-4-5", effort: null });
    expect(effortCarry(all, "carbon-low", "high")).toEqual({ model: "carbon-high", effort: null });
    expect(effortCarry(all, "carbon-high", "medium")).toEqual({ model: "carbon-low", effort: null });
    // у линии без уровня по умолчанию — первая модель линии
    const flat = ["low", "high"].map((level): Model => ({ id: `flat-${level}`, line: { name: "Flat", level } }));
    expect(effortCarry(flat, "flat-high", "medium")).toEqual({ model: "flat-low", effort: null });
  });
});

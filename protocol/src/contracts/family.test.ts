// Семейство модели — одно правило флота: слова → модели, семейство — имя без чисел версии, последняя — наибольшие числа.
// чьё: дизайн «Семейство модели — память и роли мастерской» (слово владельца 16 дек.: «проблема что версия апдейтится»), эталоны 1–3.
// Вход эталона 1 — снимок трёх настоящих каталогов флота на 16 дек. 2026 (keys_models claude, chatgpt, gemini).
import { describe, expect, it } from "vitest";
import { findModels, latestModels, modelFamily, modelFits, modelVersion, type Offer } from "../index.ts";

const CLAUDE = ["claude-fable-5-2", "claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-fable-5-1", "claude-opus-5", "claude-sonnet-5", "claude-fable-5", "claude-opus-4-8", "claude-opus-4-7", "claude-sonnet-4-6", "claude-opus-4-6", "claude-opus-4-5-20251101", "claude-haiku-4-5-20251001"];
const CHATGPT = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5"];
const GEMINI = ["gemini-4-neon-high", "gemini-4-neon-xhigh", "gemini-4-neon-medium", "gemini-4-neon-low", "gemini-4-carbon-medium", "gemini-4-carbon-high", "gemini-4-carbon-low", "gemini-4-hydrogen-high", "gemini-4-hydrogen-xhigh", "gemini-4-hydrogen-medium", "gemini-4-hydrogen-low", "gemini-pro-orchestrator-neon", "gemini-pro-orchestrator", "gemini-pro-orchestrator-argon", "claude-opus-5-5-low", "claude-opus-5-5-medium", "claude-opus-5-5-high", "claude-sonnet-5-5-low", "claude-sonnet-5-5-medium", "claude-sonnet-5-5-high"];
const offers = (more: Offer[] = []): Offer[] => [...CLAUDE.map((model) => ({ key: "claude", model })), ...CHATGPT.map((model) => ({ key: "chatgpt", model })), ...GEMINI.map((model) => ({ key: "gemini", model })), ...more];
/** «/model слова»: что встанет в документ. */
const pick = (words: string, all = offers()) => latestModels(findModels(words, all)).map((o) => `${o.key}/${o.model}`);

describe("семейство модели", () => {
  it("семейство — имя без чисел версии; версия — числа группами; дата из восьми цифр — не версия; пометка окна снимается", () => {
    expect([modelFamily("claude-opus-5-5"), modelFamily("gpt-6.3-astra"), modelFamily("gemini-4-neon-high"), modelFamily("claude-opus-4-5-20251101"), modelFamily("claude-opus-5-5[1m]")]).toEqual(["claude-opus", "gpt-astra", "gemini-neon-high", "claude-opus", "claude-opus"]);
    expect([modelVersion("claude-opus-5-5"), modelVersion("gpt-6.3-astra"), modelVersion("claude-opus-4-5-20251101"), modelVersion("claude-fable-5"), modelVersion("claude-opus-5-5[1m]")]).toEqual([[5, 5], [6, 3], [4, 5], [5], [5, 5]]);
    // слова — целыми словами имени, версия не важна
    expect([modelFits("gpt astra", "gpt-6.3-astra"), modelFits("gpt astra", "gpt-7-astra"), modelFits("sol", "gpt-6.2-sol"), modelFits("sol", "gpt-6-solar"), modelFits("neon", "claude-sonnet-5-5-high"), modelFits("", "gpt-6.3-astra")]).toEqual([true, true, true, false, false, false]);
  });

  it("эталон 1 · слова семейства → последняя версия по каталогу: opus, fable, astra; новая версия в каталоге — она, код тот же", () => {
    expect([pick("opus"), pick("fable"), pick("astra"), pick("sol")]).toEqual([["claude/claude-opus-5-5"], ["claude/claude-fable-5-2"], ["chatgpt/gpt-6.3-astra"], ["chatgpt/gpt-6.2-sol"]]);
    expect(pick("astra", offers([{ key: "chatgpt", model: "gpt-6.4-astra" }]))).toEqual(["chatgpt/gpt-6.4-astra"]);
    expect(pick("opus", offers([{ key: "claude", model: "claude-opus-5-6" }]))).toEqual(["claude/claude-opus-5-6"]);
  });

  it("эталон 2 · слова на несколько семейств — найденное как есть; уточнённые слова — одна модель; семейство, равное словам, выигрывает у частичного", () => {
    expect(pick("neon").sort()).toEqual(["gemini/gemini-4-neon-high", "gemini/gemini-4-neon-low", "gemini/gemini-4-neon-medium", "gemini/gemini-4-neon-xhigh", "gemini/gemini-pro-orchestrator-neon"]);
    expect(pick("neon-high")).toEqual(["gemini/gemini-4-neon-high"]);
    expect(pick("gpt astra", [{ key: "chatgpt", model: "gpt-6.3-astra" }, { key: "chatgpt", model: "gpt-6.3-astra-mini" }, { key: "chatgpt", model: "gpt-6.2-astra" }])).toEqual(["chatgpt/gpt-6.3-astra"]);
  });

  it("эталон 3 · точное имя выигрывает у слов: версия закреплена, хотя в каталоге есть новее", () => {
    expect(pick("claude-opus-5")).toEqual(["claude/claude-opus-5"]);
  });
});

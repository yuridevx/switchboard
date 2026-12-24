// Значок семейства модели: семейство узнаётся по имени модели, версия его не меняет.
// чьё: закреплённая секция «Значок семейства модели — у сессии и субагента».
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ModelIcon, familyWord as modelFamily } from "./ModelIcon.tsx";

describe("значок семейства модели", () => {
  afterEach(cleanup);
  it.each([
    ["claude-fable-5-2", "Fable"], ["claude-opus-5-5", "Opus"], ["claude-sonnet-5-5", "Sonnet"], ["claude-haiku-5-5", "Haiku"],
    ["gpt-6.2-astra", "Astra"], ["gpt-6.2-sol", "Sol"], ["gpt-6-luna", "Luna"], ["gemini-4-neon-high", "Neon"], ["google/gemini-4-carbon", "Carbon"],
    ["k3.1-pro", "K3 Pro"], ["k3.2-flash", "K3 Flash"], ["k3-256k", "K3"], ["kimi-for-coding", "Kimi"], ["muse-wonder-1.0", "Muse Wonder"], ["orca/orcacyber-zero-1.5", "Orca"], ["orca/deepseek-v4", "Orca"], ["deepseek-v4", "DeepSeek"],
  ])("%s → %s", (model, family) => expect(modelFamily(model)).toBe(family));

  it("версия семейство не меняет; незнакомое семейство — общий значок, модели нет — значка нет", () => {
    expect(modelFamily("claude-opus-4-1")).toBe(modelFamily("claude-opus-5-5"));
    expect(modelFamily("glm-5.3")).toBeUndefined();
    const mark = (model?: string) => render(<ModelIcon model={model} />).container.querySelector(".modelmark");
    expect(mark("claude-fable-5-2")!.querySelector("svg")!.getAttribute("class")).toContain("feather");
    expect(mark("glm-5.3")!.querySelector("svg")!.getAttribute("class")).toContain("cpu");
    expect(mark()).toBeNull();
  });
});

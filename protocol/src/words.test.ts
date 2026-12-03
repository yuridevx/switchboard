import { describe, expect, it } from "vitest";
import { modelName } from "./words.ts";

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

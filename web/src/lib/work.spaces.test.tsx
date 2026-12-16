// Список «Работа» на моке большого проекта: неймспейсы и поиск (правило — @sb/protocol), короткий позывной, значок семейства модели.
// чьё: дизайн «неймспейсы, поиск и переходы между сессиями» (слово владельца 10 дек.: «делай и в прод»).
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { found, spacesOf } from "@sb/protocol";
import { createMock } from "../mock/fleet.ts";
import { ModelIcon, familyWord as modelFamily } from "./ModelIcon.tsx";
import { shortCall } from "./work.ts";

describe("неймспейсы на большом проекте мока", () => {
  it("проект POE2 мока: 51 корневая строка → 9 папок и 5 одиночных — 14 строк свёрнутого проекта", () => {
    const m = createMock({ now: () => 1_800_000_000_000, live: false, latency: 0, farm: true });
    const roots = Object.values(m.state.sessions).filter((s) => s.spec.project === "farm" && !s.spec.parent).map((s) => s.callsign);
    const r = spacesOf(roots, (c) => c);
    expect(roots).toHaveLength(51);
    expect(r.head).toBe("poe2-");
    expect(r.spaces.map((sp) => sp.space)).toEqual(["cdesign", "cto", "delo", "duty", "job", "judge", "op", "own", "tester"]);
    expect(r.rest.map((c) => shortCall(c, r.head))).toEqual(["chat-tokens@server", "arch@server", "critic@server", "fight-ctl@server", "done-check@server"]);
    // «judge» в названии или позывном: все судьи мока, включая дочернего судью билда
    expect(Object.values(m.state.sessions).filter((x) => found(x, "judge")).length).toBe(11);
    m.stop();
  });
});

describe("значок семейства модели", () => {
  afterEach(cleanup);
  it.each([
    ["claude-fable-5-2", "Fable"], ["claude-opus-5-5", "Opus"], ["claude-sonnet-5-5", "Sonnet"], ["claude-haiku-5-5", "Haiku"],
    ["gpt-6.2-astra", "Astra"], ["gpt-6.2-sol", "Sol"], ["gpt-6-luna", "Luna"], ["gemini-4-neon-high", "Neon"], ["google/gemini-4-carbon", "Carbon"],
    ["muse-wonder-1.0", "Muse Wonder"], ["orca/orcacyber-zero-1.5", "Orca"], ["orca/deepseek-v4", "Orca"], ["deepseek-v4", "DeepSeek"],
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

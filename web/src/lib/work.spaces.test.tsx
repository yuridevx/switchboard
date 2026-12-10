// Правила списка «Работа» на своём входе: неймспейсы-папки из слов позывного, поиск по названию и позывному, значок семейства модели.
// чьё: дизайн «неймспейсы, поиск и переходы между сессиями» (слово владельца 10 дек.: «делай и в прод»).
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionRow } from "@sb/protocol";
import { createMock } from "../mock/fleet.ts";
import { ModelIcon, modelFamily } from "./ModelIcon.tsx";
import { found, shortCall, type Space, spacesOf } from "./work.ts";

const calls = (names: string[]) => names.map((n) => `${n}@server`);
const of = (names: string[]) => spacesOf(calls(names), (c) => c);
/** Папка словами: имя, свои строки и подпапки. */
const shape = (sp: Space<string>): unknown => ({ [sp.space]: [...sp.spaces.map(shape), ...sp.items.map((c) => c.slice(0, c.indexOf("@")))] });

describe("неймспейсы — папки из слов позывного", () => {
  it("начало, общее всем именам, пропускается: папки идут со следующего слова", () => {
    const r = of(["poe2-judge-boss", "poe2-judge-crowd", "poe2-arch"]);
    expect(r.head).toBe("poe2-");
    expect(r.spaces.map(shape)).toEqual([{ judge: ["poe2-judge-boss", "poe2-judge-crowd"] }]);
    expect(r.rest).toEqual(["poe2-arch@server"]);
    expect(shortCall("poe2-judge-boss@server", r.head)).toBe("judge-boss@server");
  });

  it("общего начала нет — ничего не пропущено; имя из одного общего слова началом не считается", () => {
    expect(of(["code", "code-2", "vizmem"]).head).toBe("");
    // «job» — и имя сессии, и слово папки: оно не пропускается, иначе у сессии job не осталось бы имени
    const r = of(["job", "job-2", "job-perf"]);
    expect(r.head).toBe("");
    expect(r.spaces.map(shape)).toEqual([{ job: ["job", "job-2", "job-perf"] }]);
    expect(shortCall("job@server", r.head)).toBe("job@server");
  });

  it("папку собирает слово у двух и больше строк; одиночки остаются строками в прежнем порядке", () => {
    const r = of(["x-own-b", "x-zed", "x-own-a", "x-arch"]);
    expect(r.spaces.map(shape)).toEqual([{ own: ["x-own-b", "x-own-a"] }]);
    expect(r.rest).toEqual(calls(["x-zed", "x-arch"]));
  });

  it("папки вложены: слово второго уровня у двух строк — подпапка; подпапки стоят перед строками папки, папки — по алфавиту", () => {
    const r = of(["x-judge-boss", "x-judge-path-neon", "x-judge-path-opus", "x-judge-town-a", "x-judge-town-b", "x-delo", "x-delo-2"]);
    expect(r.spaces.map(shape)).toEqual([
      { delo: ["x-delo", "x-delo-2"] },
      { judge: [{ path: ["x-judge-path-neon", "x-judge-path-opus"] }, { town: ["x-judge-town-a", "x-judge-town-b"] }, "x-judge-boss"] },
    ]);
    expect(r.spaces[1]!.spaces[0]!.prefix).toBe("x-judge-path");
  });

  it("папка с единственной подпапкой и без своих строк сливается с ней: имя — через дефис", () => {
    const r = of(["x-code-design-list", "x-code-design-plan", "x-arch"]);
    expect(r.spaces.map(shape)).toEqual([{ "code-design": ["x-code-design-list", "x-code-design-plan"] }]);
    expect(r.spaces[0]!.prefix).toBe("x-code-design");
  });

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

describe("поиск по списку", () => {
  const s = { title: "Судья встреч: бой с боссом", callsign: "poe2-judge-boss-neon@server" } as SessionRow;
  it.each([["судья neon", true], ["JUDGE", true], ["  боссом   poe2 ", true], ["судья opus", false], ["", true]])("«%s» → %s", (q, hit) => expect(found(s, q)).toBe(hit));
  it("сессия без названия находится по позывному", () => expect(found({ callsign: "arch@server" } as SessionRow, "arch")).toBe(true));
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

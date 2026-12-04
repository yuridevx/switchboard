import { describe, expect, it } from "vitest";
import { fixed, PartState, under } from "./docs.ts";

describe("правила договора документов", () => {
  it("место лежит в месте: корень держит всё, место — себя и то, что ниже", () => {
    expect(under("", "at/code")).toBe(true);
    expect(under("at/code", "at/code")).toBe(true);
    expect(under("at/code", "at/code/designs")).toBe(true);
    expect(under("at/code", "at")).toBe(false);
  });
  it("сосед с общим началом имени в место не входит", () => {
    expect(under("at/code", "at/codex")).toBe(false);
    expect(under("at/code", "at/codex/designs")).toBe(false);
  });
  it("часть закреплена в любом состоянии, кроме «ждёт слова»", () => {
    expect(PartState.options.filter((state) => fixed({ state }))).toEqual(["ok", "bad", "work", "none"]);
  });
});

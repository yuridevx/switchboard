// Неймспейсы и поиск по списку сессий на своём входе.
// чьё: дизайн «неймспейсы, поиск и переходы между сессиями» (слово владельца 10 дек.: «делай и в прод»).
import { describe, expect, it } from "vitest";
import { found, type Space, spaceItems, spacesOf } from "./spaces.ts";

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
  });

  it("общего начала нет — ничего не пропущено; имя из одного общего слова началом не считается", () => {
    expect(of(["code", "code-2", "vizmem"]).head).toBe("");
    // «job» — и имя сессии, и слово папки: оно не пропускается, иначе у сессии job не осталось бы имени
    const r = of(["job", "job-2", "job-perf"]);
    expect(r.head).toBe("");
    expect(r.spaces.map(shape)).toEqual([{ job: ["job", "job-2", "job-perf"] }]);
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
    // счёт папки — со вложенными
    expect(spaceItems(r.spaces[1]!)).toHaveLength(5);
  });

  it("папка с единственной подпапкой и без своих строк сливается с ней: имя — через дефис", () => {
    const r = of(["x-code-design-list", "x-code-design-plan", "x-arch"]);
    expect(r.spaces.map(shape)).toEqual([{ "code-design": ["x-code-design-list", "x-code-design-plan"] }]);
    expect(r.spaces[0]!.prefix).toBe("x-code-design");
  });
});

describe("поиск по списку", () => {
  const s = { title: "Судья встреч: бой с боссом", callsign: "poe2-judge-boss-neon@server" };
  it.each([["судья neon", true], ["JUDGE", true], ["  боссом   poe2 ", true], ["судья opus", false], ["", true]])("«%s» → %s", (q, hit) => expect(found(s, q)).toBe(hit));
  it("сессия без названия находится по позывному", () => expect(found({ callsign: "arch@server" }, "arch")).toBe(true));
});

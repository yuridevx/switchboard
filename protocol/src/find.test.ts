// Поиск по списку сессий на своём входе.
// чьё: дизайн «неймспейсы, поиск и переходы между сессиями» (слово владельца 10 дек.: «делай и в прод»).
import { describe, expect, it } from "vitest";
import { found } from "./find.ts";

describe("поиск по списку", () => {
  const s = { title: "Судья встреч: бой с боссом", callsign: "poe2-judge-boss-neon@server" };
  it.each([["судья neon", true], ["JUDGE", true], ["  боссом   poe2 ", true], ["судья opus", false], ["", true]])("«%s» → %s", (q, hit) => expect(found(s, q)).toBe(hit));
  it("сессия без названия находится по позывному", () => expect(found({ callsign: "arch@server" }, "arch")).toBe(true));
});

import { describe, expect, it } from "vitest";
import { splitPiece } from "./machine.ts";

describe("имя кусочка", () => {
  it("репозиторий и папка в нём; вложенная папка — целиком", () => {
    expect(splitPiece("team/profiles/ops")).toEqual({ repo: "team/profiles", folder: "ops" });
    expect(splitPiece("team/profiles/ops/night")).toEqual({ repo: "team/profiles", folder: "ops/night" });
  });
  it("короткое имя — не кусочек", () => {
    for (const id of ["", "team", "team/profiles", "team/profiles/", "team//ops"]) expect(splitPiece(id)).toBeNull();
  });
  it("выход из папки — не кусочек", () => {
    for (const id of ["team/profiles/..", "team/profiles/../other", "team/profiles/ops/../..", "../profiles/ops", "team/profiles/."]) expect(splitPiece(id)).toBeNull();
  });
});

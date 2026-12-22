import { expect, it } from "vitest";
import { nPoints, nTools } from "./time.ts";

it("числительные склоняются одной функцией", () => {
  expect([1, 2, 4, 5, 11, 21, 24, 112].map(nPoints)).toEqual(["1 точка", "2 точки", "4 точки", "5 точек", "11 точек", "21 точка", "24 точки", "112 точек"]);
  expect(nTools(24)).toBe("24 инструмента");
});

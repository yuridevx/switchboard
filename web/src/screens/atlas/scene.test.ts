import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { sceneOf, useScene } from "./scene.ts";

const PAGE = `<svg id="logo"></svg><svg data-sheet="keep" data-name="Сколько живёт"><g data-part="all" data-name="2 дня" data-at="600 700 80" data-tip="Остальные"/><g data-part="#deep" data-at="100 100 50"/></svg><svg aria-label="слон всё помнит"><g data-part="page/skills" data-at="1 2 60" data-n="2"/><g data-part="page/boards" data-at="3 4 60" data-n="1"/></svg>`;
it("главный лист страницы — первый рисунок с предметами, вложенный — по имени", () => {
  expect(sceneOf(PAGE, "")!.things.map((t) => [t.id, t.to])).toEqual([["boards", "page/boards"], ["skills", "page/skills"]]);
  const keep = sceneOf(PAGE, "", "keep")!;
  expect([keep.title, keep.things.map((t) => [t.id, t.title, t.to])]).toEqual(["Сколько живёт", [["all", "2 дня", undefined], ["#deep", undefined, "#deep"]]]);
  expect(sceneOf(PAGE, "", "нет")).toBeUndefined();
});
// чьё: совет о поезде 83 (w1464) — краски один раз не прочлись, и рисунков не было до перезагрузки страницы
it("краски не прочлись — рисунка нет; открыли снова — есть", async () => {
  let down = true;
  vi.spyOn(apiModule, "getText").mockImplementation(async (url) => { if (!url.endsWith("art.css")) return PAGE; if (down) throw new Error("сайт ответил 502"); return ""; });
  const first = renderHook(() => useScene("https://site.test/a.html"));
  await waitFor(() => expect(first.result.current).toBeNull());
  first.unmount();
  down = false;
  const again = renderHook(() => useScene("https://site.test/a.html"));
  await waitFor(() => expect(again.result.current?.things.length).toBe(2));
  vi.restoreAllMocks();
});

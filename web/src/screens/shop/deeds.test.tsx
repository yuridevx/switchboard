// Дела рядом с картой. чьё: свежий взгляд 24 дек. — из 273 вопросов владельца 48 % об одном деле, а на первом экране дел не было; условия — приёмка code-front.
import { fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { reads } from "../../reads.ts";
import { all, open, path, seat, seen, served, shopTests, text } from "./test-shop.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
shopTests();

const HOUR = 3_600_000, PAGE = "https://shield-a1b2c3d4e5f6g7h8-s.example.app";
/** Доски «Арены» — только эти тикеты; сайты — эти. */
const boards = (tickets: object[], ended: object[], sites: object[] = []) => served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => (b.name === "problems" ? { ...b, tickets, ended } : { ...b, tickets: [], ended: [] })) } : def === "sites.fresh" ? { sites } : r));
const t = (n: number, more: object = {}) => ({ id: `arena-w${n}`, board: "problems", title: `Кусок ${n}`, state: "taken", holder: "coder-2@server", since: Date.now() - HOUR, moved: Date.now() - HOUR, ...more }), id = (n: number) => `arena-w${n}`;
const done = (n: number) => t(n, { state: "closed", outcome: "done", holder: undefined }), deed = (n: number, title: string, pieces: number[], more: object = {}) => t(n, { title, pieces: { all: pieces.map(id) }, ...more });
/** Строка дела: имя, счёт, когда. */
const rows = () => all(".deed").map((x) => [x.querySelector("b")!.textContent, ...[...x.querySelectorAll(":scope > span")].map((y) => y.textContent)]);

describe("дела рядом с картой", () => {
  it("строка — что с делом: в работе, стоит, раньше какого дня не кончится, готово; своя мера дела — его остаток; порядок — как у раздела «Дела»", async () => {
    seat("coder", { state: "busy" });
    seat("coder-2");
    const T = Date.now();
    boards([
      deed(900, "Готовое дело", [1, 2]), deed(901, "Дело с мерой: части кончились", [3, 4], { waits: ["check:after"], due: T + 24 * HOUR, term: { at: T + 24 * HOUR, or: "проверить" } }),
      deed(902, "Стоячее дело", [5, 6], { holder: undefined, state: "free" }), t(6, { holder: undefined, state: "free", stands: T - 2 * HOUR }),
      deed(903, "Дизайн «Щит»: держит удар", [7, 8, 9]), t(8, { holder: "coder@server" }), t(9, { holder: undefined, state: "free" }),
    ], [1, 2, 3, 4, 5, 7].map(done));
    open("/workshop/arena");
    await seen(".deed");
    expect(rows()).toEqual([["Щит", "1/3", "сейчас"], ["Стоячее дело", "1/2", "стоит"], ["Дело с мерой", "2/3", "завтра"], ["Готовое дело", "2/2", "готово"]]);
    expect(all(".deed > a:first-child > .tmk").map((x) => x.className)).toEqual(["tmk work", "tmk stuck", "tmk wait", "tmk done"]);
    expect(all(".deeds h2 b").map((x) => x.textContent)).toEqual(["4 дела"]);
    fireEvent.click(all(".deed > a:first-child")[0]);
    await waitFor(() => expect(path()).toBe("/workshop/arena/t/arena-w903"));
  });
  // чьё: приёмка code-front 24 дек. — одна сессия ведёт несколько дел и выкладывает страницы не о них: связь — адрес в самом деле, а не «кто выложил»
  it("«посмотреть» — страница, которую назвало само дело; не названная ни одним стоит под списком, хотя выложил её тот же, кто ведёт дело", async () => {
    boards([deed(903, "Дизайн «Щит»: держит удар", [7, 9], { refs: ["page/rewind", PAGE] }), t(9), deed(904, "Без страницы", [7, 10]), t(10)], [done(7)], [{ name: "shield", title: "Щит: прототип", url: `${PAGE}/`, by: "coder-2@server", at: Date.now() }, { name: "loose", title: "Другое", url: "https://loose-a1b2c3d4e5f6g7h8-s.example.app/", by: "coder-2@server", at: Date.now() }]);
    open("/workshop/arena");
    await waitFor(() => expect(text(".look a > .trunc")).toEqual(["Другое"]));
    expect(all(".deed").map((x) => x.querySelector<HTMLAnchorElement>("a + a")?.href)).toEqual([`${PAGE}/`, undefined]);
    expect(document.querySelector(".deed a + a")!.getAttribute("aria-label")).toBe("Посмотреть: Щит");
  });
  it("дел много — шестнадцать и «ещё N» в раздел «Дела», на телефоне пять; «ещё 1» не бывает: лишнее дело стоит само", async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => deed(1000 + i, `Дело номер ${i}`, [7, 9])), said = () => [all(".deed").length, text(".deed-more"), document.querySelector(".deed-more")?.getAttribute("href")];
    boards([...many(60), t(9)], [done(7)]);
    const first = open("/workshop/arena");
    await seen(".deed");
    expect(said()).toEqual([16, ["ещё 44"], "/workshop/arena/deeds"]);
    first.unmount();
    vi.spyOn(window, "matchMedia").mockImplementation(((q: string) => ({ matches: /max-width: 860px|coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never);
    const phone = open("/workshop/arena");
    await seen(".deed");
    expect(said()).toEqual([5, ["ещё 55"], "/workshop/arena/deeds"]);
    phone.unmount();
    vi.restoreAllMocks();
    reads.clear();
    boards([...many(17), t(9)], [done(7)]);
    open("/workshop/arena");
    await waitFor(() => expect([all(".deed").length, all(".deed-more").length]).toEqual([17, 0]));
  });
});

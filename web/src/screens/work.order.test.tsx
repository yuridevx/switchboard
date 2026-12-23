// Порядок проектов в списке: заголовок тянут настоящим жестом (lib/drag.ts), раскладка — столбиком. Чьё: слово владельца 23 дек. — «нужна фича реордерить проекты».
import { act as flush, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { peopleList, prefsGet, prefsSet, projectSet, sessionUpdate } from "@sb/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
import * as apiModule from "../api.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import { reads } from "../reads.ts";
import { Work } from "./Work.tsx";

/** Заголовки в тесте стоят столбиком от TOP: выше и у нижнего края список прокручивался бы сам. */
const ROW = 40, TOP = 100, pane = () => document.querySelector<HTMLElement>('[aria-label="Работа"]')!;
const projects = () => [...pane().querySelectorAll<HTMLElement>("[data-drop-group]")].map((x) => x.querySelector(".grp .name")!.textContent);
const head = (name: string) => [...pane().querySelectorAll<HTMLElement>(".proj > .grp")].find((x) => x.querySelector(".name")!.firstChild!.textContent === name)!;
const lines = () => pane().querySelectorAll(".rowwrap").length;
const at = (y: number, pointerType = "mouse") => ({ pointerType, button: 0, clientX: 90, clientY: y });
/** Взять заголовок: дальше на экране одни заголовки, по ROW каждый. */
async function lift(name: string) {
  fireEvent.pointerDown(head(name), at(400));
  flush(() => void fireEvent.pointerMove(window, at(430)));
  await waitFor(() => expect(pane().querySelector(".proj.dragging")).toBeTruthy());
}
/** Навести на верхнюю половину to-го заголовка сверху и дождаться линии. */
async function over(to: number) {
  flush(() => void fireEvent.pointerMove(window, at(TOP + to * ROW + 5)));
  await waitFor(() => expect(line()).toBe(to));
}
/** Над каким по счёту заголовком линия места. */
const line = () => { const l = pane().querySelector<HTMLElement>(".dragline"); return l && (parseFloat(l.style.top) - pane().querySelector(".dragbox")!.scrollTop - TOP) / ROW; };
/** Отпустить: браузер шлёт следом щелчок, и жест его гасит. */
const drop = (type = "mouse", on: Element = document.body) => { flush(() => void fireEvent.pointerUp(window, at(400, type))); fireEvent.click(on); };
const saves = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([d]) => d === prefsSet).map(([, x]) => x);

beforeEach(async () => {
  await fleetUp();
  setLocal("work.filter", "all" as never);
  // заголовки стоят столбиком сверху вниз; список — во всю их высоту
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const all = [...document.querySelectorAll('[data-drag-group="projects"]')], i = all.indexOf(this.closest('[data-drag-group="projects"]')!), [top, bottom] = i < 0 ? [0, 800] : [TOP + i * ROW, TOP + (i + 1) * ROW];
    return { top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) };
  });
  page(<Work />, "/work/docs@laptop", "/work/:callsign?");
  await waitFor(() => expect(projects()).toEqual(["Бот", "Инфра", "Исследования", "Сайт", "Switchboard"]));
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("проект тянут за заголовок", () => {
  it("на время переноса — одни заголовки; лёг перед тем, над кем отпустили; порядок — настройка человека, о сессиях ни одной просьбы", async () => {
    const spy = vi.spyOn(apiModule.api, "call"), was = lines();
    await lift("Сайт");
    expect(lines()).toBe(0);
    await over(1);
    drop();
    await waitFor(() => expect(projects()).toEqual(["Бот", "Сайт", "Инфра", "Исследования", "Switchboard"]));
    expect(lines()).toBe(was);
    expect(saves(spy)).toEqual([{ name: "projects", value: ["bot", "site", "infra", "research", "sb"] }]);
    expect(spy.mock.calls.filter(([d]) => d === sessionUpdate)).toEqual([]);
  });
  it("Esc, бросок на прежнее место и отпускание без сдвига — порядок прежний, записи нет", async () => {
    const spy = vi.spyOn(apiModule.api, "call"), was = projects();
    await lift("Инфра");
    await over(4);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(lines()).toBeGreaterThan(0));
    drop();
    await lift("Инфра");
    await over(2);
    drop();
    // палец: взял, подержал и отпустил
    fireEvent.pointerDown(head("Инфра"), at(400, "touch"));
    await waitFor(() => expect(pane().querySelector(".proj.dragging")).toBeTruthy());
    drop("touch");
    await waitFor(() => expect(lines()).toBeGreaterThan(0));
    expect([projects(), saves(spy)]).toEqual([was, []]);
  });
  // источник: Safari на iPhone не слушает подписанного уже во время касания — взятую строку увела бы прокрутка списка
  it("палец: до удержания список прокручивается, взятая строка его держит — тем слушателем, что стоял до касания", async () => {
    const late = [window, document, pane(), pane().querySelector(".dragbox")!].map((x) => vi.spyOn(x, "addEventListener"));
    const moved = () => !fireEvent(head("Инфра"), new Event("touchmove", { bubbles: true, cancelable: true }));
    fireEvent.pointerDown(head("Инфра"), at(400, "touch"));
    expect(moved()).toBe(false);
    await waitFor(() => expect(pane().querySelector(".proj.dragging")).toBeTruthy());
    expect(moved()).toBe(true);
    drop("touch");
    expect(moved()).toBe(false);
    expect(late.flatMap((x) => x.mock.calls.map((c) => c[0])).filter((x) => x === "touchmove")).toEqual([]);
  });
  it("«Отменить» возвращает порядок, каким он был записан", async () => {
    const was = projects();
    await lift("Switchboard");
    await over(0);
    drop();
    await waitFor(() => expect(projects()[0]).toBe("Switchboard"));
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(await screen.findByRole("button", { name: "Отменить" }));
    await waitFor(() => expect(projects()).toEqual(was));
    expect(saves(spy)).toEqual([{ name: "projects", value: [] }]);
  });
  it("что свёрнуто и раскрыто, перенос не меняет; отпускание — не щелчок по заголовку", async () => {
    fireEvent.click(head("Инфра").querySelector("button.chev")!);
    const was = getLocal<string[]>("work.closed", []), n = lines();
    await lift("Инфра");
    await over(0);
    drop("mouse", head("Инфра"));
    await waitFor(() => expect(projects()[0]).toBe("Инфра"));
    expect([getLocal<string[]>("work.closed", []), lines()]).toEqual([was, n]);
  });
  it("заголовок-корневая: перенесли — её разговор не открылся, нажали — открылся", async () => {
    void apiModule.api.call(projectSet, { project: "infra", root: "ingest@server" });
    await waitFor(() => expect(head("Инфра").dataset.call).toBe("ingest@server"));
    const openHere = () => head("Инфра").getAttribute("aria-current");
    await lift("Инфра");
    await over(0);
    drop("mouse", head("Инфра"));
    await waitFor(() => expect(projects()[0]).toBe("Инфра"));
    expect(openHere()).toBeNull();
    await waitFor(() => (fireEvent.click(head("Инфра")), expect(openHere()).toBe("true")));
  });
  it("при поиске не тянется; «Без проекта» не тянется никогда и стоит последним", async () => {
    flush(() => apiModule.mock!.setRow("docs@laptop", { spec: { name: "docs", cwd: "~" } }));
    await waitFor(() => expect(projects().at(-1)).toBe("Без проекта"));
    const grab = async (name: string) => { const h = head(name); fireEvent.pointerDown(h, at(400)); flush(() => void fireEvent.pointerMove(window, at(500))); const up = !!pane().querySelector(".proj.dragging"); drop(); return up; };
    expect(await grab("Без проекта")).toBe(false);
    // ниже последнего — всё равно перед «Без проекта»
    await lift("Бот");
    await over(4);
    flush(() => void fireEvent.pointerMove(window, at(700)));
    await waitFor(() => expect(line()).toBe(5));
    drop();
    await waitFor(() => expect(projects()).toEqual(["Инфра", "Исследования", "Сайт", "Switchboard", "Бот", "Без проекта"]));
    fireEvent.change(screen.getByLabelText("Поиск сессии"), { target: { value: "a" } });
    expect(await grab("Инфра")).toBe(false);
  });
});

describe("порядок без мыши и с другого устройства", () => {
  const menu = async (project: string, item: string) => { fireEvent.click(screen.getByRole("button", { name: `Действия с проектом ${project}` })); fireEvent.click(await screen.findByRole("menuitem", { name: item })); };
  it("меню: «Ниже» и «Выше» — на одно место; первому выше некуда — записи нет", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    await menu("Инфра", "Ниже");
    await waitFor(() => expect(projects().slice(1, 3)).toEqual(["Исследования", "Инфра"]));
    await menu("Инфра", "Выше");
    await waitFor(() => expect(projects().slice(1, 3)).toEqual(["Инфра", "Исследования"]));
    await menu("Бот", "Выше");
    expect(saves(spy)).toHaveLength(2);
  });
  it("фильтр спрятал проекты: переставили видимые — спрятанные своего места не потеряли", async () => {
    setLocal("work.filter", "mine" as never);
    await waitFor(() => expect(projects().length).toBeGreaterThan(1));
    const spy = vi.spyOn(apiModule.api, "call"), seen = projects();
    await menu(seen[0], "Ниже");
    await waitFor(() => expect(projects().slice(0, 2)).toEqual([seen[1], seen[0]]));
    expect([...(saves(spy)[0] as { value: string[] }).value].sort()).toEqual(["bot", "infra", "research", "sb", "site"]);
  });
  it("порядок сменили на другом устройстве — здесь он тот же", async () => {
    void apiModule.api.call(prefsSet, { name: "projects", value: ["sb", "site"] });
    await waitFor(() => expect(projects()).toEqual(["Switchboard", "Сайт", "Бот", "Инфра", "Исследования"]));
    expect(reads.getQueryData(["prefs.get", {}])).toMatchObject({ values: { projects: ["sb", "site"] } });
  });
  // чьё: замечание хозяйки страницы 23 дек. — нажатие заголовка запоминало прокрутку, и чужой порядок отбрасывал к ней список
  it("заголовок только нажали, список прокрутили, порядок пришёл с другого устройства — прокрутка прежняя", async () => {
    const box = pane().querySelector(".dragbox")!;
    fireEvent.pointerDown(head("Инфра"), at(400));
    drop("mouse", head("Инфра"));
    box.scrollTop = 170;
    void apiModule.api.call(prefsSet, { name: "projects", value: ["sb"] });
    await waitFor(() => expect(projects()[0]).toBe("Switchboard"));
    expect(box.scrollTop).toBe(170);
  });
  // чьё: сверка снимков 23 дек. — настройки пришли раньше имён, проекты встали по именам, а список остался прокрученным к прежнему месту
  it("имена проектов пришли последними — список встал заново и показан с начала", async () => {
    cleanup();
    reads.clear();
    let named = () => {};
    const wait = new Promise<void>((r) => (named = r)), real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o: any) => { if (def === peopleList) await wait; return real(def, input, o); }) as never);
    page(<Work />, "/work/docs@laptop", "/work/:callsign?");
    await waitFor(() => { expect(projects()[0]).toBe("bot"); expect(reads.getQueryData(["prefs.get", {}])).toBeTruthy(); });
    const box = pane().querySelector(".dragbox")!;
    box.scrollTop = 170;
    named();
    await waitFor(() => expect(projects()[0]).toBe("Бот"));
    expect(box.scrollTop).toBe(0);
  });
  it("проект исчез, пока ложился, — страница цела", async () => {
    await lift("Бот");
    await over(3);
    flush(() => { fireEvent.pointerUp(window, at(400)); apiModule.mock!.setRow("cto@server", null); apiModule.mock!.setRow("show@server", null); });
    await waitFor(() => expect(projects()).toEqual(["Инфра", "Исследования", "Сайт", "Switchboard"]));
    expect(lines()).toBeGreaterThan(0);
  });
  // чьё: замечание хозяйки страницы 23 дек. — первая же запись стёрла бы настоящий порядок
  it("настройки не прочитаны — не тянется, «Выше» и «Ниже» не нажать, записи нет", async () => {
    cleanup();
    reads.clear();
    const real = apiModule.api.call.bind(apiModule.api), spy = vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o: any) => { if (def === prefsGet) throw new Error("настройки не ответили"); return real(def, input, o); }) as never);
    page(<Work />, "/work/docs@laptop", "/work/:callsign?");
    await waitFor(() => expect(projects()).toContain("Инфра"));
    fireEvent.pointerDown(head("Инфра"), at(400));
    flush(() => void fireEvent.pointerMove(window, at(500)));
    expect(pane().querySelector(".proj.dragging")).toBeNull();
    drop();
    fireEvent.click(screen.getByRole("button", { name: "Действия с проектом Инфра" }));
    for (const item of ["Выше", "Ниже"]) expect((await screen.findByRole("menuitem", { name: item })).hasAttribute("disabled")).toBe(true);
    expect(saves(spy)).toEqual([]);
  });
});

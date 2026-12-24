// «Работа»: корневая сессия проекта — сам его заголовок. Мок отвечает по договору: корневая записана у проекта постоянным номером.
import { atOf, projectSet, sessionUpdate } from "@sb/protocol";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { setLocal } from "../lib/local.ts";
import { reads } from "../reads.ts";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

type Drop = { id: string; before: string | null; group: string; into?: string };
const dragged = vi.hoisted(() => ({ drop: null as null | ((d: Drop) => void) }));
vi.mock("../lib/drag.ts", () => ({
  EDGE_PX: 48,
  useRowDrag: (o: { onDrop: (d: Drop) => void; group?: string }) => {
    if (!o.group) dragged.drop = o.onDrop;
    return { dragging: null, line: null, over: null, span: null, onPointerDown: () => () => {} };
  },
}));
const { Work } = await import("./Work.tsx");

const ROOT = "docs@laptop", sessions = () => useFleet.getState().sessions, name = (c: string) => c.split("@")[0];
let path = "";
const Path = () => ((path = useLocation().pathname), null);
/** Корневая проекта «Сайт» — docs; под ней стоит site-tests, сама она стоит под site: место корневой на показ не влияет. */
beforeEach(async () => {
  await fleetUp();
  reads.clear();
  const { setRow, state } = apiModule.mock!, put = (c: string, top: string) => void setRow(c, { spec: { ...state.sessions[c].spec, under: state.sessions[top].serial } });
  put(ROOT, "site@laptop");
  put("site-tests@laptop", ROOT);
  state.projects.find((p) => p.id === "site")!.root = state.sessions[ROOT].serial;
  setLocal("work.filter", "all" as never);
  setLocal("work.closed", Object.values(state.sessions).map((s) => "+" + s.serial) as never);
});
afterEach(() => (vi.restoreAllMocks(), fleetDown()));

const group = () => screen.getByLabelText("Работа").querySelector<HTMLElement>('[data-drop-group="site"]')!, head = () => group().querySelector<HTMLElement>(".grp")!;
const rows = () => [...group().querySelectorAll<HTMLElement>("[data-drag-id]")].map((x) => ">".repeat(Number(x.dataset.depth)) + name(x.dataset.dragId!));
const show = async (call?: string, route = "/work/:callsign?") => {
  page(<><Work /><Path /></>, "/work/forms@laptop", route);
  await waitFor(() => { expect(rows().length).toBeGreaterThan(2); expect(head().dataset.call).toBe(call); });
};

// чьё: слово владельца 23 дек. — «визуально тыкая на проект ты попадаешь в эту сессию на панеле с лева»
describe("заголовок проекта — его корневая сессия", () => {
  it("нажали на проект — открылся её разговор; сворачивает стрелка, разговор при этом прежний", async () => {
    await show(ROOT);
    fireEvent.click(head());
    expect(path).toBe(`/work/${ROOT}`);
    expect(rows().length).toBeGreaterThan(1);
    fireEvent.click(within(head()).getByRole("button", { name: "Свернуть: Сайт" }));
    expect([rows(), path]).toEqual([[], `/work/${ROOT}`]);
  });
  it("строки корневой в проекте нет; на заголовке — её состояние, слова и клетки; кто под ней, стоит на верхнем уровне проекта первым", async () => {
    await show(ROOT);
    act(() => useFleet.setState((f) => ({ sessions: { ...f.sessions, [ROOT]: { ...f.sessions[ROOT], state: "busy", doing: "сверяет ссылки", now: undefined, unread: undefined, ask: undefined } } })));
    expect(rows().map((x) => x.replace(/^>+/, ""))).not.toContain(name(ROOT));
    expect(rows()[0]).toBe("site-tests");
    // слова её стоят, когда прочитаны доски: тикетов у проекта нет, и строки о нём самом тоже
    await waitFor(() => expect([head().querySelector(".name")!.textContent, head().querySelector(".said")?.textContent]).toEqual(["Сайт", "сверяет ссылки"]));
    expect(within(head()).getByRole("img", { name: "работает" })).toBeTruthy();
    expect(head().querySelectorAll(".end .ic")).toHaveLength(group().querySelector(".rowwrap .end")!.querySelectorAll(".ic").length);
  });
  it("тикет корневой — знаком в заголовке, а что за тикет и чего ждёт — в той же карточке под мышью, что у строки", async () => {
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: { name: string }, input: { project?: string }, o?: never) =>
      def.name === "board.get" && input.project === "site" ? { boards: [{ name: "work", title: "Дела", owner: "lead", tickets: [{ id: "site-w8", board: "work", title: "Сверить ссылки", state: "taken", holder: ROOT, waits: ["acme/site#209"], since: 1, moved: 1 }] }] } : call(def as never, input as never, o)) as never);
    await show(ROOT);
    await waitFor(() => expect(within(head()).getByRole("link", { name: "держит тикет" })).toBeTruthy());
    fireEvent.pointerOver(head(), { pointerType: "mouse" });
    await waitFor(() => expect(document.querySelector(".peek .pk-tk")?.textContent).toBe("Сверить ссылки — ждёт запрос на слияние #209"));
  });
  it("в меню её разговора нет «Места в списке»: она в заголовке; у обычной сессии оно есть", async () => {
    await show(ROOT);
    const items = async () => { fireEvent.click(await screen.findByRole("button", { name: "Ещё" })); await screen.findByRole("menuitem", { name: "Выгрузить разговор в Markdown" }); return screen.queryByRole("menuitem", { name: "Место в списке…" }); };
    fireEvent.click(head());
    await waitFor(() => expect(path).toBe(`/work/${ROOT}`));
    expect(await items()).toBeNull();
    fireEvent.click(group().querySelector<HTMLElement>('[data-call="site@laptop"]')!);
    await waitFor(() => expect(path).toBe("/work/site@laptop"));
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "Выгрузить разговор в Markdown" })).toBeNull());
    expect(await items()).toBeTruthy();
  });
  it("бросили на заголовок — на верхний уровень проекта, последней", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    await show(ROOT);
    const inner = rows().find((x) => x.startsWith(">"))!;
    act(() => dragged.drop!({ id: Object.keys(sessions()).find((c) => name(c) === inner.slice(1))!, before: null, group: "site", into: "site" }));
    await waitFor(() => expect(rows()).toContain(inner.slice(1)));
    expect(rows().at(-1)).toBe(inner.slice(1));
    expect(spy.mock.calls.filter(([d]) => (d as unknown) === sessionUpdate).map(([, i]) => (i as { place: unknown }).place)).toEqual([{ under: null }]);
  });
  it("перед той, что стоит под корневой, встают там, где показано: место машина считает среди тех, у кого та же верхняя", async () => {
    await show(ROOT);
    const flush = rows().filter((x) => !x.startsWith(">")), me = flush.at(-1)!, full = (n: string) => Object.keys(sessions()).find((c) => name(c) === n)!;
    act(() => dragged.drop!({ id: full(me), before: "site-tests@laptop", group: "site" }));
    await waitFor(() => expect(rows()[0]).toBe(me));
    expect(rows().filter((x) => !x.startsWith(">"))).toEqual([me, "site-tests", ...flush.slice(1, -1)]);
    expect(sessions()[full(me)].spec.under).toBe(sessions()[ROOT].serial);
    expect(atOf(sessions()[full(me)])).toBeLessThan(atOf(sessions()["site-tests@laptop"]));
  });
  it("«Сделать корневой»: другая встаёт в заголовок, прежняя — строкой на своё место; отмена возвращает", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    await show(ROOT);
    fireEvent.click(within(group().querySelector<HTMLElement>('[data-drag-id="site-tests@laptop"]')!).getByLabelText(/^Место и действия/));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Сделать корневой" }));
    await waitFor(() => expect(head().dataset.call).toBe("site-tests@laptop"));
    expect(rows().some((x) => x.replace(/^>+/, "") === name(ROOT))).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: "Отменить" }));
    await waitFor(() => expect(head().dataset.call).toBe(ROOT));
    expect(spy.mock.calls.filter(([d]) => (d as unknown) === projectSet).map(([, i]) => i)).toEqual([{ project: "site", root: "site-tests@laptop" }, { project: "site", root: ROOT }]);
  });
  it("в поиске корневая — такая же строка: спрятанную в заголовок её было бы не найти", async () => {
    await show(ROOT);
    fireEvent.change(screen.getByLabelText("Поиск сессии"), { target: { value: name(ROOT) } });
    await waitFor(() => expect([...screen.getByLabelText("Работа").querySelectorAll<HTMLElement>(".rowwrap")].map((x) => x.dataset.dragId)).toContain(ROOT));
  });
  // чьё: мера 24 дек. — владелец искал ведущую sbdev, стоял фильтр «Мои», а корневую открыла другая сессия: поиск её не называл
  it("корневая за фильтром, а проект её на экране — поиск находит и её", async () => {
    const me = useFleet.getState().you!.person, other = Object.values(sessions()).filter((s) => s.spec.project === "site" && s.callsign !== ROOT);
    act(() => useFleet.setState((f) => ({ sessions: { ...f.sessions, [ROOT]: { ...f.sessions[ROOT], by: "~anya@example.com", title: "ведущая" }, ...Object.fromEntries(other.map((s, i) => [s.callsign, { ...s, by: i ? s.by : me }])) } })));
    setLocal("work.filter", "mine" as never);
    await show(ROOT);
    const listed = () => [...screen.getByLabelText("Работа").querySelectorAll<HTMLElement>(".rowwrap")].map((x) => x.dataset.dragId);
    fireEvent.change(screen.getByLabelText("Поиск сессии"), { target: { value: "ведущая" } });
    await waitFor(() => expect(listed()).toContain(ROOT));
    expect(screen.queryByText(/вне фильтра/)).toBeNull();
  });
  it("корневой нет — нажатие сворачивает проект", async () => {
    delete apiModule.mock!.state.projects.find((p) => p.id === "site")!.root;
    await show();
    fireEvent.click(head());
    expect([rows().filter((x) => x !== "forms"), path]).toEqual([[], "/work/forms@laptop"]);
  });
});

// «Работа» глазами человека: не переставляется сама, не теряет место, не показывает того, чего у флота уже нет. Источник: замер в Chrome 23 дек.
import { peopleList, sessionOpen, sessionRead, sessionUpdate } from "@sb/protocol";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { setLocal } from "../lib/local.ts";
import { reads } from "../reads.ts";
import { putAt } from "../session/index.ts";
import { NewForm } from "../shell/NewSession.tsx";
import { waitsYou } from "../lib/state.tsx";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Work } from "./Work.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
const pane = () => screen.getByLabelText("Работа"), box = () => pane().querySelector<HTMLElement>(".dragbox")!;
const row = (c: string) => pane().querySelector<HTMLElement>(`.cl[data-call="${c}"]`), mark = (c: string) => row(c)?.querySelector<SVGElement>(":scope > .st")?.dataset.st;
const order = () => [...pane().querySelectorAll<HTMLElement>('[data-drop-group="site"] .rowwrap')].map((el) => el.dataset.dragId);
const { apply } = useFleet.getState();
const ME = () => useFleet.getState().you!.person;
/** Ответ на запрос def придерживается: go — отпустить настоящий, no — отказать. */
function holdBack(def: unknown) {
  const real = apiModule.api.call.bind(apiModule.api);
  let go = () => {}, no = () => {};
  const wait = new Promise<void>((r, x) => { go = r; no = () => x(new Error("машина отказала")); });
  vi.spyOn(apiModule.api, "call").mockImplementation((async (d: any, input: any, o: any) => { if (d === def) await wait; return real(d, input, o); }) as never);
  return { go: () => go(), no: () => no() };
}
async function work(at = "/work/docs@laptop") {
  const shown = page(<><At /><Work /></>, at, "/work/:callsign?");
  await waitFor(() => expect(row("docs@laptop")).toBeTruthy());
  return shown;
}

beforeEach(async () => {
  await fleetUp();
  setLocal("work.filter", "all" as never);
  setLocal("work.closed", Object.values(useFleet.getState().sessions).map((s) => "+" + s.serial) as never);
});
afterEach(() => (useFleet.setState({ apply }), fleetDown(), vi.restoreAllMocks()));

describe("список стоит", () => {
  it("имён и порядка проектов ещё нет — списка нет, и «Сессий нет» он не говорит", async () => {
    reads.clear();
    const people = holdBack(peopleList);
    page(<Work />, "/work/docs@laptop", "/work/:callsign?");
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(box().textContent).toBe("");
    // ответ медленный: на месте списка знак загрузки, а не пустота; быстрому класс late его не показывает
    expect(screen.getByLabelText("Список читается").closest(".late")).toBeTruthy();
    people.go();
    await waitFor(() => expect(row("docs@laptop")).toBeTruthy());
    expect(screen.queryByLabelText("Список читается")).toBeNull();
  });
  it("ушли в другой раздел и вернулись — поиск и прокрутка те же", async () => {
    await work();
    fireEvent.change(screen.getByLabelText("Поиск сессии"), { target: { value: "a" } });
    box().scrollTop = 120;
    fireEvent.scroll(box());
    cleanup();
    page(<Work />, "/work/docs@laptop", "/work/:callsign?");
    expect([screen.getByLabelText<HTMLInputElement>("Поиск сессии").value, box().scrollTop]).toEqual(["a", 120]);
  });
  it("экран скрыт под страницей шага — ширина списка прежняя: её пределы держит стиль, а не замер скрытого", async () => {
    await work();
    // у скрытого экрана ширины нет: в DOM теста её нет ни у кого
    expect(document.querySelector<HTMLElement>(".panes")!.style.getPropertyValue("--list")).toContain("380px");
  });
  it("строку положили — она там сразу; кадр с прежним местом её не возвращает, отказ — возвращает", async () => {
    await work();
    const was = order(), c = was.at(-1)!, first = was[0]!, machine = holdBack(sessionUpdate);
    act(() => void putAt(c, { before: first }));
    expect(order()[0]).toBe(c);
    // сессия в работе: её кадр ушёл раньше, чем машина приняла место
    act(() => useFleet.getState().apply({ type: "roster.delta", sessions: [{ callsign: c, row: { ...apiModule.mock!.state.sessions[c], doing: "Читает файл" } }] }));
    expect(order()[0]).toBe(c);
    machine.no();
    await waitFor(() => expect(order()).toEqual(was));
  });
});

describe("на экране то, что есть у флота", () => {
  it("ход открытой сессии кончился — «не прочитано» не мелькает ни в списке, ни на лампе", async () => {
    await work();
    for (const s of Object.values(apiModule.mock!.state.sessions)) if (s.ask || s.unread?.length) act(() => apiModule.mock!.setRow(s.callsign, { ask: undefined, unread: [], state: "idle" }));
    const spy = vi.spyOn(apiModule.api, "call");
    act(() => apiModule.mock!.setRow("docs@laptop", { state: "idle", unread: [ME()], result: "Готово" }));
    expect([mark("docs@laptop"), waitsYou(useFleet.getState())]).toEqual(["idle", false]);
    expect(spy.mock.calls.filter(([d]) => d === sessionRead)).toHaveLength(1);
  });
  it("открытую сессию перенесли на другую машину — её разговор остаётся на экране под новым позывным", async () => {
    await work();
    const s = apiModule.mock!.state.sessions["docs@laptop"];
    act(() => (apiModule.mock!.setRow("docs@laptop", null), apiModule.mock!.setRow("docs@hub", { ...s, callsign: "docs@hub" })));
    await waitFor(() => expect([document.querySelector<HTMLElement>(".conv")?.dataset.conv, screen.getByTestId("at").textContent]).toEqual(["docs@hub", "/work/docs@hub"]));
  });
  it("флот молчит — время в строках идёт", async () => {
    act(() => apiModule.mock!.setRow("docs@laptop", { last: Date.now(), state: "idle" }));
    await work();
    const time = () => row("docs@laptop")!.querySelector(".tm")!.textContent;
    expect(time()).toBe("<1м");
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(time()).toBe("10м");
  });
  it("сессия открыта, а кадр картины ещё едет — ответ ждёт его: экран не говорит «такой сессии нет»", async () => {
    const late: Array<() => void> = [];
    useFleet.setState({ apply: (f) => void late.push(() => apply(f)) });
    let made: string | undefined;
    void apiModule.api.call(sessionOpen, { to: "@laptop", spec: { name: "fresh", cwd: "~", key: "claude", model: "claude-fable-5-2" } }).then((r) => (made = (r as { callsign: string }).callsign));
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect([made, late.length > 0]).toEqual([undefined, true]);
    act(() => late.forEach((f) => f()));
    await waitFor(() => expect(made).toBe("fresh@laptop"));
  });
});

describe("форма новой сессии", () => {
  it("поля под сообщением встают разом: папки, модель и усилие уже на месте; имя и сообщение — сразу", async () => {
    reads.clear();
    page(<NewForm />, "/new");
    expect([!!screen.getByLabelText("Имя"), !!screen.getByLabelText("Первое сообщение")]).toEqual([true, true]);
    await screen.findByLabelText("Папка");
    const chips = () => screen.getByLabelText("Недавние папки").querySelectorAll("input").length, at = chips();
    expect(at).toBeGreaterThan(0);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(chips()).toBe(at);
  });
});

// Чем пользуются люди — сторона страницы: до полосы ни метки, ни записей; после — действия без запроса уходят пачкой, и содержания в них нет.
// чьё: дизайн «чем пользуются люди» (d-usage) и условия хозяйки страницы 23 дек. 2026
import { type Frame, prefsGet, prefsSet, useAdd } from "@sb/protocol";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { type NavigateFunction, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { fleetDown, fleetUp, page, refusal } from "../test-fleet.tsx";
import { screenOf, UseBar } from "./UseBar.tsx";

let go: NavigateFunction, sent: Frame[];
/** Ответ на чтение настроек придержан: полосы ещё нет. */
let hold: Promise<void> | undefined;
const Page = () => {
  go = useNavigate();
  return <><UseBar /><button data-use="open:model" aria-expanded="false"><b>модель</b></button><button data-use="tap:effort" aria-expanded="true">усилие</button><button data-use="tap:focus" aria-pressed="true">фокус</button><button>прочее</button></>;
};
const open = (at = "/work/tajna@laptop") => page(<Page />, at);
const bar = () => screen.queryByText(/Флот записывает/), shown = () => waitFor(() => expect(bar()).toBeTruthy());
const packs = () => sent.filter((f) => f.type === useAdd.name).map((f) => (f.rows as Array<{ action: string }>).map((r) => r.action));
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const driven = (v: boolean) => Object.defineProperty(navigator, "webdriver", { configurable: true, value: v });

beforeEach(async () => {
  await fleetUp();
  driven(false);
  [sent, hold] = [[], undefined];
  const wire = apiModule.mock!.transport, call = wire.call.bind(wire);
  vi.spyOn(wire, "call").mockImplementation(async (f) => { sent.push(f); if (f.type === prefsGet.name) await hold; return call(f); });
});
afterEach(() => (fleetDown(), driven(false), vi.restoreAllMocks()));

describe("счёт действий на странице", () => {
  it("до полосы нет ни метки, ни записей; после — пять открытий одним вызовом, без имён и путей", async () => {
    let release = () => {};
    hold = new Promise((r) => (release = r));
    open();
    fireEvent.click(screen.getByText("модель"));
    act(() => void go("/docs/sb"));
    await later(60_000);
    expect([bar(), packs(), sent.some((f) => "hand" in f)]).toEqual([null, [], false]);
    release();
    await shown();
    for (const to of ["/work/tajna@laptop", "/fleet/plan", "/new?name=tajna", "/workshop/tajna/numbers"]) act(() => void go(to));
    await later(29_000);
    expect(packs()).toEqual([]);
    await later(1_500);
    expect(packs()).toEqual([["screen:docs", "screen:work", "screen:fleet:plan", "open:new", "screen:workshop:numbers"]]);
    const pack = sent.find((f) => f.type === useAdd.name)!;
    expect(pack.hand).toBe("pc");
    expect(JSON.stringify(pack)).not.toMatch(/tajna|\//);
    expect(useAdd.input.safeParse({ rows: pack.rows }).success).toBe(true);
  });
  it("нажатие на помеченное считается; закрыть открытое, выключить включённое и непомеченное — нет; уход со страницы отдаёт пачку сразу", async () => {
    open();
    await shown();
    for (const x of ["модель", "усилие", "фокус", "прочее"]) fireEvent.click(screen.getByText(x));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(packs()).toEqual([["screen:work", "open:model"]]);
    await later(60_000);
    expect(packs()).toHaveLength(1);
  });
  it("часы устройства перевели — давность нажатия та же", async () => {
    open();
    await shown();
    vi.setSystemTime(Date.now() + 3_600_000);
    await later(31_000);
    const [{ ago }] = sent.find((f) => f.type === useAdd.name)!.rows as [{ ago: number }];
    expect(Math.round(ago / 1000)).toBe(30);
  });
  it("другая сессия в том же разделе — не новый экран", async () => {
    open();
    await shown();
    act(() => void go("/work/docs@laptop"));
    await later(31_000);
    expect(packs()).toEqual([["screen:work"]]);
  });
  // чьё: письмо хранителя фич 24 дек. — карта и «Дела» — разные фичи, а адрес у них один
  it("первый адрес проекта: у кого карта есть — карта, у кого нет — дела; проект ещё не выбран — экрана нет", async () => {
    open("/workshop");
    await shown();
    for (const to of ["/workshop/arena", "/work", "/workshop/sb"]) { act(() => void go(to)); await later(1_000); }
    await later(31_000);
    expect(packs()).toEqual([["screen:workshop", "screen:work", "screen:workshop:deeds"]]);
  });
  it("«Понятно» помнят настройки человека: полосы больше нет, счёт идёт", async () => {
    open();
    await shown();
    fireEvent.click(screen.getByRole("button", { name: "Понятно" }));
    await waitFor(() => expect(bar()).toBeNull());
    await waitFor(() => expect(sent.filter((f) => f.type === prefsSet.name).map((f) => [f.name, f.value])).toEqual([["useKnown", true]]));
    await later(31_000);
    expect(packs()).toEqual([["screen:work"]]);
  });
  it("браузером правит скрипт — ни полосы, ни метки, ни записей", async () => {
    driven(true);
    open();
    await waitFor(() => expect(sent.some((f) => f.type === prefsGet.name)).toBe(true));
    fireEvent.click(screen.getByText("модель"));
    await later(61_000);
    expect([bar(), packs(), sent.some((f) => "hand" in f)]).toEqual([null, [], false]);
  });
  it("запись не прошла — человеку ничего не сказано, следующая уходит своим чередом", async () => {
    const wire = apiModule.mock!.transport, call = wire.call.bind(wire);
    wire.call = async (f) => (f.type === useAdd.name ? (sent.push(f), { type: "reply", id: f.id!, ok: false, error: "module_failed" }) : call(f));
    open();
    await shown();
    await later(31_000);
    act(() => void go("/spend"));
    await later(31_000);
    expect(packs()).toEqual([["screen:work"], ["screen:spend"]]);
    expect(refusal()).toBe("");
  });
  it("оболочку убрали — неушедшее забыто: страницу могли отдать другому человеку", async () => {
    const { unmount } = open();
    await shown();
    unmount();
    await later(61_000);
    expect(packs()).toEqual([]);
  });
  it("от адреса — раздел и вкладка, у которых есть строка; имя проекта, сессии и записи именем раздела не станет", () => {
    expect(["/", "/more", "/work", "/work/fleet", "/docs/plan/page/secret", "/observe/ledger", "/observe/services", "/workshop/book", "/workshop/sb/t/w1", "/settings/people", "/new", "/constructor", "/fleet/constructor"].map(screenOf)).toEqual([
      undefined, undefined, "screen:work", "screen:work", "screen:docs", "screen:observe:ledger", "screen:observe", "screen:workshop", "screen:workshop:t", "screen:settings:people", "open:new", undefined, "screen:fleet",
    ]);
  });
});

/// <reference types="node" />
// «Работа»: место сессии в дереве — что стоит на экране после броска, меню и папки. Жест подменён: тест зовёт то, что «Работа» делает, когда строка
// упала (сам жест держат lib/drag и браузерный прогон). Проверяется видимое: строки сверху вниз и их глубина, слова, число просьб к машине.
import { notifications } from "@mantine/notifications";
import { act as flush, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Refusal, sessionOpen, sessionRemove, sessionStart, sessionStop, sessionUpdate } from "@sb/protocol";
import { useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

type Drop = { id: string; before: string | null; group: string; into?: string };
const dragged = vi.hoisted(() => ({ drop: null as null | ((d: Drop) => void) }));
vi.mock("../lib/drag.ts", () => ({
  useRowDrag: (o: { onDrop: (d: Drop) => void; group?: string }) => {
    // проекты тянет второй такой же жест: их держит work.order.test.tsx
    if (!o.group) dragged.drop = o.onDrop;
    return { dragging: null, line: null, over: null, span: null, onPointerDown: () => () => {} };
  },
}));
vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { setLocal } from "../lib/local.ts";
import { useFleet } from "../store/fleet.ts";
import { Work } from "./Work.tsx";

const At = () => <output data-testid="at">{useLocation().pathname}</output>;
const serial = (c: string) => useFleet.getState().sessions[c].serial;
const block = (group: string) => document.querySelector<HTMLElement>(`[aria-label="Работа"] [data-drop-group="${group}"]`);
/** Проект на экране: строки сверху вниз, глубина — стрелками. */
const tree = (group: string) => [...(block(group)?.querySelectorAll<HTMLElement>("[data-drag-id]") ?? [])].map((x) => ">".repeat(Number(x.dataset.depth)) + x.dataset.dragId!.split("@")[0]);
const drop = (id: string, d: Partial<Drop>) => flush(() => dragged.drop!({ id, before: null, group: "site", ...d }));
/** Просьбы к машине с этого места: какие и кому. */
const watch = () => { const spy = vi.spyOn(apiModule.api, "call"); return (def: unknown) => spy.mock.calls.filter(([d]) => d === def).map(([, input]) => (input as { to: string }).to); };
/** Ответ машины подменён: answer вернул undefined — отвечает мок. */
const reply = (answer: (def: unknown, input: any) => unknown) => {
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o: any) => { const r = answer(def, input); if (r instanceof Error) throw r; return r === undefined ? real(def, input, o) : r; }) as never);
};

beforeEach(async () => {
  await fleetUp();
  setLocal("work.filter", "all" as never);
  setLocal("work.closed", [...Object.values(useFleet.getState().sessions).map((s) => "+" + s.serial)] as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));
async function work(at = "/work/docs@laptop") {
  page(<><At /><Work /></>, at, "/work/:callsign?");
  await waitFor(() => expect(tree("site").length).toBeGreaterThan(4));
}

describe("бросок: место в дереве", () => {
  it("образец: ветка сайта стоит деревом на три ступени", async () => {
    await work();
    expect(tree("site").slice(0, 4)).toEqual(["site", ">header-css", ">header-shots", ">>shots-diff"]);
  });
  it("на строку — встаёт под неё последней; ветка едет целиком; одна просьба — о самой верхней", async () => {
    await work();
    const asked = watch();
    drop("header-shots@laptop", { into: "docs@laptop" });
    await waitFor(() => { const t = tree("site"), i = t.indexOf("docs"); expect(t.slice(i, i + 3)).toEqual(["docs", ">header-shots", ">>shots-diff"]); });
    expect(asked(sessionUpdate)).toEqual(["header-shots@laptop"]);
    expect(tree("site").slice(0, 2)).toEqual(["site", ">header-css"]);
  });
  it("между строк — рядом с той, перед которой: под той же верхней", async () => {
    await work();
    drop("docs@laptop", { before: "header-shots@laptop" });
    await waitFor(() => expect(tree("site").slice(0, 5)).toEqual(["site", ">header-css", ">docs", ">header-shots", ">>shots-diff"]));
    drop("docs@laptop", { before: "header-css@laptop" });
    await waitFor(() => expect(tree("site").slice(0, 4)).toEqual(["site", ">docs", ">header-css", ">header-shots"]));
  });
  it("ниже всех строк проекта — в корень, последней", async () => {
    await work();
    drop("header-css@laptop", {});
    await waitFor(() => expect(tree("site").at(-1)).toBe("header-css"));
  });
  it("под саму себя и под ту, что стоит под ней, не кладут: просьб нет, список прежний", async () => {
    await work();
    const was = tree("site"), asked = watch();
    drop("site@laptop", { into: "site@laptop" });
    drop("site@laptop", { into: "header-shots@laptop" });
    drop("site@laptop", { into: "shots-diff@laptop" });
    drop("site@laptop", { before: "shots-diff@laptop" });
    // барьер: обычный бросок после них просьбу шлёт — их просьбы, будь они, ушли бы раньше
    drop("docs@laptop", { into: "hotfix@laptop" });
    await waitFor(() => expect(asked(sessionUpdate)).toEqual(["docs@laptop"]));
    expect(tree("site").slice(0, 4)).toEqual(was.slice(0, 4));
  });
  it("бросок туда, где она и стоит, — ни просьбы, ни слов", async () => {
    await work();
    const asked = watch();
    drop("header-css@laptop", { before: "header-shots@laptop" });
    drop("shots-diff@laptop", { into: "header-shots@laptop" });
    drop("docs@laptop", { into: "hotfix@laptop" });
    await waitFor(() => expect(asked(sessionUpdate)).toEqual(["docs@laptop"]));
  });
  it("место держит документ сессии: фильтр «Мои» соседей прячет, а место среди них — нет", async () => {
    await work();
    const all = tree("site");
    setLocal("work.filter", "mine" as never);
    await waitFor(() => expect(tree("site").length).toBeLessThanOrEqual(all.length));
    drop("header-shots@laptop", { before: "header-css@laptop" });
    await waitFor(() => expect(tree("site").slice(0, 3)).toEqual(["site", ">header-shots", ">>shots-diff"]));
  });
});

describe("«Отменить»", () => {
  it("возвращает и верхнюю, и место среди соседей", async () => {
    await work();
    const was = tree("site");
    drop("header-css@laptop", { into: "docs@laptop" });
    fireEvent.click(await screen.findByRole("button", { name: "Отменить" }));
    await waitFor(() => expect(tree("site")).toEqual(was));
  });
  it("за это время сосед ушёл — строка встаёт под прежнюю верхнюю, а не теряется", async () => {
    await work();
    drop("header-css@laptop", { into: "docs@laptop" });
    const undo = await screen.findByRole("button", { name: "Отменить" });
    flush(() => apiModule.mock!.setRow("header-shots@laptop", null));
    fireEvent.click(undo);
    await waitFor(() => expect(tree("site").slice(0, 2)).toEqual(["site", ">header-css"]));
  });
});

describe("в другой проект", () => {
  const ask = () => screen.findByRole("button", { name: /^Перенести/ });
  it("спрашивает и называет, сколько сессий переедет; «Отменить» — ни одной просьбы", async () => {
    await work();
    const was = tree("site"), asked = watch();
    drop("site@laptop", { group: "infra" });
    expect((await ask()).textContent).toBe("Перенести 4");
    fireEvent.click(screen.getByRole("button", { name: "Отменить" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Перенести/ })).toBeNull());
    expect([asked(sessionUpdate), tree("site")]).toEqual([[], was]);
  });
  it("переезжает вся ветка и стоит там тем же деревом", async () => {
    await work();
    drop("site@laptop", { group: "infra", into: "ingest@server" });
    fireEvent.click(await ask());
    await waitFor(() => { const t = tree("infra"), i = t.indexOf(">site"); expect(t.slice(i, i + 4)).toEqual([">site", ">>header-css", ">>header-shots", ">>>shots-diff"]); });
    expect(tree("site").some((x) => /site$|header|shots/.test(x))).toBe(false);
  });
  it("в «Без проекта» — проект снимается: null, а не пустая строка", async () => {
    await work();
    const spy = vi.spyOn(apiModule.api, "call");
    drop("docs@laptop", { group: "" });
    fireEvent.click(await ask());
    await waitFor(() => expect(tree("")).toContain("docs"));
    expect(spy.mock.calls.filter(([d]) => d === sessionUpdate).map(([, x]) => x)).toEqual([{ to: "docs@laptop", patch: { project: null }, place: { under: null } }]);
  });
  // чьё: просьба хозяйки страницы 23 дек. — «перенос ветки с отказом посередине»
  it("отказ посередине: сказано, сколько переехало и почему встало; строки не теряются; тот же бросок доносит остальных", async () => {
    await work();
    const refuse = new Set(["header-css@laptop"]);
    reply((def, input) => (def === sessionUpdate && refuse.has(input.to) ? new Refusal("offline", "машина laptop не на связи") : undefined));
    drop("site@laptop", { group: "infra" });
    fireEvent.click(await ask());
    expect(await screen.findByText(/машина laptop не на связи/)).toBeTruthy();
    expect(screen.getAllByText(/^Перенесено \d из 4: .*машина laptop не на связи/)).toHaveLength(1);
    const both = [...tree("site"), ...tree("infra")].map((x) => x.replace(/^>+/, ""));
    for (const c of ["site", "header-css", "header-shots", "shots-diff"]) expect(both.filter((x) => x === c)).toHaveLength(1);
    refuse.clear();
    drop("site@laptop", { group: "infra" });
    fireEvent.click(await ask());
    await waitFor(() => { const t = tree("infra"), i = t.indexOf("site"); expect(t.slice(i, i + 4)).toEqual(["site", ">header-css", ">header-shots", ">>shots-diff"]); });
  });
});

describe("свёрнутая ветка", () => {
  const shut = (...open: string[]) => setLocal("work.closed", open.map((c) => "+" + serial(c)) as never);
  it("сама свёрнута; под ней видна только открытая сейчас; раскрыли — стоит на своём месте, один раз", async () => {
    shut();
    await work("/work/shots-diff@laptop");
    expect(tree("site").slice(0, 2)).toEqual(["site", ">shots-diff"]);
    fireEvent.click(within(block("site")!).getByRole("button", { name: /^Раскрыть: Шапка сайта/ }));
    await waitFor(() => expect(tree("site").slice(0, 4)).toEqual(["site", ">header-css", ">header-shots", ">>shots-diff"]));
  });
  // чьё: слово пользователя — «скрывать и раскрывать вложенные сессии»
  it("шеврон прячет ветку в строку верхней и раскрывает её; что раскрыто, помнит устройство", async () => {
    shut("site@laptop");
    await work("/work/hotfix@laptop");
    expect(tree("site").slice(0, 3)).toEqual(["site", ">header-css", ">header-shots"]);
    fireEvent.click(within(block("site")!).getByRole("button", { name: /^Свернуть: Шапка сайта/ }));
    await waitFor(() => expect(tree("site").filter((x) => /header|shots/.test(x))).toEqual([]));
    fireEvent.click(within(block("site")!).getByRole("button", { name: /^Раскрыть: Шапка сайта/ }));
    await waitFor(() => expect(tree("site").slice(0, 3)).toEqual(["site", ">header-css", ">header-shots"]));
    cleanup();
    await work("/work/hotfix@laptop");
    expect(tree("site").slice(0, 3)).toEqual(["site", ">header-css", ">header-shots"]);
  });
  it("положили на свёрнутую — под ней, и видно под какой: слова называют верхнюю", async () => {
    shut();
    await work("/work/hotfix@laptop");
    drop("docs@laptop", { into: "site@laptop" });
    await waitFor(() => expect(tree("site")).not.toContain("docs"));
    expect(await screen.findByText(/Раздел про выкладку в документации.*Шапка сайта/)).toBeTruthy();
  });
});

describe("папка", () => {
  const folder = async (name: string) => {
    fireEvent.click(await screen.findByRole("button", { name: "Действия с проектом Сайт" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /папка/i }));
    fireEvent.change(await screen.findByLabelText("Название папки"), { target: { value: name } });
    fireEvent.click(screen.getByRole("button", { name: "Создать" }));
  };
  const row = async (title: string) => { const x = await screen.findByText(title, { selector: "[aria-label='Работа'] *" }); return x.closest<HTMLElement>("[data-drag-id]")!; };
  it("создать пустую: одна просьба — открыть остановленной, без письма; в списке она папка", async () => {
    await work();
    const spy = vi.spyOn(apiModule.api, "call");
    await folder("Разборы");
    const f = await row("Разборы");
    expect(within(f).getByRole("img", { name: "папка" })).toBeTruthy();
    const sent = spy.mock.calls.filter(([d]) => d === sessionOpen).map(([, x]) => x);
    expect(sent).toMatchObject([{ stopped: true, spec: { title: "Разборы", project: "site" } }]);
    expect(sent[0]).not.toHaveProperty("prompt");
    expect(spy.mock.calls.filter(([d]) => [sessionStop, sessionStart].includes(d as never))).toEqual([]);
  });
  it("под свёрнутой сессией: папка встаёт под неё, и ветка раскрывается — новую видно сразу", async () => {
    setLocal("work.closed", [] as never);
    await work("/work/hotfix@laptop");
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-drag-id="site@laptop"]')!).getByRole("button", { name: /^Место и действия/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /папка под ней/ }));
    fireEvent.change(await screen.findByLabelText("Название папки"), { target: { value: "Разборы" } });
    fireEvent.click(screen.getByRole("button", { name: "Создать" }));
    const f = await row("Разборы");
    expect(f.dataset.depth).toBe("1");
    expect(tree("site").slice(0, 4)).toEqual(["site", ">header-css", ">header-shots", ">" + f.dataset.dragId!.split("@")[0]]);
  });
  it("завести негде — своей машины на связи нет: слова, а не молчание; окно с названием остаётся", async () => {
    await work();
    flush(() => useFleet.setState((f) => ({ machines: Object.fromEntries(Object.entries(f.machines).map(([k, m]) => [k, { ...m, online: false }])) })));
    const asked = watch();
    await folder("Разборы");
    expect(await screen.findByText(/Папку завести негде/)).toBeTruthy();
    expect(asked(sessionOpen)).toEqual([]);
    expect(screen.getByLabelText("Название папки")).toHaveProperty("value", "Разборы");
  });
  // чьё: просьба хозяйки страницы 23 дек. — на телефоне меню у строки нет: папку переименовывают и убирают из её разговора
  it("из разговора: переименовать и убрать — той же просьбой, что из меню строки", async () => {
    await work();
    await folder("Разборы");
    const id = (await row("Разборы")).dataset.dragId!;
    fireEvent.click(await row("Разборы").then((x) => x.querySelector<HTMLElement>("[data-call]")!));
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe(`/work/${id}`));
    fireEvent.click(await screen.findByTitle("Назвать сессию"));
    const name = await screen.findByDisplayValue("Разборы");
    fireEvent.change(name, { target: { value: "Разборы недели" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await row("Разборы недели");
    const asked = watch();
    fireEvent.click(screen.getByRole("button", { name: "Ещё" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Убрать папку" }));
    fireEvent.click(await screen.findByRole("button", { name: "Убрать" }));
    await waitFor(() => expect(document.querySelector(`[data-drag-id="${id}"]`)).toBeNull());
    expect(asked(sessionRemove)).toEqual([id]);
  });
  it("положили под неё и запустили: та же строка — сессия, стоящие под ней на месте", async () => {
    await work();
    await folder("Разборы");
    const id = (await row("Разборы")).dataset.dragId!, name = id.split("@")[0], here = () => document.querySelector<HTMLElement>(`[data-drag-id="${id}"]`)!;
    drop("docs@laptop", { into: id });
    await waitFor(() => { const t = tree("site"); expect(t[t.indexOf(name) + 1]).toBe(">docs"); });
    // часы теста идут только в waitFor: ответа мока ждёт он
    void apiModule.api.call(sessionStart, { to: id });
    await waitFor(() => expect(within(here()).queryByRole("img", { name: "папка" })).toBeNull());
    const t = tree("site");
    expect(t[t.indexOf(name) + 1]).toBe(">docs");
  });
  it("остановленная рабочая сессия папкой не становится", async () => {
    await work();
    flush(() => apiModule.mock!.setRow("docs@laptop", { state: "stopped" }));
    await waitFor(() => expect(document.querySelector('[data-drag-id="docs@laptop"] [data-st="stopped"]')).toBeTruthy());
    expect(within(document.querySelector<HTMLElement>('[data-drag-id="docs@laptop"]')!).queryByRole("img", { name: "папка" })).toBeNull();
  });
  it("убрать: спрошено, сколько встанет в корень; просьба одна, стоявшие под ней — в корне, их ветки целы", async () => {
    await work();
    await folder("Разборы");
    const id = (await row("Разборы")).dataset.dragId!, name = id.split("@")[0];
    drop("header-shots@laptop", { into: id });
    fireEvent.click(await screen.findByRole("button", { name: "Раскрыть: Разборы" }));
    drop("docs@laptop", { into: id });
    await waitFor(() => { const t = tree("site"), i = t.indexOf(name); expect(t.slice(i, i + 4)).toEqual([name, ">header-shots", ">>shots-diff", ">docs"]); });
    const asked = watch();
    fireEvent.click(within(await row("Разборы")).getByRole("button", { name: /^Место и действия/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Убрать папку" }));
    expect(await screen.findByText(/под ней \(2\)/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Убрать" }));
    await waitFor(() => { const t = tree("site"), i = t.indexOf("header-shots"); expect(t).not.toContain(name); expect(t[i + 1]).toBe(">shots-diff"); expect(t).toContain("docs"); });
    expect([asked(sessionRemove), asked(sessionUpdate)]).toEqual([[id], []]);
  });
});

// чьё: договор «Ответ называет применённое» — прежний Host поле place отбрасывает молча и отвечает «ок»: слова "place" в now ответа нет
describe("машина на прежней сборке: место не применила — сказано словами, а не строкой, молча вернувшейся назад", () => {
  const OLD = /Место не принято: \w+ на прежней сборке/;
  /** Прежний Host: правка документа принята, о месте — ни слова; открытая сессия встала в корень. */
  const old = () => {
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o: any) => {
      if (!input || !("place" in input)) return real(def, input, o);
      const { place: _lost, ...rest } = input;
      if (def === sessionUpdate) return Object.keys(rest.patch ?? {}).length ? real(def, rest, o) : { now: [], later: [] };
      const { now: _now, ...made } = await real(def, rest, o) as object & { now?: unknown };
      return made;
    }) as never);
  };
  /** Слова на экране, и рядом нет «Отменить»: отменять нечего. */
  const said = async () => (await screen.findByText(OLD), await waitFor(() => { if (screen.queryByRole("button", { name: "Отменить" })) throw new Error("рядом «Отменить»"); }), true);
  const menu = async (item: string | RegExp, of = "header-shots@laptop") => { fireEvent.click(within(document.querySelector<HTMLElement>(`[data-drag-id="${of}"]`)!).getByRole("button", { name: /^Место и действия/ })); fireEvent.click(await screen.findByRole("menuitem", { name: item })); };
  it("бросок", async () => { await work(); const was = tree("site"); old(); drop("docs@laptop", { into: "site@laptop" }); expect(await said()).toBe(true); expect(tree("site")).toEqual(was); });
  it("«Выше» и «Ниже»", async () => {
    await work();
    for (const [item, of] of [["Выше", "header-shots@laptop"], ["Ниже", "header-css@laptop"]]) { old(); await menu(item, of); expect(await said()).toBe(true); vi.restoreAllMocks(); flush(() => notifications.clean()); await waitFor(() => expect(screen.queryByText(OLD)).toBeNull()); }
  });
  it("«Поставить под…»", async () => {
    await work();
    old();
    await menu("Поставить под…");
    fireEvent.click((await screen.findAllByLabelText("Стоит под"))[0]);
    fireEvent.click(await screen.findByRole("option", { name: /Раздел про выкладку/ }));
    fireEvent.click(screen.getByRole("button", { name: "Поставить" }));
    expect(await said()).toBe(true);
  });
  it("ветка в другой проект: переехала, а место среди тамошних — нет: слова", async () => {
    await work();
    old();
    drop("docs@laptop", { group: "infra", into: "ingest@server" });
    fireEvent.click(await screen.findByRole("button", { name: /^Перенести/ }));
    expect(await said()).toBe(true);
    await waitFor(() => expect(tree("infra")).toContain("docs"));
  });
  it("«Отменить» на прежней сборке — тоже слова", async () => {
    await work();
    drop("docs@laptop", { into: "site@laptop" });
    const undo = await screen.findByRole("button", { name: "Отменить" });
    old();
    fireEvent.click(undo);
    expect(await said()).toBe(true);
  });
});

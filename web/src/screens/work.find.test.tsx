/// <reference types="node" />
// «Работа»: поиск в шапке списка — внутри фильтра и мимо свёрнутого.
// чьё: слово владельца 23 дек. — «чтобы он искал сразу и учитывал фильтры, убрать доп. клик для поиска, лейбл „Работа“ никому не интересен».
import { found as foundIn } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&farm");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import { getLocal, setLocal } from "../lib/local.ts";
import { useFleet } from "../store/fleet.ts";
import { Work } from "./Work.tsx";
const At = () => { const l = useLocation(); return <output data-testid="at">{l.pathname + l.search}</output>; };
function work(at = "/work/site@laptop") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><At /><Routes><Route path="/work/:callsign?" element={<Work />} /><Route path="*" element={null} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
}
const list = () => document.querySelector('[aria-label="Работа"]') as HTMLElement;
/** Строки сессий проекта на экране, по порядку. */
const rows = (project = "farm") => [...list().querySelectorAll(`[data-drop-group="${project}"] [data-call]`)].map((x) => x.getAttribute("data-call")!);
/** Найденное поиском: строки списка по порядку, вне групп. */
const found = () => [...list().querySelectorAll("[data-call]")].map((x) => x.getAttribute("data-call")!);
/** Свёрнуто всё, что сворачивается само: проекты раскрыты, ветки — нет. */
const ready = () => waitFor(() => expect(rows().length).toBeGreaterThan(5));
/** Кого запрос находит во всём флоте. */
const hits = (q: string) => Object.values(useFleet.getState().sessions).filter((s) => foundIn(s, q)).map((s) => s.callsign).sort();
const at = () => screen.getByTestId("at").textContent;
// поле и кнопки шапки — по подписи в самой шапке: поиск по подписи через всю разметку сотни строк стоит десятых секунды на вызов
const field = () => list()?.querySelector<HTMLInputElement>('.pane-head input[aria-label="Поиск сессии"]') ?? null;

beforeEach(async () => {
  await fleetUp();
  for (const [k, v] of [["work.filter", "all"], ["work.closed", []]] as const) setLocal(k, v as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("«Работа»: поиск в шапке списка", () => {
  const type = (q: string) => fireEvent.change(field()!, { target: { value: q } });
  const beyond = () => list().querySelector<HTMLElement>(".beyond");

  it("поле стоит в шапке сразу, без заголовка и без кнопки; «/» ставит в него курсор; найденное — мимо свёрнутого", async () => {
    setLocal("work.closed", ["farm"] as never);
    work();
    await waitFor(() => expect(field()).toBeTruthy());
    expect(list().querySelector("h1")).toBeNull();
    expect(rows()).toEqual([]);
    expect(document.activeElement).not.toBe(field());
    fireEvent.keyDown(document.body, { key: "/", code: "Slash" });
    expect(document.activeElement).toBe(field());
    type("judge");
    // все судьи мока, на какой бы глубине они ни стояли
    const judges = hits("judge");
    expect(judges.length).toBeGreaterThan(8);
    await waitFor(() => expect(found().sort()).toEqual(judges));
    expect(list().querySelectorAll(".chev[aria-expanded]")).toHaveLength(0);
    expect(list().querySelector(".find .n")!.textContent).toBe(String(judges.length));
    // под фильтром «Все» вне фильтра никого
    expect(beyond()).toBeNull();
    type("судья neon");
    await waitFor(() => expect(found().sort()).toEqual(["poe2-judge-boss-neon@server", "poe2-judge-build-neon@server", "poe2-judge-path-neon@server", "poe2-judge-town-neon@server"]));
  });

  it("ищет внутри фильтра; сколько ещё вне его — строкой под найденным; она показывает и их, но на один этот поиск: фильтр прежний", async () => {
    setLocal("work.filter", "mine" as never);
    work();
    await ready();
    // есть и свои, и чужие: сессии другого человека мок держит на его машине
    type("ма");
    const all = hits("ма"), alien = all.filter((c) => c.endsWith("@anya-pc"));
    expect(alien.length).toBeGreaterThan(0);
    await waitFor(() => expect(found().sort()).toEqual(all.filter((c) => !alien.includes(c))));
    expect(beyond()!.textContent).toBe(`Ещё ${alien.length} вне фильтра «Мои»`);
    fireEvent.click(beyond()!);
    await waitFor(() => expect(found().sort()).toEqual(all));
    expect([getLocal("work.filter", ""), field()!.value, beyond()]).toEqual(["mine", "ма", null]);
    // следующий поиск — снова внутри фильтра
    type("");
    await ready();
    type("ма");
    await waitFor(() => expect(found().sort()).toEqual(all.filter((c) => !alien.includes(c))));
    // выбрали фильтр посреди показанного за фильтром — действует он
    fireEvent.click(beyond()!);
    await waitFor(() => expect(found().sort()).toEqual(all));
    fireEvent.click(list().querySelector('.pane-head [aria-label="Фильтр списка"]')!);
    fireEvent.click(await waitFor(() => { const own = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "Мои"); expect(own).toBeTruthy(); return own!; }));
    await waitFor(() => expect(found().sort()).toEqual(all.filter((c) => !alien.includes(c))));
  });

  it("всё найденное вне фильтра — вместо «Ничего не найдено» строка о нём; не нашлось нигде — так и сказано", async () => {
    setLocal("work.filter", "mine" as never);
    work();
    await ready();
    type("Форма заявки");
    await waitFor(() => expect(found()).toEqual([]));
    expect(beyond()!.textContent).toBe("Ещё 1 вне фильтра «Мои»");
    expect(list().textContent).not.toContain("Ничего не найдено.");
    type("нет-такой-сессии");
    await waitFor(() => expect(list().textContent).toContain("Ничего не найдено."));
    expect(beyond()).toBeNull();
  });

  it("Enter открывает первую найденную; Esc и крестик сбрасывают запрос — список прежний, поле на месте", async () => {
    work();
    await ready();
    // открытую из поиска видно и под свёрнутой веткой: строк из-за неё на одну больше
    const rest = () => rows().filter((c) => c !== "poe2-judge-marker@server"), was = rest(), cross = () => list().querySelector<HTMLElement>('.pane-head [aria-label="Очистить поиск"]');
    expect(cross()).toBeNull();
    field()!.focus();
    type("разметчик");
    await waitFor(() => expect(found()).toEqual(["poe2-judge-marker@server"]));
    fireEvent.keyDown(field()!, { key: "Enter" });
    await waitFor(() => expect(at()).toBe("/work/poe2-judge-marker@server"));
    fireEvent.keyDown(field()!, { key: "Escape" });
    await waitFor(() => expect(rest()).toEqual(was));
    expect([field()!.value, document.activeElement === field()]).toEqual(["", false]);
    type("judge");
    await waitFor(() => expect(found().length).toBeGreaterThan(8));
    fireEvent.click(cross()!);
    await waitFor(() => expect(rest()).toEqual(was));
    expect(field()!.value).toBe("");
  });

  // чьё: слово владельца 23 дек. — «при поиске группы проектов сохранялись»
  it("найденное стоит под своими проектами, в их порядке: у шапки — сколько в нём нашлось; свёрнутый не прячет; строки не таскают и проект не сворачивают", async () => {
    work();
    await ready();
    const heads = () => [...list().querySelectorAll<HTMLElement>(".proj")].map((p) => ({ name: p.querySelector(".grp .name")!.firstChild!.textContent, n: Number(p.querySelector(".grp .n")?.textContent), calls: [...p.querySelectorAll<HTMLElement>(".rowwrap [data-call]")].map((x) => x.dataset.call!) }));
    const was = heads().map((x) => x.name), home = (c: string) => useFleet.getState().sessions[c].spec.project;
    type("e");
    await waitFor(() => expect(list().querySelector(".find .n")).toBeTruthy());
    const got = heads();
    expect(got.length).toBeGreaterThan(1);
    expect(got.map((x) => x.name)).toEqual(was.filter((name) => got.some((x) => x.name === name)));
    for (const { n, calls } of got) expect([n, new Set(calls.map(home)).size]).toEqual([calls.length, 1]);
    expect(got.flatMap((x) => x.calls).sort()).toEqual(hits("e"));
    expect(list().querySelectorAll("[data-drop-group], .grp [aria-expanded], .chev[aria-expanded]")).toHaveLength(0);
    // проект свёрнут — его найденное видно всё равно, а после поиска он свёрнут, как был
    type("");
    await ready();
    fireEvent.click(list().querySelector<HTMLElement>('[data-drop-group="farm"] .grp .chev')!);
    expect(rows()).toEqual([]);
    type("judge");
    await waitFor(() => expect(found().sort()).toEqual(hits("judge")));
    type("");
    await waitFor(() => expect(list().querySelector('[data-drop-group="farm"]')).toBeTruthy());
    expect(rows()).toEqual([]);
  });
});

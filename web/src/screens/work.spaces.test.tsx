/// <reference types="node" />
// «Работа» на большом проекте мока: папки неймспейсов сворачиваются и раскрываются, плюс у папки; поиск в шапке списка.
// чьё: папки — дизайн «неймспейсы, поиск и переходы между сессиями» (слово владельца 10 дек.: «делай и в прод»); поиск — слово владельца 23 дек.:
// «чтобы он искал сразу и учитывал фильтры, убрать доп. клик для поиска, лейбл „Работа“ никому не интересен».
import { found as foundIn, prefsSet } from "@sb/protocol";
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

import * as apiModule from "../api.ts";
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
/** Заголовок папки по её слову. */
/** Найденное поиском: строки списка по порядку, вне групп. */
const found = () => [...list().querySelectorAll("[data-call]")].map((x) => x.getAttribute("data-call")!);
const folder = (word: string) => [...list().querySelectorAll<HTMLElement>('[data-drop-group="farm"] .grp.sp')].find((g) => g.querySelector(".grp-name .mono")?.textContent === word)!;
const folders = () => [...list().querySelectorAll('[data-drop-group="farm"] .grp.sp .grp-name .mono')].map((x) => x.textContent);
/** Все папки раскрыты: сами они свёрнуты, раскрытое человеком устройство помнит с плюсом. */
const FOLDERS = ["cdesign", "cto", "delo", "duty", "job", "judge", "op", "own", "tester"], OPEN = [...FOLDERS, "job-perf", "judge-boss", "judge-path", "judge-town"].map((w) => `+farm/poe2-${w}`);
const at = () => screen.getByTestId("at").textContent;
// поле и кнопки шапки — по подписи в самой шапке: поиск по подписи через всю разметку сотни строк стоит десятых секунды на вызов
const field = () => list()?.querySelector<HTMLInputElement>('.pane-head input[aria-label="Поиск сессии"]') ?? null;

beforeEach(async () => {
  await fleetUp();
  for (const [k, v] of [["work.filter", "all"], ["work.closed", OPEN]] as const) setLocal(k, v as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("«Работа»: неймспейсы-папки", () => {
  it("проект POE2: 9 папок по алфавиту, подпапки — перед строками папки, одиночные — под папками, позывной в строке — без общего слова проекта", async () => {
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    expect(folders()).toEqual(["cdesign", "cto", "delo", "duty", "job", "perf", "judge", "boss", "path", "town", "op", "own", "tester"]);
    const all = rows();
    expect(all).toHaveLength(Object.values(useFleet.getState().sessions).filter((s) => s.spec.project === "farm").length);
    // подпапка boss стоит перед своими строками judge; одиночки — после всех папок
    expect(all.indexOf("poe2-judge-boss-neon@server")).toBeLessThan(all.indexOf("poe2-judge-crowd@server"));
    expect(all.indexOf("poe2-arch@server")).toBeGreaterThan(all.indexOf("poe2-tester@server"));
    expect(list().querySelector('[data-call="poe2-judge-crowd@server"] .sub .mono')!.textContent).toBe("judge-crowd@server");
    // значок семейства модели — в строке, из записи сессии
    expect(list().querySelector('[data-call="poe2-judge-boss-neon@server"] .modelmark')!.getAttribute("data-family")).toBe("Neon");
    expect(list().querySelector('[data-call="poe2-judge-crowd@server"] .modelmark')!.getAttribute("data-family")).toBe("Opus");
  });

  it("папка сворачивается в одну строку с числом сессий и раскрывается; что раскрыто, помнит устройство", async () => {
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    const was = rows().length;
    expect(folder("judge").querySelector(".n")!.textContent).toBe("10");
    fireEvent.click(folder("judge").querySelector(".grp-name")!);
    await waitFor(() => expect(rows().length).toBe(was - 10));
    // свёрнутая папка прячет и свои подпапки
    expect(folders()).not.toContain("boss");
    expect(getLocal<string[]>("work.closed", [])).toEqual(OPEN.filter((x) => x !== "+farm/poe2-judge"));
    fireEvent.click(folder("judge").querySelector(".grp-name")!);
    await waitFor(() => expect(rows().length).toBe(was));
    expect(getLocal<string[]>("work.closed", [])).toContain("+farm/poe2-judge");
  });

  it("сами папки закрыты: у нетронутого проекта — 9 папок и 5 одиночных строк", async () => {
    setLocal("work.closed", [] as never);
    work();
    await waitFor(() => expect(folders()).toEqual(FOLDERS));
    expect(rows()).toEqual(["poe2-arch@server", "poe2-chat-tokens@server", "poe2-critic@server", "poe2-done-check@server", "poe2-fight-ctl@server"]);
  });

  it("свёрнутая папка считает то же, что раскрытая: дочерние, свёрнутые в родителя, в счёте", async () => {
    // источник: дизайн, секция «Неймспейсы — папки из слов позывного»: в папке cto у строки cto-chat двое дочерних
    work();
    await waitFor(() => expect(folder("cto")).toBeTruthy());
    expect(folder("cto").querySelector(".n")!.textContent).toBe("4");
    fireEvent.click(screen.getByLabelText("Свернуть дочерние: poe2-cto-chat@server"));
    await waitFor(() => expect(rows()).not.toContain("poe2-chat-chewbacca@server"));
    expect(folder("cto").querySelector(".n")!.textContent).toBe("4");
    fireEvent.click(folder("cto").querySelector(".grp-name")!);
    await waitFor(() => expect(rows()).not.toContain("poe2-cto-chat@server"));
    expect(folder("cto").querySelector(".n")!.textContent).toBe("4");
  });

  it("закреплённая строка с другим началом позывного показывает позывной целиком; общее начало остальных срезано", async () => {
    // чьё: код — начало срезается только у позывного, который с него начинается
    const ss = useFleet.getState().sessions, other = ss["audit@server"];
    useFleet.setState({ sessions: { ...ss, [other.callsign]: { ...other, spec: { ...other.spec, project: "farm" } } } });
    void apiModule.api.call(prefsSet, { name: "pins", value: ["audit@server", "poe2-arch@server"] });
    work();
    await waitFor(() => expect(rows().slice(0, 2).sort()).toEqual(["audit@server", "poe2-arch@server"]));
    expect(list().querySelector('[data-call="audit@server"] .sub .mono')!.textContent).toBe("audit@server");
    expect(list().querySelector('[data-call="poe2-arch@server"] .sub .mono')!.textContent).toBe("arch@server");
    expect(list().querySelector('[data-call="poe2-judge-crowd@server"] .sub .mono')!.textContent).toBe("judge-crowd@server");
  });

  it("плюс у папки открывает форму новой сессии с проектом и началом имени папки", async () => {
    work();
    await waitFor(() => expect(folder("delo")).toBeTruthy());
    fireEvent.click(screen.getByLabelText("Новая сессия: poe2-delo"));
    await waitFor(() => expect(at()).toBe("/new?project=farm&name=poe2-delo-"));
  });
});

describe("«Работа»: поиск в шапке списка", () => {
  const type = (q: string) => fireEvent.change(field()!, { target: { value: q } });
  const beyond = () => list().querySelector<HTMLElement>(".beyond");

  it("поле стоит в шапке сразу, без заголовка и без кнопки; «/» ставит в него курсор; найденное — одним списком мимо свёрнутого", async () => {
    setLocal("work.closed", ["farm"] as never);
    work();
    await waitFor(() => expect(field()).toBeTruthy());
    expect(list().querySelector("h1")).toBeNull();
    expect(rows()).toEqual([]);
    expect(document.activeElement).not.toBe(field());
    fireEvent.keyDown(document.body, { key: "/", code: "Slash" });
    expect(document.activeElement).toBe(field());
    type("judge");
    // все судьи мока: 10 корневых и дочерний судья билда
    await waitFor(() => expect(found()).toHaveLength(11));
    expect(found().every((c) => c.includes("judge"))).toBe(true);
    expect(folders()).toEqual([]);
    expect(list().querySelector(".find .n")!.textContent).toBe("11");
    // под фильтром «Все» вне фильтра никого
    expect(beyond()).toBeNull();
    // найденное — с полными позывными
    expect(list().querySelector('[data-call="poe2-judge-crowd@server"] .sub .mono')!.textContent).toBe("poe2-judge-crowd@server");
    type("судья neon");
    await waitFor(() => expect(found().sort()).toEqual(["poe2-judge-boss-neon@server", "poe2-judge-build-neon@server", "poe2-judge-path-neon@server", "poe2-judge-town-neon@server"]));
  });

  it("ищет внутри фильтра; сколько ещё вне его — строкой под найденным; она показывает и их, но на один этот поиск: фильтр прежний", async () => {
    setLocal("work.filter", "mine" as never);
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    // есть и свои, и чужие: сессии другого человека мок держит на его машине
    type("ма");
    const all = Object.values(useFleet.getState().sessions).filter((s) => foundIn(s, "ма")).map((s) => s.callsign), alien = all.filter((c) => c.endsWith("@anya-pc"));
    expect(alien.length).toBeGreaterThan(0);
    await waitFor(() => expect(found().sort()).toEqual(all.filter((c) => !alien.includes(c)).sort()));
    expect(beyond()!.textContent).toBe(`Ещё ${alien.length} вне фильтра «Мои»`);
    fireEvent.click(beyond()!);
    await waitFor(() => expect(found().sort()).toEqual(all.sort()));
    expect([getLocal("work.filter", ""), field()!.value, beyond()]).toEqual(["mine", "ма", null]);
    // следующий поиск — снова внутри фильтра
    type("");
    await waitFor(() => expect(rows().length).toBeGreaterThan(40));
    type("ма");
    await waitFor(() => expect(found().sort()).toEqual(all.filter((c) => !alien.includes(c)).sort()));
    // выбрали фильтр посреди показанного за фильтром — действует он
    fireEvent.click(beyond()!);
    await waitFor(() => expect(found().sort()).toEqual(all.sort()));
    fireEvent.click(list().querySelector('.pane-head [aria-label="Фильтр списка"]')!);
    fireEvent.click(await waitFor(() => { const own = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "Мои"); expect(own).toBeTruthy(); return own!; }));
    await waitFor(() => expect(found().sort()).toEqual(all.filter((c) => !alien.includes(c)).sort()));
  });

  it("всё найденное вне фильтра — вместо «Ничего не найдено» строка о нём; не нашлось нигде — так и сказано", async () => {
    setLocal("work.filter", "mine" as never);
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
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
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    const was = rows(), cross = () => list().querySelector<HTMLElement>('.pane-head [aria-label="Очистить поиск"]');
    expect(cross()).toBeNull();
    field()!.focus();
    type("разметчик");
    await waitFor(() => expect(found()).toEqual(["poe2-judge-marker@server"]));
    fireEvent.keyDown(field()!, { key: "Enter" });
    await waitFor(() => expect(at()).toBe("/work/poe2-judge-marker@server"));
    fireEvent.keyDown(field()!, { key: "Escape" });
    await waitFor(() => expect(rows()).toEqual(was));
    expect([field()!.value, document.activeElement === field()]).toEqual(["", false]);
    type("judge");
    await waitFor(() => expect(found()).toHaveLength(11));
    fireEvent.click(cross()!);
    await waitFor(() => expect(rows()).toEqual(was));
    expect(field()!.value).toBe("");
  });

  it("совпадения из двух проектов и двух машин идут одним списком: заголовков проектов нет, позывные полные, строки не таскают", async () => {
    // источник: дизайн, секция «Поиск: название или позывной» — «Найденное идёт одним списком с полными позывными, без групп»
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    expect(list().querySelectorAll("[data-drop-group]").length).toBeGreaterThan(1);
    type("e");
    await waitFor(() => expect(list().querySelector(".find .n")).toBeTruthy());
    const calls = found();
    const projects = new Set(calls.map((c) => useFleet.getState().sessions[c].spec.project));
    const machines = new Set(calls.map((c) => c.slice(c.indexOf("@"))));
    expect(projects.size).toBeGreaterThan(1);
    expect(machines.size).toBeGreaterThan(1);
    expect(list().querySelectorAll("[data-drop-group]")).toHaveLength(0);
    expect(list().querySelectorAll(".grp")).toHaveLength(0);
    for (const c of calls) expect(list().querySelector(`[data-call="${c}"] .sub .mono`)!.textContent).toBe(c);
  });
});

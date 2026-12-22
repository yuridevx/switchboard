/// <reference types="node" />
// «Работа» на большом проекте мока: папки неймспейсов сворачиваются и раскрываются, плюс у папки, поиск в шапке списка.
// чьё: дизайн «неймспейсы, поиск и переходы между сессиями» (слово владельца 10 дек.: «делай и в прод»).
import { prefsSet } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&farm");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import type { Mock } from "../mock/fleet.ts";
import { useFleet } from "../store/fleet.ts";
import { Work } from "./Work.tsx";

let mock: Mock;
let link: { close(): void } | null = null;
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
const at = () => screen.getByTestId("at").textContent;
// поле и кнопки шапки — по подписи в самой шапке: поиск по подписи через всю разметку сотни строк стоит десятых секунды на вызов
const field = () => list()?.querySelector<HTMLInputElement>('.pane-head input[aria-label="Поиск сессии"]') ?? null;

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  await waitFor(() => new Promise<void>((done) => {
    link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), done()) });
  }));
  localStorage.clear();
  for (const [k, v] of [["work.filter", "all"], ["work.view", "list"], ["work.closed", []], ["work.group", "project"], ["work.nested", true], ["work.spaces", true]] as const) setLocal(k, v as never);
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), link?.close(), mock.stop()));

describe("«Работа»: неймспейсы-папки", () => {
  it("проект POE2: 9 папок по алфавиту, подпапки — перед строками папки, позывной в строке — без общего слова проекта", async () => {
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    expect(folders().filter((w) => !["boss", "path", "town", "perf"].includes(w!))).toEqual(["cdesign", "cto", "delo", "duty", "job", "judge", "op", "own", "tester"]);
    const all = rows();
    // подпапка path стоит перед своими строками judge; одиночки — после всех папок
    expect(all.indexOf("poe2-judge-path-neon@server")).toBeLessThan(all.indexOf("poe2-judge-crowd@server"));
    expect(all.indexOf("poe2-arch@server")).toBeGreaterThan(all.indexOf("poe2-tester@server"));
    expect(list().querySelector('[data-call="poe2-judge-crowd@server"] .sub .mono')!.textContent).toBe("judge-crowd@server");
    // значок семейства модели — в строке, из записи сессии
    expect(list().querySelector('[data-call="poe2-judge-boss-neon@server"] .modelmark')!.getAttribute("data-family")).toBe("Neon");
    expect(list().querySelector('[data-call="poe2-judge-crowd@server"] .modelmark')!.getAttribute("data-family")).toBe("Opus");
  });

  it("папка сворачивается в одну строку с числом сессий и раскрывается; что свёрнуто, помнит устройство", async () => {
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    const was = rows().length;
    expect(folder("judge").querySelector(".n")!.textContent).toBe("10");
    fireEvent.click(folder("judge").querySelector(".grp-name")!);
    await waitFor(() => expect(rows().length).toBe(was - 10));
    // свёрнутая папка прячет и свои подпапки, и светит занятыми
    expect(folders()).not.toContain("path");
    expect(folder("judge").querySelector(".lamps")).toBeTruthy();
    expect(getLocal<string[]>("work.closed", [])).toEqual(["farm/poe2-judge"]);
    fireEvent.click(folder("judge").querySelector(".grp-name")!);
    await waitFor(() => expect(rows().length).toBe(was));
    expect(getLocal<string[]>("work.closed", [])).toEqual([]);
  });

  it("все папки свёрнуты: 51 корневая строка проекта → 9 папок и 5 одиночных строк", async () => {
    setLocal("work.closed", ["cdesign", "cto", "delo", "duty", "job", "judge", "op", "own", "tester"].map((w) => `farm/poe2-${w}`) as never);
    work();
    await waitFor(() => expect(folders()).toHaveLength(9));
    expect(rows().sort()).toEqual(["poe2-arch@server", "poe2-chat-tokens@server", "poe2-critic@server", "poe2-done-check@server", "poe2-fight-ctl@server"]);
  });

  it("свёрнутая папка считает и светит тем же, что раскрытая: дочерние, свёрнутые в родителя, в счёте", async () => {
    // источник: дизайн, секция «Неймспейсы — папки из слов позывного» — свёрнутая группа: слово, число сессий и лампы тех, кто работает или ждёт
    // duty-2 — дочь duty: свёрнута в неё и работает
    const ss = useFleet.getState().sessions, lead = ss["poe2-duty@server"]!, wing = ss["poe2-duty-2@server"]!;
    useFleet.setState({ sessions: { ...ss, [wing.callsign]: { ...wing, spec: { ...wing.spec, parent: lead.callsign }, state: "busy" } } });
    work();
    await waitFor(() => expect(folder("duty")).toBeTruthy());
    fireEvent.click(screen.getByLabelText("Свернуть дочерние: poe2-duty@server"));
    await waitFor(() => expect(rows()).not.toContain("poe2-duty-2@server"));
    expect(folder("duty").querySelector(".n")!.textContent).toBe("3");
    // в папке cto у строки cto-chat двое дочерних: свёрнутые в неё, они остаются в счёте папки
    expect(folder("cto").querySelector(".n")!.textContent).toBe("4");
    fireEvent.click(screen.getByLabelText("Свернуть дочерние: poe2-cto-chat@server"));
    await waitFor(() => expect(rows()).not.toContain("poe2-chat-chewbacca@server"));
    expect(folder("cto").querySelector(".n")!.textContent).toBe("4");
    // свёрнутая папка duty светит работающей дочерью
    fireEvent.click(folder("duty").querySelector(".grp-name")!);
    await waitFor(() => expect(rows()).not.toContain("poe2-duty@server"));
    expect(folder("duty").querySelector(".n")!.textContent).toBe("3");
    expect(folder("duty").querySelectorAll(".lamps > *")).toHaveLength(1);
  });

  it("закреплённая строка с другим началом позывного показывает позывной целиком; общее начало остальных срезано", async () => {
    // чьё: код — начало срезается только у позывного, который с него начинается
    const ss = useFleet.getState().sessions, other = ss["audit@server"]!;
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

  it("«Вид списка» без неймспейсов и группы по машинам — папок нет", async () => {
    setLocal("work.spaces", false as never);
    work();
    await waitFor(() => expect(rows().length).toBeGreaterThan(40));
    expect(folders()).toEqual([]);
    expect(list().querySelector('[data-call="poe2-judge-crowd@server"] .sub .mono')!.textContent).toBe("poe2-judge-crowd@server");
  });
});

describe("«Работа»: поиск в шапке списка", () => {
  // кнопка поиска — по её подписи в шапке списка: поиск по роли обходит всю разметку сотни строк и стоит теста 0,4 с на каждое нажатие
  const lens = () => { const b = list().querySelector<HTMLElement>('.pane-head button[aria-label="Поиск сессии"]'); expect(b).toBeTruthy(); return b!; };
  const type = (q: string) => fireEvent.change(field()!, { target: { value: q } });

  it("«/» ставит поле на место заголовка; запрос ищет в названии и позывном мимо фильтра «Мои» и свёрнутого, одним списком", async () => {
    setLocal("work.filter", "mine" as never);
    setLocal("work.closed", ["farm", "farm/poe2-judge"] as never);
    work();
    await waitFor(() => expect(list().querySelector("h1")?.textContent).toBe("Работа"));
    expect(rows()).toEqual([]);
    expect(field()).toBeNull();
    fireEvent.keyDown(document.body, { key: "/" });
    await waitFor(() => expect(field()).toBeTruthy());
    expect(list().querySelector("h1")).toBeNull();
    expect(document.activeElement).toBe(field());
    type("judge");
    // все судьи мока: 10 корневых и дочерний судья билда
    await waitFor(() => expect(found()).toHaveLength(11));
    expect(found().every((c) => c.includes("judge"))).toBe(true);
    expect(folders()).toEqual([]);
    expect(list().querySelector(".find .n")!.textContent).toBe("11");
    // найденное — с полными позывными
    expect(list().querySelector('[data-call="poe2-judge-crowd@server"] .sub .mono')!.textContent).toBe("poe2-judge-crowd@server");
    type("судья neon");
    await waitFor(() => expect(found().sort()).toEqual(["poe2-judge-boss-neon@server", "poe2-judge-build-neon@server", "poe2-judge-path-neon@server", "poe2-judge-town-neon@server"]));
  });

  // чьё: дизайн, секция «Поиск: название или позывной» — найденное идёт одним списком, без групп
  it("на доске найденное идёт одним списком, без колонок состояний; запрос сброшен — доска прежняя", async () => {
    setLocal("work.view", "board" as never);
    work("/work");
    await waitFor(() => expect(list().querySelectorAll(".board .col .tile").length).toBeGreaterThan(0));
    fireEvent.keyDown(document.body, { key: "/" });
    await waitFor(() => expect(field()).toBeTruthy());
    type("judge");
    // судьи мока стоят в разных состояниях: на доске они легли бы в разные колонки
    await waitFor(() => expect(found()).toHaveLength(11));
    expect(new Set(found().map((c) => useFleet.getState().sessions[c]!.state)).size).toBeGreaterThan(1);
    expect(list().querySelector(".board")).toBeNull();
    fireEvent.keyDown(field()!, { key: "Escape" });
    await waitFor(() => expect(list().querySelector(".board")).toBeTruthy());
  });

  it("Enter открывает первую найденную; Esc сбрасывает запрос — список и заголовок прежние", async () => {
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    const was = found();
    fireEvent.click(lens());
    await waitFor(() => expect(field()).toBeTruthy());
    type("разметчик");
    await waitFor(() => expect(found()).toEqual(["poe2-judge-marker@server"]));
    fireEvent.keyDown(field()!, { key: "Enter" });
    await waitFor(() => expect(at()).toBe("/work/poe2-judge-marker@server"));
    fireEvent.keyDown(field()!, { key: "Escape" });
    await waitFor(() => expect(field()).toBeNull());
    expect(list().querySelector("h1")?.textContent).toBe("Работа");
    expect(found()).toEqual(was);
  });

  it("ничего не найдено — так и сказано; крестик закрывает поиск; пустое поле уходит с потерей курсора", async () => {
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    fireEvent.click(lens());
    await waitFor(() => expect(field()).toBeTruthy());
    type("нет-такой-сессии");
    await waitFor(() => expect(list().textContent).toContain("Ничего не найдено."));
    fireEvent.blur(field()!);
    expect(field()).toBeTruthy();
    fireEvent.click(list().querySelector('.pane-head [aria-label="Закрыть поиск"]')!);
    await waitFor(() => expect(field()).toBeNull());
    fireEvent.click(lens());
    await waitFor(() => expect(field()).toBeTruthy());
    fireEvent.blur(field()!);
    await waitFor(() => expect(field()).toBeNull());
  });

  it("совпадения из двух проектов и двух машин идут одним списком: заголовков проектов нет, позывные полные, строки не таскают", async () => {
    // источник: дизайн, секция «Поиск: название или позывной» — «Найденное идёт одним списком с полными позывными, без групп»
    work();
    await waitFor(() => expect(folder("judge")).toBeTruthy());
    expect(list().querySelectorAll("[data-drop-group]").length).toBeGreaterThan(1);
    fireEvent.click(lens());
    await waitFor(() => expect(field()).toBeTruthy());
    type("e");
    await waitFor(() => expect(list().querySelector(".find .n")!.textContent).not.toBe(""));
    const calls = found();
    const projects = new Set(calls.map((c) => useFleet.getState().sessions[c]!.spec.project));
    const machines = new Set(calls.map((c) => c.slice(c.indexOf("@"))));
    expect(projects.size).toBeGreaterThan(1);
    expect(machines.size).toBeGreaterThan(1);
    expect(list().querySelectorAll("[data-drop-group]")).toHaveLength(0);
    expect(list().querySelectorAll(".grp")).toHaveLength(0);
    for (const c of calls) expect(list().querySelector(`[data-call="${c}"] .sub .mono`)!.textContent).toBe(c);
    // по машинам — тот же один список
    setLocal("work.group", "machine" as never);
    cleanup();
    work();
    fireEvent.click(await waitFor(() => lens()));
    await waitFor(() => expect(field()).toBeTruthy());
    type("e");
    await waitFor(() => expect(found().length).toBeGreaterThan(1));
    expect(list().querySelectorAll(".grp")).toHaveLength(0);
  });
});

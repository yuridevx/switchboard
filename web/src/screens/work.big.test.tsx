/// <reference types="node" />
// «Работа» на большом проекте с досками мастерской: список стоит, занятость и тикеты — знаками, меню строки и «Вид списка».
// чьё: дизайн «иерархия сессий и спокойный список», подтверждён владельцем 23 дек. 2026; решения хозяйки страницы того же дня.
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&stock");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

// лента открытой сессии здесь не проверяется, а рисуется дольше списка
vi.mock("../session/Conversation.tsx", () => ({ Conversation: () => null }));

import * as apiModule from "../api.ts";
import { setLocal } from "../lib/local.ts";
import { failedReads } from "../shell/FailedBar.tsx";
import { useFleet } from "../store/fleet.ts";
import { Work } from "./Work.tsx";
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function work(at = "/work/stock-own-dock@server") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><At /><Routes><Route path="/work/:callsign?" element={<Work />} /><Route path="*" element={null} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  return qc;
}
const project = (id = "stock") => document.querySelector<HTMLElement>(`[data-drop-group="${id}"]`)!;
const rows = () => [...project().querySelectorAll<HTMLElement>("[data-call]")], calls = () => rows().map((x) => x.dataset.call!);
const row = (c: string) => project().querySelector<HTMLElement>(`[data-call="stock-${c}@server"]`)!;
const at = () => screen.getByTestId("at").textContent;
const me = () => useFleet.getState().you!.person, session = (c: string) => useFleet.getState().sessions[`stock-${c}@server`];
/** Что случилось с сессией: кадр картины. */
const change = (c: string, o: object) => act(() => { const ss = useFleet.getState().sessions, k = `stock-${c}@server`; useFleet.setState({ sessions: { ...ss, [k]: { ...ss[k], ...o } } }); });
/** Весь «Склад» свободен и никого не зовёт — и ещё это. */
const everyone = (o: object = {}) => { for (const s of Object.values(useFleet.getState().sessions)) if (s.spec.project === "stock") change(s.callsign.slice(6, -7), { state: "idle", ask: undefined, error: undefined, unread: undefined, background: undefined, ...o }); };
const ask = (o: object = {}) => ({ id: "q", kind: "question", text: "Куда?", at: 1, to: me(), ...o });
/** Все, кто стоит под сессией, на любую глубину. */
const below = (c: string): string[] => { const all = Object.values(useFleet.getState().sessions), under = (serial?: string): string[] => all.filter((s) => s.spec.under === serial).flatMap((s) => [s.callsign, ...under(s.serial)]); return under(session(c).serial); };
/** Раскрыть ветку сессии. */
const unfold = (c: string) => fireEvent.click(row(c).querySelector<HTMLElement>('.chev[aria-expanded="false"]')!);
/** Доски «Склада» — с этими вопросами человеку и этими правками тикетов. */
function boarded(fix: (t: any) => object, human?: object[]) {
  const call = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
    const r: any = await call(def, input, o);
    return def.name === "board.get" && r.boards && input.project === "stock" ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.name === "human" && human ? human : b.tickets.map((t: any) => ({ ...t, ...fix(t) })) })) } : r;
  }) as never);
}

beforeEach(async () => {
  await fleetUp();
  for (const [k, v] of [["work.filter", "all"], ["work.closed", []]] as const) setLocal(k, v as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));
/** Список собран: доски прочитаны, знаки стоят. */
const ready = () => waitFor(() => expect(project().querySelector(".tk")).toBeTruthy());

describe("список стоит, занятость — знаком", () => {
  // чьё: слова владельца — «убрать дрыгание и перестановку сессий из-за активности»
  it("поток смен состояния: порядок строк, их устройство и число клеток справа — те же; меняются только знаки и слова", async () => {
    work();
    await ready();
    unfold("lead");
    const shape = () => rows().map((x) => [x.dataset.call, x.children.length, x.querySelector(".end")!.children.length, x.querySelectorAll(".st").length > 0]);
    const was = shape(), marks = new Set<string>(), T = Date.now();
    expect(was.length).toBeGreaterThan(8);
    const kinds: object[] = [{ state: "busy", doing: "читает" }, { state: "idle", doing: undefined }, { state: "waiting", ask: ask() }, { state: "failed", error: "сбой" }, { state: "idle", unread: [me()], result: "Готово" }, { state: "idle", now: { text: "жду", at: T } }, { state: "busy", wait: T + 9e6 }, { state: "stopped" }];
    for (let i = 0; i < 24; i++) {
      for (const [k, c] of calls().entries()) if ((k + i) % 3 === 0) change(c.slice(6, -7), { ask: undefined, error: undefined, unread: undefined, wait: undefined, ...kinds[(i + k) % kinds.length], last: T - i });
      expect(shape()).toEqual(was);
      marks.add(rows().map((x) => x.querySelector(".st")!.getAttribute("aria-label")).join());
    }
    expect(marks.size).toBeGreaterThan(6);
  });
  it("свёрнутая ветка и свёрнутый проект: зовёт под ними — первым знаком, работает — вторым; рядом — сколько всего, у знаков чисел нет", async () => {
    // вставшие тикеты — своя проверка ниже
    boarded(() => ({ stands: undefined }));
    work();
    await ready();
    for (const c of below("lead")) change(c.slice(6, -7), { state: "idle", doing: undefined, unread: undefined, background: undefined });
    const signs = (x: Element) => [...x.querySelectorAll(".end .ic")].map((i) => i.querySelector("[aria-label]")?.getAttribute("aria-label") ?? "");
    const lead = () => row("lead"), kid = below("lead").find((c) => c.includes("own-pick@"))!.slice(6, -7);
    expect(lead().querySelector(".tm")!.textContent).toBe(String(below("lead").length));
    change(kid, { state: "busy" });
    expect(signs(lead())).toEqual(["", "работает"]);
    change(kid, { state: "waiting", ask: ask() });
    expect(signs(lead())).toEqual(["ждёт вас", ""]);
    // проект — такая же ветка: свёрнут — те же знаки и сколько в нём сессий; раскрыт — числа нет
    const top = () => project().querySelector(".grp")!, total = Object.values(useFleet.getState().sessions).filter((s) => s.spec.project === "stock").length;
    expect(top().querySelector(".tm")!.textContent).toBe("");
    fireEvent.click(top().querySelector(".chev")!);
    expect([rows().length, top().querySelector(".tm")!.textContent]).toEqual([0, String(total)]);
    // чьё: решение хозяйки страницы и дизайна списка 23 дек. — вопрос с доски висит днями и нового не закрывает: сначала зовут сессии, никто не зовёт — тикет
    expect(signs(top())).toEqual(["ждёт вас", "работает"]);
    everyone({ unread: [me()], result: "Готово" });
    expect(signs(top())[0]).toBe("закончила — не прочитано");
    change(kid, { state: "failed", error: "второй сбой" });
    expect(signs(top())[0]).toBe("сбой");
    everyone();
    expect(signs(top())).toEqual([expect.stringContaining("Вопросы вам"), ""]);
    expect(top().querySelectorAll(".end .tk")).toHaveLength(1);
  });
  it("вставший тикет под свёрнутой веткой светит в первой клетке — после тех, кто зовёт человека", async () => {
    work();
    await ready();
    for (const c of below("lead")) change(c.slice(6, -7), { state: "idle", doing: undefined, unread: undefined, background: undefined });
    // у own-dock тикет службы назвали стоящим, а ход её кончился
    const first = () => row("lead").querySelector(".end .ic [aria-label]")?.getAttribute("aria-label");
    expect(first()).toBe("тикет стоит");
    change("own-pick", { unread: [me()], result: "Готово" });
    expect(first()).toBe("закончила — не прочитано");
  });
  it("свой вставший тикет свёрнутая верхняя не прячет", async () => {
    // под ведущей никто не стоит, а у неё самой тикет встал
    boarded((t) => ({ stands: undefined, ...(t.id === "stock-w41" ? { holder: "stock-lead@server", stands: 1 } : {}) }));
    work();
    await waitFor(() => expect(row("lead").querySelector(".end .ic [aria-label]")?.getAttribute("aria-label")).toBe("тикет стоит"));
    unfold("lead");
    expect(row("lead").querySelector(".end .tk")!.getAttribute("aria-label")).toBe("тикет стоит");
  });
  // чьё: слово пользователя «работа сразу должна открывать последнюю сессию»; последней нет — ту, что ждёт его
  it("вход на устройстве без последней сессии открывает ждущую ответа, хотя она под свёрнутой веткой, — и она видна под ней", async () => {
    setLocal("work.last", "");
    const c = below("lead").find((x) => x.includes("own-pick@"))!, ss = useFleet.getState().sessions;
    useFleet.setState({ sessions: { ...Object.fromEntries(Object.entries(ss).map(([k, s]) => [k, { ...s, ask: undefined }])), [c]: { ...ss[c], state: "waiting", ask: ask() as never } } });
    work("/work");
    await waitFor(() => expect(at()).toBe(`/work/${c}`));
    await waitFor(() => expect(row(c.slice(6, -7)).getAttribute("aria-current")).toBe("true"));
    expect(row("lead").querySelector(".chev")!.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("доски на списке", () => {
  // чьё: просьба хозяйки страницы 22 дек. — доска есть у каждого проекта, а чтений не больше, чем проектов в списке
  it("читаются по разу у проектов, чьи сессии в списке, — и без своего определения; без тикетов — ни вопросов, ни отказа чтения", async () => {
    const spy = vi.spyOn(apiModule.api, "call"), qc = work();
    await ready();
    const asked = spy.mock.calls.filter(([d]) => (d as { name: string }).name === "board.get").map(([, i]) => (i as { project: string }).project);
    expect(asked.sort()).toEqual([...new Set(Object.values(useFleet.getState().sessions).flatMap((s) => s.spec.project ?? []))].sort());
    expect(asked).toContain("site");
    expect(project("site").querySelector(".asks")).toBeNull();
    expect(failedReads(qc, [])).toEqual([]);
  });
  it("вопросы человеку — знаком тикета в шапке проекта, и у свёрнутого, пока никто не зовёт: один открывает его, несколько — доски", async () => {
    const sign = () => waitFor(() => { const x = project().querySelector<HTMLAnchorElement>(".grp .asks"); expect(x).toBeTruthy(); return x!; });
    setLocal("work.closed", ["stock"] as never);
    work();
    everyone();
    expect((await sign()).title).toContain("Закрыть старые ворота на время ремонта?");
    fireEvent.click(await sign());
    await waitFor(() => expect(at()).toBe("/workshop/stock/t/stock-w40"));
    cleanup();
    const q = (n: number) => ({ id: `stock-w${n}`, board: "human", title: `Вопрос ${n}`, state: "free", since: 1, moved: 1 });
    boarded(() => ({}), [q(901), q(902)]);
    setLocal("work.closed", []);
    work();
    fireEvent.click(await sign());
    await waitFor(() => expect(at()).toBe("/workshop/stock/boards"));
  });
});

describe("меню строки", () => {
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')], word = (w: RegExp) => items().find((x) => w.test(x.textContent));
  const open = async (c: string) => { fireEvent.click(row(c).querySelector(".handle")!); await waitFor(() => expect(items().length).toBeGreaterThan(0)); };
  it("одно на список: открыли у другой строки — оно её; сама строка при этом не открывается", async () => {
    work("/work/stock-critic@server");
    await ready();
    await open("critic");
    await open("sage");
    await waitFor(() => expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1));
    expect(at()).toBe("/work/stock-critic@server");
    for (const w of [/^Поставить под/, /^Выше/, /^Ниже/, /^Новая сессия под ней/, /^Новая папка под ней/, /^Переименовать/]) expect([w, !!word(w)]).toEqual([w, true]);
    // она в корне, не папка и тикетов не держит
    for (const w of [/^На верхний уровень проекта/, /^Убрать папку/, /тикет/i]) expect([w, !!word(w)]).toEqual([w, false]);
  });
  it("тикет в руках открывается отсюда: один — его страница, несколько — доски проекта", async () => {
    work("/work/stock-critic@server");
    await ready();
    await open("own-return");
    fireEvent.click(word(/тикет/i)!);
    await waitFor(() => expect(at()).toBe("/workshop/stock/t/stock-w41"));
    cleanup();
    work("/work/stock-critic@server");
    await ready();
    await open("duty");
    fireEvent.click(word(/тикет/i)!);
    await waitFor(() => expect(at()).toBe("/workshop/stock/boards"));
  });
});

describe("«Вид списка»: одна вещь — один выключатель", () => {
  /** Чем каждая вещь видна в строке. Клетка справа есть только у первых трёх; на месте позывного у тёзок стоит метка — её не считаем. */
  const has = (css: string) => (x: HTMLElement) => !!x.querySelector(css);
  const SEEN: Array<[label: string, sign: (x: HTMLElement) => boolean, on: boolean]> = [["Тикет", has(".tk"), true], ["Модель", has(".modelmark"), true], ["Время", has(".tm"), true], ["Чем занята", has(".said"), true], ["Позывной", (x) => x.textContent.includes(x.dataset.call!), false]];
  // раскрытые строки обычных сессий: у свёрнутых и у папок правый край свой
  const plain = () => rows().filter((x) => !x.querySelector('.chev[aria-expanded="false"]') && x.querySelector(".st:not(.fold)"));
  const seen = () => SEEN.map(([, sign]) => plain().some(sign)), cells = () => [...new Set(plain().map((x) => x.querySelector(".end")?.children.length ?? 0))];
  // кнопка — селектором: поиск по роли считает доступность всего экрана, полсекунды на вызов
  const bar = () => document.querySelector<HTMLElement>(".viewbar"), knob = () => document.querySelector<HTMLElement>('button[aria-label="Вид списка"]')!;
  // чьё: слово владельца 23 дек. — «отключение тикета, времени или модели должно двигать рамки текста»
  it("каждый меняет ровно своё; клетка выключенного уходит у всех строк разом — место отдано словам; что выбрано, помнит устройство", async () => {
    // экран рисуется заново на каждый выключатель, а сверяется один проект: с остальными на занятой машине тест выходил за свой предел
    useFleet.setState({ sessions: Object.fromEntries(Object.entries(useFleet.getState().sessions).filter(([, s]) => s.spec.project === "stock")) });
    work();
    await ready();
    fireEvent.click(knob());
    expect([seen(), cells()]).toEqual([SEEN.map(([, , on]) => on), [3]]);
    expect(bar()!.querySelectorAll("input")).toHaveLength(SEEN.length);
    for (const [i, [label]] of SEEN.entries()) {
      const was = seen();
      fireEvent.click(screen.getByLabelText(label));
      expect([label, seen(), cells()]).toEqual([label, was.map((v, k) => (k === i ? !v : v)), [i < 3 ? 2 : 3]]);
      cleanup();
      work();
      await waitFor(() => expect(plain().length).toBeGreaterThan(3));
      await waitFor(() => expect(seen()).toEqual(was.map((v, k) => (k === i ? !v : v))));
      fireEvent.click(knob());
      fireEvent.click(screen.getByLabelText(label));
      // тикеты приходят со своим чтением досок
      await waitFor(() => expect(seen()).toEqual(was));
    }
  });
  it("полоса — между шапкой и списком: он сдвинут, а не накрыт; закрывает её та же кнопка", async () => {
    work();
    await ready();
    const was = calls();
    expect([knob().getAttribute("aria-expanded"), bar()]).toEqual(["false", null]);
    fireEvent.click(knob());
    expect([...bar()!.parentElement!.children].map((x) => x.className.split(" ")[0])).toEqual(["pane-head", "viewbar", "scroll"]);
    expect([knob().getAttribute("aria-expanded"), calls()]).toEqual(["true", was]);
    fireEvent.click(knob());
    expect([knob().getAttribute("aria-expanded"), bar()]).toEqual(["false", null]);
  });
  it("всё, что устройство помнит от прежнего списка, — доска, группы по машинам, папки, складки, вид из трёх полей — чтению не мешает", async () => {
    for (const [k, v] of [["work.view", "board"], ["work.group", "machine"], ["work.spaces", false], ["work.nested", false], ["work.row", { call: true, doing: false, when: false }], ["work.closed", ["@server", "site", "stock/~waits", "+stock/~free", "+stock/stock-delo", "stock-arch@server"]]] as const) setLocal(k, v as never);
    work();
    await ready();
    expect([...document.querySelectorAll('[aria-label="Работа"] [data-drop-group]')].map((x) => x.getAttribute("data-drop-group"))).toEqual(expect.arrayContaining(["stock", "site", "infra"]));
    expect(project("site").querySelectorAll("[data-call]")).toHaveLength(0);
    // ветки свёрнуты сами: прежние пометки о папках к ним не относятся
    expect(row("lead").querySelector(".chev")!.getAttribute("aria-expanded")).toBe("false");
    expect(calls().length).toBeGreaterThan(5);
  });
});

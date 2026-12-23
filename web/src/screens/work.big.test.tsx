/// <reference types="node" />
// «Работа» на проекте в 88 сессий с досками мастерской: папки, знаки тикета на строке, вопросы человеку числом, выключатели вида, счёт и карта.
// Источник: слово владельца 23 дек. 2026 — «папки и вложенность», «держат тикеты, свободны и так далее — это визуал поверх сессии, а не группировка»,
// «сделать переключатели видимости новых фич».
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
import { getLocal, setLocal } from "../lib/local.ts";
import { failedReads } from "../shell/FailedBar.tsx";
import { useFleet } from "../store/fleet.ts";
import { Work } from "./Work.tsx";
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function work(at = "/work/stock-own-dock@server") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><At /><Routes><Route path="/work/:callsign?" element={<Work />} /><Route path="*" element={null} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  return qc;
}
const project = () => document.querySelector<HTMLElement>('[data-drop-group="stock"]')!;
const rows = () => [...project().querySelectorAll("[data-call]")].map((x) => x.getAttribute("data-call")!.replace(/^stock-|@server$/g, ""));
const row = (c: string) => project().querySelector<HTMLElement>(`[data-call="stock-${c}@server"]`);
const folders = () => [...project().querySelectorAll(".grp.sp .grp-name")].map((x) => `${x.querySelector(".mono")!.textContent} ${x.querySelector(".n")!.textContent}`);
const at = () => screen.getByTestId("at").textContent;
/** Что случилось с сессией: кадр картины. */
const change = (c: string, o: object) => act(() => { const ss = useFleet.getState().sessions, k = `stock-${c}@server`; useFleet.setState({ sessions: { ...ss, [k]: { ...ss[k], ...o } } }); });
const ALL = ["delo", "job", "judge", "judge-old", "own", "own-old"].map((w) => `+stock/stock-${w}`);

beforeEach(async () => {
  await fleetUp();
  for (const [k, v] of [["work.filter", "all"], ["work.closed", []], ["work.row", {}]] as const) setLocal(k, v as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));
/** Список собран: доски прочитаны, знаки стоят. */
const ready = () => waitFor(() => expect(project().querySelector(".stuck")).toBeTruthy());

describe("«Работа»: большой проект", () => {
  // чьё: код — на широком экране «Работа» без сессии в адресе сразу открывает её: пустого разговора нет
  it("под фильтром пусто, выбрали «Все» — разговор открывается сразу, а не со следующим кадром картины", async () => {
    act(() => useFleet.setState((f) => ({ you: { ...f.you!, person: "~nobody@x", addr: "~nobody@x" } })));
    setLocal("work.filter", "mine");
    work("/work");
    await waitFor(() => expect(document.body.textContent).toContain("Сессий нет"));
    expect(at()).toBe("/work");
    act(() => setLocal("work.filter", "all"));
    await waitFor(() => expect(at()).toMatch(/^\/work\/./));
  });
  it("88 сессий — четыре свёрнутые папки и одиночные строки под ними; складок по занятости, счёта и карты нет; в папке видна открытая", async () => {
    work();
    await ready();
    expect(folders()).toEqual(["delo 11", "job 17", "judge 15", "own 32"]);
    expect(rows()).toEqual(["own-dock", "arch", "arch-plan", "critic", "data", "design", "duty", "elder", "lead", "nightshift", "operator", "sage", "talk", "test-night"]);
    expect(project().querySelector(".psum")).toBeNull();
    expect(project().textContent).not.toMatch(/Свободны|Держат/);
  });
  it("под свёрнутым зовут — видно на нём: «?» и точка стоят у папки, у проекта и у родителя; прочитали — знака нет", async () => {
    work();
    await ready();
    const head = (w: string) => [...project().querySelectorAll<HTMLElement>(".grp.sp")].find((x) => x.querySelector(".mono")!.textContent === w)!, me = useFleet.getState().you!.person;
    const mark = (x: HTMLElement) => x.querySelector(".qmark, .newdot")?.className ?? null, ask = { id: "q", kind: "question", text: "Куда?", at: 1, to: me };
    expect([head("judge").querySelectorAll(".lamp.busy").length, head("delo").querySelectorAll(".lamp").length, mark(head("delo"))]).toEqual([3, 0, null]);
    change("delo-3", { unread: [me], result: "Готово" });
    expect(mark(head("delo"))).toBe("newdot");
    change("delo-7", { state: "waiting", ask });
    expect([mark(head("delo")), mark(head("job"))]).toEqual(["qmark", null]);
    // дочерняя под свёрнутым родителем
    fireEvent.click(screen.getByRole("button", { name: "Свернуть дочерние: stock-arch@server" }));
    expect(mark(row("arch")!)).toBeNull();
    change("arch-plan", { state: "waiting", ask });
    expect(mark(row("arch")!)).toBe("qmark");
    change("arch-plan", { state: "idle", ask: undefined });
    expect(mark(row("arch")!)).toBeNull();
    // проект: вопрос снят — осталось непрочитанное
    const top = () => project().querySelector<HTMLElement>(".grp:not(.sp)")!;
    expect(mark(top())).toBeNull();
    fireEvent.click(top().querySelector(".grp-name")!);
    expect(mark(top())).toBe("qmark");
    change("delo-7", { state: "idle", ask: undefined });
    expect(mark(top())).toBe("newdot");
    for (const c of ["delo-3", "lead"]) change(c, { unread: [] });
    expect(mark(top())).toBeNull();
  });
  // чьё: слово пользователя «работа сразу должна открывать последнюю сессию»; последней нет — ту, что ждёт его
  it("вход на устройстве без последней сессии открывает ждущую ответа, хотя она под свёрнутой папкой, — и она видна под ней", async () => {
    setLocal("work.last", "");
    const ss = useFleet.getState().sessions, me = useFleet.getState().you!.person, c = "stock-job-9@server";
    useFleet.setState({ sessions: { ...Object.fromEntries(Object.entries(ss).map(([k, s]) => [k, { ...s, ask: undefined }])), [c]: { ...ss[c], state: "waiting", ask: { id: "q", kind: "question", text: "Куда?", at: 1, to: me } } } });
    work("/work");
    await waitFor(() => expect(at()).toBe(`/work/${c}`));
    await waitFor(() => expect(row("job-9")!.classList.contains("sel")).toBe(true));
    expect(folders()).toContain("job 17");
  });
  it("занятость, вопрос, прочтение и тикет строку не двигают: меняются только знаки на ней", async () => {
    setLocal("work.closed", ALL as never);
    work();
    await ready();
    const place = rows(), me = useFleet.getState().you!.person;
    fireEvent.click(row("lead")!);
    await waitFor(() => expect(at()).toBe("/work/stock-lead@server"));
    for (const [c, o] of [["lead", { unread: [] }], ["talk", { state: "busy", doing: "пишет", last: Date.now() }], ["job-9", { state: "waiting", ask: { id: "q", kind: "question", text: "Куда?", at: 1, to: me } }], ["own-dock", { state: "idle", doing: undefined }]] as const) {
      change(c, o);
      expect(rows()).toEqual(place);
      // знаки приходят и уходят во второй строке: в первой — только имя, значок модели и время
      expect([...row("lead")!.children].map((x) => x.className.split(" ")[0])).toEqual(["lamp", "t", "when", "sub"]);
      expect(project().querySelector(".row .when :is(.qmark, .newdot, .stuck, .held, .lamps)")).toBeNull();
    }
    expect(row("job-9")!.querySelector(".qmark")).toBeTruthy();
    // ход у держателя кончился: его тикет встал — на строке сменился знак
    expect(row("own-dock")!.querySelector(".stuck")).toBeTruthy();
  });
  // чьё: просьба хозяйки страницы 22 дек. — доска есть у каждого проекта, а чтений не больше, чем проектов в списке
  it("доски читаются по разу у проектов, чьи сессии в списке, — и без своего определения; без тикетов — ни вопросов, ни отказа чтения", async () => {
    const spy = vi.spyOn(apiModule.api, "call"), qc = work();
    await ready();
    const asked = spy.mock.calls.filter(([d]) => (d as { name: string }).name === "board.get").map(([, i]) => (i as { project: string }).project);
    expect(asked.sort()).toEqual([...new Set(Object.values(useFleet.getState().sessions).flatMap((s) => s.spec.project ?? []))].sort());
    expect(asked).toContain("site");
    expect(document.querySelector('[data-drop-group="site"]')!.querySelector(".asks")).toBeNull();
    expect(failedReads(qc, [])).toEqual([]);
  });
  it("вторая строка — подпись сессии: чем занята, её фраза «сейчас» или чем кончила; тикет в неё не идёт — он знаком; прочитали — итог уходит", async () => {
    work();
    await ready();
    const sub = (c: string) => row(c)!.querySelector(".sub")!.textContent, me = useFleet.getState().you!.person;
    expect(sub("own-dock")).toBe("сводит правку в общую ветку · own-dock@server");
    expect(sub("arch")).toBe("делю модуль остатков, жду ответа по весам · 9 мин · arch@server");
    expect(sub("duty")).toBe("сдала смену, жду утреннего расписания машин · 11 ч · duty@serverстоп 2");
    expect(sub("sage")).toBe("sage@server");
    // возраст фразы «сейчас» — отдельно от слов: они обрезаются, он виден всегда; у слов о ходе его нет
    expect(["arch", "own-dock"].map((c) => row(c)!.querySelector(".sub > .aged")?.textContent)).toEqual([" · 9 мин", undefined]);
    expect(sub("lead")).toBe("Приёмка быстрее на треть: 41 паллета в час против 31.\nсканер dock больше не читает дважды · lead@server");
    change("lead", { unread: [] });
    expect(sub("lead")).toBe("lead@server");
    // ход сильнее прежнего итога
    change("own-dock", { result: "Готово", unread: [me] });
    expect(sub("own-dock")).toBe("сводит правку в общую ветку · own-dock@server");
  });
  it("тикет в руках — знак на строке: вставший — «стоп», остальные — значком, в подсказке тикет и чего он ждёт; один открывает его, несколько — доски", async () => {
    setLocal("work.closed", ALL as never);
    work();
    await ready();
    const sign = (c: string) => row(c)!.querySelector<HTMLAnchorElement>(".stuck, .held");
    expect([sign("duty"), sign("own-return")].map((x) => [x!.className, x!.textContent])).toEqual([["stuck", "стоп 2"], ["stuck", "стоп"]]);
    expect(["job", "judge-ship", "operator"].map((c) => [sign(c)!.className, sign(c)!.title])).toEqual([["held", "Довести сборку до одного круга · ждёт запроса #214"], ["held", "Окно отгрузки по средам · ждёт другого тикета"], ["held", "Проверить распродажу на копии склада"]]);
    expect(sign("critic")).toBeNull();
    fireEvent.click(sign("own-return")!);
    await waitFor(() => expect(at()).toBe("/workshop/stock/t/stock-w41"));
    cleanup();
    work();
    await ready();
    fireEvent.click(sign("duty")!);
    await waitFor(() => expect(at()).toBe("/workshop/stock/boards"));
  });
  it("тикет ждёт только срока — подсказка знака называет час", async () => {
    const call = apiModule.api.call.bind(apiModule.api), term = { at: new Date().setHours(23, 59, 0, 0), or: "снять замер суток" };
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const r: any = await call(def, input, o);
      return def.name === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map(({ waits, ...t }: any) => (waits ? { ...t, term } : t)) })) } : r;
    }) as never);
    setLocal("work.closed", ALL as never);
    work();
    await ready();
    expect(row("job")!.querySelector<HTMLElement>(".held")!.title).toBe("Довести сборку до одного круга · ждёт до 23:59");
  });
  it("Enter на знаке тикета разговор не открывает: клавиша — ссылке, а не строке", async () => {
    work();
    await ready();
    fireEvent.keyDown(row("duty")!.querySelector(".stuck")!, { key: "Enter" });
    expect(at()).toBe("/work/stock-own-dock@server");
    fireEvent.keyDown(row("duty")!, { key: "Enter" });
    await waitFor(() => expect(at()).toBe("/work/stock-duty@server"));
  });
  it("вопросы человеку с доски — числом в шапке проекта, и у свёрнутого тоже; один открывает его", async () => {
    setLocal("work.closed", ["stock"] as never);
    work();
    const asks = await waitFor(() => { const x = project().querySelector<HTMLAnchorElement>(".grp .asks"); expect(x).toBeTruthy(); return x!; });
    expect([asks.textContent, asks.title]).toEqual(["1", "Закрыть старые ворота на время ремонта?"]);
    fireEvent.click(asks);
    await waitFor(() => expect(at()).toBe("/workshop/stock/t/stock-w40"));
  });
});

// чьё: слово владельца 23 дек. — «закрепить пересекает редактировать»
describe("закрепление", () => {
  it("булавка — часть первой строки, рядом со временем: нажатие закрепляет, а сессию не открывает; закреплённая встаёт наверх", async () => {
    work();
    await ready();
    const pin = (c: string) => row(c)!.querySelector<HTMLElement>(".when .tail > .pinbtn")!;
    expect(pin("talk").getAttribute("aria-label")).toBe("Закрепить");
    expect(pin("talk").parentElement!.querySelector(".ago")).toBeTruthy();
    fireEvent.click(pin("talk"));
    await waitFor(() => expect(rows()[0]).toBe("talk"));
    expect([pin("talk").getAttribute("aria-label"), at()]).toEqual(["Открепить", "/work/stock-own-dock@server"]);
    fireEvent.keyDown(pin("talk"), { key: "Enter" });
    expect(at()).toBe("/work/stock-own-dock@server");
    fireEvent.click(pin("talk"));
    await waitFor(() => expect(rows()[0]).toBe("own-dock"));
  });
});

describe("«Вид списка»: одна вещь — один выключатель", () => {
  /** Чем каждая вещь видна в списке. */
  const SEEN: Array<[label: string, sign: string, on: boolean]> = [
    ["Позывной", ".row .sub .mono", true], ["Чем занята", ".row .sub > .said", true], ["Тикет", ".row .stuck, .row .held", true], ["Время", ".row .ago", true],
    ["Дочерние под родителем", ".kidsbtn", true], ["Вопросы вам", ".asks", true], ["Счёт по занятости", ".pcount", false], ["Карта сессий", ".pmap", false],
  ];
  const seen = () => SEEN.map(([, sign]) => !!project().querySelector(sign));
  it("по умолчанию счёт и карта выключены, остальное видно; каждый выключатель меняет ровно своё, и это помнит устройство", async () => {
    work();
    await ready();
    await waitFor(() => expect(seen()).toEqual(SEEN.map(([, , on]) => on)));
    fireEvent.click(screen.getByRole("button", { name: "Вид списка" }));
    const knobs = () => [...document.querySelectorAll<HTMLInputElement>('.viewbar input')];
    await waitFor(() => expect(knobs()).toHaveLength(SEEN.length));
    for (const [i, [label]] of SEEN.entries()) {
      const knob = () => screen.getByLabelText<HTMLInputElement>(label), was = seen();
      fireEvent.click(knob());
      expect([label, seen()]).toEqual([label, was.map((v, k) => (k === i ? !v : v))]);
      expect(Object.values(getLocal<Record<string, boolean>>("work.row", {})).filter((v, k) => v !== SEEN[k][2])).toHaveLength(1);
      fireEvent.click(knob());
      expect(seen()).toEqual(was);
    }
  });
  // чьё: слово владельца 23 дек. — выключатели списка не накрывают: он сдвинут, и видно, что меняется
  it("выключатели — полосой между шапкой и списком: открыта — все строки на месте; нажали — список сменился, полоса открыта; закрывает её та же кнопка", async () => {
    work();
    await ready();
    const knob = () => screen.getByRole("button", { name: "Вид списка" }), bar = () => document.querySelector<HTMLElement>(".viewbar"), was = rows();
    expect([knob().getAttribute("aria-expanded"), bar()]).toEqual(["false", null]);
    fireEvent.click(knob());
    expect(knob().getAttribute("aria-expanded")).toBe("true");
    // в самой панели, а не окном поверх неё: шапка, полоса, список
    const pane = bar()!.parentElement!;
    expect(pane.getAttribute("aria-label")).toBe("Работа");
    expect([...pane.children].map((x) => x.className.split(" ")[0])).toEqual(["pane-head", "viewbar", "scroll"]);
    expect(rows()).toEqual(was);
    expect(project().querySelector(".pmap")).toBeNull();
    fireEvent.click(screen.getByLabelText("Карта сессий"));
    expect(project().querySelector(".pmap")).toBeTruthy();
    expect([rows(), !!bar()]).toEqual([was, true]);
    fireEvent.click(knob());
    expect([knob().getAttribute("aria-expanded"), bar(), !!project().querySelector(".pmap")]).toEqual(["false", null, true]);
  });
  it("запись прежнего вида — из трёх полей: она действует, а новые части встают по умолчанию — дочерние остаются под родителем", async () => {
    setLocal("work.row", { call: true, doing: true, when: false } as never);
    work();
    await ready();
    expect(project().querySelector(".row .ago")).toBeNull();
    expect(screen.getByRole("button", { name: "Свернуть дочерние: stock-arch@server" })).toBeTruthy();
    expect(project().querySelector(".psum")).toBeNull();
  });
  it("всё, что устройство помнит от прежнего списка, — доска, группы по машинам, складки — чтению не мешает: список встаёт, свёрнутое и раскрытое на месте", async () => {
    for (const [k, v] of [["work.view", "board"], ["work.group", "machine"], ["work.spaces", false], ["work.nested", false], ["work.row", { call: true, doing: true, when: true }], ["work.closed", ["@server", "site", "stock/~waits", "+stock/~free", "stock-arch@server", "+stock/stock-delo"]]] as const) setLocal(k, v as never);
    work();
    await ready();
    expect([...document.querySelectorAll('[aria-label="Работа"] [data-drop-group]')].map((x) => x.getAttribute("data-drop-group"))).toEqual(expect.arrayContaining(["stock", "site", "infra"]));
    expect(document.querySelectorAll('[data-drop-group="site"] [data-call]')).toHaveLength(0);
    expect(folders()).toEqual(["delo 11", "job 17", "judge 15", "own 32"]);
    expect(rows().slice(0, 11)).toEqual(Array.from({ length: 11 }, (_, i) => `delo-${i + 2}`));
    expect(rows().slice(11, 14)).toEqual(["own-dock", "arch", "critic"]);
  });
});

describe("счёт и карта — включены человеком", () => {
  beforeEach(() => setLocal("work.row", { count: true, map: true } as never));
  it("счёт и карта — по всем сессиям проекта, а не по фильтру; держащая тикет без хода — среди свободных", async () => {
    setLocal("work.filter", "mine" as never);
    work();
    await ready();
    expect(project().querySelector(".pcount")!.textContent).toBe("закончили 1встали 2работают 17свободны 68");
    expect(project().querySelectorAll(".pmap button")).toHaveLength(88);
  });
  it("клетка карты открывает сессию, список под ней не прокручивается; после щелчка по клетке уже открытой следующая открытая строка прокручивается на вид", async () => {
    work();
    await ready();
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const cell = (c: string) => project().querySelector(`[data-of="stock-${c}@server"]`)!;
    fireEvent.click(cell("duty"));
    await waitFor(() => expect(at()).toBe("/work/stock-duty@server"));
    fireEvent.click(cell("duty"));
    expect(scrolled).not.toHaveBeenCalled();
    fireEvent.click(row("lead")!);
    await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
  });
  it("клетка сессии из свёрнутой папки: открытая встаёт строкой под папкой, ушли с неё — папка снова одной строкой", async () => {
    work();
    await ready();
    fireEvent.click(project().querySelector('[data-of="stock-job-7@server"]')!);
    await waitFor(() => expect(rows()[0]).toBe("job-7"));
    expect(row("job-7")!.classList.contains("sel")).toBe(true);
    expect(folders()).toEqual(["delo 11", "job 17", "judge 15", "own 32"]);
    fireEvent.click(row("critic")!);
    await waitFor(() => expect(row("job-7")).toBeNull());
  });
});

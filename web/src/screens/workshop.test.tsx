/// <reference types="node" />
// Экран «Мастерская» на моке флота: тикеты лежат на досках, страницы только показывают.
// чьё: дизайн мастерской, закреплён словом владельца 10 дек.; «только показ» — его принцип того же дня.
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import { CallError, WorkshopDef, workshopGet } from "@sb/protocol";
import * as apiModule from "../api.ts";
import { ago } from "../lib/time.ts";
import { reads } from "../reads.ts";
import { setLocal } from "../lib/local.ts";
import { FailedBar } from "../shell/FailedBar.tsx";
import { Workshop, WorkshopTicket } from "./Workshop.tsx";
function open(at: string) {
  reads.clear();
  return render(
    <MantineProvider><QueryClientProvider client={reads}><FailedBar /><MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/workshop/:project?/:tab?" element={<Workshop />} />
        <Route path="/workshop/:project/t/:id" element={<WorkshopTicket />} />
        <Route path="/work/:callsign?" element={null} />
      </Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>,
  );
}
/** Номера тикетов доски — в порядке показа. */
const ids = (board: string) => [...document.querySelectorAll(`[data-board="${board}"] [data-ticket]`)].map((x) => x.getAttribute("data-ticket"));
/** Всё, чем на странице можно что-то изменить: кнопки, поля, переключатели. Ссылки и раскрытие свёрнутого — не действия. */
const controls = (el: Element) => el.querySelectorAll("button, input, textarea, select, [role=button], [role=switch], [role=checkbox]").length;

beforeEach(async () => {
  // тест идёт в полдень: строки мока «минут назад» ложатся в одни и те же дни в любой час запуска. Часы остаются часами теста: с настоящими
  // таймерами ожидание длилось бы настоящую секунду, и на занятой машине её не хватало
  vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
  await fleetUp();
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("«Мастерская»", () => {
  it("раздел показывает «Мастерскую» проекта", async () => {
    open("/workshop/arena/boards");
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Мастерская");
    await waitFor(() => expect(ids("problems").length).toBe(8));
    expect(screen.getAllByRole("tab").map((x) => [x.textContent, x.getAttribute("aria-selected")])).toEqual([["Обзор", "false"], ["Доски", "true"], ["Панель", "false"], ["Книга", "false"], ["Устройство", "false"]]);
  });

  // чьё: слово владельца 15 дек. — пауза мастерской
  it("переключатель «Пауза» в шапке ставит и снимает паузу мастерской: шапка её показывает после перечитывания", async () => {
    open("/workshop/arena");
    const sw = await screen.findByRole<HTMLInputElement>("switch", { name: "Пауза" });
    expect(sw.checked).toBe(false);
    expect(document.querySelector(".fhead.paused")).toBeNull();
    fireEvent.click(sw);
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>("switch", { name: "Пауза" }).checked).toBe(true));
    expect(document.querySelector(".fhead.paused")).toBeTruthy();
    expect((await waitFor(() => apiModule.api.call(workshopGet, { project: "arena" }))).paused).toMatchObject({ by: expect.stringContaining("~") });
    fireEvent.click(screen.getByRole("switch", { name: "Пауза" }));
    await waitFor(() => expect(document.querySelector(".fhead.paused")).toBeNull());
  });

  // чьё: слово владельца — закреплённая секция «Обзор отвечает на вопросы владельца» и его «да» прототипу 12 дек.
  it("обзор — первая вкладка и открывается по умолчанию: складывается из трёх чтений — досок, панели и книги", async () => {
    const names: string[] = [], call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) => (names.push(def.name), call(def, input, o))) as never);
    open("/workshop/arena");
    await waitFor(() => expect([...document.querySelectorAll(".wover [data-over]")].map((x) => x.getAttribute("data-over"))).toEqual(["human", "deeds", "stands", "main", "walls", "piles"]));
    expect(screen.getAllByRole("tab").map((x) => [x.textContent, x.getAttribute("aria-selected"), x.getAttribute("href")]).slice(0, 2)).toEqual([["Обзор", "true", "/workshop/arena"], ["Доски", "false", "/workshop/arena/boards"]]);
    expect([...new Set(names)].filter((n) => /^(board|panel|book|ticket)\./.test(n)).sort()).toEqual(["board.get", "book.get", "panel.get"]);
    expect(controls(document.querySelector(".wover")!)).toBe(0);
    expect(document.querySelector('[data-over="human"] [data-ticket]')!.getAttribute("data-ticket")).toBe("arena-w41");
  });

  it("обзор: стена — число вне цели с тикетом: стопка, чего ждёт словами человека, держатель и его фраза «сейчас»; нажатие ведёт в тикет", async () => {
    open("/workshop/arena");
    const wall = async (name: string) => waitFor(() => { const el = document.querySelector(`[data-wall="${name}"]`); expect(el).toBeTruthy(); return el!; });
    const deaths = await wall("crowd-deaths");
    expect([...document.querySelectorAll('[data-over="walls"] [data-wall]')].map((x) => x.getAttribute("data-wall"))).toEqual(["crowd-deaths", "windows-play", "milestones"]);
    expect(deaths.getAttribute("href")).toBe("/workshop/arena/t/arena-w60");
    // круг — из чтения досок: сколько раз правка не удержала число; кругов не было — слова нет
    expect(deaths.querySelector(".wwall-h")!.textContent).toBe("Смертей в час, худшая зона✕ 8,6цель ≤ 7,7круг 2");
    expect(deaths.querySelector("[data-round]")!.textContent).toBe("круг 2");
    expect(deaths.querySelector("[data-pile]")!.getAttribute("data-pile")).toBe("wait");
    // имя проверки словами человека приходит с определением мастерской — отдельным чтением: ждём его, а не миг первой отрисовки
    await waitFor(() => expect(deaths.querySelector("[data-pile]")!.textContent).toMatch(/^ждёт меру «смертей в час после правки» — рано: 12 минут из 30 · /));
    expect(deaths.querySelector("[data-says]")!.textContent).toMatch(/^crowd-owner: сверяю стаи Деревни Огама/);
    const free = await wall("windows-play");
    // возраст тикета, а не время последней правки: w61 заведён 74 минуты назад, его последняя строка — 44
    expect(free.querySelector("[data-pile]")!.textContent).toBe(`можно брать · никто не взял ${ago(Date.now() - 74 * 60_000)}`);
    expect(ago(Date.now() - 74 * 60_000)).not.toBe(ago(Date.now() - 44 * 60_000));
    expect(free.querySelector("[data-says]")).toBeNull();
    expect(free.querySelector("[data-round]")).toBeNull();
    // число в цели и число без тикета стеной не становятся
    expect(document.querySelector('[data-wall="crowd-attack"], [data-wall="door-stuck"]')).toBeNull();
  });

  it("обзор: три стопки считают тикеты досок ролей и ведут на «Доски»; рядом — что держат, что ждёт меру и чем кончились закрытые", async () => {
    open("/workshop/arena");
    await waitFor(() => expect(document.querySelector('[data-over="piles"]')).toBeTruthy());
    const piles = document.querySelector('[data-over="piles"]')!;
    expect([...piles.querySelectorAll("a[data-pile]")].map((x) => [x.getAttribute("data-pile"), x.textContent, x.getAttribute("href")])).toEqual([["ready", "3можно брать", "/workshop/arena/boards"], ["work", "4в работе", "/workshop/arena/boards"], ["wait", "5ждёт", "/workshop/arena/boards"]]);
    // числа книги приходят своим запросом позже досок: ждём сигнал — строку числа, а не время
    await waitFor(() => expect(piles.querySelector("[data-held]")?.textContent).toBe("67 %правок держат"));
    expect(piles.querySelector("[data-kept]")!.textContent).toBe("4держат");
    expect(piles.querySelector("[data-failed]")!.textContent).toBe("2не держат");
    expect(piles.querySelector("[data-asking]")!.textContent).toBe("1ждут меру");
    expect(piles.querySelector("[data-kinds]")!.textContent).toBe("ждут: запрос 1 · тикет 3 · меру 1");
    expect(piles.querySelector("[data-closed]")!.textContent).toBe("закрыто: сделано 1 · снято 1 · дубль 1 · ложная тревога 1");
  });

  // чьё: договор «Работа не встаёт молча» — срок делает тикет ждущим; ссылок у такого тикета нет
  it("тикет, который ждёт только срока, открывается на «Обзоре», «Досках», «Панели» и своей страницей: до какого часа и что будет сделано", async () => {
    const call = apiModule.api.call.bind(apiModule.api), term = { at: new Date(2026, 11, 10, 14, 30).getTime(), or: "снять замер суток" };
    const late = <T extends { id: string }>(t: T): T => (t.id === "arena-w57" || t.id === "arena-w61" ? { ...t, term } : t);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const r: any = await call(def, input, o);
      if (def.name === "panel.get") return { ...r, workers: r.workers.map((w: any) => ({ ...w, tickets: w.tickets.map(late) })) };
      return def.name !== "board.get" ? r : r.ticket ? { ticket: late(r.ticket) } : { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map(late) })) };
    }) as never);
    const words = "ждёт до 14:30: снять замер суток";
    open("/workshop/arena");
    await waitFor(() => expect(document.querySelector('[data-wall="windows-play"] [data-pile="wait"]')!.textContent).toContain(words));
    expect(document.querySelector("[data-kinds]")!.textContent).toBe("ждут: запрос 1 · тикет 3 · срок 2 · меру 1");
    cleanup();
    open("/workshop/arena/boards");
    await waitFor(() => expect(document.querySelector('[data-ticket="arena-w61"] [data-waits]')!.textContent).toContain(words));
    cleanup();
    open("/workshop/arena/panel");
    await waitFor(() => expect(document.querySelector('[data-worker="coder-2@server"]')!.textContent).toContain(words));
    cleanup();
    open("/workshop/arena/t/arena-w57");
    await waitFor(() => expect(document.querySelector("[data-term]")!.textContent).toBe("до 14:30: снять замер суток"));
  });

  // чьё: дизайн ожиданий, принят 22 дек.: у ждущего назван корень, вопрос человеку никого не держит — видно, что уже делают и до какого часа можно возразить
  it("цепочка называет корень, корень — с какого часа стоит и сколько за ним; вопрос человеку говорит «идём так» и час — на досках и странице тикета", async () => {
    open("/workshop/arena/boards");
    const tile = async (id: string) => waitFor(() => { const el = document.querySelector(`[data-ticket="arena-${id}"]`); expect(el).toBeTruthy(); return el!; });
    // w64 ждёт w63, а тот — w62: оба называют конец цепочки
    for (const id of ["w63", "w64"]) expect((await tile(id)).querySelector("[data-waits]")!.textContent).toMatch(/^ждёт: Таблицы опасностей собраны на прошлой версии игры · /);
    const root = await tile("w62");
    expect([root.querySelector("[data-since]")!.textContent, root.querySelector("[data-behind]")!.textContent]).toEqual(["стоит с 9 дек. 18:20", "за ним 2"]);
    expect((await tile("w57")).querySelector("[data-since]")).toBeNull();
    expect((await tile("w41")).querySelector("[data-or]")!.textContent).toBe("идём так: добор оставлен: акт длиннее, но бой живее · до пт 14:00");
    cleanup();
    open("/workshop/arena/t/arena-w64");
    await waitFor(() => expect(document.querySelector("[data-root]")!.textContent).toBe("ждёт arena-w62"));
    expect(document.querySelector("[data-root] a")!.getAttribute("href")).toBe("/workshop/arena/t/arena-w62");
    cleanup();
    open("/workshop/arena/t/arena-w41");
    await waitFor(() => expect(document.querySelector("[data-term]")!.textContent).toBe("добор оставлен: акт длиннее, но бой живее · возразить до пт 14:00"));
  });

  // чьё: дизайн поручения, слово владельца 22 дек.; стык дизайнов того же дня — поручение на доске человека остаётся делом держателя
  it("поручение: доска, тикет и панель говорят, кто поручил и у кого оно; вернулось — «принимает»; число передач — когда их больше двух", async () => {
    open("/workshop/arena/boards");
    const tile = async (id: string) => waitFor(() => { const el = document.querySelector(`[data-ticket="arena-${id}"]`); expect(el).toBeTruthy(); return el!; });
    const says = (el: Element) => [el.querySelector("[data-holder]")!.textContent, el.querySelector("[data-passes]")?.textContent];
    expect(says(await tile("w65"))).toEqual(["move-owner → coder-2", "передач 3"]);
    expect(says(await tile("w66"))).toEqual(["принимает crowd-owner", undefined]);
    // обычный тикет — как был
    expect(says(await tile("w57"))).toEqual(["coder-2", undefined]);
    cleanup();
    open("/workshop/arena/t/arena-w65");
    await waitFor(() => expect(document.querySelector(".wstate")!.textContent).toMatch(/^поручил move-owner → coder-2 · /));
    expect([...document.querySelectorAll(".wstate a[data-holder]")].map((a) => a.getAttribute("href"))).toEqual(["/work/move-owner@server", "/work/coder-2@server"]);
    expect(document.querySelector(".wstate [data-passes]")!.textContent).toBe("передач 3");
    cleanup();
    open("/workshop/arena/t/arena-w66");
    await waitFor(() => expect(document.querySelector(".wstate")!.textContent).toMatch(/^принимает crowd-owner · /));
    cleanup();
    open("/workshop/arena/panel");
    const asked = async (who: string) => waitFor(() => { const el = document.querySelector(`[data-worker="${who}@server"]`); expect(el).toBeTruthy(); return [...el!.querySelectorAll("[data-asker]")].map((x) => x.textContent); });
    expect([await asked("coder-2"), await asked("crowd-owner")]).toEqual([["от move-owner"], ["принимает"]]);
  });

  it("поручение на доске человека — дело держателя: в «Ждёт вас» его нет, на доске оно «в работе»", async () => {
    open("/workshop/arena");
    await waitFor(() => expect([...document.querySelectorAll('[data-over="human"] [data-ticket]')].map((x) => x.getAttribute("data-ticket"))).toEqual(["arena-w41"]));
    cleanup();
    open("/workshop/arena/boards");
    const tile = await waitFor(() => { const el = document.querySelector('[data-board="human"] [data-ticket="arena-w67"]'); expect(el).toBeTruthy(); return el!; });
    expect([tile.getAttribute("data-pile"), tile.classList.contains("human")]).toEqual(["work", false]);
    // вопрос человеку — первым, хотя его стопка («ждёт») ниже «в работе»
    expect(ids("human")).toEqual(["arena-w41", "arena-w67"]);
    expect(document.querySelector('[data-ticket="arena-w41"]')!.classList.contains("human")).toBe(true);
  });

  it("обзор: блок главного числа есть только у проекта с отмеченным числом; в цели оно стеной не идёт", async () => {
    open("/workshop/arena");
    await waitFor(() => expect(document.querySelector('[data-over="main"]')).toBeTruthy());
    const main = document.querySelector('[data-over="main"]')!;
    expect([main.querySelector("h2")!.textContent, main.querySelector(".wbig")!.textContent]).toEqual(["Время впустую", "✓ 9 %цель ≤ 10 %"]);
    expect(main.querySelector("[data-wall]")).toBeNull();
    cleanup();
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) =>
      def.name === "book.get" ? call(def, input, o).then((r: any) => ({ ...r, numbers: r.numbers.map(({ main: _m, ...n }: any) => n) })) : call(def, input, o)) as never);
    open("/workshop/arena");
    await waitFor(() => expect(document.querySelector('[data-over="walls"]')).toBeTruthy());
    expect(document.querySelector('[data-over="main"]')).toBeNull();
  });

  // чьё: код — адрес без проекта: последний открытый, иначе первый с папкой в git
  it("раздел без проекта в адресе открывает последний открытый проект, без него — первый, у которого названа папка в git", async () => {
    // последний открытый проект помнит устройство: соседние проверки его уже назвали
    setLocal("workshop.project", "");
    open("/workshop");
    expect((await screen.findByRole<HTMLInputElement>("combobox", { name: "Проект" })).value).toBe("Бот");
    cleanup();
    setLocal("workshop.project", "arena");
    open("/workshop");
    expect((await screen.findByRole<HTMLInputElement>("combobox", { name: "Проект" })).value).toBe("Арена");
  });

  // чьё: приёмка дизайна 10 дек. — проект без своего определения — обычное состояние, а не сбой загрузки; доска «Задачи» — договор поручения, правило 12
  it("своего определения нет — доска «Задачи», панель и книга пусты, «Устройство» говорит это строкой: ни блока сбоя, ни полосы отказов", async () => {
    const calm = async () => { await waitFor(() => expect(reads.isFetching()).toBe(0)); expect([document.querySelector(".hole"), ...screen.queryAllByRole("alert")]).toEqual([null]); };
    const page = open("/workshop/sb/boards");
    await waitFor(() => expect(document.querySelector('[data-board="human"]')?.textContent).toContain("Задачи"));
    await calm();
    expect(document.querySelector("[data-no-def]")).toBeNull();
    page.unmount();
    for (const [tab, said] of [["", null], ["panel", null], ["book", null], ["setup", "Определение мастерской ещё не применено"]] as const) {
      const page = open(`/workshop/sb/${tab}`);
      expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Мастерская");
      await calm();
      expect(document.querySelector("[data-no-def]")?.textContent ?? null).toBe(said);
      page.unmount();
    }
  });
  /** Доски «Арены» с правкой строк: edit — новое у тикета, more — ещё тикеты доски. */
  const boarded = (edit: (t: any) => object, more: Record<string, object[]> = {}) => {
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const r: any = await call(def, input, o);
      return def.name === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: [...b.tickets, ...(more[b.name] ?? [])].map((t: any) => ({ ...t, ...edit(t) })) })) } : r;
    }) as never);
  };
  // чьё: находки code-front-coder-2, приняты хозяйкой страницы 22 дек.
  it.each([["без своего определения", false], ["с определением, где нет ни одной доски", true]])("тикет проекта %s: полосы отказа нет, доска — «Задачи», вопрос человеку — «Идём так»", async (_what, own) => {
    const call = apiModule.api.call.bind(apiModule.api), at = Date.now();
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) => (def.name === "board.get" && input.ticket
      ? Promise.resolve({ ticket: { id: "sb-w1", board: "human", title: "Продлить домен?", state: "free", since: at, moved: at, by: "coder@server", gist: "", ready: "", lines: [], machine: "", links: [], term: { at: at + 60_000, or: "продлеваю на год" } } }) : def.name === "workshop.get" && own
        ? Promise.resolve({ project: "sb", repo: "acme/roles/sb", commit: "0".repeat(40), at, paused: false, def: WorkshopDef.parse({ project: "sb" }) }) : call(def, input, o))) as never);
    open("/workshop/sb/t/sb-w1");
    await waitFor(() => expect(document.querySelector(".wstate .chip")?.textContent).toBe("Задачи"));
    await waitFor(() => expect(reads.isFetching()).toBe(0));
    expect(document.querySelector("[data-term]")!.textContent).toMatch(/^продлеваю на год · возразить до/);
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
  });
  // чьё: проход поручения в коробке 23 дек. — страница тикета на миг подписывала доску служебным именем
  it("определение ещё читается — ни имени доски, ни слов о сроке; прочитано — то и другое верно с первого раза", async () => {
    const call = apiModule.api.call.bind(apiModule.api); let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) => (def.name === "workshop.get" ? gate.then(() => call(def, input, o)) : call(def, input, o))) as never);
    open("/workshop/arena/t/arena-w41");
    await waitFor(() => expect(document.querySelector(".wstate")).toBeTruthy());
    expect([document.querySelector(".wstate .chip"), document.querySelector("[data-term]")]).toEqual([null, null]);
    go();
    await waitFor(() => expect(document.querySelector(".wstate .chip")?.textContent).toBe("Вопросы владельцу"));
    expect(document.querySelector("[data-term]")!.textContent).toContain("возразить до");
  });
  it("число вне цели видно, и когда его тикет держит других: значение и цель — в строке «Стоит», второй раз тикета нет", async () => {
    boarded((t) => (t.id === "arena-w61" ? { behind: 1 } : {}));
    open("/workshop/arena");
    const row = await waitFor(() => { const el = document.querySelector('[data-stands="arena-w61"]'); expect(el).toBeTruthy(); return el!; });
    expect([...row.querySelectorAll("[data-out]")].map((x) => x.textContent)).toEqual(["Окна играют✕ 68 %цель ≥ 95 %", "Вех на героя из 14✕ 6,2цель ≥ 14"]);
    expect([...document.querySelectorAll("[data-wall]")].map((x) => x.getAttribute("data-wall"))).toEqual(["crowd-deaths"]);
  });
  // чьё: закреплённая секция «Обзор отвечает на вопросы владельца» — «стена: круг, кто ведёт, чего ждёт»
  it("беда в блоке «Стоит» говорит круг, чего ждёт — словами человека — и кто ведёт; кругов не было и не ждёт — слов нет", async () => {
    boarded((t) => (t.id === "arena-w60" ? { stands: Date.now() - 5 * 3_600_000 } : t.id === "arena-w52" ? { behind: 1, round: 4 } : {}));
    open("/workshop/arena");
    const row = (id: string) => document.querySelector(`[data-stands="${id}"]`), text = (id: string, at: string) => row(id)!.querySelector(`[${at}]`)?.textContent;
    await waitFor(() => expect(row("arena-w60")).toBeTruthy());
    await waitFor(() => expect(text("arena-w60", "data-waits")).toBe("ждёт меру «смертей в час после правки» — рано: 12 минут из 30"));
    expect([...row("arena-w60")!.querySelectorAll("[data-round]")].map((x) => x.textContent)).toEqual(["круг 2"]);
    expect(text("arena-w60", "data-says")).toMatch(/^crowd-owner: сверяю стаи/);
    expect([text("arena-w52", "data-round"), text("arena-w52", "data-waits"), text("arena-w52", "data-says")]).toEqual(["круг 4", "ждёт запрос на слияние #612", expect.stringMatching(/^move-owner/)]);
    expect([text("arena-w62", "data-round"), text("arena-w62", "data-waits"), text("arena-w62", "data-says")]).toEqual([undefined, undefined, "никто не взял"]);
  });
  it("«Ждёт вас»: первым — вопрос, за которым ждут больше, потом старшие; остаток — ссылкой на доски", async () => {
    const q = (n: number, more: object = {}) => ({ id: `arena-w${n}`, board: "human", title: `Вопрос ${n}`, state: "free", since: Date.now() - n * 1000, moved: 1, ...more });
    boarded(() => ({}), { human: [q(901), q(902), q(903), q(904, { behind: 7, stands: Date.now() - 86_400_000 })] });
    open("/workshop/arena");
    const block = await waitFor(() => { const el = document.querySelector('[data-over="human"]'); expect(el).toBeTruthy(); return el!; });
    expect([...block.querySelectorAll("[data-ticket]")].map((x) => x.getAttribute("data-ticket"))).toEqual(["arena-w904", "arena-w41", "arena-w903"]);
    expect(block.querySelector("[data-behind]")!.textContent).toBe("за ним 7");
    expect([block.querySelector("[data-more]")!.textContent, block.querySelector("[data-more]")!.getAttribute("href")]).toEqual(["ещё 2", "/workshop/arena/boards"]);
  });
  it("тикет доски человека, который взяла сессия, человека не ждёт: на «Обзоре» его нет, на доске он «в работе»", async () => {
    boarded((t) => (t.id === "arena-w41" ? { state: "taken", holder: "coder@server", term: undefined } : {}));
    open("/workshop/arena");
    await waitFor(() => expect(document.querySelector('[data-over="stands"]')).toBeTruthy());
    expect(document.querySelector('[data-over="human"]')).toBeNull();
    cleanup();
    open("/workshop/arena/boards");
    const tile = await waitFor(() => { const el = document.querySelector('[data-ticket="arena-w41"]'); expect(el).toBeTruthy(); return el!; });
    expect([tile.getAttribute("data-pile"), tile.classList.contains("human")]).toEqual(["work", false]);
  });
  it("чтение досок отказало — блок с причиной и «Повторить»", async () => {
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) => (def.name === "board.get" ? Promise.reject(new CallError("records_failed", "записи не ответили")) : call(def, input, o))) as never);
    open("/workshop/arena/boards");
    await waitFor(() => expect(document.querySelector(".hole")).toBeTruthy());
    expect(document.querySelector("[data-no-def]")).toBeNull();
  });

  // чьё: просьба владельца 22 дек. — план, остаток и срок видны без вопроса; слова срока и порядок — хозяйка страницы
  it("«Дела»: сколько сделано, кто ведёт и срок по темпу; раньше кончится — выше; без срока — почему", async () => {
    // только час: таймеры и так поддельные (src/test-clock.ts), а с настоящими waitFor ждал бы одну настоящую секунду
    vi.setSystemTime(new Date(2026, 11, 22, 12, 0));
    open("/workshop/arena");
    const said = async () => waitFor(() => { const all = [...document.querySelectorAll("[data-deed]")]; expect(all).toHaveLength(4); return all.map((x) => [x.getAttribute("data-deed"), x.querySelector("[data-done]")!.textContent, x.querySelector("[data-till]")?.textContent, x.querySelector(".fnote")!.textContent]); });
    expect(await said()).toEqual([
      ["arena-w60", "5 из 6", "≈ к 14:00", "crowd-owner · 1 часть, 2 ч"],
      ["arena-w52", "3 из 8", "≈ к 20:00", "move-owner · 4 части подряд, по 2 ч"],
      ["arena-w64", "1 из 4", undefined, "fight-owner · ждёт: Таблицы опасностей собраны на прошлой версии игры"],
      ["arena-w57", "0 из 2", "срок —", "coder-2 · 2 части подряд, за сутки ничего не закрыто"],
    ]);
    // чтение старое, часы ушли: срок — от нынешнего часа, прошедшего на странице нет
    vi.setSystemTime(new Date(2026, 11, 22, 21, 0));
    cleanup();
    open("/workshop/arena");
    expect((await said()).slice(0, 2).map((x) => x[2])).toEqual(["≈ к 23:00", "≈ к ср 05:00"]);
  });

  // чьё: закреплённая секция «Три стопки: видно, чего ждёт каждый тикет» (слово владельца 12 дек.)
  it("на доске три стопки: можно брать, в работе, ждёт — ждущий лежит в «ждёт», взят он или нет, и называет, чего ждёт и сколько; доска человека — первой", async () => {
    open("/workshop/arena/boards");
    // срочный w58 — можно брать; w57 — в работе; ждут свободный w59 и взятый w52: старший — выше
    await waitFor(() => expect(ids("problems")).toEqual(["arena-w58", "arena-w62", "arena-w57", "arena-w65", "arena-w52", "arena-w63", "arena-w64", "arena-w59"]));
    const piles = (board: string) => [...document.querySelectorAll(`[data-board="${board}"] .wtiles`)].map((g) => [g.getAttribute("aria-label"), [...g.querySelectorAll("[data-ticket]")].map((t) => t.getAttribute("data-ticket"))]);
    expect(piles("problems")).toEqual([["можно брать", ["arena-w58", "arena-w62"]], ["в работе", ["arena-w57", "arena-w65"]], ["ждёт", ["arena-w52", "arena-w63", "arena-w64", "arena-w59"]]]);
    expect(document.querySelector('[data-board="problems"] [data-piles]')!.textContent).toBe("можно брать 2 · в работе 2 · ждёт 4");
    // пустой стопки на доске нет
    expect(piles("perf")).toEqual([["можно брать", ["arena-w61"]], ["в работе", ["arena-w66"]], ["ждёт", ["arena-w60"]]]);
    expect([...document.querySelectorAll("[data-board]")].map((b) => b.getAttribute("data-board"))).toEqual(["human", "problems", "perf"]);
    const free = document.querySelector('[data-ticket="arena-w59"]')!, held = document.querySelector('[data-ticket="arena-w52"]')!;
    expect([free.getAttribute("data-state"), free.getAttribute("data-pile"), free.querySelector("[data-holder]")]).toEqual(["free", "wait", null]);
    expect(free.querySelector("[data-waits]")!.textContent).toMatch(/^ждёт: Выстрелы в стену на Валах поместья и ещё 1 · \S/);
    expect([held.getAttribute("data-state"), held.getAttribute("data-pile"), held.querySelector("[data-holder]")!.textContent]).toEqual(["taken", "wait", "move-owner"]);
    expect(held.querySelector("[data-waits]")!.textContent).toMatch(/^ждёт: example\/arena#612 · /);
    expect(free.querySelector(".lamp")!.getAttribute("aria-label")).toBe("ждёт");
    const taken = document.querySelector('[data-ticket="arena-w60"]')!;
    expect(taken.querySelector("[data-holder]")!.textContent).toBe("crowd-owner");
    expect(taken.querySelector("[data-count]")!.textContent).toBe("×3");
    expect(taken.querySelector("[data-waits]")!.textContent).toMatch(/^ждёт: check:crowd-deaths — рано: 12 минут из 30 · /);
    expect(document.querySelector('[data-board="problems"] [data-closed]')!.textContent).toBe("закрыто: сделано 1 · снято 1 · дубль 1 · ложная тревога 1");
  });

  // чьё: закреплённые секции «Три стопки» и «Тикет лежит на доске: работники берут сами» — в строке видно, сколько тикет ждёт (слово владельца 12 дек.)
  it("на плашке — возраст тикета, а не время последней правки", async () => {
    open("/workshop/arena/boards");
    await waitFor(() => expect(ids("problems").length).toBe(8));
    const when = (id: string) => document.querySelector(`[data-ticket="${id}"] :is(.fwhen, [data-waits])`)!.textContent.split(" · ").at(-1);
    // w57 заведён 70 минут назад и взят 22 минуты назад; w52 заведён больше суток назад, последняя строка — 48 минут
    expect([when("arena-w57"), when("arena-w52")]).toEqual([ago(Date.now() - 70 * 60_000), ago(Date.now() - (24 * 60 + 124) * 60_000)]);
    expect(when("arena-w57")).not.toBe(ago(Date.now() - 22 * 60_000));
  });

  it("на досках и странице тикета кнопок действия нет", async () => {
    const boards = open("/workshop/arena/boards");
    await waitFor(() => expect(ids("problems").length).toBe(8));
    expect(controls(document.querySelector(".wboards")!)).toBe(0);
    boards.unmount();
    for (const [id, state, pieces] of [["arena-w59", "свободен", "куски: 1 в работе"], ["arena-w52", "взял move-owner", "куски: 3 сделано · 1 можно брать · 2 в работе · 2 ждёт"], ["arena-w49", "закрыт: сделано — число: попаданий при кувырке 38 → 9 из 44", undefined]] as const) {
      const page = open(`/workshop/arena/t/${id}`);
      const body = await waitFor(() => { const el = document.querySelector(".wticket"); expect(el).toBeTruthy(); return el!; });
      expect(body.querySelector(".wstate")!.textContent).toContain(state);
      // дело отвечает счётом своих кусков — тикетов из ссылок; тикет без таких ссылок строки не несёт
      expect(body.querySelector("[data-pieces]")?.textContent).toBe(pieces);
      expect(controls(body)).toBe(0);
      page.unmount();
    }
  });

  /** Строка работника панели — по позывному или, у роли без сессии, по имени роли. */
  // строка панели и название роли приходят двумя чтениями: с названием роли (title) строку ждут, пока оно не встанет
  const worker = async (who: string, title?: string) => waitFor(() => { const el = document.querySelector(`.wlist [data-worker="${who}"]`); expect(el).toBeTruthy(); if (title) expect(el!.querySelector(".wwho b")!.textContent).toBe(title); return el!; });

  it("панель: работник с тикетами показывает их номера ссылками на страницу тикета, позывной — ссылкой в разговор", async () => {
    open("/workshop/arena/panel");
    const row = await worker("move-owner@server", "Хозяин движения");
    expect([...row.querySelectorAll("a[data-ticket]")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["arena-w52", "/workshop/arena/t/arena-w52"]]);
    expect(row.querySelector("[data-waits]")!.textContent).toBe("ждёт: example/arena#612");
    // строка ожидания одна и обрезается: целиком она — в подсказке
    expect(row.querySelector("[data-waits]")!.getAttribute("title")).toBe("ждёт: example/arena#612");
    expect(row.querySelector("a[data-holder]")!.getAttribute("href")).toBe("/work/move-owner@server");
    expect(row.querySelector(".wwho b")!.textContent).toBe("Хозяин движения");
    expect(row.querySelector("[data-now]")!.textContent).toBe("жду проверок запроса #612 по двери арены · 46 мин");
    // строка на работника, а не на роль: у кодеров две сессии — две строки
    expect([...document.querySelectorAll(".wlist [data-worker]")].map((x) => x.getAttribute("data-worker"))).toEqual(["move-owner@server", "crowd-owner@server", "coder@server", "coder-2@server", "build"]);
    expect(controls(document.querySelector(".wlist")!)).toBe(0);
  });

  it("панель: роль без сессии стоит строкой «сессии нет»", async () => {
    open("/workshop/arena/panel");
    const row = await worker("build", "Сборка");
    expect(row.querySelector(".wwho b")!.textContent).toBe("Сборка");
    expect(row.querySelector("[data-none]")!.textContent).toBe("сессии нет");
    expect(row.querySelectorAll("a")).toHaveLength(0);
    expect(row.querySelector("[data-now]")!.textContent).toBe("");
  });

  // чьё: слово владельца 3 дек. «данные флота меняются — без слепков»: панель читает нынешнюю строку сессии, своей копии позывных у страницы нет
  it("панель: сессию переименовали — следующее чтение показывает нынешний позывной", async () => {
    const call = apiModule.api.call.bind(apiModule.api);
    let name = "coder-2";
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const r: any = await call(def, input, o);
      return def.name === "panel.get" ? { ...r, workers: r.workers.map((w: any) => (w.callsign === "coder-2@server" ? { ...w, callsign: `${name}@server` } : w)) } : r;
    }) as never);
    open("/workshop/arena/panel");
    await worker("coder-2@server");
    name = "door-coder";
    void reads.invalidateQueries();
    const row = await worker("door-coder@server");
    expect(row.querySelector("a[data-holder]")!.textContent).toBe("door-coder");
    expect(document.querySelector('.wlist [data-worker="coder-2@server"]')).toBeNull();
  });

  /** Строка числа книги — по его имени. */
  const number = async (name: string) => waitFor(() => { const el = document.querySelector(`.wlist [data-number="${name}"]`); expect(el).toBeTruthy(); return el!; });
  /** Ответ книги с правкой: тест меняет одно поле ответа служб, остальное — мок. */
  const book = (change: (r: any) => any) => {
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => { const r = await call(def, input, o); return def.name === "book.get" ? change(r) : r; }) as never);
  };

  it("книга: число вне цели показывает открытый тикет ссылкой на его страницу; знак, а не один цвет, различает «в цели» и «вне цели»", async () => {
    open("/workshop/arena/book");
    const row = await number("crowd-deaths");
    // книга и определение мастерской приходят двумя ответами: имена ролей встают с определением — его сигнал в строке числа — «будит»
    await waitFor(() => expect(row.querySelector("[data-wakes]")).toBeTruthy());
    expect([...row.querySelectorAll("a[data-ticket]")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["arena-w60", "/workshop/arena/t/arena-w60"]]);
    expect(row.querySelector("[data-value]")!.textContent).toBe("✕ 8,6 · цель ≤ 7,7");
    expect(row.querySelector("[role=img]")!.getAttribute("aria-label")).toBe("вне цели");
    expect(row.querySelector(".wwho")!.textContent).toBe("Смертей в час, худшая зонаХозяин боя с толпой · game");
    expect([...row.querySelectorAll("[data-wakes]")].map((x) => x.textContent)).toEqual(["будит: Хозяин боя с толпой"]);
    const ok = await number("crowd-attack");
    expect(ok.querySelector("[data-value]")!.textContent).toBe("✓ 71 % · цель ≥ 60 %");
    expect(ok.querySelectorAll("a")).toHaveLength(0);
    // мера-команда названа словом, а не подключением
    expect((await number("windows-play")).querySelector(".wwho .fnote")!.textContent).toBe("Сборка · команда");
    // главное число проекта — первой строкой, хоть оно и в цели; дальше вне цели — сверху, в цели — снизу
    const rows = [...document.querySelectorAll(".wlist [data-number]")];
    expect([rows[0].getAttribute("data-number"), rows[0].hasAttribute("data-main"), rows.filter((x) => x.hasAttribute("data-main")).length]).toEqual(["idle-share", true, 1]);
    expect(rows.map((x) => x.querySelector("[data-out]")?.getAttribute("data-out") ?? "late")).toEqual(["false", "true", "true", "true", "true", "true", "late", "false", "false", "false", "false", "false"]);
  });

  it("книга: число без свежего снимка — «мера не ответила» с прошлым значением и его возрастом; старое число свежим не показано", async () => {
    open("/workshop/arena/book");
    const row = await number("route-xp");
    expect(row.querySelector("[data-value]")!.textContent).toBe("мера не ответила · было 70 % · цель ≥ 90 %");
    expect(row.querySelector("[data-out]")).toBeNull();
    expect(row.querySelector(".fwhen")!.textContent).toBe("3 ч");
    expect(row.querySelector("[role=img]")!.getAttribute("aria-label")).toBe("мера не ответила");
    cleanup();
    // книга молчит о сбое, но снимок старше двух тактов расписания — проход не шёл: значение тоже прошлое
    book((r) => ({ ...r, numbers: r.numbers.map((n: any) => (n.name === "crowd-attack" ? { ...n, at: r.now - 61 * 60_000 } : n.name === "idle-share" ? { name: n.name, title: n.title, owner: n.owner, goal: n.goal, every: n.every } : n)) }));
    open("/workshop/arena/book");
    expect((await number("crowd-attack")).querySelector("[data-value]")!.textContent).toBe("мера не ответила · было 71 % · цель ≥ 60 %");
    // числа ещё не мерили — снимка нет, и «было» показать нечего
    expect((await number("idle-share")).querySelector("[data-value]")!.textContent).toBe("снимка ещё нет · цель ≤ 10 %");
  });

  it("устройство: подключение, которое не отвечает, названо словами; книга этого не сказала — строка без этой части; пароля и ключа нет", async () => {
    open("/workshop/arena/setup");
    const base = async (name: string) => waitFor(() => { const el = document.querySelector(`.wsetup [data-base="${name}"]`); expect(el).toBeTruthy(); return el!; });
    const quiet = await base("stats");
    expect(quiet.querySelector("[data-silent]")!.textContent).toBe("не отвечает · 10 мин");
    expect(quiet.querySelector("[role=img]")!.getAttribute("aria-label")).toBe("не отвечает");
    expect(quiet.querySelector("[data-answered]")!.textContent).toBe("отвечала: 3 ч");
    const game = await base("game");
    expect(game.querySelector("[data-silent]")).toBeNull();
    expect(game.textContent).toBe("gameclickhouse · https://game.ch.example:8443falcon_rчисел: 5отвечала: 12 мин");
    expect((await base("fleet")).querySelector("[data-uses]")!.textContent).toBe("чисел: 2");
    expect(document.querySelector(".wsetup")!.textContent).not.toMatch(/arena-game|arena-fleet|arena-stats|парол|ключ/i);
    cleanup();
    book((r) => ({ ...r, connections: r.connections.map(({ at: _a, silent: _s, ...c }: any) => c) }));
    open("/workshop/arena/setup");
    const bare = await base("stats");
    expect(bare.textContent).toBe("statsclickhouse · https://stats.ch.example:8443stats_rчисел: 1");
    expect(bare.querySelector("[role=img]")!.getAttribute("aria-label")).toBe("мер ещё не было");
  });

  it("устройство: строка проекта, роли с будильниками словами, досками, тегами", async () => {
    open("/workshop/arena/setup");
    const role = await waitFor(() => { const el = document.querySelector('.wsetup [data-role="move-owner"]'); expect(el).toBeTruthy(); return el!; });
    expect(document.querySelector("[data-project]")!.textContent).toBe("Аренамастерскаяexample/arena-roles · 4c1e9ab · применено 10 дек. 09:00");
    expect(document.querySelector("[data-persist]")!.textContent).toBe("Непрерывный режимсвой текстpersist.md");
    expect(role.querySelector("[data-wake]")!.textContent).toBe("раз в 30 мин · события PR · вебхук · числа: Время впустую, Срочные без хозяина на доске проблем");
    expect([...role.querySelectorAll("[data-board-of]")].map((x) => x.textContent)).toEqual(["Проблемы", "Перформанс"]);
    expect([...role.querySelectorAll("[data-tag]")].map((x) => x.textContent)).toEqual(["#бот", "#движение"]);
    const coder = document.querySelector('.wsetup [data-role="coder"]')!;
    expect(coder.querySelector(".wwho b")!.textContent).toBe("Кодер × 2");
  });

  it("на вкладках «Книга» и «Устройство» полей ввода и кнопок действия нет", async () => {
    const page = open("/workshop/arena/book");
    await number("route-xp");
    expect(controls(document.querySelector(".wlist")!)).toBe(0);
    page.unmount();
    open("/workshop/arena/setup");
    await waitFor(() => expect(document.querySelectorAll(".wsetup [data-base]")).toHaveLength(3));
    expect(controls(document.querySelector(".wsetup")!)).toBe(0);
  });

  // чьё: слово владельца 3 дек. «данные флота меняются — без слепков»: определение применили заново — страница читает нынешнее
  it("устройство: подключение убрали из определения — следующее чтение его не показывает", async () => {
    let gone = false;
    book((r) => (gone ? { ...r, connections: r.connections.filter((c: any) => c.name !== "stats") } : r));
    open("/workshop/arena/setup");
    await waitFor(() => expect(document.querySelectorAll(".wsetup [data-base]")).toHaveLength(3));
    gone = true;
    void reads.invalidateQueries();
    await waitFor(() => expect([...document.querySelectorAll(".wsetup [data-base]")].map((x) => x.getAttribute("data-base"))).toEqual(["game", "fleet"]));
  });

  it("страница тикета: заголовок в шапке стоит целиком — без обрезки", async () => {
    open("/workshop/arena/t/arena-w41");
    await waitFor(() => expect(document.querySelector(".wticket")).toBeTruthy());
    const h1 = document.querySelector(".pane-head h1")!;
    expect(h1.textContent).toBe("arena-w41 · Перекач +4 уровня перед Геонором: бой короче, а акт дольше — оставить или снять?");
    expect(h1.classList.contains("trunc")).toBe(false);
  });

  // чьё: приёмка code-front 23 дек. (w979) — пока доски и определение читались, стояло «ждёт тикет другого проекта» и «никто не взял»
  it("страница тикета: почему стоит — только когда это прочитано; до того и при отказе — одно «стоит с»", async () => {
    const call = apiModule.api.call.bind(apiModule.api), stands = Date.now() - 3_600_000, bare = `стоит с ${new Date(stands).getHours()}:00`;
    const since = async (id: string) => waitFor(() => { const el = document.querySelector(".wticket [data-since]"); expect(el, id).toBeTruthy(); return el!; });
    /** Чтение name ждёт, пока его не отпустят — ответом или отказом; тикет стоит и ждёт waits. */
    const held = (name: string, waits?: string[]) => {
      let go!: (refusal?: Error) => void;
      const gate = new Promise<Error | undefined>((yes) => (go = yes));
      vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
        const refusal = def.name === name && !input.ticket ? await gate : undefined;
        if (refusal) throw refusal;
        const got: any = await call(def, input, o);
        return got.ticket ? { ticket: { ...got.ticket, stands, waits, term: undefined } } : got;
      }) as never);
      return go;
    };
    const boards = held("board.get", ["arena-w60"]), one = open("/workshop/arena/t/arena-w59");
    await waitFor(() => expect(document.querySelector(".wticket .chip")).toBeTruthy());
    expect((await since("доски держим")).textContent).toBe(bare);
    boards();
    await waitFor(() => expect(document.querySelector(".wticket [data-since]")!.textContent).toMatch(/: ждёт: \S/));
    expect(document.querySelector(".wticket [data-since]")!.textContent).not.toContain("другого проекта");
    one.unmount();
    const no = held("board.get", ["arena-w60"]), two = open("/workshop/arena/t/arena-w59");
    no(new CallError("records_failed", "записи не ответили"));
    await waitFor(() => expect(reads.getQueryCache().getAll().some((q) => q.state.status === "error")).toBe(true));
    expect((await since("доски отказали")).textContent).toBe(bare);
    two.unmount();
    const defs = held("workshop.get");
    open("/workshop/arena/t/arena-w41");
    expect((await since("определение держим")).textContent).toBe(bare);
    defs();
    await waitFor(() => expect(document.querySelector(".wticket [data-since]")!.textContent).toBe(`${bare}: ждёт ответа человека`));
  });

  it("страница тикета: строки системы выделены, часть для машин свёрнута", async () => {
    open("/workshop/arena/t/arena-w52");
    const body = await waitFor(() => { const el = document.querySelector(".wticket"); expect(el).toBeTruthy(); return el!; });
    expect([...body.querySelectorAll(".wlines li:not(.wday)")].map((li) => li.classList.contains("sys"))).toEqual([false, false, true, false, false]);
    // тикет живёт сутками: строки двух дней — отметок дня две, каждая перед строками своего дня
    expect([...body.querySelectorAll(".wlines li")].map((li) => li.classList.contains("wday"))).toEqual([true, false, false, true, false, false, false]);
    expect(body.querySelector("[data-ready]")!.textContent).toBe("застреваний у двери за сутки — 0");
    expect(body.querySelector<HTMLDetailsElement>("details.wmachine")!.open).toBe(false);
  });
});

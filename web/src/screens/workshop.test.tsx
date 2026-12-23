/// <reference types="node" />
// Экран «Мастерская» на моке флота: тикеты лежат на досках, страницы только показывают.
// чьё: дизайн мастерской, закреплён словом владельца 10 дек.; «только показ» — его принцип того же дня.
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import { CallError } from "@sb/protocol";
import * as apiModule from "../api.ts";
import { ago } from "../lib/time.ts";
import { reads } from "../reads.ts";
import { FailedBar } from "../shell/FailedBar.tsx";
import { Workshop } from "./shop/Shop.tsx";
function open(at: string) {
  reads.clear();
  return render(
    <MantineProvider><QueryClientProvider client={reads}><FailedBar /><MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/workshop/:project?/:tab?" element={<Workshop />} />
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
  // чьё: слово владельца — закреплённая секция «Обзор отвечает на вопросы владельца» и его «да» прототипу 12 дек.
  it("обзор — первая вкладка и открывается по умолчанию", async () => {
    open("/workshop/arena");
    await waitFor(() => expect([...document.querySelectorAll(".wover [data-over]")].map((x) => x.getAttribute("data-over"))).toEqual(["human", "deeds", "stands", "main", "walls", "piles"]));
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
  it("тикет, который ждёт только срока, открывается на «Обзоре» и «Досках»: до какого часа и что будет сделано", async () => {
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
  });

  // чьё: дизайн ожиданий, принят 22 дек.: у ждущего назван корень, вопрос человеку никого не держит — видно, что уже делают и до какого часа можно возразить
  it("цепочка называет корень, корень — с какого часа стоит и сколько за ним; вопрос человеку говорит «идём так» и час", async () => {
    open("/workshop/arena/boards");
    const tile = async (id: string) => waitFor(() => { const el = document.querySelector(`[data-ticket="arena-${id}"]`); expect(el).toBeTruthy(); return el!; });
    // w64 ждёт w63, а тот — w62: оба называют конец цепочки
    for (const id of ["w63", "w64"]) expect((await tile(id)).querySelector("[data-waits]")!.textContent).toMatch(/^ждёт: Таблицы опасностей собраны на прошлой версии игры · /);
    const root = await tile("w62");
    expect([root.querySelector("[data-since]")!.textContent, root.querySelector("[data-behind]")!.textContent]).toEqual(["стоит с 9 дек. 18:20", "за ним 2"]);
    expect((await tile("w57")).querySelector("[data-since]")).toBeNull();
    expect((await tile("w41")).querySelector("[data-or]")!.textContent).toBe("идём так: добор оставлен: акт длиннее, но бой живее · до завтра 14:00");
  });

  // чьё: дизайн поручения, слово владельца 22 дек.; стык дизайнов того же дня — поручение на доске человека остаётся делом держателя
  it("поручение: доска говорит, кто поручил и у кого оно; вернулось — «принимает»; число передач — когда их больше двух", async () => {
    open("/workshop/arena/boards");
    const tile = async (id: string) => waitFor(() => { const el = document.querySelector(`[data-ticket="arena-${id}"]`); expect(el).toBeTruthy(); return el!; });
    const says = (el: Element) => [el.querySelector("[data-holder]")!.textContent, el.querySelector("[data-passes]")?.textContent];
    expect(says(await tile("w65"))).toEqual(["move-owner → coder-2", "передач 3"]);
    expect(says(await tile("w66"))).toEqual(["принимает crowd-owner", undefined]);
    // обычный тикет — как был
    expect(says(await tile("w57"))).toEqual(["coder-2", undefined]);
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
  /** Доски «Арены» с правкой строк: edit — новое у тикета, more — ещё тикеты доски. */
  const boarded = (edit: (t: any) => object, more: Record<string, object[]> = {}) => {
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const r: any = await call(def, input, o);
      return def.name === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: [...b.tickets, ...(more[b.name] ?? [])].map((t: any) => ({ ...t, ...edit(t) })) })) } : r;
    }) as never);
  };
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
    expect((await said()).slice(0, 2).map((x) => x[2])).toEqual(["≈ к 23:00", "≈ к завтра 05:00"]);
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

  it("на досках кнопок действия нет", async () => {
    open("/workshop/arena/boards");
    await waitFor(() => expect(ids("problems").length).toBe(8));
    expect(controls(document.querySelector(".wboards")!)).toBe(0);
  });

  /** Строка работника панели — по позывному или, у роли без сессии, по имени роли. */
});

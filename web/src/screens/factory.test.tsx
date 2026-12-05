/// <reference types="node" />
// Экран «Фабрика» на моке флота: работа идёт постам и сессиям по позывному, вердикт человека двигает тикет, пауза видна после перечитывания;
// очереди постов и доступные действия экран берёт из ответа служб, а не считает сам.
import { MantineProvider } from "@mantine/core";
import { factoryGet, ticketList, ticketSet, type Ticket } from "@sb/protocol";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pageDown, pageUp } from "../test-page.ts";
import { ofDoer, ruleWord, sleepWord } from "../lib/factory.ts";
import type { Mock } from "../mock/fleet.ts";
import { Factory, LinePage, NewTicket, TicketPage } from "./Factory.tsx";

let mock: Mock;
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function open(at: string) {
  reads.clear(); // каждая отрисовка страницы теста читает заново
  return render(
    <MantineProvider><QueryClientProvider client={reads}><MemoryRouter initialEntries={[at]}><At />
      <Routes>
        <Route path="/factory/:project?/:tab?" element={<Factory />} />
        <Route path="/factory/:project/new" element={<NewTicket />} />
        <Route path="/factory/:project/t/:id" element={<TicketPage />} />
        <Route path="/factory/:project/line/*" element={<LinePage />} />
        <Route path="/work/:callsign?" element={null} />
      </Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>,
  );
}
const ticket = async (id: string): Promise<Ticket> => (await apiModule.api.call(ticketList, { ticket: id })).tickets[0]!;
const lane = (label: string) => screen.getByLabelText(label);
/** Номера тикетов внутри части экрана — в порядке показа. */
const ids = (el: Element) => [...el.querySelectorAll("[data-ticket]")].map((x) => x.getAttribute("data-ticket"));
/** Строка состояния на странице тикета. */
const stateOf = () => document.querySelector<HTMLElement>(".fstate [data-state]");
const tileOf = (id: string) => document.querySelector<HTMLElement>(`.ftile[data-ticket="${id}"]`)!;

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  await pageUp();
  localStorage.clear();
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), pageDown(), mock.stop()));

describe("«Фабрика»", () => {
  // чьё: тикет pmx6r0757-102 программы «качество по модулям» — список служб несёт не больше 500 строк: весь проект одним списком терял старые открытые
  it("тикеты экран спрашивает по состоянию, а не весь проект; что в ответ не вошло, называет числом", async () => {
    const call = apiModule.api.call.bind(apiModule.api);
    const spy = vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const got = await call(def, input, o);
      return def === ticketList && input.state === "done" ? { ...(got as object), more: 6417 } : got;
    }) as never);
    open("/factory/infra/backlog");
    await waitFor(() => expect(ids(screen.getByLabelText("Закрытые"))).toEqual(["infra-35", "infra-34", "infra-33"]));
    const asked = spy.mock.calls.filter((c) => c[0] === ticketList).map((c) => c[1] as { project?: string; state?: string });
    expect(asked.every((i) => i.project === "infra" && i.state !== undefined)).toBe(true);
    expect([...new Set(asked.map((i) => i.state))].sort()).toEqual(["done", "ready", "stop", "wait", "work"]);
    expect(within(screen.getByLabelText("Закрытые")).getByText("ещё 6417 раньше")).toBeTruthy();
    expect(document.querySelector('[data-more="open"]')).toBeNull();
  });

  it("цех показывает тикеты в дорожках постов и сессий по позывному; вставший — и блоком «Нужен человек»; входы — своей вкладкой", async () => {
    open("/factory");
    // без проекта в адресе экран сам встаёт на проект с определением: их называет служба одним ответом
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/factory/infra"));
    await waitFor(() => expect(within(lane("Пост Кодеры служб")).getByText("Вход: отказ 429 сверх 200 запросов в секунду")).toBeTruthy());
    expect(within(lane("Пост Разбор сбоев")).getByText("Ночная выгрузка упала 3 раза из 10")).toBeTruthy();
    // вставший тикет — и в дорожке поста, и первым блоком «Нужен человек», с причиной
    expect(within(lane("Нужен человек")).getByText("стоп: срок вышел")).toBeTruthy();
    expect(ids(lane("Пост Кодеры служб"))).toContain("infra-39");
    // тикет сессии по позывному — дорожкой этой сессии
    expect(within(lane("Сессия deploy@server")).getByText("Проверить выкладку статики")).toBeTruthy();
    expect(document.querySelector(".banner.bad")).toBeNull();
    // входы — своей вкладкой: срок правила — из ответа служб
    cleanup();
    open("/factory/infra/inputs");
    await waitFor(() => expect(within(screen.getByLabelText("Входы")).getByText("каждые 10m")).toBeTruthy());
  });

  it("кнопки тикета — по действиям, которые назвали службы: вставший возвращают в очередь, закрытому ничего не предлагают", async () => {
    open("/factory/infra/t/infra-39");
    fireEvent.click(await screen.findByRole("button", { name: "Вернуть в очередь" }));
    expect(screen.queryByRole("button", { name: "Принять" })).toBeNull();
    await waitFor(async () => expect((await ticket("infra-39")).state).not.toBe("stop"));
    cleanup();
    open("/factory/infra/t/infra-35");
    await screen.findByText("Ключ сменён; проверка gate 41 из 41.");
    expect((await waitFor(() => ticket("infra-35"))).acts).toEqual([]);
    for (const name of ["Принять", "Вернуть", "Вернуть в очередь", "Разбудить", "Назначить", "Снять"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByLabelText("Заметка")).toBeNull();
  });

  it("пауза видна после перечитывания, и на паузе тикет не выдаётся", async () => {
    open("/factory/infra");
    const sw = (await screen.findByRole("switch", { name: "Пауза" })) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    fireEvent.click(sw);
    await waitFor(() => expect((screen.getByRole("switch", { name: "Пауза" }) as HTMLInputElement).checked).toBe(true));
    expect((await waitFor(() => apiModule.api.call(factoryGet, { project: "infra" }))).factory!.paused).toBe(true);
    // сессия поста освободилась, но на паузе срочный тикет из очереди она не берёт
    expect(await waitFor(() => apiModule.api.call(ticketSet, { ticket: "infra-53", verdict: "done" }))).toEqual({ id: "infra-53", state: "done" });
    const t = await waitFor(() => ticket("infra-59"));
    expect([t.state, t.session]).toEqual(["ready", undefined]);
  });

  it("новый тикет: заголовок, текст и «Куда» — в бэклог или посту; экран возвращается к фабрике", async () => {
    open("/factory/infra/new");
    fireEvent.change(await screen.findByLabelText("Заголовок"), { target: { value: "Сверить права архива" } });
    fireEvent.click(screen.getByRole("button", { name: "Создать" }));
    // тикет без исполнителя виден во вкладке «Бэклог» — туда экран и возвращается
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/factory/infra/backlog"));
    const made = (await waitFor(() => apiModule.api.call(ticketList, { project: "infra" }))).tickets[0]!;
    expect(made).toMatchObject({ id: "infra-60", title: "Сверить права архива", state: "ready" });
    expect(made.to).toBeUndefined();
    await waitFor(() => expect(within(screen.getByLabelText("Бэклог")).getByText("Сверить права архива")).toBeTruthy());
  });

  it("слова экрана: порядок тикетов исполнителя, вход правила, чего ждёт спящий", async () => {
    const f = (await waitFor(() => apiModule.api.call(factoryGet, { project: "infra" }))).factory!;
    const all = (await waitFor(() => apiModule.api.call(ticketList, { project: "infra" }))).tickets;
    // у исполнителя сначала в работе, потом вставший, потом очередь, как её раздают службы: срочный, потом старшие; спящие — последними
    expect(ofDoer("coders", all).map((t) => t.id)).toEqual(["infra-53", "infra-54", "infra-39", "infra-59", "infra-38", "infra-58", "infra-55"]);
    expect(f.def.on.map(ruleWord)).toEqual(["каждые 10m", "0 9 * * 1 · Europe/Kyiv", "адрес с секретом", "по имени", "по имени", "каждые 6h", "0 6 * * 1", "0 8 * * * · Europe/Kyiv"]);
    const by = (id: string) => all.find((t) => t.id === id)!;
    expect(sleepWord(by("infra-55"))).toBe("ждёт #57");
    expect(sleepWord(by("infra-52"), "20м")).toBe("спит ещё 20м");
    // список тикетов действий, заметок и текста не несёт: их называют службы у тикета, спрошенного по номеру
    expect(all.every((t) => t.acts === undefined && t.notes === undefined && t.text === undefined)).toBe(true);
    expect((await waitFor(() => ticket("infra-55"))).acts).toEqual(["resume", "drop", "assign"]);
    // у тикета в работе поста с проверкой — её команда с номером тикета
    expect((await waitFor(() => ticket("infra-53"))).check).toEqual({ run: "sh checks/gate.sh infra-53", for: "20m" });
  });

  it("тикеты, которые ждут человека, стоят первым блоком цеха: только вставшие, старые первыми; спящий — нет", async () => {
    open("/factory/infra");
    const call = await waitFor(() => screen.getByLabelText("Нужен человек"));
    // чьё: договор — у проекта одно поле «кого звать, когда тикет встал»
    expect(ids(call)).toEqual(["infra-39", "infra-41"]);
    expect(within(call).getByText("стоп: срок вышел")).toBeTruthy();
    // блок — первый: выше него тикетов на экране нет
    expect(document.querySelector(".page.factory [data-ticket]")).toBe(call.querySelector("[data-ticket]"));
    // тот же тикет стоит в дорожке поста красной плашкой; спящий — своей: человеку там делать нечего
    expect(tileOf("infra-39").classList.contains("stop")).toBe(true);
    expect(tileOf("infra-55").classList.contains("wait")).toBe(true);
    expect(ids(call)).not.toContain("infra-55");
  });

  // чьё: факт — полоса показывала каждый «стоп»: за неделю 29 «стопов» платформы встали бы в неё рядом с 16 по слову сессии
  it("в полосе «Нужен человек» — только тикеты, которые ждут человека по своей строке: вставший, которым занят надзиратель, стоит лишь в дорожке поста", async () => {
    open("/factory/infra");
    const call = await waitFor(() => screen.getByLabelText("Нужен человек"));
    // встали три тикета — три красные плашки в дорожках; infra-31 разбирает надзиратель: тикет правила stop стоит в его очереди
    await waitFor(() => expect(tileOf("infra-31")).toBeTruthy());
    expect([...document.querySelectorAll(".ftile.stop")].map((x) => x.getAttribute("data-ticket")).sort()).toEqual(["infra-31", "infra-39", "infra-41"]);
    expect(ids(lane("Пост Оператор"))).toContain("infra-32");
    // в полосе — только те, кого строка тикета называет ждущими человека
    expect(ids(call)).toEqual(["infra-39", "infra-41"]);
  });

  it("до и после работы тикет лежит во вкладке «Бэклог»: в цехе его нет", async () => {
    open("/factory/infra");
    await waitFor(() => expect(within(lane("Пост Кодеры служб")).getByText("Архив: поиск по перенесённым журналам")).toBeTruthy());
    // чьё: слово пользователя 20 нояб. — входы и бэклог с закрытыми — отдельные вкладки
    for (const id of ["infra-50", "infra-51", "infra-35", "infra-34", "infra-33"]) expect(document.querySelector(`[data-ticket="${id}"]`)).toBeNull();
    expect(screen.queryByLabelText("Входы")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Бэклог" }));
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/factory/infra/backlog"));
    // без исполнителя — старые первыми
    await waitFor(() => expect(ids(screen.getByLabelText("Бэклог"))).toEqual(["infra-50", "infra-51"]));
    // закрытые — по дням, свежие выше; снятый без работы назван
    const closed = screen.getByLabelText("Закрытые");
    expect(ids(closed)).toEqual(["infra-35", "infra-34", "infra-33"]);
    expect(within(closed).getByText("Вчера")).toBeTruthy();
    expect(within(closed).getByText("Оператор · снят")).toBeTruthy();
    // тикет в работе на вкладке не стоит
    expect(document.querySelector('[data-ticket="infra-43"]')).toBeNull();
  });

  it("пустых разделов в цехе нет: без вставших блока нет, пустых списков экран не рисует", async () => {
    open("/factory/research");
    await waitFor(() => expect(screen.getByLabelText(/^Пост Аналитик цен/)).toBeTruthy());
    // чьё: правило пользователя 2 нояб. — в интерфейсе только то, что несёт информацию
    expect(screen.queryByLabelText("Нужен человек")).toBeNull();
    expect(document.querySelector(".fnone")).toBeNull();
    // дорожка — одна, у поста с работой; тикет бэклога в цехе не стоит
    expect(document.querySelectorAll(".flane")).toHaveLength(1);
    expect(document.querySelector('[data-ticket="research-1"]')).toBeNull();
  });

  it("свободные посты стоят одним рядом меток; дорожка — только у поста с работой", async () => {
    open("/factory/research");
    const idle = await waitFor(() => screen.getByLabelText("Свободные посты"));
    // чьё: слово пользователя 20 нояб. — меньше места статичному, больше тому, на что смотрят каждый день
    expect([...idle.querySelectorAll("[data-post]")].map((x) => x.getAttribute("data-post"))).toEqual(["lead", "wing", "crawler", "sources", "stats", "editor", "charts"]);
    expect(ids(screen.getByLabelText(/^Пост Аналитик цен/))).toEqual(["research-2"]);
    expect(screen.queryByLabelText(/^Пост Руководитель/)).toBeNull();
    // метка свободного поста открывает разговор его сессии
    fireEvent.click(idle.querySelector('[data-post="lead"]')!);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/lead@laptop"));
  });

  it("пост, сессия которого занята тикетом по позывному, показывает этот тикет: причина очереди видна", async () => {
    open("/factory/infra");
    const post = await waitFor(() => screen.getByLabelText("Пост Оператор"));
    // чьё: код — у сессии один тикет в работе; сессия поста занята тикетом, отданным ей по позывному
    const busy = within(post).getByRole("button", { name: /занят infra-43/ });
    expect(ids(post)).toEqual(["infra-41", "infra-32", "infra-49"]);
    expect(post.querySelector('[data-ticket="infra-49"]')!.classList.contains("ready")).toBe(true);
    fireEvent.click(busy);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/factory/infra/t/infra-43"));
  });

  // чьё: дизайн «Пост — очередь роли», принят словом пользователя 21 нояб. («делай»)
  it("пост на несколько сессий — одна дорожка: лампа на каждую сессию, на плашке в работе — имя сессии; лампа открывает её разговор", async () => {
    open("/factory/infra");
    const coders = await waitFor(() => lane("Пост Кодеры служб"));
    expect(screen.getAllByLabelText("Пост Кодеры служб")).toHaveLength(1);
    expect([...coders.querySelectorAll("button[aria-label]")].map((x) => x.getAttribute("aria-label"))).toEqual(["coders@server", "coders-2@server"]);
    // плашка тикета в работе называет сессию, которая его ведёт
    const tile = (id: string) => within(coders.querySelector<HTMLElement>(`[data-ticket="${id}"]`)!);
    expect(tile("infra-53").getByText("coders")).toBeTruthy();
    expect(tile("infra-54").getByText("coders-2")).toBeTruthy();
    fireEvent.click(within(coders).getByRole("button", { name: "coders-2@server" }));
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/coders-2@server"));
  });

  // чьё: дизайн «Пост — очередь роли»: итог тикета ложится заметкой в тикет, с шага которого он заведён
  it("итог идёт заведшему: «Принять» закрывает тикет, у тикета-родителя — заметка «… сдан: …», и он больше не спит", async () => {
    open("/factory/infra/t/infra-57");
    await waitFor(() => expect(document.querySelector('[data-parent="infra-55"]')).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Заметка"), { target: { value: "не больше трёх" } });
    fireEvent.click(screen.getByRole("button", { name: "Принять" }));
    await waitFor(async () => expect((await ticket("infra-57")).state).toBe("done"));
    // переход к тикету-родителю: итог лёг туда заметкой; родитель ждал этот тикет — проснулся и ждёт свою сессию в очереди
    fireEvent.click(document.querySelector<HTMLElement>('[data-parent="infra-55"]')!);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/factory/infra/t/infra-55"));
    await waitFor(() => expect(within(screen.getByLabelText("Заметки")).getByText("infra-57 сдан: не больше трёх")).toBeTruthy());
    expect(stateOf()!.getAttribute("data-state")).toBe("ready");
    expect(document.querySelector("[data-after]")).toBeNull();
  });

  it("пауза видна шапкой на любой вкладке, и на паузе у входов нет срока; вход показывает тикет, который держит открытым", async () => {
    open("/factory/infra/inputs");
    const disk = () => within(screen.getByLabelText("Входы")).getByText("Место на дисках").closest("[data-on]")!;
    // чьё: код — на паузе входы не срабатывают и тикеты не выдаются
    await waitFor(() => expect(disk().textContent).toContain("через 4м"));
    expect(document.querySelector(".fhead.paused")).toBeNull();
    expect(ids(disk())).toEqual(["infra-49"]);
    fireEvent.click(screen.getByRole("switch", { name: "Пауза" }));
    await waitFor(() => expect(document.querySelector(".fhead.paused")).toBeTruthy());
    expect(disk().textContent).not.toContain("через");
    // шапка та же на вкладке «Цех»
    fireEvent.click(screen.getByRole("tab", { name: "Цех" }));
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/factory/infra"));
    expect(document.querySelector(".fhead.paused")).toBeTruthy();
  });

  // чьё: слово СТО проекта, принятое дизайном «Фабрика: неделя PoE2» (слово пользователя «делай» 26 нояб.): видимость вместо потолка
  it("У поста с очередью — числа служб: ждёт, старший, срочных; пустая очередь чисел не показывает", async () => {
    // службы отвечают числами, которые с тикетами мока не сходятся: экран показывает их, а не свой счёт
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any) => {
      const r: any = await real(def, input);
      if (def === factoryGet && r.factory) r.factory.load.coders = { work: 2, ready: 7, first: 3, oldest: 2 * 3_600_000 };
      return r;
    }) as never);
    open("/factory/infra");
    const coders = await waitFor(() => lane("Пост Кодеры служб"));
    await waitFor(() => expect(coders.querySelector("[data-load]")!.textContent).toBe("ждёт 7 · старший 2 ч · срочных 3"));
    // у «Разбора сбоев» тикет в работе, а очередь пуста — чисел нет
    expect(lane("Пост Разбор сбоев").querySelector("[data-load]")).toBeNull();
    // числа мока — свои: в очереди кодеров три тикета, один срочный; спящий не в счёт
    expect((await waitFor(() => real(factoryGet, { project: "infra" }))).factory!.load.coders).toMatchObject({ work: 2, ready: 3, first: 1 });
  });

  // чьё: тот же дизайн — «Фабрика: неделя PoE2» (слово пользователя «делай» 26 нояб.)
  it("Спящий тикет показывает, кого ждёт", async () => {
    open("/factory/infra");
    await waitFor(() => expect(tileOf("infra-55").querySelector("[data-sleep]")!.textContent).toBe("ждёт #57"));
    // спящий по сроку — сколько ему ещё спать
    expect(tileOf("infra-52").querySelector("[data-sleep]")!.textContent).toMatch(/^спит ещё \d+м$/);
    cleanup();
    open("/factory/infra/t/infra-55");
    const after = await waitFor(() => { const b = document.querySelector<HTMLElement>('[data-after="infra-57"]'); if (!b) throw new Error("нет кнопки"); return b; });
    fireEvent.click(after);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/factory/infra/t/infra-57"));
    cleanup();
    // «Разбудить» шлёт resume: тикет в очереди, ожиданий нет
    const spy = vi.spyOn(apiModule.api, "call");
    open("/factory/infra/t/infra-55");
    fireEvent.click(await screen.findByRole("button", { name: "Разбудить" }));
    await waitFor(() => expect(spy.mock.calls.some(([def, input]) => def === ticketSet && (input as any).resume === true)).toBe(true));
    const t = await waitFor(() => ticket("infra-55"));
    expect([t.state, t.after]).toEqual(["ready", undefined]);
  });

  // чьё: тот же дизайн — «Фабрика: неделя PoE2» (слово пользователя «делай» 26 нояб.)
  it("Срочный тикет стоит в дорожке перед старшими и помечен", async () => {
    open("/factory/infra");
    const coders = await waitFor(() => lane("Пост Кодеры служб"));
    const order = ids(coders);
    expect(order.indexOf("infra-59")).toBeLessThan(order.indexOf("infra-38"));
    expect(order.indexOf("infra-59")).toBeLessThan(order.indexOf("infra-58"));
    expect(tileOf("infra-59").querySelector("[data-first]")).toBeTruthy();
    expect(tileOf("infra-58").querySelector("[data-first]")).toBeNull();
    cleanup();
    // переключатель на странице тикета шлёт first
    const spy = vi.spyOn(apiModule.api, "call");
    open("/factory/infra/t/infra-58");
    fireEvent.click(await screen.findByRole("switch", { name: "Срочный" }));
    await waitFor(async () => expect((await ticket("infra-58")).first).toBe(true));
    expect(spy.mock.calls.some(([def, input]) => def === ticketSet && (input as any).ticket === "infra-58" && (input as any).first === true)).toBe(true);
    cleanup();
    // и в новом тикете
    open("/factory/infra/new");
    fireEvent.change(await screen.findByLabelText("Заголовок"), { target: { value: "Срочно: вход молчит" } });
    fireEvent.click(screen.getByRole("switch", { name: "Срочный" }));
    fireEvent.click(screen.getByRole("button", { name: "Создать" }));
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/factory/infra/backlog"));
    expect((await waitFor(() => ticket("infra-60"))).first).toBe(true);
  });

  // чьё: слово пользователя 26 нояб. («делай» по развилке «заметка не будит»)
  it("Заметка не будит спящий тикет", async () => {
    open("/factory/infra/t/infra-55");
    await waitFor(() => expect(stateOf()!.textContent).toBe("спит"));
    const write = screen.getByRole("button", { name: "Написать" }) as HTMLButtonElement;
    expect(write.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Заметка"), { target: { value: "Допустимо три повтора за ночь" } });
    expect(write.disabled).toBe(false);
    fireEvent.click(write);
    await waitFor(() => expect(within(screen.getByLabelText("Заметки")).getByText("Допустимо три повтора за ночь")).toBeTruthy());
    // тикет спит дальше: ждёт того же тикета
    expect(stateOf()!.textContent).toBe("спит");
    const t = await waitFor(() => ticket("infra-55"));
    expect([t.state, t.after]).toEqual(["wait", ["infra-57"]]);
    // спящий по сроку заметкой тоже не просыпается: срок на месте
    expect(await waitFor(() => apiModule.api.call(ticketSet, { ticket: "infra-52", note: "выкладка сдвинулась" }))).toEqual({ id: "infra-52", state: "wait" });
    expect((await waitFor(() => ticket("infra-52"))).start).toBeGreaterThan(Date.now());
  });
  /** Строка линии карточки «Линии»: её слова по ячейкам. */
  const found = (css: string) => waitFor(() => { const el = document.querySelector<HTMLElement>(css); expect(el).not.toBeNull(); return el!; });
  const lineOf = (line: string) => [...document.querySelector(`.fline[data-line="${line}"]`)!.children].map((x) => x.textContent);

  it("Карточка «Линии»: строка на линию с работой — имя места, кто ведёт, что сдаёт, счёт; пустых линий нет; сверху — сколько линий ждут разбора", async () => {
    open("/factory/sb");
    const card = await waitFor(() => lane("Линии"));
    // корень линий у двух постов — кодеров и разбора: строка на линию одна; у work и files работы нет — строк нет
    expect([...card.querySelectorAll("[data-line]")].map((x) => x.getAttribute("data-line"))).toEqual(["host/core", "host/chat", "host/accounts", "host/proxy"]);
    // линию «ядро» ведут сессии обоих постов; в строке — тикет кодера, а не тикет разбора
    expect(lineOf("host/core")).toEqual(["ядро", "code triage", "Запуск без доустановки", "готово 2 · ждёт 5"]);
    // у accounts только тикет разбора в очереди поста разбора: счёт — сумма по постам
    expect(lineOf("host/accounts")).toEqual(["accounts", "", "", "готово 1"]);
    // тикет дорожки (host/chat/rewind) — работа своей линии
    expect(lineOf("host/chat")).toEqual(["chat", "code-2", "Откат хода принимает пустой ввод", "готово 1 · ждёт 4"]);
    expect(lineOf("host/proxy")).toEqual(["proxy", "", "", "готово 3 · ждёт 3"]);
    // разбора ждут две линии: счёт — по линиям, а не по парам «пост, линия»
    expect(card.querySelector("[data-triage]")!.textContent).toBe("Линий ждут разбора: 2");
  });

  it("Счёт линий и главный блокер — из ответа фабрики, а не свой счёт страницы; нет ждущих разбора и блокера — строк нет", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    let answer = (f: any) => { f.load.code.lines["host/core"] = { work: ["code@laptop"], ready: 9, wait: 4, triage: true }; f.load.code.lines["host/proxy"].triage = f.load.triage.lines["host/proxy"].triage = true; f.blocker = { id: "sb-4", title: "Держатель: выход по сигналу", waiting: 31 }; };
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any) => {
      const r: any = await real(def, input);
      if (def === factoryGet && r.factory) answer(r.factory);
      return r;
    }) as never);
    open("/factory/sb");
    await waitFor(() => expect(lineOf("host/core")[3]).toBe("готово 9 · ждёт 4"));
    expect(lane("Линии").querySelector("[data-triage]")!.textContent).toBe("Линий ждут разбора: 3");
    expect(document.querySelector("[data-blocker]")!.textContent).toBe("Держатель: выход по сигналуждут 31");
    cleanup();
    answer = (f) => { for (const p of Object.values<any>(f.load)) for (const l of Object.values<any>(p.lines)) l.triage = false; delete f.blocker; };
    open("/factory/sb");
    await waitFor(() => lineOf("host/core"));
    expect(document.querySelector("[data-triage]")).toBeNull();
    expect(document.querySelector("[data-blocker]")).toBeNull();
  });

  it("Главный блокер — одна выделенная строка: название и сколько ждут; нажатие открывает тикет", async () => {
    open("/factory/sb");
    const hot = await found("[data-blocker]");
    expect(hot.textContent).toBe("Эталоны отложены: решение владельцаждут 12");
    expect(document.querySelectorAll("[data-blocker]").length).toBe(1);
    fireEvent.click(hot);
    expect(screen.getByTestId("at").textContent).toBe("/factory/sb/t/sb-1");
  });

  it("Нажатие на линию открывает её тикеты по порядку выдачи: в работе, очередь, спящие — с дорожками линии и без чужих линий", async () => {
    open("/factory/sb");
    fireEvent.click(await found('.fline[data-line="host/core"]'));
    expect(screen.getByTestId("at").textContent).toBe("/factory/sb/line/host/core");
    const list = await waitFor(() => lane("Линия ядро"));
    await waitFor(() => expect(ids(list)).toEqual(["sb-2", "sb-23", "sb-4", "sb-5", "sb-10", "sb-11", "sb-12", "sb-13", "sb-14"]));
    // список по ключу линии отдают службы: страница спрашивает его, а не режет общий
    expect((await waitFor(() => apiModule.api.call(ticketList, { project: "sb", key: "host/chat" }))).tickets.map((t) => t.id).sort()).toEqual(["sb-15", "sb-16", "sb-17", "sb-18", "sb-3", "sb-6"]);
  });
});

// чьё: слово пользователя 4 дек. — дизайн «работа — тема одним циклом», секция «Вкладка „Схема“ на экране фабрики» (тикет pmx6r0757-315)
describe("«Фабрика»: вкладка «Схема»", () => {
  const node = (id: string) => waitFor(() => { const el = document.querySelector<HTMLElement>(`[data-node="${id}"]`); expect(el).not.toBeNull(); return el!; });
  const nodes = (kind: string) => [...document.querySelectorAll<HTMLElement>(`.fm-${kind}`)].map((x) => x.dataset.node!.slice(kind.length + 1));
  const edges = (kind: string) => [...document.querySelectorAll("[data-edge]")].map((x) => x.getAttribute("data-edge")!).filter((e) => e.startsWith(kind + ":")).map((e) => e.slice(kind.length + 1));
  /** Ответ фабрики с правкой: остальное — как у мока. */
  function patched(patch: (f: any) => void) {
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const got: any = structuredClone(await call(def, input, o));
      if (def === factoryGet && got.factory) patch(got.factory);
      return got;
    }) as never);
  }
  it("Работа темы на этапе без исполнителя (проверка числом, совет) — не бэклог: вкладка «Бэклог» её не берёт, счёт этапа на схеме её держит", async () => {
    // работа «дизайны сведены» стоит на этапе без исполнителя — так её отдают службы на проверке и совете
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const got: any = structuredClone(await call(def, input, o));
      if (def === ticketList) for (const t of got.tickets) if (t.id === "infra-46") delete t.to;
      return got;
    }) as never);
    open("/factory/infra/backlog");
    await waitFor(() => expect([...screen.getByLabelText("Бэклог").querySelectorAll<HTMLElement>("[data-ticket]")].map((x) => x.dataset.ticket)).toEqual(["infra-50", "infra-51"]));
    fireEvent.click(screen.getByRole("tab", { name: "Схема" }));
    expect((await node("stage:reconcile/check")).querySelector(".fm-count")!.textContent).toBe("1");
  });


  const phone = () => { const real = window.matchMedia.bind(window); vi.spyOn(window, "matchMedia").mockImplementation((q: string) => real(q === "(min-width: 861px)" ? "(min-width: 100000px)" : q)); };

  it("Три столбца из определения: входы, роли, циклы с этапами; линии «вход → роль», «этап → роль», следующий этап и возврат", async () => {
    open("/factory/infra");
    fireEvent.click(await screen.findByRole("tab", { name: "Схема" }));
    expect(screen.getByTestId("at").textContent).toBe("/factory/infra/map");
    await node("rule:disk");
    expect(nodes("rule")).toEqual(["disk", "retro", "alerts", "model", "stop", "tests", "dups", "fixed"]);
    expect(nodes("post")).toEqual(["nightcheck", "backup", "coders", "postmortem", "council-neon", "council-astra", "council-fable"]);
    expect(nodes("stage")).toEqual(["code/find", "code/design", "code/agree", "code/build", "code/check", "fix/do", "fix/check", "judge/do", "judge/check", "reconcile/fix", "reconcile/check"]);
    // вход даёт работу роли; у темы роли нет — её линии идут к этапам
    expect(edges("give")).toEqual(["rule:disk>post:nightcheck", "rule:retro>post:backup", "rule:alerts>post:postmortem", "rule:model>post:nightcheck", "rule:stop>post:nightcheck"]);
    // этап ведёт роль, совет — каждый его пост, проверку — никто
    expect(edges("lead").filter((e) => e.startsWith("stage:code/"))).toEqual(["stage:code/find>post:postmortem", "stage:code/design>post:postmortem", "stage:code/agree>post:council-neon", "stage:code/agree>post:council-astra", "stage:code/agree>post:council-fable", "stage:code/build>post:postmortem"]);
    expect(edges("next").filter((e) => e.startsWith("stage:fix/"))).toEqual(["stage:fix/do>stage:fix/check"]);
    // возврат — этап из определения, не назван — первый; у первого этапа возврата нет
    expect(edges("back")).toEqual(["stage:code/design>stage:code/find", "stage:code/agree>stage:code/design", "stage:code/build>stage:code/find", "stage:code/check>stage:code/find", "stage:fix/check>stage:fix/do", "stage:judge/check>stage:judge/do", "stage:reconcile/check>stage:reconcile/fix"]);
    // редактора нет: на вкладке ни одного поля ввода
    expect(document.querySelector(".fmap input, .fmap textarea, .fmap select")).toBeNull();
  });

  it("Тема — два пути: с мерой-командой имя ведёт к первому этапу, расписание — к последнему; с оценкой оба ведут к последнему; без расписания путь один", async () => {
    patched((f) => { f.def.on.push({ name: "quick", title: "Работа: малая", cycle: "fix", check: { at: "@server", run: "node m.mjs", for: "60s" } }); });
    open("/factory/infra/map");
    await node("rule:tests");
    const of = (kind: string, rule: string) => edges(kind).filter((e) => e.startsWith(`rule:${rule}>`)).map((e) => e.split(">")[1]);
    expect([of("name", "tests"), of("schedule", "tests")]).toEqual([["stage:code/find"], ["stage:code/check"]]);
    expect([of("name", "dups"), of("schedule", "dups")]).toEqual([["stage:judge/check"], ["stage:judge/check"]]);
    expect([of("name", "fixed"), of("schedule", "fixed")]).toEqual([["stage:reconcile/check"], ["stage:reconcile/check"]]);
    expect([of("name", "quick"), of("schedule", "quick")]).toEqual([["stage:fix/do"], []]);
    // пути названы на рисунке и в подробностях темы
    expect([...document.querySelectorAll(".fm-way")].map((x) => x.textContent).slice(0, 2)).toEqual(["по имени", "по расписанию"]);
    fireEvent.click(await node("rule:tests"));
    const detail = document.querySelector<HTMLElement>('[data-detail="rule:tests"]')!;
    expect(within(detail).getByText("по имени").nextSibling!.textContent).toBe("1. Поиск проблем");
    expect(within(detail).getByText("по расписанию").nextSibling!.textContent).toBe("5. Проверка числом");
  });

  it("Число работ на этапе — счёт из ответа фабрики, а не длина списка тикетов; под схемой — работы этапа из списка: номер и круг, нажатие открывает тикет", async () => {
    patched((f) => { f.stages = { code: { build: 7 } }; });
    open("/factory/infra/map");
    const build = await node("stage:code/build");
    expect(build.querySelector(".fm-count")!.textContent).toBe("7");
    expect(build.querySelector(".fm-count")!.getAttribute("aria-label")).toBe("работ на этапе 7");
    // счёт только там, где работы есть
    expect((await node("stage:judge/do")).querySelector(".fm-count")).toBeNull();
    fireEvent.click(build);
    const detail = document.querySelector<HTMLElement>('[data-detail="stage:code/build"]')!;
    expect([...detail.querySelectorAll("[data-work]")].map((x) => x.textContent)).toEqual(["infra-45 · круг 2"]);
    fireEvent.click(detail.querySelector("[data-work]")!);
    expect(screen.getByTestId("at").textContent).toBe("/factory/infra/t/infra-45");
  });

  it("Счёт мока — по живым работам: этап работы темы называет её тикет", async () => {
    const f = (await waitFor(() => apiModule.api.call(factoryGet, { project: "infra" }))).factory!;
    expect(f.stages).toEqual({ code: { build: 1 }, reconcile: { check: 1 }, judge: { do: 1 } });
  });

  it("Нажатие на узел — его связи яркие, остальное гаснет, подробности определения под схемой; второе нажатие снимает выбор", async () => {
    open("/factory/infra/map");
    const backup = await node("post:backup");
    expect(document.querySelector(".fm-node.dim, .fm-node.near, [data-detail]")).toBeNull();
    fireEvent.click(backup);
    expect(backup.className).toContain("sel");
    const lit = [...document.querySelectorAll<HTMLElement>(".fm-node.near")].map((x) => x.dataset.node);
    expect(lit).toEqual(["rule:retro", "post:backup", "stage:judge/check", "stage:reconcile/check"]);
    expect(document.querySelectorAll(".fm-node.dim").length).toBe(8 + 7 + 11 - lit.length);
    expect([...document.querySelectorAll(".fm-edge.near")].map((x) => x.getAttribute("data-edge"))).toEqual(["give:rule:retro>post:backup", "lead:stage:judge/check>post:backup", "lead:stage:reconcile/check>post:backup"]);
    const detail = document.querySelector<HTMLElement>('[data-detail="post:backup"]')!;
    expect(within(detail).getByText("ведёт этапы").nextSibling!.textContent).toBe("Работа с оценкой — Оценка по рубрике; Сводящий цикл — Сверка");
    expect(within(detail).getByText("получает от входов").nextSibling!.textContent).toBe("Недельная ретроспектива");
    // этап: кто ведёт и куда возвращает
    fireEvent.click(await node("stage:code/agree"));
    const stage = document.querySelector<HTMLElement>('[data-detail="stage:code/agree"]')!;
    expect(document.querySelector('[data-detail="post:backup"]')).toBeNull();
    expect(within(stage).getByText("ведёт").nextSibling!.textContent).toBe("совет: Совет · Neon, Совет · Astra, Совет · Fable — нужно 2 «за»");
    expect(within(stage).getByText("«назад» ведёт на").nextSibling!.textContent).toBe("2. Дизайн решения");
    fireEvent.click(await node("stage:code/agree"));
    expect(document.querySelector("[data-detail], .fm-node.sel")).toBeNull();
  });

  it("Узкий экран: столбцы друг под другом, линий между столбцами нет — связь называет строка узла; этапы цикла связаны по-прежнему", async () => {
    phone();
    open("/factory/infra/map");
    const disk = await node("rule:disk"), post = await node("post:nightcheck"), stage = await node("stage:code/find");
    expect(new Set([disk, post, stage].map((x) => x.style.left)).size).toBe(1);
    expect(parseFloat(disk.style.top) < parseFloat(post.style.top) && parseFloat(post.style.top) < parseFloat(stage.style.top)).toBe(true);
    expect([edges("give"), edges("lead"), edges("name"), edges("schedule")].flat()).toEqual([]);
    expect(edges("next").length).toBe(7);
    expect(edges("back").length).toBe(7);
    expect(disk.querySelector(".fm-sub")!.textContent).toContain("→ Оператор");
    // тема: знак входа и номер этапа — по имени на первый, по расписанию на пятый
    const ways = (await node("rule:tests")).querySelector<HTMLElement>("[data-ways]")!;
    expect(ways.textContent).toBe("Цикл кода→ 1→ 5");
    expect([...ways.querySelectorAll("[aria-label]")].map((x) => x.getAttribute("aria-label"))).toEqual(["по имени", "по расписанию"]);
    expect((await node("stage:code/find")).querySelector(".fm-sub")!.textContent).toBe("Разбор сбоев");
  });
});

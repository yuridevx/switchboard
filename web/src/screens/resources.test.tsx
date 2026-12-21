/// <reference types="node" />
// Тесты экрана «Флот → Ресурсы» на моке флота: виды «По пулам» и «Все ресурсы», что дано проектам, пулы и их общий остаток, строка ресурса
// с полосами вида, индикатор окна, метка «беречь Fable», рычаги каналов, действия строки кнопками; рядом — «История» и «Провайдеры».
// Источник свойств — дизайн «Ресурсы и план» (слова владельца 6 дек. 2026), если у теста не названо иное.
import { accountList, barsOf, channelOf, CHATGPT, CLAUDE, GEMINI, GEMINI_CHANNELS, keysList, keysModels, keysPool, keysRemove, keysRoute, keysSet, ledgerRead, resourceLabel, sessionOpen, WINDOWS, type Account, type Channel } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pageDown, pageUp } from "../test-page.ts";
import { barRows, columns, poolLeft, sizeOf, type Column } from "../lib/accounts.ts";
import type { Mock } from "../mock/fleet.ts";
import { Steps } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { Accounts } from "./fleet/Accounts.tsx";
import { Fleet } from "./Fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
// Mantine в режиме тестов (его штатный способ): без переходов; выпадающий список не прячется оттого, что в DOM без раскладки опорная кнопка «не видна»
function page(ui: ReactNode = <Accounts part="accounts" />, at = "/", path = "*") {
  reads.clear(); // каждая отрисовка страницы теста читает заново
  return render(<MantineProvider env="test"><QueryClientProvider client={reads}><MemoryRouter initialEntries={[at]}><Steps /><Routes><Route path={path} element={ui} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
}
const called = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
/** Подменить ответ одного запроса; остальное идёт в мок. */
function stub(name: string, reply: (input: any) => unknown) {
  const real = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def.name === name ? Promise.resolve().then(() => reply(input)) : real(def, input))) as never);
}
/** Подменить ответ одного запроса, взяв за основу настоящий ответ мока. */
function remap(name: string, reply: (real: any) => unknown) {
  const real = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def.name === name ? real(def, input).then(reply) : real(def, input))) as never);
}

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  await pageUp();
  localStorage.clear();
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), pageDown(), mock.stop()));

/** Запрос флоту из теста: часы теста стоят — ответ мока дожидается внутри waitFor. */
const ask: typeof apiModule.api.call = ((def: never, input: never) => waitFor(() => apiModule.api.call(def, input))) as never;
const E = (n: string) => `${n}@example.com`;
const GPT = "chatgpt/yuri@example.com", GPT2 = "chatgpt/team@example.com", G = E("yuri.g"), LAB_G = E("lab.g"), BAD_G = E("ops.g");
const card = () => document.querySelector<HTMLElement>('[data-card="resources"]')!;
const pool = (name: string) => document.querySelector<HTMLElement>(`[data-section="pool"][data-pool="${name}"]`)!;
/** имена ресурсов карточки сверху вниз */
const names = (el: Element | null) => [...(el?.querySelectorAll<HTMLElement>(".rs-res[data-account]") ?? [])].map((r) => r.dataset.account!);
/** строка ресурса: в карточке пула или первая на экране */
const res = (name: string, within: Element = document.body) => within.querySelector<HTMLElement>(`.rs-res[data-account="${name}"]`)!;
const bar = (row: Element, window: string) => row.querySelector<HTMLElement>(`.rs-bar[data-bar="${window}"]`)!;
const lever = (name: string, ch: Channel) => document.querySelector<HTMLElement>(`[data-channel="${name}/${ch}"]`)!;
const labelled = (label: string, within: Element = document.body) => within.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const chip = (project: string, what: string) => labelled(`${project} · ${what}`);
const lit = (project: string) => [...document.querySelectorAll<HTMLElement>(`[role="switch"][aria-label^="${project} · "]`)].filter((x) => x.getAttribute("aria-checked") === "true").map((x) => x.textContent);
/** экран дорисован: пришли и ключи, и числа — строка негодного входа отмечена */
const drawn = () => waitFor(() => expect(document.querySelector(".rs-res.bad")).toBeTruthy());
const all = async () => { fireEvent.click(screen.getByRole("radio", { name: "Все ресурсы" })); await waitFor(() => expect(card().dataset.view).toBe("all")); };
const WEEK = WINDOWS.other.week, FABLE = WINDOWS.fable.cap!.name;

describe("экран «Ресурсы»: виды и пулы", () => {
  it("1 · вкладка зовётся «Ресурсы»; первым открыт вид «По пулам»: карточка проектов, карточка на пул, внизу «Вне пулов»; ручного порядка и меню с троеточием нет", async () => {
    page(<Fleet />, "/fleet/accounts", "/fleet/:tab");
    await drawn();
    expect(screen.getByRole("tab", { name: "Ресурсы" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Аккаунты" })).toBeNull();
    expect(card().dataset.view).toBe("pools");
    const { pools } = await waitFor(() => apiModule.api.call(keysList, {}));
    expect([...document.querySelectorAll<HTMLElement>('[data-section="pool"]')].map((x) => x.dataset.pool)).toEqual(pools!.map((p) => p.name));
    // секции сверху вниз: проекты, пулы, вне пулов
    expect([...card().querySelectorAll<HTMLElement>(":scope > .card")].map((x) => x.dataset.section)).toEqual(["projects", ...pools!.map(() => "pool"), "free"]);
    for (const p of pools!) expect(new Set(names(pool(p.name)))).toEqual(new Set(p.accounts));
    // вне пулов — ресурсы, которых нет ни в одном пуле
    const pooled = new Set(pools!.flatMap((p) => p.accounts));
    expect(names(document.querySelector('[data-section="free"]')).some((n) => pooled.has(n))).toBe(false);
    expect(names(document.querySelector('[data-section="free"]'))).toContain(E("lab"));
    expect(screen.queryByRole("radio", { name: /Авто|Ручной/ })).toBeNull();
    expect(document.querySelector("button.up")).toBeNull();
    expect(document.querySelector('[aria-label^="Действия:"]')).toBeNull();
  });

  it("2 · «Все ресурсы»: секция на вид — Claude, ChatGPT, Gemini; ресурс — одна строка, сколько бы пулов его ни держало и сколько бы машин его ни видело", async () => {
    page();
    await drawn();
    // night стоит в двух пулах: в виде «По пулам» — строка в каждом
    expect(document.querySelectorAll(`.rs-res[data-account="${E("night")}"]`)).toHaveLength(2);
    // чьё: закреплённое «Аккаунты — в пулы»: у ресурса в двух пулах — знак в каждой его строке; у ресурса одного пула знака нет
    const rowsOf = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-section="pool"] .rs-res[data-account="${name}"]`)];
    expect(rowsOf(E("night")).map((r) => r.querySelector<HTMLElement>("[data-pools]")).map((x) => [x?.textContent, x?.title])).toEqual([["×2", "в двух пулах"], ["×2", "в двух пулах"]]);
    for (const r of document.querySelectorAll<HTMLElement>(".rs-res")) expect([r.dataset.account, !!r.querySelector("[data-pools]")]).toEqual([r.dataset.account, rowsOf(r.dataset.account!).length > 1]);
    await all();
    expect([...document.querySelectorAll<HTMLElement>('[data-section="resources"]')].map((x) => [x.dataset.kind, x.querySelector(".cp-head b")!.textContent])).toEqual([[CLAUDE, "Claude"], [CHATGPT, "ChatGPT"], [GEMINI, "Gemini"]]);
    const { keys } = await waitFor(() => apiModule.api.call(keysList, {}));
    for (const kind of [CLAUDE, CHATGPT, GEMINI]) expect(names(document.querySelector(`[data-section="resources"][data-kind="${kind}"]`)).sort()).toEqual(keys.filter((k) => k.protocol === kind).map((k) => k.name).sort());
    expect(document.querySelector('[data-section="projects"], [data-section="pool"], [data-section="free"]')).toBeNull();
    // почта общая у двух видов: подпись одна, строки разные
    expect([res(E("yuri")), res(GPT)].map((r) => r.querySelector(".rs-name")!.firstChild!.textContent)).toEqual(["yuri", "yuri"]);
  });

  it("3 · проект: «Все» и пулы исключают друг друга — keys.route несёт либо all, либо pools; последняя снятая отметка снимает запись", async () => {
    page();
    await drawn();
    expect(lit("Сайт")).toEqual(["основной"]);
    expect(lit("Switchboard")).toEqual(["Все"]);
    expect(lit("Бот")).toEqual([]);
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(chip("Сайт", "пул ночной"));
    await waitFor(() => expect(lit("Сайт")).toEqual(["основной", "ночной"]));
    fireEvent.click(chip("Сайт", "все ресурсы"));
    await waitFor(() => expect(lit("Сайт")).toEqual(["Все"]));
    fireEvent.click(chip("Сайт", "пул опыты"));
    await waitFor(() => expect(lit("Сайт")).toEqual(["опыты"]));
    fireEvent.click(chip("Сайт", "пул опыты"));
    await waitFor(() => expect(lit("Сайт")).toEqual([]));
    expect(called(spy, keysRoute)).toEqual([{ project: "site", pools: ["основной", "ночной"] }, { project: "site", all: true }, { project: "site", pools: ["опыты"] }, { project: "site" }]);
    // «Все» у проекта с «Все» снимает запись
    fireEvent.click(chip("Switchboard", "все ресурсы"));
    await waitFor(() => expect(lit("Switchboard")).toEqual([]));
    expect(called(spy, keysRoute).at(-1)).toEqual({ project: "sb" });
  });

  it("4 · заголовок пула: имя, число ресурсов и проекты, которым он дан; «плюс» добавляет ресурс, кнопка строки убирает его из пула — keys.pool с новым составом", async () => {
    page();
    await drawn();
    const { pools } = await waitFor(() => apiModule.api.call(keysList, {}));
    const night = pools!.find((p) => p.name === "ночной")!;
    const head = pool("ночной").querySelector(".cp-head > b")!;
    expect(head.firstChild!.textContent).toBe("ночной");
    expect(head.querySelector(".rs-count")!.textContent).toBe(String(night.accounts.length));
    expect(head.querySelector(".rs-used")!.textContent).toBe("Инфра");
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(labelled("Добавить ресурс в пул ночной"));
    // в списке — только годные ресурсы, которых в пуле ещё нет
    const items = (await screen.findAllByRole("menuitem")).map((x) => x.textContent);
    expect(items).toContain("lab");
    expect(items).not.toContain("night");
    fireEvent.click(screen.getAllByRole("menuitem").find((x) => x.textContent === "lab")!);
    await waitFor(() => expect(names(pool("ночной"))).toContain(E("lab")));
    expect(called(spy, keysPool)).toEqual([{ name: "ночной", accounts: [...night.accounts, E("lab")] }]);
    // lab ушёл из «Вне пулов»
    expect(names(document.querySelector('[data-section="free"]'))).not.toContain(E("lab"));
    fireEvent.click(labelled("Claude night: убрать из пула ночной", pool("ночной")));
    await waitFor(() => expect(names(pool("ночной"))).not.toContain(E("night")));
    expect(called(spy, keysPool)[1]).toEqual({ name: "ночной", accounts: [...night.accounts, E("lab")].filter((n) => n !== E("night")) });
    // night остался в «основном»: ресурс и его числа — одни, пул — только состав
    expect(names(pool("основной"))).toContain(E("night"));
    // у строки вне пула кнопки «убрать из пула» нет
    expect(document.querySelector('[data-section="free"] [aria-label*="убрать из пула"]')).toBeNull();
  });

  it("5 · «новый пул» заводит пустой пул; занятое имя не принимается; пустой пул удаляется сразу, пул с ресурсами — после подтверждения и снимается у проектов", async () => {
    page();
    await drawn();
    const spy = vi.spyOn(apiModule.api, "call");
    const field = screen.getByLabelText("Имя нового пула"), make = labelled("Создать пул");
    expect(make.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "ночной" } });
    expect(make.disabled).toBe(true);
    fireEvent.change(field, { target: { value: " запас " } });
    fireEvent.click(make);
    await waitFor(() => expect(pool("запас")).toBeTruthy());
    expect(called(spy, keysPool)).toEqual([{ name: "запас", accounts: [] }]);
    expect(names(pool("запас"))).toEqual([]);
    // новый пул сразу есть у каждого проекта отметкой
    expect(chip("Бот", "пул запас")).toBeTruthy();
    fireEvent.click(labelled("Удалить пул запас"));
    await waitFor(() => expect(pool("запас")).toBeNull());
    expect(called(spy, keysPool)[1]).toEqual({ name: "запас", accounts: [], drop: true });
    // пул с ресурсами и проектами: сначала вопрос
    fireEvent.click(labelled("Удалить пул опыты"));
    const step = (await screen.findByRole("heading", { name: "Удалить пул «опыты»?" })).closest("section") as HTMLElement;
    expect(called(spy, keysPool)).toHaveLength(2);
    fireEvent.click(within(step).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(pool("опыты")).toBeNull());
    expect(called(spy, keysPool)[2]).toEqual({ name: "опыты", accounts: [], drop: true });
    // «Исследования» держал только «опыты»: отметок не осталось, ресурсы пула — на месте, вне пулов
    expect(lit("Исследования")).toEqual([]);
    expect(names(document.querySelector('[data-section="free"]'))).toContain(E("dev"));
  });
});

describe("общий остаток пула", () => {
  const col = (name: string, o: Partial<Column> & { week?: number; fable?: number } = {}): Column => ({
    name, kind: CLAUDE, ok: true, channels: {}, keep: false, ...o,
    limits: o.limits ?? [{ name: WEEK, used: o.week ?? 0 }, { name: FABLE, used: o.fable ?? 0 }],
  });
  const left = (cols: Column[], window = WEEK) => poolLeft(cols).find((x) => x.name === window)!;

  it("6 · остаток — сумма оставшихся единиц на сумму ёмкостей, а не среднее процентов: полный 5x и пустой 10x — 33 %, наоборот — 67 %", () => {
    const full5 = left([col("a", { tier: "5x", week: 0 }), col("b", { tier: "10x", week: 1 })]);
    expect(Math.round(full5.left! * 100)).toBe(33);
    const full10 = left([col("a", { tier: "5x", week: 1 }), col("b", { tier: "10x", week: 0 })]);
    expect(Math.round(full10.left! * 100)).toBe(67);
    // то же — по каждой полосе: окно Fable считается своей суммой
    expect(Math.round(left([col("a", { tier: "5x", fable: 0 }), col("b", { tier: "10x", fable: 1 })], FABLE).left! * 100)).toBe(33);
  });

  it("7 · ёмкость: 10x — 10, 5x — 5, у вида без тарифов — 1; Claude без тарифа в сумму не входит и считается отдельно; ресурс в сумме один раз; негодный вход не считается", () => {
    expect([sizeOf({ kind: CLAUDE, tier: "10x" }), sizeOf({ kind: CLAUDE, tier: "5x" }), sizeOf({ kind: CLAUDE }), sizeOf({ kind: CHATGPT }), sizeOf({ kind: GEMINI })]).toEqual([10, 5, undefined, 1, 1]);
    const blind = left([col("a", { tier: "10x", week: 0.5 }), col("b", { week: 0 })]);
    expect(blind).toMatchObject({ left: 0.5, n: 1, blind: 1, word: "Claude" });
    // только ресурсы без тарифа: числа нет
    expect(left([col("b", { week: 0.2 })])).toMatchObject({ n: 0, blind: 1 });
    expect(left([col("b", { week: 0.2 })]).left).toBeUndefined();
    const twice = col("a", { tier: "10x", week: 0.25 });
    expect(left([twice, twice])).toMatchObject({ left: 0.75, n: 1 });
    expect(poolLeft([col("a", { tier: "10x", ok: false })])).toEqual([]);
    // два ресурса ChatGPT: ёмкость по единице — среднее
    const gpt = (name: string, used: number) => col(name, { kind: CHATGPT, limits: [{ name: WINDOWS.codex.week, used }] });
    expect(poolLeft([gpt("x", 0.2), gpt("y", 0.6)])).toEqual([{ name: WINDOWS.codex.week, word: "ChatGPT", channel: "codex", left: expect.closeTo(0.6, 9), n: 2, blind: 0 }]);
    // у вида с неделей на канал полоса зовётся каналом; окно своего потолка — тоже
    const g = col("g", { kind: GEMINI, limits: GEMINI_CHANNELS.map((ch) => ({ name: WINDOWS[ch].week, used: 0.5 })) });
    expect(poolLeft([g, col("a", { tier: "5x" })]).map((x) => x.word)).toEqual(["Gemini", "Claude и GPT", "Fable", "Claude"]);
  });

  it("8 · в заголовке пула — остаток по каждой полосе его ресурсов числом от тех же строк; ресурс без тарифа помечен", async () => {
    page();
    await drawn();
    const [{ keys, pools }, { accounts }] = await waitFor(() => Promise.all([apiModule.api.call(keysList, {}), apiModule.api.call(accountList, {})]));
    for (const p of pools!) {
      const want = poolLeft(columns(keys, accounts).filter((c) => p.accounts.includes(c.name)));
      const got = [...pool(p.name).querySelectorAll<HTMLElement>('[data-card="pool-left"] .rs-sum-one')].map((x) => [x.dataset.bar, x.querySelector("b")!.textContent]);
      expect(got).toEqual(want.map((x) => [x.name, `${Math.round(x.left! * 100)}%`]));
    }
    // bot в «ночном» без тарифа: пометка у полос Claude, у ChatGPT её нет
    const blind = [...pool("ночной").querySelectorAll<HTMLElement>(".rs-sum-one")].map((x) => [x.dataset.bar, x.querySelector<HTMLElement>("[data-blind]")?.dataset.blind]);
    expect(blind).toEqual([[FABLE, "1"], [WEEK, "1"], [WINDOWS.codex.week, undefined], [WINDOWS.gemini.week, undefined], [WINDOWS["3p"].week, undefined]]);
    expect(pool("основной").querySelector("[data-blind]")).toBeNull();
  });
});

describe("строка ресурса", () => {
  it("9 · полосы строки — функция полос договора: у Claude окно Fable и неделя, у ChatGPT неделя, у Gemini неделя на канал; у полосы — рычаг её канала; у 5x значок тарифа", async () => {
    page();
    await drawn();
    await all();
    const bars = (name: string) => [...res(name).querySelectorAll<HTMLElement>(".rs-bar")].map((b) => [b.dataset.bar, b.dataset.ch, b.querySelector(".rs-word")!.textContent]);
    for (const [name, kind] of [[E("work"), CLAUDE], [GPT, CHATGPT], [G, GEMINI]] as const) expect(bars(name)).toEqual(barsOf(kind).map((b) => [b.name, b.channel, b.word]));
    expect(bars(E("work")).map((b) => b[2])).toEqual(["Fable", "Неделя"]);
    expect(bars(GPT).map((b) => b[2])).toEqual(["Неделя"]);
    expect(bars(G).map((b) => b[2])).toEqual(["Gemini", "Claude и GPT"]);
    // рычаг — в строке своей полосы: три режима и «все сюда»
    for (const b of res(E("work")).querySelectorAll<HTMLElement>(".rs-bar")) {
      expect(within(b).getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["Выключен", "По счёту", "Первым"]);
      expect(b.querySelector<HTMLElement>(".chan")!.dataset.channel).toBe(`${E("work")}/${b.dataset.ch}`);
    }
    expect(res(E("night")).querySelector(".rs-tier")!.textContent).toBe("5x");
    expect(res(E("work")).querySelector(".rs-tier")).toBeNull();
    // негодный вход — строка причины без полос
    expect(res(E("team")).querySelector(".rs-bar")).toBeNull();
    expect(res(E("team")).querySelector(".rs-bad")!.textContent).toBe("Claude не принял токен");
  });

  // слово владельца 15 дек.: «статические прокси ИП (например ипроял для каждого аккаунта)» — на экране видно, у кого прокси не задан
  it("9а · ресурс без прокси помечен значком «без прокси»; у ресурса с прокси отметки нет, адрес прокси без пароля — в подсказке имени", async () => {
    page();
    await drawn();
    await all();
    const none = (name: string) => res(name).querySelector<HTMLElement>('[data-proxy="none"]')?.getAttribute("aria-label");
    expect([none(E("night")), none(E("work")), none(GPT), none(G)]).toEqual(["без прокси", undefined, undefined, undefined]);
    expect([res(E("work")).querySelector<HTMLElement>(".rs-name")!.title, res(E("night")).querySelector<HTMLElement>(".rs-name")!.title]).toEqual([`${E("work")} · прокси geo.proxy.example:12321`, E("night")]);
  });

  it("10 · полоса: процент, время до сброса и пять часов малым индикатором — только у полосы, у которой они пришли; выбранные пять часов помечены и называют время до сброса", async () => {
    page();
    await drawn();
    await all();
    const { accounts } = await waitFor(() => apiModule.api.call(accountList, {}));
    const week = (name: string) => accounts.find((a) => a.name === name)!.limits.find((l) => l.name === WEEK)!;
    for (const n of ["yuri", "night", "work"]) expect(bar(res(E(n)), WEEK).querySelector(".rs-pct")!.textContent).toBe(`${Math.round(week(E(n)).used * 100)}%`);
    expect(bar(res(E("work")), WEEK).querySelector(".rs-when")!.textContent).toMatch(/^\d+д \d+ч$/);
    const five = (name: string, window = WEEK) => bar(res(name), window).querySelector<HTMLElement>(".rs-five")!;
    expect(five(E("yuri")).dataset.five).toBe("full");
    expect(five(E("yuri")).querySelector("[data-five-left]")!.textContent).toMatch(/^закрыто \d+ч \d+м$/);
    expect(five(E("night")).dataset.five).toBe("open");
    expect(five(E("night")).querySelector(".mt.small")).toBeTruthy();
    expect(five(E("work")).dataset.five).toBe("none");
    expect(five(E("work")).querySelector(".mt")).toBeNull();
    expect(five(GPT2, WINDOWS.codex.week).dataset.five).toBe("full");
    // у окна Fable пяти часов нет: на их месте — «беречь»
    expect(bar(res(E("work")), FABLE).querySelector<HTMLElement>(".rs-five")!.dataset.five).toBe("keep");
  });

  /** Ответ службы с одним аккаунтом Claude, у которого названы числа недели. */
  const one = (week: Partial<Account["limits"][number]>, more: Account["limits"] = []) => {
    const NOW = Date.now(), H = 3_600_000;
    return remap("account.list", (r: { accounts: Account[] }) => ({ accounts: r.accounts.map((a) => (a.name !== E("work") ? a : { ...a, limits: [{ name: WEEK, used: 0.3, resets: NOW + 84 * H, due: NOW + 84 * H, pace: 0.5, ...week }, { name: FABLE, used: 0.4, resets: NOW + 84 * H }, ...more] })) }));
  };
  const meter = (window: string) => bar(res(E("work")), window).querySelector<HTMLElement>(".mt")!;
  const style = (el: Element | null, prop: "left" | "width") => (el as HTMLElement | null)?.style[prop];

  it("11 · индикатор окна: заливка — потрачено, отметка недели — черта темпа службы, янтарная зона — недобор до неё; у окна Fable отметка — сколько окна прошло, недобора нет", async () => {
    one({});
    page();
    await drawn();
    await all();
    const week = meter(WEEK);
    expect(week.classList.contains("days")).toBe(true);
    expect(style(week.querySelector(".mt-fill"), "width")).toBe("30%");
    expect(style(week.querySelector(".mt-now"), "left")).toBe("50%");
    expect([style(week.querySelector(".mt-lag"), "left"), style(week.querySelector(".mt-lag"), "width")]).toEqual(["30%", "20%"]);
    expect(week.hasAttribute("data-behind")).toBe(true);
    const fable = meter(FABLE);
    expect(style(fable.querySelector(".mt-fill"), "width")).toBe("40%");
    // окно в неделю, до сброса 84 часа — прошла половина
    expect(Number.parseFloat(style(fable.querySelector(".mt-now"), "left")!)).toBeCloseTo(50, 0);
    expect(fable.querySelector(".mt-lag")).toBeNull();
    expect(fable.hasAttribute("data-behind")).toBe(false);
  });

  it("12 · потрачено по темпу — недобора нет; красное — только выбранное окно: полоса и её процент, отметки нет, сброс подписан «закрыт»", async () => {
    one({ used: 0.62, pace: 0.5 }, []);
    page();
    await drawn();
    await all();
    expect(meter(WEEK).querySelector(".mt-lag")).toBeNull();
    expect(meter(WEEK).classList.contains("shut")).toBe(false);
    expect(res(E("work")).querySelector(".mt.shut")).toBeNull();
    cleanup();
    vi.restoreAllMocks();
    one({ used: 1, pace: 0.5 });
    page();
    await drawn();
    await all();
    expect(meter(WEEK).classList.contains("shut")).toBe(true);
    expect(meter(WEEK).querySelector(".mt-now, .mt-lag")).toBeNull();
    expect(bar(res(E("work")), WEEK).classList.contains("shut")).toBe(true);
    expect(bar(res(E("work")), WEEK).querySelector(".rs-when")!.textContent).toMatch(/^закрыт /);
    expect(meter(FABLE).classList.contains("shut")).toBe(false);
  });

  it("13 · запас Fable — зона у правого края недели шириной в число службы; служба числа не назвала — зоны нет, хотя метка стоит: страница запас не считает", async () => {
    one({ reserve: 0.18 });
    page();
    await drawn();
    await all();
    expect(style(meter(WEEK).querySelector(".mt-reserve"), "width")).toBe("18%");
    expect(meter(FABLE).querySelector(".mt-reserve")).toBeNull();
    cleanup();
    vi.restoreAllMocks();
    one({});
    page();
    await drawn();
    await all();
    // у work в моке метка «беречь» стоит
    expect(labelled("Claude work: беречь Fable").getAttribute("aria-checked")).toBe("true");
    expect(meter(WEEK).querySelector(".mt-reserve")).toBeNull();
  });

  it("14 · горячий аккаунт помечен часом, когда остынет, — час называет служба (hotUntil); часа нет или он прошёл — пометки нет", async () => {
    const NOW = Date.now(), H = 3_600_000, at = NOW + 2 * H;
    one({ hotUntil: at }, [{ name: WINDOWS.other.five, used: 0.6, resets: NOW + 3 * H }]);
    page();
    await drawn();
    await all();
    const hot = bar(res(E("work")), WEEK).querySelector<HTMLElement>("[data-hot]")!;
    const d = new Date(at), hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    expect(hot.textContent).toBe(`до ${hhmm}`);
    cleanup();
    vi.restoreAllMocks();
    one({ hotUntil: NOW - H }, [{ name: WINDOWS.other.five, used: 0.6, resets: NOW + 3 * H }]);
    page();
    await drawn();
    await all();
    expect(res(E("work")).querySelector("[data-hot]")).toBeNull();
  });

  it("15 · «беречь» у полосы Fable шлёт keys.set с одной меткой; после ответа кнопка показывает новое положение", async () => {
    page();
    await drawn();
    await all();
    const keep = () => labelled("Claude night: беречь Fable");
    expect(bar(res(E("night")), FABLE).contains(keep())).toBe(true);
    expect(keep().getAttribute("aria-checked")).toBe("false");
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(keep());
    await waitFor(() => expect(keep().getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(keep());
    await waitFor(() => expect(keep().getAttribute("aria-checked")).toBe("false"));
    expect(called(spy, keysSet)).toEqual([{ name: E("night"), protocol: CLAUDE, keep: true }, { name: E("night"), protocol: CLAUDE, keep: false }]);
    // метка — только у вида с окном Fable
    expect(res(GPT).querySelector(".rs-keep")).toBeNull();
    expect(res(G).querySelector(".rs-keep")).toBeNull();
  });

  it("16 · режим канала шлёт keys.set только названного канала с видом ресурса; «все сюда» — pull этого канала; у выключенного канала «все сюда» недоступна", async () => {
    page();
    await drawn();
    await all();
    const spy = vi.spyOn(apiModule.api, "call");
    const checked = (el: HTMLElement) => within(el).getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.getAttribute("aria-label"));
    fireEvent.click(within(lever(E("work"), "fable")).getByRole("radio", { name: "Первым" }));
    await waitFor(() => expect(checked(lever(E("work"), "fable"))).toEqual(["Первым"]));
    // отмеченный режим запроса не шлёт
    fireEvent.click(within(lever(E("work"), "fable")).getByRole("radio", { name: "Первым" }));
    fireEvent.click(within(lever(G, "3p")).getByRole("radio", { name: "Выключен" }));
    await waitFor(() => expect(lever(G, "3p").dataset.mode).toBe("off"));
    expect(labelled("yuri.g · Claude и GPT: все сюда").disabled).toBe(true);
    fireEvent.click(labelled("yuri · GPT: все сюда"));
    await waitFor(() => expect(called(spy, keysSet)).toHaveLength(3));
    expect(called(spy, keysSet)).toEqual([
      { name: E("work"), protocol: CLAUDE, channels: { fable: { mode: "first" } } },
      { name: G, protocol: GEMINI, channels: { "3p": { mode: "off" } } },
      { name: GPT, protocol: CHATGPT, channels: { codex: { pull: true } } },
    ]);
    expect(checked(lever(E("work"), "other"))).toEqual(["По счёту"]);
  });

  it("17 · выключение канала на моке флота: сессии канала уходят с ресурса, сессии другого канала остаются; число сессий канала — у его рычага", async () => {
    page();
    await drawn();
    await all();
    const n = (name: string, ch: Channel) => Number(lever(name, ch).querySelector(".chan-n")!.textContent || 0);
    const on = (ch: Channel) => Object.values(mock.state.sessions).filter((s) => s.account === E("work") && s.state !== "stopped" && s.state !== "failed" && channelOf(s.spec.model, CLAUDE) === ch).length;
    expect([n(E("work"), "fable"), n(E("work"), "other")]).toEqual([on("fable"), on("other")]);
    expect(on("fable")).toBeGreaterThan(0);
    const other = on("other");
    fireEvent.click(within(lever(E("work"), "fable")).getByRole("radio", { name: "Выключен" }));
    await waitFor(() => expect(n(E("work"), "fable")).toBe(0));
    expect(on("fable")).toBe(0);
    expect(n(E("work"), "other")).toBe(other);
    // сессия ChatGPT стоит на своём ресурсе
    expect(n(GPT, "codex")).toBe(1);
  });

  it("18 · действия строки — кнопками: «заменить токен» только у Claude и открывает шаг с почтой ресурса; «удалить» сначала спрашивает, что идёт на ресурсе", async () => {
    page();
    await drawn();
    await all();
    expect(labelled("Claude work: заменить токен")).toBeTruthy();
    expect(labelled("Gemini yuri.g: заменить токен")).toBeNull();
    expect(labelled("ChatGPT yuri: заменить токен")).toBeNull();
    // у негодного входа Claude замена токена на месте, у негодного входа Antigravity — только удаление
    expect(labelled("Claude team: заменить токен")).toBeTruthy();
    expect([...res(BAD_G).querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Gemini ops.g: удалить"]);
    fireEvent.click(labelled("Claude work: заменить токен"));
    await screen.findByRole("heading", { name: `Токен ${E("work")}` });
    expect((screen.getByLabelText("Почта аккаунта") as HTMLInputElement).value).toBe(E("work"));
    expect((screen.getByLabelText("Почта аккаунта") as HTMLInputElement).disabled).toBe(true);
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.change(screen.getByLabelText("Токен"), { target: { value: "sk-ant-oat01-" + "y".repeat(40) } });
    fireEvent.click(screen.getByRole("button", { name: "Заменить токен" }));
    await waitFor(() => expect(called(spy, keysSet)).toHaveLength(1));
    // запись прежняя — имя как есть
    expect(called(spy, keysSet)[0]).toMatchObject({ name: E("work"), protocol: CLAUDE });
    fireEvent.click(labelled("ChatGPT yuri: удалить"));
    const step = (await screen.findByRole("heading", { name: `Удалить ресурс ${GPT}?` })).closest("section") as HTMLElement;
    expect(called(spy, keysRemove)).toEqual([{ name: GPT, probe: true }]);
    expect(step.textContent).toContain("coders-3@server");
    fireEvent.click(within(step).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(res(GPT)).toBeNull());
    expect(called(spy, keysRemove)[1]).toEqual({ name: GPT });
    // удалённый ресурс ушёл и из пулов
    expect((await ask(keysList, {})).pools!.some((p) => p.accounts.includes(GPT))).toBe(false);
  });

  it("19 · новый аккаунт Claude — почта и токен одной страницей шага: имя новой записи — «вид/почта», как его принимает служба ключей", async () => {
    // источник: договор — имя ресурса «вид/почта» (resourceName); запись с именем-почтой служба ключей у нового аккаунта не принимает
    page();
    await drawn();
    fireEvent.click(screen.getByRole("button", { name: "Добавить аккаунт" }));
    await screen.findByRole("heading", { name: "Новый аккаунт Claude" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.change(screen.getByLabelText("Почта аккаунта"), { target: { value: "New@Example.com" } });
    fireEvent.change(screen.getByLabelText("Токен"), { target: { value: "sk-ant-oat01-" + "x".repeat(40) } });
    const step = screen.getByRole("heading", { name: "Новый аккаунт Claude" }).closest("section") as HTMLElement;
    fireEvent.click(within(step).getByRole("button", { name: "Добавить аккаунт" }));
    await waitFor(() => expect(called(spy, keysSet)).toHaveLength(1));
    expect(called(spy, keysSet)[0]).toMatchObject({ name: "claude/new@example.com", protocol: CLAUDE });
    // новый ресурс — вне пулов, подписан почтой до @
    await waitFor(() => expect(res("claude/new@example.com", document.querySelector('[data-section="free"]')!)).toBeTruthy());
    expect(res("claude/new@example.com").querySelector(".rs-name")!.textContent).toBe(resourceLabel("claude/new@example.com"));
    // мок, как служба, имя-почту у новой записи не принимает
    expect(await waitFor(() => apiModule.api.call(keysSet, { name: "other@example.com", protocol: CLAUDE, value: "sk-ant-oat01-" + "z".repeat(40) }).then(() => "принято", (e: { word?: string }) => e.word))).toBe("bad_input");
  });

  it("20 · «Обновить лимиты» — служба ключей получает вопрос «заново», экран перечитывает числа; машину страница не выбирает", async () => {
    // источник: слово пользователя 16 нояб. — «нужна кнопка рефреша лимитов: я использовал ресет лимитов, а панель его не схватила»
    page();
    await drawn();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(screen.getByRole("button", { name: "Обновить лимиты" }));
    await waitFor(() => expect(called(spy, accountList)).toHaveLength(2));
    expect(called(spy, accountList)).toEqual([{ fresh: true }, {}]);
  });

  it("21 · не админу отметки проектов, пулы, «беречь», рычаги и «все сюда» недоступны; действий строки, нового пула и добавления аккаунта нет", async () => {
    // источник: договор — keys.set, keys.pool и keys.route только админу флота
    page();
    await drawn();
    act(() => useFleet.setState((s) => ({ you: { ...s.you!, admin: false } })));
    const controls = [...card().querySelectorAll<HTMLButtonElement>('[role="radiogroup"]:not([aria-label="Вид"]) [role="radio"], button.pull, [role="switch"]')];
    expect(controls.length).toBeGreaterThan(100);
    for (const b of controls) expect(b.disabled).toBe(true);
    expect(card().querySelector(".rs-acts, .rs-new, [aria-label^='Удалить пул'], [aria-label^='Добавить ресурс']")).toBeNull();
    expect(labelled("Добавить аккаунт")).toBeNull();
    // вид переключает любой
    await all();
  });
});

describe("рядом с ресурсами", () => {
  it("22 · эталон: сессия перешла на другой аккаунт — в истории строка с причиной и аккаунтами, прочитанная из log.query", async () => {
    // источник: слово пользователя 15 нояб. — «вся история и весь лог должен быть в ClickHouse»
    const spy = stub("log.query", (input) => ({ lines: [{ at: Date.now() - 60_000, machine: "laptop", part: "host", level: "info", msg: "account.moved", session: "docs@laptop", account: "ops@example.com", kind: "moved", text: "docs: work → ops · неделя work выбрана" }].filter((l) => l.msg.startsWith(input.msg ?? "")), more: false }));
    page(<Accounts part="history" />);
    const feed = await waitFor(() => { const el = document.querySelector('[data-card="moves"]'); expect(el).toBeTruthy(); return el as HTMLElement; });
    expect(within(feed).getByText("docs: work → ops · неделя work выбрана")).toBeTruthy();
    expect(within(feed).getByText("laptop")).toBeTruthy();
    expect(spy.mock.calls.filter((c) => (c[0] as { name: string }).name === "log.query").map((c) => c[1])).toEqual([{ msg: "account.", limit: 40 }]);
    // журнал флота лентой переходов не читается: история аккаунтов — одна, в ClickHouse
    expect(spy.mock.calls.some((c) => c[0] === ledgerRead)).toBe(false);
  });

  it("23 · вкладка «История» — строки истории; на «Ресурсах» их нет; «Провайдеры» — ключи провайдеров без экрана ресурсов", async () => {
    page(<Fleet />, "/fleet/history", "/fleet/:tab");
    await waitFor(() => expect(document.querySelectorAll('[data-card="moves"] .move').length).toBeGreaterThan(0));
    expect(card()).toBeNull();
    expect(document.querySelector("[data-provider]")).toBeNull();
    cleanup();
    page(<Fleet />, "/fleet/accounts", "/fleet/:tab");
    await drawn();
    expect(document.querySelector('[data-card="moves"]')).toBeNull();
    expect(document.querySelector("[data-provider]")).toBeNull();
    cleanup();
    page(<Fleet />, "/fleet/providers", "/fleet/:tab");
    await waitFor(() => expect(document.querySelector('[data-provider="orca"]')).toBeTruthy());
    expect(card()).toBeNull();
    expect(document.querySelector(".rs-res")).toBeNull();
    // аккаунты подписок — не провайдеры
    expect(document.querySelector(`[data-provider="${GPT}"]`)).toBeNull();
  });
});

describe("мок флота отвечает договору ресурсов", () => {
  it("24 · keys.list: пулы, что дано проектам (all либо pools), тариф и метка у аккаунтов Claude; запись меняет состояние", async () => {
    const { keys, pools, routes } = await waitFor(() => apiModule.api.call(keysList, {}));
    expect(pools!.map((p) => p.name)).toEqual(["основной", "ночной", "опыты"]);
    for (const r of routes!) expect(!!r.all !== !!r.pools?.length).toBe(true);
    const by = (n: string) => keys.find((k) => k.name === n)!;
    expect([by(E("night")).tier, by(E("work")).tier, by(E("bot")).tier, by(GPT).tier]).toEqual(["5x", "10x", undefined, undefined]);
    expect([by(E("work")).keep, by(E("night")).keep]).toEqual([true, undefined]);
    await ask(keysPool, { name: "новый", accounts: [GPT] });
    await ask(keysRoute, { project: "bot", pools: ["новый"] });
    await ask(keysSet, { name: E("night"), protocol: CLAUDE, keep: true, tier: "10x" });
    const next = await ask(keysList, {});
    expect(next.pools!.at(-1)).toEqual({ name: "новый", accounts: [GPT] });
    expect(next.routes!.find((r) => r.project === "bot")).toMatchObject({ pools: ["новый"] });
    expect(next.keys.find((k) => k.name === E("night"))).toMatchObject({ keep: true, tier: "10x" });
    // пул удалён — снят у проекта: записи у «Бота» не осталось
    await ask(keysPool, { name: "новый", accounts: [], drop: true });
    expect((await ask(keysList, {})).routes!.find((r) => r.project === "bot")).toBeUndefined();
  });

  it("25 · account.list: срок, темп, запас Fable и час «остынет в» — правилом договора: запас только у аккаунта с меткой, горяч тот, чьи пять часов идут быстрее времени", async () => {
    const { accounts } = await waitFor(() => apiModule.api.call(accountList, {}));
    const week = (n: string, w = WEEK) => accounts.find((a) => a.name === n)!.limits.find((l) => l.name === w)!;
    for (const n of [E("work"), GPT, G]) expect(week(n, barsOf(accounts.find((a) => a.name === n)!.kind as "claude").at(-1)!.name)).toMatchObject({ due: expect.any(Number), pace: expect.any(Number) });
    // core с меткой: запас — не больше остатка недели и половины остатка окна Fable
    const core = week(E("core")), fable = week(E("core"), FABLE);
    expect(core.reserve).toBeGreaterThan(0);
    expect(core.reserve!).toBeLessThanOrEqual(Math.min(1 - core.used, 0.5 * (1 - fable.used)) + 1e-9);
    expect(week(E("night")).reserve).toBeUndefined();
    // night: потрачено 62 % пяти часов, прошло 57 % окна — горяч; anya: 40 % при 85 % — нет
    expect(week(E("night")).hotUntil).toBeGreaterThan(Date.now());
    expect(week(E("anya")).hotUntil).toBeUndefined();
    // метку сняли — запаса нет
    await ask(keysSet, { name: E("core"), protocol: CLAUDE, keep: false });
    expect((await ask(accountList, {})).accounts.find((a) => a.name === E("core"))!.limits.find((l) => l.name === WEEK)!.reserve).toBeUndefined();
  });

  // чьё: договор — keys.models { name: "gemini" } — каталог аккаунтов Antigravity; аккаунты вида — один провайдер списка моделей
  it("26 · каталог gemini — модели Gemini и модель Claude; новая сессия на модели Gemini встаёт на аккаунт Antigravity по каналу модели", async () => {
    const { models } = await waitFor(() => apiModule.api.call(keysModels, { name: GEMINI }));
    expect(models.filter((m) => channelOf(m.id, GEMINI) === "gemini").length).toBeGreaterThan(1);
    // модель Claude у Antigravity — одна линия: её уровни — модели линии
    expect(new Set(models.filter((m) => channelOf(m.id, GEMINI) === "3p").map((m) => m.line?.name ?? m.id)).size).toBe(1);
    // канал Gemini у yuri.g стоит «первым»: новая сессия канала идёт к нему; выключили — к следующему
    const opened = await waitFor(() => apiModule.api.call(sessionOpen, { to: "@laptop", spec: { name: "g-new", cwd: "~/projects/site", key: GEMINI, model: "gemini-4-neon-low" } }));
    expect(mock.state.sessions[opened.callsign!]!.account).toBe(G);
    await waitFor(() => apiModule.api.call(keysSet, { name: G, protocol: GEMINI, channels: { gemini: { mode: "off" } } }));
    const next = await waitFor(() => apiModule.api.call(sessionOpen, { to: "@laptop", spec: { name: "g-next", cwd: "~/projects/site", key: GEMINI, model: "gemini-4-neon-low" } }));
    expect(mock.state.sessions[next.callsign!]!.account).toBe(LAB_G);
    const { accounts } = await waitFor(() => apiModule.api.call(accountList, {}));
    expect(accounts.find((a) => a.name === LAB_G)!.limits.map((l) => l.name).sort()).toEqual(["3p-5h", "3p-weekly", "gemini-5h", "gemini-weekly"]);
    expect(accounts.find((a) => a.name === BAD_G)).toMatchObject({ kind: GEMINI, ok: false, why: "Google отозвал вход: invalid_grant", limits: [] });
    // строки экрана — те же полосы
    expect(barRows({ kind: GEMINI, limits: accounts.find((a) => a.name === LAB_G)!.limits }).map((b) => [b.row?.name, b.fiveRow?.name])).toEqual([["gemini-weekly", "gemini-5h"], ["3p-weekly", "3p-5h"]]);
  });
});

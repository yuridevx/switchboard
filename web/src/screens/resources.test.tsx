/// <reference types="node" />
// Тесты экрана «Флот → Ресурсы» на моке флота: виды «По пулам» и «Все ресурсы», что дано проектам, пулы и их общий остаток, строка ресурса
// с полосами вида, индикатор окна, метка «беречь Fable», рычаги каналов, действия строки кнопками; рядом — «История» и «Провайдеры».
// Источник свойств — дизайн «Ресурсы и план» (слова владельца 6 дек. 2026), если у теста не названо иное.
import { barsOf, CallError, channelOf, CHATGPT, CLAUDE, GEMINI, GEMINI_CHANNELS, isAccount, keysFresh, keysList, keysPool, keysRemove, keysRoute, keysSet, ledgerRead, resourceLabel, WINDOWS, type Channel, type KeyRow, type Limit } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { columns, poolLeft, sizeOf, type Column } from "../lib/accounts.ts";
import type { Mock } from "../mock/fleet.ts";
import { Steps } from "../lib/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { Accounts } from "./fleet/Accounts.tsx";
import { Fleet } from "./Fleet.tsx";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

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

beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

/** Запрос флоту из теста: часы теста стоят — ответ мока дожидается внутри waitFor. */
const ask: typeof apiModule.api.call = ((def: never, input: never) => waitFor(() => apiModule.api.call(def, input)));
const E = (n: string) => `${n}@example.com`;
const GPT = "chatgpt/yuri@example.com", GPT2 = "chatgpt/team@example.com", G = E("yuri.g"), BAD_G = E("ops.g");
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
const WEEK = WINDOWS.other.long, FABLE = WINDOWS.fable.cap!.name;

// экрану хватает нескольких ресурсов каждого вида, в пулах и вне их: у мока их больше тридцати, и рисуется каждый в пулах и ещё раз списком.
// Заведённый тестом виден
const FEW = [E("work"), E("night"), E("core"), E("anya"), E("yuri"), E("bot"), E("team"), E("dev"), E("lab"), GPT, GPT2, G, E("lab.g"), BAD_G];
beforeEach(async () => {
  const real = apiModule.api.call.bind(apiModule.api);
  const { keys } = await waitFor(() => real(keysList, {}));
  const extra = new Set(keys.filter((k) => isAccount(k.protocol) && !FEW.includes(k.name)).map((k) => k.name));
  apiModule.api.call = (async (def: any, input: any) => {
    const r: any = await real(def, input), few = (list: { name: string }[]) => list.filter((x) => !extra.has(x.name));
    if (def !== keysList) return r;
    return { ...r, keys: few(r.keys), pools: r.pools.map((p: { accounts: string[] }) => ({ ...p, accounts: p.accounts.filter((n) => !extra.has(n)) })) };
  }) as typeof apiModule.api.call;
});

describe("экран «Ресурсы»: виды и пулы", () => {
  it("1 · вкладка зовётся «Ресурсы»; первым открыт вид «По пулам»: карточка на пул, «Вне пулов», внизу карточка проектов; ручного порядка и меню с троеточием нет", async () => {
    page(<Fleet />, "/fleet/accounts", "/fleet/:tab");
    await drawn();
    expect(screen.getByRole("tab", { name: "Ресурсы" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Аккаунты" })).toBeNull();
    expect(card().dataset.view).toBe("pools");
    const { pools } = await waitFor(() => apiModule.api.call(keysList, {}));
    expect([...document.querySelectorAll<HTMLElement>('[data-section="pool"]')].map((x) => x.dataset.pool)).toEqual(pools!.map((p) => p.name));
    // чьё: слово владельца 24 дек. 2026 — «поменяй местами настройки проектов с лимитами»
    expect([...card().querySelectorAll<HTMLElement>(":scope > .card")].map((x) => x.dataset.section)).toEqual([...pools!.map(() => "pool"), "free", "projects"]);
    for (const p of pools!) expect(new Set(names(pool(p.name)))).toEqual(new Set(p.accounts));
    // вне пулов — ресурсы, которых нет ни в одном пуле
    const pooled = new Set(pools!.flatMap((p) => p.accounts));
    expect(names(document.querySelector('[data-section="free"]')).some((n) => pooled.has(n))).toBe(false);
    expect(names(document.querySelector('[data-section="free"]'))).toContain(E("lab"));
    expect(screen.queryByRole("radio", { name: /Авто|Ручной/ })).toBeNull();
    expect(document.querySelector("button.up")).toBeNull();
    expect(document.querySelector('[aria-label^="Действия:"]')).toBeNull();
  });

  // чьё: тикет w1438 — экран открыт, а проценты стояли: о смене числа служба странице не говорит
  it("открытый экран раз в минуту читает числа заново, без кадра «изменилось»", async () => {
    page();
    await drawn();
    const width = () => bar(res(E("work")), WEEK).outerHTML, was = width();
    remap(keysList.name, (r) => ({ ...r, keys: r.keys.map((k: KeyRow) => (k.name === E("work") ? { ...k, limits: k.limits!.map((l: Limit) => (l.name === WEEK ? { ...l, used: l.used > 0.5 ? 0.11 : 0.93 } : l)) } : k)) }));
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    await waitFor(() => expect(width()).not.toBe(was));
  });

  // чьё: решение code-front 23 дек. (w862) — вид помнит устройство; исходный — «По пулам»
  it("выбранный вид экран помнит: ушли и вернулись — «Все ресурсы»", async () => {
    const shown = async () => (page(<Fleet />, "/fleet/accounts", "/fleet/:tab"), await drawn());
    await shown();
    expect(screen.getByRole("radio", { name: "По пулам" }).getAttribute("aria-checked")).toBe("true");
    await all();
    cleanup();
    await shown();
    expect(screen.getByRole("radio", { name: "Все ресурсы" }).getAttribute("aria-checked")).toBe("true");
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
    // чьё: слово владельца 23 дек. — почта общая у двух видов: имя одно, вид называет значок
    expect([res(E("yuri")), res(GPT)].map((r) => [r.querySelector(".rs-name")!.firstChild!.textContent, r.querySelector(".rs-kindicon")!.getAttribute("aria-label")])).toEqual([["yuri", "Claude"], ["yuri", "ChatGPT"]]);
    // у трёх видов три разных значка
    expect(new Set([E("yuri"), GPT, G].map((n) => res(n).querySelector(".rs-kindicon svg")!.innerHTML)).size).toBe(3);
    // обрезается само имя, а не значок рядом с ним: «без прокси» у длинного имени виден целиком
    expect(res(E("yuri")).querySelector(".rs-name > .trunc")!.textContent).toBe("yuri");
  });

  it("3 · проект: «Все» и пулы исключают друг друга — keys.route несёт либо all, либо pools; последняя снятая отметка снимает запись", async () => {
    page();
    await drawn();
    expect(lit("Сайт")).toEqual(["основной"]);
    expect(lit("Switchboard")).toEqual(["Все"]);
    expect(lit("Бот")).toEqual([]);
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(chip("Сайт", "пул ночной"));
    await waitFor(() => expect(lit("Сайт")).toEqual(["ночной", "основной"]));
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
    const gpt = (name: string, used: number) => col(name, { kind: CHATGPT, limits: [{ name: WINDOWS.codex.long, used }] });
    expect(poolLeft([gpt("x", 0.2), gpt("y", 0.6)])).toEqual([{ name: WINDOWS.codex.long, word: "ChatGPT", channel: "codex", left: expect.closeTo(0.6, 9), n: 2, blind: 0 }]);
    // у вида с неделей на канал полоса зовётся каналом; окно своего потолка — тоже
    const g = col("g", { kind: GEMINI, limits: GEMINI_CHANNELS.map((ch) => ({ name: WINDOWS[ch].long, used: 0.5 })) });
    expect(poolLeft([g, col("a", { tier: "5x" })]).map((x) => x.word)).toEqual(["Gemini", "Claude и GPT", "Fable", "Claude"]);
  });

  it("8 · в заголовке пула — остаток по каждой полосе его ресурсов числом от тех же строк; ресурс без тарифа помечен", async () => {
    page();
    await drawn();
    const { keys, pools } = await waitFor(() => apiModule.api.call(keysList, {}));
    for (const p of pools!) {
      const want = poolLeft(columns(keys).filter((c) => p.accounts.includes(c.name)));
      const got = [...pool(p.name).querySelectorAll<HTMLElement>('[data-card="pool-left"] .rs-sum-one')].map((x) => [x.dataset.bar, x.querySelector("b")!.textContent]);
      expect(got).toEqual(want.map((x) => [x.name, `${Math.round(x.left! * 100)}%`]));
    }
    // bot в «ночном» без тарифа: пометка у полос Claude, у ChatGPT её нет
    const blind = [...pool("ночной").querySelectorAll<HTMLElement>(".rs-sum-one")].map((x) => [x.dataset.bar, x.querySelector<HTMLElement>("[data-blind]")?.dataset.blind]);
    expect(blind).toEqual([[FABLE, "1"], [WEEK, "1"], [WINDOWS.codex.long, undefined], [WINDOWS.gemini.long, undefined], [WINDOWS["3p"].long, undefined]]);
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
    // слово — своё, фраза провайдера, часто чужим языком, — в подсказке
    expect([res(E("team")).querySelector(".rs-bad")!.textContent, res(E("team")).querySelector<HTMLElement>(".rs-bad")!.title]).toEqual(["вход не принят", "Claude не принял токен"]);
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
    const { keys } = await waitFor(() => apiModule.api.call(keysList, {}));
    const week = (name: string) => keys.find((k) => k.name === name)!.limits!.find((l) => l.name === WEEK)!;
    for (const n of ["yuri", "night", "work"]) expect(bar(res(E(n)), WEEK).querySelector(".rs-pct")!.textContent).toBe(`${Math.round(week(E(n)).used * 100)}%`);
    expect(bar(res(E("work")), WEEK).querySelector(".rs-when")!.textContent).toMatch(/^\d+д \d+ч$/);
    const five = (name: string, window = WEEK) => bar(res(name), window).querySelector<HTMLElement>(".rs-five")!;
    expect(five(E("yuri")).dataset.five).toBe("full");
    expect(five(E("yuri")).querySelector("[data-five-left]")!.textContent).toMatch(/^закрыто \d+ч \d+м$/);
    expect(five(E("night")).dataset.five).toBe("open");
    expect(five(E("night")).querySelector(".mt.small")).toBeTruthy();
    expect(five(E("work")).dataset.five).toBe("none");
    expect(five(E("work")).querySelector(".mt")).toBeNull();
    expect(five(GPT2, WINDOWS.codex.long).dataset.five).toBe("full");
    // у окна Fable пяти часов нет: на их месте — «беречь»
    expect(bar(res(E("work")), FABLE).querySelector<HTMLElement>(".rs-five")!.dataset.five).toBe("keep");
  });

  /** Ответ службы с одним аккаунтом Claude, у которого названы числа недели. */
  const one = (week: Partial<Limit>, more: Limit[] = []) => {
    const NOW = Date.now(), H = 3_600_000;
    return remap("keys.list", (r: { keys: KeyRow[] }) => ({ ...r, keys: r.keys.map((a) => (a.name !== E("work") ? a : { ...a, limits: [{ name: WEEK, used: 0.3, resets: NOW + 84 * H, due: NOW + 84 * H, pace: 0.5, ...week }, { name: FABLE, used: 0.4, resets: NOW + 84 * H }, ...more] })) }));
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
    one({ used: 1, pace: 0.5, full: true, opens: Date.now() + 3 * 3_600_000 });
    page();
    await drawn();
    await all();
    expect(meter(WEEK).classList.contains("shut")).toBe(true);
    expect(meter(WEEK).querySelector(".mt-now, .mt-lag")).toBeNull();
    expect(bar(res(E("work")), WEEK).classList.contains("shut")).toBe(true);
    expect(bar(res(E("work")), WEEK).querySelector(".rs-when")!.textContent).toMatch(/^закрыт \d+ч/);
    expect(meter(FABLE).classList.contains("shut")).toBe(false);
  });

  // чьё: слово хозяйки уборки 22 дек. — заливка честная, «закрыт» называет причину службы; своего правила у страницы нет
  it("закрыт не окном — причина словом службы и час, если он есть; полоса и процент не красные: окно не выбрано", async () => {
    for (const [got, word, why] of [[{ shut: "не оплачен" }, /^закрыт$/, "не оплачен"], [{ shut: "запас Fable", opens: Date.now() + 5 * 3_600_000 }, /^закрыт \d+ч\s\d+м$/, "запас Fable"]] as const) {
      one({ used: 0.62, pace: 0.5, ...got });
      page();
      await drawn();
      await all();
      const week = bar(res(E("work")), WEEK);
      const when = week.querySelector(".rs-when")!, said = when.querySelector("i")!;
      expect(said.textContent).toBe(why);
      expect(when.textContent.replace(why, "")).toMatch(word);
      expect([week.classList.contains("shut"), meter(WEEK).classList.contains("shut")]).toEqual([false, false]);
      cleanup();
      vi.restoreAllMocks();
    }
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
    const n = (name: string, ch: Channel) => Number.parseInt(lever(name, ch).querySelector(".chan-n")!.textContent || "0");
    const on = (ch: Channel) => Object.values(mock.state.sessions).filter((s) => s.account === E("work") && s.state !== "stopped" && s.state !== "failed" && channelOf(s.spec.model, CLAUDE) === ch).length;
    expect([n(E("work"), "fable"), n(E("work"), "other")]).toEqual([on("fable"), on("other")]);
    expect(on("fable")).toBeGreaterThan(0);
    // чьё: решение code-front 23 дек. (w862) — голое число у ресурса ничего не говорило
    expect(lever(E("work"), "fable").querySelector(".chan-n")!.textContent).toMatch(/^\d+ сесси[яий]$/);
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
    expect(screen.getByLabelText<HTMLInputElement>("Почта аккаунта").value).toBe(E("work"));
    expect(screen.getByLabelText<HTMLInputElement>("Почта аккаунта").disabled).toBe(true);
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
    await screen.findByRole("heading", { name: "Новый аккаунт" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.change(screen.getByLabelText("Почта аккаунта"), { target: { value: "New@Example.com" } });
    fireEvent.change(screen.getByLabelText("Токен"), { target: { value: "sk-ant-oat01-" + "x".repeat(40) } });
    const step = screen.getByRole("heading", { name: "Новый аккаунт" }).closest("section") as HTMLElement;
    fireEvent.click(within(step).getByRole("button", { name: "Добавить аккаунт" }));
    await waitFor(() => expect(called(spy, keysSet)).toHaveLength(1));
    expect(called(spy, keysSet)[0]).toMatchObject({ name: "claude/new@example.com", protocol: CLAUDE });
    // новый ресурс — вне пулов, подписан почтой до @
    await waitFor(() => expect(res("claude/new@example.com", document.querySelector('[data-section="free"]')!)).toBeTruthy());
    expect(res("claude/new@example.com").querySelector(".rs-name")!.textContent).toBe(resourceLabel("claude/new@example.com"));
    // мок, как служба, имя-почту у новой записи не принимает
    expect(await waitFor(() => apiModule.api.call(keysSet, { name: "other@example.com", protocol: CLAUDE, value: "sk-ant-oat01-" + "z".repeat(40) }).then(() => "принято", (e: { word?: string }) => e.word))).toBe("bad_input");
  });

  // чьё: слово владельца 24 дек. 2026 (pmx6r0757-w1339) — ключ Kimi заводится, как аккаунт Claude: имя и значение, адрес флот знает сам
  it("новый аккаунт Kimi — имя и ключ той же страницей; строка в «Ресурсах» — месяц и пять часов, токен меняется на месте", async () => {
    page();
    await drawn();
    fireEvent.click(screen.getByRole("button", { name: "Добавить аккаунт" }));
    await screen.findByRole("heading", { name: "Новый аккаунт" });
    fireEvent.click(screen.getByRole("radio", { name: "Kimi" }));
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.change(screen.getByLabelText("Имя аккаунта"), { target: { value: "work-2" } });
    fireEvent.change(screen.getByLabelText("Токен"), { target: { value: "sk-kimi-" + "x".repeat(40) } });
    fireEvent.click(within(screen.getByRole("heading", { name: "Новый аккаунт" }).closest("section") as HTMLElement).getByRole("button", { name: "Добавить аккаунт" }));
    await waitFor(() => expect(called(spy, keysSet)[0]).toEqual({ name: "kimi/work-2", protocol: "kimi", value: "sk-kimi-" + "x".repeat(40) }));
    await waitFor(() => expect(labelled("Kimi work-2: заменить токен")).toBeTruthy());
    expect(res("kimi/work-2").querySelector(".rs-word")!.textContent).toBe("Месяц");
  });

  it("20 · «Обновить лимиты» — служба ключей получает вопрос «заново», экран перечитывает числа; машину страница не выбирает", async () => {
    // источник: слово пользователя 16 нояб. — «нужна кнопка рефреша лимитов: я использовал ресет лимитов, а панель его не схватила»
    page();
    await drawn();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(screen.getByRole("button", { name: "Обновить лимиты" }));
    await waitFor(() => expect(called(spy, keysList)).toHaveLength(1));
    expect(called(spy, keysFresh)).toEqual([{}]);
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
    const spy = stub("log.query", (input) => ({ lines: [{ t: Date.now() - 60_000, machine: "laptop", part: "host", level: "info", msg: "account.moved", callsign: "docs@laptop", account: "ops@example.com", kind: "moved", why: "docs: work → ops · неделя work выбрана" }].filter((l) => l.msg.startsWith(input.msg ?? "")), more: false }));
    page(<Accounts part="history" />);
    const feed = await waitFor(() => { const el = document.querySelector('[data-card="moves"]'); expect(el).toBeTruthy(); return el as HTMLElement; });
    expect(within(feed).getByText("docs: work → ops · неделя work выбрана")).toBeTruthy();
    expect(within(feed).getByText("laptop")).toBeTruthy();
    expect(spy.mock.calls.filter((c) => (c[0] as { name: string }).name === "log.query").map((c) => c[1])).toEqual([{ msg: "account.", limit: 200 }]);
    // журнал флота лентой переходов не читается: история аккаунтов — одна, в ClickHouse
    expect(spy.mock.calls.some((c) => c[0] === ledgerRead)).toBe(false);
  });

  it("22а · повтор одного события — одна строка с часом последнего и счётом: остальное он с экрана не вытесняет", async () => {
    // чьё: факт — дев-флот 23 дек.: 378 одинаковых отказов каталога из 400 строк за час
    const at = Date.now(), dead = (n: number) => ({ t: at - n * 10_000, machine: "", part: "services", level: "info", msg: "account.out", account: "claude/dead@example.com", why: "claude/dead@example.com: каталог — напрямую, ответ 403" });
    stub("log.query", () => ({ lines: [dead(1), dead(2), { t: at - 25_000, machine: "laptop", part: "host", level: "info", msg: "account.moved", why: "docs: work → ops" }, dead(3)], cut: false }));
    page(<Accounts part="history" />);
    await waitFor(() => expect(document.querySelectorAll('[data-card="moves"] .move')).toHaveLength(2));
    expect([...document.querySelectorAll('[data-card="moves"] .move')].map((x) => x.textContent)).toEqual([expect.stringMatching(/ответ 4033 раза$/), expect.stringContaining("docs: work → opslaptop")]);
  });

  // чьё: решение code-front 23 дек. (w862) — имя ресурса одно на всех экранах; удачный обмен токена человеку не событие, отказ — событие
  it("22в · имена ресурсов — как на «Ресурсах», у удалённого тоже без ключа; удачного обмена токена нет, отказ есть", async () => {
    const at = Date.now(), row = (n: number, x: object) => ({ t: at - n * 60_000, machine: "", part: "services", level: "info", ...x });
    const swap = (n: number, status: number) => row(n, { msg: "account.out", account: G, kind: "exchange", why: `${G}: обмен токена — напрямую, ответ ${status}`, via: "direct", status });
    stub("log.query", () => ({ cut: false, lines: [
      swap(1, 200), swap(2, 400), row(3, { msg: "account.moved", callsign: "docs@laptop", account: GPT, why: `docs@laptop: ${E("yuri")} → ${GPT} · сменилась модель` }),
      row(4, { msg: "account.limits", account: GPT, why: "yuri: неделя GPT 58 %" }), row(5, { msg: "account.closed", account: "claude/gone@example.com", why: "claude/gone@example.com: неделя — закрыто" }),
      row(6, { msg: "account.use", account: E("work"), kind: "first", why: `work · обычные: первым · ~${E("yuri")}` }),
      row(7, { msg: "account.use", account: E("work"), kind: "plan", why: "work: 10x · оплачено до 2027-01-08 18:33 UTC" }),
    ] }));
    page(<Accounts part="history" />);
    await waitFor(() => expect([...document.querySelectorAll('[data-card="moves"] .move .grow')].map((x) => x.textContent)).toEqual([
      "yuri.g: обмен токена — напрямую, ответ 400", "docs@laptop: yuri → yuri · сменилась модель", "yuri: неделя GPT 58 %", "gone: неделя — закрыто", `work · обычные: первым · ~${E("yuri")}`,
      // чьё: pmx6r0757-w1194 — служба пишет час по UTC, человек читает свой
      `work: 10x · оплачено до ${new Date(Date.UTC(2027, 0, 8, 18, 33)).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })} ${new Date(Date.UTC(2027, 0, 8, 18, 33)).toTimeString().slice(0, 5)}`,
    ]));
    // у имени, общего двум видам, — значок провайдера; у остальных имён его нет
    expect([...document.querySelectorAll('[data-card="moves"] .move .grow')].map((x) => [...x.querySelectorAll(".rs-kindicon")].map((k) => k.getAttribute("aria-label")))).toEqual([[], ["Claude", "ChatGPT"], ["ChatGPT"], [], [], []]);
  });

  it("22б · история не прочиталась — сказано почему, а не пустая рамка; событий нет — так и сказано", async () => {
    // чьё: факт — дев-флот 23 дек.: пока база отвечала, экран был пустой рамкой; отказ выглядел бы так же
    stub("log.query", () => { throw new CallError("analytics_unavailable", "ClickHouse не ответил"); });
    page(<Accounts part="history" />);
    expect(await screen.findByRole("button", { name: "Повторить" })).toBeTruthy();
    cleanup();
    vi.restoreAllMocks();
    stub("log.query", () => ({ lines: [], cut: false }));
    page(<Accounts part="history" />);
    expect(await screen.findByText("Событий нет")).toBeTruthy();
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


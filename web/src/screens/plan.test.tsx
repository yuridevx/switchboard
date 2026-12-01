/// <reference types="node" />
// Сценарии плана тестов страницы — экраны: аккаунты Claude и провайдеры, «Новая сессия», ClickHouse, нажатие на уведомление.
import { analyticsState, channelOf, CLAUDE, keysList, keysOrder, keysRoute, keysSet, ledgerRead, logQuery, profileList, sessionOpen, strategyGet, strategySet, type Account, type Channel, type ChannelMode, type KeyRow } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { NewForm } from "../shell/NewSession.tsx";
import { Steps } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { Accounts } from "./fleet/Accounts.tsx";
import { Fleet } from "./Fleet.tsx";
import { Analytics } from "./Observe.tsx";
import { worker } from "./sw-harness.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
const At = () => { const l = useLocation(); return <output data-testid="at">{l.pathname}</output>; };
// Mantine в режиме тестов (его штатный способ): без переходов; выпадающий список не прячется оттого, что в DOM без раскладки опорная кнопка «не видна»
function page(ui: ReactNode, at = "/", path = "*") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider env="test"><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><At /><Steps /><Routes><Route path={path} element={ui} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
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
const opened = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((c) => c[0] === sessionOpen).map((c) => c[1] as any);

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  // первый кадр мока: waitFor двигает часы теста, пока он не придёт
  await waitFor(() => new Promise<void>((done) => {
    const link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), link.close(), done()) });
  }));
  localStorage.clear();
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), mock.stop()));

describe("аккаунты Claude", () => {
  /** Строки аккаунтов сверху вниз; строка по почте; рычаг канала по короткому имени. */
  const rows = () => [...document.querySelectorAll<HTMLElement>(".cp-row[data-account]")];
  const row = (name: string) => document.querySelector<HTMLElement>(`.cp-row[data-account="${name}"]`)!;
  const lever = (short: string, ch: Channel) => document.querySelector<HTMLElement>(`[data-channel="${short}/${ch}"]`)!;
  const labelled = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  const checked = (el: HTMLElement) => within(el).getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.getAttribute("aria-label") ?? r.textContent);
  const WORD: Record<ChannelMode, string> = { off: "Выключен", auto: "По счёту", first: "Первым" };
  /** числа машины пришли: строка негодного токена отмечена */
  const counted = () => waitFor(() => expect(document.querySelector(".cp-row.bad")).toBeTruthy());
  /** аккаунты секции сверху вниз: plan — «В плане», accounts — остальные */
  const inSection = (s: "plan" | "accounts") => [...document.querySelectorAll<HTMLElement>(`[data-section="${s}"] .cp-row[data-account]`)].map((r) => r.dataset.account!);
  const head = (s: "plan" | "accounts") => document.querySelector(`[data-section="${s}"] .cp-head b`)?.textContent;
  /** плашка проекта: «план» или короткое имя аккаунта; отмеченные плашки проекта — их надписи */
  const chip = (project: string, short: string) => document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${project} · ${short}"]`)!;
  const on = (project: string) => [...document.querySelectorAll<HTMLElement>(`[role="switch"][aria-label^="${project} · "]`)].filter((x) => x.getAttribute("aria-checked") === "true").map((x) => x.textContent);

  it("1 · один аккаунт на двух машинах — одна строка; очередей, входов по ссылке и коду на экране нет", async () => {
    // источник: слово пользователя 15 нояб. — «убрать слоты и всё сделать через прокси»; «систему аккаунтов и страницу переделать полностью»
    page(<Accounts part="claude" />);
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    const names = rows().map((el) => el.getAttribute("data-account"));
    expect(names.filter((n) => n === "yuri@example.com")).toHaveLength(1);
    expect(new Set(names)).toEqual(new Set((await waitFor(() => apiModule.api.call(keysList, {}))).keys.filter((k) => k.protocol === CLAUDE).map((k) => k.name)));
    expect(screen.queryByRole("button", { name: "+ очередь" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Получить ссылку входа|Войти/ })).toBeNull();
  });

  it("2а · новый аккаунт — почта и токен одной страницей шага: уходит ключом флота с протоколом claude", async () => {
    // источник: дизайн «Аккаунты и модели» — аккаунт заводится один раз на флот годовым токеном; шаг страницей — «против попапов»
    page(<Accounts part="claude" />);
    fireEvent.click(await screen.findByRole("button", { name: "Добавить аккаунт" }));
    await screen.findByRole("heading", { name: "Новый аккаунт Claude" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.change(screen.getByLabelText("Почта аккаунта"), { target: { value: "New@Example.com" } });
    fireEvent.change(screen.getByLabelText("Токен"), { target: { value: "sk-ant-oat01-" + "x".repeat(40) } });
    const step = screen.getByRole("heading", { name: "Новый аккаунт Claude" }).closest("section") as HTMLElement;
    fireEvent.click(within(step).getByRole("button", { name: "Добавить аккаунт" }));
    await waitFor(() => expect(called(spy, keysSet)).toHaveLength(1));
    expect(called(spy, keysSet)[0]).toMatchObject({ name: "new@example.com", protocol: CLAUDE });
    await waitFor(() => expect(document.querySelector('[data-account="new@example.com"]')).toBeTruthy());
  });

  it("2б · эталон: сессия перешла на другой аккаунт — в истории строка с причиной и аккаунтами, прочитанная из log.query", async () => {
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

  it("2в · «Обновить лимиты» — одна машина спрашивает Claude заново обо всех аккаунтах, экран перечитывает числа", async () => {
    // источник: слово пользователя 16 нояб. — «нужна кнопка рефреша лимитов: я использовал ресет лимитов, а панель его не схватила»
    page(<Accounts part="claude" />);
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    const spy = vi.spyOn(apiModule.api, "call");
    const asked = () => spy.mock.calls.filter((c) => (c[0] as { name: string }).name === "account.list").map((c) => c[1] as { to: string; fresh?: boolean });
    fireEvent.click(screen.getByRole("button", { name: "Обновить лимиты" }));
    // сначала вопрос «заново», после ответа — обычное чтение чисел; машина одна и та же
    await waitFor(() => expect(asked().length).toBe(2));
    expect(asked()[0]!.fresh).toBe(true);
    expect(asked()[1]!.fresh).toBeUndefined();
    expect(new Set(asked().map((a) => a.to)).size).toBe(1);
  });

  it("2г · строка на каждый аккаунт флота; у годного — два рычага каналов по три режима, отмечен режим из ключа; негодный токен — без рычагов и последний", async () => {
    // источник: слово пользователя 30 нояб. — два канала у аккаунта (Fable и обычные модели), у канала режим; слово пользователя 1 дек. — двадцать аккаунтов на одном экране
    const keys = (await waitFor(() => apiModule.api.call(keysList, {}))).keys.filter((k) => k.protocol === CLAUDE);
    expect(keys).toHaveLength(20);
    page(<Accounts part="claude" />);
    await counted();
    expect(rows().map((r) => r.dataset.account).sort()).toEqual(keys.map((k) => k.name).sort());
    expect(rows().at(-1)!.dataset.account).toBe("team@example.com");
    for (const r of rows()) {
      const name = r.dataset.account!, short = name.split("@")[0]!;
      const levers = [...r.querySelectorAll<HTMLElement>("[data-channel]")];
      if (name === "team@example.com") {
        expect(levers).toHaveLength(0);
        expect(within(r).queryByRole("radiogroup")).toBeNull();
        continue;
      }
      expect(levers.map((l) => l.dataset.channel)).toEqual([`${short}/fable`, `${short}/other`]);
      const k = keys.find((x) => x.name === name)!;
      for (const l of levers) {
        const ch = l.dataset.channel!.split("/")[1] as Channel;
        expect(within(l).getAllByRole("radio").map((x) => x.getAttribute("aria-label"))).toEqual(["Выключен", "По счёту", "Первым"]);
        expect(checked(l)).toEqual([WORD[k.channels?.[ch]?.mode ?? "auto"]]);
      }
    }
  });

  it("2д · нажатие режима шлёт keys.set только названного канала; после ответа рычаг показывает новый режим; отмеченный режим запроса не шлёт", async () => {
    // источник: слово пользователя 30 нояб. — режим у каждого канала аккаунта свой
    page(<Accounts part="claude" />);
    await waitFor(() => expect(lever("work", "other")).toBeTruthy());
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(within(lever("work", "other")).getByRole("radio", { name: "Первым" }));
    await waitFor(() => expect(lever("work", "other").dataset.mode).toBe("first"));
    expect(called(spy, keysSet)).toEqual([{ name: "work@example.com", protocol: CLAUDE, channels: { other: { mode: "first" } } }]);
    expect(checked(lever("work", "other"))).toEqual(["Первым"]);
    expect(lever("work", "fable").dataset.mode).toBe("auto");
    fireEvent.click(within(lever("work", "other")).getByRole("radio", { name: "Первым" }));
    expect(called(spy, keysSet)).toHaveLength(1);
  });

  it("2е · выключение канала на моке флота: сессии канала уходят с аккаунта, сессии другого канала остаются; в истории — кто и как повернул", async () => {
    // источник: слово пользователя 30 нояб. — каналы аккаунта; договор: выключенный канал сессии не берут, идущий вызов машина обрывает
    const name = "yuri@example.com";
    // yuri в плане подписок: режимы его каналов всё равно ставит человек
    const live = (ch: Channel) => Object.values(mock.state.sessions).filter((s) => s.account === name && s.spec.key === CLAUDE && s.state !== "stopped" && s.state !== "failed" && channelOf(s.spec.model) === ch).map((s) => s.callsign);
    const other = live("other"), fable = live("fable");
    expect(other.length).toBeGreaterThan(0);
    expect(fable.length).toBeGreaterThan(0);
    await waitFor(() => apiModule.api.call(keysSet, { name, protocol: CLAUDE, channels: { other: { mode: "off" } } }));
    for (const c of other) expect(mock.state.sessions[c]!.account).not.toBe(name);
    for (const c of fable) expect(mock.state.sessions[c]!.account).toBe(name);
    const lines = () => waitFor(() => apiModule.api.call(logQuery, { msg: "account." })).then((r) => r.lines);
    const me = useFleet.getState().you!.person;
    const after = await lines();
    const turned = (ls: typeof after) => ls.filter((l) => l.msg === "account.use" && l.account === name);
    expect(turned(after)).toEqual([expect.objectContaining({ kind: "off", text: expect.stringContaining(me) })]);
    // переход называет сессию, новый аккаунт и причину — у каждой сессии канала, которой нашёлся другой аккаунт её машины
    const moved = after.filter((l) => l.msg === "account.moved" && /аккаунт закрыт/.test(l.text ?? ""));
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.map((l) => l.session).sort()).toEqual(other.filter((c) => mock.state.sessions[c]!.account).sort());
    for (const l of moved) expect(l.account).toBe(mock.state.sessions[l.session!]!.account);
    // обратно «по счёту»: строка о повороте, сессии Fable по-прежнему на аккаунте
    await waitFor(() => apiModule.api.call(keysSet, { name, protocol: CLAUDE, channels: { other: { mode: "auto" } } }));
    expect(turned(await lines()).map((l) => l.kind).sort()).toEqual(["auto", "off"]);
    for (const c of fable) expect(mock.state.sessions[c]!.account).toBe(name);
  });

  it("2ж · порядок строк в каждой секции — порядок ответа машины account.list; негодный токен — в конце", async () => {
    // источник: слово пользователя 30 нояб. — сверху вниз в порядке траты; порядок считает машина, страница его только рисует
    let sent: string[] = [];
    remap("account.list", (r: { accounts: Account[] }) => {
      const accounts = [...r.accounts].reverse();
      sent = accounts.map((a) => a.name);
      return { accounts };
    });
    const led = new Set((await waitFor(() => apiModule.api.call(keysList, {}))).keys.filter((k) => k.strategy).map((k) => k.name));
    page(<Accounts part="claude" />);
    await counted();
    expect(sent).toHaveLength(20);
    expect(led.size).toBeGreaterThan(0);
    expect(inSection("plan")).toEqual(sent.filter((n) => led.has(n)));
    expect(inSection("accounts")).toEqual([...sent.filter((n) => !led.has(n) && n !== "team@example.com"), "team@example.com"]);
  });

  it("2з · «все сюда» шлёт keys.set с pull только названного канала; у выключенного канала кнопка недоступна", async () => {
    // источник: слово пользователя 30 нояб. — «все сюда»: сессии канала всего флота переходят на этот аккаунт сразу
    remap("keys.list", (r: { keys: KeyRow[] }) => ({ ...r, keys: r.keys.map((k) => (k.name === "ops@example.com" ? { ...k, channels: { fable: { mode: "off" }, other: { mode: "auto" } } } : k)) }));
    page(<Accounts part="claude" />);
    await waitFor(() => expect(lever("ops", "fable")?.dataset.mode).toBe("off"));
    expect(labelled("ops · Fable: все сюда").disabled).toBe(true);
    expect(labelled("ops · Обычные модели: все сюда").disabled).toBe(false);
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(labelled("work · Обычные модели: все сюда"));
    await waitFor(() => expect(called(spy, keysSet)).toEqual([{ name: "work@example.com", protocol: CLAUDE, channels: { other: { pull: true } } }]));
  });

  it("2и · «выше» у аккаунта вне плана шлёт keys.order: строка встаёт над соседом, у строк секции номера; «Авто» отдаёт порядок машине — keys.order с null", async () => {
    // источник: слово пользователя 30 нояб. — порядок траты: считает машина или задан руками
    // порядок всех аккаунтов — как ответила машина; негодный токен — в конце
    let sent: string[] = [];
    remap("account.list", (r: { accounts: Account[] }) => ((sent = r.accounts.map((a) => a.name)), r));
    page(<Accounts part="claude" />);
    await counted();
    const all = [...sent.filter((n) => n !== "team@example.com"), "team@example.com"];
    const before = inSection("accounts");
    // порядок считает машина: номеров у строк нет
    expect(document.querySelector(".cp-row .up b")).toBeNull();
    const spy = vi.spyOn(apiModule.api, "call");
    const [a, b] = [before[1]!, before[2]!];
    fireEvent.click(labelled(`${b.split("@")[0]}: выше`));
    const want = all.filter((n) => n !== b);
    want.splice(want.indexOf(a), 0, b);
    await waitFor(() => expect(called(spy, keysOrder)).toEqual([{ names: want }]));
    const own = want.filter((n) => before.includes(n));
    await waitFor(() => expect(inSection("accounts")).toEqual(own));
    await waitFor(() => expect(rows().filter((r) => r.dataset.pool === "own").map((r) => r.querySelector(".up b")?.textContent)).toEqual(own.map((_, i) => String(i + 1))));
    // у аккаунтов в плане места в порядке нет: кнопки «выше» нет
    expect(document.querySelector('[data-section="plan"] .cp-row .up')).toBeNull();
    const order = labelled("Порядок траты") as HTMLElement;
    expect(checked(order)).toEqual(["Ручной"]);
    fireEvent.click(within(order).getByRole("radio", { name: "Авто" }));
    await waitFor(() => expect(called(spy, keysOrder).at(-1)).toEqual({ names: null }));
    await waitFor(() => expect(document.querySelector(".cp-row .up b")).toBeNull());
  });

  it("2к · плашка аккаунта вне плана шлёт keys.route со списком аккаунтов проекта; подключённый в моке проект — тёмной плашкой; плашек аккаунтов в плане нет", async () => {
    // источник: слово пользователя 30 нояб. — проект подключается к аккаунтам; ни одной тёмной плашки — берёт любой
    page(<Accounts part="claude" />);
    await waitFor(() => expect(on("Исследования")).toEqual(["work"]));
    expect(on("Сайт")).toEqual([]);
    // аккаунт в плане отдельной плашкой не подключить: проект берёт весь план плашкой «План»
    expect(chip("Исследования", "yuri")).toBeNull();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(chip("Исследования", "sup"));
    await waitFor(() => expect(called(spy, keysRoute)).toEqual([{ project: "research", accounts: ["work@example.com", "sup@example.com"] }]));
    await waitFor(() => expect(on("Исследования").sort()).toEqual(["sup", "work"]));
    fireEvent.click(chip("Исследования", "work"));
    await waitFor(() => expect(called(spy, keysRoute)[1]).toEqual({ project: "research", accounts: ["sup@example.com"] }));
    fireEvent.click(chip("Сайт", "crm"));
    await waitFor(() => expect(called(spy, keysRoute)[2]).toEqual({ project: "site", accounts: ["crm@example.com"] }));
    await waitFor(() => expect(on("Сайт")).toEqual(["crm"]));
  });

  it("2п · аккаунты в плане — секцией «В плане», остальные — «Вне плана»; в плане никого — секция одна, «Claude»", async () => {
    // источник: слово пользователя 1 дек. — «отдельно вести аккаунты на плане и аккаунты без них»
    const keys = (await waitFor(() => apiModule.api.call(keysList, {}))).keys.filter((k) => k.protocol === CLAUDE);
    const led = keys.filter((k) => k.strategy).map((k) => k.name).sort();
    expect(led.length).toBeGreaterThan(0);
    page(<Accounts part="claude" />);
    await counted();
    expect(head("plan")).toBe("В плане");
    expect(head("accounts")).toBe("Вне плана");
    expect([...inSection("plan")].sort()).toEqual(led);
    expect([...inSection("accounts")].sort()).toEqual(keys.map((k) => k.name).filter((n) => !led.includes(n)).sort());
    for (const r of rows()) expect(r.dataset.pool).toBe(led.includes(r.dataset.account!) ? "plan" : "own");
    cleanup();
    // мок без плана: каждый аккаунт плана выведен из него
    const plan = (await waitFor(() => apiModule.api.call(strategyGet, {}))).accounts.filter((p) => p.on);
    expect(plan.map((p) => p.account).sort()).toEqual(led);
    for (const p of plan) await waitFor(() => apiModule.api.call(strategySet, { account: p.account, on: false }));
    page(<Accounts part="claude" />);
    await counted();
    expect(document.querySelector('[data-section="plan"]')).toBeNull();
    expect(head("accounts")).toBe("Claude");
    expect(inSection("accounts")).toHaveLength(20);
    expect(document.querySelector('.cp-row[data-pool="plan"]')).toBeNull();
  });

  it("2р · у аккаунта в плане кнопки «выше» нет; «все сюда» доступна и шлёт keys.set с pull", async () => {
    // источник: решение дизайна «План ведёт аккаунты» — место в ручном порядке только у аккаунтов вне плана, «все сюда» — человеку
    const k = (await waitFor(() => apiModule.api.call(keysList, {}))).keys.find((x) => x.name === "night@example.com")!;
    expect(k.strategy).toBeTruthy();
    page(<Accounts part="claude" />);
    await counted();
    expect(row("night@example.com").dataset.pool).toBe("plan");
    for (const ch of ["fable", "other"] as const) expect(labelled(`night · ${ch === "fable" ? "Fable" : "Обычные модели"}: все сюда`).disabled).toBe(false);
    expect(document.querySelector('[aria-label="night: выше"]')).toBeNull();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(labelled("night · Обычные модели: все сюда"));
    await waitFor(() => expect(called(spy, keysSet)).toEqual([{ name: "night@example.com", protocol: CLAUDE, channels: { other: { pull: true } } }]));
  });

  it("2т · рычаг канала — три режима, «Выжечь» нет; у аккаунта в плане рычаг доступен: нажатие «Первым» шлёт keys.set и ставит режим", async () => {
    // источник: слово пользователя 1 дек. — «делай» по дизайну «Давление аккаунта»
    const k = (await waitFor(() => apiModule.api.call(keysList, {}))).keys.find((x) => x.name === "night@example.com")!;
    expect(k.strategy).toBeTruthy();
    page(<Accounts part="claude" />);
    await counted();
    expect(row("night@example.com").dataset.pool).toBe("plan");
    for (const ch of ["fable", "other"] as const) {
      const l = lever("night", ch);
      expect(within(l).getAllByRole("radio").map((x) => x.getAttribute("aria-label"))).toEqual(["Выключен", "По счёту", "Первым"]);
      expect(within(l).getAllByRole("radio").every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
      expect(checked(l)).toEqual(["По счёту"]);
    }
    expect(screen.queryByRole("radio", { name: "Выжечь" })).toBeNull();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(within(lever("night", "other")).getByRole("radio", { name: "Первым" }));
    await waitFor(() => expect(lever("night", "other").dataset.mode).toBe("first"));
    expect(called(spy, keysSet)).toEqual([{ name: "night@example.com", protocol: CLAUDE, channels: { other: { mode: "first" } } }]);
    expect(checked(lever("night", "other"))).toEqual(["Первым"]);
    expect(lever("night", "fable").dataset.mode).toBe("auto");
    // аккаунт по-прежнему в плане
    expect(row("night@example.com").dataset.pool).toBe("plan");
  });

  it("2с · проект: «План» подключает проект к плану целиком и снимает плашки аккаунтов; аккаунт вне плана снимает «План»; повторное «План» — пустое подключение", async () => {
    // источник: слово пользователя 1 дек. — «проект надо подключать или к плану в целом, или к внеплановым аккаунтам»
    page(<Accounts part="claude" />);
    await waitFor(() => expect(chip("Сайт", "план")).toBeTruthy());
    const plan = chip("Сайт", "план");
    // «План» — первая плашка проекта
    expect(document.querySelector('[data-project="site"] [role="switch"]')).toBe(plan);
    expect(plan.getAttribute("aria-checked")).toBe("false");
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(plan);
    await waitFor(() => expect(called(spy, keysRoute)).toEqual([{ project: "site", accounts: [], strategy: true }]));
    await waitFor(() => expect(chip("Сайт", "план").getAttribute("aria-checked")).toBe("true"));
    expect(on("Сайт")).toEqual(["План"]);
    fireEvent.click(chip("Сайт", "crm"));
    await waitFor(() => expect(called(spy, keysRoute)[1]).toEqual({ project: "site", accounts: ["crm@example.com"] }));
    await waitFor(() => expect(on("Сайт")).toEqual(["crm"]));
    fireEvent.click(chip("Сайт", "план"));
    await waitFor(() => expect(called(spy, keysRoute)[2]).toEqual({ project: "site", accounts: [], strategy: true }));
    await waitFor(() => expect(on("Сайт")).toEqual(["План"]));
    fireEvent.click(chip("Сайт", "план"));
    await waitFor(() => expect(called(spy, keysRoute)[3]).toEqual({ project: "site", accounts: [] }));
    await waitFor(() => expect(on("Сайт")).toEqual([]));
  });

  it("2л · недобирающий аккаунт (потрачено меньше черты темпа) — недобор на полосе до черты; идущий по темпу — без недобора; оценочного «%/ч» на экране нет", async () => {
    // источник: слово пользователя 1 дек. — темп чертой на полосе окна; без оценочных чисел
    let used: Record<string, number> = {};
    remap("account.list", (r: { accounts: Account[] }) => {
      used = Object.fromEntries(r.accounts.map((a) => [a.name, a.limits.find((l) => l.name === "seven_day")?.used ?? 0]));
      // черта темпа: у yuri — выше потраченного, у work — ниже (проверено ниже по числам мока)
      return { accounts: r.accounts.map((a) => (a.name === "yuri@example.com" ? { ...a, pace: 0.75 } : a.name === "work@example.com" ? { ...a, pace: 0.5 } : a)) };
    });
    page(<Accounts part="claude" />);
    const bar = (name: string) => [...(row(name)?.children ?? [])].find((e) => e.classList.contains("wbar")) as HTMLElement | undefined;
    await waitFor(() => expect(bar("yuri@example.com")?.hasAttribute("data-behind")).toBe(true));
    const yuri = bar("yuri@example.com")!, work = bar("work@example.com")!;
    expect(yuri.querySelector(".lag")).toBeTruthy();
    expect(used["yuri@example.com"]).toBeLessThan(0.74);
    expect(used["work@example.com"]).toBeGreaterThanOrEqual(0.5);
    expect(yuri.querySelector<HTMLElement>(".pace")!.style.left).toBe("75%");
    expect(work.hasAttribute("data-behind")).toBe(false);
    expect(work.querySelector(".lag")).toBeNull();
    expect(work.querySelector<HTMLElement>(".pace")!.style.left).toBe("50%");
    expect(document.body.textContent).not.toContain("%/ч");
  });

  it("2м · пятичасовое окно — полосой только у аккаунта, у которого оно пришло; выбранное помечено и называет время до сброса", async () => {
    // источник: слово пользователя 1 дек. — пятичасовое окно есть не у всех аккаунтов
    const reset = Date.now() + 100 * 60_000;
    let five: string[] = [];
    remap("account.list", (r: { accounts: Account[] }) => {
      five = r.accounts.filter((a) => a.limits.some((l) => l.name === "five_hour")).map((a) => a.name).sort();
      // у night окно открыто и сбросится через 2 ч 10 мин
      return { accounts: r.accounts.map((a) => (a.name === "yuri@example.com" ? { ...a, limits: a.limits.map((l) => (l.name === "five_hour" ? { ...l, used: 1, resets: reset } : l)) } : a.name === "night@example.com" ? { ...a, limits: a.limits.map((l) => (l.name === "five_hour" ? { ...l, resets: reset + 30 * 60_000 } : l)) } : a)) };
    });
    page(<Accounts part="claude" />);
    const cell = (name: string) => row(name)?.querySelector<HTMLElement>("[data-five]");
    await waitFor(() => expect(cell("yuri@example.com")?.dataset.five).toBe("full"));
    expect(five).toEqual(["anya@example.com", "night@example.com", "ops@example.com", "yuri@example.com"]);
    expect(rows().filter((r) => r.querySelector("[data-five] .wbar")).map((r) => r.dataset.account).sort()).toEqual(five);
    for (const r of rows()) if (!five.includes(r.dataset.account!) && r.querySelector("[data-five]")) expect(r.querySelector("[data-five]")!.getAttribute("data-five")).toBe("none");
    // слово пользователя 1 дек.: «не хватает, через сколько 5 часов ресетнется» — время до сброса стоит и у открытого окна, и у выбранного
    const left = (name: string) => cell(name)!.querySelector("[data-five-left]")?.textContent;
    expect(cell("yuri@example.com")!.querySelector("b")!.textContent).toBe("100");
    expect(left("yuri@example.com")).toBe("1ч 40м");
    expect(cell("night@example.com")!.dataset.five).toBe("open");
    expect(cell("night@example.com")!.querySelector("b")!.textContent).toBe("62");
    expect(left("night@example.com")).toBe("2ч 10м");
  });

  it("2н · не админу рычаги, «все сюда», «выше», порядок и плашки проектов недоступны; добавить аккаунт нельзя", async () => {
    // источник: договор — keys.set, keys.order и keys.route только админу флота
    page(<Accounts part="claude" />);
    await waitFor(() => expect(document.querySelector('[role="switch"]')).toBeTruthy());
    act(() => useFleet.setState((s) => ({ you: { ...s.you!, admin: false } })));
    const controls = [...document.querySelectorAll<HTMLButtonElement>('.cp-row [role="radio"], .cp-row button.pull, .cp-row button.up, [role="switch"], [aria-label="Порядок траты"] [role="radio"]')];
    expect(controls.length).toBeGreaterThan(19 * 2 * 4);
    for (const b of controls) expect(b.disabled).toBe(true);
    expect(document.querySelector('[aria-label="Добавить аккаунт"]')).toBeNull();
  });

  it("2о · вкладка «История» — строки истории аккаунтов; на «Claude» их нет; «Провайдеры» — ключи провайдеров без экрана Claude", async () => {
    // источник: принятый дизайн «План ведёт аккаунты» — экраны Claude, Провайдеры и История вместо одного «Аккаунты»
    page(<Fleet />, "/fleet/history", "/fleet/:tab");
    await waitFor(() => expect(document.querySelectorAll('[data-card="moves"] .move').length).toBeGreaterThan(0));
    expect(document.querySelector('[data-card="claude"]')).toBeNull();
    expect(document.querySelector("[data-provider]")).toBeNull();
    cleanup();
    page(<Fleet />, "/fleet/claude", "/fleet/:tab");
    await counted();
    expect(document.querySelector('[data-card="moves"]')).toBeNull();
    expect(document.querySelector("[data-provider]")).toBeNull();
    cleanup();
    page(<Fleet />, "/fleet/providers", "/fleet/:tab");
    await waitFor(() => expect(document.querySelector('[data-provider="orca"]')).toBeTruthy());
    expect(document.querySelector('[data-card="claude"]')).toBeNull();
    expect(document.querySelector(".cp-row")).toBeNull();
    expect(document.querySelector('[data-card="moves"]')).toBeNull();
  });
});

describe("новая сессия", () => {
  const AT = "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site");

  it("3 · имя и Enter — сессия открыта с этим именем, страница уходит в её разговор", async () => {
    // источник: слово пользователя «имя самое важное и 1 поле»
    page(<NewForm />, AT);
    const spy = vi.spyOn(apiModule.api, "call");
    const name = screen.getByLabelText("Имя");
    await waitFor(() => expect((screen.getByRole("button", { name: /Открыть сессию|Продолжить|Открыть и отправить/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(name, { target: { value: "menu-fix" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/menu-fix@laptop"));
    // модель — как у последней сессии этой машины: провайдер и точное имя стоят в документе
    expect(opened(spy)).toMatchObject([{ to: "@laptop", spec: { name: "menu-fix", cwd: "~/projects/site", key: CLAUDE } }]);
    expect(opened(spy)[0].spec.model).toMatch(/^claude-/);
    expect(mock.state.sessions["menu-fix@laptop"]).toBeTruthy();
  });

  it("4 · кусочки показывают, что ставят; кусочка, которого на машине нет, в документе новой сессии не будет", async () => {
    // источник: слово пользователя «видеть пре выбранные поля»; находка «base: такой папки нет в клонах»
    const real = (await waitFor(() => apiModule.api.call(profileList, { to: "@laptop" }))).pieces;
    const neighbour = mock.state.sessions["site@laptop"]!.spec.pieces ?? [];
    expect(neighbour.length).toBeGreaterThan(1);
    const gone = neighbour.at(-1)!;
    const spy = stub("profile.list", () => ({ pieces: real.filter((p) => p.id !== gone) }));
    page(<NewForm />, AT);
    await waitFor(() => expect(document.querySelector('[aria-label="Что ставят кусочки"]')?.textContent?.length ?? 0).toBeGreaterThan(0));
    // модель новой сессии встаёт, когда ответил каталог: до этого открыть нельзя
    await waitFor(() => expect((screen.getByRole("button", { name: "Открыть сессию" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Открыть сессию" }));
    await waitFor(() => expect(opened(spy)).toHaveLength(1));
    expect(opened(spy)[0].spec.pieces).toEqual(neighbour.filter((id) => id !== gone));
  });

  it("5 · разговор, который держит живая сессия, продолжается только копией: «Копией» включена и не снимается", async () => {
    // источник: дизайн «Откат и ведомый», находка критика принята
    page(<NewForm />, AT);
    const spy = vi.spyOn(apiModule.api, "call");
    const list = await screen.findByRole("listbox", { name: "Разговоры папки" });
    const held = within(list).getAllByRole("option").find((o) => /занят/.test(o.textContent ?? ""))!;
    // модель новой сессии встаёт, когда ответил каталог: до этого открыть нельзя
    await waitFor(() => expect((screen.getByRole("button", { name: /Открыть сессию|Продолжить/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(held.textContent).toContain("копией");
    fireEvent.click(held);
    const copy = screen.getByLabelText("Копией") as HTMLInputElement;
    expect(copy.checked).toBe(true);
    expect(copy.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "site-copy" } });
    fireEvent.click(screen.getByRole("button", { name: "Продолжить разговор" }));
    await waitFor(() => expect(opened(spy)).toHaveLength(1));
    expect(opened(spy)[0]).toMatchObject({ fork: true });
    expect(opened(spy)[0].resume).toBeTruthy();
  });

  it("6 · у флота нет ни аккаунта Claude, ни провайдера — открыть нельзя, причина словом", async () => {
    // источник: чьё: код
    stub("keys.list", () => ({ keys: [] }));
    page(<NewForm />, AT);
    // КРАСНЫЙ — ошибка продукта: вкладки «Флот → Аккаунты» больше нет (теперь «Claude» и «Провайдеры»), а причина ведёт туда (shell/NewSession.tsx)
    const why = (await screen.findByRole("alert")).textContent ?? "";
    expect(why).toMatch(/^У флота нет ни аккаунта Claude, ни провайдера: добавьте во «Флот → (Claude|Провайдеры)»/);
    expect((screen.getByRole("button", { name: /Открыть сессию/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("6а · модель новой сессии обязательна: документ называет провайдера и точную модель; поля «Аккаунт» в форме нет", async () => {
    // источник: слово пользователя 15 нояб. — «выбирать провайдера и модель из списка, а не создавать слот на каждую»; дизайн — аккаунт выбирает машина
    page(<NewForm />, AT);
    const spy = vi.spyOn(apiModule.api, "call");
    expect(screen.queryByLabelText(/Аккаунт|Очередь/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Модель/ }));
    const list = await screen.findByRole("listbox", { name: "Модели" });
    fireEvent.click(await waitFor(() => { const el = list.querySelector('[data-offer="orca/qwen-3.5-coder"] .mp-pick'); expect(el).toBeTruthy(); return el as HTMLElement; }));
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "coder" } });
    fireEvent.click(screen.getByRole("button", { name: "Открыть сессию" }));
    await waitFor(() => expect(opened(spy)).toHaveLength(1));
    expect(opened(spy)[0].spec).toMatchObject({ name: "coder", key: "orca", model: "qwen-3.5-coder" });
    expect("slot" in opened(spy)[0].spec).toBe(false);
  });

  it("7 · папки нет — кнопка «Создать папку и открыть», запрос уходит с mkdir", async () => {
    // источник: чьё: код
    page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/brand-new"));
    const spy = vi.spyOn(apiModule.api, "call");
    await waitFor(() => expect((screen.getByRole("button", { name: "Создать папку и открыть" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Создать папку и открыть" }));
    await waitFor(() => expect(opened(spy)).toHaveLength(1));
    expect(opened(spy)[0]).toMatchObject({ mkdir: true, spec: { cwd: "~/projects/brand-new" } });
  });
});

describe("ClickHouse в наблюдении", () => {
  it("8 · ClickHouse не подключён к флоту — «не подключён», долива и таблицы нет", async () => {
    // источник: чьё: код
    stub("analytics.state", () => ({ on: false, ok: false, machines: [] }));
    page(<Analytics />);
    expect(await screen.findByText("не подключён")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Долить пропущенное" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("9 · ClickHouse не принял строки — причины списком из журнала флота", async () => {
    // источник: слово пользователя «видеть состояние клик хауса и синк в него»
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def === ledgerRead && input.what === "analytics.failed"
      ? Promise.resolve({ more: false, events: [{ id: "e1", at: Date.now(), what: "analytics.failed", who: ".analytics", machine: "laptop", text: "ClickHouse ответил 503: down" }] })
      : real(def, input))) as never);
    page(<Analytics />);
    expect(await screen.findByText("ClickHouse не принял")).toBeTruthy();
    expect(screen.getByText("ClickHouse ответил 503: down")).toBeTruthy();
    void analyticsState;
  });
});

describe("нажатие на уведомление", () => {
  const note = { title: "site@laptop закончила", text: "Готово", callsign: "site@laptop", kind: "done" };
  // находка: оповещение о сбое пропадало — у оповещений был один тег, и соседнее заменяло его
  it("оповещения о разном стоят рядом, о том же — заменяют себя: тег несёт вид и предмет", async () => {
    const w = worker({});
    const push = (n: Record<string, unknown>) => w.fire("push", { data: { json: () => n } });
    await push({ title: "Host машины laptop: сбой", text: "упал", kind: "alert", subject: "host.failed/laptop" });
    await push({ title: "Машина server без связи", text: "5 мин", kind: "alert", subject: "machine.offline/server/1" });
    await push({ title: "Host машины laptop: сбой", text: "снова", kind: "alert", subject: "host.failed/laptop" });
    const tags = w.shown.map((x) => x.o.tag);
    expect(tags[0]).not.toBe(tags[1]);
    expect(tags[2]).toBe(tags[0]);
    // уведомления сессии — как были: сессия и вид
    await push(note);
    expect(w.shown.at(-1)!.o.tag).toBe("site@laptop:done");
  });
  it("10 · страница уже открыта — она выходит вперёд и переходит к сессии; новой вкладки нет", async () => {
    // источник: слово пользователя «при тапе на уведомление сразу открывать сессию»
    const said: unknown[] = [];
    let focused = 0;
    const win = { url: "https://fleet.example/#/fleet", focus: async () => void focused++, postMessage: (m: unknown) => void said.push(m) };
    const w = worker({}, [win]);
    await w.fire("notificationclick", { action: "", notification: { data: note, close() {} } });
    expect(focused).toBe(1);
    expect(said).toEqual([{ type: "open", hash: "/work/site@laptop" }]);
    expect(w.calls.filter((c) => c.url.startsWith("open:"))).toEqual([]);
  });

  it("11 · уведомление тревоги открывает «Наблюдение», прочее без сессии — «Работу»", async () => {
    // источник: чьё: код
    const w = worker({});
    for (const kind of ["alert", "fleet"]) await w.fire("notificationclick", { action: "", notification: { data: { title: "т", text: "т", kind }, close() {} } });
    expect(w.calls.map((c) => c.url)).toEqual(["open:/#/observe", "open:/#/work"]);
  });
});

/// <reference types="node" />
// Тесты экрана «Флот → План» на моке флота: все ресурсы одним списком, неделя с листанием и масштаб «5 недель», запрос плана с отрезком,
// полосы ресурса блоками окон тем же индикатором, заливка во времени окна и недобор до черты темпа службы, наведение и нажатие на блок,
// оплата Claude (оплачено до, кенсел, платёж с суммой из счёта — шаг «10x» плана), день продления у ChatGPT и Gemini, загрузка счёта любого вида.
// Источник свойств — дизайн «Ресурсы и план» (слова владельца 6 дек. 2026), если у теста не названо иное.
import { barsOf, CHATGPT, CLAUDE, GEMINI, isAccount, keysList, KINDS, resourceLabel, strategyBill, strategyGet, strategySet, WINDOWS, type KeyRow, type Limit, type PlanAccount } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pdfText } from "../lib/pdf.ts";
import { useFleet } from "../store/fleet.ts";
import { Accounts } from "./fleet/Accounts.tsx";
import { spanOf } from "./fleet/PlanPage.tsx";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

// pdf.js в DOM теста не гоняется: текст, вынутый из файла, задаёт тест
vi.mock("../lib/pdf.ts", () => ({ pdfText: vi.fn() }));
function page(part: "plan" | "accounts" = "plan") {
  reads.clear(); // каждая отрисовка страницы теста читает заново
  return render(<MantineProvider env="test"><Notifications /><QueryClientProvider client={reads}><MemoryRouter><Accounts part={part} /></MemoryRouter></QueryClientProvider></MantineProvider>);
}
const called = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
/** Подменить ответ одного запроса, взяв за основу настоящий ответ мока. */
function remap(names: Record<string, (real: any, input: any) => unknown>) {
  const real = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (names[def.name] ? real(def, input).then((r: unknown) => names[def.name](r, input)) : real(def, input))) as never);
}
/** Запрос флоту из теста: часы теста стоят — ответ мока дожидается внутри waitFor. */
const ask: typeof apiModule.api.call = ((def: never, input: never) => waitFor(() => apiModule.api.call(def, input)));

beforeEach(() => fleetUp());
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const HOUR = 60 * 60_000, DAY = 24 * HOUR;
const when = (ms: number) => new Date(ms).toLocaleString("ru", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const E = (n: string) => `${n}@example.com`;
const GPT = "chatgpt/yuri@example.com", G = E("yuri.g");
/** Имя на экране: почта, общая двум видам, — со словом вида (решение code-front 23 дек., w862). */
const label = (name: string) => resourceLabel(name) + ({ [E("yuri")]: " · Claude", [E("team")]: " · Claude", [GPT]: " · ChatGPT", "chatgpt/team@example.com": " · ChatGPT" }[name] ?? "");
const WEEK = WINDOWS.other.long, FABLE = WINDOWS.fable.cap!.name;
/** Вид ресурса в ответе плана виден по его полосам: окно Fable есть только у Claude. */
const isClaude = (p: PlanAccount) => p.lanes.some((l) => l.name === FABLE);
const CAL = '[data-card="calendar"]';
const calRows = () => [...document.querySelectorAll<HTMLElement>('[data-card="calendar"] .cal-row[data-account]')];
const cal = (name: string) => document.querySelector<HTMLElement>(`.cal-row[data-account="${name}"]`);
const blocks = (name: string, window?: string) => [...cal(name)!.querySelectorAll<HTMLElement>(`.gl-win${window ? `[data-span="${window}"]` : ""}`)];
const paidWord = (name: string) => cal(name)!.querySelector<HTMLElement>("[data-paid]");
const info = () => document.querySelector<HTMLElement>('[data-card="info"]')!;
const spanWord = () => document.querySelector("[data-span-word]")!.textContent;
const days = () => [...document.querySelectorAll<HTMLElement>(".cal-row.head .cal-day")];
const plans = async (span = spanOf("week", 0)) => (await ask(strategyGet, span)).accounts;
/** Экран дорисован: ответили и ключи, и числа (строка негодного входа помечена), и план (окна на месте). */
const drawn = () => waitFor(() => {
  expect(calRows().length).toBeGreaterThan(0);
  expect(cal(E("team"))!.classList.contains("bad")).toBe(true);
  expect(document.querySelector(`${CAL} .gl-win.live`)).toBeTruthy();
});
const pctOf = (el: Element | null, prop: "left" | "width") => Number.parseFloat((el as HTMLElement).style[prop]);

describe("экран «План»: отрезок и листание", () => {
  // чьё: закреплённое «В плане все ресурсы»: «На календаре всегда все ресурсы» — и те, чей вход провайдер не принял: срок и шаги у них те же
  it("1 · все ресурсы одним списком, без групп: строка на каждый ресурс любого вида, с негодным входом — тоже, помеченная причиной; переключателя «в плане» и номеров очереди нет", async () => {
    page();
    await drawn();
    const { keys } = await ask(keysList, {});
    const want = keys.filter((k) => isAccount(k.protocol)).map((k) => k.name);
    expect(calRows().map((r) => r.dataset.account).sort()).toEqual(want.sort());
    expect(calRows().filter((r) => r.classList.contains("bad")).map((r) => [r.dataset.account, !!r.title]).sort()).toEqual([[E("ops.g"), true], [E("team"), true]].sort());
    expect(new Set(calRows().map((r) => r.dataset.kind))).toEqual(new Set(KINDS));
    expect(document.querySelector('[data-card="calendar"] .cal-group, [data-group]')).toBeNull();
    expect(document.querySelector('[data-card="plan"] input[type="checkbox"], [data-card="plan"] [role="switch"]')).toBeNull();
    expect(document.querySelector(".gl-rank")).toBeNull();
    // подпись строки — почта до @; почта общая у Claude и ChatGPT — две строки
    expect([cal(E("yuri")), cal(GPT)].map((r) => r!.querySelector(".cal-who b")!.textContent)).toEqual(["yuri", "yuri"]);
    // и значок вида у имени — тот же, что в строке экрана «Ресурсы»; слово замечания сессии дизайна 6 дек.
    // чьё: слово владельца 23 дек.: «yuridevx · Claude - Codex иконок достаточно» — вид называет значок, у него подпись для чтения с экрана; слова рядом с именем нет
    expect([cal(E("yuri")), cal(GPT)].map((r) => { const k = r!.querySelector<HTMLElement>(".cal-who .rs-kindicon")!; return [k.title, k.getAttribute("role"), k.getAttribute("aria-label")]; })).toEqual([["Claude", "img", "Claude"], ["ChatGPT", "img", "ChatGPT"]]);
    expect(document.querySelector(CAL)!.textContent).not.toMatch(/· (Claude|ChatGPT|Gemini)/);
    expect(calRows().every((r) => r.querySelectorAll(".cal-who .rs-kindicon svg").length === 1)).toBe(true);
  });

  it("2 · по умолчанию — неделя: семь дней, вчера и шесть вперёд; запрос плана несёт этот отрезок; стрелки листают на неделю, «Сегодня» возвращает", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    page();
    await drawn();
    const t0 = new Date(Date.now()).setHours(0, 0, 0, 0);
    expect(spanOf("week", 0)).toEqual({ from: t0 - DAY, to: t0 + 6 * DAY });
    expect(called(spy, strategyGet)).toEqual([spanOf("week", 0)]);
    expect(document.querySelector<HTMLElement>('[data-card="calendar"]')!.dataset.scale).toBe("week");
    expect(days()).toHaveLength(7);
    // сегодня — второй столбец; линия «сейчас» стоит в нём
    expect(days().map((d) => d.classList.contains("today"))).toEqual([false, true, false, false, false, false, false]);
    expect(document.querySelector(".cal-nowword")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Сегодня" })).toBeNull();
    const was = spanWord();
    fireEvent.click(screen.getByRole("button", { name: "Позже" }));
    await waitFor(() => expect(called(spy, strategyGet).at(-1)).toEqual(spanOf("week", 1)));
    expect(spanOf("week", 1).from).toBe(spanOf("week", 0).to);
    await waitFor(() => expect(spanWord()).not.toBe(was));
    // отрезок целиком в будущем: линии «сейчас» нет
    await waitFor(() => expect(document.querySelector(".cal-now, .cal-nowword")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Раньше" }));
    fireEvent.click(screen.getByRole("button", { name: "Раньше" }));
    await waitFor(() => expect(called(spy, strategyGet).at(-1)).toEqual(spanOf("week", -1)));
    fireEvent.click(screen.getByRole("button", { name: "Сегодня" }));
    await waitFor(() => expect(spanWord()).toBe(was));
    expect(screen.queryByRole("button", { name: "Сегодня" })).toBeNull();
  });

  it("3 · масштаб «5 недель»: 35 дней от сегодня одним запросом; стрелки листают на длину масштаба; смена масштаба возвращает к сегодня", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    page();
    await drawn();
    expect(screen.getByRole("radio", { name: "Неделя" }).getAttribute("aria-checked")).toBe("true");
    const was = spanWord();
    fireEvent.click(screen.getByRole("button", { name: "Позже" }));
    fireEvent.click(screen.getByRole("radio", { name: "5 недель" }));
    await waitFor(() => expect(days()).toHaveLength(35));
    const t0 = new Date(Date.now()).setHours(0, 0, 0, 0);
    expect(called(spy, strategyGet).at(-1)).toEqual({ from: t0, to: t0 + 35 * DAY });
    expect(days()[0].classList.contains("today")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Позже" }));
    await waitFor(() => expect(called(spy, strategyGet).at(-1)).toEqual({ from: t0 + 35 * DAY, to: t0 + 70 * DAY }));
    fireEvent.click(screen.getByRole("radio", { name: "Неделя" }));
    await waitFor(() => expect(days()).toHaveLength(7));
    // неделя от сегодня уже прочитана: отрезок тот же, что при открытии
    expect(spanWord()).toBe(was);
    expect(days()[1].classList.contains("today")).toBe(true);
  });

  it("4 · прошлые недели: окна и платежи на месте, заливки нет — идущая неделя началась позже отрезка", async () => {
    page();
    await drawn();
    fireEvent.click(screen.getByRole("button", { name: "Раньше" }));
    // неделей раньше идущее окно ещё задевает отрезок — его заливка стоит в его времени
    await waitFor(() => expect(spanWord()).not.toMatch(/^$/));
    fireEvent.click(screen.getByRole("button", { name: "Раньше" }));
    // месяц Kimi длиннее отрезка и ещё идёт: его заливка здесь стоит в своём времени
    const WEEKS = `${CAL} .gl-win:not([data-span="kimi-month"])`;
    await waitFor(() => expect(document.querySelector(`${WEEKS}.live`)).toBeNull());
    const past = await plans(spanOf("week", -2));
    const work = past.find((p) => p.account === E("work"))!;
    expect(work.lanes.find((l) => l.name === WEEK)!.windows.length).toBeGreaterThan(0);
    await waitFor(() => expect(blocks(E("work"), WEEK)).toHaveLength(work.lanes.find((l) => l.name === WEEK)!.windows.length));
    for (const b of document.querySelectorAll(WEEKS)) expect(pctOf(b.querySelector(".mt-fill"), "width")).toBe(0);
    expect(document.querySelector(`${WEEKS} .mt-lag, ${WEEKS} em`)).toBeNull();
  });
});

describe("экран «План»: платежи отрезка", () => {
  // чьё: закреплённое «План — неделя, листается»: «Прошлые недели показывают окна и платежи без заливки»
  it("20 · прошлые пять недель: у ресурса знак платежа в дне начала периода его записи подписки; подсказка — сумма, тариф и период; нажатие — счёт под календарём", async () => {
    page();
    await drawn();
    fireEvent.click(screen.getByRole("radio", { name: "5 недель" }));
    await waitFor(() => expect(days()).toHaveLength(35));
    fireEvent.click(screen.getByRole("button", { name: "Раньше" }));
    const span = spanOf("month", -1), past = await plans(span), x = (t: number) => ((t - span.from) / (span.to - span.from)) * 100;
    const paid = past.filter((p) => p.bills?.length);
    expect(paid.length).toBeGreaterThan(0);
    const marks = (name: string) => [...cal(name)!.querySelectorAll<HTMLElement>('[data-mark="bill"]')];
    await waitFor(() => expect(calRows().flatMap((r) => marks(r.dataset.account!)).length).toBe(paid.reduce((n, p) => n + p.bills!.length, 0)));
    const one = paid.find((p) => isClaude(p))!, bill = one.bills![0], m = marks(one.account)[0];
    expect(pctOf(m, "left")).toBeCloseTo(x(Date.parse(bill.start)), 1);
    expect(m.getAttribute("aria-label")!.split("\n")[0]).toBe(`${label(one.account)} · платёж $${bill.amount} · Max ${bill.tier}`);
    fireEvent.click(m);
    const info = document.querySelector('[data-card="info"]')!;
    expect(info.querySelector("b")!.textContent).toBe(`${resourceLabel(one.account)} · платёж $${bill.amount}`);
    expect(info.querySelector("[data-bill]")!.getAttribute("data-bill")).toBe(bill.invoice);
    // идущая неделя: платежей, начавшихся в ней, у этого ресурса нет — знака нет
    fireEvent.click(screen.getByRole("radio", { name: "Неделя" }));
    await waitFor(() => expect(days()).toHaveLength(7));
    const week = (await plans()).find((p) => p.account === one.account)!;
    expect(marks(one.account)).toHaveLength(week.bills?.length ?? 0);
  });
});

describe("экран «План»: платёж, записанный часом", () => {
  // чьё: то же закреплённое; сумму человек не называл — экран её не выдумывает
  it("21 · на прошлой неделе знак стоит в часе платежа; подсказка и пояснение — тариф и час, без суммы", async () => {
    const at = Date.now() - 6 * DAY, name = E("lab");
    page();
    await drawn();
    await ask(strategySet, { account: name, since: at, tier: "10x" });
    fireEvent.click(screen.getByRole("button", { name: "Раньше" }));
    const span = spanOf("week", -1);
    const m = await waitFor(() => { const el = cal(name)!.querySelector<HTMLElement>('[data-mark="bill"]'); expect(el).toBeTruthy(); return el!; });
    expect(pctOf(m, "left")).toBeCloseTo(((at - span.from) / (span.to - span.from)) * 100, 1);
    const when = new Date(at).toLocaleString("ru", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    expect(m.getAttribute("aria-label")).toBe(`${label(name)} · платёж · Max 10x\n${when}`);
    fireEvent.click(m);
    const info = document.querySelector('[data-card="info"]')!;
    expect(info.querySelector("b")!.textContent).toBe(`${resourceLabel(name)} · платёж`);
    expect(info.querySelector("[data-bill]")!.textContent).toBe(`записано часом · Max 10x · ${when}`);
  });
});

describe("экран «План»: полосы и окна", () => {
  it("5 · у ресурса — его полосы из функции договора, каждая своей лентой: у Claude окно Fable и неделя, у ChatGPT неделя, у Gemini неделя на канал; блок на каждое окно ответа службы в отрезке", async () => {
    page();
    await drawn();
    const { from, to } = spanOf("week", 0), all = await plans();
    for (const [name, kind] of [[E("work"), CLAUDE], [GPT, CHATGPT], [G, GEMINI], ["kimi/main", "kimi"]] as const) {
      const p = all.find((x) => x.account === name)!, bars = barsOf(kind);
      expect(p.lanes.map((l) => l.name)).toEqual(bars.map((b) => b.name));
      expect([...cal(name)!.querySelectorAll(".cal-words i")].map((x) => x.textContent)).toEqual(bars.map((b) => b.word));
      for (const [i, b] of bars.entries()) {
        const seen = p.lanes[i].windows.filter((w) => w.to > from && w.from < to);
        expect(blocks(name, b.name)).toHaveLength(seen.length);
        // ленты полос стоят одна под другой
        expect(blocks(name, b.name).every((x) => x.style.top === `${6 + i * 21}px`)).toBe(true);
      }
    }
    // идущее окно у полосы одно
    expect(blocks(E("work"), WEEK).filter((b) => b.classList.contains("live"))).toHaveLength(1);
    expect(blocks(E("work"), FABLE).filter((b) => b.classList.contains("live"))).toHaveLength(1);
  });

  /** Ресурс work с неделей, которая началась 2,5 дня назад и кончится через 4,5: потрачено used. */
  const fixed = (used: number, more: Partial<Limit> = {}) => {
    const NOW = Date.now(), from = NOW - 60 * HOUR, to = from + 7 * DAY;
    remap({
      "keys.list": (r: { keys: KeyRow[] }) => ({ ...r, keys: r.keys.map((a) => (a.name !== E("work") ? a : { ...a, limits: [{ name: WEEK, used, resets: to, due: to, pace: 0.9, ...more }, { name: FABLE, used: 0.1, resets: to }] })) }),
      "strategy.get": (r: { accounts: PlanAccount[] }) => ({ accounts: r.accounts.map((p) => (p.account !== E("work") ? p : { account: p.account, lanes: [{ name: FABLE, windows: [{ from, to }] }, { name: WEEK, windows: [{ from: from - 7 * DAY, to: from }, { from, to }, { from: to, to: to + 7 * DAY }] }] })) }),
    });
    return { from, to, NOW };
  };
  const live = (window: string) => blocks(E("work"), window).find((b) => b.classList.contains("live"))!;

  it("6 · заливка стоит во времени окна: индикатор блока — на всей длине окна, залито «потрачено» от его начала; недобор недели — янтарной зоной от заливки до черты темпа службы", async () => {
    const { from, to } = fixed(0.2);
    page();
    await drawn();
    const span = spanOf("week", 0), x = (t: number) => ((t - span.from) / (span.to - span.from)) * 100;
    const b = live(WEEK), meter = b.querySelector<HTMLElement>(".gl-meter")!;
    // блок — видимая часть окна; индикатор внутри него растянут на всё окно
    const a = Math.max(from, span.from), z = Math.min(to, span.to);
    expect(pctOf(b, "left")).toBeCloseTo(x(a), 1);
    expect(pctOf(meter, "left")).toBeCloseTo(((from - a) / (z - a)) * 100, 1);
    expect(pctOf(meter, "width")).toBeCloseTo(((to - from) / (z - a)) * 100, 1);
    expect(pctOf(meter.querySelector(".mt-fill"), "width")).toBe(20);
    // чьё: слово владельца 22 дек. — черта одна на «Ресурсах» и на «Плане»: темп службы, а не сколько окна прошло
    const lag = meter.querySelector(".mt-lag");
    expect(pctOf(lag, "left")).toBe(20);
    expect(pctOf(lag, "left") + pctOf(lag, "width")).toBeCloseTo(90, 5);
    expect(b.querySelector("em")!.textContent).toBe("20%");
    // у окна Fable недобора нет; прошлое и будущее окно — без заливки и подписи
    expect(live(FABLE).querySelector(".mt-lag")).toBeNull();
    for (const other of blocks(E("work"), WEEK).filter((o) => o !== b)) {
      expect(pctOf(other.querySelector(".mt-fill"), "width")).toBe(0);
      expect(other.querySelector(".mt-lag, em")).toBeNull();
    }
  });

  it("7 · потрачено по темпу — недобора нет; окно выбрано — блок красный и подписан «ждёт» со временем до сброса; запас Fable — число службы", async () => {
    fixed(0.6, { pace: 0.6, reserve: 0.15 });
    page();
    await drawn();
    expect(live(WEEK).querySelector(".mt-lag")).toBeNull();
    expect(live(WEEK).classList.contains("wait")).toBe(false);
    expect(pctOf(live(WEEK).querySelector(".mt-reserve"), "width")).toBe(15);
    cleanup();
    vi.restoreAllMocks();
    fixed(1, { full: true });
    page();
    await drawn();
    await waitFor(() => expect(live(WEEK).classList.contains("wait")).toBe(true));
    expect(live(WEEK).querySelector(".mt")!.classList.contains("shut")).toBe(true);
    expect(live(WEEK).querySelector("em")!.textContent).toMatch(/^ждёт \d+д \d+ч$/);
    expect(live(WEEK).querySelector(".mt-lag, .mt-reserve")).toBeNull();
  });

  // чьё: тикет w544 — в середине недели при 55 % «Ресурсы» показывали недобор, «План» — нет
  it("7а · недобор недели на «Плане» и на «Ресурсах» — один и тот же: в середине недели при 55 % его показывают обе страницы", async () => {
    const zone = (meter: Element) => [meter.querySelector(".mt-lag")?.getAttribute("style"), meter.querySelector(".mt")?.hasAttribute("data-behind")];
    fixed(0.55);
    page();
    await drawn();
    const plan = zone(live(WEEK));
    cleanup();
    page("accounts");
    fireEvent.click(await screen.findByRole("radio", { name: "Все ресурсы" }));
    const bar = await waitFor(() => { const b = document.querySelector(`.rs-res[data-account="${E("work")}"] .rs-bar[data-bar="${WEEK}"]`); expect(b?.querySelector(".mt-lag")).toBeTruthy(); return b!; });
    expect(plan).toEqual(zone(bar));
    expect(plan[1]).toBe(true);
  });

  it("8 · наведение на блок — что это, начало и конец с датой и часом, длина интервала; мимо блока — час под указателем", async () => {
    const { from, to } = fixed(0.2);
    // раскладки в DOM теста нет: ширину шапки календаря задаёт тест
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 700, height: 20, right: 700, bottom: 20, x: 0, y: 0, toJSON: () => ({}) });
    page();
    await drawn();
    const tipOf = () => document.querySelector<HTMLElement>("[data-cross]")!;
    fireEvent.pointerMove(live(WEEK), { clientX: 350, clientY: 80, pointerType: "mouse" });
    const tip = await waitFor(() => { const el = document.querySelector<HTMLElement>("[data-cross]"); expect(el).toBeTruthy(); return el!; });
    expect(tip.textContent.split("\n")).toEqual(["work · Неделя", `${when(from)} — ${when(to)}`, "7д 0ч"]);
    expect(live(WEEK).getAttribute("aria-label")).toBe(tip.textContent);
    // чьё: слово владельца 23 дек. — у почты, общей двум видам, вид в подсказке называет значок, в подписи для чтения с экрана — слово
    const twin = cal(E("yuri"))!.querySelector<HTMLElement>(".gl-win.live")!;
    fireEvent.pointerMove(twin, { clientX: 350, clientY: 40, pointerType: "mouse" });
    await waitFor(() => expect(tipOf().querySelector(".rs-kindicon")?.getAttribute("aria-label")).toBe("Claude"));
    expect([tipOf().textContent.split(" · ")[0], twin.getAttribute("aria-label")!.startsWith("yuri · Claude · ")]).toEqual(["yuri", true]);
    // линия наведения — через все строки
    expect(document.querySelectorAll(".cal-cross")).toHaveLength(calRows().length);
    fireEvent.pointerMove(cal(E("work"))!.querySelector(".cal-cell")!, { clientX: 350, clientY: 80, pointerType: "mouse" });
    const span = spanOf("week", 0);
    await waitFor(() => expect(document.querySelector("[data-cross]")!.textContent).toBe(when(span.from + (span.to - span.from) / 2)));
    fireEvent.pointerLeave(document.querySelector('[data-card="calendar"]')!);
    await waitFor(() => expect(document.querySelector("[data-cross], .cal-cross")).toBeNull());
    // палец наведения не даёт: подписи у указателя нет
    fireEvent.pointerMove(live(WEEK), { clientX: 350, clientY: 80, pointerType: "touch" });
    expect(document.querySelector("[data-cross]")).toBeNull();
  });

  it("9 · нажатие на блок — пояснение под календарём: ресурс и полоса, начало, конец и длина, у идущего окна — сколько до сброса; нажатие мимо — снова легенда", async () => {
    const { from, to } = fixed(0.2);
    page();
    await drawn();
    expect(info().querySelector(".cal-legend")).toBeTruthy();
    fireEvent.click(live(WEEK));
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe("work · Неделя"));
    expect(info().querySelector(".cal-info-when")!.textContent).toMatch(new RegExp(`^${when(from)} — ${when(to)} · 7д 0ч · сброс через 4д 1[12]ч$`.replace(/[.]/g, "\\.")));
    expect(live(WEEK).classList.contains("sel")).toBe(true);
    expect(cal(E("work"))!.classList.contains("sel")).toBe(true);
    fireEvent.click(live(FABLE));
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe("work · Fable"));
    expect(live(WEEK).classList.contains("sel")).toBe(false);
    // чьё: проход глазами владельца 23 дек. — на телефоне пояснение открывалось под календарём, за краем экрана: открытое держится у нижнего края
    expect(info().classList.contains("on")).toBe(true);
    fireEvent.click(cal(E("work"))!.querySelector(".cal-cell")!);
    await waitFor(() => expect(info().querySelector(".cal-legend")).toBeTruthy());
    expect(info().classList.contains("on")).toBe(false);
  });
});

describe("экран «План»: закрытый ресурс", () => {
  // чьё: проход глазами владельца и решение code-front 23 дек. (w862) — у непринятого входа и выключенного ресурса план рисовал свободное место
  it("вход не принят или канал выключен — в идущем окне вместо чисел причина, срок у имени на месте; выключен один канал — причина у его полосы; по нажатию она в пояснении", async () => {
    remap({ "keys.list": (r) => ({ ...r, keys: r.keys.map((k: any) => (k.name === GPT ? { ...k, channels: { codex: { mode: "off" } } } : k.name === E("work") ? { ...k, channels: { ...k.channels, fable: { mode: "off" } } } : k)) }) });
    page();
    await drawn();
    const said = (name: string, w?: string) => blocks(name, w).map((b) => b.querySelector("em")?.textContent).filter(Boolean);
    expect([said(E("team"), WEEK), said(GPT), said(E("work"), FABLE)]).toEqual([["вход не принят"], ["выключен"], ["выключен"]]);
    expect(said(E("work"), WEEK)[0]).toMatch(/%$|^ждёт/);
    expect([cal(E("team"))!, cal(GPT)!].map((r) => r.querySelectorAll(".gl-win.live, .mt-lag").length)).toEqual([0, 0]);
    // за закрытый ресурс платят тоже: срок не вытеснен
    expect([paidWord(GPT)!.textContent, paidWord(E("work"))!.textContent]).toEqual([expect.stringMatching(/^продление \d/), expect.stringMatching(/^(до|кончилась) /)]);
    // замеров нет вовсе — причина стоит в пустой полосе
    expect(cal(E("ops.g"))!.querySelector(".gl-why.bad")!.textContent).toBe("вход не принят");
    fireEvent.click(blocks(GPT).find((b) => b.classList.contains("closed"))!);
    await waitFor(() => expect(info().querySelector("b")!.textContent).toBe("yuri · Неделя · выключен"));
    cleanup();
    page("accounts");
    fireEvent.click(await screen.findByRole("radio", { name: "Все ресурсы" }));
    await waitFor(() => expect(document.querySelector(`.rs-res[data-account="${E("team")}"]`)!.textContent).toContain("вход не принят"));
  });

  it("день продления прошёл, а нового счёта нет — «продление было», не красным; по нажатию — что счёта за новый период нет", async () => {
    const was = Date.now() - 5 * DAY;
    remap({ "strategy.get": (r) => ({ ...r, accounts: r.accounts.map((p: any) => (p.account === GPT ? { ...p, paid: was } : p)) }) });
    page();
    await drawn();
    expect(paidWord(GPT)!.textContent).toMatch(/^продление было \d/);
    expect(["none", "out"].some((c) => paidWord(GPT)!.classList.contains(c))).toBe(false);
    fireEvent.click(paidWord(GPT)!);
    await waitFor(() => expect(info().textContent).toContain("Счёта за новый период нет"));
    expect(info().textContent).not.toContain("продлевается сама");
  });
});

describe("экран «План»: оплата", () => {
  const mark = (name: string, kind: string) => cal(name)!.querySelector<HTMLElement>(`[data-mark="${kind}"]`);
  /** час платежа — шаг «10x» плана */
  const ten = (p: PlanAccount) => p.steps?.find((s) => s.tier === "10x")?.at;

  it("10 · Claude: у имени «до» и число; знак «5x» — в часе «оплачено до» аккаунта на 10x, «10x» — в часе шага «10x», между ними окна 5x встык и своим цветом, штриховки «нет подписки» и знака «✕» нет; у аккаунта на 5x знак один — «10x»; подписка кончилась — идущего окна нет; срок не записан — «нужен срок»", async () => {
    page();
    await drawn();
    const span = spanOf("week", 0), all = await plans(), x = (t: number) => ((t - span.from) / (span.to - span.from)) * 100;
    const claude = all.filter((p) => isClaude(p) && p.account !== E("team"));
    const inside = claude.find((p) => p.paid! > Date.now() && p.paid! < span.to && p.steps?.[0]?.tier === "5x")!;
    expect(paidWord(inside.account)!.textContent).toMatch(/^до \d/);
    expect(pctOf(mark(inside.account, "5x"), "left")).toBeCloseTo(x(inside.paid!), 1);
    expect(mark(inside.account, "5x")!.textContent).toBe("5x");
    expect(mark(inside.account, "5x")!.getAttribute("aria-label")!.split("\n")).toEqual([`${label(inside.account)} · купить 5x`, when(inside.paid!), "кенсел сразу"]);
    expect(inside.steps![0].at).toBe(inside.paid);
    // шаг «10x» в отрезке: знак стоит в его часе; час прошёл — «пора»
    const due = claude.find((p) => ten(p)! >= span.from && ten(p)! < span.to)!;
    expect(pctOf(mark(due.account, "10x"), "left")).toBeCloseTo(x(ten(due)!), 1);
    expect(mark(due.account, "10x")!.textContent).toBe("10x");
    expect(mark(due.account, "10x")!.getAttribute("aria-label")!.split("\n").slice(1)).toEqual([ten(due)! <= Date.now() ? "пора" : when(ten(due)!), "кенсел сразу"]);
    expect(document.querySelector('[data-span="dark"], .gl-dark, [data-mark="cancel"], [data-mark="pay"]')).toBeNull();
    // аккаунт на 5x: шаг один — «10x»; его «оплачено до» знаком не рисуется; окна до шага — 5x: блоки своим цветом, подсказка называет тариф
    const onFive = claude.find((p) => p.steps?.length === 1 && ten(p)! > Date.now() && ten(p)! < span.to)!;
    expect([...cal(onFive.account)!.querySelectorAll("[data-mark]")].map((el) => el.getAttribute("data-mark"))).toEqual(["10x"]);
    const drawnFive = blocks(onFive.account, WEEK).filter((b) => b.dataset.tier === "5x");
    expect(drawnFive.length).toBeGreaterThan(0);
    for (const b of drawnFive) expect([b.classList.contains("five"), b.getAttribute("aria-label")!.split("\n")[0]]).toEqual([true, `${label(onFive.account)} · Неделя · 5x`]);
    // окна вне фазы 5x — прежним цветом и без тарифа в подсказке
    const plain = blocks(E("work"), WEEK).filter((b) => !b.dataset.tier);
    expect(plain.length).toBeGreaterThan(0);
    for (const b of plain) expect([b.classList.contains("five"), b.getAttribute("aria-label")!.split("\n")[0]]).toEqual([false, "work · Неделя"]);
    expect(document.querySelectorAll(`${CAL} .gl-win.five`).length).toBe(document.querySelectorAll(`${CAL} .gl-win[data-tier="5x"]`).length);
    // от конца 10x до шага «10x» — окна 5x встык (план отдаёт те, что задевают отрезок); вне фазы тарифа у окна нет
    const five = inside.lanes.find((l) => l.name === WEEK)!.windows.filter((w) => w.to > inside.paid! && w.from < ten(inside)!);
    expect([five[0].from, five.every((w, i) => w.tier === "5x" && (!i || w.from === five[i - 1].to))]).toEqual([inside.paid, true]);
    for (const w of inside.lanes.find((l) => l.name === WEEK)!.windows) if (w.tier) expect(w.from >= inside.paid! && w.to <= ten(inside)!).toBe(true);
    // у аккаунта один знак на час: прошли оба шага — «пора» только у «10x»
    for (const p of claude) {
      const late = (p.steps ?? []).filter((st) => st.at <= Date.now());
      expect([...cal(p.account)!.querySelectorAll(".gl-mark.late")].map((el) => el.getAttribute("data-mark"))).toEqual(late.slice(-1).map((st) => st.tier));
    }
    const gone = claude.find((p) => p.paid !== undefined && p.paid <= Date.now())!;
    expect(paidWord(gone.account)!.textContent).toMatch(/^кончилась \d/);
    expect(cal(gone.account)!.querySelector(".gl-win.live")).toBeNull();
    expect(paidWord(E("lab"))!.textContent).toBe("нужен срок");
    expect(cal(E("lab"))!.querySelector("[data-mark]")).toBeNull();
  });

  it("11 · ChatGPT и Gemini: один знак дня продления из счёта, кенсела и платежа нет, окна идут без разрыва; ресурс без счёта — без знака и без пометки срока", async () => {
    page();
    await drawn();
    const all = await plans();
    const gpt = all.find((p) => p.account === GPT)!;
    expect(gpt.paid).toBeGreaterThan(Date.now());
    expect(gpt.steps).toBeUndefined();
    expect([...cal(GPT)!.querySelectorAll<HTMLElement>("[data-mark]")].map((m) => m.dataset.mark)).toEqual(["renew"]);
    expect(paidWord(GPT)!.textContent).toMatch(/^продление \d/);
    // чьё: pmx6r0757-w1194 — день тот, что в счёте, где бы его ни читали: срок записан концом дня по UTC, и к востоку от него был на день позже
    const till = new Date(`${gpt.bill!.end}T12:00:00Z`).toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
    expect(paidWord(GPT)!.textContent).toBe(`продление ${till}`);
    // окна стоят встык и за днём продления
    const weeks = gpt.lanes[0].windows;
    expect(weeks.some((w) => w.from < gpt.paid! && w.to > gpt.paid!)).toBe(true);
    for (let i = 1; i < weeks.length; i++) expect(weeks[i].from).toBe(weeks[i - 1].to);
    // у Gemini день продления — за краем недели: знака в отрезке нет, пометка у имени есть
    expect(paidWord(G)!.textContent).toMatch(/^продление \d/);
    expect(mark(G, "renew")).toBeNull();
    expect(mark(G, "cancel") ?? mark(G, "pay")).toBeNull();
    // нажатие на знак: пояснение без поля платежа — день называет счёт
    fireEvent.click(mark(GPT, "renew")!);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe("yuri · продление подписки"));
    // имя выбранного — со значком провайдера: у двух видов оно одно
    expect(info().querySelector("b .rs-kindicon")!.getAttribute("aria-label")).toBe("ChatGPT");
    fireEvent.click(paidWord(GPT)!);
    await waitFor(() => expect(info().querySelector("[data-bill]")).toBeTruthy());
    expect(info().querySelector("[data-bill]")!.textContent).toMatch(/· ChatGPT Pro · \$200 ·/);
    // подпись, карточка срока и период в ней называют один день — тот, что в счёте
    expect(info().querySelector("b")!.textContent).toMatch(new RegExp(`продление ${till}$`));
    expect(info().querySelector("[data-bill]")!.textContent).toMatch(new RegExp(`— ${till}$`));
    expect(info().querySelector('input[type="datetime-local"], [data-act]')).toBeNull();
    // ресурс без счёта
    expect(paidWord("chatgpt/team@example.com")).toBeNull();
    expect(cal("chatgpt/team@example.com")!.querySelector("[data-mark]")).toBeNull();
  });

  it("12 · сумма у шага «10x» — прошлый платёж за 10x из счёта ресурса: $200; у аккаунта на 5x суммы у знака нет — счёт 5x цену повышения не называет; тариф в подписи счёта — Max 5x и Max 10x", async () => {
    page();
    await drawn();
    fireEvent.click(screen.getByRole("radio", { name: "5 недель" }));
    await waitFor(() => expect(days()).toHaveLength(35));
    const span = spanOf("month", 0), all = (await ask(strategyGet, span)).accounts;
    const due = (tier: string) => all.find((p) => isClaude(p) && p.bill?.tier === tier && ten(p) !== undefined && ten(p)! < span.to && ten(p)! > Date.now())!;
    for (const [tier, sum] of [["5x", ""], ["10x", " $200"]] as const) {
      const p = due(tier), word = `повысить до 10x${sum}`;
      await waitFor(() => expect(mark(p.account, "10x")).toBeTruthy());
      expect(mark(p.account, "10x")!.getAttribute("aria-label")!.split("\n")[0]).toBe(`${label(p.account)} · ${word}`);
      fireEvent.click(mark(p.account, "10x")!);
      await waitFor(() => expect(info().querySelector("b")?.textContent).toBe(`${resourceLabel(p.account)} · ${word}`));
    }
    for (const [name, word] of [[E("night"), "Max 5x"], [E("work"), "Max 10x"]] as const) {
      fireEvent.click(paidWord(name)!);
      await waitFor(() => expect(info().querySelector("[data-bill]")?.textContent).toContain(` · ${word} · `));
    }
    expect(document.body.textContent).not.toContain("20x");
  });

  it("13 · нажатие на знак шага — пояснение с кнопкой «Оплатил и отменил»: уходит strategy.set с часом нажатия и тарифом шага; у имени — новое число", async () => {
    // источник: дизайн «Кенсел: шесть недель лимита за месяц» — «Оплатил и отменил»: флот записывает час платежа, срок считает служба
    page();
    await drawn();
    const span = spanOf("week", 0);
    const p = (await plans()).find((a) => isClaude(a) && a.paid! > Date.now() && ten(a)! < span.to)!;
    const before = paidWord(p.account)!.textContent;
    fireEvent.click(mark(p.account, "10x")!);
    await waitFor(() => expect(info().querySelector('[data-act="paid-now"]')).toBeTruthy());
    expect(info().querySelector(".cal-info-when")!.textContent).toMatch(/ · кенсел сразу$/);
    const spy = vi.spyOn(apiModule.api, "call");
    const t0 = Date.now();
    fireEvent.click(info().querySelector('[data-act="paid-now"]')!);
    await waitFor(() => expect(called(spy, strategySet)).toHaveLength(1));
    const sent = called(spy, strategySet)[0];
    expect(sent).toMatchObject({ account: p.account, tier: "10x" });
    expect(sent.since).toBeGreaterThanOrEqual(t0);
    expect(sent.since).toBeLessThanOrEqual(Date.now());
    await waitFor(() => expect(paidWord(p.account)!.textContent).not.toBe(before));
    expect((await plans()).find((a) => a.account === p.account)!.paid).toBeGreaterThan(sent.since + 27 * DAY);
    expect(info().querySelector(".cal-legend")).toBeTruthy();
    // шаг «5x»: тот же вход записывает покупку 5x — у аккаунта остаётся один шаг «10x»; «платёж был» у знака шага пишет час с его тарифом
    const five = (await plans()).find((a) => isClaude(a) && a.steps?.[0]?.tier === "5x" && a.steps[0].at > span.from && a.steps[0].at < span.to)!;
    fireEvent.click(mark(five.account, "5x")!);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe(`${resourceLabel(five.account)} · купить 5x`));
    expect([...info().querySelectorAll<HTMLElement>('[data-act="paid-set"]')].map((b) => [b.dataset.tier, b.textContent])).toEqual([["5x", "Записать 5x"]]);
    spy.mockClear();
    fireEvent.click(info().querySelector('[data-act="paid-now"]')!);
    await waitFor(() => expect(called(spy, strategySet)).toHaveLength(1));
    expect(called(spy, strategySet)[0]).toMatchObject({ account: five.account, tier: "5x" });
    await waitFor(() => expect(mark(five.account, "5x")).toBeNull());
    expect((await plans()).find((a) => a.account === five.account)!.steps!.map((st) => st.tier)).toEqual(["10x"]);
    expect((await ask(keysList, {})).keys.find((k) => k.name === five.account)!.tier).toBe("5x");
  });

  it("14 · «нужен срок» — поле «платёж был» и кнопка на тариф: 5x и 10x; пустое поле кнопки не открывает; записанный час уходит в strategy.set с тарифом кнопки, у ресурса появляются срок и знак шага", async () => {
    // источник: дизайн «Кенсел: шесть недель лимита за месяц» — первый раз человек вводит, когда был последний платёж
    page();
    await drawn();
    fireEvent.click(paidWord(E("lab"))!);
    const field = await waitFor(() => { const el = info().querySelector<HTMLInputElement>('input[type="datetime-local"]'); expect(el).toBeTruthy(); return el!; });
    const save = () => info().querySelector<HTMLButtonElement>('[data-act="paid-set"][data-tier="10x"]')!;
    expect([...info().querySelectorAll<HTMLButtonElement>('[data-act="paid-set"]')].map((b) => [b.dataset.tier, b.disabled])).toEqual([["5x", true], ["10x", true]]);
    const when = new Date(Date.now() - 26 * DAY);
    const text = new Date(when.getTime() - when.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    fireEvent.change(field, { target: { value: text } });
    await waitFor(() => expect(save().disabled).toBe(false));
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(save());
    await waitFor(() => expect(called(spy, strategySet)).toEqual([{ account: E("lab"), since: Date.parse(text), tier: "10x" }]));
    await waitFor(() => expect(paidWord(E("lab"))!.textContent).toMatch(/^до \d/));
    expect(mark(E("lab"), "5x")).toBeTruthy();
    // шаги появились — час записывают у знака шага: у срока поля больше нет
    fireEvent.click(paidWord(E("lab"))!);
    await waitFor(() => expect(info().querySelector("[data-bill], b")).toBeTruthy());
    expect(info().querySelector('input[type="datetime-local"]')).toBeNull();
  });

  /** Счёт текстом, как его вынимает pdf.js: продавец называет вид ресурса. */
  const bill = (seller: string, mail: string, lines: string[]) => [seller, "Invoice number ABCD1234-0001", "Date of issue December 1, 2026", mail, ...lines].join("\n");
  const upload = () => {
    const file = new File(["%PDF-1.4"], "invoice.pdf", { type: "application/pdf" });
    fireEvent.change(document.querySelector<HTMLInputElement>('[data-card="plan"] .cp-head input[type="file"]')!, { target: { files: [file] } });
    return file;
  };

  it("15 · загрузка счёта Claude: strategy.bill получает текст из файла, уведомление называет номер и ресурс; вместо «нужен срок» — «до» и число; в пояснении — счёт: номер, тариф, сумма, период", async () => {
    // источник: слово пользователя 3 дек. — «верни парсинг инвойсов», «инвойсы должны быть полностью распознаны и заполнены»
    const text = bill("Anthropic, PBC", E("lab"), ["Max plan - 5x", "Dec 1 - Jan 1, 2027", "Amount due $100.00 USD"]);
    vi.mocked(pdfText).mockResolvedValue(text);
    page();
    await drawn();
    expect(paidWord(E("lab"))!.textContent).toBe("нужен срок");
    const spy = vi.spyOn(apiModule.api, "call");
    const file = upload();
    await waitFor(() => expect(called(spy, strategyBill)).toEqual([{ text }]));
    expect(vi.mocked(pdfText).mock.calls).toEqual([[file]]);
    expect(await screen.findByText(/^Счёт ABCD1234-0001: lab · /)).toBeTruthy();
    await waitFor(() => expect(paidWord(E("lab"))!.textContent).toMatch(/^до \d/));
    fireEvent.click(paidWord(E("lab"))!);
    const line = await waitFor(() => { const el = info().querySelector<HTMLElement>("[data-bill]"); expect(el).toBeTruthy(); return el!; });
    expect(line.dataset.bill).toBe("ABCD1234-0001");
    expect(line.textContent).toMatch(/^счёт ABCD1234-0001 · Max 5x · \$100 · \d+ \S+ — \d+ \S+$/);
    // тариф из счёта записан в ресурс
    expect((await ask(keysList, {})).keys.find((k) => k.name === E("lab"))!.tier).toBe("5x");
  });

  it("16 · счёт — для любого вида: счёт OpenAI ложится на ресурс ChatGPT с этой почтой, хотя той же почтой заведён аккаунт Claude; квитанция Google Play — на ресурс Gemini", async () => {
    const text = bill("OpenAI, LLC", "team@example.com", ["ChatGPT Pro Subscription", "Dec 1 - Jan 1, 2027", "Amount due $200.00 USD"]);
    vi.mocked(pdfText).mockResolvedValue(text);
    page();
    await drawn();
    const TEAM = "chatgpt/team@example.com";
    expect(paidWord(TEAM)).toBeNull();
    upload();
    expect(await screen.findByText(/^Счёт ABCD1234-0001: team · /)).toBeTruthy();
    await waitFor(() => expect(paidWord(TEAM)?.textContent).toMatch(/^продление \d/));
    const all = await plans();
    expect(all.find((p) => p.account === TEAM)!.bill).toMatchObject({ account: TEAM, tier: "ChatGPT Pro", amount: 200, currency: "USD" });
    // аккаунт Claude с той же почтой счёт не получил
    expect(all.find((p) => p.account === E("team"))!.bill).toBeUndefined();
    vi.mocked(pdfText).mockResolvedValue(["Google Play", "Your account: lab.g@example.com", "Order number: GPA.3312-0001", "Google AI Ultra", "automatically renew on Jan 1, 2027", "Total ₺8,999.99"].join("\n"));
    upload();
    expect(await screen.findByText(/^Счёт GPA\.3312-0001: lab\.g · /)).toBeTruthy();
    await waitFor(() => expect(paidWord(E("lab.g"))?.textContent).toMatch(/^продление \d/));
    fireEvent.click(paidWord(E("lab.g"))!);
    await waitFor(() => expect(info().querySelector("[data-bill]")?.textContent).toMatch(/· Google AI Ultra · 8999\.99 TRY ·/));
  });

  it("17 · не админу платёж и счёт не записать: кнопок «Оплатил и отменил», «Записать» и загрузки счёта нет, поле «платёж был» закрыто; листать и менять масштаб можно", async () => {
    // источник: договор — strategy.set и strategy.bill только админу флота
    page();
    await drawn();
    expect(document.querySelector('[data-card="plan"] [aria-label="Загрузить счёт"]')).toBeTruthy();
    act(() => useFleet.setState((s) => ({ you: { ...s.you!, admin: false } })));
    await waitFor(() => expect(document.querySelector('[data-card="plan"] [aria-label="Загрузить счёт"], [data-card="plan"] input[type="file"]')).toBeNull());
    fireEvent.click(document.querySelector('.cal-row[data-account] [data-mark="10x"]')!);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toMatch(/ · повысить до 10x/));
    expect(info().querySelector('[data-act="paid-now"], [data-act="paid-set"]')).toBeNull();
    expect(info().querySelector<HTMLInputElement>('input[type="datetime-local"]')!.disabled).toBe(true);
    fireEvent.click(paidWord(E("lab"))!);
    await waitFor(() => expect(info().querySelector<HTMLInputElement>('input[type="datetime-local"]')!.disabled).toBe(true));
    expect(info().querySelector('[data-act="paid-set"]')).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "5 недель" }));
    await waitFor(() => expect(days()).toHaveLength(35));
  });
});

describe("экран «План»: длинные имена", () => {
  // чьё: слово сессии дизайна 6 дек. — на живом флоте имена ресурсов — почты в пятнадцать знаков и длиннее; срок у имени не режется
  it("19 · имя в пятнадцать знаков и длиннее: срок стоит у имени целиком — «до», «нужен срок», «продление» с числом; полное имя — в подсказке имени; у двух имён общее начало", async () => {
    page();
    await drawn();
    const long = calRows().filter((r) => resourceLabel(r.dataset.account!).length >= 15);
    expect(long.length).toBeGreaterThanOrEqual(3);
    const labels = long.map((r) => resourceLabel(r.dataset.account!));
    expect(labels.some((a, i) => labels.some((b, j) => i !== j && a.slice(0, 10) === b.slice(0, 10)))).toBe(true);
    for (const r of long) {
      const name = r.querySelector<HTMLElement>(".cal-who b")!, paid = r.querySelector<HTMLElement>(".cal-who [data-paid]")!;
      expect(name.textContent).toBe(resourceLabel(r.dataset.account!));
      expect(name.title).toBe(r.dataset.account);
      expect(paid.textContent).toMatch(/^(нужен срок|(до|кончилась|продление) \d{1,2} [а-я]+\.?)$/);
    }
    // три разных срока: у Claude — записанный и незаписанный, у Gemini — день продления из счёта
    expect(new Set(long.map((r) => r.querySelector("[data-paid]")!.textContent.split(" ")[0]))).toEqual(new Set(["до", "нужен", "продление"]));
  });
});

describe("мок плана отвечает договору", () => {
  it("18 · strategy.get на отрезке: по каждому ресурсу любого вида — полосы его вида; недели — целиком каждая, что задевает отрезок, и в прошлом; граница подписки руками — strategy.set с явными полями", async () => {
    const span = { from: Date.now() - 30 * DAY, to: Date.now() - 20 * DAY };
    const past = await plans(span);
    expect(new Set(past.map((p) => p.lanes.map((l) => l.name).join()))).toEqual(new Set(KINDS.map((kind) => barsOf(kind).map((b) => b.name).join())));
    const gpt = past.find((p) => p.account === GPT)!;
    const weeks = gpt.lanes[0].windows;
    expect(weeks.length).toBeGreaterThanOrEqual(2);
    expect(weeks[0].from).toBeLessThanOrEqual(span.from);
    expect(weeks.at(-1)!.to).toBeGreaterThanOrEqual(span.to);
    for (const w of weeks) expect(w.to - w.from).toBe(7 * DAY);
    // границы подписки руками — ресурсу любого вида: день продления сдвигается
    const day = (t: number) => new Date(t).toISOString().slice(0, 10);
    await ask(strategySet, { account: GPT, start: day(Date.now() + DAY), end: day(Date.now() + 31 * DAY), tier: "ChatGPT Pro", amount: 200, currency: "USD" });
    const now = (await plans()).find((p) => p.account === GPT)!;
    expect(now.bill).toMatchObject({ start: day(Date.now() + DAY), end: day(Date.now() + 31 * DAY) });
    expect(now.bill!.invoice).toBeUndefined();
    expect(now.paid).toBe(Date.parse(`${day(Date.now() + 31 * DAY)}T00:00:00Z`) + DAY);
    // запись с началом раньше действующей — отказ
    expect(await waitFor(() => apiModule.api.call(strategySet, { account: GPT, start: day(Date.now() - 40 * DAY), end: day(Date.now() - 10 * DAY), tier: "ChatGPT Pro", amount: 200, currency: "USD" }).then(() => "принято", (e: { word?: string }) => e.word))).toBe("stale");
  });
});

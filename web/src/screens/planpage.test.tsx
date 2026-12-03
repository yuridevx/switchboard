/// <reference types="node" />
// Тесты страницы «Флот → План»: календарь недель лимита аккаунтов Claude на моке флота — строка на каждый аккаунт с принятым токеном, ленты окон,
// пояснение по нажатию, выключатель «в плане», номер очереди траты, выжженная неделя ждёт сброса; у аккаунта в плане с записанным платежом —
// «оплачено до», кенсел, дни без подписки и платёж. Счетов, апгрейда и отката на странице нет.
import { strategyBill, strategyGet, strategySet, type PlanAccount } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { pdfText } from "../lib/pdf.ts";
import type { Mock } from "../mock/fleet.ts";
import { useFleet } from "../store/fleet.ts";
import { Accounts } from "./fleet/Accounts.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

// pdf.js в DOM теста не гоняется: текст, вынутый из файла, задаёт тест
vi.mock("../lib/pdf.ts", () => ({ pdfText: vi.fn() }));
const BILL = ["Invoice number ABCD1234-0001", "Date of issue December 1, 2026", "lab@example.com", "Claude Ultra", "Dec 1 - Jan 1, 2027", "Amount due $200.00 USD"].join("\n");

let mock: Mock;
function page(part: "plan" | "accounts" = "plan") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider env="test"><Notifications /><QueryClientProvider client={qc}><MemoryRouter><Accounts part={part} /></MemoryRouter></QueryClientProvider></MantineProvider>);
}
const called = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
/** Подменить ответ одного запроса, взяв за основу настоящий ответ мока. */
function remap(name: string, reply: (real: any) => unknown) {
  const real = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def.name === name ? real(def, input).then(reply) : real(def, input))) as never);
}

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

const DAY = 24 * 60 * 60_000;
/** Горизонт календаря страницы: с полуночи сегодня на 35 дней. */
const span = () => { const start = new Date(Date.now()).setHours(0, 0, 0, 0); return { start, end: start + 35 * DAY }; };
/** Подписка аккаунта в плане кончилась: идущего окна у него нет. */
const dark = (p: PlanAccount, now: number) => p.on && p.paid !== undefined && p.paid <= now;
const short = (name: string) => name.split("@")[0]!;
const calRows = () => [...document.querySelectorAll<HTMLElement>('[data-card="calendar"] .cal-row[data-account]')];
const cal = (s: string) => document.querySelector<HTMLElement>(`.cal-row[data-account="${s}@example.com"]`);
const toggle = (el: HTMLElement | null) => el!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const info = () => document.querySelector<HTMLElement>('[data-card="info"]')!;
const plans = async () => (await waitFor(() => apiModule.api.call(strategyGet, {}))).accounts;
/** Аккаунты со строкой: негодный токен (team) на странице плана не стоит. */
const shown = (all: PlanAccount[]) => all.filter((p) => p.account !== "team@example.com");
/** Страница дорисована: ответила машина (строки негодного токена нет) и стратегия (окна на месте). */
const drawn = () => waitFor(() => {
  expect(calRows().length).toBeGreaterThan(0);
  expect(cal("team")).toBeNull();
  expect(document.querySelector(".gl-win.live")).toBeTruthy();
});
/** Строка как её видит человек: окна ленты. */
const look = (r: HTMLElement) => [...r.querySelectorAll<HTMLElement>(".gl-win")].map((e) => `${e.dataset.span}${e.classList.contains("live") ? "*" : ""}`);

describe("план подписок", () => {
  it("1 · строка на каждый аккаунт Claude с принятым токеном, и вне плана; строки стоят по времени ближайшего сброса недели из ответа strategy.get", async () => {
    // источник: чьё: код — PlanPage ставит строки по ближайшему сбросу; слово пользователя 1 дек. — аккаунт вне плана остаётся в графике
    const all = shown(await plans());
    const now = Date.now();
    const first = (p: PlanAccount) => p.windows.find((w) => w.to > now)?.to ?? Infinity;
    const want = [...all].sort((a, b) => first(a) - first(b) || a.account.localeCompare(b.account)).map((p) => p.account);
    expect(want).toHaveLength(19);
    // в строках — и аккаунты вне плана
    expect(all.filter((p) => !p.on).length).toBeGreaterThan(0);
    // порядок по сбросу — не порядок имён: проверка не проходит сама собой
    expect(want).not.toEqual([...want].sort());
    page();
    await drawn();
    expect(calRows().map((r) => r.dataset.account)).toEqual(want);
    expect(calRows().map((r) => r.dataset.plan)).toEqual(want.map((n) => (all.find((p) => p.account === n)!.on ? "on" : "off")));
  });

  it("2 · лента: блок на каждую неделю лимита из ответа службы в горизонте 35 дней; идущее окно у аккаунта одно и отмечено live; окна страница берёт из ответа, а не считает сама", async () => {
    // источник: чьё: код — окна считает служба плана, страница их только рисует
    let got: PlanAccount[] = [];
    // у lab из ответа убрано следующее окно, у core окон нет вовсе: страница рисует то, что пришло
    remap("strategy.get", (r: { accounts: PlanAccount[] }) => {
      const t = Date.now();
      got = r.accounts.map((p) => (p.account === "lab@example.com" ? { ...p, windows: p.windows.filter((w) => w.from <= t) } : p.account === "core@example.com" ? { ...p, windows: [] } : p));
      return { accounts: got };
    });
    page();
    await drawn();
    const { start, end } = span(), now = Date.now();
    for (const p of shown(got)) {
      const r = cal(short(p.account))!;
      const inside = p.windows.filter((w) => w.to > start && w.from < end);
      expect(look(r), p.account).toEqual(inside.map((w) => (w.from <= now && w.to > now && !dark(p, now) ? "week*" : "week")));
      expect(r.querySelectorAll(".gl-win.live"), p.account).toHaveLength(p.account === "core@example.com" || dark(p, now) ? 0 : 1);
    }
    expect(look(cal("lab")!)).toEqual(["week*"]);
    expect(look(cal("yuri")!).length).toBeGreaterThan(1);
  });

  it("3 · апгрейда и отката на странице нет: ни флажков, ни блоков 5x, ни пометок «нужен счёт»", async () => {
    // источник: слово пользователя 3 дек. — апгрейд с $100 счётчик не обнуляет; план — «200 + ресеты + вейт»
    page();
    await drawn();
    expect(document.querySelector('.cal-point, [data-point], [data-needbill], .gl-win.low, .gl-win[data-span="5x"]')).toBeNull();
    expect(info().textContent).not.toMatch(/апгрейд|откат|5x/);
  });

  it("3а · неделя выжжена — идущий блок помечен wait и подписан «ждёт» со временем до сброса; у невыжженной — процент потраченного", async () => {
    // источник: слово пользователя 3 дек. — «вейт»: лимит выжжен — аккаунт ждёт сброса недели
    remap("account.list", (r: { accounts: Array<{ name: string; limits: Array<{ name: string; used: number }> }> }) => ({
      ...r, accounts: r.accounts.map((a) => (a.name === "lab@example.com" ? { ...a, limits: a.limits.map((l) => (l.name === "seven_day" ? { ...l, used: 1 } : l)) } : a)),
    }));
    page();
    await drawn();
    const live = (who: string) => cal(who)!.querySelector<HTMLElement>(".gl-win.live")!;
    await waitFor(() => expect(live("lab").classList.contains("wait")).toBe(true));
    expect(live("lab").querySelector("em")!.textContent).toMatch(/^ждёт \d/);
    expect(live("lab").getAttribute("aria-label")).toMatch(/ждёт сброса$/);
    expect(live("yuri").classList.contains("wait")).toBe(false);
    expect(live("yuri").querySelector("em")!.textContent).toBe("47%");
    expect(document.querySelectorAll(".cal-row[data-account] .gl-win.wait")).toHaveLength(1);
  });

  it("4 · нажатие на блок — пояснение с именем аккаунта и «неделя лимита»; нажатие мимо — снова легенда", async () => {
    // источник: чьё: код — пояснение под календарём по нажатию
    page();
    await drawn();
    expect(info().querySelector(".cal-legend")).toBeTruthy();
    const week = document.querySelector<HTMLElement>('.cal-row[data-account] .gl-win[data-span="week"]')!;
    fireEvent.click(week);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe(`${short(week.closest<HTMLElement>(".cal-row")!.dataset.account!)} · неделя лимита`));
    expect(info().querySelector(".cal-legend")).toBeNull();
    expect(week.classList.contains("sel")).toBe(true);
    fireEvent.click(document.querySelectorAll<HTMLElement>(".cal-row.head .cal-day")[5]!);
    await waitFor(() => expect(info().querySelector(".cal-legend")).toBeTruthy());
  });

  it("5 · выключатель «в плане» шлёт strategy.set: строка остаётся на месте со всеми окнами, data-plan off, без черты темпа и номера очереди; включили — снова on; аккаунт вне плана встаёт в план без счёта", async () => {
    // источник: слово пользователя 1 дек. — выключенный из плана остаётся в графике с информацией; слово пользователя 3 дек. — счетов у плана нет
    page();
    await drawn();
    const order = calRows().map((r) => r.dataset.account);
    // lab — в плане без записанного платежа: его окна от плана не зависят
    const who = "lab";
    const was = look(cal(who)!);
    expect(was.length).toBeGreaterThan(0);
    // в плане: на идущем окне черта темпа и номер очереди — выключатель их действительно снимает
    expect(cal(who)!.querySelector(".gl-win.live .gl-pace")).toBeTruthy();
    expect(cal(who)!.querySelector(".gl-win.live .gl-rank")).toBeTruthy();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(toggle(cal(who)));
    await waitFor(() => expect(cal(who)!.dataset.plan).toBe("off"));
    expect(called(spy, strategySet)).toEqual([{ account: `${who}@example.com`, on: false }]);
    await waitFor(() => expect(cal(who)!.querySelector(".gl-pace, .gl-rank, .gl-lag")).toBeNull());
    const r = cal(who)!;
    expect(r.classList.contains("off")).toBe(true);
    expect(calRows().map((x) => x.dataset.account)).toEqual(order);
    expect(look(r)).toEqual(was);
    // потраченное у идущего окна видно и вне плана
    expect(r.querySelector(".gl-win.live .gl-fill")).toBeTruthy();
    expect(toggle(r).checked).toBe(false);
    fireEvent.click(toggle(r));
    await waitFor(() => expect(cal(who)!.dataset.plan).toBe("on"));
    expect(called(spy, strategySet)[1]).toEqual({ account: `${who}@example.com`, on: true });
    expect(cal(who)!.classList.contains("off")).toBe(false);
    expect(calRows().map((x) => x.dataset.account)).toEqual(order);
    // work никогда не был в плане: выключатель открыт
    expect(cal("work")!.dataset.plan).toBe("off");
    expect(toggle(cal("work")).disabled).toBe(false);
    fireEvent.click(toggle(cal("work")));
    await waitFor(() => expect(cal("work")!.dataset.plan).toBe("on"));
    expect(called(spy, strategySet)[2]).toEqual({ account: "work@example.com", on: true });
  });

  it("8 · не админу выключатели недоступны", async () => {
    // источник: договор — strategy.set только админу флота
    page();
    await drawn();
    act(() => useFleet.setState((s) => ({ you: { ...s.you!, admin: false } })));
    const toggles = [...document.querySelectorAll<HTMLInputElement>('[data-card="plan"] input[type="checkbox"]')];
    expect(toggles.length).toBe(15 + 4);
    for (const t of toggles) expect(t.disabled).toBe(true);
  });

  it("9 · номера очереди траты у идущих окон аккаунтов плана — от 1 без пропусков, в порядке секции «В плане» вкладки «Аккаунты»", async () => {
    // источник: слово пользователя 1 дек. — вопрос об относительном ранге на использование
    // машина отдаёт аккаунты в обратном порядке: номер берётся из порядка машины, а не из порядка строк календаря или имён
    remap("account.list", (r: { accounts: { name: string }[] }) => ({ ...r, accounts: [...r.accounts].reverse() }));
    page("accounts");
    const queue = await waitFor(() => {
      const names = [...document.querySelectorAll<HTMLElement>('[data-section="plan"] .cp-row[data-account]')].map((e) => e.dataset.account!);
      expect(names).toHaveLength(15);
      expect(document.querySelector(".cp-row.bad")).toBeTruthy();
      return names;
    });
    cleanup();
    page();
    await drawn();
    // аккаунт, чья подписка кончилась, идущего окна не имеет — номера у него нет; мок машины ставит его в очередь как прочих
    const out = new Set((await plans()).filter((p) => dark(p, Date.now())).map((p) => p.account));
    expect(out.size).toBeGreaterThan(0);
    const ranked = calRows().filter((r) => r.dataset.plan === "on" && !out.has(r.dataset.account!)).map((r) => ({ name: r.dataset.account!, rank: Number(r.querySelector<HTMLElement>(".gl-win.live .gl-rank")?.dataset.rank) }));
    expect(ranked).toHaveLength(15 - out.size);
    expect(ranked.map((x) => x.rank).sort((a, b) => a - b)).toEqual(queue.map((n, i) => (out.has(n) ? 0 : i + 1)).filter(Boolean));
    expect([...ranked].sort((a, b) => a.rank - b.rank).map((x) => x.name)).toEqual(queue.filter((n) => !out.has(n)));
    // порядок очереди — не порядок строк календаря и не порядок имён
    expect(ranked.map((x) => x.name)).not.toEqual(queue);
    expect(queue).not.toEqual([...queue].sort());
    // у каждого идущего окна плана — заливка и черта темпа; номер только у идущего окна, у строк вне плана — ни номера, ни черты
    for (const r of calRows()) {
      const on = r.dataset.plan === "on" && !out.has(r.dataset.account!);
      expect(r.querySelectorAll(".gl-rank").length, r.dataset.account).toBe(on ? 1 : 0);
      expect(r.querySelectorAll(".gl-pace").length, r.dataset.account).toBe(on ? 1 : 0);
      if (on) expect(r.querySelector(".gl-win.live .gl-fill"), r.dataset.account).toBeTruthy();
    }
  });

  it("10 · аккаунт в плане с платежом: у имени «до» и число; ✕ стоит в часе «оплачено до», штриховка — от него до часа платежа, $ — в часе платежа; без платежа — «нужен срок» и ни одной отметки; вне плана отметок и срока нет; подписка кончилась — «кончилась», идущего окна нет", async () => {
    // источник: слово пользователя 3 дек. — «отображение до какого числа биллинг, где кенсел, где платёж»
    const all = await plans(), now = Date.now(), { start, end } = span();
    page();
    await drawn();
    const paidWord = (who: string) => cal(who)!.querySelector<HTMLElement>("[data-paid]");
    const left = (el: Element) => parseFloat((el as HTMLElement).style.left);
    const x = (t: number) => ((t - start) / (end - start)) * 100;
    const inside = all.filter((p) => p.on && p.paid! > now && p.paid! < end && p.pay! < end);
    expect(inside.length).toBeGreaterThan(3);
    for (const p of inside) {
      const r = cal(short(p.account))!;
      expect(paidWord(short(p.account))!.textContent, p.account).toMatch(/^до \d/);
      expect(left(r.querySelector('[data-mark="cancel"]')!), p.account).toBeCloseTo(x(p.paid!), 3);
      expect(left(r.querySelector('[data-mark="pay"]')!), p.account).toBeCloseTo(x(p.pay!), 3);
      const gap = r.querySelector<HTMLElement>('[data-span="dark"]')!;
      expect(left(gap), p.account).toBeCloseTo(x(p.paid!), 3);
      expect(parseFloat(gap.style.width), p.account).toBeCloseTo(x(p.pay!) - x(p.paid!), 3);
      // в днях без подписки окон нет
      expect(p.windows.some((w) => w.from < p.pay! && w.to > p.paid!), p.account).toBe(false);
    }
    expect(paidWord("lab")!.textContent).toBe("нужен срок");
    expect(cal("lab")!.querySelector("[data-mark], [data-span=dark]")).toBeNull();
    expect(cal("work")!.querySelector("[data-paid], [data-mark], [data-span=dark]")).toBeNull();
    const gone = all.find((p) => dark(p, now))!;
    expect(paidWord(short(gone.account))!.textContent).toMatch(/^кончилась \d/);
    expect(cal(short(gone.account))!.querySelector(".gl-win.live")).toBeNull();
  });

  it("11 · нажатие на $ — пояснение «платёж $200» с кнопкой; кнопка шлёт strategy.set с часом нажатия; у имени — новое число, ✕ — в новом «оплачено до»", async () => {
    // источник: дизайн plan-cancel — «Оплатил и отменил»: флот записывает час платежа, срок считает служба
    page();
    await drawn();
    const who = short((await plans()).find((p) => p.on && p.paid! > Date.now() && p.pay! < span().end)!.account);
    const before = cal(who)!.querySelector("[data-paid]")!.textContent;
    fireEvent.click(cal(who)!.querySelector('[data-mark="pay"]')!);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe(`${who} · платёж $200`));
    const spy = vi.spyOn(apiModule.api, "call");
    const t0 = Date.now();
    fireEvent.click(info().querySelector('[data-act="paid-now"]')!);
    await waitFor(() => expect(called(spy, strategySet)).toHaveLength(1));
    const sent = called(spy, strategySet)[0];
    expect(sent).toMatchObject({ account: `${who}@example.com`, on: true });
    expect(sent.since).toBeGreaterThanOrEqual(t0);
    expect(sent.since).toBeLessThanOrEqual(Date.now());
    await waitFor(() => expect(cal(who)!.querySelector("[data-paid]")!.textContent).not.toBe(before));
    const p = (await plans()).find((a) => a.account === `${who}@example.com`)!;
    expect(p.paid).toBeGreaterThan(sent.since + 27 * DAY);
    expect(info().querySelector(".cal-legend")).toBeTruthy();
  });

  it("12 · нажатие на «нужен срок» — поле «платёж был»; пустое поле кнопку не открывает; записанный час уходит в strategy.set, у аккаунта появляются срок и отметки", async () => {
    // источник: дизайн plan-cancel — первый раз человек вводит, когда был последний платёж
    page();
    await drawn();
    fireEvent.click(cal("lab")!.querySelector("[data-paid]")!);
    const field = await waitFor(() => { const el = info().querySelector<HTMLInputElement>('input[type="datetime-local"]'); expect(el).toBeTruthy(); return el!; });
    const save = () => info().querySelector<HTMLButtonElement>('[data-act="paid-set"]')!;
    expect(save().disabled).toBe(true);
    const when = new Date(Date.now() - 20 * DAY);
    const text = new Date(when.getTime() - when.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    fireEvent.change(field, { target: { value: text } });
    await waitFor(() => expect(save().disabled).toBe(false));
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(save());
    await waitFor(() => expect(called(spy, strategySet)).toEqual([{ account: "lab@example.com", on: true, since: Date.parse(text) }]));
    await waitFor(() => expect(cal("lab")!.querySelector("[data-paid]")!.textContent).toMatch(/^до \d/));
    expect(cal("lab")!.querySelector('[data-mark="cancel"]')).toBeTruthy();
  });

  it("13 · не админу платёж не записать: кнопки «Оплатил и отменил» нет, поле «платёж был» закрыто", async () => {
    // источник: договор — strategy.set только админу флота
    page();
    await drawn();
    act(() => useFleet.setState((s) => ({ you: { ...s.you!, admin: false } })));
    fireEvent.click(document.querySelector('.cal-row[data-account] [data-mark="pay"]')!);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toMatch(/платёж \$200$/));
    expect(info().querySelector('[data-act="paid-now"]')).toBeNull();
    fireEvent.click(cal("lab")!.querySelector("[data-paid]")!);
    await waitFor(() => expect(info().querySelector<HTMLInputElement>('input[type="datetime-local"]')!.disabled).toBe(true));
    expect(info().querySelector('[data-act="paid-set"]')).toBeNull();
  });

  it("14 · загрузка счёта: strategy.bill получает текст из файла, уведомление называет номер и аккаунт; у аккаунта в плане вместо «нужен срок» — «до» и число; в пояснении срока — счёт: номер, план, сумма, период", async () => {
    // источник: слово пользователя 3 дек. — «верни парсинг инвойсов», «инвойсы должны быть полностью распознаны и заполнены»
    vi.mocked(pdfText).mockResolvedValue(BILL);
    page();
    await drawn();
    expect(cal("lab")!.querySelector("[data-paid]")!.textContent).toBe("нужен срок");
    const spy = vi.spyOn(apiModule.api, "call");
    const input = document.querySelector<HTMLInputElement>('[data-card="plan"] .cp-head input[type="file"]')!;
    const file = new File(["%PDF-1.4"], "invoice.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(called(spy, strategyBill)).toEqual([{ text: BILL }]));
    expect(vi.mocked(pdfText).mock.calls).toEqual([[file]]);
    expect(await screen.findByText(/^Счёт ABCD1234-0001: lab · /)).toBeTruthy();
    await waitFor(() => expect(cal("lab")!.querySelector("[data-paid]")!.textContent).toMatch(/^до \d/));
    fireEvent.click(cal("lab")!.querySelector("[data-paid]")!);
    const line = await waitFor(() => { const el = info().querySelector<HTMLElement>("[data-bill]"); expect(el).toBeTruthy(); return el!; });
    expect(line.dataset.bill).toBe("ABCD1234-0001");
    expect(line.textContent).toMatch(/^счёт ABCD1234-0001 · Max 20x · \$200 · \d+ \S+ — \d+ \S+$/);
    // у аккаунта без счёта строки счёта в пояснении нет
    fireEvent.click(cal("work")!.querySelector(".gl-win")!);
    expect(info().querySelector("[data-bill]")).toBeNull();
  });

  it("15 · не админу счёт не загрузить: кнопки загрузки нет", async () => {
    // источник: договор — strategy.bill только админу флота
    page();
    await drawn();
    expect(document.querySelector('[data-card="plan"] [aria-label="Загрузить счёт"]')).toBeTruthy();
    act(() => useFleet.setState((s) => ({ you: { ...s.you!, admin: false } })));
    await waitFor(() => expect(document.querySelector('[data-card="plan"] [aria-label="Загрузить счёт"], [data-card="plan"] input[type="file"]')).toBeNull());
  });
});

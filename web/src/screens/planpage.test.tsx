/// <reference types="node" />
// Тесты страницы «Флот → План»: календарь подписок Claude на моке флота — строка на каждый аккаунт с принятым токеном, ленты окон, флажки шагов,
// пояснение по нажатию, выключатель «в плане», номер очереди траты, пометки и загрузка счёта. PDF в тесте не разбирается: текст счёта отдаёт подменённый pdfText.
import { strategyBill, strategyGet, strategySet, type PlanAccount, type PlanWindow } from "@sb/protocol";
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
/** Горизонт календаря страницы: с полуночи сегодня на 14 дней. */
const span = () => { const start = new Date(Date.now()).setHours(0, 0, 0, 0); return { start, end: start + 14 * DAY }; };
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
/** Строка как её видит человек: окна, флажки, пометка счёта. */
const look = (r: HTMLElement) => ({
  spans: [...r.querySelectorAll<HTMLElement>(".gl-win")].map((e) => `${e.dataset.span}${e.classList.contains("live") ? "*" : ""}`),
  points: [...r.querySelectorAll<HTMLElement>(".cal-point")].map((e) => e.dataset.point),
  bill: r.querySelector<HTMLElement>("[data-needbill]")?.dataset.needbill,
});
const pdf = (name = "invoice.pdf") => new File(["%PDF-1.4"], name, { type: "application/pdf" });
const BILL = ["Invoice number ABCD1234-0001", "Date of issue December 1, 2026", "crm@example.com", "Claude Ultra", "Dec 1 - Jan 1, 2027", "Amount due $200.00 USD"].join("\n");

describe("план подписок", () => {
  it("1 · строка на каждый аккаунт Claude с принятым токеном, и вне плана; строки стоят по времени ближайшего шага из ответа strategy.get", async () => {
    // источник: чьё: код — PlanPage ставит строки по ближайшему событию в горизонте календаря; слово пользователя 1 дек. — аккаунт вне плана остаётся в графике
    const all = shown(await plans());
    const { start, end } = span(), now = Date.now();
    const first = (p: PlanAccount) => p.steps.filter((s) => s.at > start && s.at < end).find((s) => s.at > now)?.at ?? Infinity;
    const want = [...all].sort((a, b) => first(a) - first(b) || a.account.localeCompare(b.account)).map((p) => p.account);
    expect(want).toHaveLength(19);
    // в строках — и аккаунты без счёта (вне плана)
    expect(all.filter((p) => !p.on).length).toBeGreaterThan(0);
    // порядок по шагу — не порядок имён: проверка не проходит сама собой
    expect(want).not.toEqual([...want].sort());
    page();
    await drawn();
    expect(calRows().map((r) => r.dataset.account)).toEqual(want);
    expect(calRows().map((r) => r.dataset.plan)).toEqual(want.map((n) => (all.find((p) => p.account === n)!.on ? "on" : "off")));
    expect(document.querySelector('[data-card="off"], .cal-off-item')).toBeNull();
  });

  it("2 · лента: окна 5x — низкими блоками, 10x — блоками «окно 10x»; идущее окно у аккаунта со счётом одно и отмечено live; ярус окна берёт из ответа службы", async () => {
    // источник: чьё: код — окна считает служба стратегии, страница их только рисует
    const { end } = span();
    let got: PlanAccount[] = [], flipped = -1;
    // у lab следующее окно 10x в ответе подменено на 5x: страница рисует ярус из ответа, а не свой
    remap("strategy.get", (r: { accounts: PlanAccount[] }) => {
      const t = Date.now();
      got = r.accounts.map((p) => {
        if (p.account !== "lab@example.com") return p;
        const i = (flipped = p.windows.findIndex((w) => w.from > t && w.tier === "10x" && w.from < end));
        return { ...p, windows: p.windows.map((w, k) => (k === i ? { ...w, tier: "5x" as const } : w)) };
      });
      return { accounts: got };
    });
    page();
    await drawn();
    const { start } = span();
    const kind = (w: PlanWindow) => (w.tier === "5x" ? "5x" : "week");
    for (const p of shown(got)) {
      const r = cal(short(p.account))!;
      const want = p.windows.filter((w) => w.to > start && w.from < end).map(kind);
      expect([...r.querySelectorAll<HTMLElement>(".gl-win")].map((e) => e.dataset.span), p.account).toEqual(want);
      expect(r.querySelectorAll(".gl-win.live"), p.account).toHaveLength(p.bill === "missing" ? 0 : 1);
    }
    expect(flipped).toBeGreaterThanOrEqual(0);
    expect(document.querySelector('.gl-win.burn, .gl-win[data-span="burn"]')).toBeNull();
  });

  it("3 · флажки: шаг up — data-point up, down — down; шаги за пределами 14 дней не нарисованы", async () => {
    // источник: чьё: код — горизонт календаря две недели, дальше ключевых точек не показываем
    const all = shown(await plans());
    const { start, end } = span();
    page();
    await drawn();
    let beyond = 0;
    for (const p of all) {
      const inside = p.steps.filter((s) => s.at > start && s.at < end);
      beyond += p.steps.length - inside.length;
      expect([...cal(short(p.account))!.querySelectorAll<HTMLElement>(".cal-point")].map((e) => e.dataset.point), p.account).toEqual(inside.map((s) => s.kind));
    }
    expect(beyond).toBeGreaterThan(0);
    expect(document.querySelectorAll('.cal-point[data-point="up"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('.cal-point[data-point="down"]').length).toBeGreaterThan(0);
  });

  it("4 · нажатие на флажок отката — пояснение с именем аккаунта и «откат»; на блок 10x — «окно 10x»; нажатие мимо — снова легенда", async () => {
    // источник: чьё: код — пояснение под календарём по нажатию
    page();
    await drawn();
    expect(info().querySelector(".cal-legend")).toBeTruthy();
    const down = document.querySelector<HTMLElement>('.cal-row[data-account] .cal-point[data-point="down"]')!;
    const who = short(down.closest<HTMLElement>(".cal-row")!.dataset.account!);
    fireEvent.click(down);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe(`${who} · откат`));
    expect(info().querySelector(".cal-legend")).toBeNull();
    const week = document.querySelector<HTMLElement>('.cal-row[data-account] .gl-win[data-span="week"]')!;
    fireEvent.click(week);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe(`${short(week.closest<HTMLElement>(".cal-row")!.dataset.account!)} · окно 10x`));
    fireEvent.click(document.querySelectorAll<HTMLElement>(".cal-row.head .cal-day")[5]!);
    await waitFor(() => expect(info().querySelector(".cal-legend")).toBeTruthy());
    expect(info().querySelector("b:not(.you)")?.textContent ?? "").not.toMatch(/·/);
  });

  it("5 · выключатель «в плане» шлёт strategy.set: строка остаётся на месте со всеми окнами и флажками, data-plan off, без черты темпа и номера очереди; включили — снова on; у аккаунта без счёта выключатель заперт", async () => {
    // источник: слово пользователя 1 дек. — выключенный из плана остаётся в графике с информацией; в план встаёт аккаунт со счётом (договор strategy.set)
    page();
    await drawn();
    const order = calRows().map((r) => r.dataset.account);
    // аккаунт плана со счётом и флажком в горизонте: проверка видит, что флажки остались
    const who = short(calRows().find((r) => r.dataset.plan === "on" && r.querySelector(".cal-point") && !r.querySelector("[data-needbill]"))!.dataset.account!);
    const was = look(cal(who)!);
    expect(was.spans.length).toBeGreaterThan(0);
    expect(was.points.length).toBeGreaterThan(0);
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
    expect(toggle(r).disabled).toBe(false);
    expect(toggle(cal("work")).disabled).toBe(true);
    fireEvent.click(toggle(r));
    await waitFor(() => expect(cal(who)!.dataset.plan).toBe("on"));
    expect(called(spy, strategySet)[1]).toEqual({ account: `${who}@example.com`, on: true });
    expect(cal(who)!.classList.contains("off")).toBe(false);
    expect(calRows().map((x) => x.dataset.account)).toEqual(order);
  });

  it("6 · пометка «счёт»: у аккаунта с устаревшим счётом и у аккаунтов без счёта — в их строке календаря", async () => {
    // источник: слово пользователя 1 дек. — «должно показывать, какие аккаунтам инвойсы надо подгрузить»
    const all = await plans();
    page();
    await drawn();
    // негодный токен (team) на странице плана не стоит нигде
    expect(cal("team")).toBeNull();
    for (const p of shown(all)) {
      const mark = cal(short(p.account))!.querySelector<HTMLElement>("[data-needbill]");
      if (p.bill === "ok") expect(mark, p.account).toBeNull();
      else expect(mark?.dataset.needbill, p.account).toBe(p.bill);
    }
    expect(cal("ops")!.querySelector("[data-needbill]")!.getAttribute("data-needbill")).toBe("stale");
    for (const s of ["work", "crm", "ext", "sup"]) {
      expect(cal(s)!.querySelector("[data-needbill]")!.getAttribute("data-needbill"), s).toBe("missing");
      expect(cal(s)!.dataset.plan, s).toBe("off");
    }
  });

  it("7 · загрузка счёта: strategy.bill получает текст из файла, уведомление называет номер счёта, аккаунт без счёта встаёт в план", async () => {
    // источник: слово пользователя 1 дек. — «всё, что мне надо — загружать последние инвойсы»
    vi.mocked(pdfText).mockResolvedValue(BILL);
    page();
    await drawn();
    expect(toggle(cal("crm")).disabled).toBe(true);
    const spy = vi.spyOn(apiModule.api, "call");
    const input = document.querySelector<HTMLInputElement>('[data-card="plan"] .cp-head input[type="file"]')!;
    const file = pdf();
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(called(spy, strategyBill)).toEqual([{ text: BILL }]));
    expect(vi.mocked(pdfText).mock.calls).toEqual([[file]]);
    expect(await screen.findByText(/^Счёт ABCD1234-0001: crm · 10x/)).toBeTruthy();
    await waitFor(() => expect(cal("crm")!.querySelector("[data-needbill]")).toBeNull());
    expect(toggle(cal("crm")).disabled).toBe(false);
    fireEvent.click(toggle(cal("crm")));
    await waitFor(() => expect(cal("crm")!.dataset.plan).toBe("on"));
    expect(called(spy, strategySet)).toEqual([{ account: "crm@example.com", on: true }]);
  });

  it("7а · счёт из пометки аккаунта: файл уходит тем же путём; служба не распознала текст — уведомление об ошибке словами службы", async () => {
    // источник: слово пользователя 1 дек. — счёт загружается у аккаунта, которому он нужен; ошибка — словами
    vi.mocked(pdfText).mockResolvedValue("Receipt\nThank you for your purchase");
    page();
    await drawn();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.change(cal("work")!.querySelector<HTMLInputElement>("[data-needbill] input")!, { target: { files: [pdf()] } });
    await waitFor(() => expect(called(spy, strategyBill)).toEqual([{ text: "Receipt\nThank you for your purchase" }]));
    expect(await screen.findByText(/счёт не распознан/)).toBeTruthy();
    expect(screen.getByText(/Не получилось: strategy\.bill/)).toBeTruthy();
    expect(cal("work")!.querySelector("[data-needbill]")!.getAttribute("data-needbill")).toBe("missing");
  });

  it("8 · не админу выключатели и загрузка счёта недоступны", async () => {
    // источник: договор — strategy.set и strategy.bill только админу флота
    page();
    await drawn();
    act(() => useFleet.setState((s) => ({ you: { ...s.you!, admin: false } })));
    const toggles = [...document.querySelectorAll<HTMLInputElement>('[data-card="plan"] input[type="checkbox"]')];
    expect(toggles.length).toBe(15 + 4);
    for (const t of toggles) expect(t.disabled).toBe(true);
    expect(document.querySelector('[aria-label="Загрузить счёт"]')).toBeNull();
    expect(document.querySelector('[data-card="plan"] .cp-head input[type="file"]')).toBeNull();
    const bills = [...document.querySelectorAll<HTMLInputElement>('[data-card="plan"] [data-needbill] input[type="file"]')];
    expect(bills.length).toBe(5);
    for (const b of bills) expect(b.disabled).toBe(true);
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
    const ranked = calRows().filter((r) => r.dataset.plan === "on").map((r) => ({ name: r.dataset.account!, rank: Number(r.querySelector<HTMLElement>(".gl-win.live .gl-rank")?.dataset.rank) }));
    expect(ranked).toHaveLength(15);
    expect(ranked.map((x) => x.rank).sort((a, b) => a - b)).toEqual(queue.map((_, i) => i + 1));
    expect([...ranked].sort((a, b) => a.rank - b.rank).map((x) => x.name)).toEqual(queue);
    // порядок очереди — не порядок строк календаря и не порядок имён
    expect(ranked.map((x) => x.name)).not.toEqual(queue);
    expect(queue).not.toEqual([...queue].sort());
    // у каждого идущего окна плана — заливка и черта темпа; номер только у идущего окна, у строк вне плана — ни номера, ни черты
    for (const r of calRows()) {
      const on = r.dataset.plan === "on";
      expect(r.querySelectorAll(".gl-rank").length, r.dataset.account).toBe(on ? 1 : 0);
      expect(r.querySelectorAll(".gl-pace").length, r.dataset.account).toBe(on ? 1 : 0);
      if (on) expect(r.querySelector(".gl-win.live .gl-fill"), r.dataset.account).toBeTruthy();
    }
  });
});

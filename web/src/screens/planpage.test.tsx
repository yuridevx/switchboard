/// <reference types="node" />
// Тесты страницы «Флот → План»: календарь плана подписок Claude на моке флота — строки аккаунтов в плане, ленты окон, флажки шагов,
// пояснение по нажатию, выключатель «в плане», пометки и загрузка счёта. PDF в тесте не разбирается: текст счёта отдаёт подменённый pdfText.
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
function page() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider env="test"><Notifications /><QueryClientProvider client={qc}><MemoryRouter><Accounts part="plan" /></MemoryRouter></QueryClientProvider></MantineProvider>);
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
const off = (s: string) => document.querySelector<HTMLElement>(`[data-card="off"] .cal-off-item[data-account="${s}@example.com"]`);
const toggle = (el: HTMLElement | null) => el!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const info = () => document.querySelector<HTMLElement>('[data-card="info"]')!;
const plans = async () => (await waitFor(() => apiModule.api.call(strategyGet, {}))).accounts;
const drawn = () => waitFor(() => expect(calRows().length).toBeGreaterThan(0));
const pdf = (name = "invoice.pdf") => new File(["%PDF-1.4"], name, { type: "application/pdf" });
const BILL = ["Invoice number ABCD1234-0001", "Date of issue December 1, 2026", "crm@example.com", "Claude Ultra", "Dec 1 - Jan 1, 2027", "Amount due $200.00 USD"].join("\n");

describe("план подписок", () => {
  it("1 · строка на каждый аккаунт в плане; строки стоят по времени ближайшего шага из ответа strategy.get", async () => {
    // источник: чьё: код — PlanPage ставит строки по ближайшему событию в горизонте календаря
    const all = await plans();
    const { start, end } = span(), now = Date.now();
    const first = (p: PlanAccount) => p.steps.filter((s) => s.at > start && s.at < end).find((s) => s.at > now)?.at ?? Infinity;
    const want = all.filter((p) => p.on).sort((a, b) => first(a) - first(b) || a.account.localeCompare(b.account)).map((p) => p.account);
    expect(want).toHaveLength(15);
    // порядок по шагу — не порядок имён: проверка не проходит сама собой
    expect(want).not.toEqual([...want].sort());
    page();
    await drawn();
    expect(calRows().map((r) => r.dataset.account)).toEqual(want);
  });

  it("2 · лента: окна burn — блоками «выжечь», 5x — низкими, остальные — неделями; идущее окно одно и отмечено live; пометку burn берёт из ответа службы", async () => {
    // источник: чьё: код — окна и какое выжигать считает служба стратегии, страница их только рисует
    const { start, end } = span();
    // без подмены у night идёт окно «выжечь»: подмена действительно снимает пометку
    const t0 = Date.now();
    expect((await plans()).find((p) => p.account === "night@example.com")!.windows.some((w) => w.burn && w.from <= t0 && w.to > t0)).toBe(true);
    let got: PlanAccount[] = [];
    // night только что поднят: идущее короткое окно у него с пометкой burn — в ответе она снята; у lab следующей неделе пометка добавлена
    remap("strategy.get", (r: { accounts: PlanAccount[] }) => {
      const t = Date.now();
      got = r.accounts.map((p) => {
        if (p.account === "night@example.com") return { ...p, windows: p.windows.map(({ burn: _, ...w }) => (w.from <= t && w.to > t ? w : { ...w, ...(_ ? { burn: _ } : {}) })) };
        if (p.account === "lab@example.com") { const i = p.windows.findIndex((w) => w.from > t && w.tier === "10x" && !w.burn && w.from < end); return { ...p, windows: p.windows.map((w, k) => (k === i ? { ...w, burn: true } : w)) }; }
        return p;
      });
      return { accounts: got };
    });
    page();
    await drawn();
    const kind = (w: PlanWindow) => (w.tier === "5x" ? "5x" : w.burn ? "burn" : "week");
    for (const p of got.filter((x) => x.on)) {
      const r = cal(short(p.account))!;
      const want = p.windows.filter((w) => w.to > start && w.from < end).map(kind);
      expect([...r.querySelectorAll<HTMLElement>(".gl-win")].map((e) => e.dataset.span), p.account).toEqual(want);
      expect(r.querySelectorAll(".gl-win.live"), p.account).toHaveLength(1);
    }
    const nightLive = cal("night")!.querySelector<HTMLElement>(".gl-win.live")!;
    expect(nightLive.dataset.span).toBe("week");
    expect(nightLive.classList.contains("burn")).toBe(false);
    expect(cal("lab")!.querySelector('.gl-win[data-span="burn"]')).toBeTruthy();
  });

  it("3 · флажки: шаг up — data-point up, down — down; шаги за пределами 14 дней не нарисованы", async () => {
    // источник: чьё: код — горизонт календаря две недели, дальше ключевых точек не показываем
    const all = (await plans()).filter((p) => p.on);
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

  it("4 · нажатие на флажок отката — пояснение с именем аккаунта и «откат»; на блок «выжечь» — «выжечь»; нажатие мимо — снова легенда", async () => {
    // источник: чьё: код — пояснение под календарём по нажатию
    page();
    await drawn();
    expect(info().querySelector(".cal-legend")).toBeTruthy();
    const down = document.querySelector<HTMLElement>('.cal-row[data-account] .cal-point[data-point="down"]')!;
    const who = short(down.closest<HTMLElement>(".cal-row")!.dataset.account!);
    fireEvent.click(down);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe(`${who} · откат`));
    expect(info().querySelector(".cal-legend")).toBeNull();
    const burn = document.querySelector<HTMLElement>('.cal-row[data-account] .gl-win[data-span="burn"]')!;
    fireEvent.click(burn);
    await waitFor(() => expect(info().querySelector("b")?.textContent).toBe(`${short(burn.closest<HTMLElement>(".cal-row")!.dataset.account!)} · выжечь`));
    fireEvent.click(document.querySelectorAll<HTMLElement>(".cal-row.head .cal-day")[5]!);
    await waitFor(() => expect(info().querySelector(".cal-legend")).toBeTruthy());
    expect(info().querySelector("b:not(.you)")?.textContent ?? "").not.toMatch(/·/);
  });

  it("5 · выключатель строки шлёт strategy.set с on: false, аккаунт переезжает в «Без плана»; там у аккаунта без счёта выключатель недоступен, у аккаунта со счётом шлёт on: true", async () => {
    // источник: слово пользователя 1 дек. — аккаунт ставится в план и выводится из него; в план встаёт аккаунт со счётом (договор strategy.set)
    page();
    await drawn();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(toggle(cal("lab")));
    await waitFor(() => expect(off("lab")).toBeTruthy());
    expect(called(spy, strategySet)).toEqual([{ account: "lab@example.com", on: false }]);
    expect(cal("lab")).toBeNull();
    expect(toggle(off("work")).disabled).toBe(true);
    expect(toggle(off("lab")).disabled).toBe(false);
    fireEvent.click(toggle(off("lab")));
    await waitFor(() => expect(cal("lab")).toBeTruthy());
    expect(called(spy, strategySet)[1]).toEqual({ account: "lab@example.com", on: true });
    expect(off("lab")).toBeNull();
  });

  it("6 · пометка «счёт»: у аккаунта с устаревшим счётом — в строке календаря; у аккаунтов без счёта — в «Без плана»", async () => {
    // источник: слово пользователя 1 дек. — «должно показывать, какие аккаунтам инвойсы надо подгрузить»
    const all = await plans();
    page();
    await drawn();
    // негодный токен (team) на странице плана не стоит нигде
    expect(cal("team") ?? off("team")).toBeNull();
    for (const p of all.filter((x) => x.account !== "team@example.com")) {
      const s = short(p.account), mark = (cal(s) ?? off(s))?.querySelector<HTMLElement>("[data-needbill]");
      if (p.bill === "ok") expect(mark ?? null, p.account).toBeNull();
      else expect(mark?.dataset.needbill, p.account).toBe(p.bill);
    }
    expect(cal("ops")!.querySelector("[data-needbill]")!.getAttribute("data-needbill")).toBe("stale");
    for (const s of ["work", "crm", "ext", "sup"]) expect(off(s)!.querySelector("[data-needbill]")!.getAttribute("data-needbill")).toBe("missing");
  });

  it("7 · загрузка счёта: strategy.bill получает текст из файла, уведомление называет номер счёта, аккаунт без счёта встаёт в план", async () => {
    // источник: слово пользователя 1 дек. — «всё, что мне надо — загружать последние инвойсы»
    vi.mocked(pdfText).mockResolvedValue(BILL);
    page();
    await drawn();
    expect(toggle(off("crm")).disabled).toBe(true);
    const spy = vi.spyOn(apiModule.api, "call");
    const input = document.querySelector<HTMLInputElement>('[data-card="plan"] .cp-head input[type="file"]')!;
    const file = pdf();
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(called(spy, strategyBill)).toEqual([{ text: BILL }]));
    expect(vi.mocked(pdfText).mock.calls).toEqual([[file]]);
    expect(await screen.findByText(/^Счёт ABCD1234-0001: crm · 10x/)).toBeTruthy();
    await waitFor(() => expect(off("crm")!.querySelector("[data-needbill]")).toBeNull());
    expect(toggle(off("crm")).disabled).toBe(false);
    fireEvent.click(toggle(off("crm")));
    await waitFor(() => expect(cal("crm")).toBeTruthy());
    expect(called(spy, strategySet)).toEqual([{ account: "crm@example.com", on: true }]);
  });

  it("7а · счёт из пометки аккаунта: файл уходит тем же путём; служба не распознала текст — уведомление об ошибке словами службы", async () => {
    // источник: слово пользователя 1 дек. — счёт загружается у аккаунта, которому он нужен; ошибка — словами
    vi.mocked(pdfText).mockResolvedValue("Receipt\nThank you for your purchase");
    page();
    await drawn();
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.change(off("work")!.querySelector<HTMLInputElement>("[data-needbill] input")!, { target: { files: [pdf()] } });
    await waitFor(() => expect(called(spy, strategyBill)).toEqual([{ text: "Receipt\nThank you for your purchase" }]));
    expect(await screen.findByText(/счёт не распознан/)).toBeTruthy();
    expect(screen.getByText(/Не получилось: strategy\.bill/)).toBeTruthy();
    expect(off("work")!.querySelector("[data-needbill]")!.getAttribute("data-needbill")).toBe("missing");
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
});

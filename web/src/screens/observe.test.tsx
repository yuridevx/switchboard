// «Расход» и «Наблюдение»: экран открылся и показал свои данные. Ожидаемое каждый тест берёт из ответа того же запроса, а не из слепка мока.
// чьё: разметка тестов pmx6r0757-w588 — до неё эти экраны не открывал ни один тест.
import { analyticsQuery, ledgerRead, machineJournal, obsHealth, obsRecent, obsStats } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { journalWord } from "../lib/journal.ts";
import { usd } from "../lib/time.ts";
import { At } from "../test-docs.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Observe } from "./Observe.tsx";
import { Spend } from "./Spend.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

/** ask — вопрос самого теста: мимо шпиона, чтобы запросы экрана не смешались с его запросами; часы теста, пока ответа нет, двигает waitFor. */
let spy: { mock: { calls: unknown[][] } }, ask: typeof apiModule.api.call;
beforeEach(async () => {
  await fleetUp();
  const real = apiModule.api.call.bind(apiModule.api);
  ask = ((def: never, input: never) => waitFor(() => real(def, input)));
  spy = vi.spyOn(apiModule.api, "call");
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

/** Чем экран спросил последний раз: тем же спрашивает и тест. */
const asked = (def: unknown) => spy.mock.calls.filter((c) => c[0] === def).at(-1)?.[1] as never;
const tab = (name: string, query = "") => page(<Routes><Route path="/observe/:tab?" element={<Observe />} /></Routes>, `/observe/${name}${query}`);
/** Строки таблицы без шапки. */
const rows = () => screen.getAllByRole("row").filter((r) => within(r).queryAllByRole("cell").length > 0);

it("«Расход»: итог — сумма дней, в таблице строка на каждую модель с её расходом; разрез меняет строки", async () => {
  page(<Spend />, "/spend");
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  const span = asked(analyticsQuery) as { since: string; until: string };
  // день until в счёт не входит: последний столбик — сегодня
  expect(span.until).toBe(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  const { rows: days } = await ask(analyticsQuery, { ...span, by: "day" }), { rows: models } = await ask(analyticsQuery, { ...span, by: "model" });
  expect(days).toHaveLength(7);
  expect(screen.getByText("расход").previousElementSibling!.textContent).toBe(usd(days.reduce((sum, d) => sum + d.cost!, 0)));
  expect(rows().map((r) => within(r).getAllByRole("cell")[1].textContent)).toEqual(models.map((m) => usd(m.cost!)));
  fireEvent.click(screen.getByRole("radio", { name: "Машины" }));
  const { rows: machines } = await ask(analyticsQuery, { ...span, by: "machine" });
  await waitFor(() => expect(rows().map((r) => within(r).getAllByRole("cell")[0].textContent)).toEqual(machines.map((m) => m.key)));
});

/** Ответ службы расхода — свой у теста; остальное отвечает мок. */
const spent = (reply: (by: string) => unknown) => {
  const real = apiModule.api.call.bind(apiModule.api);
  spy = vi.spyOn(apiModule.api, "call").mockImplementation(((def: unknown, input: { by: string }) => (def === analyticsQuery ? reply(input.by) : real(def as never, input as never))) as never);
};
const line = (key: string, output: number, more = {}) => ({ key, calls: 2, input: 5, output, cacheRead: 7, cacheWrite: 1, ...more });
// чьё: факт — дев-флот 23 дек.: цен нет, а экран говорил «$0» над миллионами токенов; одна модель стояла тремя строками
it("«Расход» без цен: денег на экране нет; одна модель под разными именами каталога — одна строка с суммой; вызов без модели назван словами", async () => {
  spent((by) => Promise.resolve({ rows: by === "day" ? [line("2026-12-22", 3000)] : [line("", 1), line("claude-opus-5-5", 10), line("claude-opus-5-5[1m]", 20), line("glm-x", 500)] }));
  page(<Spend />, "/spend");
  await waitFor(() => expect(rows().map((r) => within(r).getAllByRole("cell").slice(0, 4).map((c) => c.textContent))).toEqual([["glm-x", "2", "5", "500"], ["Opus 5.5", "4", "10", "30"], ["модель не названа", "2", "5", "1"]]));
  expect(document.body.textContent).not.toContain("$");
  expect(screen.queryByText("расход")).toBeNull();
});
it("«Расход» с ценой не у всех моделей: у модели без цены так и сказано, а не ноль", async () => {
  spent((by) => Promise.resolve({ rows: by === "day" ? [line("2026-12-22", 30, { cost: 1.5 })] : [line("glm-x", 10), line("claude-opus-5-5", 20, { cost: 1.5 })] }));
  page(<Spend />, "/spend");
  await waitFor(() => expect(rows().map((r) => within(r).getAllByRole("cell")[1].textContent)).toEqual([usd(1.5), "нет цены"]));
});
it("«Расход», пока ответа нет, нулей не показывает", async () => {
  spent(() => new Promise(() => {}));
  page(<Spend />, "/spend");
  await screen.findByRole("heading", { name: "Расход" });
  expect(screen.queryByText("вызовов модели")).toBeNull();
});

// чьё: заголовок Spend.tsx — «аналитика стоит в стороне: её отказ ничего не ломает»
it("«Расход» без аналитики: сказано словами, что недоступно; «Повторить» возвращает числа", async () => {
  apiModule.mock!.setAnalyticsDown(true);
  page(<Spend />, "/spend");
  await screen.findByText("Аналитика недоступна");
  expect(screen.queryByRole("table")).toBeNull();
  apiModule.mock!.setAnalyticsDown(false);
  fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
});

it("«Отказы»: сводка здоровья числами флота, строка на отказ; нажатие раскрывает причину и номер запроса", async () => {
  tab("refused");
  const { rows: refused } = await ask(obsRecent, { limit: 80 }), health = await ask(obsHealth, {});
  await waitFor(() => expect(rows()).toHaveLength(refused.length));
  await screen.findByText(`${health.machines.online} из ${health.machines.total}`);
  expect(screen.getByText(/отказов за час/).previousElementSibling!.textContent).toBe(String(health.refused));
  const first = refused.find((r) => r.type !== "report" && r.why)!;
  fireEvent.click(rows()[refused.indexOf(first)]);
  await waitFor(() => expect(screen.getByText(first.trace)).toBeTruthy());
  expect(document.body.textContent.toLowerCase()).toContain(first.why!.toLowerCase());
});
// чьё: pmx6r0757-w1194, дев-флот 24 дек. — отказ Host пришёл отрезками host 1, platform 18, services 104: дописывают их дорогой ответа
it("путь отказа: виновник — часть, где он случился, а не последняя, что его пронесла; у каждой своё время, порядок — дорогой запроса", async () => {
  tab("refused");
  const { rows: refused } = await ask(obsRecent, { limit: 80 }), i = refused.findIndex((r) => r.type === "session.open");
  expect(refused[i].spans).toEqual([{ part: "host", ms: 12 }, { part: "platform", ms: 14 }, { part: "services", ms: 17 }]);
  await waitFor(() => expect(rows()).toHaveLength(refused.length));
  fireEvent.click(rows()[i]);
  const bar = await screen.findByRole("img", { name: "Время по частям" });
  expect([...bar.nextElementSibling!.children].map((x) => x.textContent)).toEqual(["службы3 мс", "платформа2 мс", "Host — отказ12 мс"]);
});
// чьё: приёмка code-front 23 дек. — вкладки «Ряды» нет: период стоит у графика отказов, ряды машины — на её экране
it("«Отказы»: период графика меняет запрос; имя машины ведёт на её экран, к рядам; прежний адрес вкладки открывает «Отказы»", async () => {
  page(<Routes><Route path="/observe/:tab?" element={<Observe />} /><Route path="/machine/:name" element={<At />} /></Routes>, "/observe/series");
  const hours = () => { const { since, until } = asked(obsStats) as { since: number; until: number }; return (until - since) / 3_600_000; };
  const { hosts } = await ask(obsHealth, {}), machine = hosts![0].machine;
  const [name] = await screen.findAllByRole("button", { name: machine });
  expect(hours()).toBe(2);
  fireEvent.click(screen.getByRole("radio", { name: "7 дней" }));
  await waitFor(() => expect(hours()).toBe(24 * 7));
  fireEvent.click(name);
  expect(screen.getByTestId("at").textContent).toBe(`/machine/${machine}`);
});

it("«Журнал флота»: события флота строками; поиск оставляет подходящие", async () => {
  tab("ledger");
  const { events } = await ask(ledgerRead, { limit: 80 });
  expect(events.length).toBeGreaterThan(1);
  await waitFor(() => expect(rows()).toHaveLength(events.length));
  const one = events[0], same = events.filter((e) => e.what === one.what);
  expect(same.length).toBeLessThan(events.length);
  fireEvent.change(screen.getByLabelText("Поиск по журналу"), { target: { value: one.what } });
  await waitFor(() => expect(rows()).toHaveLength(same.length));
  expect(rows()[0].textContent).toContain(one.text ?? one.what);
});

it("«Журнал машины»: строки машины из адреса; номер запроса из адреса сужает их", async () => {
  tab("machine", "?m=server");
  const { lines } = await ask(machineJournal, { to: "@server", limit: 80 });
  expect(lines.length).toBeGreaterThan(0);
  const shown = (l: (typeof lines)[number]) => screen.queryAllByText((_, el) => el?.tagName === "P" && el.textContent.endsWith(journalWord(l)));
  await waitFor(() => expect(shown(lines[0]).length).toBeGreaterThan(0));
  expect(lines.filter((l) => !shown(l).length)).toEqual([]);
  expect(asked(machineJournal)).toEqual({ to: "@server", limit: 80 });
  cleanup();
  tab("machine", "?m=server&trace=t-none");
  await screen.findByText("Строк нет");
  expect(asked(machineJournal)).toEqual({ to: "@server", limit: 80, of: "t-none" });
});

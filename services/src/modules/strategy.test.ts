// Эталоны стратегии подписок: счёт из текста PDF, модель цикла подписки, ведение аккаунтов в плане через вход служб.
// Время: сверка и срабатывание часов берут «сейчас» параметром, обработчики запросов — часы теста (подменён только Date).
// Часы теста стоят впереди настоящих: будильник объекта записей на стенде сам не сработает — срок отдаёт только fire.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256hex, type KeyRow, type PlanAccount, type PlanStep, type PlanWindow } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { type Stand, stand, fire } from "../../test/stand.ts";
import { list } from "./clock/clock.ts";
import { parse } from "./strategy/bill.ts";
import { addMonth, BURN_5X, DAY, HOUR, layout, MIN_WAIT, nextReset, offGrid, pick, WEEK } from "./strategy/model.ts";

afterEach(() => vi.useRealTimers());

/** Нулевой знак — так разборщик PDF отдаёт дефис и тире. */
const Z = "\u0000";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDay = (t: number) => { const d = new Date(t); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };
const shortDay = (t: number) => { const d = new Date(t); return `${MONTHS[d.getUTCMonth()]!.slice(0, 3)} ${d.getUTCDate()}`; };

/** Счёт Stripe строками, как их отдаёт pdf.js. Образцы выдуманные: почты — только @example.com. */
function stripe(o: { no: string; email: string; plan: string; since: number; until: number; price?: string; tail?: string[]; due?: string }): string {
  const price = o.price ?? "$200.00", due = o.due ?? `${price} USD`, issued = longDay(o.since);
  return [
    `${o.no.replace("-", Z)} · ${due} due ${issued} Page 1 of 1`,
    "Invoice",
    `Invoice number ${o.no.replace("-", Z)}`,
    `Date of issue ${issued}`,
    `Date due ${issued}`,
    "Anthropic, PBC",
    "548 Market Street",
    "support@anthropic.com",
    "Bill to",
    "Night Owl",
    o.email,
    `${due} due ${issued}`,
    "Description Qty Unit price Amount",
    o.plan,
    `${shortDay(o.since)}${Z}${shortDay(o.until)}, ${new Date(o.until).getUTCFullYear()}`,
    `1 ${price} ${price}`,
    `Subtotal ${price}`,
    ...(o.tail ?? [`Total ${price}`, `Amount due ${due}`]),
  ].join("\n");
}
const NOV10 = Date.UTC(2026, 10, 10), DEC10 = Date.UTC(2026, 11, 10);
const BASE = stripe({ no: "ABCD1234-0023", email: "night@example.com", plan: "Claude Ultra", since: NOV10, until: DEC10 });

/* ===== Счёт ===== */

describe("стратегия: счёт из текста PDF", () => {
  const night = { account: "night@example.com", invoice: "ABCD1234-0023", tier: "10x", start: "2026-11-10", end: "2026-12-10", amount: 200, currency: "USD", issued: "2026-11-10" };
  const samples: Array<[string, string, Record<string, unknown>]> = [
    ["а · Claude Ultra в долларах", BASE, night],
    ["б · план строкой Max plan - 20x", BASE.replace("Claude Ultra", "Max plan - 20x"), night],
    ["в · Claude Max за $100", stripe({ no: "ABCD1234-0024", email: "night@example.com", plan: "Claude Max", since: NOV10, until: DEC10, price: "$100.00" }), { ...night, invoice: "ABCD1234-0024", tier: "5x", amount: 100 }],
    ["г · кроны с налогом", stripe({
      no: "EFGH5678-0002", email: "fox@example.com", plan: "Claude Ultra", since: Date.UTC(2026, 9, 3), until: Date.UTC(2026, 10, 3), price: "1,879.20kr", due: "1,991.95kr",
      tail: ["Total excluding tax 1,879.20kr", `Tax - Maryland ${Z}6% on 1,879.20kr) 112.75kr`, "Total 1,991.95kr", "Amount due 1,991.95kr"],
    }), { account: "fox@example.com", invoice: "EFGH5678-0002", tier: "10x", start: "2026-10-03", end: "2026-11-03", amount: 1991.95, currency: "SEK", issued: "2026-10-03" }],
    ["д · НДС сверху", stripe({
      no: "ABCD1234-0025", email: "night@example.com", plan: "Claude Ultra", since: NOV10, until: DEC10, due: "$214.00 USD",
      tail: ["Total excluding tax $200.00", `VAT - Thailand ${Z}7% on $200.00${Z} $14.00`, "Total $214.00", "Amount due $214.00 USD"],
    }), { ...night, invoice: "ABCD1234-0025", amount: 214 }],
    ["е · период через Новый год", stripe({ no: "ABCD1234-0026", email: "night@example.com", plan: "Claude Ultra", since: Date.UTC(2026, 11, 30), until: Date.UTC(2027, 0, 30) }),
      { ...night, invoice: "ABCD1234-0026", start: "2026-12-30", end: "2027-01-30", issued: "2026-12-30" }],
    ["ж · период в конце месяца", stripe({ no: "ABCD1234-0027", email: "night@example.com", plan: "Claude Ultra", since: Date.UTC(2026, 9, 31), until: Date.UTC(2026, 10, 30) }),
      { ...night, invoice: "ABCD1234-0027", start: "2026-10-31", end: "2026-11-30", issued: "2026-10-31" }],
    ["з · обычный дефис и неразрывный пробел", BASE.replace(/\u0000/g, "-").replace(/ /g, " "), night],
  ];

  // эталон 1 — опыт: разборщик сверен на восьми настоящих счетах, 64 поля из 64; слово пользователя — «одноразовое распознавание и метаданные»
  for (const [name, text, want] of samples)
    it(`1 · счёт ${name}: все поля счёта и день счёта`, () => {
      expect(parse(text)).toEqual(want);
    });

  // эталон 2 — чьё: код — отказ называет все ненайденные поля разом
  it("2 · не счёт — отказ bad_bill со всеми ненайденными полями; без одной строки — в причине только она", () => {
    let e: any;
    try { parse("Hello world"); } catch (x) { e = x; }
    expect(e).toMatchObject({ word: "bad_bill" });
    for (const field of ["Invoice number", "Date of issue", "почта аккаунта", "Amount due", "период", "план"]) expect(e.why).toContain(field);
    const noPeriod = BASE.split("\n").filter((l) => !l.startsWith("Nov 10")).join("\n");
    try { parse(noPeriod); } catch (x) { e = x; }
    expect(e).toMatchObject({ word: "bad_bill" });
    expect(e.why).toContain("период");
    for (const field of ["Invoice number", "Date of issue", "почта аккаунта", "Amount due", "план"]) expect(e.why).not.toContain(field);
  });

  // эталон 3 — чьё: код — почта продавца аккаунтом не считается
  it("3 · почта продавца @anthropic.com аккаунтом не считается: без почты покупателя — отказ «почта аккаунта»", () => {
    expect(parse(BASE).account).toBe("night@example.com");
    expect(() => parse(BASE.replace("night@example.com", ""))).toThrowError(/почта аккаунта/);
  });
});

/* ===== Модель ===== */

describe("стратегия: модель цикла подписки", () => {
  const DOWN = Date.UTC(2026, 11, 10);

  // эталон 4 — опыт 1 дек. 2026 · чьё: код — числа нет в следующем месяце — последний день
  it("4 · addMonth: 31 окт → 30 нояб; 30 дек → 30 янв следующего года; час сохраняется", () => {
    expect(addMonth(Date.UTC(2026, 9, 31, 7, 15))).toBe(Date.UTC(2026, 10, 30, 7, 15));
    expect(addMonth(Date.UTC(2026, 11, 30, 18, 0))).toBe(Date.UTC(2027, 0, 30, 18, 0));
  });

  // эталон 5 — опыт 1 дек. 2026 · чьё: код — расхождение до часа — та же сетка
  it("5 · offGrid: тот же час недели через 1, 2, 5 недель и расхождение в 30 минут — на сетке; 2 часа и 3 дня — нет", () => {
    const a = Date.UTC(2026, 11, 3, 14);
    for (const n of [1, 2, 5]) expect(offGrid(a + n * WEEK, a)).toBe(false);
    expect(offGrid(a + 30 * 60_000, a)).toBe(false);
    expect(offGrid(a - 30 * 60_000, a)).toBe(false);
    expect(offGrid(a + 2 * HOUR, a)).toBe(true);
    expect(offGrid(a + 3 * DAY, a)).toBe(true);
  });

  // эталон 6 — опыт 1 дек. 2026 · чьё: код — сброс недели на месте: первое окно 10x короткое
  it("6 · pick без сдвига сброса: целый час, не раньше MIN_WAIT после отката, первое окно 10x короче недели; не раньше часа, в котором лежит from", () => {
    for (const h of [10, 40, 80, 120, 160]) {
      const anchor = DOWN + h * HOUR;
      const up = pick(DOWN, anchor, false, DOWN);
      expect(up % HOUR).toBe(0);
      expect(up - DOWN).toBeGreaterThanOrEqual(MIN_WAIT);
      expect(nextReset(anchor, up) - up).toBeLessThan(WEEK - HOUR);
      // лучший час прошёл: ответ — не раньше часа, в котором лежит from
      const from = up + 20 * HOUR + 30 * 60_000;
      const late = pick(DOWN, anchor, false, from);
      expect(late % HOUR).toBe(0);
      expect(late).toBeGreaterThanOrEqual(Math.floor(from / HOUR) * HOUR);
    }
  });

  // эталон 7 — опыт 1 дек. 2026 · чьё: код — апгрейд сдвигает сброс: потратить неделю 5x (36ч) и подняться
  it("7 · pick со сдвигом сброса: апгрейд после траты недели 5x либо после очередного сброса недели", () => {
    for (const h of [10, 40, 80, 120, 160]) {
      const anchor = DOWN + h * HOUR;
      const up = pick(DOWN, anchor, true, DOWN);
      const afterReset = (((up - BURN_5X - anchor) % WEEK) + WEEK) % WEEK === 0;
      expect(up - DOWN === BURN_5X || up - DOWN === MIN_WAIT || afterReset).toBe(true);
    }
  });

  /** Окна без дыр и наложений, у окна — только from, to и tier; апгрейд — на границе 5x → 10x;
   *  откат — на границе 10x → 5x либо в конце дня оплаты, который начинается этой границей. */
  const sound = (windows: PlanWindow[], steps: PlanStep[]) => {
    expect(windows.length).toBeGreaterThan(3);
    for (let i = 1; i < windows.length; i++) expect(windows[i]!.from).toBe(windows[i - 1]!.to);
    for (const w of windows) expect(Object.keys(w).sort()).toEqual(["from", "tier", "to"]);
    const turn = (a: string, b: string) => new Set(windows.slice(1).filter((w, i) => windows[i]!.tier === a && w.tier === b).map((w) => w.from));
    const ups = turn("5x", "10x"), downs = turn("10x", "5x");
    for (const s of steps) expect(s.kind === "up" ? ups.has(s.at) : downs.has(s.at) || downs.has(s.at - DAY)).toBe(true);
  };

  // эталон 8 — опыт 1 дек. 2026 · чьё: код
  it("8 · layout: окна подряд; первое окно 10x обрезано часом сброса недели; идёт 10x — сначала down в конце периода, за ним up; счёт 5x — сначала up", () => {
    const S = Date.UTC(2026, 11, 3), end = addMonth(S) + DAY, anchor = S + 36 * HOUR;
    const on10 = layout({ tier: "10x", start: S, end }, anchor, false, S + DAY);
    sound(on10.windows, on10.steps);
    expect(on10.steps.slice(0, 2)).toMatchObject([{ kind: "down", at: end }, { kind: "up" }]);
    expect(on10.windows[0]).toEqual({ from: S, to: anchor, tier: "10x" });
    expect(on10.windows[1]).toEqual({ from: anchor, to: anchor + WEEK, tier: "10x" });
    const on5 = layout({ tier: "5x", start: S, end: addMonth(S) }, S + 40 * HOUR, false, S + HOUR);
    sound(on5.windows, on5.steps);
    expect(on5.steps[0]!.kind).toBe("up");
    expect(on5.windows[0]).toMatchObject({ from: S, to: on5.steps[0]!.at, tier: "5x" });
  });

  // эталон 8 — опыт 1 дек. 2026 · чьё: код — час сброса неизвестен: сетка от начала периода; сдвиг: недели 10x — от часа апгрейда
  it("8 · layout: без часа сброса сетка от начала периода счёта; со сдвигом окна 10x после апгрейда идут от его часа шагом в неделю", () => {
    const S = Date.UTC(2026, 11, 3), end = addMonth(S) + DAY;
    const plain = layout({ tier: "10x", start: S, end }, undefined, false, S + DAY);
    sound(plain.windows, plain.steps);
    expect(plain.windows[0]).toEqual({ from: S, to: S + WEEK, tier: "10x" });
    const moved = layout({ tier: "10x", start: S, end }, S + 2 * DAY + 5 * HOUR, true, S + DAY);
    sound(moved.windows, moved.steps);
    const up = moved.steps.find((s) => s.kind === "up")!.at;
    const after = moved.windows.filter((w) => w.from >= up);
    expect(after.length).toBeGreaterThan(1);
    after.forEach((w, i) => expect(w).toEqual({ from: up + i * WEEK, to: up + (i + 1) * WEEK, tier: "10x" }));
  });

  // эталон 19 — факт: в счёте назван день оплаты, часа нет; решение дизайна «Давление аккаунта» 1 дек.
  it("19 · layout: окно 10x перед откатом кончается в начале дня оплаты, дни на 5x идут с того же часа; шаг down — в конце дня и окно не режет, апгрейд — не раньше MIN_WAIT после него; откат следующего цикла — на границе окон", () => {
    const S = Date.UTC(2026, 11, 3), pay = addMonth(S), end = pay + DAY, anchor = S + 36 * HOUR;
    const { windows, steps } = layout({ tier: "10x", start: S, end }, anchor, false, S + DAY);
    sound(windows, steps);
    const i = windows.findIndex((w) => w.to === pay);
    expect(windows[i]).toMatchObject({ tier: "10x" });
    expect(windows[i + 1]).toMatchObject({ from: pay, tier: "5x" });
    expect(windows[i + 1]!.to).toBeGreaterThan(end);
    expect(windows.some((w) => w.from === end)).toBe(false);
    expect(steps[0]).toEqual({ kind: "down", at: end });
    expect(steps[1]!.kind).toBe("up");
    expect(steps[1]!.at - end).toBeGreaterThanOrEqual(MIN_WAIT);
    // следующий цикл — как прежде: откат = месяц от апгрейда, окно и шаг в один час
    const on5 = layout({ tier: "5x", start: S, end: addMonth(S) }, S + 40 * HOUR, false, S + HOUR);
    const up = on5.steps.find((x) => x.kind === "up")!.at, down = on5.steps.find((x) => x.kind === "down")!.at;
    expect(down).toBe(addMonth(up));
    expect(on5.windows.find((w) => w.to === down)).toMatchObject({ tier: "10x" });
    expect(on5.windows.find((w) => w.from === down)).toMatchObject({ tier: "5x" });
  });
});

/* ===== Ведение ===== */

const A = "owl@example.com";
/** Полночь UTC через два дня: часы теста впереди настоящих. */
const D0 = Math.floor(Date.now() / DAY) * DAY + 2 * DAY;
const quiet = { info() {}, warn() {}, error() {}, with() { return this; } } as never;
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: quiet });
const now = (t: number) => vi.setSystemTime(t);

/** Флот с аккаунтами Claude; часы теста — с этого шага. */
async function fleet(names = [A], o: { env?: Record<string, string> } = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  now(D0);
  const s = stand(undefined, o);
  for (const n of names) expect(await s.ask("keys.set", { name: n, protocol: "claude", value: `sk-ant-oat01-${n}` })).toMatchObject({ ok: true });
  return s;
}
/** Счёт аккаунту: since и until — дни периода (полночь UTC). */
const bill = (s: Stand, o: { no: string; email?: string; tier: "5x" | "10x"; since: number; until?: number }) =>
  s.ask("strategy.bill", { text: stripe({ no: o.no, email: o.email ?? A, plan: o.tier === "10x" ? "Claude Ultra" : "Claude Max", price: o.tier === "10x" ? "$200.00" : "$100.00", since: o.since, until: o.until ?? addMonth(o.since) }) });
/** Окно недели аккаунта от машины. */
const week = (s: Stand, resets: number, at: number, name = A) => s.ask("keys.limits", { name, limits: [{ name: "seven_day", used: 0.2, resets, at }] }, "klaptop");
const plan = async (s: Stand, name = A) => ((await s.ask("strategy.get")).result as { accounts: PlanAccount[] }).accounts.find((a) => a.account === name)!;
const key = async (s: Stand, name = A) => ((await s.ask("keys.list")).result as { keys: KeyRow[] }).keys.find((k) => k.name === name)!;
const timers = (s: Stand) => list(s.env, s.fleet, "strategy");
const going = (p: PlanAccount, t: number) => p.windows.find((w) => w.from <= t && w.to > t);
const ok = async (r: Promise<{ ok: boolean }>) => expect((await r).ok).toBe(true);

describe("стратегия: ведение аккаунтов", () => {
  // эталон 9 — слово пользователя: «всё, что мне надо — загружать счета»; договор — admin: true
  it("9 · в план без счёта — no_bill; чужой аккаунт — not_found; счёт на почту не из флота — not_found; не админу оба запроса закрыты", async () => {
    const s = await fleet();
    expect(await s.ask("strategy.set", { account: A, on: true })).toMatchObject({ ok: false, error: "no_bill" });
    expect(await s.ask("strategy.set", { account: "nobody@example.com", on: true })).toMatchObject({ ok: false, error: "not_found" });
    expect(await bill(s, { no: "OWL0001-0001", email: "stranger@example.com", tier: "10x", since: D0 })).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("strategy.bill", { text: "Hello world" })).toMatchObject({ ok: false, error: "bad_bill" });
    expect(await s.ask("strategy.bill", { text: stripe({ no: "OWL0001-0001", email: A, plan: "Claude Ultra", since: D0, until: addMonth(D0) }) }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: D0 }));
    expect(await s.ask("strategy.set", { account: A, on: true }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect((await plan(s)).on).toBe(false);
  });

  // эталон 10 — слово пользователя: «опция, какие аккаунты держать в плане»; «MCP для загрузки счетов из чата»;
  // слово пользователя 1 дек.: выключенный из плана остаётся в графике с информацией
  it("10 · без счёта окон нет; счёт загружен — bill ok, окна и шаги есть и вне плана; в плане — идущее окно покрывает «сейчас»; счёт с тем же номером заменяет запись", async () => {
    const s = await fleet();
    now(D0 + HOUR);
    expect(await plan(s)).toEqual({ account: A, on: false, bill: "missing", windows: [], steps: [] });
    expect((await bill(s, { no: "OWL0001-0001", tier: "10x", since: D0 })).result).toEqual({
      bill: { account: A, invoice: "OWL0001-0001", tier: "10x", start: new Date(D0).toISOString().slice(0, 10), end: new Date(addMonth(D0)).toISOString().slice(0, 10), amount: 200, currency: "USD" },
    });
    const off = await plan(s);
    expect(off).toMatchObject({ on: false, bill: "ok" });
    expect(off.windows.length).toBeGreaterThan(0);
    expect(off.steps.length).toBeGreaterThan(0);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    const p = await plan(s);
    expect(p).toMatchObject({ on: true, bill: "ok" });
    expect(p.windows).toEqual(off.windows);
    expect(p.steps).toEqual(off.steps);
    expect(going(p, D0 + HOUR)).toBeDefined();
    expect(p.steps[0]).toEqual({ kind: "down", at: addMonth(D0) + DAY });
    // тот же номер, период пятью днями раньше: запись заменена — второй записи с более поздним периодом нет
    const early = D0 - 5 * DAY;
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: early }));
    expect((await plan(s)).steps[0]).toEqual({ kind: "down", at: addMonth(early) + DAY });
  });

  // эталон 11 — слово пользователя: «счёт через MCP меняет даты плана»
  it("11 · следующий счёт 10x переносит шаг down на конец нового периода", async () => {
    const s = await fleet();
    const D1 = addMonth(D0), D2 = addMonth(D1);
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: D0, until: D1 }));
    await ok(s.ask("strategy.set", { account: A, on: true }));
    // день оплаты: Claude выписал счёт следующего периода
    now(D1 + 2 * HOUR);
    expect((await plan(s)).steps.find((x) => x.kind === "down")!.at).toBe(D1 + DAY);
    await ok(bill(s, { no: "OWL0001-0002", tier: "10x", since: D1, until: D2 }));
    const p = await plan(s);
    expect(p.steps.find((x) => x.kind === "down")!.at).toBe(D2 + DAY);
    expect(going(p, D1 + 2 * HOUR)).toBeDefined();
  });

  // эталон 12 — слово пользователя 1 дек.: план называет флоту срок окна аккаунта, режима, который выжигает окно, нет; «делай» по дизайну «Давление аккаунта»
  it("12 · аккаунт в плане: keys.list называет срок — конец идущего окна; окно сменилось — срок новый", async () => {
    const s = await fleet();
    const R = D0 + 36 * HOUR;
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: D0 }));
    await ok(week(s, R, D0));
    now(D0 + 20 * HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(going(await plan(s), D0 + 20 * HOUR)).toEqual({ from: D0, to: R, tier: "10x" });
    expect((await key(s)).strategy).toEqual({ to: R });
    // неделя после сброса — полная
    now(R + HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(going(await plan(s), R + HOUR)).toEqual({ from: R, to: R + WEEK, tier: "10x" });
    expect((await key(s)).strategy).toEqual({ to: R + WEEK });
  });

  // эталон 14 — слово пользователя: «опция, какие аккаунты держать в плане»; слово пользователя 1 дек.: режимы каналов ставит человек — и в плане
  it("14 · из плана: срока стратегии у аккаунта нет, режимы каналов, поставленные человеком в плане, остались как стояли", async () => {
    const s = await fleet();
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: D0 }));
    await ok(week(s, D0 + 36 * HOUR, D0));
    now(D0 + 20 * HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    await ok(s.ask("keys.set", { name: A, protocol: "claude", channels: { other: { mode: "first" } } }));
    await ok(s.ask("strategy.set", { account: A, on: false }));
    const k = await key(s);
    expect(k.strategy).toBeUndefined();
    expect(k.channels).toEqual({ fable: { mode: "auto" }, other: { mode: "first" } });
    expect((await plan(s)).on).toBe(false);
  });

  // эталон 15 — будильник один, срок пришёл — следующее окно — чьё: код
  it("15 · будильник — на ближайшей границе; срок пришёл — у аккаунта срок следующего окна; аккаунтов в плане нет — правила нет", async () => {
    const s = await fleet();
    const R = D0 + 36 * HOUR;
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: D0 }));
    await ok(week(s, R, D0));
    now(D0 + 20 * HOUR);
    expect(await timers(s)).toEqual([]);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    const p = await plan(s), up = p.steps.find((x) => x.kind === "up")!.at;
    expect(await timers(s)).toEqual([{ id: "strategy", kind: "strategy", at: Math.min(going(p, D0 + 20 * HOUR)!.to, up - HOUR) }]);
    expect((await timers(s))[0]!.at).toBe(R);
    expect(await fire(s.env, s.fleet, outside(s), R)).toBe(1);
    expect((await key(s)).strategy).toEqual({ to: R + WEEK });
    expect(await timers(s)).toMatchObject([{ id: "strategy", at: R + WEEK }]);
    await ok(s.ask("strategy.set", { account: A, on: false }));
    expect(await timers(s)).toEqual([]);
  });

  // эталон 18 — слово пользователя: «всё, что мне надо — загружать счета»: счёт отката загружают в день отката, и аккаунт остаётся под планом
  it("18 · счёт 5x, загруженный в день отката: у аккаунта в плане сразу есть идущее окно 5x, в списке ключей — оно же", async () => {
    const s = await fleet();
    await ok(week(s, D0 + 120 * HOUR, D0));
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: D0 - 30 * DAY, until: D0 }));
    await ok(s.ask("strategy.set", { account: A, on: true }));
    // день отката: счёт 5x выписан сегодня и загружен в тот же день
    now(D0 + 3 * HOUR);
    await ok(bill(s, { no: "OWL0001-0002", tier: "5x", since: D0 }));
    const p = await plan(s), cur = going(p, D0 + 3 * HOUR);
    expect(cur).toMatchObject({ tier: "5x", from: D0 });
    expect((await key(s)).strategy).toEqual({ to: cur!.to });
    expect(p.steps[0]!.kind).toBe("up");
  });

  // эталон 16 — слово пользователя: «всё, что мне надо — загружать счета» (и нажать апгрейд); не больше двух пушей о счёте — чьё: код
  it("16 · шаг человека: за час — «через час — апгрейд», в час — «пора нажать апгрейд»; повторная сверка в тот же час молчит", async () => {
    const TOKEN = "123:token";
    const s = await fleet([A]);
    s.state.net = (url) => {
      const method = url.split("/").pop();
      if (method === "getMe") return Response.json({ ok: true, result: { username: "sb_bot" } });
      return Response.json({ ok: true, result: { message_id: 1 } });
    };
    await ok(s.ask("reach.bot", { token: TOKEN }));
    const { code } = (await s.ask("reach.telegram", {}, "kyura1")).result as { code: string };
    await s.http("/telegram/" + s.fleet, { method: "POST", headers: { "x-telegram-bot-api-secret-token": await sha256hex("webhook|" + TOKEN) }, body: JSON.stringify({ message: { message_id: 1, chat: { id: 500 }, from: { id: 9 }, text: `/start ${code}` } }) });
    const said = () => s.seen.net.filter((n) => n.url.endsWith("/sendMessage")).map((n) => JSON.parse(String(n.init!.body)).text as string).filter((t) => t.startsWith("План подписок"));

    // откат был в D0: счёт 5x выписан в тот день, дни на 5x идут с его начала; сброс недели — через пять суток, лучший час апгрейда ещё впереди
    const DN = D0 + DAY;
    await ok(bill(s, { no: "OWL0001-0005", tier: "5x", since: D0 }));
    await ok(week(s, D0 + 120 * HOUR, DN));
    now(DN + HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    const up = (await plan(s)).steps[0]!;
    expect(up.kind).toBe("up");
    expect(await timers(s)).toMatchObject([{ at: up.at - HOUR }]);
    expect(said()).toEqual([]);

    now(up.at - HOUR);
    expect(await fire(s.env, s.fleet, outside(s), up.at - HOUR)).toBe(1);
    expect((await plan(s)).steps[0]).toEqual(up);
    expect(said()).toEqual([expect.stringContaining("через час — апгрейд")]);
    expect(await timers(s)).toMatchObject([{ at: up.at }]);

    now(up.at);
    expect(await fire(s.env, s.fleet, outside(s), up.at)).toBe(1);
    expect(said()).toHaveLength(2);
    expect(said()[1]).toContain("пора нажать апгрейд");

    // та же сверка в тот же час — новых нет
    now(up.at + 20 * 60_000);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(said()).toHaveLength(2);
  });

  /** Аккаунт в плане на 5x с известным часом сброса R5, затем апгрейд: счёт 10x загружен в N2. */
  async function upgraded() {
    const s = await fleet();
    const DN = D0 + DAY, R5 = DN + 40 * HOUR, N2 = D0 + 2 * DAY + 3 * HOUR;
    await ok(bill(s, { no: "OWL0001-0005", tier: "5x", since: D0 }));
    await ok(week(s, R5, DN));
    now(DN + HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    now(N2);
    await ok(bill(s, { no: "OWL0001-0010", tier: "10x", since: D0 + 2 * DAY }));
    return { s, R5, N2 };
  }
  /** Первое окно цикла после следующего шага up. */
  const firstTen = (p: PlanAccount) => { const up = p.steps.find((x) => x.kind === "up")!.at; return p.windows.find((w) => w.from === up)!; };

  // эталон 17 — слово пользователя: «план сам выбирает ветку»
  it("17 · после апгрейда: число недели старше счёта на прежней сетке вердикта не даёт — повтор через 15 минут; свежее на той же сетке — «сброс недели на месте»", async () => {
    const { s, R5, N2 } = await upgraded();
    expect((await plan(s)).check).toBeUndefined();
    expect(await timers(s)).toEqual([{ id: "strategy", kind: "strategy", at: N2 + 15 * 60_000 }]);
    await ok(week(s, R5, N2 + 10 * 60_000));
    now(N2 + 15 * 60_000);
    expect(await fire(s.env, s.fleet, outside(s), N2 + 15 * 60_000)).toBe(1);
    const p = await plan(s);
    expect(p.check).toBe("после апгрейда сброс недели на месте");
    // следующий цикл — на прежней сетке: первое окно 10x короткое
    const w = firstTen(p);
    expect(w.to - w.from).toBeLessThan(WEEK - HOUR);
  });

  // эталон 17 — слово пользователя: «план сам выбирает ветку»
  it("17 · после апгрейда сброс недели сдвинулся на его час — «апгрейд сдвинул сброс недели на свой час»; следующие циклы — по новой сетке", async () => {
    const { s, N2 } = await upgraded();
    expect((await plan(s)).check).toBeUndefined();
    await ok(week(s, N2 + WEEK, N2 + 10 * 60_000));
    now(N2 + 15 * 60_000);
    expect(await fire(s.env, s.fleet, outside(s), N2 + 15 * 60_000)).toBe(1);
    const p = await plan(s);
    expect(p.check).toBe("апгрейд сдвинул сброс недели на свой час");
    // идущее окно — неделя от часа апгрейда
    expect(going(p, N2 + 15 * 60_000)).toEqual({ from: N2, to: N2 + WEEK, tier: "10x" });
    // следующий цикл: окна 10x идут от часа апгрейда шагом в неделю
    const w = firstTen(p);
    expect(w.to - w.from).toBe(WEEK);
  });

  // эталон 20 — слово пользователя 1 дек.: режима, который выжигает окно, нет — режимы каналов ставит человек, и в плане; «делай» по дизайну «Давление аккаунта»
  it("20 · сверка называет ключам только срок { to } идущего окна и режимы не трогает: стоял «первым» — остался; человек ставит аккаунту в плане режим — запись принята, срок на месте", async () => {
    const s = await fleet();
    const R = D0 + 36 * HOUR;
    await ok(s.ask("keys.set", { name: A, protocol: "claude", channels: { other: { mode: "first" } } }));
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: D0 }));
    await ok(week(s, R, D0));
    now(D0 + 20 * HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(await key(s)).toMatchObject({ strategy: { to: R }, channels: { fable: { mode: "auto" }, other: { mode: "first" } } });
    // будильник на границе окна: срок новый, режимы прежние
    expect(await fire(s.env, s.fleet, outside(s), R)).toBe(1);
    expect(await key(s)).toMatchObject({ strategy: { to: R + WEEK }, channels: { fable: { mode: "auto" }, other: { mode: "first" } } });
    // человек ставит режим аккаунту в плане
    now(R + HOUR);
    await ok(s.ask("keys.set", { name: A, protocol: "claude", channels: { fable: { mode: "off" } } }));
    await ok(s.ask("keys.set", { name: A, protocol: "claude", channels: { other: { pull: true } } }));
    const k = await key(s);
    expect(k.strategy).toEqual({ to: R + WEEK });
    expect(k.channels).toEqual({ fable: { mode: "off" }, other: { mode: "first", pull: R + HOUR } });
    // следующая сверка режимы человека не трогает
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect((await key(s)).channels).toEqual(k.channels);
  });

  // эталон 21 — слово пользователя 1 дек.: выключенный из плана остаётся в графике с информацией
  it("21 · аккаунт со счётом выключен из плана: в strategy.get on: false, окна и шаги не пусты; срока в keys.list нет", async () => {
    const s = await fleet();
    await ok(bill(s, { no: "OWL0001-0001", tier: "10x", since: D0 }));
    await ok(week(s, D0 + 36 * HOUR, D0));
    now(D0 + 20 * HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect((await key(s)).strategy).toBeDefined();
    await ok(s.ask("strategy.set", { account: A, on: false }));
    const p = await plan(s);
    expect(p).toMatchObject({ on: false, bill: "ok" });
    expect(p.windows.length).toBeGreaterThan(0);
    expect(p.steps.length).toBeGreaterThan(0);
    expect(going(p, D0 + 20 * HOUR)).toEqual({ from: D0, to: D0 + 36 * HOUR, tier: "10x" });
    expect((await key(s)).strategy).toBeUndefined();
  });
});

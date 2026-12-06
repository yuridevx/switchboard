// Эталоны плана подписок: ресурсы всех видов на отрезке, аккаунт Claude в плане или вне его, недели окон из часа сброса, который называет провайдер,
// запись подписки из счёта трёх продавцов и границы руками.
// Источник: слово пользователя 3 дек. 2026 — апгрейд с $100 на $200 счётчик недели не обнуляет; план — «200 + ресеты + вейт»: фазы $100,
// счетов и шагов в биллинге у плана нет.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ladderRungs, type Bill, type KeyRow, type Ladder, type PlanAccount, type PlanWindow } from "@sb/protocol";
import { type Stand, stand } from "../../test/stand.ts";
import { list } from "./clock/clock.ts";
import { parse } from "./strategy/bill.ts";
import { addMonth, billPaid, BURN, WEEK, weeks } from "./strategy/strategy.ts";

afterEach(() => vi.useRealTimers());

const HOUR = 3_600_000, DAY = 24 * HOUR;
const A = "claude/owl@example.com", B = "claude/fox@example.com";
/** Полночь UTC через два дня: часы теста впереди настоящих. */
const D0 = Math.floor(Date.now() / DAY) * DAY + 2 * DAY;
const now = (t: number) => vi.setSystemTime(t);

/** Флот с аккаунтами Claude; часы теста — с этого шага. */
async function fleet(names = [A]) {
  vi.useFakeTimers({ toFake: ["Date"] });
  now(D0);
  const s = stand();
  for (const n of names) expect(await s.ask("keys.set", { name: n, protocol: "claude", value: `sk-ant-oat01-${n}` })).toMatchObject({ ok: true });
  return s;
}
/** Окно недели аккаунта от машины. */
const week = (s: Stand, resets: number, at: number, name = A) => s.ask("keys.limits", { name, limits: [{ name: "seven_day", used: 0.2, resets, at }] }, "klaptop");
/** Отрезок плана вокруг часов теста: две недели назад, восемь вперёд. */
const span = () => ({ from: Date.now() - 2 * WEEK, to: Date.now() + 8 * WEEK });
const plan = async (s: Stand, name = A, at = span()) => ((await s.ask("strategy.get", at)).result as { accounts: PlanAccount[] }).accounts.find((a) => a.account === name)!;
/** Недели полосы плана: по умолчанию — неделя аккаунта Claude. */
const lane = (p: PlanAccount, name = "seven_day"): PlanWindow[] => p.lanes.find((l) => l.name === name)!.windows;
/** Полосы аккаунта Claude: окно Fable (час сброса не назван — окон нет) и неделя. */
const lanes = (week: PlanWindow[]) => [{ name: "seven_day_overage_included", windows: [] }, { name: "seven_day", windows: week }];
/** Недели на отрезке вокруг часов теста. */
const around = (resets: number) => weeks(resets, span().from, span().to);
const key = async (s: Stand, name = A) => ((await s.ask("keys.list")).result as { keys: KeyRow[] }).keys.find((k) => k.name === name)!;
const ok = async (r: Promise<{ ok: boolean }>) => expect((await r).ok).toBe(true);

describe("план подписок: недели лимита", () => {
  // чьё: код — сбросы идут от названного часа шагом в неделю
  it("1 · weeks: каждая неделя, что задевает отрезок, — целиком и подряд; час сброса в прошлом — та же сетка; час не назван — окон нет", () => {
    const R = D0 + 36 * HOUR;
    const w = weeks(R, D0 - WEEK, D0 + 5 * WEEK);
    expect(w).toHaveLength(7);
    expect(w[1]).toEqual({ from: R - WEEK, to: R });
    for (let i = 1; i < w.length; i++) expect(w[i]!.from).toBe(w[i - 1]!.to);
    for (const x of w) expect(x.to - x.from).toBe(WEEK);
    // отрезок от самого часа сброса: неделя до него отрезок не задевает
    expect(weeks(R, R, R + HOUR)).toEqual([{ from: R, to: R + WEEK }]);
    // машина давно не называла час: сетка та же
    expect(weeks(R - 3 * WEEK, D0 - WEEK, D0 + 5 * WEEK)).toEqual(w);
    expect(weeks(undefined, D0 - WEEK, D0 + 5 * WEEK)).toEqual([]);
  });

  // пункт 10 решения дизайна «Ресурсы и план»: запрос плана принимает отрезок; «прошлые недели — окна и платежи без заливки»
  it("отрезок в прошлом отдаёт окна: недели той же сетки сбросов, целиком; отрезок без конца после начала — отказ", async () => {
    const s = await fleet();
    const R = D0 + 36 * HOUR;
    await ok(week(s, R, D0));
    const past = { from: D0 - 10 * WEEK, to: D0 - 9 * WEEK };
    expect(lane(await plan(s, A, past))).toEqual([{ from: R - 11 * WEEK, to: R - 10 * WEEK }, { from: R - 10 * WEEK, to: R - 9 * WEEK }]);
    expect(await s.ask("strategy.get", { from: D0, to: D0 })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.get", {})).toMatchObject({ ok: false });
  });
});

describe("план подписок: аккаунт в плане", () => {
  // договор — strategy.set только админу флота
  it("2 · чужой аккаунт — not_found; не админу запрос закрыт; в план аккаунт встаёт без счёта", async () => {
    const s = await fleet();
    expect(await s.ask("strategy.set", { account: "nobody@example.com", on: true })).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("strategy.set", { account: A, on: true }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect((await plan(s)).on).toBe(false);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect((await plan(s)).on).toBe(true);
  });

  // слово пользователя 3 дек.: «200 + ресеты + вейт» — в плане только недели лимита, шагов в биллинге нет
  it("3 · strategy.get: у аккаунта — on и недели лимита от часа сброса, и вне плана; час сброса не назван — окон нет; тарифов, шагов и счёта в ответе нет", async () => {
    const s = await fleet([A, B]);
    const R = D0 + 36 * HOUR;
    await ok(week(s, R, D0));
    now(D0 + 20 * HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(await plan(s)).toEqual({ account: A, kind: "claude", on: true, lanes: lanes(around(R)) });
    expect(await plan(s, B)).toEqual({ account: B, kind: "claude", on: false, lanes: lanes([]) });
    // неделя сменилась: идущее окно — следующее
    now(R + HOUR);
    expect(lane(await plan(s)).find((w) => w.from <= R + HOUR && w.to > R + HOUR)).toEqual({ from: R, to: R + WEEK });
    await ok(s.ask("strategy.set", { account: A, on: false }));
    expect(await plan(s)).toEqual({ account: A, kind: "claude", on: false, lanes: lanes(around(R)) });
  });

  // слово пользователя 1 дек.: режимы каналов ставит человек — и в плане
  it("4 · аккаунт в плане: в keys.list у него strategy: true, машинам — один кадр на смену; повтор того же кадра не шлёт; из плана — отметки нет, режимы каналов как стояли", async () => {
    const s = await fleet([A, B]);
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    await ok(s.ask("keys.set", { name: A, protocol: "claude", channels: { other: { mode: "first" } } }));
    const base = told();
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(told()).toBe(base + 1);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(told()).toBe(base + 1);
    expect((await key(s)).strategy).toBe(true);
    expect((await key(s, B)).strategy).toBeUndefined();
    // новый токен отметку не стирает
    await ok(s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-new1" }));
    expect(await key(s)).toMatchObject({ strategy: true, tail: "new1" });
    await ok(s.ask("strategy.set", { account: A, on: false }));
    const k = await key(s);
    expect(k.strategy).toBeUndefined();
    expect(k.channels).toEqual({ fable: { mode: "auto" }, other: { mode: "first" } });
  });

  // чьё: код — сроки окон ведёт машина: своих правил в часах флота у плана нет
  it("5 · план не ставит будильников: аккаунт в плане, неделя названа — правил вида strategy в часах нет", async () => {
    const s = await fleet();
    await ok(week(s, D0 + 36 * HOUR, D0));
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(await list(s.env, s.fleet, "strategy")).toEqual([]);
  });
});

// Цикл «платёж и сразу кенсел». Источник: слово пользователя 3 дек. 2026 — «кенсел + 6 недель за 31 день и отображение до какого числа биллинг,
// где кенсел, где платёж»; дизайн docs/designs/plan-cancel, принят словом «делай».
describe("план подписок: платёж и кенсел", () => {
  /** Сброс недели — 9 дек. 2026, 12:00 UTC; платёж — за 36 часов до него: месяц оплаты — 31 день. */
  const R = Date.UTC(2026, 11, 9, 12), PAY = R - BURN, PAID = Date.UTC(2027, 0, 8, 0);
  const paidFleet = async () => {
    const s = await fleet([A, B]);
    now(PAY + HOUR);
    await ok(week(s, R, PAY + HOUR));
    await ok(s.ask("strategy.set", { account: A, on: true, since: PAY }));
    return s;
  };

  // слово пользователя: шесть недель за 31 день
  it("6 · платёж за 36 ч до сброса, месяц 31 день: оплачено до того же числа следующего месяца; с платежа до конца оплаты — шесть окон, последнее кончается в «оплачено до»", async () => {
    expect(addMonth(PAY)).toBe(PAID);
    expect(PAID - PAY).toBe(31 * DAY);
    // 31 января: февраль короче — последний день месяца
    expect(addMonth(Date.UTC(2027, 0, 31, 5))).toBe(Date.UTC(2027, 1, 28, 5));
    const s = await paidFleet();
    const p = await plan(s);
    expect(p.paid).toBe(PAID);
    const month = lane(p).filter((w) => w.to > PAY && w.from < PAID);
    expect(month).toHaveLength(6);
    expect(month[0]!.to).toBe(R);
    expect(month.slice(1, 5).every((w) => w.to - w.from === WEEK)).toBe(true);
    expect(month[5]).toEqual({ from: R + 4 * WEEK, to: PAID });
    expect(PAID - (R + 4 * WEEK)).toBe(BURN);
  });

  // слово пользователя: где платёж — за 36 часов до сброса недели, а не в час конца оплаты
  it("7 · конец оплаты через 36 ч после сброса: платёж через 4 дня — за 36 ч до следующего сброса; между концом оплаты и платежом окон нет; дальше — прогноз недель", async () => {
    const s = await paidFleet();
    const p = await plan(s);
    expect(p.pay).toBe(PAID + 4 * DAY);
    expect(p.pay).toBe(R + 5 * WEEK - BURN);
    expect(lane(p).some((w) => w.from < p.pay! && w.to > PAID)).toBe(false);
    expect(lane(p).find((w) => w.from === p.pay)).toEqual({ from: p.pay, to: R + 5 * WEEK });
    for (const w of lane(p)) expect(w.to).toBeGreaterThan(w.from);
  });

  // решение дизайна: час платежа прошёл — отметка стоит до своего сброса, потом на неделю позже
  it("8 · час платежа прошёл, платежа нет: до сброса час тот же; после сброса — на неделю позже; оплата кончилась — окон до неё в прошлом не больше двух недель", async () => {
    const s = await paidFleet();
    const first = R + 5 * WEEK - BURN;
    now(first + HOUR);
    expect((await plan(s)).pay).toBe(first);
    now(R + 5 * WEEK + HOUR);
    const p = await plan(s);
    expect(p.pay).toBe(first + WEEK);
    expect(p.paid).toBe(PAID);
    // новый платёж: срок и час платежа — от него
    await ok(s.ask("strategy.set", { account: A, on: true, since: first + WEEK }));
    const q = await plan(s);
    expect(q.paid).toBe(addMonth(first + WEEK));
    expect(q.pay).toBeGreaterThan(q.paid!);
  });

  // запись аккаунта: одно новое число, его читают машины в списке ключей
  it("9 · «оплачено до» лежит в записи аккаунта: в keys.list — paid, машинам кадр на каждый новый платёж; без since срок остаётся; новый токен его не стирает; вне плана — срока нет; в плане без платежа — недели как раньше, paid и pay нет", async () => {
    const s = await paidFleet();
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    expect(await key(s)).toMatchObject({ strategy: true, paid: PAID });
    const base = told();
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(told()).toBe(base);
    expect((await key(s)).paid).toBe(PAID);
    await ok(s.ask("strategy.set", { account: A, on: true, since: PAY + DAY }));
    expect(told()).toBe(base + 1);
    expect((await key(s)).paid).toBe(PAID + DAY);
    await ok(s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-new2" }));
    expect(await key(s)).toMatchObject({ strategy: true, paid: PAID + DAY, tail: "new2" });
    await ok(s.ask("strategy.set", { account: A, on: false }));
    expect((await key(s)).paid).toBeUndefined();
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(await plan(s)).toEqual({ account: A, kind: "claude", on: true, lanes: lanes(around(R)) });
    // since вне плана платёж не пишет
    await ok(s.ask("strategy.set", { account: B, on: false, since: PAY }));
    expect((await key(s, B)).paid).toBeUndefined();
  });
});

// Счёт. Источник: слово пользователя 3 дек. 2026 — «верни парсинг инвойсов», «инвойсы должны быть полностью распознаны и заполнены».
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

describe("план подписок: счёт из текста PDF", () => {
  const night = { kind: "claude", account: "night@example.com", invoice: "ABCD1234-0023", tier: "10x", start: "2026-11-10", end: "2026-12-10", amount: 200, currency: "USD", issued: "2026-11-10" };
  const samples: Array<[string, string, Record<string, unknown>]> = [
    ["а · Claude Ultra в долларах", BASE, night],
    ["б · план строкой Max plan - 20x", BASE.replace("Claude Ultra", "Max plan - 20x"), night],
    ["в · Claude Max за $100", stripe({ no: "ABCD1234-0024", email: "night@example.com", plan: "Claude Max", since: NOV10, until: DEC10, price: "$100.00" }), { ...night, invoice: "ABCD1234-0024", tier: "5x", amount: 100 }],
    ["г · кроны с налогом", stripe({
      no: "EFGH5678-0002", email: "fox@example.com", plan: "Claude Ultra", since: Date.UTC(2026, 9, 3), until: Date.UTC(2026, 10, 3), price: "1,879.20kr", due: "1,991.95kr",
      tail: ["Total excluding tax 1,879.20kr", `Tax - Maryland ${Z}6% on 1,879.20kr) 112.75kr`, "Total 1,991.95kr", "Amount due 1,991.95kr"],
    }), { kind: "claude", account: "fox@example.com", invoice: "EFGH5678-0002", tier: "10x", start: "2026-10-03", end: "2026-11-03", amount: 1991.95, currency: "SEK", issued: "2026-10-03" }],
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
    for (const field of ["продавец", "Invoice number", "Date of issue", "почта аккаунта", "Amount due", "период", "план"]) expect(e.why).toContain(field);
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


describe("план подписок: счёт называет срок оплаты", () => {
  /** Счёт аккаунта A: период 10 нояб. — 10 дек. 2026. */
  const text = (o: { no?: string; email?: string; since?: number; until?: number } = {}) => stripe({ no: o.no ?? "ABCD1234-0023", email: o.email ?? A, plan: "Claude Ultra", since: o.since ?? NOV10, until: o.until ?? DEC10 });
  const billed = async () => {
    const s = await fleet([A, B]);
    now(NOV10 + 5 * DAY);
    return s;
  };

  // слово пользователя: счёт распознан полностью и заполнен
  it("13 · счёт аккаунта в плане: ответ — все поля счёта и «оплачено до» — конец дня, которым кончается период; тот же срок в keys.list и в плане; последний счёт виден в strategy.get", async () => {
    const s = await billed();
    await ok(s.ask("strategy.set", { account: A, on: true }));
    const r = await s.ask("strategy.bill", { text: text() });
    const want: Bill = { account: A, invoice: "ABCD1234-0023", tier: "10x", start: "2026-11-10", end: "2026-12-10", amount: 200, currency: "USD", issued: "2026-11-10", by: "pult~yuri@example.com" };
    expect(r).toMatchObject({ ok: true, result: { bill: want, paid: DEC10 + DAY } });
    expect((await key(s)).paid).toBe(DEC10 + DAY);
    expect(await plan(s)).toMatchObject({ on: true, paid: DEC10 + DAY, bill: want });
    expect((await plan(s, B)).bill).toBeUndefined();
  });

  // чьё: дизайн «Страница узнаёт об изменении» (тикет pmx6r0757-140) — план собран из записей ключей: о нём говорят они; своих записей у плана нет
  it("кадр страницам: аккаунт встал в план — кадр от .keys, от .strategy нет; счёт записан — кадры от .keys (запись подписки и тариф); не счёт и чтение плана — ни одного", async () => {
    const s = await billed();
    s.pages();
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(s.pages()).toEqual([{ type: "changed", from: ".keys" }]);
    expect(await s.ask("strategy.bill", { text: "не счёт" })).toMatchObject({ ok: false, error: "bad_bill" });
    await plan(s);
    expect(s.pages()).toEqual([]);
    // счёт аккаунта вне плана срока не двигает: в записи ресурса — запись подписки и тариф из счёта
    await ok(s.ask("strategy.bill", { text: text({ email: B }) }));
    expect(s.pages()).toEqual([{ type: "changed", from: ".keys" }, { type: "changed", from: ".keys" }]);
    expect((await key(s, B)).tier).toBe("10x");
  });

  // решение при реализации: в счёте назван день, часа нет — срок, записанный часом платежа в тот же день, точнее
  it("14 · срок, записанный часом платежа в день конца периода, счёт не сдвигает; срок другого дня — сдвигает", async () => {
    expect(billPaid({ end: "2026-12-10" })).toBe(DEC10 + DAY);
    expect(billPaid({ end: "2026-12-10" }, DEC10 + 7 * HOUR)).toBe(DEC10 + 7 * HOUR);
    expect(billPaid({ end: "2026-12-10" }, DEC10 - HOUR)).toBe(DEC10 + DAY);
    const s = await billed();
    await ok(s.ask("strategy.set", { account: A, on: true, since: NOV10 + 7 * HOUR }));
    expect((await key(s)).paid).toBe(DEC10 + 7 * HOUR);
    expect(await s.ask("strategy.bill", { text: text() })).toMatchObject({ ok: true, result: { paid: DEC10 + 7 * HOUR } });
    expect((await key(s)).paid).toBe(DEC10 + 7 * HOUR);
  });

  // пункт 8 решения дизайна: действует запись с более поздним началом периода, при равном начале — записанная позже
  it("15 · счёт с периодом раньше действующей записи — отказ stale: срок и запись прежние; счёт с тем же началом заменяет запись", async () => {
    const s = await billed();
    await ok(s.ask("strategy.set", { account: A, on: true }));
    await ok(s.ask("strategy.bill", { text: text() }));
    expect(await s.ask("strategy.bill", { text: text({ no: "ABCD1234-0022", since: Date.UTC(2026, 9, 10), until: NOV10 }) })).toMatchObject({ ok: false, error: "stale", why: expect.stringContaining("2026-11-10") });
    expect((await key(s)).paid).toBe(DEC10 + DAY);
    expect((await plan(s)).bill!.invoice).toBe("ABCD1234-0023");
    // то же начало с новым концом периода — запись заменена
    await ok(s.ask("strategy.bill", { text: text({ until: DEC10 + DAY }) }));
    expect((await plan(s)).bill!.end).toBe("2026-12-11");
    expect((await key(s)).paid).toBe(DEC10 + 2 * DAY);
  });

  // чьё: код — счёт в план не ставит; срок из счёта приходит, когда аккаунт встаёт в план
  it("16 · счёт аккаунта вне плана: поля записаны и видны, срока в записи аккаунта нет; встал в план — срок из счёта, пока период идёт; период кончился — срока нет", async () => {
    const s = await billed();
    const r = await s.ask("strategy.bill", { text: text() });
    expect(r.ok).toBe(true);
    expect((r.result as { paid?: number }).paid).toBeUndefined();
    expect(await plan(s)).toMatchObject({ on: false, bill: { invoice: "ABCD1234-0023" } });
    expect((await key(s)).paid).toBeUndefined();
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect((await key(s)).paid).toBe(DEC10 + DAY);
    // B: период счёта кончился до того, как аккаунт встал в план
    await ok(s.ask("strategy.bill", { text: text({ no: "EFGH5678-0001", email: B }) }));
    now(DEC10 + 3 * DAY);
    await ok(s.ask("strategy.set", { account: B, on: true }));
    expect((await key(s, B)).paid).toBeUndefined();
    expect((await plan(s, B)).bill!.invoice).toBe("EFGH5678-0001");
  });

  // договор — strategy.bill только админу флота; отказ словом
  it("17 · не счёт — bad_bill; счёт на почту, которой у флота нет, — not_found; не админу запрос закрыт; почта в счёте другим регистром — тот же аккаунт", async () => {
    const s = await billed();
    expect(await s.ask("strategy.bill", { text: "Hello world" })).toMatchObject({ ok: false, error: "bad_bill" });
    expect(await s.ask("strategy.bill", { text: text({ email: "nobody@example.com" }) })).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("strategy.bill", { text: text() }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("strategy.bill", { text: text({ email: "Owl@Example.com" }) })).toMatchObject({ ok: true, result: { bill: { account: A } } });
  });
});

// Ресурсы трёх провайдеров. Источник: дизайн «Ресурсы и план», секция «В плане все ресурсы, оплата — у любого вида» и «Решение по частям», пункты 6–8.
// Зафиксированный вход — тексты трёх счетов владельца, как их отдаёт pdf.js; имена, почты, адреса и номера заменены выдуманными.
describe("план подписок: ресурсы трёх провайдеров", () => {
  const C = "claude/owl@example.com", G = "chatgpt/owl@example.com", Y = "gemini/owl@example.com";
  const b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  /** Счёт ChatGPT: формат Stripe, продавец — OpenAI. */
  const OPENAI = [
    `AB12CD34${Z}0025 · $200.00 USD due November 17, 2026 Page 1 of 1`, "Invoice", `Invoice number AB12CD34${Z}0025`, "Date of issue November 17, 2026", "Date due November 17, 2026",
    "OpenAI OpCo, LLC", "1455 3rd Street", "San Francisco, California 94158", "United States", "ar@openai.com", "Bill to", "Night Owl", "1 Forest Road", "Wilmington, Delaware 19801", "United States",
    "owl@example.com", "$200.00 USD due November 17, 2026", "Pay online", "Description Qty Unit price Amount", "ChatGPT Pro Subscription (per seat)", `Nov 17${Z}Dec 17, 2026`,
    "1 $200.00 $200.00", "Subtotal $200.00", "Total $200.00", "Amount due $200.00 USD",
  ].join("\n");
  /** Квитанция Google Play: письмо, напечатанное в PDF. */
  const PLAY = [
    "Night Owl <owl@example.com>", "Your Google Play Order Receipt from Nov 25, 2026", "1 message", "Google Play <googleplay-noreply@google.com> Wed, Nov 25, 2026 at 6:45 PM",
    "Reply-To: Google Play <googleplay-noreply@google.com>", "To: owl@example.com", "Thank you", "You've made a subscription purchase from Google Commerce Limited on",
    "Google Play. Your subscription will automatically renew on Dec 25, 2026", "unless canceled before then. You can cancel anytime. Manage your", "subscriptions",
    "Order number: SOP.1111-2222-3333-44444", "Order date: Nov 25, 2026 6:44:57 PM GMT+3", "Your account: owl@example.com", "Item Price",
    "Google AI Ultra (30 TB) (Google One) (by Google LLC) ₺8.999,99/month", "Auto-renewing subscription", "Total: ₺8.999,99/month", "(Includes VAT of ₺1.500,00)", "Payment method: Mastercard-0000",
    "apps-help@google.com", "12/6/26, 2:24 AM Gmail - Your Google Play Order Receipt from Nov 25, 2026",
  ].join("\n");
  const CLAUDE_BILL = stripe({ no: "ABCD1234-0023", email: "owl@example.com", plan: "Claude Ultra", since: NOV10, until: DEC10 });
  /** Флот с тремя ресурсами одной почты; часы теста — 26 нояб. 2026. */
  async function three() {
    vi.useFakeTimers({ toFake: ["Date"] });
    now(Date.UTC(2026, 10, 26));
    const s = stand();
    // серверы входа OpenAI и Google: обмен refresh-токена на вход со сроком
    s.state.net = () => Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.a1`, refresh_token: "rt-1", expires_in: 3600, token_type: "Bearer" });
    await ok(s.ask("keys.set", { name: C, protocol: "claude", value: "sk-ant-oat01-owl-aaaa" }));
    await ok(s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" }));
    await ok(s.ask("keys.set", { name: Y, protocol: "gemini", value: JSON.stringify({ refresh_token: "rt-0", client_id: "agy-client", client_secret: "agy-secret" }) }));
    return s;
  }
  const BY = "pult~yuri@example.com";

  // секция дизайна: «Счёт ChatGPT ложится на ресурс ChatGPT с этой почтой, даже если той же почтой заведён аккаунт Claude»; «Квитанция Google ложится на ресурс Gemini»
  it("три счёта — три ресурса одной почты: продавец называет вид; у каждого ресурса период, тариф строкой и сумма из своего счёта; тариф Claude записан в ресурс", async () => {
    const s = await three();
    for (const text of [CLAUDE_BILL, OPENAI, PLAY]) await ok(s.ask("strategy.bill", { text }));
    expect([(await plan(s, C)).bill, (await plan(s, G)).bill, (await plan(s, Y)).bill]).toEqual([
      { account: C, invoice: "ABCD1234-0023", tier: "10x", start: "2026-11-10", end: "2026-12-10", amount: 200, currency: "USD", issued: "2026-11-10", by: BY },
      { account: G, invoice: "AB12CD34-0025", tier: "ChatGPT Pro", start: "2026-11-17", end: "2026-12-17", amount: 200, currency: "USD", issued: "2026-11-17", by: BY },
      { account: Y, invoice: "SOP.1111-2222-3333-44444", tier: "Google AI Ultra", start: "2026-11-25", end: "2026-12-25", amount: 8999.99, currency: "TRY", issued: "2026-11-25", by: BY },
    ]);
    expect([(await key(s, C)).tier, (await key(s, G)).tier, (await key(s, Y)).tier]).toEqual(["10x", undefined, undefined]);
    // ресурса этого вида с почтой счёта нет — отказ называет вид
    await ok(s.ask("keys.remove", { name: G }));
    expect(await s.ask("strategy.bill", { text: OPENAI })).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("chatgpt") });
  });

  // пункт 7 решения: у ChatGPT и Gemini «оплачено до» — день продления: срок траты и выбор не меняет, ресурс после неё не закрывается
  it("день продления не закрывает ChatGPT и Gemini: после него ресурс остаётся кандидатом сессии, недели идут без разрыва, часа платежа нет; аккаунт Claude в плане после конца оплаты закрыт", async () => {
    const s = await three();
    const R = Date.UTC(2026, 10, 30, 12);
    for (const [name, win] of [[C, "seven_day"], [G, "codex-weekly"], [Y, "gemini-weekly"]] as const) await ok(s.ask("keys.limits", { name, limits: [{ name: win, used: 0.2, resets: R, at: Date.now() }] }, "klaptop"));
    await ok(s.ask("strategy.set", { account: C, on: true }));
    for (const text of [CLAUDE_BILL, OPENAI, PLAY]) await ok(s.ask("strategy.bill", { text }));
    await ok(s.ask("keys.route", { project: "site", all: true }));
    // 27 дек.: все три периода кончились
    now(Date.UTC(2026, 11, 27));
    const END = { [G]: Date.UTC(2026, 11, 18), [Y]: Date.UTC(2026, 11, 26) };
    for (const [name, win] of [[G, "codex-weekly"], [Y, "gemini-weekly"]] as const) {
      const p = await plan(s, name);
      expect([p.paid, p.pay]).toEqual([END[name], undefined]);
      expect(lane(p, win)).toEqual(around(R));
      expect((await key(s, name)).paid).toBeUndefined();
    }
    const l = (await s.ask("keys.ladder", {}, "klaptop")).result as Ladder;
    expect([ladderRungs(l, "codex", "site").map((r) => [r.account, r.until === undefined]), ladderRungs(l, "gemini", "site").map((r) => [r.account, r.until === undefined]), ladderRungs(l, "other", "site").map((r) => [r.account, r.until === undefined])])
      .toEqual([[[G, true]], [[Y, true]], [[C, false]]]);
    const c = await plan(s, C);
    expect(c.paid).toBe(DEC10 + DAY);
    expect(lane(c).some((w) => w.from < c.pay! && w.to > c.paid!)).toBe(false);
  });

  // пункт 8 решения: «старый счёт свежую ручную правку не затирает, и наоборот»; «при равном начале — записанная позже»
  it("границы подписки руками и счёт — одно старшинство: запись со свежим началом старым счётом не затирается, и наоборот; при равном начале действует записанная позже", async () => {
    const s = await three();
    const hand = { account: G, start: "2026-12-17", end: "2027-01-17", tier: "ChatGPT Pro", amount: 200, currency: "USD" };
    await ok(s.ask("strategy.set", hand));
    expect((await plan(s, G)).bill).toEqual({ ...hand, by: BY });
    expect((await plan(s, G)).paid).toBe(Date.UTC(2027, 0, 18));
    // счёт с началом 17 нояб. — старее ручной записи
    expect(await s.ask("strategy.bill", { text: OPENAI })).toMatchObject({ ok: false, error: "stale" });
    expect((await plan(s, G)).bill).toEqual({ ...hand, by: BY });
    // наоборот: счёт Gemini с 25 нояб., ручная запись с 25 окт. — отказ
    await ok(s.ask("strategy.bill", { text: PLAY }));
    expect(await s.ask("strategy.set", { account: Y, start: "2026-10-25", end: "2026-11-25", tier: "Google AI Ultra", amount: 8999.99, currency: "TRY" })).toMatchObject({ ok: false, error: "stale" });
    expect((await plan(s, Y)).bill!.invoice).toBe("SOP.1111-2222-3333-44444");
    // равное начало: ручная запись позже счёта — действует она; тот же счёт загружен после неё — снова он
    await ok(s.ask("strategy.set", { account: Y, start: "2026-11-25", end: "2026-12-26", tier: "Google AI Ultra", amount: 9000, currency: "TRY" }));
    expect((await plan(s, Y)).bill).toMatchObject({ end: "2026-12-26", amount: 9000 });
    expect((await plan(s, Y)).bill!.invoice).toBeUndefined();
    await ok(s.ask("strategy.bill", { text: PLAY }));
    expect((await plan(s, Y)).bill).toMatchObject({ invoice: "SOP.1111-2222-3333-44444", end: "2026-12-25" });
  });

  // пункт 8 решения: «все поля явные»; пункт 6: тариф Claude — 5x или 10x, поле записи ресурса; договор — strategy.set только админу флота
  it("границы подписки: поля называются все вместе и отдельно от «в плане»; у Claude тариф 5x или 10x идёт в ресурс, аккаунту в плане запись называет «оплачено до»; не админу закрыто", async () => {
    const s = await three();
    const hand = { account: C, start: "2026-11-20", end: "2026-12-20", tier: "5x", amount: 100, currency: "USD" };
    const { currency: _c, ...part } = hand;
    expect(await s.ask("strategy.set", part)).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.set", { ...hand, on: true })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.set", { account: C })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.set", { ...hand, tier: "Max" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("5x или 10x") });
    expect(await s.ask("strategy.set", { ...hand, end: "2026-11-19" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.set", hand, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("strategy.set", { ...hand, account: "claude/nobody@example.com" })).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("strategy.set", { account: G, on: true })).toMatchObject({ ok: false, error: "not_found" });
    await ok(s.ask("strategy.set", { account: C, on: true }));
    await ok(s.ask("strategy.set", hand));
    expect(await key(s, C)).toMatchObject({ tier: "5x", paid: Date.UTC(2026, 11, 21) });
    expect(await plan(s, C)).toMatchObject({ paid: Date.UTC(2026, 11, 21), bill: { ...hand, by: BY } });
  });

  // слово сессии дизайна 6 дек.: запись подписки переезжает с ресурсом при переименовании — вместе с ключом, окнами и пулами
  it("запись подписки переезжает с ресурсом при переименовании и не стирается новым токеном", async () => {
    const s = await three();
    await ok(s.ask("strategy.bill", { text: OPENAI }));
    await ok(s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-2" }));
    await ok(s.ask("keys.set", { name: G, protocol: "chatgpt", rename: "chatgpt/fox@example.com" }));
    expect((await plan(s, "chatgpt/fox@example.com")).bill).toMatchObject({ account: "chatgpt/fox@example.com", invoice: "AB12CD34-0025", end: "2026-12-17" });
    expect(await plan(s, G)).toBeUndefined();
  });
});

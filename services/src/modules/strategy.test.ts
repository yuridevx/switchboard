// Эталоны плана подписок: ресурсы всех видов на отрезке, срок оплаты аккаунта Claude, недели окон из часа сброса, который называет провайдер,
// запись подписки из счёта трёх продавцов и границы руками.
// Источник: слово пользователя 8 дек. 2026 — счётчики окон у пары «аккаунт и тариф» свои, сетка сбросов недели общая: цикл — месяц 10x,
// затем 5x до следующего 10x; план называет шаги «купить 5x» и «повысить до 10x».
import { afterEach, describe, expect, it, vi } from "vitest";
import { ladderRungs, type Bill, type KeyRow, type Ladder, type PlanAccount, type PlanWindow } from "@sb/protocol";
import { type Stand, stand } from "../../test/stand.ts";
import { records } from "../records.ts";
import { parse } from "./strategy/bill.ts";
import { addMonth, billPaid, BURN, subMonth, WEEK, weeks } from "./strategy/strategy.ts";

afterEach(() => vi.useRealTimers());

const HOUR = 3_600_000, DAY = 24 * HOUR;
const A = "claude/owl@example.com", B = "claude/fox@example.com";
/** Полночь UTC часов теста — названный день: настоящие часы тесту не вход (месяц плана календарный). */
const D0 = Date.UTC(2027, 0, 10);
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

  // чьё: факт 24 дек. 2026 — длинное окно Kimi — месяц подписки: сброс 4 января, дальше — тем же числом (pmx6r0757-w1339)
  it("окно Kimi — месяц: блоки от сброса до сброса по числу месяца, а не шагом в неделю", async () => {
    const s = await fleet([]), K = "kimi/main", day = (m: number, d: number, y = 2027) => Date.UTC(y, m - 1, d);
    now(day(12, 24, 2026));
    await ok(s.ask("keys.set", { name: K, protocol: "kimi", value: "sk-kimi-a" }));
    await ok(s.ask("keys.limits", { name: K, limits: [{ name: "kimi-month", used: 0.2, resets: day(1, 4), at: Date.now() }], ok: true }, "klaptop"));
    const at = { from: day(12, 20, 2026), to: day(2, 5) };
    expect((await plan(s, K, at)).lanes).toEqual([{ name: "kimi-month", windows: [{ from: day(12, 4, 2026), to: day(1, 4) }, { from: day(1, 4), to: day(2, 4) }, { from: day(2, 4), to: day(3, 4) }] }]);
    // темп — по длине месяца: одиннадцать дней до сброса, неделя сказала бы «ничего»
    const { pace } = ((await key(s, K)).limits ?? []).find((l) => l.name === "kimi-month")!;
    expect(pace).toBeCloseTo(1 - 11 / 30 / 1.3, 5);
    // сброс 31-го: в коротком месяце — его последний день, дальше снова 31-е
    expect(weeks(day(1, 31), day(2, 1), day(4, 1), undefined, "month").map((w) => w.to)).toEqual([day(2, 28), day(3, 31), day(4, 30)]);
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

describe("план подписок: ресурс в ответе плана", () => {
  // договор — strategy.set только админу флота
  it("2 · час платежа: ресурса нет — not_found; не админу запрос закрыт; срока у аккаунта после отказов нет", async () => {
    const s = await fleet();
    expect(await s.ask("strategy.set", { account: "claude/nobody@example.com", since: D0, tier: "10x" })).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("strategy.set", { account: A, since: D0, tier: "10x" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect((await key(s)).paid).toBeUndefined();
  });

  // слово пользователя 3 дек.: «200 + ресеты + вейт» — в плане только недели лимита, шагов в биллинге нет; решение совета 6 дек.: план без групп
  it("3 · strategy.get: у ресурса — недели лимита от часа сброса; час сброса не назван — окон нет; признака «в плане», тарифов, шагов и счёта в ответе нет", async () => {
    const s = await fleet([A, B]);
    const R = D0 + 36 * HOUR;
    await ok(week(s, R, D0));
    now(D0 + 20 * HOUR);
    expect(await plan(s)).toEqual({ account: A, lanes: lanes(around(R)) });
    expect(await plan(s, B)).toEqual({ account: B, lanes: lanes([]) });
    // неделя сменилась: идущее окно — следующее
    now(R + HOUR);
    expect(lane(await plan(s)).find((w) => w.from <= R + HOUR && w.to > R + HOUR)).toEqual({ from: R, to: R + WEEK });
  });
});

// Цикл «платёж и сразу кенсел». Источник: слово пользователя 3 дек. 2026 — «кенсел + 6 недель за 31 день и отображение до какого числа биллинг,
// где кенсел, где платёж»; дизайн «Кенсел: шесть недель лимита за месяц», принят словом «делай».
describe("план подписок: платёж и кенсел", () => {
  /** Сброс недели — 9 дек. 2026, 12:00 UTC; платёж — за 36 часов до него: месяц оплаты — 31 день. */
  const R = Date.UTC(2026, 11, 9, 12), PAY = R - BURN, PAID = Date.UTC(2027, 0, 8, 0);
  const paidFleet = async () => {
    const s = await fleet([A, B]);
    now(PAY + HOUR);
    await ok(week(s, R, PAY + HOUR));
    await ok(s.ask("strategy.set", { account: A, since: PAY, tier: "10x" }));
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

  // чьё: слово владельца 8 дек. — секция «Цикл: месяц 10x, одиннадцать дней 5x»
  it("7 · 10x с концом оплаты через 36 ч после сброса: шаги — «5x» в час «оплачено до» и «10x» за 36 ч до второго сброса после него; между ними окна 5x, разрыва нет", async () => {
    const s = await paidFleet();
    const p = await plan(s), ten = R + 6 * WEEK - BURN;
    expect(p.steps).toEqual([{ at: PAID, tier: "5x" }, { at: ten, tier: "10x" }]);
    expect(lane(p).filter((w) => w.to > PAID && w.from < ten)).toEqual([{ from: PAID, to: R + 5 * WEEK, tier: "5x" }, { from: R + 5 * WEEK, to: ten, tier: "5x" }]);
    expect(lane(p).filter((w) => w.to <= PAID || w.from >= ten).some((w) => w.tier)).toBe(false);
    for (const [i, w] of lane(p).entries()) expect([w.to > w.from, i === 0 || w.from === lane(p)[i - 1]!.to]).toEqual([true, true]);
    // окно Fable — той же фазой цикла на своей сетке сбросов
    await ok(s.ask("keys.limits", { name: A, limits: [{ name: "seven_day_overage_included", used: 0, resets: R + DAY, at: Date.now() }] }, "klaptop"));
    const fable = lane(await plan(s), "seven_day_overage_included");
    expect(fable.filter((w) => w.tier).map((w) => [w.from, w.to])).toEqual([[PAID, R + DAY + 5 * WEEK], [R + DAY + 5 * WEEK, ten]]);
  });

  // чьё: слово владельца 8 дек. — неделя, где 10x кончился, на его счётчике выжжена: повышение до её сброса возвращает прежние числа
  it("7б · ни одно окно 10x после шага «10x» не лежит в неделе сетки, где кончился прежний 10x: первое — 36 ч до сброса следующей недели, дальше прогноз на месяц", async () => {
    const s = await paidFleet();
    const p = await plan(s), ten = p.steps!.at(-1)!.at;
    const tail = { from: R + 4 * WEEK, to: R + 5 * WEEK };
    expect(PAID > tail.from && PAID <= tail.to).toBe(true);
    const next = lane(p).filter((w) => !w.tier && w.from >= PAID);
    expect(next.filter((w) => w.from < tail.to && w.to > tail.from)).toEqual([]);
    expect(next[0]).toEqual({ from: ten, to: R + 6 * WEEK });
    expect(next[0]!.to - next[0]!.from).toBe(BURN);
    const far = lane(await plan(s, A, { from: ten, to: ten + 6 * WEEK }));
    expect(far.at(-1)!.to).toBe(addMonth(ten));
  });

  // чьё: закреплённое «План называет час каждого шага»: «Пришёл счёт — шаг закрыт, окна аккаунта читаются заново с нового тарифа»
  it("7г · счёт со сменой тарифа: числа окон прежнего тарифа сняты, час сброса прежний — окно снова открыто; замер до смены не записывается; тот же тариф — окна целы", async () => {
    const s = await paidFleet();
    await ok(s.ask("strategy.set", { account: A, since: PAID, tier: "5x" }));
    const full = (at: number) => s.ask("keys.limits", { name: A, limits: [{ name: "seven_day", used: 1, resets: R + 5 * WEEK, at }] }, "klaptop");
    const seen = async () => (await key(s) as unknown as { limits: { name: string; used: number; resets?: number }[] }).limits.find((l) => l.name === "seven_day");
    now(PAID + HOUR);
    await ok(full(PAID + HOUR));
    expect(await seen()).toMatchObject({ used: 1, resets: R + 5 * WEEK });
    // тот же тариф записан снова: окна не тронуты
    await ok(s.ask("keys.set", { name: A, protocol: "claude", tier: "5x" }));
    expect((await seen())!.used).toBe(1);
    now(PAID + 2 * HOUR);
    await ok(s.ask("strategy.set", { account: A, start: "2027-01-20", end: "2027-02-20", tier: "10x", amount: 200, currency: "USD" }));
    expect((await key(s)).tier).toBe("10x");
    expect(await seen()).toMatchObject({ used: 0, resets: R + 5 * WEEK });
    // замер прежнего тарифа, дошедший после смены, окно не закрывает
    await ok(full(PAID + HOUR + 1));
    expect((await seen())!.used).toBe(0);
  });

  // чьё: закреплённое «План — неделя, листается»: «Прошлые недели показывают окна и платежи без заливки»
  it("7е · платежи отрезка: запись подписки стоит в bills плана того отрезка, где начался её период, и после новой записи тоже; переезжает с ресурсом, уходит с ним", async () => {
    const s = await paidFleet();
    const bill = (start: string, end: string, tier: string, invoice: string) => s.ask("strategy.set", { account: A, start, end, tier, amount: tier === "10x" ? 200 : 100, currency: "USD" }).then((r) => (expect(r).toMatchObject({ ok: true }), invoice));
    const on = async (from: string, to: string, name = A) => ((await plan(s, name, { from: Date.parse(from), to: Date.parse(to) }))?.bills ?? []).map((b) => [b.start, b.tier, b.amount]);
    now(Date.UTC(2027, 0, 9));
    await bill("2027-01-08", "2027-02-08", "5x", "a");
    now(Date.UTC(2027, 0, 20));
    await bill("2027-01-19", "2027-02-19", "10x", "b");
    // действующая запись — вторая; первая осталась платежом своей недели
    expect((await plan(s)).bill).toMatchObject({ start: "2027-01-19" });
    expect(await on("2027-01-04", "2027-01-11")).toEqual([["2027-01-08", "5x", 100]]);
    expect(await on("2027-01-18", "2027-01-25")).toEqual([["2027-01-19", "10x", 200]]);
    expect(await on("2027-01-11", "2027-01-18")).toEqual([]);
    expect(await on("2027-01-01", "2027-02-01")).toEqual([["2027-01-08", "5x", 100], ["2027-01-19", "10x", 200]]);
    expect(await on("2027-01-01", "2027-02-01", B)).toEqual([]);
    const TO = "claude/lynx@example.com";
    await ok(s.ask("keys.set", { name: A, protocol: "claude", rename: TO }));
    expect(await on("2027-01-01", "2027-02-01", TO)).toHaveLength(2);
    await ok(s.ask("keys.remove", { name: TO }));
    await ok(s.ask("keys.set", { name: TO, protocol: "claude", value: "sk-ant-oat01-new" }));
    expect(await on("2027-01-01", "2027-02-01", TO)).toEqual([]);
  });

  // чьё: сверка закреплённого 23 дек. (pmx6r0757-w906) — записи за 5, 6 и 8 дек. стояли у ресурса, а платежами в прошлой неделе не были
  it("7е′ · действующая запись, положенная до появления истории записей: платёж своей недели — один раз, и платёж часом того же дня его не удваивает", async () => {
    const s = await paidFleet(), week = { from: Date.UTC(2027, 0, 4), to: Date.UTC(2027, 0, 11) };
    now(Date.UTC(2027, 0, 9));
    await ok(s.ask("strategy.set", { account: A, since: Date.UTC(2027, 0, 8, 10), tier: "5x" }));
    await ok(s.ask("strategy.set", { account: A, start: "2027-01-08", end: "2027-02-08", tier: "5x", amount: 100, currency: "USD" }));
    await records(s.env, s.fleet, "keys", []).run("DELETE FROM subs");
    const p = await plan(s, A, week);
    expect([p.bills?.map((b) => [b.start, b.tier, b.amount]), p.pays]).toEqual([[["2027-01-08", "5x", 100]], undefined]);
    expect((await plan(s, A, { from: week.to, to: week.to + WEEK })).bills).toBeUndefined();
  });

  // чьё: закреплённое «План — неделя, листается»: «Прошлые недели показывают окна и платежи без заливки»; суммы у часа платежа человек не называл
  it("7ж · платёж, записанный часом: стоит в pays плана своего отрезка часом и тарифом, без суммы, и после следующего платежа тоже; правка часа в тот же день его заменяет, счёт того же дня — тоже; переезжает с ресурсом, уходит с ним", async () => {
    const s = await paidFleet();
    const on = async (from: number, name = A) => { const p = await plan(s, name, { from, to: from + WEEK }); return { bills: p.bills?.map((b) => b.start), pays: p.pays }; };
    expect(await on(PAY - DAY)).toEqual({ bills: undefined, pays: [{ at: PAY, tier: "10x" }] });
    expect(await on(PAY + HOUR)).toEqual({ bills: undefined, pays: undefined });
    now(PAID + HOUR);
    await ok(s.ask("strategy.set", { account: A, since: PAID, tier: "5x" }));
    await ok(s.ask("strategy.set", { account: A, since: PAID + HOUR, tier: "5x" }));
    expect((await on(PAY - DAY)).pays).toEqual([{ at: PAY, tier: "10x" }]);
    expect((await on(PAID)).pays).toEqual([{ at: PAID + HOUR, tier: "5x" }]);
    // счёт за ту же покупку: платёж один и с суммой
    await ok(s.ask("strategy.set", { account: A, start: "2027-01-08", end: "2027-02-08", tier: "5x", amount: 100, currency: "USD" }));
    expect(await on(PAID)).toEqual({ bills: ["2027-01-08"], pays: undefined });
    const TO = "claude/lynx@example.com";
    await ok(s.ask("keys.set", { name: A, protocol: "claude", rename: TO }));
    expect((await on(PAY - DAY, TO)).pays).toEqual([{ at: PAY, tier: "10x" }]);
    await ok(s.ask("keys.remove", { name: TO }));
    await ok(s.ask("keys.set", { name: TO, protocol: "claude", value: "sk-ant-oat01-new" }));
    expect((await on(PAY - DAY, TO)).pays).toBeUndefined();
  });

  // чьё: слово владельца 8 дек. — «переходишь на 5 икс… ждать ресета плана 10 икс в окне 5 икс»; 5x покупают сразу после конца 10x
  it("7в · ресурс на 5x: один шаг «10x» — от начала его оплаченного периода, как от конца 10x; окна от начала периода до шага — 5x, до него — без тарифа; тариф не назван — шагов нет", async () => {
    const s = await paidFleet();
    now(PAID + 10 * HOUR);
    expect(await s.ask("strategy.set", { account: A, since: PAID })).toMatchObject({ ok: false, error: "bad_input" });
    await ok(s.ask("strategy.set", { account: A, since: PAID, tier: "5x" }));
    expect((await key(s)).paid).toBe(addMonth(PAID));
    const p = await plan(s), ten = R + 6 * WEEK - BURN;
    expect((await key(s)).tier).toBe("5x");
    expect(p.steps).toEqual([{ at: ten, tier: "10x" }]);
    expect(lane(p).filter((w) => w.tier).map((w) => [w.from, w.to])).toEqual([[PAID, R + 5 * WEEK], [R + 5 * WEEK, ten]]);
    expect(lane(p).find((w) => w.to === PAID)).toEqual({ from: R + 4 * WEEK, to: PAID });
    expect(lane(p).find((w) => w.from === ten)).toEqual({ from: ten, to: R + 6 * WEEK });
    // повышение записано: аккаунт снова на 10x — шаги от нового срока
    now(ten + HOUR);
    await ok(s.ask("strategy.set", { account: A, start: "2027-01-19", end: "2027-02-19", tier: "10x", amount: 200, currency: "USD" }));
    const q = await plan(s), paid = Date.UTC(2027, 1, 20);
    expect(q.paid).toBe(paid);
    expect(q.steps).toEqual([{ at: paid, tier: "5x" }, { at: R + 12 * WEEK - BURN, tier: "10x" }]);
    // тариф снят: шаги считать не из чего, недели идут без разрыва
    await ok(s.ask("keys.set", { name: A, protocol: "claude", tier: null }));
    const bare = await plan(s);
    expect([bare.paid, bare.steps, lane(bare).some((w) => w.tier)]).toEqual([paid, undefined, false]);
  });

  // чьё: решение дизайна 8 дек. (проход слепого архитектора) — якорь на 5x: «оплачено до» минус месяц, а не начало дня покупки
  it("7д · 5x куплен в день сброса недели, после сброса: шаг «10x» тот же, что до покупки, — записана она часом платежа или счётом", async () => {
    // сброс — суббота 10:00; 10x куплен 22 апр. 2027 22:00 и кончается 22 мая 22:00 — через 12 ч после сброса
    const SAT = Date.UTC(2027, 4, 22, 10), BUY = Date.UTC(2027, 3, 22, 22), END = Date.UTC(2027, 4, 22, 22), TEN = Date.UTC(2027, 5, 3, 22);
    expect([addMonth(BUY), subMonth(addMonth(END)), subMonth(Date.UTC(2027, 2, 31, 5))]).toEqual([END, END, Date.UTC(2027, 1, 28, 5)]);
    for (const how of ["час платежа", "счёт"]) {
      const s = await fleet();
      now(BUY);
      await ok(week(s, SAT, BUY));
      await ok(s.ask("strategy.set", { account: A, since: BUY, tier: "10x" }));
      const at = { from: END - WEEK, to: END + 4 * WEEK };
      expect((await plan(s, A, at)).steps, how).toEqual([{ at: END, tier: "5x" }, { at: TEN, tier: "10x" }]);
      now(END + HOUR);
      if (how === "счёт") await ok(s.ask("strategy.bill", { text: stripe({ no: "ABCD1234-0031", email: A.split("/")[1]!, plan: "Claude Max", since: Date.UTC(2027, 4, 22), until: Date.UTC(2027, 5, 22), price: "$100.00" }) }));
      else await ok(s.ask("strategy.set", { account: A, since: END, tier: "5x" }));
      const p = await plan(s, A, at);
      expect((await key(s)).tier, how).toBe("5x");
      expect(p.steps, how).toEqual([{ at: TEN, tier: "10x" }]);
      expect(TEN, how).toBe(SAT + 2 * WEEK - BURN);
      vi.useRealTimers();
    }
  });

  // решение дизайна: час шага прошёл — шаг стоит до своего сброса, потом на неделю позже
  it("8 · час шага «10x» прошёл, записи нет: до сброса час тот же; после сброса — на неделю позже, окна 5x тянутся до него; шаг «5x» и срок на месте; новый платёж — шаги от него", async () => {
    const s = await paidFleet();
    const first = R + 6 * WEEK - BURN;
    now(first + HOUR);
    expect((await plan(s)).steps).toEqual([{ at: PAID, tier: "5x" }, { at: first, tier: "10x" }]);
    now(R + 6 * WEEK + HOUR);
    const p = await plan(s);
    expect(p.steps).toEqual([{ at: PAID, tier: "5x" }, { at: first + WEEK, tier: "10x" }]);
    expect(p.paid).toBe(PAID);
    expect(lane(p).filter((w) => w.tier).at(-1)).toEqual({ from: R + 6 * WEEK, to: first + WEEK, tier: "5x" });
    await ok(s.ask("strategy.set", { account: A, since: first + WEEK, tier: "10x" }));
    const q = await plan(s);
    expect(q.paid).toBe(addMonth(first + WEEK));
    expect(q.steps![0]).toEqual({ at: q.paid, tier: "5x" });
    expect(q.steps![1]!.at).toBeGreaterThan(q.paid! + WEEK - BURN);
  });

  // чьё: решение сессии дизайна плана 8 дек. — после «оплачено до» аккаунт на 5x не берут: окон 5x там нет
  it("8б · ресурс на 5x, шаг «10x» пропущен, часы позже «оплачено до»: окна 5x кончаются в «оплачено до», до часа шага окон нет, прогноз 10x — от часа шага", async () => {
    const s = await paidFleet();
    now(PAID + 10 * HOUR);
    await ok(s.ask("strategy.set", { account: A, since: PAID, tier: "5x" }));
    const paid = addMonth(PAID);
    now(paid + HOUR);
    const p = await plan(s), ten = p.steps![0]!.at;
    expect(p.steps).toEqual([{ at: ten, tier: "10x" }]);
    expect(ten).toBeGreaterThan(paid);
    const five = lane(p).filter((w) => w.tier);
    expect(five.length).toBeGreaterThan(0);
    expect(five.at(-1)!.to).toBe(paid);
    expect(lane(p).filter((w) => w.from < ten && w.to > paid)).toEqual([]);
    expect(lane(p).find((w) => w.from === ten)).toMatchObject({ from: ten });
  });

  // решение сессии дизайна 6 дек.: срок хранится у ресурса рядом с записью подписки; формы «снять срок» нет
  it("9 · «оплачено до» лежит в записи ресурса: в keys.list — paid, машинам кадр на каждый новый срок; тот же час платежа повторно кадра не шлёт; новый токен и режим канала срок не стирают; аккаунт без платежа — недели без разрыва, срока и шагов нет", async () => {
    const s = await paidFleet();
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    expect((await key(s)).paid).toBe(PAID);
    const base = told();
    await ok(s.ask("strategy.set", { account: A, since: PAY, tier: "10x" }));
    expect(told()).toBe(base);
    await ok(s.ask("strategy.set", { account: A, since: PAY + DAY, tier: "10x" }));
    expect(told()).toBe(base + 1);
    expect((await key(s)).paid).toBe(PAID + DAY);
    await ok(s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-new2" }));
    await ok(s.ask("keys.set", { name: A, protocol: "claude", channels: { other: { mode: "first" } } }));
    expect(await key(s)).toMatchObject({ paid: PAID + DAY, tail: "new2", channels: { fable: { mode: "auto" }, other: { mode: "first" } } });
    await ok(week(s, R, PAY + HOUR, B));
    expect(await plan(s, B)).toEqual({ account: B, lanes: lanes(around(R)) });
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
  const night = { kind: "claude", account: "night@example.com", invoice: "ABCD1234-0023", tier: "10x", start: "2026-11-10", end: "2026-12-10", amount: 200, currency: "USD" };
  const samples: Array<[string, string, Record<string, unknown>]> = [
    ["а · Claude Ultra в долларах", BASE, night],
    ["б · план строкой Max plan - 20x", BASE.replace("Claude Ultra", "Max plan - 20x"), night],
    ["в · Claude Max за $100", stripe({ no: "ABCD1234-0024", email: "night@example.com", plan: "Claude Max", since: NOV10, until: DEC10, price: "$100.00" }), { ...night, invoice: "ABCD1234-0024", tier: "5x", amount: 100 }],
    ["г · кроны с налогом", stripe({
      no: "EFGH5678-0002", email: "fox@example.com", plan: "Claude Ultra", since: Date.UTC(2026, 9, 3), until: Date.UTC(2026, 10, 3), price: "1,879.20kr", due: "1,991.95kr",
      tail: ["Total excluding tax 1,879.20kr", `Tax - Maryland ${Z}6% on 1,879.20kr) 112.75kr`, "Total 1,991.95kr", "Amount due 1,991.95kr"],
    }), { kind: "claude", account: "fox@example.com", invoice: "EFGH5678-0002", tier: "10x", start: "2026-10-03", end: "2026-11-03", amount: 1991.95, currency: "SEK" }],
    ["д · НДС сверху", stripe({
      no: "ABCD1234-0025", email: "night@example.com", plan: "Claude Ultra", since: NOV10, until: DEC10, due: "$214.00 USD",
      tail: ["Total excluding tax $200.00", `VAT - Thailand ${Z}7% on $200.00${Z} $14.00`, "Total $214.00", "Amount due $214.00 USD"],
    }), { ...night, invoice: "ABCD1234-0025", amount: 214 }],
    ["е · период через Новый год", stripe({ no: "ABCD1234-0026", email: "night@example.com", plan: "Claude Ultra", since: Date.UTC(2026, 11, 30), until: Date.UTC(2027, 0, 30) }),
      { ...night, invoice: "ABCD1234-0026", start: "2026-12-30", end: "2027-01-30" }],
    ["ж · период в конце месяца", stripe({ no: "ABCD1234-0027", email: "night@example.com", plan: "Claude Ultra", since: Date.UTC(2026, 9, 31), until: Date.UTC(2026, 10, 30) }),
      { ...night, invoice: "ABCD1234-0027", start: "2026-10-31", end: "2026-11-30" }],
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
    for (const field of ["продавец", "Invoice number", "почта аккаунта", "Amount due", "период", "план"]) expect(e.why).toContain(field);
    const noPeriod = BASE.split("\n").filter((l) => !l.startsWith("Nov 10")).join("\n");
    try { parse(noPeriod); } catch (x) { e = x; }
    expect(e).toMatchObject({ word: "bad_bill" });
    expect(e.why).toContain("период");
    for (const field of ["Invoice number", "почта аккаунта", "Amount due", "план"]) expect(e.why).not.toContain(field);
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
  it("13 · счёт аккаунта Claude: ответ — все поля счёта и «оплачено до» — конец дня, которым кончается период; тот же срок в keys.list и в плане; последний счёт виден в strategy.get", async () => {
    const s = await billed();
    const r = await s.ask("strategy.bill", { text: text() });
    const want: Bill = { account: A, invoice: "ABCD1234-0023", tier: "10x", start: "2026-11-10", end: "2026-12-10", amount: 200, currency: "USD", by: "pult~yuri@example.com" };
    expect(r).toMatchObject({ ok: true, result: { bill: want, paid: DEC10 + DAY } });
    expect((await key(s)).paid).toBe(DEC10 + DAY);
    expect(await plan(s)).toMatchObject({ paid: DEC10 + DAY, bill: want });
    expect((await plan(s, B)).bill).toBeUndefined();
  });

  // чьё: дизайн «Страница узнаёт об изменении» (тикет pmx6r0757-140) — план собран из записей ключей: о нём говорят они; своих записей у плана нет
  it("кадр страницам: час платежа записан — кадры от .keys (тариф и срок), от .strategy нет; счёт записан — кадры от .keys (запись подписки, тариф и срок); не счёт и чтение плана — ни одного", async () => {
    const s = await billed();
    s.pages();
    await ok(s.ask("strategy.set", { account: A, since: NOV10, tier: "10x" }));
    expect(s.pages()).toEqual([{ type: "changed", from: ".keys" }, { type: "changed", from: ".keys" }]);
    expect(await s.ask("strategy.bill", { text: "не счёт" })).toMatchObject({ ok: false, error: "bad_bill" });
    await plan(s);
    expect(s.pages()).toEqual([]);
    await ok(s.ask("strategy.bill", { text: text({ email: B }) }));
    expect(s.pages()).toEqual([{ type: "changed", from: ".keys" }, { type: "changed", from: ".keys" }, { type: "changed", from: ".keys" }]);
    expect((await key(s, B)).tier).toBe("10x");
  });

  // решение при реализации: в счёте назван день, часа нет — срок, записанный часом платежа в тот же день, точнее
  it("14 · срок, записанный часом платежа в день конца периода, счёт не сдвигает; срок другого дня — сдвигает", async () => {
    expect(billPaid({ end: "2026-12-10" })).toBe(DEC10 + DAY);
    expect(billPaid({ end: "2026-12-10" }, DEC10 + 7 * HOUR)).toBe(DEC10 + 7 * HOUR);
    expect(billPaid({ end: "2026-12-10" }, DEC10 - HOUR)).toBe(DEC10 + DAY);
    const s = await billed();
    await ok(s.ask("strategy.set", { account: A, since: NOV10 + 7 * HOUR, tier: "10x" }));
    expect((await key(s)).paid).toBe(DEC10 + 7 * HOUR);
    expect(await s.ask("strategy.bill", { text: text() })).toMatchObject({ ok: true, result: { paid: DEC10 + 7 * HOUR } });
    expect((await key(s)).paid).toBe(DEC10 + 7 * HOUR);
  });

  // пункт 8 решения дизайна: действует запись с более поздним началом периода, при равном начале — записанная позже
  it("15 · счёт с периодом раньше действующей записи — отказ stale: срок и запись прежние; счёт с тем же началом заменяет запись", async () => {
    const s = await billed();
    await ok(s.ask("strategy.bill", { text: text() }));
    expect(await s.ask("strategy.bill", { text: text({ no: "ABCD1234-0022", since: Date.UTC(2026, 9, 10), until: NOV10 }) })).toMatchObject({ ok: false, error: "stale", why: expect.stringContaining("2026-11-10") });
    expect((await key(s)).paid).toBe(DEC10 + DAY);
    expect((await plan(s)).bill!.invoice).toBe("ABCD1234-0023");
    // то же начало с новым концом периода — запись заменена
    await ok(s.ask("strategy.bill", { text: text({ until: DEC10 + DAY }) }));
    expect((await plan(s)).bill!.end).toBe("2026-12-11");
    expect((await key(s)).paid).toBe(DEC10 + 2 * DAY);
  });

  // решение сессии дизайна 6 дек.: счёт Claude с идущим периодом ставит срок сам, если срока нет или он раньше конца периода
  it("16 · счёт Claude с идущим периодом ставит срок без отдельного вызова; срок позже конца периода счёт не двигает; период счёта кончился — срока нет", async () => {
    const s = await billed();
    expect(await s.ask("strategy.bill", { text: text() })).toMatchObject({ ok: true, result: { paid: DEC10 + DAY } });
    expect((await key(s)).paid).toBe(DEC10 + DAY);
    // платёж записан часом: срок позже конца периода счёта
    const later = addMonth(NOV10 + 20 * DAY);
    await ok(s.ask("strategy.set", { account: A, since: NOV10 + 20 * DAY, tier: "10x" }));
    expect(await s.ask("strategy.bill", { text: text({ until: DEC10 + DAY }) })).toMatchObject({ ok: true, result: { paid: later } });
    expect((await key(s)).paid).toBe(later);
    // B: период счёта кончился до загрузки
    now(DEC10 + 3 * DAY);
    const r = await s.ask("strategy.bill", { text: text({ no: "EFGH5678-0001", email: B }) });
    expect(r.ok).toBe(true);
    expect((r.result as { paid?: number }).paid).toBeUndefined();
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
      { account: C, invoice: "ABCD1234-0023", tier: "10x", start: "2026-11-10", end: "2026-12-10", amount: 200, currency: "USD", by: BY },
      { account: G, invoice: "AB12CD34-0025", tier: "ChatGPT Pro", start: "2026-11-17", end: "2026-12-17", amount: 200, currency: "USD", by: BY },
      { account: Y, invoice: "SOP.1111-2222-3333-44444", tier: "Google AI Ultra", start: "2026-11-25", end: "2026-12-25", amount: 8999.99, currency: "TRY", by: BY },
    ]);
    expect([(await key(s, C)).tier, (await key(s, G)).tier, (await key(s, Y)).tier]).toEqual(["10x", undefined, undefined]);
    // ресурса этого вида с почтой счёта нет — отказ называет вид
    await ok(s.ask("keys.remove", { name: G }));
    expect(await s.ask("strategy.bill", { text: OPENAI })).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("chatgpt") });
  });

  // пункт 7 решения: у ChatGPT и Gemini «оплачено до» — день продления: срок траты и выбор не меняет, ресурс после неё не закрывается
  it("день продления не закрывает ChatGPT и Gemini: после него ресурс остаётся кандидатом сессии, недели идут без разрыва, шагов нет; аккаунт Claude после конца оплаты закрыт", async () => {
    const s = await three();
    const R = Date.UTC(2026, 10, 30, 12);
    for (const [name, win] of [[C, "seven_day"], [G, "codex-weekly"], [Y, "gemini-weekly"]] as const) await ok(s.ask("keys.limits", { name, limits: [{ name: win, used: 0.2, resets: R, at: Date.now() }] }, "klaptop"));
    for (const text of [CLAUDE_BILL, OPENAI, PLAY]) await ok(s.ask("strategy.bill", { text }));
    await ok(s.ask("keys.route", { project: "site", all: true }));
    // 27 дек.: все три периода кончились
    now(Date.UTC(2026, 11, 27));
    const END = { [G]: Date.UTC(2026, 11, 18), [Y]: Date.UTC(2026, 11, 26) };
    for (const [name, win] of [[G, "codex-weekly"], [Y, "gemini-weekly"]] as const) {
      const p = await plan(s, name);
      expect([p.paid, p.steps]).toEqual([END[name], undefined]);
      expect(lane(p, win)).toEqual(around(R));
      expect((await key(s, name)).paid).toBeUndefined();
    }
    const l = (await s.ask("keys.ladder", {}, "klaptop")).result as Ladder;
    expect([ladderRungs(l, "codex", "site").map((r) => [r.account, r.until === undefined]), ladderRungs(l, "gemini", "site").map((r) => [r.account, r.until === undefined]), ladderRungs(l, "other", "site").map((r) => [r.account, r.until === undefined])])
      .toEqual([[[G, true]], [[Y, true]], [[C, false]]]);
    const c = await plan(s, C);
    expect(c.paid).toBe(DEC10 + DAY);
    expect(c.steps![0]).toEqual({ at: DEC10 + DAY, tier: "5x" });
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
  it("границы подписки: поля называются все вместе и отдельно от часа платежа; у Claude тариф 5x или 10x идёт в ресурс, запись с идущим периодом называет «оплачено до»; час платежа ресурсу не Claude — отказ словами; не админу закрыто", async () => {
    const s = await three();
    const hand = { account: C, start: "2026-11-20", end: "2026-12-20", tier: "5x", amount: 100, currency: "USD" };
    const { currency: _c, ...part } = hand;
    expect(await s.ask("strategy.set", part)).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.set", { ...hand, since: NOV10, tier: "10x" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.set", { account: C })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.set", { ...hand, tier: "Max" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("5x или 10x") });
    expect(await s.ask("strategy.set", { ...hand, end: "2026-11-19" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("strategy.set", hand, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("strategy.set", { ...hand, account: "claude/nobody@example.com" })).toMatchObject({ ok: false, error: "not_found" });
    // решение сессии дизайна 6 дек.: цикл «платёж и кенсел» есть только у Claude
    expect(await s.ask("strategy.set", { account: G, since: NOV10, tier: "10x" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("только аккаунту Claude") });
    expect((await plan(s, G)).paid).toBeUndefined();
    await ok(s.ask("strategy.set", hand));
    expect(await key(s, C)).toMatchObject({ tier: "5x", paid: Date.UTC(2026, 11, 21) });
    expect(await plan(s, C)).toMatchObject({ paid: Date.UTC(2026, 11, 21), bill: { ...hand, by: BY } });
  });

  // слово сессии дизайна 6 дек.: запись подписки переезжает с ресурсом при переименовании — вместе с ключом, окнами и пулами
  it("запись подписки и срок оплаты переезжают с ресурсом при переименовании и не стираются новым токеном", async () => {
    const s = await three();
    await ok(s.ask("strategy.bill", { text: CLAUDE_BILL }));
    await ok(s.ask("keys.set", { name: C, protocol: "claude", rename: "claude/fox@example.com" }));
    expect(await plan(s, "claude/fox@example.com")).toMatchObject({ paid: DEC10 + DAY, bill: { invoice: "ABCD1234-0023" } });
    await ok(s.ask("strategy.bill", { text: OPENAI }));
    await ok(s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-2" }));
    await ok(s.ask("keys.set", { name: G, protocol: "chatgpt", rename: "chatgpt/fox@example.com" }));
    expect((await plan(s, "chatgpt/fox@example.com")).bill).toMatchObject({ account: "chatgpt/fox@example.com", invoice: "AB12CD34-0025", end: "2026-12-17" });
    expect(await plan(s, G)).toBeUndefined();
  });
});

// чьё: приёмка code-triage 24 дек. — тем же отбором, что список ключей
describe("план подписок: чей", () => {
  it("участнику — ресурсы, данные его проектам, вместе с их записью подписки; админу — все; не дано ничего — пусто", async () => {
    const s = await fleet([A, B]);
    await ok(s.ask("strategy.set", { account: A, since: D0, tier: "10x" }));
    s.state.projects = [{ id: "app", name: "Приложение", members: ["~oleg@example.com"] }];
    const seen = async (as: string) => ((await s.ask("strategy.get", span(), as)).result as { accounts: PlanAccount[] }).accounts;
    expect(await seen("koleg1")).toEqual([]);
    await ok(s.ask("keys.pool", { name: "app", accounts: [A] }));
    await ok(s.ask("keys.route", { project: "app", pools: ["app"] }));
    const all = await seen("kyura1");
    expect(all.map((a) => a.account).sort()).toEqual([A, B].sort());
    expect(await seen("koleg1")).toEqual(all.filter((a) => a.account === A));
    expect(all.find((a) => a.account === A)!.paid).toBe(addMonth(D0));
  });
});

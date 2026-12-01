// Модель подписки аккаунта Claude: когда нажимать апгрейд и на какие окна ложится цикл. Чистые функции; время — мс.
// Цикл: откат на 5x в день оплаты → дни на 5x → апгрейд на 10x (с него начинается новый месяц оплаты) → окна 10x до того же числа следующего месяца → откат.
// Окно — отрезок между двумя обнулениями счётчика недели: сброс недели по своему часу, откат, апгрейд.
// Час апгрейда выбирается взглядом на один цикл вперёд: опыт 1 дек. 2026 — до перебора на год ему не хватает 0–1,3 пункта прироста, считается он за 0,1 мс.
// Апгрейд счётчик не обнуляет — так модель считает всегда: при быстром выжигании час от этого не зависит (опыт: разница до 0,2 пункта).
import type { PlanStep, PlanWindow } from "@sb/protocol";

export const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
/** Эмпирическая калибровка по логам ClickHouse (1 дек. 2026): на 5x (foooohhhoooo) полное 5ч окно даёт ~12% недели (8 окон ≈ 36–40ч),
 *  на 10x (mypoelife) — ~15% недели (7 окон ≈ 32–36ч). 5-часовой потолок масштабируется с тарифом, поэтому 5x не сгорает вдвое быстрее 10x. */
export const BURN_5X = 36 * HOUR;
export const BURN_10X = 36 * HOUR;
/** Минимальная выдержка после отката до перебора часов апгрейда (одно 5ч окно). */
export const MIN_WAIT = 5 * HOUR;
/** Месяц подписки, $: день на 5x стоит тридцатую часть. */
const PRICE = { "5x": 100, "10x": 200 };
/** Цена доллара в единицах лимита — мерило «стоит ли ждать на 5x»: единицы на доллар у чистого 10x с запасом в четверть (опыт: при запасе от 15 до 50 % выбор тот же). */
const DOLLAR = ((10 / 7) * (365 / 12) / PRICE["10x"]) * 1.25;
/** Насколько вперёд строится план. */
export const AHEAD_MS = 45 * DAY;

/** То же число следующего месяца, тот же час (UTC); числа нет — последний день месяца. */
export function addMonth(t: number): number {
  const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes());
}
/** Первый сброс недели строго после t: сбросы идут от якоря шагом в неделю. */
export const nextReset = (anchor: number, t: number): number => anchor + (Math.floor((t - anchor) / WEEK) + 1) * WEEK;
/** Два часа сброса лежат на разных недельных сетках: расходятся больше чем на час. */
export function offGrid(a: number, b: number): boolean {
  const d = (((a - b) % WEEK) + WEEK) % WEEK;
  return d > HOUR && d < WEEK - HOUR;
}
/** Сколько единиц из корзины cap (внутри тарифа с полным временем выжигания fullBurn и потолком tierCap) флот успеет потратить за окно len. */
const spent = (cap: number, len: number, tierCap: number, fullBurn: number): number =>
  cap * Math.min(1, len / ((fullBurn * cap) / tierCap));

/** Один цикл: откат в down, апгрейд в up. Сколько единиц лимита он даёт и во что обходится; shift — апгрейд сдвигает сброс недели на свой час. */
export function cycle(down: number, up: number, anchor: number, shift: boolean): { units: number; cost: number; next: number; anchor: number } {
  let units = 0, carried = 0;
  for (let t = down; t < up; ) {
    const reset = nextReset(anchor, t), to = Math.min(reset, up), got = spent(5, to - t, 5, BURN_5X);
    units += got;
    // апгрейд посреди недели: потраченное на 5x остаётся в счётчике этой недели
    carried = to < reset ? got : 0;
    t = to;
  }
  const grid = shift ? up : anchor, next = addMonth(up);
  for (let t = up, first = true; t < next; first = false) {
    const to = Math.min(nextReset(grid, t), next);
    // первое окно 10x на прежней сетке: из десяти единиц недели часть уже потрачена на 5x
    units += spent(first && !shift ? 10 - carried : 10, to - t, 10, BURN_10X);
    t = to;
  }
  return { units, cost: (PRICE["5x"] * (up - down)) / (30 * DAY) + PRICE["10x"], next, anchor: grid };
}

/** Лучший час апгрейда после отката в down: целый час не раньше MIN_WAIT после отката и не раньше часа, в котором лежит from; перебор — на неделю вперёд.
 *  Лучший час прошёл, а апгрейда не было — им становится идущий час либо следующий выгодный. */
export function pick(down: number, anchor: number, shift: boolean, from: number): number {
  const lo = Math.max(Math.ceil((down + MIN_WAIT) / HOUR), Math.floor(from / HOUR)) * HOUR;
  let top = lo, best = -Infinity;
  for (let up = lo; up <= lo + WEEK; up += HOUR) {
    const c = cycle(down, up, anchor, shift);
    const v = c.units - DOLLAR * c.cost;
    if (v > best + 1e-9) (best = v), (top = up);
  }
  return top;
}

/** Последний счёт аккаунта глазами модели: план и период, мс. У счёта 10x end — конец дня оплаты: в счёте назван день, откат срабатывает в какой-то его час. */
export type Period = { tier: "5x" | "10x"; start: number; end: number };

/** План аккаунта от последнего счёта: окна и шаги до now + AHEAD_MS. anchor — час сброса недели, как его называет Claude; не назван — сетка от начала периода счёта.
 *  Идёт период 10x — окна до дня оплаты, там откат; дальше дни на 5x до часа апгрейда, который выбирает модель, и следующий цикл.
 *  Окно перед откатом кончается в начале дня оплаты — в самый ранний час, когда откат может сработать: к нему и надо потратить лимит;
 *  дни на 5x идут с того же часа — окно у аккаунта есть всегда. Шаг «откат» и выбор часа апгрейда — от конца дня: раньше апгрейд не назначить. */
export function layout(last: Period, anchor: number | undefined, shift: boolean, now: number): { windows: PlanWindow[]; steps: PlanStep[] } {
  const windows: PlanWindow[] = [], steps: PlanStep[] = [], horizon = now + AHEAD_MS;
  let grid = anchor ?? last.start;
  const lay = (from: number, to: number, tier: "5x" | "10x") => {
    for (let a = from; a < to; ) {
      const b = Math.min(nextReset(grid, a), to);
      windows.push({ from: a, to: b, tier });
      a = b;
    }
  };
  const on10 = last.tier === "10x" && last.end > now;
  // счёт 10x называет день оплаты концом периода; счёт 5x выписан в день отката — его начало
  let down = last.tier === "10x" ? last.end : last.start;
  let low = last.tier === "10x" ? last.end - DAY : last.start;
  if (on10) (lay(last.start, low, "10x"), steps.push({ at: last.end, kind: "down" }));
  while (down < horizon) {
    const up = pick(down, grid, shift, now);
    lay(low, up, "5x");
    steps.push({ at: up, kind: "up" });
    if (shift) grid = up;
    const next = addMonth(up);
    lay(up, next, "10x");
    steps.push({ at: next, kind: "down" });
    down = low = next;
  }
  return { windows: windows.filter((w) => w.to > now - 2 * DAY && w.from < horizon), steps: steps.filter((s) => s.at < horizon) };
}

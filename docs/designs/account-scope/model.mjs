// Математическая модель подписки аккаунта: когда нажимать апгрейд, чтобы получить больше единиц лимита на доллар.
// Время — часы от начала. Состояние между циклами — один момент E: откат на 5x только что сработал, счётчик недели 0.
// Решение цикла — час апгрейда u. Переход: 5x до u, затем 10x до того же числа следующего месяца (календарь настоящий), там снова откат.
// Параметры: reset — апгрейд обнуляет счётчик; shift — апгрейд сдвигает сброс недели на свой час; tau — за сколько часов выжигается полная корзина 10x.
// Оптимум ищется динамическим программированием по абсолютному времени; цель — единицы на доллар (метод Динкельбаха) или единицы в день.
const H = 24, WEEK = 7 * H;
const START = Date.UTC(2026, 11, 1, 0);                       // 1 дек 2026
const addMonth = (h) => {                                      // то же число следующего месяца, тот же час
  const d = new Date(START + h * 3600e3);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Math.round((Date.UTC(y, m, Math.min(day, last), d.getUTCHours()) - START) / 3600e3);
};
const HORIZON = 365 * H;

/** Один цикл: откат в E, апгрейд в u, сбросы недели — anchor + 7k дней. Возвращает единицы, доллары, следующий E и новый якорь недели. */
export function cycle(E, u, anchor, p) {
  const nextReset = (t) => anchor + Math.ceil((t - anchor + 1e-9) / WEEK) * WEEK;   // первый сброс строго после t
  const burn = (cap, len) => cap * Math.min(1, len / (p.tau * cap / 10));            // корзина cap единиц за окно длиной len
  let units = 0, t = E, carried = 0;
  // 5x: окна между сбросами до апгрейда
  for (;;) {
    const r = nextReset(t), end = Math.min(r, u);
    carried = burn(5, end - t);
    units += carried;
    if (r >= u) break;
    t = r; carried = 0;
  }
  const cost5 = 100 * (u - E) / (30 * H);
  let a = anchor;
  if (p.shift) a = u;
  const next = (t2) => a + Math.ceil((t2 - a + 1e-9) / WEEK) * WEEK;
  const E2 = addMonth(u);
  // 10x: первое окно — с учётом того, что уже потрачено на 5x в этой неделе, если апгрейд счётчик не обнуляет
  let w = u, first = true, windows = 0;
  while (w < E2) {
    const end = Math.min(next(w), E2);
    const cap = first && !p.reset && !p.shift ? 10 - carried : 10;
    units += burn(cap, end - w);
    windows++; first = false; w = end;
  }
  return { units, cost: cost5 + 200, E2, anchor: a, windows, lead: next(u) - u, wait: u - E, last: E2 - (a + Math.floor((E2 - a - 1e-9) / WEEK) * WEEK) };
}

/** Лучший план от момента E при цене доллара lambda и цене дня mu: максимум суммы (единицы − lambda·доллары − mu·дни).
 *  В памяти — только числа и выбранный час; план восстанавливается проходом по выбранным часам. */
const STEP = 2;
function solve(E0, anchor0, p, lambda, mu, policy) {
  const memo = new Map();
  const best = (E, anchor) => {
    if (E >= HORIZON) return { v: 0, units: 0, cost: 0, hours: 0 };
    const key = E * 200 + (p.shift ? 0 : ((anchor % WEEK) + WEEK) % WEEK);
    const hit = memo.get(key);
    if (hit) return hit;
    let top = null;
    const lo = E + Math.ceil(p.tau / 2);                     // сначала выжечь 5x
    for (let u = lo; u <= E + WEEK + Math.ceil(p.tau / 2); u += policy ? 1 : STEP) {
      if (policy && !policy(E, u, anchor, lo)) continue;
      const c = cycle(E, u, anchor, p);
      const tail = best(c.E2, c.anchor);
      const v = c.units - lambda * c.cost - mu * (c.E2 - E) / H + tail.v;
      if (!top || v > top.v + 1e-9) top = { v, units: c.units + tail.units, cost: c.cost + tail.cost, hours: c.E2 - E + tail.hours, u };
    }
    memo.set(key, top);
    return top;
  };
  const r = best(E0, anchor0);
  const plan = [];
  for (let E = E0, anchor = anchor0; E < HORIZON; ) {
    const c = cycle(E, best(E, anchor).u, anchor, p);
    plan.push({ E, ...c });
    E = c.E2; anchor = c.anchor;
  }
  return { ...r, plan };
}

/** Среднее по всем фазам недели: якорь сброса сдвигается на каждый час недели. Цель ratio — единицы на доллар, rate — единицы в день. */
function evaluate(p, goal, policy) {
  let U = 0, C = 0, T = 0; const leads = {}, waits = [], wins = {};
  for (let phase = 5; phase <= WEEK; phase += 24) {
    let lambda = goal === "ratio" ? 0.3 : 0, mu = 0, r;
    for (let i = 0; i < 6; i++) {
      r = solve(0, phase, p, lambda, mu, policy);
      const next = goal === "ratio" ? r.units / r.cost : lambda;
      if (goal === "rate") { const m2 = r.units / (r.hours / H); if (Math.abs(m2 - mu) < 1e-7) break; mu = m2; continue; }
      if (Math.abs(next - lambda) < 1e-7) break;
      lambda = next;
    }
    U += r.units; C += r.cost; T += r.hours;
    for (const c of r.plan) { const L = Math.round(c.lead); leads[L] = (leads[L] ?? 0) + 1; waits.push(c.wait); wins[c.windows] = (wins[c.windows] ?? 0) + 1; }
  }
  const n = waits.length;
  const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}:${Math.round((100 * v) / n)}%`).join(" ");
  return { perDollar: U / C, perDay: U / (T / H), wait: waits.reduce((a, b) => a + b, 0) / n / H, windows: top(wins), leads: top(leads) };
}

const BASE = { perDollar: (10 / 7) * (365 / 12) / 200, perDay: 10 / 7 };
const fmt = (r) => `${r.perDollar.toFixed(4)} ед/$ (${r.perDollar >= BASE.perDollar ? "+" : ""}${((r.perDollar / BASE.perDollar - 1) * 100).toFixed(1)}%) · ${r.perDay.toFixed(3)} ед/день (${((r.perDay / BASE.perDay - 1) * 100).toFixed(1)}%) · на 5x ${r.wait.toFixed(1)} дн · окон ${r.windows} · часов до сброса ${r.leads}`;
const POLICY = {
  "всегда за 40 ч до сброса": (E, u, anchor) => { const r = anchor + Math.ceil((u - anchor + 1e-9) / WEEK) * WEEK; return r - u === 40; },
  "сразу после выжигания 5x": (E, u, anchor, lo) => u === lo,
};
if (process.argv[1]?.endsWith("model.mjs")) {
  console.log(`чистый 10x: ${BASE.perDollar.toFixed(4)} ед/$ · ${BASE.perDay.toFixed(3)} ед/день\n`);
  for (const tau of [10, 30]) for (const [name, p] of [["апгрейд обнуляет, сброс на месте", { reset: true, shift: false }], ["не обнуляет, сброс на месте", { reset: false, shift: false }], ["сброс сдвигается на час апгрейда", { reset: true, shift: true }]]) {
    console.log(`— ${name} · корзина 10x выжигается за ${tau} ч`);
    const pp = { ...p, tau };
    for (const [pn, pol] of Object.entries(POLICY)) console.log(`   ${pn.padEnd(28)} ${fmt(evaluate(pp, "ratio", pol))}`);
    console.log(`   ${"оптимум: единицы на доллар".padEnd(28)} ${fmt(evaluate(pp, "ratio"))}`);
    console.log(`   ${"оптимум: единицы в день".padEnd(28)} ${fmt(evaluate(pp, "rate"))}`);
  }
}

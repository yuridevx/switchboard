// Запуск: node docs/designs/strategy-v3/planner.mjs
// Опыт: выбор часа апгрейда — нынешний (main), v3 (интеграл E_burn ±12 ч) и простые варианты — на одной «правде»:
// лимит недели горит пятичасовыми окнами (доля недели за окно — delta), год циклов, семь сдвигов сетки недели.
// Два мира: «час отката случаен» (±12 ч вокруг того же числа следующего месяца) и «час отката = час апгрейда» (годовщина оплаты с точностью до минуты).
const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
const DOLLAR = ((10 / 7) * (365 / 12) / 200) * 1.25;
const addMonth = (t) => { const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes()); };
const nextReset = (anchor, t) => anchor + (Math.floor((t - anchor) / WEEK) + 1) * WEEK;

/* ===== правда: сколько единиц сгорит за окно ===== */
const TAU = 2; // за столько часов флот выбирает одно пятичасовое окно (прод 1 дек.: 1,3 ч под нагрузкой)
function real(capUnits, tierCap, lenH, delta) {
  if (lenH <= 0 || capUnits <= 0) return 0;
  const full = Math.floor(lenH / 5), bursts = full + Math.min(1, (lenH - full * 5) / TAU);
  return Math.min(capUnits, tierCap * bursts * delta);
}
/** Цикл по правде: random — час отката случаен в ±12 ч; иначе откат ровно в downMid и в addMonth(up). */
function evalCycle(downMid, up, anchor, shift, truth, random) {
  let U = 0, C = 0;
  const offs = random ? Array.from({ length: 24 }, (_, i) => (-12 + i + 0.5) * HOUR) : [0];
  for (const off of offs) {
    const down = downMid + off, next = addMonth(up) + off;
    let units = 0, carried = 0;
    for (let t = Math.min(down, up); t < up; ) { const r = nextReset(anchor, t), to = Math.min(r, up), got = real(5, 5, (to - t) / HOUR, truth.d5); units += got; carried = to < r ? got : 0; t = to; }
    const grid = shift ? up : anchor;
    for (let t = up, first = true; t < next; first = false) { const to = Math.min(nextReset(grid, t), next); units += real(first && !shift ? 10 - carried : 10, 10, (to - t) / HOUR, truth.d10); t = to; }
    U += units; C += (100 * Math.max(0, up - down)) / (addMonth(down) - down) + 200;
  }
  return { units: U / offs.length, cost: C / offs.length };
}

/* ===== планировщики ===== */
/** Общий перебор: модель цикла → лучший час. */
function search(lo, hi, value) { let top = lo, best = -Infinity; for (let up = lo; up <= hi; up += HOUR) { const v = value(up); if (v > best + 1e-9) { best = v; top = up; } } return top; }
/** Линейная модель цикла (как в main): корзина горит ровно, полная — за T часов. early — на сколько раньше считать следующий откат (запас на час оплаты). */
function linear(down, up, anchor, shift, T5, T10, early = 0) {
  const spent = (cap, len, tierCap, T) => cap * Math.min(1, Math.max(0, len) / ((T * HOUR * cap) / tierCap));
  let units = 0, carried = 0;
  for (let t = down; t < up; ) { const r = nextReset(anchor, t), to = Math.min(r, up), got = spent(5, to - t, 5, T5); units += got; carried = to < r ? got : 0; t = to; }
  const grid = shift ? up : anchor, next = addMonth(up) - early;
  for (let t = up, first = true; t < next; first = false) { const to = Math.min(nextReset(grid, t), next); units += spent(first && !shift ? 10 - carried : 10, to - t, 10, T10); t = to; }
  return units - DOLLAR * ((100 * (up - down)) / (30 * DAY) + 200);
}
const PLANNERS = {
  // main: откат — конец дня оплаты, выдержка 5 ч, полная неделя за 36 ч на обоих планах
  "main": (downMid, anchor, shift) => { const down = downMid + 12 * HOUR, lo = Math.ceil((down + 5 * HOUR) / HOUR) * HOUR; return search(lo, lo + WEEK, (up) => linear(down, up, anchor, shift, 36, 36)); },
  // v3: интеграл по ±12 ч
  "v3": (downMid, anchor, shift) => {
    const Fq = (x, q, T) => (x <= 0 ? 0 : x < q * T ? (x * x) / (2 * T) : q * x - (q * q * T) / 2);
    const E = (cap, tierCap, len, T, h) => { const q = Math.max(0, Math.min(1, cap / tierCap)); return q <= 0 ? 0 : h <= 0 ? tierCap * Math.min(q, Math.max(0, len) / T) : (tierCap / (2 * h)) * (Fq(len + h, q, T) - Fq(len - h, q, T)); };
    const lo = Math.ceil((downMid + 12 * HOUR) / HOUR) * HOUR, hi = Math.max(lo + WEEK, nextReset(anchor, downMid) + WEEK);
    return search(lo, hi, (up) => {
      let units = 0, carried = 0;
      for (let t = downMid; t < up; ) { const r = nextReset(anchor, t), to = Math.min(r, up), got = E(5, 5, (to - t) / HOUR, 40, t === downMid ? 12 : 0); units += got; carried = to < r ? got : 0; t = to; }
      const grid = shift ? up : anchor, next = addMonth(up);
      for (let t = up, first = true; t < next; first = false) { const r = nextReset(grid, t), to = Math.min(r, next); units += E(first && !shift ? 10 - carried : 10, 10, (to - t) / HOUR, 5 / 0.15, to === next ? 12 : 0); t = to; }
      return units - DOLLAR * ((100 * Math.max(0, up - downMid)) / (addMonth(downMid) - downMid) + 200);
    });
  },
  // простой: main, но следующий откат считается началом своего дня (−12 ч от середины): запас вместо интеграла
  "main + запас 12 ч": (downMid, anchor, shift) => { const down = downMid + 12 * HOUR, lo = Math.ceil(down / HOUR) * HOUR; return search(lo, lo + WEEK, (up) => linear(down, up, anchor, shift, 36, 36, 12 * HOUR)); },
  // простой и знающий час: откат — ровно в свой час (годовщина апгрейда), запаса нет
  "час известен": (downMid, anchor, shift) => { const lo = Math.ceil(downMid / HOUR) * HOUR; return search(lo, lo + WEEK, (up) => linear(downMid, up, anchor, shift, 36, 36)); },
};

function year(planner, shift, truth, random) {
  const START = Date.UTC(2026, 11, 1), END = START + 365 * DAY;
  let U = 0, C = 0, n = 0;
  for (let phase = 0; phase < 7; phase++) {
    const anchor = START + phase * DAY + 10 * HOUR;
    for (let downMid = START + 12 * HOUR; downMid < END; ) { const up = planner(downMid, anchor, shift), r = evalCycle(downMid, up, anchor, shift, truth, random); U += r.units; C += r.cost; n++; downMid = addMonth(up); }
  }
  return U / C;
}

const BASE = (10 / 7) * (365 / 12) / 200; // чистый 10x без циклов, единиц на доллар
const TRUTHS = { "окно = 12,5 % недели (40 ч)": { d5: 0.125, d10: 0.125 }, "окно = 14 % (36 ч)": { d5: 5 / 36, d10: 5 / 36 }, "окно = 16 % (31 ч)": { d5: 0.16, d10: 0.16 }, "5x 12,5 % · 10x 15 % (как в задании)": { d5: 0.125, d10: 0.15 } };
const out = [];
for (const random of [true, false]) for (const shift of [false, true]) for (const [tn, truth] of Object.entries(TRUTHS)) {
  const row = { world: random ? "час отката случаен" : "час отката = час апгрейда", shift, truth: tn };
  for (const [name, p] of Object.entries(PLANNERS)) row[name] = year(p, shift, truth, random);
  out.push(row);
  console.log(`${row.world.padEnd(26)} · сдвиг сетки ${shift ? "да " : "нет"} · ${tn.padEnd(36)} · ` + Object.keys(PLANNERS).map((n) => `${n} ${row[n].toFixed(4)} (+${((row[n] / BASE - 1) * 100).toFixed(1)}%)`).join(" · "));
}
console.log("\nСреднее, единиц на доллар (и прирост к чистому 10x):");
for (const world of ["час отката случаен", "час отката = час апгрейда"]) {
  const xs = out.filter((r) => r.world === world);
  console.log(world.padEnd(26) + " · " + Object.keys(PLANNERS).map((n) => { const v = xs.reduce((s, r) => s + r[n], 0) / xs.length; return `${n} ${v.toFixed(4)} (+${((v / BASE - 1) * 100).toFixed(1)}%)`; }).join(" · "));
}

// Запуск: node docs/designs/strategy-v3/model.mjs — свод по правилам в конце вывода (около четырёх минут).
// Опыт: три правила контроллера на модели флота из host/test/controller.test.ts (модель перенесена как есть, канал — обычные модели).
//   cur    — правило main: отставание lag = остаток × длина окна / осталось, ступени, режим «выжечь» на окнах 10x плана до 48 ч;
//   v3     — задание: давление ρ = W_req / H_eff, Φ(ρ), демпфер пяти часов, защита срока, порог 0,25;
//   simple — одна величина: давление = остаток × 168 ч / часы до срока; счёт — его форма (в дизайне — квадрат) / (1 + тёплые); порог переноса — параметр.
const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY, EPS = 1e-9, GAP = 1.5, LATE = 1 / 1.3;
const T0 = Date.UTC(2026, 11, 1, 12);

const live = (a, n, now) => { const w = a.limits[n]; return w && (w.resets === 0 || w.resets > now) ? w : undefined; };
const used = (a, n, now) => live(a, n, now)?.used ?? 0;
const open = (a, now) => !!a && a.mode !== "off" && used(a, "five_hour", now) < 1 && used(a, "seven_day", now) < 1 && 1 - used(a, "seven_day", now) > EPS;
const span = (a, now) => {
  if (a.strategy && a.strategy.to > now) return a.strategy;
  const w = live(a, "seven_day", now);
  return w && w.resets ? { from: w.resets - WEEK, to: w.resets } : { from: now, to: now + WEEK };
};
const TIER = { off: -1, auto: 0, first: 1, burn: 2 };
const best = (list, above) => list.reduce((b, c) => (!b || above(c, b) ? c : b), undefined);

/* ===== cur ===== */
function cur() {
  const cands = (all, warm, now) => Object.keys(all).sort().filter((n) => open(all[n], now)).map((n) => {
    const a = all[n], w = warm[n] ?? 0, { from, to } = span(a, now), rem = 1 - used(a, "seven_day", now);
    const lag = (rem * (to - from)) / Math.max(HOUR, to - now), late = lag > LATE + EPS;
    return { account: n, warm: w, score: lag / (1 + w), mode: a.mode, behind: late, step: TIER[a.mode] * 4 + (late ? 2 : 0) + (a.strategy ? 1 : 0) };
  });
  const above = (x, y) => (x.step !== y.step ? x.step > y.step : x.score > y.score + EPS || (Math.abs(x.score - y.score) <= EPS && x.warm < y.warm));
  return {
    name: "cur", burn: true,
    choose: (all, warm, now) => best(cands(all, warm, now), above)?.account,
    steer(all, bound, warm, now) {
      const list = cands(all, warm, now), me = list.find((c) => c.account === bound);
      if (!me) return undefined;
      const better = (x) => (TIER[x.mode] !== TIER[me.mode] ? TIER[x.mode] > TIER[me.mode] : x.behind && x.step >= me.step && x.score > GAP * me.score + EPS);
      return best(list.filter((c) => c.account !== bound && better(c)), above)?.account;
    },
  };
}

/* ===== v3 ===== */
const H5 = 5, TAU = 3.5, DELTA = { "5x": 0.125, "10x": 0.15 };
const tPost = (q, d) => (q <= 0 ? 0 : Math.max((q / d) * TAU, TAU + (q / d - 1) * H5));
function wReq(q, tier, u5, h5) {
  if (q <= 1e-9) return 0;
  const d = DELTA[tier];
  if (h5 > 0) { const qNow = Math.min(d * Math.max(0, 1 - u5), d * (h5 / TAU)); return q <= qNow ? (q / d) * TAU : h5 + tPost(q - qNow, d); }
  return tPost(q, d);
}
function v3(o = {}) {
  const cands = (all, warm, now) => Object.keys(all).sort().filter((n) => open(all[n], now)).map((n) => {
    const a = all[n], w = warm[n] ?? 0, rem = 1 - used(a, "seven_day", now), five = live(a, "five_hour", now);
    const u5 = five?.used ?? 0, h5 = five?.resets ? Math.max(0, (five.resets - now) / HOUR) : 0;
    const to = span(a, now).to, hEff = Math.max(1, (to - now) / HOUR), rho = wReq(rem, a.tier, u5, h5) / hEff;
    const rank = rho < 0.22 ? 0 : rho < 0.4 ? 1 : rho < 0.65 ? 2 : rho < 0.9 ? 3 : 4;
    const phi = rho * (1 + Math.pow(Math.min(rho, 1.35) / 0.55, 3));
    const head = o.noHead || u5 <= 0.8 ? 1 : Math.max(0.15, 1 - 0.85 * ((Math.min(1, u5) - 0.8) / 0.2));
    return { account: n, warm: w, rem, hours: hEff, rank, score: (phi * head) / (1 + w), mode: a.mode };
  });
  const above = (x, y) => (TIER[x.mode] !== TIER[y.mode] ? TIER[x.mode] > TIER[y.mode] : x.score > y.score + EPS || (Math.abs(x.score - y.score) <= EPS && x.warm < y.warm));
  return {
    name: o.name ?? "v3",
    choose: (all, warm, now) => best(cands(all, warm, now), above)?.account,
    steer(all, bound, warm, now) {
      const list = cands(all, warm, now), me = list.find((c) => c.account === bound);
      if (!me) return undefined;
      const better = (x) => {
        if (x.rank === 0) return false;
        if (!o.noGuard && me.hours < 12 && me.rem >= 0.1 && x.hours > 20 && me.warm <= 2) return false;
        return x.score > Math.max(0.25, GAP * me.score) + EPS;
      };
      return best(list.filter((c) => c.account !== bound && better(c)), above)?.account;
    },
  };
}

/* ===== simple ===== */
function simple(o = {}) {
  const T = o.T ?? 168, pace = LATE * T / 168, shape = o.shape ?? ((r) => Math.min(r, 1)), G = o.gap ?? GAP;
  const cands = (all, warm, now) => Object.keys(all).sort().filter((n) => open(all[n], now)).map((n) => {
    const a = all[n], w = warm[n] ?? 0, rem = 1 - used(a, "seven_day", now);
    const rho = (rem * T) / Math.max(1, (span(a, now).to - now) / HOUR);
    return { account: n, warm: w, rho, behind: rho > pace + EPS, score: shape(rho) / (1 + w), mode: a.mode };
  });
  const above = (x, y) => (TIER[x.mode] !== TIER[y.mode] ? TIER[x.mode] > TIER[y.mode] : x.score > y.score + EPS || (Math.abs(x.score - y.score) <= EPS && x.warm < y.warm));
  return {
    name: o.name ?? "simple",
    choose: (all, warm, now) => best(cands(all, warm, now), above)?.account,
    steer(all, bound, warm, now) {
      const list = cands(all, warm, now), me = list.find((c) => c.account === bound);
      if (!me) return undefined;
      const better = (x) => (TIER[x.mode] !== TIER[me.mode] ? TIER[x.mode] > TIER[me.mode] : x.behind && x.score > G * me.score + EPS);
      return best(list.filter((c) => c.account !== bound && better(c)), above)?.account;
    },
  };
}

/* ===== модель флота (host/test/controller.test.ts) ===== */
const TICK = HOUR / 6;
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }
const FLEET = () => [
  ["w40", 10, 10, 40, 40, 10 / 6, true], ["w32", 10, 10, 32, 32, Infinity, true], ["x5", 5, 5, 96, 96, 5 / 6, true], ["w60", 10, 7, 168, 60, Infinity, false],
  ["w120", 10, 10, 168, 120, 10 / 6, false], ["w150", 10, 10, 168, 150, Infinity, false], ["w20", 10, 4, 40, 20, 10 / 6, true],
].map(([name, size, left, len, due, cap, led]) => ({ name, size, left, from: (due - len) * HOUR, due: due * HOUR, cap, win: -Infinity, five: 0, led }));
/** Флот как на проде 1 дек.: у всех пятичасовой лимит, окна плана — 14, 36 и 51 ч на 10x, дни на 5x, обычные недели. */
const PROD = () => [
  ["p14", 10, 10, 14, 14, true], ["p36", 10, 10, 36, 36, true], ["p51", 10, 10, 51, 51, true], ["p5x", 5, 3, 60, 29, true],
  ["p5y", 5, 5, 130, 125, true], ["pw1", 10, 5.6, 168, 89, true], ["pw2", 10, 10, 168, 160, true],
].map(([name, size, left, len, due, led]) => ({ name, size, left, from: (due - len) * HOUR, due: due * HOUR, cap: size / 6, win: -Infinity, five: 0, led }));

const seen = (a, t, rule) => ({
  mode: rule.burn && a.led && a.size === 10 && a.due - a.from <= 48 * HOUR ? "burn" : "auto", tier: a.size === 5 ? "5x" : "10x",
  ...(a.led ? { strategy: { from: T0 + a.from, to: T0 + a.due } } : {}),
  limits: {
    seven_day: { used: a.left <= 1e-9 ? 1 : Math.floor(((a.size - a.left) / a.size) * 100) / 100, resets: T0 + a.due, at: T0 + t },
    ...(a.cap < Infinity && t - a.win < 5 * HOUR ? { five_hour: { used: a.five >= a.cap - 1e-9 ? 1 : a.five / a.cap, resets: T0 + a.win + 5 * HOUR, at: T0 + t } } : {}),
  },
});

function simulate(rule, policy, o = {}) {
  const { seed = 1, load = 0.9, busyH = 2 / 3, idleH = 4 / 3, move = 0.01, days = 14, sessions = 40 } = o;
  const rand = rng(seed), acc = (o.fleet ?? FLEET)(), end = days * DAY;
  const supply = acc.reduce((s, a) => s + a.left, 0) + acc.reduce((s, a) => s + Math.max(0, (end - a.due) / WEEK) * 10, 0);
  const demand = (load * supply) / (end / HOUR), rate = demand / ((sessions * busyH) / (busyH + idleH)), need = rate * (TICK / HOUR);
  const ses = Array.from({ length: sessions }, (_, i) => ({ on: rand() < busyH / (busyH + idleH), at: "", last: -Infinity, machine: i % 2 }));
  const r = { work: 0, lost: 0, lostShort: 0, moves: 0, waste: 0, starved: 0, wanted: 0, supply, closes: 0 };
  const by = (name) => acc.find((a) => a.name === name);
  const room = (a, t) => Math.min(a.left, a.cap === Infinity ? Infinity : t - a.win >= 5 * HOUR ? a.cap : a.cap - a.five);
  const spend = (a, x, t) => { if (a.cap < Infinity && t - a.win >= 5 * HOUR) { a.win = t; a.five = 0; } a.five += x; a.left -= x; };
  for (let t = 0; t < end; t += TICK) {
    o.shift?.(acc, t);
    for (const a of acc) if (t >= a.due) { r.lost += a.left; if (a.led) r.lostShort += a.left; a.left = 10; a.size = 10; a.from = a.due; a.due += WEEK; a.led = false; if (a.cap < Infinity) a.cap = 10 / 6; }
    for (const s of ses) if (rand() < (s.on ? TICK / HOUR / busyH : TICK / HOUR / idleH)) s.on = !s.on;
    const busy = ses.filter((s) => s.on);
    const all = Object.fromEntries(acc.map((a) => [a.name, seen(a, t, rule)]));
    for (const s of busy) {
      r.wanted += need;
      const now = T0 + t, warm = s.at !== "" && t - s.last < HOUR, warmBy = {};
      for (const x of ses) if (x !== s && x.machine === s.machine && x.at && t - x.last < HOUR) warmBy[x.at] = (warmBy[x.at] ?? 0) + 1;
      let to;
      if (warm && open(all[s.at], now)) to = (policy === "control" ? rule.steer(all, s.at, warmBy, now) : undefined) ?? s.at;
      else { to = rule.choose(all, warmBy, now); if (warm && to && to !== s.at) r.closes++; }
      if (!to) { r.starved += need; continue; }
      const a = by(to);
      if (to !== s.at) {
        // тёплая сессия на новом аккаунте перезаписывает кэш: и перенос контроллера, и уход с закрывшегося аккаунта
        if (warm) { r.moves++; const w = Math.min(move, room(a, t)); spend(a, w, t); r.waste += w; }
        s.at = to;
      }
      const x = Math.max(0, Math.min(need, room(a, t)));
      spend(a, x, t); r.work += x; r.starved += need - x; s.last = t;
      all[a.name] = seen(a, t, rule);
    }
  }
  return r;
}

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const LONG = { busyH: 3, idleH: 1 / 3 };
const pct = (x) => `${(x * 100).toFixed(1)}%`.padStart(6);
const PHI=(r)=>r*(1+Math.pow(Math.min(r,1.35)/0.55,3));
const sq=(r)=>r*r, cu=(r)=>r**3;
const rules = [cur(), v3(), v3({ name: "v3-без-защит", noHead: true, noGuard: true }), simple({name:"Φ(ρ₃₆)",shape:PHI,T:36}), simple({name:"s² G1.5",shape:sq}), simple({name:"s² G2",shape:sq,gap:2}), simple({name:"s² G2.25",shape:sq,gap:2.25}), simple({name:"s² G3",shape:sq,gap:3}), simple({name:"s³ G3.4",shape:cu,gap:3.375}), simple({name:"s¹ G1.5",shape:(r)=>r})];
const out = [];
for (const [fleetName, fleet] of [["модель теста", FLEET], ["как прод", PROD]]) for (const [word, shape] of [["часто остывают", {}], ["работают часами", LONG]]) for (const load of [0.6, 0.9, 1.5]) {
  const run = (rule, policy) => SEEDS.map((seed) => simulate(rule, policy, { ...shape, load, seed, fleet }));
  const sum = (rs, k) => rs.reduce((s, x) => s + x[k], 0);
  const base = sum(run(simple(), "sticky"), "work");
  for (const rule of rules) {
    const r = run(rule, "control");
    out.push({ fleet: fleetName, shape: word, load, rule: rule.name, work: sum(r, "work") / base - 1, lost: sum(r, "lost") / sum(r, "supply"), lostShort: sum(r, "lostShort") / sum(r, "supply"), moves: sum(r, "moves") / SEEDS.length / 14, starved: sum(r, "starved") / sum(r, "wanted") });
  }
}
// свод по правилу: среднее по всем двенадцати условиям
console.log("\nСвод (среднее по 12 условиям × 8 зёрен):");
for (const rule of rules) {
  const xs = out.filter((x) => x.rule === rule.name), avg = (k) => xs.reduce((s, x) => s + x[k], 0) / xs.length;
  console.log(`${rule.name.padEnd(13)} сгорело ${pct(avg("lost"))} · в окнах плана ${pct(avg("lostShort"))} · смен/сутки ${avg("moves").toFixed(0).padStart(4)} · работа к липким ${pct(avg("work"))}`);
}

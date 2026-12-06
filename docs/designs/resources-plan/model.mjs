// Запуск: node docs/designs/resources-plan/model.mjs — свод по правилам в конце вывода.
// Опыт дизайна «Ресурсы и план»: правило выбора аккаунта на модели флота (модель — из docs/designs/strategy-v3/model.mjs, дополнена каналом Fable
// с его потолком в половину недели, тремя машинами и флотом в 20 аккаунтов).
//   cur        — правило main: счёт = давление² ÷ (1 + тёплые сессии своей машины); тёплая сессия уходит на недобирающий аккаунт со счётом выше в 2,25²;
//   edf        — раньше сбросится — первым; тёплая сессия не переносится, пока её аккаунт открыт;
//   edf+hot    — то же, но аккаунт, чьи пять часов идут быстрее времени, пропускается, пока есть другой;
//   +keep      — у помеченного аккаунта обычные модели не трогают запас Fable (остаток его окна в долях недели);
//   +keep36    — запас не больше того, что флот успеет выжечь до сброса (неделя — за 36 часов).
const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY, EPS = 1e-9, LATE = 1 / 1.3, GAP = 2.25, SHARE = 0.5, BURN = 36 * HOUR;
const TICK = HOUR / 6;
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }
const best = (list, above) => list.reduce((b, c) => (!b || above(c, b) ? c : b), undefined);

/** Запас Fable в единицах лимита: что обычным моделям брать нельзя. */
const reserve = (a, t, keep) => (!keep || !a.keep ? 0 : keep === "36" ? Math.min(a.fleft, a.left, (a.size * Math.max(0, a.due - t)) / BURN) : Math.min(a.fleft, a.left));
/** Остаток аккаунта для канала, единицы лимита. */
const rem = (a, kind, t, keep) => (kind === "fable" ? Math.min(a.left, a.fleft) : a.left - reserve(a, t, keep));
const fiveLeft = (a, t) => (t - a.win >= 5 * HOUR ? a.cap : a.cap - a.five);
const isOpen = (a, kind, t, keep) => rem(a, kind, t, keep) > EPS && fiveLeft(a, t) > EPS;
/** Пять часов идут быстрее времени: потрачено больше, чем прошло от окна. */
const hot = (a, t) => t - a.win < 5 * HOUR && a.five / a.cap > (t - a.win) / (5 * HOUR) + EPS;

function cur(keep, o = {}) {
  const gap = o.gap ?? GAP;
  const cands = (acc, warm, t, kind) => acc.filter((a) => isOpen(a, kind, t, keep)).map((a) => {
    const p = ((rem(a, kind, t, keep) / a.size) * WEEK) / Math.max(HOUR, a.due - t), w = warm[a.name] ?? 0;
    // запас времени: часы до срока минус часы, за которые остаток выжигается при полном пятичасовом лимите
    const slack = (a.due - t) / HOUR - (rem(a, kind, t, keep) / a.cap) * 5;
    return { a, w, slack, behind: p > LATE + EPS, score: (p * p) / (1 + w) };
  });
  const above = (x, y) => x.score > y.score + EPS || (Math.abs(x.score - y.score) <= EPS && x.w < y.w);
  return {
    name: o.name ?? (keep ? `cur+keep${keep === "36" ? "36" : ""}` : "cur"), keep, fleetWarm: !!o.fleetWarm,
    choose: (acc, warm, t, kind) => best(cands(acc, warm, t, kind), above)?.a,
    steer(acc, bound, warm, t, kind) {
      if (o.sticky) return undefined;
      const list = cands(acc, warm, t, kind), me = list.find((c) => c.a === bound);
      if (!me) return undefined;
      return best(list.filter((c) => c.a !== bound && c.behind && (!o.urgent || c.slack < o.urgent) && c.score > gap * me.score + EPS), above)?.a;
    },
  };
}
function edf({ skipHot = false, keep, fleetWarm = false } = {}) {
  const above = (x, y) => (x.hot !== y.hot ? !x.hot : x.a.due !== y.a.due ? x.a.due < y.a.due : x.w < y.w);
  return {
    name: `edf${skipHot ? "+hot" : ""}${keep ? `+keep${keep === "36" ? "36" : ""}` : ""}`, keep, fleetWarm,
    choose: (acc, warm, t, kind) => best(acc.filter((a) => isOpen(a, kind, t, keep)).map((a) => ({ a, w: warm[a.name] ?? 0, hot: skipHot && hot(a, t) })), above)?.a,
    steer: () => undefined,
  };
}

/** Флот как на проде: у всех пять часов (шестая часть недели за окно), сбросы разнесены по неделе, часть аккаунтов начата. */
/** small — доля аккаунтов тарифа 5x: половина недели и половина пятичасового окна (Claude Max 5x против Max 20x). */
const fleetOf = (n, small = 0) => () => Array.from({ length: n }, (_, i) => {
  const size = small && i % Math.round(1 / small) === 1 ? 5 : 10;
  const due = ((i * 168) / n + 9) % 168 || 168, left = size * (0.35 + 0.65 * (((i * 7) % 10) / 10));
  return { name: `a${i}`, size, left, fleft: Math.min(left, size * SHARE * (0.3 + 0.7 * (((i * 3) % 10) / 10))), due: due * HOUR, cap: size / 6, win: -Infinity, five: 0, keep: true };
});

function simulate(rule, o) {
  const { seed, load, busyH, idleH, days = 14, sessions, fleet, machines = 3, fable = 0.5, move = 0.01 } = o;
  const rand = rng(seed), acc = fleet(), end = days * DAY;
  const supply = acc.reduce((s, a) => s + a.left, 0) + acc.reduce((s, a) => s + Math.max(0, (end - a.due) / WEEK) * a.size, 0);
  const demand = (load * supply) / (end / HOUR), rate = demand / ((sessions * busyH) / (busyH + idleH)), need = rate * (TICK / HOUR);
  const ses = Array.from({ length: sessions }, (_, i) => ({ on: rand() < busyH / (busyH + idleH), at: undefined, last: -Infinity, machine: i % machines, kind: rand() < fable ? "fable" : "other" }));
  const r = { work: 0, lost: 0, moves: 0, peak: 0, starved: 0, wanted: 0, fwant: 0, fstarved: 0, supply };
  const spend = (a, x, t, kind) => { if (t - a.win >= 5 * HOUR) { a.win = t; a.five = 0; } a.five += x; a.left -= x; if (kind === "fable") a.fleft -= x; };
  const room = (a, kind, t) => Math.max(0, Math.min(rem(a, kind, t, rule.keep), fiveLeft(a, t)));
  let hourMoves = 0, hourAt = 0;
  for (let t = 0; t < end; t += TICK) {
    if (t - hourAt >= HOUR) { r.peak = Math.max(r.peak, hourMoves); hourMoves = 0; hourAt = t; }
    for (const a of acc) if (t >= a.due) { r.lost += a.left; a.left = a.size; a.fleft = a.size * SHARE; a.due += WEEK; }
    for (const s of ses) if (rand() < (s.on ? TICK / HOUR / busyH : TICK / HOUR / idleH)) s.on = !s.on;
    for (const s of ses.filter((x) => x.on)) {
      r.wanted += need; if (s.kind === "fable") r.fwant += need;
      const warm = !!s.at && t - s.last < HOUR, warmBy = {};
      for (const x of ses) if (x !== s && (rule.fleetWarm || x.machine === s.machine) && x.at && t - x.last < HOUR) warmBy[x.at.name] = (warmBy[x.at.name] ?? 0) + 1;
      let to;
      if (warm && isOpen(s.at, s.kind, t, rule.keep)) to = rule.steer(acc, s.at, warmBy, t, s.kind) ?? s.at;
      else to = rule.choose(acc, warmBy, t, s.kind);
      if (!to) { r.starved += need; if (s.kind === "fable") r.fstarved += need; continue; }
      if (to !== s.at) {
        // тёплая сессия на новом аккаунте перезаписывает кэш
        if (warm) { r.moves++; hourMoves++; const w = Math.min(move, room(to, s.kind, t)); spend(to, w, t, s.kind); }
        s.at = to;
      }
      const x = Math.min(need, room(to, s.kind, t));
      spend(to, x, t, s.kind); r.work += x; r.starved += need - x; if (s.kind === "fable") r.fstarved += need - x; s.last = t;
    }
  }
  return r;
}

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const pct = (x) => `${(x * 100).toFixed(1)}%`.padStart(6);
const rules = [cur(), cur(undefined, { name: "cur+флот", fleetWarm: true }), cur(undefined, { name: "липкие", sticky: true }), cur(undefined, { name: "липкие+флот", sticky: true, fleetWarm: true }), cur(undefined, { name: "срочные+флот", fleetWarm: true, urgent: 12 }), cur(undefined, { name: "срочные24+флот", fleetWarm: true, urgent: 24 }), cur("all", { name: "срочные+флот+keep", fleetWarm: true, urgent: 12 }), cur("36", { name: "срочные+флот+keep36", fleetWarm: true, urgent: 12 }), edf()];
const out = [];
for (const [fleetName, n, sessions, small] of [["7 аккаунтов", 7, 40, 0], ["20 аккаунтов", 20, 110, 0], ["20 аккаунтов, треть 5x", 20, 95, 1 / 3]]) for (const [word, shape] of [["часто остывают", { busyH: 2 / 3, idleH: 4 / 3 }], ["работают часами", { busyH: 3, idleH: 1 / 3 }]]) for (const load of [0.6, 0.9, 1.5]) {
  for (const rule of rules) {
    const rs = SEEDS.map((seed) => simulate(rule, { ...shape, load, seed, fleet: fleetOf(n, small), sessions }));
    const sum = (k) => rs.reduce((s, x) => s + x[k], 0);
    out.push({ fleet: fleetName, shape: word, load, rule: rule.name, lost: sum("lost") / sum("supply"), moves: sum("moves") / SEEDS.length / 14, peak: Math.max(...rs.map((x) => x.peak)), starved: sum("starved") / sum("wanted"), fstarved: sum("fstarved") / sum("fwant") });
  }
}
const show = (title, xs) => {
  console.log(`\n${title}`);
  for (const rule of rules) {
    const ys = xs.filter((x) => x.rule === rule.name), avg = (k) => ys.reduce((s, x) => s + x[k], 0) / ys.length;
    console.log(`${rule.name.padEnd(20)} сгорело ${pct(avg("lost"))} · смен тёплой/сутки ${avg("moves").toFixed(0).padStart(4)} · пик смен за час ${String(Math.max(...ys.map((x) => x.peak))).padStart(3)} · не дождались ${pct(avg("starved"))} · Fable не дождался ${pct(avg("fstarved"))}`);
  }
};
show("Свод: 7 аккаунтов (6 условий × 8 зёрен)", out.filter((x) => x.fleet === "7 аккаунтов"));
show("Свод: 20 аккаунтов (6 условий × 8 зёрен)", out.filter((x) => x.fleet === "20 аккаунтов"));
show("Свод: 20 аккаунтов, треть на тарифе 5x", out.filter((x) => x.fleet === "20 аккаунтов, треть 5x"));
for (const load of [0.6, 0.9, 1.5]) show(`Нагрузка ${load} от лимитов, оба флота`, out.filter((x) => x.load === load));

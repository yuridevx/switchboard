// Запуск: node docs/designs/resources-plan/model.mjs [условие…] — свод по правилам в конце вывода.
// Модель флота дизайна «Ресурсы и план», вторая версия — по замечаниям совета (первый круг):
//   спрос задан в единицах работы и не зависит от купленного флота; баланс сходится: начальный остаток + выдано = работа + кэш + сгорело + остаток;
//   решения тика принимаются по одному снимку окон (доли округлены до 1 %), машина видит только свои посадки; пулы пересекаются;
//   переносы тёплых сессий разделены на добровольные (контроллер) и вынужденные (аккаунт закрылся); мера — полезная работа, не сгоревшее.
// Единицы: неделя тарифа 10x — 10, тарифа 5x — 5; за пять часов аккаунт отдаёт седьмую часть недели; окно Fable — половина недели.
const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY, EPS = 1e-9, LATE = 1 / 1.3, GAP = 2.25, SHARE = 0.5, BURN = 36 * HOUR, FIVE = 5 * HOUR, DELTA = 1 / 7;
const TICK = HOUR / 6, WARM = HOUR, MOVE = Number(process.env.MOVE ?? 0.02);
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }
/** Постоянный равномерный хеш пары «сессия, аккаунт» в (0, 1). */
function hash01(a, b) { let h = 2166136261 ^ a; h = Math.imul(h ^ (b * 2654435761), 16777619); h ^= h >>> 13; h = Math.imul(h, 1274126177); h ^= h >>> 16; return ((h >>> 0) + 0.5) / 2 ** 32; }

/* ===== снимок аккаунта: что знает флот из ответов провайдера ===== */
const q = (x) => Math.floor(x * 100 + 1e-6) / 100;
const view = (a, t) => {
  const fiveOpen = t - a.win < FIVE;
  return { i: a.i, size: a.size, keep: a.keep, due: a.due, u7: q(1 - a.left / a.size), uF: q(1 - a.fleft / (a.size * SHARE)), u5: fiveOpen ? q(a.five / a.cap) : 0, h5: fiveOpen ? a.win + FIVE - t : FIVE };
};
/** Запас Fable в долях недели: none — нет; all — весь остаток окна Fable; b36 — не больше, чем успеть выжечь до сброса за 36 ч;
 *  pace — не больше ровной траты потолка Fable до сброса: половина недели × доля оставшегося времени. */
const reserve = (v, t, keep) => (!keep || keep === "none" || !v.keep ? 0 : Math.min(SHARE * (1 - v.uF), 1 - v.u7, keep === "b36" ? Math.max(0, v.due - t) / BURN : keep === "pace" ? (SHARE * Math.max(0, v.due - t)) / WEEK : Infinity));
/** Остаток канала в долях недели. */
const rem = (v, kind, t, keep) => (kind === "fable" ? Math.min(1 - v.u7, SHARE * (1 - v.uF)) : 1 - v.u7 - reserve(v, t, keep));
const open = (v, kind, t, keep) => rem(v, kind, t, keep) > 0.005 && v.u5 < 1;
const best = (list, score) => { let b, bs = -Infinity; for (const c of list) { const s = score(c); if (s > bs) { b = c; bs = s; } } return b; };

/* ===== правила: выбор для новой или остывшей сессии и перенос тёплой ===== */
/** main: давление² ÷ (1 + тёплые машины); перенос — на недобирающий со счётом выше в 2,25 раза. */
function cur(keep = "none", o = {}) {
  const sc = (v, kind, t, w) => { const p = (rem(v, kind, t, keep) * WEEK) / Math.max(HOUR, v.due - t); return { p, s: (p * p) / (1 + (w[v.i] ?? 0)) }; };
  return {
    name: o.name ?? `нынешнее${keep === "none" ? "" : keep === "all" ? "+запас" : keep === "pace" ? "+запас по темпу" : "+запас36"}`, keep,
    choose: (vs, kind, t, w) => best(vs, (v) => sc(v, kind, t, w).s),
    steer(vs, mine, kind, t, w) {
      if (o.sticky) return undefined;
      const me = sc(mine, kind, t, w).s;
      return best(vs.filter((v) => v !== mine && sc(v, kind, t, w).p > LATE + EPS && sc(v, kind, t, w).s > GAP * me + EPS), (v) => sc(v, kind, t, w).s);
    },
  };
}
/** Темп двух окон (Astra): сколько надо тратить до срока, но не больше, чем отдают пять часов; тёплая сессия остаётся. hash — доли по хешу сессии. */
function rate(keep = "none", o = {}) {
  const v2 = (v, kind, t, w) => Math.min((rem(v, kind, t, keep) * v.size) / Math.max(HOUR, v.due - t), ((1 - v.u5) * v.size * DELTA) / Math.max(TICK, v.h5)) / (1 + (w[v.i] ?? 0));
  return {
    name: o.name ?? `темп${o.hash ? "+хеш" : ""}${keep === "none" ? "" : keep === "all" ? "+запас" : keep === "pace" ? "+запас по темпу" : "+запас36"}`, keep,
    choose: (vs, kind, t, w, sid) => best(vs, (v) => (o.hash ? v2(v, kind, t, w) / -Math.log(hash01(sid, v.i)) : v2(v, kind, t, w))),
    steer: () => undefined,
  };
}
/** F1 (Neon): ограниченное давление, мягкий приоритет раннего сброса, остаток пяти часов, квадратичная стенка тёплых, перенос по пяти условиям. */
function f1(keep = "b36") {
  const C = { fable: SHARE, other: 1 };
  const parts = (v, kind, t, w) => {
    const r = rem(v, kind, t, keep), H = Math.max(HOUR, v.due - t) / HOUR, p = ((r / C[kind]) * 168) / H, pt = Math.min(5, p), wt = (w[v.i] ?? 0) / (v.size / 10);
    const s = (pt * pt * (1 + (0.25 * 168) / (H + 24)) * Math.sqrt(Math.max(0.01, 1 - v.u5)) * (kind === "fable" && !v.keep ? 1.25 : 1)) / (1 + wt + 0.5 * Math.max(0, wt - 4) ** 2);
    return { r, H, p, wt, s };
  };
  return {
    name: "F1 (Neon)", keep,
    choose: (vs, kind, t, w) => best(vs, (v) => parts(v, kind, t, w).s),
    steer(vs, mine, kind, t, w) {
      const me = parts(mine, kind, t, w).s;
      return best(vs.filter((v) => { const x = parts(v, kind, t, w); return v !== mine && x.p > LATE && x.H - 30 * x.r <= 24 && 1 - v.u5 >= 0.3 && x.wt < 6 && x.r >= 0.03 && x.s > GAP * me; }), (v) => parts(v, kind, t, w).s);
    },
  };
}
/** Пять часов идут быстрее времени: потрачено больше, чем прошло от окна (до его конца или срока аккаунта). */
const isHot = (v, t) => { if (v.u5 <= 0) return false; const start = t - (FIVE - v.h5), endAt = Math.min(start + FIVE, v.due); return v.u5 > (t - start) / Math.max(TICK, endAt - start) + EPS; };
/** Пропуск горячих (Fable): новая и остывшая сессия не садится на горячий аккаунт; среди остальных — нынешний счёт; перенос — на недобирающий и не горячий.
 *  soft — горячий не пропускается, а идёт последним; lone — все горячие: берётся горячий, на котором у машины нет тёплых сессий. */
function hot(keep = "none", o = {}) {
  const base = cur(keep), kw = keep === "none" ? "" : keep === "all" ? "+запас" : keep === "pace" ? "+запас по темпу" : "+запас36";
  return {
    name: `горячий ${o.soft ? "последним" : "пропуск"}${kw}`, keep,
    choose(vs, kind, t, w) {
      const cool = vs.filter((v) => !isHot(v, t));
      if (cool.length || (!o.soft && !o.lone)) return base.choose(cool, kind, t, w);
      // lone — все горячие: взять горячий без тёплых сессий своей машины (защищать нечей кэш), с наибольшим остатком пяти часов
      return o.soft ? base.choose(vs, kind, t, w) : best(vs.filter((v) => !(w[v.i] > 0)), (v) => 1 - v.u5);
    },
    steer: (vs, mine, kind, t, w) => (o.sticky ? undefined : base.steer([mine, ...vs.filter((v) => v !== mine && !isHot(v, t))], mine, kind, t, w)),
  };
}
/** Только срок сброса. */
const edf = () => ({ name: "только срок", keep: "none", choose: (vs) => best(vs, (v) => -v.due), steer: () => undefined });

/* ===== флот и условия ===== */
/** n аккаунтов; small — каждый k-й на тарифе 5x; keepEvery — каждый k-й с меткой «беречь Fable»; short — каждый k-й начинает с окна 36 ч (после платежа). */
const fleetOf = ({ n, small = 0, keepEvery = 1, short = 0 }) => Array.from({ length: n }, (_, i) => {
  const size = small && i % small === 1 ? 5 : 10, fresh = short && i % short === 2;
  const due = fresh ? 36 : ((i * 168) / n + 9) % 168 || 168, used = fresh ? 0 : 0.65 * (((i * 7) % 10) / 10), fused = fresh ? 0 : 0.7 * (((i * 3) % 10) / 10);
  const left = size * (1 - used);
  return { i, size, left, fleft: Math.min(left, size * SHARE * (1 - fused)), due: due * HOUR, cap: size * DELTA, win: -Infinity, five: 0, keep: keepEvery > 0 && i % keepEvery === 0 };
});
/** Проекты и пулы: all — один проект на все аккаунты; pools — три проекта, пулы пересекаются (аккаунт и его запас существуют один раз). */
const projectsOf = (n, pools) => (!pools ? [Array.from({ length: n }, (_, i) => i)] : [
  Array.from({ length: n }, (_, i) => i).filter((i) => i % 3 !== 2),
  Array.from({ length: n }, (_, i) => i).filter((i) => i % 3 !== 0),
  Array.from({ length: n }, (_, i) => i).filter((i) => i % 4 === 0),
]);

function simulate(rule, o) {
  const { seed, demand, busyH, idleH, days = 14, sessions, machines = 3, fable = 0.5, pools = false } = o;
  const rand = rng(seed), acc = fleetOf(o), end = days * DAY, proj = projectsOf(acc.length, pools);
  // спрос — единиц работы в час на весь флот; на занятую сессию — поровну
  const need = (demand / ((sessions * busyH) / (busyH + idleH))) * (TICK / HOUR);
  const ses = Array.from({ length: sessions }, (_, i) => ({ id: i + 1, on: rand() < busyH / (busyH + idleH), at: undefined, last: -Infinity, machine: i % machines, kind: rand() < fable ? "fable" : "other", cands: proj[i % proj.length] }));
  const r = { start: acc.reduce((s, a) => s + a.left, 0), issued: 0, work: 0, fwork: 0, cache: 0, burnt: 0, steer: 0, forced: 0, cold: 0, peak: 0, want: 0, fwant: 0, waitOpen: 0, waitMax: 0 };
  const fiveLeft = (a, t) => (t - a.win >= FIVE ? a.cap : a.cap - a.five);
  const room = (a, kind, t) => Math.max(0, Math.min(kind === "fable" ? Math.min(a.left, a.fleft) : a.left - reserve(view(a, t), t, rule.keep) * a.size, fiveLeft(a, t)));
  const spend = (a, x, t, kind) => { if (t - a.win >= FIVE) { a.win = t; a.five = 0; } a.five += x; a.left -= x; if (kind === "fable") a.fleft -= x; };
  for (let t = 0; t < end; t += TICK) {
    for (const a of acc) if (t >= a.due) { r.burnt += a.left; r.issued += a.size; a.left = a.size; a.fleft = a.size * SHARE; a.due += WEEK; }
    for (const s of ses) if (rand() < (s.on ? TICK / HOUR / busyH : TICK / HOUR / idleH)) s.on = !s.on;
    // один снимок окон на тик для всех машин; тёплые места машина знает свои, включая посадки этого тика
    const snap = acc.map((a) => view(a, t)), warm = Array.from({ length: machines }, () => ({})), inflow = {};
    for (const s of ses) if (s.at && t - s.last < WARM) warm[s.machine][s.at.i] = (warm[s.machine][s.at.i] ?? 0) + 1;
    for (const s of ses) {
      if (!s.on) continue;
      r.want += need; if (s.kind === "fable") r.fwant += need;
      const hot = !!s.at && t - s.last < WARM, w = warm[s.machine];
      if (hot) w[s.at.i]--;
      const vs = s.cands.map((i) => snap[i]).filter((v) => open(v, s.kind, t, rule.keep));
      const mine = hot ? vs.find((v) => v.i === s.at.i) : undefined;
      let to, why;
      if (mine) { const up = rule.steer(vs, mine, s.kind, t, w); to = up ?? mine; why = up ? "steer" : ""; }
      else { to = rule.choose(vs, s.kind, t, w, s.id); why = hot ? "forced" : "cold"; }
      // ждёт, хотя открытый аккаунт есть: цена строгого пропуска; самое долгое такое ожидание подряд у одной сессии
      if (!to) { if (vs.length) { r.waitOpen += need; s.wait = (s.wait ?? 0) + TICK; r.waitMax = Math.max(r.waitMax, s.wait); } continue; }
      s.wait = 0;
      const a = acc[to.i];
      w[a.i] = (w[a.i] ?? 0) + 1;
      if (a !== s.at) {
        inflow[a.i] = (inflow[a.i] ?? 0) + 1; r.peak = Math.max(r.peak, inflow[a.i]);
        if (why === "cold") r.cold++;
        // тёплая сессия на новом аккаунте перезаписывает кэш: квота уходит, работой не считается
        else { r[why]++; const c = Math.min(MOVE, room(a, s.kind, t)); spend(a, c, t, s.kind); r.cache += c; }
        s.at = a;
      }
      const x = Math.min(need, room(a, s.kind, t));
      if (x > 0) { spend(a, x, t, s.kind); r.work += x; if (s.kind === "fable") r.fwork += x; s.last = t; }
    }
  }
  r.left = acc.reduce((s, a) => s + a.left, 0);
  r.balance = r.start + r.issued - r.work - r.cache - r.burnt - r.left;
  return r;
}

/* ===== условия и свод ===== */
const SEEDS = [1, 2, 3, 4];
const SHAPES = [["часто остывают", { busyH: 2 / 3, idleH: 4 / 3 }], ["работают часами", { busyH: 3, idleH: 1 / 3 }]];
// спрос — доля от выдачи флота-образца (n аккаунтов 10x: n × 10 единиц в неделю)
const CASES = {
  "1": { title: "пул из одного аккаунта", n: 1, sessions: 6 },
  "3": { title: "пул из трёх аккаунтов", n: 3, sessions: 17 },
  "7": { title: "7 аккаунтов 10x", n: 7, sessions: 40 },
  "20": { title: "20 аккаунтов 10x", n: 20, sessions: 110 },
  "20-5x": { title: "20 аккаунтов, 7 из них 5x — тот же спрос", n: 20, sessions: 110, small: 3 },
  "20-f25": { title: "20 аккаунтов, Fable — четверть работы, метка у каждого второго", n: 20, sessions: 110, fable: 0.25, keepEvery: 2 },
  "20-pools": { title: "20 аккаунтов, три проекта, пулы пересекаются, окна 36 ч у каждого пятого", n: 20, sessions: 110, pools: true, short: 5, keepEvery: 2 },
};
const rules = [cur(), cur("all"), cur("pace"), hot(), hot("pace"), hot("pace", { sticky: true }), hot("pace", { soft: true }), rate(), rate("pace"), rate("pace", { hash: true }), f1(), edf()];
rules[5].name = "горячий пропуск+запас по темпу, без переноса";
rules.splice(6, 0, hot("pace", { sticky: true, lone: true }), hot("pace", { sticky: true, soft: true }));
rules[6].name = "то же + одинокий горячий берётся"; rules[7].name = "горячий последним+запас, без переноса";
const pct = (x) => `${(x * 100).toFixed(1)}%`.padStart(6), num = (x, n = 5) => x.toFixed(0).padStart(n);
const pick = process.argv.slice(2);
for (const [key, c] of Object.entries(CASES)) {
  if (pick.length && !pick.includes(key)) continue;
  console.log(`\n${c.title} (2 формы работы × 3 нагрузки × ${SEEDS.length} зерна, 14 дней)`);
  for (const rule of rules) {
    if (process.env.RULES && !process.env.RULES.split("|").some((x) => rule.name.includes(x))) continue;
    const rs = [];
    for (const [, shape] of SHAPES) for (const load of [0.6, 0.9, 1.5]) for (const seed of SEEDS) rs.push(simulate(rule, { ...c, ...shape, seed, demand: (load * c.n * 10) / 168 }));
    const sum = (k) => rs.reduce((s, x) => s + x[k], 0), n = rs.length;
    console.log(`${rule.name.padEnd(44)} работа ${pct(sum("work") / sum("want"))} спроса · Fable ${pct(sum("fwork") / sum("fwant"))} · сгорело ${num(sum("burnt") / n)} ед · кэш ${num(sum("cache") / n, 4)} ед · переносов/сутки ${num((sum("steer") + sum("forced")) / n / 14)} (сам ${num(sum("steer") / n / 14, 3)} / вынужд. ${num(sum("forced") / n / 14, 3)}) · ждут при открытом ${pct(sum("waitOpen") / sum("want"))}, дольше всего ${num(Math.max(...rs.map((x) => x.waitMax)) / 60000, 4)} мин · пик на аккаунт за 10 мин ${String(Math.max(...rs.map((x) => x.peak))).padStart(3)} · баланс ${Math.max(...rs.map((x) => Math.abs(x.balance))).toExponential(0)}`);
  }
}

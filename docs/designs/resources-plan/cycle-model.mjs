// node cycle-model.mjs [--all] — модель цикла оплаты аккаунтов Claude: счётчики «аккаунт × тариф», общая сетка сбросов недели.
// Флот из семи настоящих аккаунтов (час сброса и конец нынешнего 10x — из плана 8 дек. 2026), шаг — час, счёт — за 2027 год.
// Единица — 1/10 недели 10x. Спрос флота постоянный; невыполненное в час не переносится (вариант с переносом — BACKLOG часов спроса).
const BASE0 = { demand: 0.45, u5: 4, h10: 24, h5: 71, prorate: true, backlog: 0 };
const HOUR = 3.6e6, DAY = 24 * HOUR, WEEK = 7 * DAY;
const T = (s) => Date.parse(s + ":00Z");
const ACCOUNTS = [ // имя, час сброса недели, конец нынешнего 10x
  ["yuridevx", T("2026-12-10T11:00"), T("2026-12-11T00:00")], ["4kb5", T("2026-12-12T10:00"), T("2026-12-13T00:00")],
  ["qweqwe", T("2026-12-09T00:00"), T("2026-12-19T00:00")], ["foooo", T("2026-12-11T10:00"), T("2027-01-03T00:00")],
  ["mypoelife", T("2026-12-15T10:00"), T("2027-01-06T00:00")], ["yurianrun", T("2026-12-09T18:00"), T("2027-01-08T06:00")],
  ["infirex", T("2026-12-10T21:00"), T("2027-01-08T18:00")],
];
if (process.env.EXTRA) ACCOUNTS.push(["восьмой", T("2026-12-14T06:00"), T("2026-12-28T06:00")]);
const FROM = T("2026-12-08T19:00"), M0 = T("2027-01-01T00:00"), M1 = T("2028-01-01T00:00");
function addMonth(t) { const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1; const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes()); }
const nextReset = (r, t) => r + (Math.floor((t - r) / WEEK) + 1) * WEEK; // первый сброс строго после t

// Правило: по концу 10x (E) и сетке сбросов — час покупки 5x (или нет) и час следующего 10x.
// lead(R) — за сколько до сброса R начинать 10x. skip — сколько сбросов после конца 10x пропустить.
const lead36 = () => 36 * HOUR, lead24 = () => 24 * HOUR, lead48 = () => 48 * HOUR;
const leadEven = (R) => { let best = 0, m = -1; for (const h of [0, 12, 24, 36, 48]) { const u = R - h * HOUR, tail = addMonth(u) - u - 4 * WEEK - h * HOUR, v = Math.min(h * HOUR, tail); if (v > m) { m = v; best = h * HOUR; } } return best; };
const start10 = (r, E, skip, lead) => { let R = nextReset(r, E) + skip * WEEK; while (R - lead(R) < E) R += WEEK; return R - lead(R); };
const POLICIES = {
  "10x без кенсела": (r, E) => ({ ten: E }),
  "кенсел, как в коде (35 дн.)": (r, E) => ({ ten: nextReset(r, E + 36 * HOUR - 1) - 36 * HOUR }),
  "кенсел, через сброс (42 дн.)": (r, E) => ({ ten: start10(r, E, 1, lead36) }),
  "35 дн. + 5x сразу": (r, E) => ({ five: E, ten: nextReset(r, E + 36 * HOUR - 1) - 36 * HOUR }),
  "42 дн. + 5x сразу, за 36 ч": (r, E) => ({ five: E, ten: start10(r, E, 1, lead36) }),
  "42 дн. + 5x сразу, за 24 ч": (r, E) => ({ five: E, ten: start10(r, E, 1, lead24) }),
  "42 дн. + 5x сразу, за 48 ч": (r, E) => ({ five: E, ten: start10(r, E, 1, lead48) }),
  "42 дн. + 5x сразу, поровну": (r, E) => ({ five: E, ten: start10(r, E, 1, leadEven) }),
  "42 дн. + 5x за 4 дня до сброса": (r, E) => ({ five: Math.max(E, nextReset(r, E) - 4 * DAY), ten: start10(r, E, 1, lead36) }),
  "42 дн. + 5x за 3 дня до сброса": (r, E) => ({ five: Math.max(E, nextReset(r, E) - 3 * DAY), ten: start10(r, E, 1, lead36) }),
  "42 дн. + 5x только 4 дня перед 10x": (r, E) => { const ten = start10(r, E, 1, lead36); return { five: Math.max(E, ten - 4 * DAY), ten }; },
  "49 дн. + 5x сразу": (r, E) => ({ five: E, ten: start10(r, E, 2, lead36) }),
};

function run(policy, S) {
  const acc = ACCOUNTS.map(([name, r, end]) => ({ name, r, tier: 10, end, next: policy(r, end), used: { 10: 0, 5: 0 }, week: nextReset(r, FROM), fiveAt: 0 }));
  let cost = 0, served = 0, demand = 0, actions = 0, back = 0, idleAcc = 0;
  const cap = { 10: 10, 5: S.u5 }, rate = { 10: 10 / S.h10, 5: S.u5 / S.h5 };
  for (let t = FROM; t < M1; t += HOUR) {
    const count = t >= M0;
    for (const a of acc) {
      if (t >= a.week) { a.used[10] = 0; a.used[5] = 0; a.week += WEEK; }
      if (a.tier && t >= a.end) a.tier = 0;                                     // оплата кончилась
      if (a.tier === 0 && a.next.five !== undefined && t >= a.next.five && t < a.next.ten) { // купить 5x
        a.tier = 5; a.fiveAt = t; a.end = addMonth(t); a.fiveMonth = a.end - t; if (count) actions++;
      }
      if (t >= a.next.ten && a.tier !== 10) {                                    // купить 10x или повысить
        let pay = 200;
        if (a.tier === 5) pay = S.prorate ? 200 - 100 * Math.max(0, 1 - (t - a.fiveAt) / a.fiveMonth) : 200;
        if (count) { cost += pay; actions++; }
        a.tier = 10; a.end = addMonth(t); a.next = policy(a.r, a.end); a.fiveAt = 0;
      }
      if (a.tier === 5 && !a.charged5) { if (count) cost += 100; a.charged5 = true; }
      if (a.tier !== 5) a.charged5 = false;
      if (count && !a.tier) idleAcc++;
    }
    // спрос часа — по ближайшему сроку (сброс недели или конец оплаты), с потолком темпа счётчика
    let need = S.demand + back; if (count) demand += S.demand;
    const open = acc.filter((a) => a.tier && a.used[a.tier] < cap[a.tier] - 1e-9).sort((x, y) => Math.min(x.week, x.end) - Math.min(y.week, y.end));
    let got = 0;
    for (const a of open) { if (need <= 1e-9) break; const g = Math.min(need, rate[a.tier], cap[a.tier] - a.used[a.tier]); a.used[a.tier] += g; need -= g; got += g; }
    back = Math.min(need, S.backlog * S.demand);
    if (count) served += got;
  }
  return { cost, served, pct: served / demand, perUsd: served / cost, actions, idle: idleAcc / 24 / ACCOUNTS.length };
}
if (process.env.ONLY) { for (const demand of [0.45, 0.6]) { const S = { ...BASE0, demand }; for (const k of process.env.ONLY.split("|")) { const r = run(POLICIES[k], S); console.log(ACCOUNTS.length, "акк.", "спрос", demand, k.padEnd(30), (r.pct * 100).toFixed(1) + " %", Math.round(r.served), "ед.", "$" + Math.round(r.cost), r.perUsd.toFixed(3), r.actions, "действий"); } } process.exit(0);
}

const BASE = { demand: 0.45, u5: 4, h10: 24, h5: 71, prorate: true, backlog: 0 };
const fmt = (n, d = 1) => n.toFixed(d).replace(".", ",");
function table(S, title) {
  console.log(`\n${title}: спрос ${S.demand} ед./ч · неделя 5x ${S.u5} ед. · неделя 10x выжигается за ${S.h10} ч, 5x за ${S.h5} ч · остаток 5x ${S.prorate ? "засчитан" : "не засчитан"} · перенос ${S.backlog} ч`);
  console.log("правило".padEnd(36), "выполнено".padStart(9), "ед./год".padStart(8), "$/год".padStart(7), "ед./$".padStart(6), "действий".padStart(8), "простой, дн./акк".padStart(17));
  const out = {};
  for (const [name, p] of Object.entries(POLICIES)) { const r = run(p, S); out[name] = r;
    console.log(name.padEnd(36), (fmt(r.pct * 100) + " %").padStart(9), fmt(r.served, 0).padStart(8), fmt(r.cost, 0).padStart(7), fmt(r.perUsd, 3).padStart(6), String(r.actions).padStart(8), fmt(r.idle, 0).padStart(17)); }
  return out;
}
table(BASE, "Основной случай");
table({ ...BASE, demand: 0.3 }, "Спрос ниже");
table({ ...BASE, demand: 0.6 }, "Спрос выше");
table({ ...BASE, prorate: false }, "Остаток 5x не засчитан");
table({ ...BASE, backlog: 24 }, "Невыполненное ждёт до суток");
// устойчивость: все сочетания допущений — в скольких правило лучшее по выполненному и по ед./$
const grid = []; for (const demand of [0.3, 0.45, 0.6]) for (const u5 of [3.3, 4, 5]) for (const h10 of [19, 24, 36]) for (const h5 of [50, 71]) for (const backlog of [0, 24]) grid.push({ demand, u5, h10, h5, prorate: true, backlog });
const score = Object.fromEntries(Object.keys(POLICIES).map((k) => [k, { work: 0, usd: 0, pct: 0, perUsd: 0, worstPct: 0, worstUsd: 0 }]));
for (const S of grid) { const res = Object.fromEntries(Object.entries(POLICIES).map(([k, p]) => [k, run(p, S)]));
  const bw = Math.max(...Object.values(res).map((r) => r.pct)), bu = Math.max(...Object.values(res).map((r) => r.perUsd));
  for (const [k, r] of Object.entries(res)) { const s = score[k]; if (r.pct >= bw - 1e-9) s.work++; if (r.perUsd >= bu - 1e-9) s.usd++; s.pct += r.pct / grid.length; s.perUsd += r.perUsd / grid.length; s.worstPct = Math.max(s.worstPct, bw - r.pct); s.worstUsd = Math.max(s.worstUsd, 1 - r.perUsd / bu); } }
console.log(`\nУстойчивость: ${grid.length} сочетаний допущений (остаток 5x засчитан)`);
console.log("правило".padEnd(36), "выполнено".padStart(9), "ед./$".padStart(6), "лучшее по работе".padStart(17), "по ед./$".padStart(9), "худший проигрыш: работа, п.п.".padStart(30), "ед./$, %".padStart(9));
for (const [k, s] of Object.entries(score)) console.log(k.padEnd(36), (fmt(s.pct * 100) + " %").padStart(9), fmt(s.perUsd, 3).padStart(6), String(s.work).padStart(17), String(s.usd).padStart(9), fmt(s.worstPct * 100).padStart(30), fmt(s.worstUsd * 100).padStart(9));

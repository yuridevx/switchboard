// Перебор всех состояний протокола поручения: S сессий, до E поручений разом. Сессии ведут себя как угодно плохо: кончают ход без
// решения, прерываются, останавливаются, уходят к человеку. Ищем тупик: открытое поручение есть, ни одна сессия не работает, и ни одно
// событие системы никого не разбудит и никому не скажет. node model.mjs [S] [E]. Выключатели правил показывают, что держит каждое.
const S = Number(process.argv[2] ?? 3), E = Number(process.argv[3] ?? 2), BOARD = 9, NONE = 8;
const BUSY = 0, IDLE = 1, OFF = 2, HUMAN = 3;
function run(rule) {
  // поручение: [держатель, поручившая, срок, ссылки-маска, сказано, ступень]; нет поручения — null
  const key = (s) => JSON.stringify(s);
  const open = (s) => s.e.flatMap((e, i) => (e ? [i] : []));
  const copy = (s) => ({ w: [...s.w], e: s.e.map((x) => x && [...x]) });
  const alive = (s, i) => i < S && s.w[i] !== OFF;
  const wake = (s, i) => { if (i < S && s.w[i] !== OFF) s.w[i] = BUSY; };
  const close = (s, k) => { s.e[k] = null; for (const i of open(s)) if (s.e[i][3] & (1 << k)) { s.e[i][3] &= ~(1 << k); s.e[i][5] = 0; wake(s, s.e[i][0]); } };
  const ring = (s, self, to) => { const seen = new Set(), walk = (n) => n === self || (!seen.has(n) && (seen.add(n), !!s.e[n] && s.e.some((_, m) => s.e[n][3] & (1 << m) && walk(m)))); return walk(to); };
  const decided = (s, i) => { if (rule.reset) for (const k of open(s)) if (s.e[k][0] === i) s.e[k][4] = 0; };
  const hand = (s, k, to) => { const e = s.e[k]; e[0] = to; e[2] = 0; e[4] = 0; e[5] = 0; wake(s, to); };
  // вернуть: поручившей; её нет или сама не решила — на доску: дальше обычный тикет, ссылки остаются
  const back = (s, k) => { const e = s.e[k]; if (e[1] !== NONE && e[1] !== e[0] && alive(s, e[1])) hand(s, k, e[1]); else { e[0] = BOARD; e[1] = NONE; e[2] = 0; e[4] = 0; e[5] = 0; } };
  const bad = { lost: 0 };
  function agent(s, i) {
    const out = [], go = (f) => { const t = copy(s); f(t); out.push(t); };
    if (s.w[i] === OFF) return [];
    for (const st of [OFF, HUMAN]) if (s.w[i] !== st) go((t) => (t.w[i] = st));
    if (s.w[i] !== BUSY) return out;
    go((t) => (t.w[i] = IDLE)); // прерван или ошибка: конца хода не было
    const slot = s.e.indexOf(null);
    for (let j = 0; j < S; j++) if (j !== i && alive(s, j) && s.w[j] !== HUMAN) {
      if (slot >= 0) go((t) => { t.e[slot] = [j, i, 0, 0, 0, 0]; wake(t, j); });
      for (const k of open(s)) if (s.e[k][0] === i && s.e[k][1] !== NONE) go((t) => { decided(t, i); hand(t, k, j); });
    }
    for (const k of open(s)) {
      if (s.e[k][1] === i) go((t) => { decided(t, i); close(t, k); });
      if (s.e[k][0] !== i) continue;
      if (s.e[k][1] !== NONE) go((t) => { decided(t, i); back(t, k); });
      else go((t) => close(t, k)); // обычный тикет закрыт фактом
      go((t) => { decided(t, i); t.e[k][2] = 1; t.e[k][5] = 0; });
    }
    for (const k of open(s)) if (s.e[k][0] === BOARD) go((t) => (t.e[k][0] = i, t.e[k][5] = 0)); // взяла с доски
    // конец хода
    go((t) => {
      t.w[i] = IDLE;
      const mine = open(t).filter((k) => t.e[k][0] === i && t.e[k][1] !== NONE), given = open(t).filter((k) => t.e[k][1] === i && t.e[k][0] !== i);
      let said = false;
      for (const k of mine) {
        if (t.e[k][2] || t.e[k][3]) continue;
        for (const g of given) if (!rule.ring || !ring(t, k, g)) t.e[k][3] |= 1 << g;
        if (t.e[k][3]) continue;
        if (!t.e[k][4]) { t.e[k][4] = 1; said = true; } else back(t, k);
      }
      if (said) t.w[i] = BUSY;
    });
    return out;
  }
  // события системы: кому сказано — живой сессии (её будят) либо хозяину доски и человеку (told)
  function system(s) {
    const out = [];
    for (const k of open(s)) {
      const [h, a, term, links] = s.e[k];
      if (term) { const t = copy(s); t.e[k][2] = 0; wake(t, h); out.push(t); continue; }
      if (links || !rule.stand) continue;
      // очередь: держатель → поручившая → хозяин доски (в модели — человек). Каждому один раз на движение; кто не работает, пропущен
      const t = copy(s), line = h === BOARD ? [] : [h, a].filter((x, i, l) => x < S && l.indexOf(x) === i);
      let at = t.e[k][5];
      while (at < line.length && s.w[line[at]] !== IDLE && s.w[line[at]] !== BUSY) at++;
      if (at >= line.length) { out.push("told"); continue; }
      t.e[k][5] = at + 1; wake(t, line[at]); out.push(t);
    }
    return out;
  }
  const start = { w: Array(S).fill(BUSY), e: Array(E).fill(null) }, seen = new Map([[key(start), null]]), queue = [start];
  let dead = 0, first;
  while (queue.length) {
    const s = queue.pop(), sys = system(s);
    if (open(s).length && !s.w.includes(BUSY) && !sys.length) { dead++; first ??= s; }
    for (const t of [...Array.from({ length: S }, (_, i) => agent(s, i)).flat(), ...sys]) { if (t === "told") continue; const q = key(t); if (!seen.has(q)) seen.set(q, 1), queue.push(t); }
  }
  return { состояний: seen.size, тупиков: dead, пример: first && key(first) };
}
const all = { ring: true, stand: true, reset: true };
for (const [name, r] of [["все правила", all], ["без запрета колец", { ...all, ring: false }], ["без прохода «стоит»", { ...all, stand: false }]]) console.log(name, run(r));

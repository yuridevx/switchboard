// Перебор всех состояний поручения на правилах мастерской (errands.ts): тест берёт малые размеры, большие считают руками —
// node --experimental-strip-types services/test/errands-model.ts 3 2
import type { SessionRow } from "@sb/protocol";
import { type Actor, closes, type Errand, give, giveBack, type Hand, left, type Mine, pass, type Passed, returned, turnEnd, unfit } from "../src/modules/workshop/errands.ts";

const who = (serial: string): Actor => ({ serial, human: false, owner: false });
const row = (o: Partial<SessionRow>, spec: object): SessionRow => ({ callsign: "kid@m", state: "idle", by: "lead@m", since: 1, spec: { name: "kid", cwd: "~", project: "site", ...spec }, ...o });
/** Правило пускает. */
const ok = (f: () => unknown): boolean => { try { f(); return true; } catch { return false; } };

const BUSY = 0, IDLE = 1, OFF = 2, MANNED = 3, STATE = ["busy", "idle", "stopped", "idle"] as const;
type T = { h: number | null; e?: { asker: number; told: boolean }; term: boolean; links: number; step: number };
type S = { w: number[]; t: (T | null)[] };
/** Обойти все состояния, которых достигают сессии, ведущие себя как угодно плохо: бросают ход, останавливаются, уходят к человеку. Тупик — открытое
 *  поручение есть, никто не работает, и ни срок, ни проход «стоит» никого не разбудит и никому не скажет. blind — конец хода не видит чужих ссылок. */
export function explore(sessions: number, tickets: number, blind = false): { states: number; dead: string[] } {
  const ser = (i: number) => "s" + i, num = (x: string) => Number(x.slice(1)), id = (k: number) => "t" + k;
  const open = (s: S) => s.t.flatMap((t, k) => (t ? [k] : []));
  const rowIn = (s: S, i: number) => row({ state: STATE[s.w[i]!] }, s.w[i] === MANNED ? { human: "~a@b.co" } : {});
  const hand = (t: T, k: number): Hand => ({ id: id(k), holder: t.h === null ? null : ser(t.h), ...(t.e ? { errand: { asker: ser(t.e.asker), passes: 1, told: t.e.told } } : {}) });
  const wake = (s: S, i: number) => { if (s.w[i] === IDLE || s.w[i] === MANNED) s.w[i] = BUSY; };
  const put = (s: S, k: number, p: Passed | { kind: "plain" }) => {
    const t = s.t[k]!;
    if (p.kind === "plain") return void delete t.e;
    if (p.kind === "board") return void Object.assign(t, { h: null, e: undefined, term: false, step: 0 });
    Object.assign(t, { h: num(p.holder), e: { asker: num(p.errand.asker), told: p.errand.told }, term: false, step: 0 });
    wake(s, t.h!);
  };
  const takes = (s: S, t: T) => !!t.e && !unfit(rowIn(s, t.e.asker), "site", true);
  const shut = (s: S, k: number) => { s.t[k] = null; for (const x of s.t) if (x && x.links & (1 << k)) { x.links &= ~(1 << k); x.step = 0; if (x.h !== null) wake(s, x.h); } };
  const quit = (s: S, i: number) => { for (const k of open(s)) { const t = s.t[k]!; const p = t.e && left(hand(t, k) as Hand & { errand: Errand }, ser(i), takes(s, t)); if (p) put(s, k, p); else if (t.h === i) put(s, k, { kind: "board" }); } };
  function moves(s: S, i: number): S[] {
    const out: S[] = [], go = (f: (t: S) => void) => { const t = structuredClone(s); f(t); out.push(t); }, me = who(ser(i));
    if (s.w[i] === OFF) return out;
    go((t) => void (t.w[i] = OFF)); // вместе с машиной: держит
    go((t) => { t.w[i] = OFF; quit(t, i); }); // остановили по просьбе или убрали
    if (s.w[i] !== MANNED) go((t) => void (t.w[i] = MANNED));
    if (s.w[i] !== BUSY) return out;
    go((t) => void (t.w[i] = IDLE)); // ход прерван или кончился ошибкой: конца хода не было
    const slot = s.t.indexOf(null), calm = (t: S) => { for (const x of t.t) if (x?.h === i && x.e) x.e.told = false; };
    for (let j = 0; j < sessions; j++) if (j !== i && !unfit(rowIn(s, j), "site")) {
      if (slot >= 0) go((t) => { t.t[slot] = { h: null, term: false, links: 0, step: 0 }; put(t, slot, give(me, ser(j))); });
      for (const k of open(s)) if (ok(() => pass(hand(s.t[k]!, k), me, ser(j)))) go((t) => { calm(t); put(t, k, pass(hand(t.t[k]!, k), me, ser(j))); });
    }
    for (const k of open(s)) {
      const x = s.t[k]!, h = hand(x, k);
      if (x.h === null) { go((t) => void Object.assign(t.t[k]!, { h: i, step: 0 })); continue; }
      if (ok(() => closes(h, me)) && (x.e || x.h === i)) go((t) => { calm(t); shut(t, k); });
      if (h.errand && ok(() => giveBack(h as Hand & { errand: Errand }, me, true))) go((t) => { calm(t); put(t, k, giveBack(h as Hand & { errand: Errand }, me, takes(t, t.t[k]!))); });
      if (x.h === i) go((t) => { calm(t); Object.assign(t.t[k]!, { term: true, step: 0 }); });
    }
    go((t) => { // конец хода
      t.w[i] = IDLE;
      const at = open(t).filter((k) => t.t[k]!.h === i && t.t[k]!.e);
      const list = at.map((k): Mine => ({ id: id(k), title: "", asker: "", told: t.t[k]!.e!.told, decided: t.t[k]!.term || t.t[k]!.links > 0 }));
      const given = open(t).filter((k) => t.t[k]!.e?.asker === i && t.t[k]!.h !== i).map(id);
      const r = turnEnd(list, given, blind ? new Map() : new Map(open(t).map((k) => [id(k), open(t).filter((m) => t.t[k]!.links & (1 << m)).map(id)])));
      for (const [k, links] of r.link) for (const l of links) t.t[num(k)]!.links |= 1 << num(l);
      for (const k of [...r.calm, ...r.link.keys()]) t.t[num(k)]!.e!.told = false;
      for (const k of r.say) t.t[num(k)]!.e!.told = true;
      for (const k of r.back) { const x = t.t[num(k)]!; put(t, num(k), returned(hand(x, num(k)) as Hand & { errand: Errand }, takes(t, x))); }
      if (r.say.length) t.w[i] = BUSY;
    });
    return out;
  }
  /** Что сделает система: придёт срок; проход «стоит» разбудит держателя, поручившую — или скажет хозяйке доски и человеку (told). */
  function system(s: S): Array<S | "told"> {
    return open(s).flatMap((k): Array<S | "told"> => {
      const t = structuredClone(s), x = t.t[k]!;
      if (x.term) { x.term = false; if (x.h !== null) wake(t, x.h); return [t]; }
      if (x.links) return [];
      const line = [x.h, x.e?.asker].filter((i, at, l): i is number => typeof i === "number" && l.indexOf(i) === at);
      let at = x.step;
      while (at < line.length && t.w[line[at]!]! > IDLE) at++;
      if (at >= line.length) return ["told"];
      x.step = at + 1;
      wake(t, line[at]!);
      return [t];
    });
  }
  const start: S = { w: Array<number>(sessions).fill(BUSY), t: Array<null>(tickets).fill(null) }, seen = new Set([JSON.stringify(start)]), queue = [start], dead: string[] = [];
  for (let s = queue.pop(); s; s = queue.pop()) {
    const sys = system(s);
    if (open(s).length && !s.w.includes(BUSY) && !sys.length) dead.push(JSON.stringify(s));
    for (const t of [...s.w.flatMap((_, i) => moves(s, i)), ...sys]) {
      if (t === "told") continue;
      const key = JSON.stringify(t);
      if (!seen.has(key)) (seen.add(key), queue.push(t));
    }
  }
  return { states: seen.size, dead };
}

if (process.argv[1]?.endsWith("errands-model.ts")) {
  const [s = 3, t = 2] = process.argv.slice(2).map(Number), r = explore(s, t);
  console.log(`${s} сессий, ${t} тикетов: состояний ${r.states}, тупиков ${r.dead.length}`, r.dead[0] ?? "");
}

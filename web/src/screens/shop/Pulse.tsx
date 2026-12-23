// Пульс проекта или доски — одна полоса над роадмапом: кто и над чем в деле, с какой скоростью, сколько осталось или главное число, и что держит работу.
import { type BookNumber, crewOf, goalUnit, HUMAN, type SessionRow, type WorkshopDef } from "@sb/protocol";
import { Link } from "react-router";
import { ST_WORD, STATES, type St, StateMark, stIn } from "../../lib/state.tsx";
import { count, lasts, plural, resetWord } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import type { Cause, Item, Shop } from "./model.ts";
import { sumOf } from "./Road.tsx";
import { DAY, dueWord, nameOf, nameParts } from "./words.ts";

const HOUR = 3_600_000, LIVE = new Set<St>(["busy", "pack", "starting"]);
/** Работник: в деле или нет; held — тикеты в руках. */
export type Hand = { s: SessionRow; role?: string; held: Item[]; st: St; live: boolean };
/** Работники — из живых строк сессий и тикетов досок: начался ход — счёт сменился сразу, отдельного чтения нет. */
export function useHands(project: string, def?: WorkshopDef, s?: Shop): Hand[] {
  const f = useFleet((x) => x);
  if (!def || !s) return [];
  const held = new Map<string, Item[]>();
  for (const x of s.open) if (x.t.holder) held.set(x.t.holder, [...(held.get(x.t.holder) ?? []), x]);
  return crewOf(project, def.roles, Object.values(f.sessions), (r) => held.has(r.callsign)).flatMap(({ role, s: r }) => { if (!r) return []; const st = stIn(f, r); return [{ s: r, role, held: held.get(r.callsign) ?? [], st, live: LIVE.has(st) }]; });
}
const GROUP: Partial<Record<St, string>> = { done: "свободны", idle: "свободны", off: "без связи", stopped: "остановлены", limit: "ждут лимита", rest: "отдыхают", ask: "ждут вас", failed: "упали", other: "ждут ответа", asleep: "спят", back: "ждут своих команд" };
/** Кто не в деле — счётом по словам. */
export function restOf(hands: Hand[]): string { const by = new Map<string, number>(); for (const h of hands) if (!h.live) { const w = GROUP[h.st] ?? ST_WORD[h.st]; by.set(w, (by.get(w) ?? 0) + 1); } return [...by].map(([w, n]) => `${w} ${n}`).join(" · "); }

/** На какой доске руки: чей тикет в работе, иначе доска роли; вне ролей и досок — своим делом. */
export const boardOf = (h: Hand, def: WorkshopDef): string | undefined => {
  const own = h.held.find((x) => x.fate === "work") ?? h.held[0], mine = (h.role ? def.roles[h.role]?.boards ?? [] : []).filter((b) => def.boards[b] && def.boards[b].owner !== HUMAN);
  return own?.t.board ?? mine.find((b) => def.boards[b].owner === h.role) ?? mine[0];
};
/** Над чем работают сейчас: дело с кусками в работе — одной строкой, тикет вне дел — своей; сперва по одному с каждой доски, поручения сессий друг другу — после дел. */
function doing(s: Shop): Array<{ to: Item; list: Item[] }> {
  const by = new Map<Item, Item[]>(), seen = new Map<string, number>();
  for (const x of s.open) if (x.fate === "work") { const d = s.deeds.find((d) => d.open.includes(x))?.deed ?? x; by.set(d, [...(by.get(d) ?? []), x]); }
  const weight = ([d, l]: [Item, Item[]]) => (d.t.asker ? -100 : 0) + l.length * 10 + Math.max(d.t.behind ?? 0, ...l.map((x) => x.t.behind ?? 0));
  return [...by].sort((a, b) => weight(b) - weight(a) || b[0].t.moved - a[0].t.moved).map(([to, list]) => { const turn = seen.get(to.t.board) ?? 0; seen.set(to.t.board, turn + 1); return { to, list, turn }; }).sort((a, b) => a.turn - b.turn);
}
const DOING = 4;
/** Сколько в деле и над чем; на странице доски (owner) — поимённо, хозяйка первой. Никто не в деле — все одной россыпью: видно, свободны они или без связи. */
export function Crew({ hands, s, home, owner }: { hands: Hand[]; s: Shop; home: string; owner?: string }) {
  const busy = hands.filter((h) => h.live).length, now = doing(s), rest = restOf(hands), names = owner === undefined ? [] : [...hands].sort((a, b) => Number(b.role === owner) - Number(a.role === owner));
  return (
    <section className="ps" aria-label="Сессии">
      <h2><Link to={`${home}/people`}><b>{busy}</b> {plural(busy, "сессия работает", "сессии работают", "сессий работают")} <span>из {hands.length}</span></Link></h2>
      {names.length ? <div className="ps-team">{names.slice(0, 6).map(({ s: r, st }) => <Link key={r.callsign} to={`/work/${r.callsign}`} data-session={r.callsign}><StateMark st={st} /><span className="trunc">{nameOf(r.callsign)}</span></Link>)}</div>
        : busy && now.length ? <div className="ps-lines">{now.slice(0, DOING).map(({ to, list }) => <Link key={to.t.id} to={ticketPath(to.t.id)} data-ticket={to.t.id}><span className="ps-marks">{list.slice(0, 4).map((x) => <i key={x.t.id} className="tmk work" />)}</span><span className="trunc">{nameParts(to.t.title)[0]}</span></Link>)}</div>
        : <div className="ps-crew">{[...hands].sort((a, b) => STATES.indexOf(a.st) - STATES.indexOf(b.st)).map(({ s: r, st }) => <Link key={r.callsign} to={`/work/${r.callsign}`} data-session={r.callsign} aria-label={`${r.callsign}: ${ST_WORD[st]}`}><StateMark st={st} /></Link>)}</div>}
      <p>{owner !== undefined ? names.length > 6 && `и ещё ${names.length - 6} · ` : busy > 0 && now.length > DOING && <><Link to={`${home}/boards?p=work`}>и ещё {now.length - DOING}</Link>{rest && " · "}</>}{rest}</p>
    </section>
  );
}

/** Одно слово о проекте: идёт, стоит — и за кем, на паузе, всё сделано. */
export function verdict(s: Shop, hands: Hand[], paused: boolean): { word: string; tone: "go" | "stop" | "ok" } {
  // стоит с последнего сделанного; за двое суток такого нет — с последнего движения на досках
  const all = [...s.items.values()], done = all.filter((x) => x.fate === "done"), last = Math.max(0, ...(done.length ? done : all).map((x) => x.t.moved)), you = s.causes.find((c) => c.key === "you");
  if (paused) return { word: "на паузе", tone: "stop" };
  if (hands.some((h) => h.live || h.st === "back")) return { word: "идёт", tone: "go" };
  if (!s.open.length) return { word: "всё сделано", tone: "ok" };
  if (you && you.n * 2 >= s.open.length - s.you.length) return { word: "стоит — ждёт вас", tone: "stop" };
  return s.now - last < HOUR ? { word: "передышка", tone: "ok" } : { word: last ? `стоит ${lasts(last, s.now)}` : "стоит", tone: "stop" };
}

/** Скорость: сколько закрыто (вверх) и сколько пришло (вниз) по часам двух суток. */
export function Speed({ s }: { s: Shop }) {
  const N = 48, W = 6, end = Math.ceil(s.now / HOUR) * HOUR, bins = Array.from({ length: N }, () => [0, 0] as [number, number]);
  const put = (t: number, k: 0 | 1) => { const i = N - 1 - Math.floor((end - t) / HOUR); if (i >= 0 && t <= s.now) bins[i][k]++; };
  let day = 0, was = 0, came = 0;
  for (const x of s.items.values()) { put(x.t.since, 1); if (x.t.since > s.now - DAY) came++; if (x.fate === "done") { put(x.at!, 0); if (x.at! > s.now - DAY) day++; else if (x.at! > s.now - 2 * DAY) was++; } }
  const top = Math.max(1, ...bins.flat()), zero = new Date(s.now).setHours(0, 0, 0, 0);
  return (
    <section className="ps" aria-label="Скорость">
      <h2><b>{day}</b> {day ? "сделано за сутки" : "за сутки"}</h2>
      <svg className="ps-chart" viewBox={`0 0 ${N * W} 46`} preserveAspectRatio="none" role="img" aria-label={`За сутки сделано ${day}, пришло ${came}`}>
        {[zero, zero - DAY].map((t) => { const x = (N - (end - t) / HOUR) * W; return <line key={t} x1={x} x2={x} y1={0} y2={46} />; })}
        {bins.map(([d, n], i) => <g key={i}>{d > 0 && <rect x={i * W + 0.7} y={30 - (d / top) * 29} width={W - 1.4} height={(d / top) * 29} className="b-done" />}{n > 0 && <rect x={i * W + 0.7} y={31.5} width={W - 1.4} height={(n / top) * 14} className="b-came" />}</g>)}
      </svg>
      <p>было {was} · пришло {came}{came > day * 1.15 && came - day > 4 && " ↑"}</p>
    </section>
  );
}

export const valueWord = (n: BookNumber, v = n.value!) => [v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }), goalUnit(n.goal)].filter(Boolean).join(" ");
/** В цели число или нет — знаком, а не одним цветом. */
export const Sign = ({ n }: { n: BookNumber }) => (n.value === undefined ? null : <i className="sign">{n.out ? "✕" : "✓"}</i>);
export const goalWord = (n: BookNumber) => n.goal.replace(">=", "≥").replace("<=", "≤");
/** Порог цели числом. */
export const bound = (n: BookNumber) => Number(/-?\d+(?:[.,]\d+)?/.exec(n.goal)![0].replace(",", "."));
export type Points = Record<string, Array<[number, number]>>;
/** Как число менялось; пунктир — цель. Истории нет — место пустое. */
export function Spark({ n, points, w = 288, h = 46 }: { n: BookNumber; points: Points; w?: number; h?: number }) {
  const p = points[n.name] ?? []; if (p.length < 2) return <span className="spark" />;
  const goal = bound(n), vs = [...p.map((x) => x[1]), goal], lo = Math.min(...vs), hi = Math.max(...vs), t0 = p[0][0], t1 = p.at(-1)![0];
  const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * (w - 6) + 1, Y = (v: number) => h - 4 - ((v - lo) / Math.max(1e-9, hi - lo)) * (h - 8);
  return (
    <svg className={`spark${n.out ? " out" : ""}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`${n.title}: было ${valueWord(n, p[0][1])}, сейчас ${valueWord(n)}`}>
      <line x1={0} x2={w} y1={Y(goal)} y2={Y(goal)} className="goal" />
      <path d={p.map(([t, v], i) => `${i ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join("")} />
    </svg>
  );
}

/** Главное число проекта; его владелец не назвал — сколько частей дел осталось. */
export function Main({ list, points, s, home }: { list: BookNumber[]; points: Points; s: Shop; home: string }) {
  const n = list.find((x) => x.main), bad = list.filter((x) => x.out).length, off = bad > 0 && <Link to={`${home}/numbers`} className="ps-off"><b className="off">{bad}</b> {plural(bad, "число", "числа", "чисел")} вне цели</Link>, { done, left, last } = sumOf(s), again = new Set(s.deeds.flatMap((d) => d.open).filter((x) => x.t.round)).size;
  if (n) return (
    <section className="ps" aria-label="Главное число">
      <h2><Link to={`${home}/numbers?n=${n.name}`}><b className={n.out ? "off" : "ok"}>{n.value === undefined ? "—" : valueWord(n)}<Sign n={n} /></b> <span>цель {goalWord(n)}</span></Link></h2>
      <Spark n={n} points={points} />
      <p className="trunc" title={n.title}>{n.title}</p>
      {off}
    </section>
  );
  if (!done && !left) return off ? <section className="ps" aria-label="Числа"><h2>{off}</h2></section> : null;
  return (
    <section className="ps" aria-label="Дела">
      <h2><b>{left}</b> {plural(left, "часть", "части", "частей")} осталось</h2>
      <div className="ps-bar"><i style={{ flex: done }} /><i style={{ flex: left }} /></div>
      <p>{done} из {count(done + left, "части", "частей", "частей")} сделано{again > 0 && ` · на новом круге ${again}`}</p>
      <p>{count(s.deeds.length, "дело", "дела", "дел")}{last > 0 && ` · не раньше ${dueWord(last, s.now)}`}</p>
      {off}
    </section>
  );
}

/** Одна причина: сколько за ней тикетов, что это и когда; у первой — ещё кто ведёт и чего ждёт сама. */
function Why({ c, s, most, to, first }: { c: Cause; s: Shop; most: number; to: string; first: boolean }) {
  const x = c.x, who = nameOf(x?.t.holder), when = c.since !== undefined ? lasts(c.since, s.now) : c.at !== undefined ? dueWord(c.at, s.now) : "";
  return (
    <Link to={x ? ticketPath(x.t.id) : to} className={`why${c.hot ? " hot" : ""}`} data-ticket={x?.t.id}>
      <span className="why-n"><i style={{ width: `${Math.max(16, (c.n / most) * 100)}%` }}>{c.n}</i></span>
      <span className={first ? "clamp2" : "trunc"}>{x ? nameParts(c.title)[0] : c.title}</span>
      <span className="why-when">{when || who}</span>
      {first && x && <small>за ней {plural(c.n, "ждёт", "ждут", "ждут")} {c.n}{who && ` · ведёт ${who}`}</small>}
      {first && x && x.fate !== "work" && <small className="clamp2">сама {x.fate === "wait" && !x.t.waits?.length && x.t.term ? `ждёт до ${resetWord(x.t.term.at, s.now)}: ${x.t.term.or}` : s.why(x)}</small>}
    </Link>
  );
}
export function Holds({ s, home, live }: { s: Shop; home: string; /** кто-то в деле */ live: boolean }) {
  const n = s.stuck.length + (s.causes.find((c) => c.key === "you")?.n ?? 0), top = s.causes.slice(0, 3), most = Math.max(1, ...top.map((c) => c.n)), wait = s.open.filter((x) => x.fate === "wait"), queue = wait.filter((x) => x.root).length;
  return (
    <section className="ps" aria-label="Стоит">
      <h2><Link to={`${home}/boards?p=${n ? "stuck" : "wait"}`}>
        {n ? <><b className="hot">{n}</b> стоит{queue > 0 && <span> · за другими ждут {queue}</span>}</> : live && queue ? <><b>{queue}</b> {plural(queue, "ждёт", "ждут", "ждут")} за другими</> : wait.length ? <><b>{wait.length}</b> {plural(wait.length, "ждёт", "ждут", "ждут")} своего часа</> : <><b className="ok">Ничего</b> не стоит</>}
      </Link></h2>
      <div className="ps-why">{top.map((c, i) => <Why key={c.key} c={c} s={s} most={most} first={i === 0} to={`${home}/boards?p=stuck`} />)}</div>
    </section>
  );
}

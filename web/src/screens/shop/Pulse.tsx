// Пульс проекта — одна полоса над роадмапом: кто в деле, с какой скоростью, сколько осталось или главное число, и что держит работу.
import { type BookNumber, crewOf, goalUnit, type SessionRow, type WorkshopDef } from "@sb/protocol";
import { Link } from "react-router";
import { ST_WORD, type St, StateMark, stIn } from "../../lib/state.tsx";
import { count, plural } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import type { Cause, Item, Shop } from "./model.ts";
import { sumOf } from "./Road.tsx";
import { DAY, dueWord, long, midnight, nameOf, nameParts, whyOf } from "./words.ts";

const HOUR = 3_600_000, LIVE = new Set<St>(["busy", "back", "pack", "starting"]);
const ORDER: St[] = ["ask", "failed", "busy", "back", "pack", "starting", "limit", "other", "done", "rest", "idle", "stopping", "asleep", "off", "stopped"];
/** Чем занят работник: в деле или нет, и если нет — одним словом почему. Одно и то же слово у многих — одна группа. */
export type Hand = { s: SessionRow; role?: string; /** тикеты в руках */ held: Item[]; st: St; live: boolean };
/** Работники — из живых строк сессий и тикетов досок: начался ход — счёт сменился сразу, отдельного чтения нет. */
export function useHands(project: string, def?: WorkshopDef, s?: Shop): Hand[] {
  const f = useFleet((x) => x);
  if (!def || !s) return [];
  const held = new Map<string, Item[]>();
  for (const x of s.open) if (x.t.holder) held.set(x.t.holder, [...(held.get(x.t.holder) ?? []), x]);
  return crewOf(project, def.roles, Object.values(f.sessions), (r) => held.has(r.callsign)).flatMap(({ role, s: r }) => { if (!r) return []; const st = stIn(f, r); return [{ s: r, role, held: held.get(r.callsign) ?? [], st, live: LIVE.has(st) }]; }).sort((a, b) => ORDER.indexOf(a.st) - ORDER.indexOf(b.st));
}
const GROUP: Partial<Record<St, string>> = { done: "свободны", idle: "свободны", off: "без связи", stopped: "остановлены", limit: "ждут лимита", rest: "отдыхают", ask: "ждут вас", failed: "упали", other: "ждут ответа", asleep: "спят", back: "ждут своих команд" };
export const groupWord = (st: St) => GROUP[st] ?? ST_WORD[st];

/** На какой доске руки: чей тикет в работе, иначе доска роли; вне ролей и досок — своим делом. */
export const boardOf = (h: Hand, def: WorkshopDef): string | undefined => {
  const own = h.held.find((x) => x.fate === "work") ?? h.held[0], role = h.role ? def.roles[h.role] : undefined, board = own?.t.board ?? role?.boards.find((b) => def.boards[b]?.owner === h.role) ?? role?.boards[0];
  return board && def.boards[board] ? board : undefined;
};
/** Над чем работают сейчас: дело с кусками в работе — одной строкой, тикет вне дел — своей. Больше рук и больше ждущих — выше. */
function doing(s: Shop): Array<{ to: Item; title: string; list: Item[] }> {
  const by = new Map<Item, Item[]>();
  for (const x of s.open) if (x.fate === "work") { const d = s.deeds.find((d) => d.open.includes(x))?.deed ?? x; by.set(d, [...(by.get(d) ?? []), x]); }
  const weight = ([d, l]: [Item, Item[]]) => (d.t.asker ? -100 : 0) + l.length * 10 + Math.max(d.t.behind ?? 0, ...l.map((x) => x.t.behind ?? 0));
  const all = [...by].sort((a, b) => weight(b) - weight(a) || b[0].t.moved - a[0].t.moved).map(([to, list]) => ({ to, title: nameParts(to.t.title)[0], list })), seen = new Map<string, number>();
  // сперва по одному с каждой доски: видно всё, чем занят проект, а не одну доску
  return all.map((x) => { const turn = seen.get(x.to.t.board) ?? 0; seen.set(x.to.t.board, turn + 1); return { x, turn }; }).sort((a, b) => a.turn - b.turn).map(({ x }) => x);
}
const Marks = ({ list, cap = 99 }: { list: Hand[]; cap?: number }) => <>{list.length > cap && <small>+{list.length - cap}</small>}{list.slice(0, cap).map(({ s, st }) => <Link key={s.callsign} to={`/work/${s.callsign}`} data-session={s.callsign} aria-label={`${s.callsign}: ${ST_WORD[st]}`}><StateMark st={st} /></Link>)}</>;

const DOING = 4;
/** Сколько в деле и над чем. Никто не в деле — все работники одной россыпью: видно, свободны они, стоят или без связи. */
export function Crew({ hands, to, s, home }: { hands: Hand[]; to: string; s: Shop; home: string }) {
  const busy = hands.filter((h) => h.st !== "back" && h.live), rest = new Map<string, number>(), now = doing(s);
  for (const h of hands) if (!busy.includes(h)) { const g = groupWord(h.st); rest.set(g, (rest.get(g) ?? 0) + 1); }
  return (
    <section className="ps" aria-label="Сессии">
      <h2><Link to={to}><b>{busy.length}</b> {plural(busy.length, "сессия работает", "сессии работают", "сессий работают")} <span>из {hands.length}</span></Link></h2>
      {busy.length ? <div className="ps-lines">{now.slice(0, DOING).map(({ to: d, title, list }) => <Link key={d.t.id} to={ticketPath(d.t.id)} data-ticket={d.t.id}><span className="ps-marks">{list.slice(0, 4).map((x) => <i key={x.t.id} className="tmk work" />)}</span><span className="clamp1">{title}</span></Link>)}</div> : <div className={`ps-crew${hands.length > 34 ? " many" : ""}`}><Marks list={hands} /></div>}
      <p>{busy.length > 0 && now.length > DOING && <><Link to={`${home}/boards?p=work`}>и ещё {now.length - DOING}</Link> · </>}{[...rest].map(([g, n]) => `${g} ${n}`).join(" · ")}</p>
    </section>
  );
}

/** Кто на этой доске: поимённо, хозяйка — первой. */
export function Team({ hands, owner, home }: { hands: Hand[]; owner: string; home: string }) {
  const busy = hands.filter((h) => h.live && h.st !== "back").length, list = [...hands].sort((a, b) => Number(b.role === owner) - Number(a.role === owner));
  return (
    <section className="ps" aria-label="Сессии">
      <h2><Link to={`${home}/people`}><b>{busy}</b> {plural(busy, "сессия работает", "сессии работают", "сессий работают")} <span>из {hands.length}</span></Link></h2>
      <div className="ps-team">{list.slice(0, 6).map(({ s, st }) => <Link key={s.callsign} to={`/work/${s.callsign}`} data-session={s.callsign}><StateMark st={st} /><span className="clamp1">{nameOf(s.callsign)}</span></Link>)}{list.length > 6 && <small>ещё {list.length - 6}</small>}</div>
    </section>
  );
}

/** Одно слово о проекте: идёт, стоит — и за кем, на паузе, всё сделано. */
export function verdict(s: Shop, hands: Hand[], paused: boolean): { word: string; tone: "go" | "stop" | "ok" } {
  const last = Math.max(0, ...[...s.items.values()].flatMap((x) => (x.fate === "done" ? [x.at!] : []))), you = s.causes.find((c) => c.key === "you");
  if (paused) return { word: "на паузе", tone: "stop" };
  if (hands.some((h) => h.live)) return { word: "идёт", tone: "go" };
  if (!s.open.length) return { word: "всё сделано", tone: "ok" };
  if (you && you.n * 2 >= s.open.length - s.you.length) return { word: "стоит — ждёт вас", tone: "stop" };
  return s.now - last < 3 * HOUR ? { word: "передышка", tone: "ok" } : { word: last ? `стоит ${long(last, s.now)}` : "стоит", tone: "stop" };
}

/** Скорость: сколько закрыто (вверх) и сколько пришло (вниз) по часам двух суток. */
export function Speed({ s }: { s: Shop }) {
  const N = 48, W = 6, end = Math.ceil(s.now / HOUR) * HOUR, bins = Array.from({ length: N }, () => [0, 0] as [number, number]);
  const put = (t: number, k: 0 | 1) => { const i = N - 1 - Math.floor((end - t) / HOUR); if (i >= 0 && i < N && t <= s.now) bins[i]![k]++; };
  let day = 0, was = 0, came = 0, last = 0;
  for (const x of s.items.values()) { put(x.t.since, 1); if (x.t.since > s.now - DAY) came++; if (x.fate === "done") { put(x.at!, 0); last = Math.max(last, x.at!); if (x.at! > s.now - DAY) day++; else if (x.at! > s.now - 2 * DAY) was++; } }
  const top = Math.max(1, ...bins.map((b) => Math.max(b[0], b[1]))), zero = midnight(s.now), x0 = (t: number) => (N - (end - t) / HOUR) * W;
  return (
    <section className="ps" aria-label="Скорость">
      <h2><b>{day}</b> {day ? "сделано за сутки" : "за сутки"}</h2>
      <svg className="ps-chart" viewBox={`0 0 ${N * W} 46`} preserveAspectRatio="none" role="img" aria-label={`За сутки сделано ${day}, пришло ${came}`}>
        {[zero, zero - DAY].map((t) => <line key={t} x1={x0(t)} x2={x0(t)} y1={0} y2={46} />)}
        {bins.map(([d, n], i) => <g key={i}>{d > 0 && <rect x={i * W + 0.7} y={30 - (d / top) * 29} width={W - 1.4} height={(d / top) * 29} className="b-done" />}{n > 0 && <rect x={i * W + 0.7} y={31.5} width={W - 1.4} height={(n / top) * 14} className="b-came" />}</g>)}
      </svg>
      <p>{day || was ? `было ${was} · ` : last ? `последнее ${long(last, s.now)} назад · ` : ""}пришло {came}{came > day * 1.15 && came - day > 4 && " ↑"}</p>
    </section>
  );
}

export const valueWord = (n: BookNumber, v = n.value!) => [v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }), goalUnit(n.goal)].filter(Boolean).join(" ");
/** В цели число или нет — знаком, а не одним цветом. */
export const Sign = ({ n }: { n: BookNumber }) => (n.value === undefined ? null : <i className="sign">{n.out ? "✕" : "✓"}</i>);
export const goalWord = (n: BookNumber) => n.goal.replace(">=", "≥").replace("<=", "≤");
/** Как число менялось; пунктир — цель. */
export function Spark({ n, w = 288, h = 46 }: { n: BookNumber; w?: number; h?: number }) {
  const p = n.points ?? []; if (p.length < 2) return <span className="spark" />;
  const goal = Number(/-?\d+(?:[.,]\d+)?/.exec(n.goal)![0].replace(",", ".")), vs = [...p.map((x) => x[1]), goal], lo = Math.min(...vs), hi = Math.max(...vs), t0 = p[0]![0], t1 = p.at(-1)![0];
  const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * (w - 6) + 1, Y = (v: number) => h - 4 - ((v - lo) / Math.max(1e-9, hi - lo)) * (h - 8);
  return (
    <svg className={`spark${n.out ? " out" : ""}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`${n.title}: было ${valueWord(n, p[0]![1])}, сейчас ${valueWord(n)}`}>
      <line x1={0} x2={w} y1={Y(goal)} y2={Y(goal)} className="goal" />
      <path d={p.map(([t, v], i) => `${i ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join("")} />
    </svg>
  );
}

/** Числа доски: те, что держит её хозяйка, — плохие первыми. */
export function Goals({ list, home }: { list: BookNumber[]; home: string }) {
  const top = [...list].filter((n) => n.value !== undefined).sort((a, b) => Number(!!b.out) - Number(!!a.out) || (b.points?.length ?? 0) - (a.points?.length ?? 0)).slice(0, 3), bad = list.filter((n) => n.out).length;
  if (!top.length) return null;
  return (
    <section className="ps" aria-label="Числа">
      <h2><Link to={`${home}/numbers`}>{bad ? <><b className="off">{bad}</b> вне цели <span>из {list.length}</span></> : <><b className="ok">{list.length}</b> {plural(list.length, "число", "числа", "чисел")} в цели</>}</Link></h2>
      <div className="ps-goals">{top.map((n) => <span key={n.name} title={n.title}><span className="clamp1">{n.title}</span><Spark n={n} w={50} h={16} /><b className={n.out ? "off" : undefined}>{valueWord(n)}</b></span>)}</div>
    </section>
  );
}

/** Главное число проекта; его владелец не назвал — сколько частей дел осталось. */
export function Main({ n, s, list, home }: { n?: BookNumber; s: Shop; list: BookNumber[]; home: string }) {
  const bad = list.filter((x) => x.out).length, off = bad > 0 && <Link to={`${home}/numbers`} className="ps-off"><b className="off">{bad}</b> {plural(bad, "число", "числа", "чисел")} вне цели</Link>;
  const { done, left, last, none } = sumOf(s);
  if (n) return (
    <section className="ps" aria-label="Главное число">
      <h2><Link to={`${home}/numbers?n=${n.name}`}><b className={n.out ? "off" : "ok"}>{n.value === undefined ? "—" : valueWord(n)}<Sign n={n} /></b> <span>цель {goalWord(n)}</span></Link></h2>
      <Spark n={n} />
      <p className="clamp1" title={n.title}>{n.title}</p>
      {off}
    </section>
  );
  if (!done && !left) return off ? <section className="ps" aria-label="Числа"><h2>{off}</h2></section> : null;
  return (
    <section className="ps" aria-label="Дела">
      <h2><b>{left}</b> {plural(left, "часть", "части", "частей")} осталось</h2>
      <div className="ps-bar"><i style={{ flex: done }} /><i style={{ flex: left }} /></div>
      <p>{count(s.deeds.length, "дело", "дела", "дел")}, сделано {done} из {done + left}</p>
      <p>{[last && `не раньше ${dueWord(last, s.now)}`, none && `без срока ${none}`].filter(Boolean).join(" · ")}</p>
      {off}
    </section>
  );
}

/** Одна причина: сколько за ней тикетов, что это, кто её снимет и когда; у первой — ещё и чего она ждёт. */
function Why({ c, s, most, to, first }: { c: Cause; s: Shop; most: number; to: string; first: boolean }) {
  const x = c.x, when = c.since !== undefined ? long(c.since, s.now) : c.at !== undefined ? dueWord(c.at, s.now) : "";
  return (
    <Link to={x ? ticketPath(x.t.id) : to} className={`why${c.hot ? " hot" : ""}`} data-ticket={x?.t.id}>
      <span className="why-n"><i style={{ width: `${Math.max(16, (c.n / most) * 100)}%` }}>{c.n}</i></span>
      <span className={first ? "clamp2" : "clamp1"}>{x ? nameParts(c.title)[0] : c.key === "you" ? "Ждут вашего ответа" : c.title}</span>
      <span className="why-when">{when || nameOf(c.who)}</span>
      {first && x && <small>за ней {plural(c.n, "ждёт", "ждут", "ждут")} {c.n} · {[c.who && `ведёт ${nameOf(c.who)}`, x.fate === "stuck" && !c.who ? "никто не берёт" : x.t.term?.or.split(/[:;]/)[0] ?? (x.fate === "work" ? "в работе" : whyOf(x, s.now))].filter(Boolean).join(": ")}</small>}
    </Link>
  );
}
export function Holds({ s, home, live }: { s: Shop; home: string; /** кто-то в деле */ live: boolean }) {
  const you = s.causes.find((c) => c.key === "you")?.n ?? 0, n = s.stuck.length + you, top = s.causes.slice(0, 3), most = Math.max(1, ...top.map((c) => c.n)), wait = s.open.filter((x) => x.fate === "wait"), queue = wait.filter((x) => x.root).length;
  return (
    <section className="ps" aria-label="Стоит">
      <h2><Link to={`${home}/boards?p=${n ? "stuck" : "wait"}`}>
        {n ? <><b className="hot">{n}</b> стоит{queue > 0 && <span> · за другими ждут {queue}</span>}</> : live && queue ? <><b>{queue}</b> {plural(queue, "ждёт", "ждут", "ждут")} за другими</> : wait.length ? <><b>{wait.length}</b> {plural(wait.length, "ждёт", "ждут", "ждут")} своего часа</> : <><b className="ok">Ничего</b> не стоит</>}
      </Link></h2>
      <div className="ps-why">{top.map((c, i) => <Why key={c.key} c={c} s={s} most={most} first={i === 0} to={c.key === "you" ? `${home}/boards?p=you` : `${home}/boards?p=stuck`} />)}</div>
    </section>
  );
}

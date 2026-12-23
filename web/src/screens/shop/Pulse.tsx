// Пульс проекта или доски — одна полоса над роадмапом: кто и над чем в деле, с какой скоростью, сколько осталось или главное число, и что держит работу.
import { type BookNumber, crewOf, goalUnit, HUMAN, type SessionRow, type WorkshopDef, type WsPause } from "@sb/protocol";
import { Link } from "react-router";
import { ST_WORD, STATES, type St, StateMark, stIn } from "../../lib/state.tsx";
import { count, lasts, plural } from "../../lib/time.ts";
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
/** Над чем работают сейчас: дело, чьи части в работе; вне дел — доска, где таких тикетов несколько, а один — своим именем. Где рук больше — выше. */
function doing(s: Shop, home: string): Array<{ key: string; title: string; to: string; list: Item[] }> {
  const by = new Map<Item | string, Item[]>(), put = (k: Item | string, x: Item) => by.set(k, [...(by.get(k) ?? []), x]);
  for (const x of s.open) if (x.fate === "work") put(s.deeds.find((d) => d.open.includes(x))?.deed ?? x.t.board, x);
  return [...by].sort((a, b) => b[1].length - a[1].length || Math.max(...b[1].map((x) => x.t.behind ?? 0)) - Math.max(...a[1].map((x) => x.t.behind ?? 0))).map(([k, list]) => {
    if (typeof k === "string" && list.length > 1) return { key: k, title: s.boards.find((b) => b.id === k)?.title ?? k, to: `${home}/boards?b=${k}`, list };
    const x = typeof k === "string" ? list[0] : k;
    return { key: x.t.id, title: nameParts(x.t.title)[0], to: ticketPath(x.t.id), list };
  });
}
const DOING = 4;
/** Сколько в деле и над чем; на странице доски (owner) — поимённо, хозяйка первой. Никто не в деле — все одной россыпью: видно, свободны они или без связи. */
export function Crew({ hands, s, home, owner }: { hands: Hand[]; s: Shop; home: string; owner?: string }) {
  const busy = hands.filter((h) => h.live).length, now = doing(s, home), rest = restOf(hands), names = owner === undefined ? [] : [...hands].sort((a, b) => Number(b.role === owner) - Number(a.role === owner));
  return (
    <section className="ps" aria-label="Сессии">
      <h2><Link to={`${home}/people`}><b>{busy}</b> {plural(busy, "сессия работает", "сессии работают", "сессий работают")} <span>из {hands.length}</span></Link></h2>
      {names.length ? <div className="ps-team">{names.slice(0, 6).map(({ s: r, st }) => <Link key={r.callsign} to={`/work/${r.callsign}`} data-session={r.callsign}><StateMark st={st} /><span className="trunc">{nameOf(r.callsign)}</span></Link>)}</div>
        : busy && now.length ? <div className="ps-lines">{now.slice(0, DOING).map(({ key, title, to, list }) => <Link key={key} to={to} data-ticket={list.length === 1 ? list[0].t.id : undefined}><span className="ps-marks">{list.slice(0, 7).map((x) => <i key={x.t.id} className="tmk work" />)}</span><span className="trunc">{title}</span></Link>)}</div>
        : <div className="ps-crew">{[...hands].sort((a, b) => STATES.indexOf(a.st) - STATES.indexOf(b.st)).map(({ s: r, st }) => <Link key={r.callsign} to={`/work/${r.callsign}`} data-session={r.callsign} aria-label={`${r.callsign}: ${ST_WORD[st]}`}><StateMark st={st} /></Link>)}</div>}
      <p>{owner !== undefined ? names.length > 6 && `и ещё ${names.length - 6} · ` : busy > 0 && now.length > DOING && <><Link to={`${home}/boards?p=work`}>и ещё {now.length - DOING}</Link>{rest && " · "}</>}{rest}</p>
    </section>
  );
}

/** Одно слово о проекте: идёт, стоит — и за чем, на паузе, всё сделано. */
export function verdict(s: Shop, hands: Hand[], paused?: WsPause): { word: string; tone: "go" | "stop" | "ok" } {
  // стоит с последнего сделанного; за двое суток такого нет — с последнего движения на досках
  const all = [...s.items.values()], done = all.filter((x) => x.fate === "done"), last = Math.max(0, ...(done.length ? done : all).map((x) => x.t.moved)), top = s.causes[0], why = top && top.n * 2 >= s.open.length - s.you.length ? HOLD_WORD[top.hold] : undefined;
  if (paused) return { word: s.now - paused.at < 60_000 ? "на паузе" : `на паузе ${lasts(paused.at, s.now)}`, tone: "stop" };
  if (hands.some((h) => h.live || h.st === "back")) return { word: "идёт", tone: "go" };
  if (!s.open.length) return { word: "всё сделано", tone: "ok" };
  if (why) return { word: `стоит — ${why}`, tone: "stop" };
  return s.now - last < HOUR ? { word: "передышка", tone: "ok" } : { word: last ? `стоит ${lasts(last, s.now)}` : "стоит", tone: "stop" };
}
/** За чем стоит весь проект — словом у его имени. */
const HOLD_WORD: Partial<Record<Cause["hold"], string>> = { you: "ждёт вас", off: "нет связи", stopped: "сессии остановлены" };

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
      {bins.some(([d, n]) => d || n) && <svg className="ps-chart" viewBox={`0 0 ${N * W} 46`} preserveAspectRatio="none" role="img" aria-label={`За сутки сделано ${day}, пришло ${came}`}>
        {[zero, zero - DAY].map((t) => { const x = (N - (end - t) / HOUR) * W; return <line key={t} x1={x} x2={x} y1={0} y2={46} />; })}
        {bins.map(([d, n], i) => <g key={i}>{d > 0 && <rect x={i * W + 0.7} y={30 - (d / top) * 29} width={W - 1.4} height={(d / top) * 29} className="b-done" />}{n > 0 && <rect x={i * W + 0.7} y={31.5} width={W - 1.4} height={(n / top) * 14} className="b-came" />}</g>)}
      </svg>}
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
  const n = list.find((x) => x.main), bad = list.filter((x) => x.out).length, off = bad > 0 && <Link to={`${home}/numbers`} className="ps-off"><b className="off">{bad}</b> {plural(bad, "число", "числа", "чисел")} вне цели</Link>, { done, left } = sumOf(s), first = s.deeds.find((d) => d.deed!.at !== undefined), again = new Set(s.deeds.flatMap((d) => d.open).filter((x) => x.t.round)).size;
  if (n) return (
    <section className="ps" aria-label="Главное число">
      <h2><Link to={`${home}/numbers?n=${n.name}`}><b className={n.out ? "off" : "ok"}>{n.value === undefined ? "—" : valueWord(n)}<Sign n={n} /></b> <span>цель {goalWord(n).replace(goalUnit(n.goal), "").trim()}</span></Link></h2>
      {(points[n.name]?.length ?? 0) > 1 && <Spark n={n} points={points} />}
      <p className="trunc" title={n.title}>{n.title}</p>
      {off}
    </section>
  );
  if (!done && !left) return off ? <section className="ps" aria-label="Числа"><h2>{off}</h2></section> : null;
  return (
    <section className="ps" aria-label="Дела">
      <h2><b>{s.deeds.length}</b> {plural(s.deeds.length, "дело", "дела", "дел")}</h2>
      <div className="ps-bar"><i style={{ flex: done }} /><i style={{ flex: left }} /></div>
      <p>осталось {left} из {count(done + left, "части", "частей", "частей")}{again > 0 && ` · на новом круге ${again}`}</p>
      {first && <p className="ps-first"><Link to={ticketPath(first.id)} data-ticket={first.id}><b>{dueWord(first.deed!.at!, s.now)}</b> <span className="trunc">{nameParts(first.title)[0]}</span></Link></p>}
      {off}
    </section>
  );
}

/** Имена счётом: кто или где чаще — первым. */
const top2 = (names: string[], more: (n: number) => string) => { const by = new Map<string, number>(); for (const n of names) by.set(n, (by.get(n) ?? 0) + 1); const l = [...by].sort((a, b) => b[1] - a[1]); return [...l.slice(0, 2).map(([w, n]) => (l.length > 1 ? `${w} ${n}` : w)), l.length > 2 && more(l.length - 2)].filter(Boolean).join(" · "); };
/** Что держит работу — предложением: сколько стоит и за чем. */
function sayHold(c: Cause): string {
  const n = c.n, stand = plural(n, "стоит", "стоят", "стоят"), wait = plural(n, "ждёт", "ждут", "ждут");
  return { you: `${wait} вашего ответа`, pause: `${stand}: проект на паузе`, off: `${stand}: машина ${c.machine} без связи`, stopped: `${stand}: сессии остановлены`, free: "никто не берёт", silent: "взяли и молчат", ticket: `${wait} одного тикета`, hour: `${wait} своего часа` }[c.hold];
}
/** Кто сдвинет: чья пауза, сколько сессий на машине, чья доска, у кого в руках, чего ждёт сам. */
function sayWho(c: Cause, s: Shop, hands: Hand[], def: WorkshopDef, paused?: WsPause): string {
  const down = (st: St) => hands.filter((h) => h.st === st).length, of = count(hands.length, "сессии", "сессий", "сессий"), x = c.x;
  switch (c.hold) {
    case "pause": return [`пауза — ${nameOf(paused!.by)}`, down("stopped") && `остановлены ${down("stopped")} из ${of}`].filter(Boolean).join(" · ");
    case "off": return `на ней ${hands.filter((h) => h.st === "off" && h.s.callsign.endsWith(`@${c.machine}`)).length} из ${of}`;
    case "stopped": return `остановлены ${down("stopped")} из ${of}`;
    case "free": return `доски: ${top2(c.list.map((y) => `«${def.boards[y.t.board]?.title ?? y.t.board}»`), (n) => `ещё ${n}`)}`;
    case "silent": return `у кого: ${top2(c.list.flatMap((y) => nameOf(y.t.holder) || []), (n) => `ещё у ${n}`)}`;
    case "you": { const q = s.you[0]; return q ? `больше всего — «${nameParts(q.t.title)[0]}»` : ""; }
    case "ticket": case "hour": return [x!.t.holder && `ведёт ${nameOf(x!.t.holder)}`, x!.fate === "wait" ? (x!.t.waits?.length ? s.why(x!) : `ждёт: ${x!.t.term?.or}`) : x!.fate === "stuck" ? s.why(x!) : ""].filter(Boolean).join(" · ");
  }
}
const whenOf = (c: Cause, now: number) => (c.at !== undefined ? dueWord(c.at, now) : c.since !== undefined ? lasts(c.since, now) : "");
/** Что держит работу: главное — предложением, с тем, кто сдвинет; следующие — строкой. */
export function Holds({ s, home, hands, def, paused }: { s: Shop; home: string; hands: Hand[]; def: WorkshopDef; paused?: WsPause }) {
  const [c, ...more] = s.causes.slice(0, 3), to = (y: Cause) => (y.x ? ticketPath(y.x.t.id) : y.hold === "you" ? `${home}/boards?b=human` : y.hold === "off" ? `/machine/${y.machine}` : `${home}/boards?p=stuck`), name = (y: Cause) => (y.x ? nameParts(y.x.t.title)[0] : y.hold === "off" ? `Машина ${y.machine} без связи` : HOLD_LINE[y.hold]);
  return (
    <section className="ps" aria-label="Стоит">
      {!c ? <h2><b className="ok">Ничего</b> не стоит</h2> : <h2 className={c.hot ? "hot" : undefined}><Link to={to(c)}><b className={c.hot ? "hot" : undefined}>{c.n}</b> {sayHold(c)}</Link>{!c.x && <small>{whenOf(c, s.now)}</small>}</h2>}
      {c && <div className="ps-why">
        <Link to={to(c)} className="why top" data-ticket={c.x?.t.id}>{c.x && <><span className="clamp2">{name(c)}</span><span className="why-when">{whenOf(c, s.now)}</span></>}<small className="clamp2">{sayWho(c, s, hands, def, paused)}</small></Link>
        {more.map((y) => <Link key={y.key} to={to(y)} className={`why${y.hot ? " hot" : ""}`} data-ticket={y.x?.t.id}><b>{y.n}</b><span className="trunc">{name(y)}</span><span className="why-when">{whenOf(y, s.now)}</span></Link>)}
      </div>}
    </section>
  );
}
const HOLD_LINE: Record<Cause["hold"], string> = { you: "за вашим ответом", pause: "проект на паузе", off: "машина без связи", stopped: "сессии остановлены", free: "никто не берёт", silent: "взяли и молчат", ticket: "", hour: "" };

// Пульс проекта или доски — одна полоса над роадмапом: кто и над чем в деле, с какой скоростью, сколько осталось или главное число, и что держит работу.
import { type BookNumber, crewOf, goalOf, HUMAN, termMs, type SessionRow, type WorkshopDef, type WsPause } from "@sb/protocol";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ST_WORD, STATES, type St, StateMark, stIn } from "../../lib/state.tsx";
import { count, day, lasts, plural } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { type Cause, downWord, type Item, LIVE, type Shop } from "./model.ts";
import { Sum, sumOf, useNear } from "./Road.tsx";
import { DAY, dueWord, nameOf, nameParts, WIDE } from "./words.ts";

const HOUR = 3_600_000;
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
const GROUP: Partial<Record<St, string>> = { done: "свободны", idle: "свободны", off: "без связи", stopped: "остановлены", limit: "ждут лимита", rest: "отдыхают", ask: "ждут вас", failed: "упали", other: "ждут ответа", asleep: "спят", };
/** Кто не в деле — счётом по словам. */
export function restOf(hands: Hand[]): string { const by = new Map<string, number>(); for (const h of hands) if (!h.live) { const w = GROUP[h.st] ?? ST_WORD[h.st]; by.set(w, (by.get(w) ?? 0) + 1); } return [...by].map(([w, n]) => `${w} ${n}`).join(" · "); }

/** На какой доске руки: чей тикет в работе, иначе доска роли; вне ролей и досок — своим делом. */
export const boardOf = (h: Hand, def: WorkshopDef): string | undefined => {
  const own = h.held.find((x) => x.fate === "work") ?? h.held[0], mine = (h.role ? def.roles[h.role]?.boards ?? [] : []).filter((b) => def.boards[b] && def.boards[b].owner !== HUMAN);
  return own?.t.board ?? mine.find((b) => def.boards[b].owner === h.role) ?? mine[0];
};
/** Кто над чем: у занятой сессии — одно дело: тикет в её руках, а он часть — то дело, чья он часть. Сперва те, где сессий больше, дальше — по одному с доски;
 *  поручения сессий друг другу — после. */
function doing(s: Shop, hands: Hand[]): Array<{ x: Item; crew: Hand[] }> {
  const by = new Map<Item, Hand[]>(), seen = new Map<string, number>();
  for (const h of hands) { const own = h.live && [...h.held].filter((x) => x.fate === "work").sort((a, b) => b.t.moved - a.t.moved)[0]; if (own) { const x = s.deeds.find((d) => d.open.includes(own))?.deed ?? own; by.set(x, [...(by.get(x) ?? []), h]); } }
  const weight = ([x, l]: [Item, Hand[]]) => (x.t.asker ? -100 : 0) + l.length * 10 + (x.t.behind ?? 0);
  return [...by].sort((a, b) => weight(b) - weight(a) || b[0].t.moved - a[0].t.moved).map(([x, crew]) => { const turn = crew.length > 1 ? 0 : seen.get(x.t.board) ?? 0; seen.set(x.t.board, turn + 1); return { x, crew, turn }; }).sort((a, b) => a.turn - b.turn);
}
/** Сколько в деле и над чем: круг — сессия, их сумма и есть число сверху. На странице доски (owner) — поимённо, хозяйка первой. Никто не в деле — все одной
 *  россыпью: видно, свободны они или без связи. */
export function Crew({ hands, s, home, owner }: { hands: Hand[]; s: Shop; home: string; owner?: string }) {
  const busy = hands.filter((h) => h.live).length, now = doing(s, hands).slice(0, useNear() < WIDE ? 3 : 4), more = busy - now.reduce((n, x) => n + x.crew.length, 0), rest = restOf(hands), names = owner === undefined ? [] : [...hands].sort((a, b) => Number(b.role === owner) - Number(a.role === owner));
  return (
    <section className="ps" aria-label="Сессии">
      <h2><Link to={`${home}/people`}><b>{busy}</b> {plural(busy, "сессия работает", "сессии работают", "сессий работают")} <span>из {hands.length}</span></Link></h2>
      {names.length ? <div className="ps-team">{names.slice(0, 6).map(({ s: r, st }) => <Link key={r.callsign} to={`/work/${r.callsign}`} data-session={r.callsign}><StateMark st={st} /><span className="trunc">{nameOf(r.callsign)}</span></Link>)}</div>
        : now.length ? <div className="ps-lines">{now.map(({ x, crew }) => <Link key={x.t.id} to={ticketPath(x.t.id)} data-ticket={x.t.id}><span className="ps-marks">{crew.slice(0, 4).map((h) => <StateMark key={h.s.callsign} st={h.st} />)}</span><span className="trunc">{nameParts(x.t.title)[0]}</span></Link>)}</div>
        : <div className="ps-crew">{[...hands].sort((a, b) => STATES.indexOf(a.st) - STATES.indexOf(b.st)).map(({ s: r, st }) => <Link key={r.callsign} to={`/work/${r.callsign}`} data-session={r.callsign} aria-label={`${r.callsign}: ${ST_WORD[st]}`}><StateMark st={st} /></Link>)}</div>}
      <p>{owner !== undefined ? [names.length > 6 && `и ещё ${names.length - 6}`, rest].filter(Boolean).join(" · ") : <>{now.length > 0 && more > 0 && <><Link to={`${home}/people`}>{more > 1 ? "остальные" : "остальная"} {more} — над другим</Link>{rest && " · "}</>}{rest}</>}</p>
    </section>
  );
}

/** Работа — всё, кроме доски человека: его ответ на вопрос — не сделанная работа. */
const workOf = (s: Shop) => { const ours = new Set(s.boards.map((b) => b.id)); return [...s.items.values()].filter((x) => ours.has(x.t.board)); };
/** Одно слово о проекте: идёт, стоит — и за чем, на паузе, всё сделано. */
export function verdict(s: Shop, hands: Hand[], paused?: WsPause): { word: string; tone: "go" | "stop" | "ok" } {
  // стоит с последнего сделанного; за двое суток такого нет — с последнего движения на досках
  const all = workOf(s), done = all.filter((x) => x.fate === "done"), last = Math.max(0, ...(done.length ? done : all).map((x) => x.t.moved)), top = s.causes[0], why = top && top.n * 2 >= s.open.length - s.you.length ? HOLD_WORD[top.hold] : undefined;
  if (paused) return { word: s.now - paused.at < 60_000 ? "на паузе" : `на паузе ${lasts(paused.at, s.now)}`, tone: "stop" };
  if (hands.some((h) => h.live)) return { word: "идёт", tone: "go" };
  if (!s.open.length) return { word: "всё сделано", tone: "ok" };
  if (why) return { word: `стоит — ${why}`, tone: "stop" };
  return s.now - last < HOUR ? { word: "передышка", tone: "ok" } : { word: last ? `стоит ${lasts(last, s.now)}` : "стоит", tone: "stop" };
}
/** За чем стоит весь проект — словом у его имени. */
const HOLD_WORD: Partial<Record<Cause["hold"], string>> = { you: "ждёт вас", off: "нет связи", stopped: "сессии остановлены" };

/** Скорость: сколько закрыто (вверх) и сколько пришло (вниз) по часам двух суток. */
export function Speed({ s, to, deeds }: { s: Shop; /** список сделанного */ to: string; /** главное число названо, и дела счётом стоят здесь */ deeds?: boolean }) {
  const N = 48, W = 6, end = Math.ceil(s.now / HOUR) * HOUR, bins = Array.from({ length: N }, () => [0, 0] as [number, number]);
  const put = (t: number, k: 0 | 1) => { const i = N - 1 - Math.floor((end - t) / HOUR); if (i >= 0 && t <= s.now) bins[i][k]++; };
  let made = 0, was = 0, came = 0;
  const work = workOf(s), last = Math.max(0, ...work.map((x) => x.t.moved));
  for (const x of work) { put(x.t.since, 1); if (x.t.since > s.now - DAY) came++; if (x.fate === "done") { put(x.at!, 0); if (x.at! > s.now - DAY) made++; else if (x.at! > s.now - 2 * DAY) was++; } }
  const top = Math.max(1, ...bins.flat()), zero = new Date(s.now).setHours(0, 0, 0, 0);
  return (
    <section className="ps" aria-label="Скорость">
      <h2><Link to={to}><b>{made}</b> {made ? "сделано за сутки" : "за сутки"}</Link></h2>
      {bins.some(([d, n]) => d || n) && <svg className="ps-chart" viewBox={`0 0 ${N * W} 46`} preserveAspectRatio="none" role="img" aria-label={`За сутки сделано ${made}, пришло ${came}`}>
        {[zero, zero - DAY].map((t) => { const x = (N - (end - t) / HOUR) * W; return <line key={t} x1={x} x2={x} y1={0} y2={46} />; })}
        {bins.map(([d, n], i) => <g key={i}>{d > 0 && <rect x={i * W + 0.7} y={30 - (d / top) * 29} width={W - 1.4} height={(d / top) * 29} className="b-done" />}{n > 0 && <rect x={i * W + 0.7} y={31.5} width={W - 1.4} height={(n / top) * 14} className="b-came" />}</g>)}
      </svg>}
      <p>{made + was + came ? <>было {was} · пришло {came}{came > made * 1.15 && came - made > 4 && " ↑"}</> : last > 0 && `последнее — ${day(last)}`}</p>
      {deeds && s.deeds.length > 0 && <><p><Sum s={s} short /></p><First s={s} /></>}
    </section>
  );
}

export const valueWord = (n: BookNumber, v = n.value!) => [v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }), goalOf(n.goal).unit].filter(Boolean).join(" ");
/** В цели число или нет — знаком, а не одним цветом. */
export const Sign = ({ n }: { n: BookNumber }) => (n.value === undefined ? null : <i className="sign">{n.out ? "✕" : "✓"}</i>);
/** Мера молчит: не ответила или снимок старше двух сроков. Такое число ни в цели, ни вне её — оно прошлое. */
export const quiet = (n: BookNumber, now: number) => !!n.silent || (n.at !== undefined && now - n.at > 2 * termMs(n.every));
/** Цель рядом со значением: единица у них одна, она стоит у значения. */
export const goalWord = (n: BookNumber) => { const { sign, at } = goalOf(n.goal); return `${sign} ${at.toLocaleString("ru-RU")}`; };
export type Points = Record<string, Array<[number, number]>>;
/** Как число менялось; пунктир — цель. Истории нет — место пустое. */
export function Spark({ n, points, w = 288, h = 46 }: { n: BookNumber; points: Points; w?: number; h?: number }) {
  const p = points[n.name] ?? []; if (p.length < 2) return <span className="spark" />;
  const goal = goalOf(n.goal).at, vs = [...p.map((x) => x[1]), goal], lo = Math.min(...vs), hi = Math.max(...vs), t0 = p[0][0], t1 = p.at(-1)![0];
  const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * (w - 6) + 1, Y = (v: number) => h - 4 - ((v - lo) / Math.max(1e-9, hi - lo)) * (h - 8);
  return (
    <svg className={`spark${n.out ? " out" : ""}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`${n.title}: было ${valueWord(n, p[0][1])}, сейчас ${valueWord(n)}`}>
      <line x1={0} x2={w} y1={Y(goal)} y2={Y(goal)} className="goal" />
      <path d={p.map(([t, v], i) => `${i ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join("")} />
    </svg>
  );
}

/** Дело, которое кончится раньше всех: час и имя. */
function First({ s }: { s: Shop }) {
  const d = [...s.deeds].filter((x) => x.deed!.at !== undefined).sort((a, b) => a.deed!.at! - b.deed!.at!)[0];
  return d ? <p className="ps-first"><Link to={ticketPath(d.id)} data-ticket={d.id}><b className="trunc">{nameParts(d.title)[0]}</b>кончится {`после ${dueWord(d.deed!.at!, s.now)}`.replace("после завтра", "завтра после")}</Link></p> : null;
}
/** Главное число проекта; его владелец не назвал — сколько частей дел осталось. */
export function Main({ list, points, s, home }: { list: BookNumber[]; points: Points; s: Shop; home: string }) {
  const n = list.find((x) => x.main), old = n && quiet(n, s.now), bad = list.filter((x) => x.out && !quiet(x, s.now)).length, off = bad > 0 && <Link to={`${home}/numbers`} className="ps-off"><b className="off">{bad}</b> {plural(bad, "число", "числа", "чисел")} вне цели</Link>, { done, left } = sumOf(s), again = new Set(s.deeds.flatMap((d) => d.open).filter((x) => x.t.round)).size;
  if (n) return (
    <section className="ps" aria-label="Главное число">
      <h2><Link to={`${home}/numbers?n=${n.name}`}><b className={old ? "past" : n.out ? "off" : "ok"}>{n.value === undefined ? "—" : valueWord(n)}{!old && <Sign n={n} />}</b> <span>{old && n.at ? `снято ${day(n.at)}` : `цель ${goalWord(n)}`}</span></Link></h2>
      {(points[n.name]?.length ?? 0) > 1 && <Spark n={n} points={points} />}
      <p className="trunc" title={n.title}>{n.title}</p>
      {off}
    </section>
  );
  if (!done && !left) return off ? <section className="ps" aria-label="Числа"><h2>{off}</h2></section> : null;
  return (
    <section className="ps" aria-label="Дела">
      <h2><Link to={`${home}/deeds`}><b>{s.deeds.length}</b> {plural(s.deeds.length, "дело", "дела", "дел")} <span className="only-short">осталось {count(left, "часть", "части", "частей")}</span></Link></h2>
      <div className="ps-bar"><i style={{ flex: done }} /><i style={{ flex: left }} /></div>
      <p>осталось {left} из {count(done + left, "части", "частей", "частей")}{again > 0 && <span className="again-n"> · {again} на новом круге</span>}</p>
      <First s={s} />
      {off}
    </section>
  );
}

/** Имена счётом: кто или где чаще — первым. */
const top2 = (names: string[], more: (n: number) => string) => { const by = new Map<string, number>(); for (const n of names) by.set(n, (by.get(n) ?? 0) + 1); const l = [...by].sort((a, b) => b[1] - a[1]); return [...l.slice(0, 2).map(([w, n]) => (l.length > 1 ? `${w} ${n}` : w)), l.length > 2 && more(l.length - 2)].filter(Boolean).join(" · "); };
/** Что держит работу — одним предложением, виновник назван в нём же: имя отдельной строкой принимали за первого из ждущих. */
function sayHold(c: Cause): ReactNode {
  const word = plural(c.n, "тикет", "тикета", "тикетов"), stand = `${word} ${plural(c.n, "стоит", "стоят", "стоят")}`, wait = `${word} ${plural(c.n, "ждёт", "ждут", "ждут")}`;
  const down = `${stand}: ${downWord(c)}`;
  return { you: `${stand}: ${count(new Set(c.list.map((x) => x.root)).size, "вопрос", "вопроса", "вопросов")} без ответа`, pause: down, off: down, stopped: down, free: `${word} никто не берёт`, silent: `${word} взяли и молчат`, ticket: <>{plural(c.n, "ждёт", "ждут", "ждут")} <strong>«{c.x && nameParts(c.x.t.title)[0]}»</strong></>, hour: `${wait} своего часа` }[c.hold];
}
/** Кто сдвинет: чья пауза, сколько сессий на машине, чья доска, у кого в руках, чего ждёт сам. */
function sayWho(c: Cause, s: Shop, hands: Hand[], def: WorkshopDef, owner: string, paused?: WsPause): string {
  const down = (st: St) => hands.filter((h) => h.st === st).length, of = count(hands.length, "сессии", "сессий", "сессий"), x = c.x;
  switch (c.hold) {
    case "pause": return [`кто поставил — ${nameOf(paused!.by)}`, down("stopped") && `остановлены ${down("stopped")} из ${of}`].filter(Boolean).join(" · ");
    case "off": return `${owner === "ваша" ? "включите её: машина ваша" : `машина — ${owner}`} · на ней ${hands.filter((h) => h.st === "off" && h.s.callsign.endsWith(`@${c.machine}`)).length} из ${of}`;
    case "stopped": return `остановлены ${down("stopped")} из ${of}`;
    // кто мог бы взять: работники этих досок, свободные — первыми
    case "free": { const at = new Set(c.list.map((y) => y.t.board)), may = hands.filter((h) => h.role && def.roles[h.role]?.boards.some((b) => at.has(b)) && !["off", "stopped", "failed"].includes(h.st)).sort((a, b) => Number(a.live) - Number(b.live)).slice(0, 3).map((h) => nameOf(h.s.callsign)); return [at.size > 1 && `доски: ${top2(c.list.map((y) => `«${def.boards[y.t.board]?.title ?? y.t.board}»`), (n) => `ещё ${n}`)}`, may.length > 0 && `взять могут ${may.join(", ")}`].filter(Boolean).join(" · "); }
    case "silent": return `у кого: ${top2(c.list.flatMap((y) => nameOf(y.t.holder) || []), (n) => `ещё у ${n}`)}`;
    case "you": { const q = s.you[0]; return q ? `больше всего — ${q.t.behind ?? 1} — за «${nameParts(q.t.title)[0]}»` : ""; }
    case "ticket": case "hour": return [x!.t.holder && `ведёт ${nameOf(x!.t.holder)}`, x!.fate === "wait" ? `само ${x!.t.waits?.length ? s.why(x!) : `ждёт до ${dueWord(x!.t.term!.at, s.now)}: ${x!.t.term!.or}`}` : x!.fate === "stuck" ? s.why(x!) : ""].filter(Boolean).join(" · ");
  }
}
const whenOf = (c: Cause, now: number) => (c.at !== undefined ? dueWord(c.at, now) : c.since !== undefined ? lasts(c.since, now) : "");
/** Что держит работу: главное — предложением, с тем, кто сдвинет; следующие — строкой. */
export function Holds({ s, home, hands, def, paused }: { s: Shop; home: string; hands: Hand[]; def: WorkshopDef; paused?: WsPause }) {
  const [c, ...more] = s.causes.slice(0, 3), whose = useFleet((f) => { const by = c?.machine ? f.machines[c.machine]?.owner : undefined; return !by || by === f.you?.person ? "ваша" : nameOf(by); });
  const to = (y: Cause) => (y.x ? ticketPath(y.x.t.id) : y.hold === "you" ? `${home}/boards?b=human` : y.hold === "off" ? `/machine/${y.machine}` : `${home}/boards?p=${y.hot && !y.list[0].down ? "stuck" : "wait"}`);
  const line = (y: Cause) => (y.x ? `ждут «${nameParts(y.x.t.title)[0]}»` : HOLD_LINE[y.hold] ?? downWord(y));
  return (
    <section className="ps hold" aria-label="Стоит">
      {!c ? <h2><b className="ok">Ничего</b> не стоит</h2> : <h2 className={c.hot ? "hot" : undefined}><Link to={to(c)}><b className={c.hot ? "hot" : undefined}>{c.n}</b> {c.x && <span className="only-short plain">{plural(c.n, "тикет", "тикета", "тикетов")} </span>}{sayHold(c)}</Link>{c.x ? <span className="only-short"> {whenOf(c, s.now)}</span> : <small>{whenOf(c, s.now)}</small>}</h2>}
      {c && <div className="ps-why">
        <Link to={to(c)} className="why top" data-ticket={c.x?.t.id}>{c.x && c.hold === "hour" && <><span className="clamp2">{nameParts(c.x.t.title)[0]}</span><span className="why-when">{whenOf(c, s.now)}</span></>}<small className="clamp2">{sayWho(c, s, hands, def, whose, paused)}</small></Link>
        {more.map((y) => <Link key={y.key} to={to(y)} className={`why${y.hot ? " hot" : ""}`} data-ticket={y.x?.t.id}><b><i>ещё</i> {y.n}</b><span className="trunc">{line(y)}</span><span className="why-when">{whenOf(y, s.now)}</span></Link>)}
      </div>}
    </section>
  );
}
const HOLD_LINE: Partial<Record<Cause["hold"], string>> = { you: "за вашим ответом", free: "никто не берёт", silent: "взяли и молчат" };

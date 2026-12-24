// Пульс проекта или доски — одна полоса над роадмапом: кто и над чем в деле, с какой скоростью, сколько осталось или главное число, и что держит работу.
import { type BookNumber, HUMAN, type WorkshopDef, type WsPause } from "@sb/protocol";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ST_WORD, STATES, type St, StateMark } from "../../lib/state.tsx";
import { count, day, daysTo, dueDay, hhmm, lasts, plural, resetWord } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { useNear } from "./Grid.tsx";
import { type Hand, restOf } from "./hands.ts";
import { type Cause, downWord, type Item, type Shop, workOf } from "./model.ts";
import { Sum, sumOf } from "./Road.tsx";
import { goalWord, type Points, quiet, Sign, Spark, valueWord } from "./Spark.tsx";
import { afterWord, DAY, dueWord, nameOf, nameParts, WIDE } from "./words.ts";

const HOUR = 3_600_000;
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

/** Одно слово о проекте: идёт, стоит — и за чем, на паузе, всё сделано. */
export type Verdict = { word: string; tone: "go" | "stop" | "ok" };
export function verdict(s: Shop, busy: boolean, paused?: WsPause): Verdict {
  // стоит с последнего сделанного; за двое суток такого нет — с последнего движения на досках
  const all = workOf(s), done = all.filter((x) => x.fate === "done"), last = Math.max(0, ...(done.length ? done : all).map((x) => x.t.moved)), top = s.causes[0], why = top && top.n * 2 >= s.open.length - s.you.length ? HOLD_WORD[top.hold] : undefined;
  if (paused) return { word: s.now - paused.at < 60_000 ? "на паузе" : `на паузе ${lasts(paused.at, s.now)}`, tone: "stop" };
  if (busy) return { word: "идёт", tone: "go" };
  // вопрос человеку — не работа: осталось только он — делать нечего
  if (s.open.length === s.you.length) return { word: "всё сделано", tone: "ok" };
  if (why) return { word: `стоит — ${why}`, tone: "stop" };
  return s.now - last < HOUR ? { word: "передышка", tone: "ok" } : { word: last ? `стоит ${lasts(last, s.now)}` : "стоит", tone: "stop" };
}
/** За чем стоит весь проект — словом у его имени. */
const HOLD_WORD: Partial<Record<Cause["hold"], string>> = { off: "нет связи", stopped: "сессии остановлены" };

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

/** Дело, которое кончится раньше всех: имя и час. */
function First({ s }: { s: Shop }) {
  const d = [...s.deeds].filter((x) => x.deed!.at !== undefined).sort((a, b) => a.deed!.at! - b.deed!.at!)[0];
  return d ? <p className="ps-first"><Link to={ticketPath(d.id)} data-ticket={d.id}><b className="trunc">{nameParts(d.title)[0]}</b>кончится {afterWord(d.deed!.at!, s.now)}</Link></p> : null;
}
/** Главное число проекта; его владелец не назвал — сколько частей дел осталось. */
export function Main({ list, points, s, home }: { list: BookNumber[]; points: Points; s: Shop; home: string }) {
  const n = list.find((x) => x.main), old = n && quiet(n, s.now), bad = list.filter((x) => x.out && !quiet(x, s.now)).length, off = bad > 0 && <Link to={`${home}/numbers`} className="ps-off"><b className="off">{bad}</b> {plural(bad, "число", "числа", "чисел")} вне цели</Link>, { done, left, last } = sumOf(s), again = new Set(s.deeds.flatMap((d) => d.open).filter((x) => x.t.round)).size;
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
      <h2><Link to={`${home}/deeds`}><b>{s.deeds.length}</b> {plural(s.deeds.length, "дело", "дела", "дел")} <span className="only-short">осталось {count(left, "часть", "части", "частей")}{last > 0 && ` · не раньше ${dueDay(last, s.now) || hhmm(last)}`}</span></Link></h2>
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
  return { pause: down, off: down, stopped: down, free: `${word} никто не берёт`, silent: `${word} взяли и молчат`, ticket: <>{plural(c.n, "ждёт", "ждут", "ждут")} <strong>«{c.x && nameParts(c.x.t.title)[0]}»</strong></>, hour: `${wait} своего часа` }[c.hold];
}
/** Кто сдвинет: чья пауза, сколько сессий на машине, чья доска, у кого в руках, чего ждёт сам. */
function sayWho(c: Cause, s: Shop, hands: Hand[], def: WorkshopDef, owner: string, paused?: WsPause): string {
  const down = (st: St) => hands.filter((h) => h.st === st).length, of = count(hands.length, "сессии", "сессий", "сессий"), x = c.x;
  switch (c.hold) {
    // час вышел, а пауза стоит — так и сказано: обещанного не случилось
    case "pause": return [`кто поставил — ${nameOf(paused!.by)}`, paused!.till !== undefined && `${paused!.till > s.now ? `до ${resetWord(paused!.till, s.now)}` : `срок вышел ${daysTo(paused!.till, s.now) ? "" : "в "}${resetWord(paused!.till, s.now)}`}${paused!.or ? `: ${paused!.or}` : ""}`, down("stopped") && `остановлены ${down("stopped")} из ${of}`].filter(Boolean).join(" · ");
    case "off": return `${owner === "ваша" ? "включите её: машина ваша" : `машина — ${owner}`} · на ней ${hands.filter((h) => h.st === "off" && h.s.callsign.endsWith(`@${c.machine}`)).length} из ${of}`;
    case "stopped": return `остановлены ${down("stopped")} из ${of}`;
    // кто мог бы взять: работники этих досок, свободные — первыми
    case "free": { const at = new Set(c.list.map((y) => y.t.board)), may = hands.filter((h) => h.role && def.roles[h.role]?.boards.some((b) => at.has(b)) && !["off", "stopped", "failed"].includes(h.st)).sort((a, b) => Number(a.live) - Number(b.live)).slice(0, 3).map((h) => nameOf(h.s.callsign)); return [at.size > 1 && `доски: ${top2(c.list.map((y) => `«${def.boards[y.t.board]?.title ?? y.t.board}»`), (n) => `ещё ${n}`)}`, may.length > 0 && `взять могут ${may.join(", ")}`].filter(Boolean).join(" · "); }
    case "silent": return `у кого: ${top2(c.list.flatMap((y) => nameOf(y.t.holder) || []), (n) => `ещё у ${n}`)}`;
    case "ticket": case "hour": return [x!.t.holder && `ведёт ${nameOf(x!.t.holder)}`, x!.fate === "wait" ? `само ${x!.t.waits?.length ? s.why(x!) : `ждёт до ${dueWord(x!.t.term!.at, s.now)}: ${x!.t.term!.or}`}` : x!.fate === "stuck" ? s.why(x!) : ""].filter(Boolean).join(" · ");
  }
}
/** Где видно, чем причина держит: сам тикет, машина, список стоящих. */
const causeTo = (c: Cause, home: string) => (c.x ? ticketPath(c.x.t.id) : c.hold === "off" ? `/machine/${c.machine}` : `${home}/boards?p=${c.hot && !c.list[0].down ? "stuck" : "wait"}`);
/** Слово о проекте ведёт к ответу на «почему»: идёт — кто и над чем, стоит — что держит, сделано — что именно. */
export const wordTo = (s: Shop, { tone }: Verdict, home: string) => (tone === "go" ? `${home}/people` : tone === "ok" ? `${home}/boards?p=done` : s.causes[0] ? causeTo(s.causes[0], home) : `${home}/boards${s.you.length ? `?b=${HUMAN}` : ""}`);
const whenOf = (c: Cause, now: number) => (c.at !== undefined ? dueWord(c.at, now) : c.since !== undefined ? lasts(c.since, now) : "");
/** Что держит работу: главное — предложением, с тем, кто сдвинет; следующие — строкой. */
export function Holds({ s, home, hands, def, paused }: { s: Shop; home: string; hands: Hand[]; def: WorkshopDef; paused?: WsPause }) {
  const [c, ...more] = s.causes.slice(0, 3), whose = useFleet((f) => { const by = c?.machine ? f.machines[c.machine]?.owner : undefined; return !by || by === f.you?.person ? "ваша" : nameOf(by); });
  const to = (y: Cause) => causeTo(y, home);
  // в деле никого и держат одни вопросы человеку: «Ничего не стоит» рядом со словом «стоит» у имени проекта было бы неправдой
  const asked = c || hands.some((h) => h.live) ? [] : s.open.filter((x) => x.root?.fate === "you"), asks = new Set(asked.map((x) => x.root)).size;
  const line = (y: Cause) => (y.x ? `ждут «${nameParts(y.x.t.title)[0]}»` : HOLD_LINE[y.hold] ?? downWord(y));
  return (
    <section className="ps hold" aria-label="Стоит">
      {!c ? asks ? <h2><Link to={`${home}/boards?b=${HUMAN}`}><b>{asks}</b> {plural(asks, "вопрос вам держит", "вопроса вам держат", "вопросов вам держат")} {count(asked.length, "тикет", "тикета", "тикетов")}</Link></h2> : <h2><b className="ok">Ничего</b> не стоит</h2> : <h2 className={c.hot ? "hot" : undefined}><Link to={to(c)}><b className={c.hot ? "hot" : undefined}>{c.n}</b> {sayHold(c)}</Link>{(!c.x || c.at !== undefined) && <small className={c.x && "only-short"}>{c.x && "до "}{whenOf(c, s.now)}</small>}</h2>}
      {c && <div className="ps-why">
        <Link to={to(c)} className="ps-hold top" data-ticket={c.x?.t.id}>{c.x && c.hold === "hour" && <><span className="clamp2">{nameParts(c.x.t.title)[0]}</span><span className="ps-hold-when">{whenOf(c, s.now)}</span></>}<small className="clamp2">{sayWho(c, s, hands, def, whose, paused)}</small></Link>
        {more.map((y) => <Link key={y.key} to={to(y)} className={`ps-hold${y.hot ? " hot" : ""}`} data-ticket={y.x?.t.id}><b><i>ещё</i> {y.n}</b><span className="trunc">{line(y)}</span><span className="ps-hold-when">{whenOf(y, s.now)}</span></Link>)}
      </div>}
    </section>
  );
}
const HOLD_LINE: Partial<Record<Cause["hold"], string>> = { free: "никто не берёт", silent: "взяли и молчат" };

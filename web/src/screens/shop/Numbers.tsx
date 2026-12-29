// «Числа»: плохие — первыми и крупно: значение против цели, куда идёт и кто этим занят. Числа в цели — ниже и мельче: их только пробегают глазами.
import { type BookNumber, goalOf, termMs, type WorkshopDef } from "@sb/protocol";
import { IconX } from "@tabler/icons-react";
import { useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router";
import { back, day, duration, lasts, num, plural } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import type { Shop } from "./model.ts";
import { goalWord, type Points, quiet, Sign, Spark, valueWord } from "./Spark.tsx";
import { dueWord, nameOf } from "./words.ts";

/** Во сколько раз значение хуже цели: у «≤» и «=» — значение к порогу, у «≥» — порог к значению. */
const worse = (n: BookNumber) => { const { sign, at: g } = goalOf(n.goal), v = n.value!; return sign === "≥" || sign === ">" ? (g + 1) / (Math.max(0, v) + 1) : (Math.abs(v) + 1) / (Math.abs(g) + 1); };
/** Куда идёт: стало ближе к цели или дальше — по началу и концу отрезка; последний снимок с этим спорит — слова нет. */
const trend = (n: BookNumber, p: Array<[number, number]> = []) => { if (p.length < 4) return ""; const k = Math.max(1, Math.floor(p.length / 4)), avg = (l: Array<[number, number]>) => l.reduce((a, x) => a + x[1], 0) / l.length, a = avg(p.slice(0, k)), b = avg(p.slice(-k)), closer = (v: number) => (/[≥>]/.test(n.goal) ? v > a : v < a), better = closer(b); return Math.abs(b - a) < Math.abs(a) * 0.05 + 1e-9 || closer(p.at(-1)![1]) !== better ? "" : better ? "лучше" : "хуже"; };
/** Цель «не меньше нуля» у счёта выполнена всегда: числом её не повторяют. */
const empty = (n: BookNumber) => { const { sign, at } = goalOf(n.goal); return (sign === "≥" || sign === ">") && at === 0; };

/** Тикет числа ждёт сам — меры, часа, другого тикета: «никто не взял» о нём было бы неправдой. */
const waiting = (n: BookNumber, s: Shop) => { const x = n.holder ? undefined : s.items.get(n.ticket ?? ""); return x?.fate === "wait" && !x.down ? x : undefined; };
/** Что с плохим числом делают: тикет и кто его ведёт. */
function Fix({ n, s }: { n: BookNumber; s: Shop }) {
  const x = n.ticket ? s.items.get(n.ticket) : undefined, wait = waiting(n, s);
  if (!n.ticket) return <span className="nm-fix none">тикета нет</span>;
  return <Link className={`nm-fix ${x?.fate ?? ""}`} to={ticketPath(n.ticket)} data-ticket={n.ticket}><i className={`tmk ${x?.fate ?? "wait"}`} />{n.holder ? `ведёт ${nameOf(n.holder, s.me)}` : wait ? <span className="trunc">тикет {wait.t.waits?.length ? s.why(wait) : `ждёт до ${dueWord(wait.at ?? wait.t.term!.at, s.now)}`}</span> : x?.since ? `тикет есть, никто не берёт ${lasts(x.since, s.now)}` : "тикет есть, никто не взял"}</Link>;
}
const Value = ({ n, now }: { n: BookNumber; now: number }) => { const old = quiet(n, now); return <><b className={old ? "past" : undefined}>{n.value === undefined ? "—" : valueWord(n)}{!old && <Sign n={n} />}</b><span>цель {goalWord(n)}{old && n.at ? ` · снято ${day(n.at)}` : ""}</span></>; };
function Bad({ n, points, s, now }: { n: BookNumber; points: Points; s: Shop; now: number }) {
  const t = trend(n, points[n.name]);
  return (
    <article className={`nm-card${n.out && !quiet(n, now) ? " out" : ""}`} data-number={n.name}>
      <h4 title={n.title}><Link to={`?n=${n.name}`}><span className="clamp2">{n.title}</span></Link></h4>
      <div className="nm-val"><Value n={n} now={now} />{t && <em className={t === "лучше" ? "up" : "down"}>{t}</em>}</div>
      {/* истории нет ни у одного числа — места под график тоже нет */}
      {Object.keys(points).length > 0 && <Spark n={n} points={points} w={260} h={34} />}
      {n.out && <Fix n={n} s={s} />}
    </article>
  );
}
/** Одно число целиком: как менялось, чем и как часто мерят, чьё оно, кого будит и что о нём заведено. */
function One({ n, points, now, s, def }: { n: BookNumber; points: Points; now: number; s: Shop; def: WorkshopDef }) {
  const ref = useRef<HTMLElement>(null);
  // нажать могли строку на два экрана ниже: карточка приходит к глазам сама
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest" }); }, []);
  const d = def.numbers[n.name], p = points[n.name] ?? [], vs = p.map((x) => x[1]), wakes = Object.values(def.roles).filter((r) => r.wake?.numbers?.includes(n.name)).map((r) => r.title);
  return (
    <section ref={ref} className={`nm-one${n.out && !quiet(n, now) ? " out" : ""}`} aria-label={n.title}>
      <header><h3>{n.title}</h3><Link to="?" aria-label="Закрыть"><IconX size={18} /></Link></header>
      <div className="nm-val"><Value n={n} now={now} /></div>
      {p.length > 1 && <><Spark n={n} points={points} w={1100} h={120} /><div className="nm-days"><span>{day(p[0][0])}</span><span>от {num(Math.min(...vs))} до {num(Math.max(...vs))}</span><span>{day(p.at(-1)![0])}</span></div></>}
      <dl>
        <dt>хозяйка</dt><dd>{def.roles[n.owner]?.title ?? n.owner}</dd>
        <dt>мера</dt><dd>{d?.check ? "команда проекта" : d?.from ? `база ${d.from}` : "история флота"}, раз в {duration(termMs(n.every))}{n.at ? `, снято ${back(n.at, now)}` : ", снимка ещё нет"}{n.silent && <em> — последний раз не ответила: {n.silent.why}</em>}</dd>
        {(n.ticket || n.out) && <><dt>тикет</dt><dd><Fix n={n} s={s} /></dd></>}
        {wakes.length > 0 && <><dt>будит</dt><dd>{wakes.join(", ")}</dd></>}
        {n.board && <><dt>доска</dt><dd><Link to={`../boards?b=${n.board}`} relative="path">{def.boards[n.board]?.title ?? n.board}</Link></dd></>}
      </dl>
    </section>
  );
}
/** Числа строками: имя, как менялось, значение и цель — столбцы у всех одни. */
const List = ({ list, points, to = "" }: { list: BookNumber[]; points: Points; to?: string }) => <div className="nm-list">{list.map((n) => <Link key={n.name} to={`${to}?n=${n.name}`} title={n.title}><span className="trunc">{n.title}</span><Spark n={n} points={points} w={70} h={18} /><b className={n.out ? "off" : undefined}>{valueWord(n)}</b><small>{!empty(n) && goalWord(n)}</small></Link>)}</div>;

/** Числа доски на её странице: плохие первыми. */
export function Goals({ list, points, home, now }: { list: BookNumber[]; points: Points; home: string; now: number }) {
  const have = list.filter((n) => n.value !== undefined && !quiet(n, now)), bad = have.filter((n) => n.out);
  if (!have.length) return null;
  return (
    <section className="ps" aria-label="Числа">
      <h2><Link to={`${home}/numbers`}>{bad.length ? <><b className="off">{bad.length}</b> вне цели <span>из {list.length}</span></> : <><b className="ok">{list.length}</b> {plural(list.length, "число", "числа", "чисел")} в цели</>}</Link></h2>
      <List list={[...bad, ...have.filter((n) => !n.out)].slice(0, 3)} points={points} to={`${home}/numbers`} />
    </section>
  );
}

/** Сколько худших чисел стоит карточками: остальные плохие — строками, как и хорошие. */
const CARDS = 8;
export function Numbers({ numbers, points, now, s, def }: { numbers: BookNumber[]; points: Points; now: number; s: Shop; def: WorkshopDef }) {
  const [q] = useSearchParams(), one = numbers.find((n) => n.name === q.get("n"));
  if (!numbers.length) return <p className="bd-none">Чисел нет</p>;
  const main = numbers.filter((n) => n.main), rest = numbers.filter((n) => !n.main), dumb = rest.filter((n) => n.value === undefined || quiet(n, now)), live = rest.filter((n) => !dumb.includes(n)), bad = live.filter((n) => n.out).sort((a, b) => worse(b) - worse(a)), good = live.filter((n) => !n.out);
  const has = bad.filter((n) => n.ticket), busy = has.filter((n) => n.holder).length, wait = has.filter((n) => waiting(n, s)).length, idle = has.length - busy - wait, cards = [...main, ...bad].slice(0, CARDS), more = bad.filter((n) => !cards.includes(n));
  return (
    <div className="nums">
      {one && <One key={one.name} n={one} points={points} now={now} s={s} def={def} />}
      <header className="nm-head">
        <div className="nm-bar" role="img" aria-label={`вне цели ${bad.length}, в цели ${good.length}, молчат ${dumb.length}`}><i className="bad" style={{ flex: bad.length }} /><i className="good" style={{ flex: good.length }} /><i style={{ flex: dumb.length }} /></div>
        <p><span className="nm-n"><b className="off">{bad.length}</b> вне цели</span>{bad.length > 0 && <span className="nm-more">{has.length ? `тикет есть у ${has.length === bad.length ? "всех" : has.length}: ${[busy && `ведут ${busy}`, wait && `ждут ${wait}`, idle && `никто не взял ${idle}`].filter(Boolean).join(", ")}` : "тикетов нет"}{has.length > 0 && has.length < bad.length && ` · без тикета\u00a0${bad.length - has.length}`}</span>}<span className="nm-n"><b className="ok">{good.length}</b> в цели</span>{dumb.length > 0 && <span className="nm-n"><b>{dumb.length}</b> молчат</span>}</p>
      </header>
      {cards.length > 0 && <div className="nm-grid">{cards.map((n) => <Bad key={n.name} n={n} points={points} s={s} now={now} />)}</div>}
      {more.length > 0 && <section><h3>Ещё вне цели <b>{more.length}</b></h3><List list={more} points={points} /></section>}
      {good.length > 0 && <section><h3>В цели <b>{good.length}</b></h3><List list={good} points={points} /></section>}
      {dumb.length > 0 && <section><h3>Мера молчит <b>{dumb.length}</b></h3><div className="nm-list dumb">{dumb.map((n) => <Link key={n.name} to={`?n=${n.name}`} title={n.silent?.why}><span className="trunc">{n.title}</span><small>{n.value === undefined ? "снимка ещё нет" : `было ${valueWord(n)}${n.at ? `, ${back(n.at, now)}` : ""}`}</small></Link>)}</div></section>}
    </div>
  );
}

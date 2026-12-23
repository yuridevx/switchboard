// Роадмап: одна сетка на дела, доски и сессии. Слева от «сейчас» — сделанное, кусок за куском: в проде и ещё нет; справа — оставшееся по дням, раньше
// которых оно не кончится; в последнем столбце — то, у чего часа нет. Прямоугольник — тикет, цвет — что с ним; янтарное — только стоит или ждёт человека.
import { useMediaQuery } from "@mantine/hooks";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { FATE_WORD, type Fate, type Item, type Line, type Shop } from "./model.ts";
import { colOf, DAY, dueWord, nameOf, nameParts, NARROW, WIDE } from "./words.ts";

export const Mark = ({ x }: { x: Item }) => <Link to={ticketPath(x.t.id)} className={`tmk ${x.fate}${x.t.round ? " again" : ""}`} aria-label={`${x.t.title} — ${FATE_WORD[x.fate]}${x.t.round ? `, круг ${x.t.round}` : ""}`} data-ticket={x.t.id} data-root={x.t.root} />;

const RANK: Fate[] = ["you", "stuck", "held", "work", "free", "wait", "done", "cut"];
/** Тикеты одной клетки: помещаются — штуками, нет — пачками по состоянию с числом. */
export function Cell({ list, cap, to }: { list: Item[]; cap: number; to: string }) {
  if (list.length <= cap) return <>{[...list].sort((a, b) => RANK.indexOf(a.fate) - RANK.indexOf(b.fate)).map((x) => <Mark key={x.t.id} x={x} />)}</>;
  return <>{RANK.map((f) => [f, list.filter((x) => x.fate === f)] as const).filter(([, l]) => l.length).map(([f, l]) => (l.length === 1 ? <Mark key={f} x={l[0]} /> : <Link key={f} to={to} className={`tmk pack ${f}`} title={`${count(l.length, "тикет", "тикета", "тикетов")}: ${FATE_WORD[f]}`}>{l.length}</Link>))}</>;
}
/** Дни справа от «сейчас»: каждый тикет — в своём. */
export const Days = ({ list, now, near, to }: { list: Item[]; now: number; near: number; to: string }) => <>{Array.from({ length: near + 2 }, (_, i) => <span key={i} className={kind(i, near)}><Cell list={list.filter((x) => colOf(x.at, now, near) === i)} cap={i < 2 || i > near ? 3 : 2} to={to} /></span>)}</>;

/** Сколько дней столбцами на этом экране. */
export const useNear = () => (useMediaQuery("(max-width: 860px)", undefined, { getInitialValueInEffect: false }) ? NARROW : WIDE);
const kind = (i: number, near: number) => (i > near ? "rr-none" : i === near ? "rr-later" : i < 2 ? "rr-near" : "rr-day");
const dayName = (i: number, now: number, near: number): ReactNode => { const t = new Date(now + i * DAY); return i === 0 ? "сегодня" : i === 1 ? "завтра" : i === near ? "дальше" : <><i>{t.toLocaleDateString("ru-RU", { weekday: "short" })}</i><b>{t.getDate()}</b></>; };

/** Части кончились, а у дела идёт своя мера или срок: это и есть остаток. */
const ownWait = (l: Line) => !!l.deed && !l.open.length && l.deed.fate === "wait" && !!(l.deed.t.waits?.length || l.deed.t.term);
/** Сколько сделано за сутки — полосой с числом. */
const Bar = ({ n, most }: { n: number; most: number }) => (n > 0 ? <><b>{n}</b><i style={{ width: `${Math.max(3, (n / most) * 100)}%` }} /></> : null);
/** В проде: слитое — после выкладки, сделанное без кода — сразу. */
const isOut = (x: Item, prod: number) => x.t.merged === undefined || x.t.merged <= prod;

/** Открытое у доски: всё в одном состоянии — так и сказано, иначе счётом. */
const openWord = (l: Item[]) => (l.length && l.every((x) => x.fate === l[0].fate) && l[0].fate !== "wait" ? `${l.length} — ${FATE_WORD[l[0].fate]}` : `открыто ${l.length}`);

function Row({ l, s, most, home, whole, near }: { l: Line; s: Shop; near: number; /** самая длинная полоса сделанного за сутки */ most: number; home: string; /** начало имени не одно на список — делить нечего */ whole: boolean }) {
  const d = l.deed, { now, prod } = s, held = l.open.filter((x) => x.fate === "work"), rest = l.open.filter((x) => x.fate !== "work"), to = d ? ticketPath(d.t.id) : `${home}/boards?b=${l.id}`, at = d?.at;
  const own = ownWait(l) ? [d!] : [], over = d && !l.open.length && !own.length;
  const block = l.open.find((x) => x.fate === "you") ?? l.open.find((x) => x.fate === "held" || x.fate === "stuck") ?? (d?.fate === "stuck" ? d : undefined), slow = at === undefined ? block ?? l.open.find((x) => x.at === undefined) ?? own[0] : undefined;
  const out = prod === undefined ? [] : l.done.filter((x) => isOut(x, prod)), made = prod === undefined ? l.done : l.done.filter((x) => !isOut(x, prod)), fresh = (x: Item[]) => x.filter((y) => y.at! > now - DAY), [name, tail] = whole ? [l.title, ""] : nameParts(l.title);
  const lead = d ? [...new Set((l.open.some((x) => x.t.holder) ? l.open : [d]).flatMap((x) => x.t.holder ?? []))].map(nameOf) : [l.board!.owner];
  return (
    <div className={`rr${d ? "" : " flow"}${over ? " over" : ""}`} data-line={l.id}>
      <Link to={to} className={`rr-name${tail ? "" : " whole"}`} title={l.title}><b>{name}</b>{tail && <span> {tail}</span>}</Link>
      {prod !== undefined && <span className="rr-live">{d ? out.map((x) => <Mark key={x.t.id} x={x} />) : <Bar n={fresh(out).length} most={most} />}</span>}
      <span className="rr-done">{d ? made.map((x) => <Mark key={x.t.id} x={x} />) : prod === undefined ? <Bar n={fresh(made).length} most={most} /> : <Cell list={fresh(made)} cap={3} to={`${to}&p=done`} />}</span>
      <span className="rr-now"><Cell list={held} cap={3} to={to} /></span>
      <Days list={[...rest, ...own]} now={now} near={near} to={to} />
      <span className={`rr-when${slow && slow === block ? " hot" : ""}`}><span className={slow ? "clamp2" : undefined}>{!d ? openWord(l.open) : at !== undefined ? dueWord(at, now) : slow ? s.why(slow) : "готово"}</span>{(at !== undefined || !d) && lead.length > 0 && <small>{lead[0]}{lead.length > 1 && ` +${lead.length - 1}`}</small>}</span>
    </div>
  );
}

/** Шапка дней: у сетки она одна, липнет сверху. */
export const DayHead = ({ now, near, prod, made, say, when }: { now: number; near: number; prod?: number; /** есть ли столбец сделанного */ made?: boolean; say?: string; when?: string }) => (
  <div className="rr rr-head"><span className="rr-name">{say}</span>{prod !== undefined && <span className="rr-live">в проде</span>}{made && <span className="rr-done">сделано</span>}<span className="rr-now">сейчас</span>{Array.from({ length: near + 1 }, (_, i) => <span key={i} className={kind(i, near)}>{dayName(i, now, near)}</span>)}<span className="rr-none">без срока</span><span className="rr-when">{near === WIDE && when}</span></div>
);

/** Дела счётом — столько же, сколько знаков в сетке: части двух дел стоят в обеих строках; дело, у которого части кончились, а своя мера ещё идёт, — тоже остаток. */
export const sumOf = (s: Shop) => ({ done: s.deeds.reduce((n, d) => n + d.done.length, 0), left: s.deeds.reduce((n, d) => n + (d.open.length || Number(ownWait(d))), 0), last: Math.max(0, ...s.deeds.map((d) => d.deed!.at ?? 0)) });
const sum = (s: Shop) => { const { left, last } = sumOf(s); return s.deeds.length ? [count(s.deeds.length, "дело", "дела", "дел"), left && `осталось ${count(left, "часть", "части", "частей")}`, last && `не раньше ${dueWord(last, s.now)}`].filter(Boolean).join(" · ") : undefined; };

export function Road({ s, home, deedsOnly, say }: { s: Shop; home: string; /** страница одной доски: строка самой доски лишняя */ deedsOnly?: boolean; /** сказать в углу, сколько осталось: над сеткой этого нет */ say?: boolean }) {
  const near = useNear(), boards = deedsOnly ? [] : s.boards.filter((b) => b.open.length || b.done.length), most = Math.max(1, ...s.boards.map((b) => b.done.filter((x) => x.at! > s.now - DAY).length));
  const heads = [...s.deeds, ...boards].map((l) => nameParts(l.title)[0]), twice = new Set(heads.filter((h, i) => heads.indexOf(h) !== i)), total = say ? sum(s) : undefined;
  return (
    <div className={`road${s.prod === undefined ? "" : " has-live"}`} aria-label="Роадмап">
      {total && <div className="rr-sum">{total}</div>}
      <DayHead now={s.now} near={near} prod={s.prod} made say={total} when="не раньше" />
      {([["", s.deeds], ["Доски", boards]] as const).map(([word, list]) => list.length > 0 && <Fragment key={word}>{word && s.deeds.length > 0 && <div className="rr-sep">{word}</div>}{list.map((l) => <Row key={l.id} l={l} s={s} near={near} most={most} home={home} whole={twice.has(nameParts(l.title)[0])} />)}</Fragment>)}
    </div>
  );
}

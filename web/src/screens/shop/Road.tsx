// Роадмап: одна сетка на дела, доски и сессии. Слева от «сейчас» — сделанное, кусок за куском: в проде и ещё нет; справа — оставшееся по дням, раньше
// которых оно не кончится; в последнем столбце — то, у чего часа нет. Прямоугольник — тикет, цвет — что с ним; янтарное — только стоит.
import { memo, type ReactNode } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { Cell, DayHead, Days, Mark, useNear } from "./Grid.tsx";
import { FATE_WORD, type Fate, type Item, type Line, type Shop } from "./model.ts";
import { DAY, dueWord, nameOf, nameParts } from "./words.ts";

/** Части кончились, а у дела идёт своя мера или срок: это и есть остаток. */
const ownWait = (l: Line) => !!l.deed && !l.open.length && l.deed.fate === "wait" && !!(l.deed.t.waits?.length || l.deed.t.term);
/** Сколько сделано за сутки — полосой с числом. */
const Bar = ({ n, most, to }: { n: number; most: number; to: string }) => (n > 0 ? <Link to={to} className="rr-bar" title={`Сделано за сутки: ${n}`}><b>{n}</b><i style={{ width: `${Math.max(3, (n / most) * 100)}%` }} /></Link> : null);
/** В проде: слитое — после выкладки, сделанное без кода — сразу. */
const isOut = (x: Item, prod: number) => x.t.merged === undefined || x.t.merged <= prod;

/** Открытое у доски: всё в одном состоянии — так и сказано, иначе счётом; у всего проекта — и сколько стоит: число в янтарной клетке без слова не прочли. */
const openWord = (l: Item[], whole?: boolean) => { const stuck = whole ? l.filter((x) => x.fate === "stuck").length : 0; return !l.length ? "" : l.every((x) => x.fate === l[0].fate) && l[0].fate !== "wait" ? `${l.length} — ${FATE_WORD[l[0].fate]}` : `открыто ${l.length}${stuck ? ` · стоит ${stuck}` : ""}`; };

export function Row({ l, s, most, home, whole, near, to: link, area, is, aim }: { l: Line; s: Shop; near: number; /** у строки свой экран: туда ведёт её имя */ to?: string; /** строка карты — область: пачки ведут к её тикетам */ area?: string; /** что под этим именем есть */ is?: ReactNode; /** куда область идёт; не сказано — пусто */ aim?: string; /** самая длинная полоса сделанного за сутки */ most: number; home: string; /** начало имени не одно на список — делить нечего */ whole: boolean }) {
  const d = l.deed, { now, prod } = s, held = l.open.filter((x) => x.fate === "work"), rest = l.open.filter((x) => x.fate !== "work"), pick = (f?: Fate, col?: string) => { const q = new URLSearchParams({ ...(l.board && { b: l.id }), ...(area && { a: area }), ...(f && { p: f }), ...(col && { d: col }) }).toString(); return `${home}/boards${q && `?${q}`}`; }, to = link ?? (d ? ticketPath(d.t.id) : pick()), pack = d ? to : pick, at = d?.at;
  const own = ownWait(l) ? [d!] : [], over = d && !l.open.length && !own.length;
  const block = l.open.find((x) => x.fate === "stuck") ?? (d?.fate === "stuck" ? d : undefined), slow = at === undefined ? block ?? l.open.find((x) => x.at === undefined) ?? own[0] : undefined;
  const out = prod === undefined ? [] : l.done.filter((x) => isOut(x, prod)), made = prod === undefined ? l.done : l.done.filter((x) => !isOut(x, prod)), fresh = (x: Item[]) => x.filter((y) => y.at! > now - DAY), [name, tail] = whole ? [l.title, ""] : nameParts(l.title);
  // у области справа — над чем в ней работают: тикет, за которым ждёт больше других, а при равных — свежий
  const doing = aim === undefined ? undefined : [...held].sort((a, b) => (b.t.behind ?? 0) - (a.t.behind ?? 0) || b.t.moved - a.t.moved)[0];
  const lead = d ? [...new Set((l.open.some((x) => x.t.holder) ? l.open : [d]).flatMap((x) => x.t.holder ?? []))].map(nameOf) : l.board ? [l.board.owner] : [];
  return (
    <div className={`rr${d ? "" : " flow"}${over ? " over" : ""}`} data-line={l.id}>
      <Link to={to} className={`rr-name${tail ? "" : " whole"}${aim === undefined ? "" : " rr-area"}`} title={l.title}><b>{name}</b>{tail && <span> {tail}</span>}{is}{aim && <span className="rr-aim">{aim}</span>}</Link>
      {prod !== undefined && <span className="rr-live">{d ? out.map((x) => <Mark key={x.t.id} x={x} />) : <Bar n={fresh(out).length} most={most} to={pick("done")} />}</span>}
      <span className="rr-done">{d ? made.map((x) => <Mark key={x.t.id} x={x} />) : prod === undefined ? <Bar n={fresh(made).length} most={most} to={pick("done")} /> : <Cell list={fresh(made)} cap={3} to={pack} />}</span>
      <span className="rr-now"><Cell list={held} cap={3} to={pack} /></span>
      <Days list={[...rest, ...own]} now={now} near={near} to={pack} />
      {aim !== undefined ? <span className="rr-to">{doing && <Link to={ticketPath(doing.t.id)} className="clamp2" data-ticket={doing.t.id}><i className="tmk work" />{doing.t.title}</Link>}</span> : <span className={`rr-when${slow && slow === block ? " hot" : ""}`}><span className={slow ? "clamp2" : undefined}>{!d ? openWord(l.open, !l.board) : at !== undefined ? dueWord(at, now) : slow ? s.why(slow) : "готово"}</span>{(at !== undefined || !d) && lead.length > 0 && <small>{lead[0]}{lead.length > 1 && ` +${lead.length - 1}`}</small>}</span>}
    </div>
  );
}

/** Дела счётом — столько же, сколько знаков в сетке: части двух дел стоят в обеих строках; дело, у которого части кончились, а своя мера ещё идёт, — тоже остаток. */
export const sumOf = (s: Shop) => ({ done: s.deeds.reduce((n, d) => n + d.done.length, 0), left: s.deeds.reduce((n, d) => n + (d.open.length || Number(ownWait(d))), 0), last: Math.max(0, ...s.deeds.map((d) => d.deed!.at ?? 0)) });
export function Sum({ s, short }: { s: Shop; /** без последнего часа */ short?: boolean }) { const { left, last } = sumOf(s); return <><b>{count(s.deeds.length, "дело", "дела", "дел")}</b>{left > 0 && ` · осталось ${count(left, "часть", "части", "частей")}`}{last > 0 && !short && ` · не раньше ${dueWord(last, s.now)}`}</>; }

/** Первой строкой — весь проект: что в руках сейчас, видно сразу, хотя в дела входит не вся работа. Под ним дела, за ними доски. */
export const Road = memo(function Road({ s, home, deedsOnly }: { s: Shop; home: string; /** страница одной доски: строка самой доски лишняя */ deedsOnly?: boolean }) {
  const near = useNear(), boards = deedsOnly ? [] : s.boards.filter((b) => b.open.length || b.done.length), heads = [...s.deeds, ...boards].map((l) => nameParts(l.title)[0]), twice = new Set(heads.filter((h, i) => heads.indexOf(h) !== i));
  const all: Line[] = s.deeds.length && boards.length ? [{ id: "all", title: "Весь проект", done: boards.flatMap((b) => b.done), open: s.open.filter((x) => x.fate !== "you") }] : [], most = Math.max(1, ...[...all, ...boards].map((b) => b.done.filter((x) => x.at! > s.now - DAY).length));
  const rows = (list: Line[]) => list.map((l) => <Row key={l.id} l={l} s={s} near={near} most={most} home={home} whole={twice.has(nameParts(l.title)[0])} />);
  return (
    <div className={`road${s.prod === undefined ? "" : " has-live"}`} aria-label="Роадмап">
      <DayHead now={s.now} near={near} prod={s.prod} made say={deedsOnly && <Sum s={s} />} when="не раньше" />
      {rows(all)}
      {s.deeds.length > 0 && <>{!deedsOnly && <div className="rr-sep"><Sum s={s} /></div>}{rows(s.deeds)}</>}
      {boards.length > 0 && <>{s.deeds.length > 0 && <div className="rr-sep"><b>Доски</b></div>}{rows(boards)}</>}
    </div>
  );
});

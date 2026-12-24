// Роадмап: одна сетка на дела, доски и сессии. Слева от «сейчас» — сделанное, кусок за куском: в проде и ещё нет; справа — оставшееся по дням, раньше
// которых оно не кончится; в последнем столбце — то, у чего часа нет. Прямоугольник — тикет, цвет — что с ним; янтарное — только стоит.
import { memo, type ReactNode } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { Cell, DayHead, Days, Mark, useNear } from "./Grid.tsx";
import { FATE_WORD, type Fate, isOut, type Item, type Line, type Shop } from "./model.ts";
import { afterWord, DAY, dueWord, nameOf, nameParts, NARROW } from "./words.ts";

/** Части кончились, а у дела идёт своя мера или срок: это и есть остаток. */
export const ownWait = (l: Line) => !!l.deed && !l.open.length && l.deed.fate === "wait" && !!(l.deed.t.waits?.length || l.deed.t.term);
/** Сколько за сутки — полосой с числом. */
const Bar = ({ n, most, to, what }: { n: number; most: number; to: string; what: string }) => (n > 0 ? <Link to={to} className="rr-bar" title={`${what} за сутки: ${n}`}><b>{n}</b><i style={{ width: `${Math.max(3, (n / most) * 100)}%` }} /></Link> : null);

/** Открытое у доски: всё в одном состоянии — так и сказано, иначе счётом; у всего проекта — и сколько стоит: число в янтарной клетке без слова не прочли. */
const openWord = (l: Item[], whole?: boolean) => { const stuck = whole ? l.filter((x) => x.fate === "stuck").length : 0; return !l.length ? "" : l.every((x) => x.fate === l[0].fate) && l[0].fate !== "wait" ? `${l.length} — ${FATE_WORD[l[0].fate]}` : `открыто ${l.length}${stuck ? ` · стоит ${stuck}` : ""}`; };

export function Row({ l, s, most, home, whole, near = NARROW, to: link, area, is, aim, what }: { l: Line; s: Shop; /** сколько дней столбцами; у карты дней нет */ near?: number; /** у строки свой экран: туда ведёт её имя */ to?: string; /** строка карты — область: пачки ведут к её тикетам */ area?: string; /** что под этим именем есть */ is?: ReactNode; /** строка карты: куда область идёт, не сказано — пусто; последнего столбца нет, рядом стоят дела */ aim?: string; /** что это за область — пока о направлении не сказано */ what?: string; /** самая длинная полоса сделанного за сутки */ most: number; home: string; /** начало имени не одно на список — делить нечего */ whole: boolean }) {
  const d = l.deed, { now, prod } = s, held = l.open.filter((x) => x.fate === "work"), rest = l.open.filter((x) => x.fate !== "work"), pick = (f?: Fate, col?: string) => { const q = new URLSearchParams({ ...(l.board && { b: l.id }), ...(area && { a: area }), ...(f && { p: f }), ...(col && { d: col }) }).toString(); return `${home}/boards${q && `?${q}`}`; }, to = link ?? (d ? ticketPath(d.t.id) : pick()), pack = d ? to : pick, at = d?.at;
  const own = ownWait(l) ? [d!] : [], over = d && !l.open.length && !own.length;
  const block = l.open.find((x) => x.fate === "stuck") ?? (d?.fate === "stuck" ? d : undefined), slow = at === undefined ? block ?? l.open.find((x) => x.at === undefined || x.fate === "you") ?? own[0] ?? (over ? undefined : d) : undefined;
  const out = prod === undefined ? [] : l.done.filter((x) => isOut(x, s)), made = prod === undefined ? l.done : l.done.filter((x) => !isOut(x, s)), fresh = (x: Item[]) => x.filter((y) => y.at! > now - DAY), [name, tail] = whole ? [l.title, ""] : nameParts(l.title);
  const lead = d ? [...new Set((l.open.some((x) => x.t.holder) ? l.open : [d]).flatMap((x) => x.t.holder ?? []))].map(nameOf) : l.board ? [l.board.owner] : [];
  return (
    <div className={`rr${d ? "" : " flow"}${over ? " over" : ""}`} data-line={l.id}>
      <Link to={to} className={`rr-name${tail ? "" : " whole"}${aim === undefined ? "" : " rr-area"}`} title={l.title}><b>{name}</b>{tail && <span> {tail}</span>}{is}{aim ? <span className="rr-aim">{aim}</span> : what && <span className="rr-what">{what}</span>}</Link>
      {prod !== undefined && <span className="rr-live">{d ? out.map((x) => <Mark key={x.t.id} x={x} />) : <Bar n={fresh(out).length} most={most} to={pick("done", "live")} what="В проде" />}</span>}
      <span className="rr-done">{d ? made.map((x) => <Mark key={x.t.id} x={x} />) : prod === undefined ? <Bar n={fresh(made).length} most={most} to={pick("done")} what="Сделано" /> : <Cell list={fresh(made)} cap={aim === undefined ? 3 : 0} to={() => pick("done", "made")} />}</span>
      <span className="rr-now"><Cell list={held} cap={aim === undefined ? 3 : 0} to={pack} /></span>
      {/* карта — чего с работой ждать, а не когда: час тикета — это когда его проверят, и «завтра 20» читали как двадцать готовых */}
      {aim === undefined ? <Days list={[...rest, ...own]} now={now} near={near} to={pack} /> : <><span className="rr-later"><Cell list={rest.filter((x) => x.fate !== "free")} cap={0} to={pack} /></span><span className="rr-none"><Cell list={rest.filter((x) => x.fate === "free")} cap={0} to={pack} /></span></>}
      {aim === undefined && <span className={`rr-when${slow && slow === block ? " hot" : ""}`}><span className={slow ? "clamp2" : undefined}>{!d ? openWord(l.open, !l.board) : at !== undefined ? (near === NARROW ? afterWord : dueWord)(at, now) : slow ? s.why(slow) : "ждёт итога"}</span>{(at !== undefined || !d) && lead.length > 0 && <small>{lead[0]}{lead.length > 1 && ` +${lead.length - 1}`}</small>}</span>}
    </div>
  );
}

/** Дела счётом — столько же, сколько знаков в сетке: части двух дел стоят в обеих строках; дело, у которого части кончились, а своя мера ещё идёт, — тоже остаток. */
export function Sum({ s, short }: { s: Shop; /** без последнего часа */ short?: boolean }) { const left = s.deeds.reduce((n, d) => n + (d.open.length || Number(ownWait(d))), 0), last = Math.max(0, ...s.deeds.map((d) => d.deed!.at ?? 0)); return <><b>{count(s.deeds.length, "дело", "дела", "дел")}</b>{left > 0 && ` · осталось ${count(left, "часть", "части", "частей")}`}{last > 0 && !short && ` · не раньше ${dueWord(last, s.now)}`}</>; }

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

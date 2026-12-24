// Роадмап: одна сетка на дела и доски. Слева от «сейчас» — сделанное, кусок за куском: в проде и ещё нет; справа — что ждёт и чего никто не взял, а в конце
// строки — что осталось и чего ждут. Прямоугольник — тикет, цвет — что с ним; янтарное — только стоит.
import { memo, type ReactNode } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { Cell, Head, Mark, Rest } from "./Grid.tsx";
import { FATE_WORD, type Fate, isOut, type Item, type Line, type Shop } from "./model.ts";
import { checkWord, DAY, dueWord, HOUR, nameOf, nameParts } from "./words.ts";

/** Части кончились, а у дела идёт своя мера или срок: это и есть остаток. */
export const ownWait = (l: Line) => !!l.deed && !l.open.length && l.deed.fate === "wait" && !!(l.deed.t.waits?.length || l.deed.t.term);
/** Сколько за сутки — полосой с числом. */
const Bar = ({ n, most, to, what }: { n: number; most: number; to: string; what: string }) => (n > 0 ? <Link to={to} className="rr-bar" title={`${what} за сутки: ${n}`}><b>{n}</b><i style={{ width: `${Math.max(3, (n / most) * 100)}%` }} /></Link> : null);

/** Открытое у доски: всё в одном состоянии — так и сказано, иначе счётом; у всего проекта — и сколько стоит: число в янтарной клетке без слова не прочли. */
const openWord = (l: Item[], whole?: boolean) => { const stuck = whole ? l.filter((x) => x.fate === "stuck").length : 0; return !l.length ? "" : l.every((x) => x.fate === l[0].fate) && l[0].fate !== "wait" ? `${l.length} — ${FATE_WORD[l[0].fate]}` : `открыто ${l.length}${stuck ? ` · стоит ${stuck}` : ""}`; };

export function Row({ l, s, most, home, whole, to: link, area, is, aim, what }: { l: Line; s: Shop; /** у строки свой экран: туда ведёт её имя */ to?: string; /** строка карты — область: пачки ведут к её тикетам */ area?: string; /** что под этим именем есть */ is?: ReactNode; /** строка карты: куда область идёт, не сказано — пусто; последнего столбца нет, рядом стоят дела */ aim?: string; /** что это за область — пока о направлении не сказано */ what?: string; /** самая длинная полоса сделанного за сутки */ most: number; home: string; /** начало имени не одно на список — делить нечего */ whole: boolean }) {
  const d = l.deed, { now, prod } = s, of = (work: boolean) => l.open.filter((x) => (x.fate === "work") === work), pick = (f?: Fate, col?: string) => { const q = new URLSearchParams({ ...(l.board && { b: l.id }), ...(area && { a: area }), ...(f && { p: f }), ...(col && { d: col }) }).toString(); return `${home}/boards${q && `?${q}`}`; }, to = link ?? (d ? ticketPath(d.t.id) : pick()), pack = d ? to : pick, cap = aim === undefined ? 3 : 0, fate = d && fateOf(l);
  const out = prod === undefined ? [] : l.done.filter((x) => isOut(x, s)), made = prod === undefined ? l.done : l.done.filter((x) => !isOut(x, s)), fresh = (x: Item[]) => x.filter((y) => y.at! > now - DAY), [name, tail] = whole ? [l.title, ""] : nameParts(l.title);
  const lead = d ? [...new Set((l.open.some((x) => x.t.holder) ? l.open : [d]).flatMap((x) => x.t.holder ?? []))].map(nameOf) : l.board ? [l.board.owner] : [];
  // час на строке один: рядом с обычным сроком час проверки читали бы вторым сроком
  const when = d && (usualWord(l, s) || (d.at !== undefined && checkWord(d.at, now)));
  return (
    <div className={`rr${d ? "" : " flow"}`} data-line={l.id}>
      <Link to={to} className={`rr-name${tail ? "" : " whole"}${aim === undefined ? "" : " rr-area"}`} title={l.title}><b>{name}</b>{tail && <span> {tail}</span>}{is}{aim ? <span className="rr-aim">{aim}</span> : what && <span className="rr-what">{what}</span>}</Link>
      {prod !== undefined && <span className="rr-live">{d ? out.map((x) => <Mark key={x.t.id} x={x} />) : <Bar n={fresh(out).length} most={most} to={pick("done", "live")} what="В проде" />}</span>}
      <span className="rr-done">{d ? made.map((x) => <Mark key={x.t.id} x={x} />) : prod === undefined ? <Bar n={fresh(made).length} most={most} to={pick("done")} what="Сделано" /> : <Cell list={fresh(made)} cap={cap} to={() => pick("done", "made")} />}</span>
      <span className="rr-now"><Cell list={of(true)} cap={cap} to={pack} /></span>
      <Rest list={[...of(false), ...(ownWait(l) ? [d!] : [])]} cap={cap} to={pack} />
      {aim === undefined && <span className={`rr-when${fate === "stuck" ? " hot" : ""}`}><span>{fate ? leftOf(l, s, fate) : openWord(l.open, !l.board)}</span><small>{when}{lead.length > 0 && <i>{when && " · "}{lead[0]}{lead.length > 1 && ` +${lead.length - 1}`}</i>}</small></span>}
    </div>
  );
}

/** Что с делом: работают над частью, стоит, ждёт. Готовым открытое дело не бывает: части сделаны, а итога ещё никто не подвёл. */
export const fateOf = (d: Line): Fate => (d.open.some((x) => x.fate === "work") ? "work" : [d.deed!, ...d.open].some((x) => x.fate === "stuck") ? "stuck" : "wait");
/** Что осталось и чего ждут. Дня здесь нет: «сегодня» у дела читали как «сегодня готово». */
export function leftOf(d: Line, s: Shop, fate: Fate): string {
  const say = (word: string, l: Item[], q = "") => `${word}${q && "«"}${nameParts(l[0].t.title)[0]}${q && "»"}${l.length > 1 ? ` и ещё ${l.length - 1}` : ""}`, of = (f: Fate) => d.open.filter((x) => x.fate === f), you = of("you");
  if (fate === "work") return say("в работе: ", of("work"));
  if (fate === "stuck") return `стоит: ${s.why([...d.open, d.deed!].find((x) => x.fate === "stuck")!)}`;
  if (!d.open.length) return ownWait(d) ? "осталось: проверить итог" : "ждёт итога";
  if (you.length === d.open.length) return say("ждёт вас: ", you);
  // держит чужой тикет — он и назван: у пяти дел сразу это бывает одна выкладка
  const held = heldBy(d);
  return held.length ? say("ждёт ", held, "«") : say("осталось: ", d.open);
}
/** Чужие тикеты, без которых не двинется ни одна из оставшихся частей. */
function heldBy(d: Line): Item[] {
  const own = new Set(d.open.map((x) => x.t.id)), held = d.open.flatMap((x) => (x.root && !own.has(x.root.t.id) ? x.root : []));
  return d.open.every((x) => x.root) ? [...new Set(held)] : [];
}
/** Когда такие дела обычно кончаются — по истории проекта, с часа, когда осталось столько частей. Известно, что раньше дело не кончится, — считается от того часа, а не от нынешнего.
 *  Стоит за чужим тикетом — конец у того, и здесь ничего. */
export function usualWord(d: Line, s: Shop): string {
  if (!s.usual || heldBy(d).length) return "";
  // вверх до целого часа: минуты обещали бы точность, которой у оценки нет
  const at = Math.ceil((Math.max(...(d.deed!.t.pieces?.all ?? []).flatMap((p) => { const x = s.items.get(p); return x?.t.state === "closed" ? x.at! : []; })) + (s.usual[d.open.length] ?? NaN)) / HOUR) * HOUR;
  return !Number.isFinite(at) ? "срок — сказать рано" : at > Math.max(s.now, d.deed!.at ?? 0) ? `обычно до ${dueWord(at, s.now)}` : "дольше обычного";
}

/** Дела счётом — столько же, сколько знаков в сетке: части двух дел стоят в обеих строках; дело, у которого части кончились, а своя мера ещё идёт, — тоже остаток. */
export function Sum({ s }: { s: Shop }) { const left = s.deeds.reduce((n, d) => n + (d.open.length || Number(ownWait(d))), 0); return <><b>{count(s.deeds.length, "дело", "дела", "дел")}</b>{left > 0 && ` · осталось ${count(left, "часть", "части", "частей")}`}</>; }

/** Первой строкой — весь проект: что в руках сейчас, видно сразу, хотя в дела входит не вся работа. Под ним дела, за ними доски. */
export const Road = memo(function Road({ s, home, deedsOnly }: { s: Shop; home: string; /** страница одной доски: строка самой доски лишняя */ deedsOnly?: boolean }) {
  const boards = deedsOnly ? [] : s.boards.filter((b) => b.open.length || b.done.length), heads = [...s.deeds, ...boards].map((l) => nameParts(l.title)[0]), twice = new Set(heads.filter((h, i) => heads.indexOf(h) !== i));
  const all: Line[] = s.deeds.length && boards.length ? [{ id: "all", title: "Весь проект", done: boards.flatMap((b) => b.done), open: s.open.filter((x) => x.fate !== "you") }] : [], most = Math.max(1, ...[...all, ...boards].map((b) => b.done.filter((x) => x.at! > s.now - DAY).length));
  const rows = (list: Line[]) => list.map((l) => <Row key={l.id} l={l} s={s} most={most} home={home} whole={twice.has(nameParts(l.title)[0])} />);
  return (
    <div className={`road${s.prod === undefined ? "" : " has-live"}`} aria-label="Роадмап">
      <Head prod={s.prod} say={deedsOnly && <Sum s={s} />}><span className="rr-when" /></Head>
      {rows(all)}
      {s.deeds.length > 0 && <>{!deedsOnly && <div className="rr-sep"><Sum s={s} /></div>}{rows(s.deeds)}</>}
      {boards.length > 0 && <>{s.deeds.length > 0 && <div className="rr-sep"><b>Доски</b></div>}{rows(boards)}</>}
    </div>
  );
});

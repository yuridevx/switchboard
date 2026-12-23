// Роадмап: одна сетка на дела, доски и сессии. Слева от «сейчас» — сделанное, кусок за куском: в проде и ещё нет; справа — оставшееся по дням, раньше
// которых оно не кончится; в последнем столбце — то, у чего часа нет. Прямоугольник — тикет, цвет — что с ним; янтарное — только стоит или ждёт человека.
import { Popover } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconInfoCircle } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { FATE_WORD, type Fate, type Item, type Line, type Shop } from "./model.ts";
import { type Feat, inPlace, levelOf, type Place, trips, uses, type Whole } from "./whole.ts";
import { colOf, DAY, dueWord, nameOf, nameParts, NARROW, WIDE } from "./words.ts";

export const Mark = ({ x }: { x: Item }) => <Link to={ticketPath(x.t.id)} className={`tmk ${x.fate}${x.t.round ? " again" : ""}`} aria-label={`${x.t.title} — ${FATE_WORD[x.fate]}${x.t.round ? `, круг ${x.t.round}` : ""}`} data-ticket={x.t.id} data-root={x.t.root} />;

const RANK: Fate[] = ["you", "stuck", "held", "work", "free", "wait", "done", "cut"];
/** Тикеты одной клетки: помещаются — штуками, нет — пачками по состоянию с числом. Пачек больше, чем влезает, — последние сложены в одну: янтарная впереди всегда. */
export function Cell({ list, cap, to, packs = 3 }: { list: Item[]; cap: number; /** куда ведёт пачка: туда, где видны именно её тикеты */ to: string | ((f: Fate) => string); packs?: number }) {
  if (list.length <= cap) return <>{[...list].sort((a, b) => RANK.indexOf(a.fate) - RANK.indexOf(b.fate)).map((x) => <Mark key={x.t.id} x={x} />)}</>;
  const by = RANK.map((f) => ({ f, l: list.filter((x) => x.fate === f) })).filter((x) => x.l.length), tail = by.length > packs ? by.splice(packs - 1) : [];
  if (tail.length) by.push({ f: tail.some((x) => x.f === "wait") ? "wait" : tail[0].f, l: tail.flatMap((x) => x.l) });
  return <>{by.map(({ f, l }) => (l.length === 1 ? <Mark key={f} x={l[0]} /> : <Link key={f} to={typeof to === "string" ? to : to(f)} className={`tmk pack ${f}`} title={(tail.length && l === by.at(-1)!.l ? tail : [{ f, l }]).map((x) => `${FATE_WORD[x.f]} ${x.l.length}`).join(", ")}>{l.length}</Link>))}</>;
}
/** Дни справа от «сейчас»: каждый тикет — в своём. */
export const Days = ({ list, now, near, to }: { list: Item[]; now: number; near: number; to: string | ((f: Fate) => string) }) => <>{Array.from({ length: near + 2 }, (_, i) => <span key={i} className={kind(i, near)}><Cell list={list.filter((x) => colOf(x.at, now, near) === i)} cap={i < 2 || i > near ? 3 : 2} packs={near === WIDE && (i < 2 || i > near) ? 3 : 2} to={to} /></span>)}</>;

/** Сколько дней столбцами на этом экране. */
export const useNear = () => (useMediaQuery("(max-width: 860px)", undefined, { getInitialValueInEffect: false }) ? NARROW : WIDE);
const kind = (i: number, near: number) => (i > near ? "rr-none" : i === near ? "rr-later" : i < 2 ? "rr-near" : "rr-day");
const dayName = (i: number, now: number, near: number): ReactNode => { const t = new Date(now + i * DAY); return i === 0 ? "сегодня" : i === 1 ? "завтра" : i === near ? "дальше" : <><i>{t.toLocaleDateString("ru-RU", { weekday: "short" })}</i><b>{t.getDate()}</b></>; };

/** Части кончились, а у дела идёт своя мера или срок: это и есть остаток. */
const ownWait = (l: Line) => !!l.deed && !l.open.length && l.deed.fate === "wait" && !!(l.deed.t.waits?.length || l.deed.t.term);
/** Сколько сделано за сутки — полосой с числом. */
const Bar = ({ n, most, to }: { n: number; most: number; to: string }) => (n > 0 ? <Link to={to} className="rr-bar" title={`Сделано за сутки: ${n}`}><b>{n}</b><i style={{ width: `${Math.max(3, (n / most) * 100)}%` }} /></Link> : null);
/** Отбор «Досок», под которым лежат тикеты такого вида. */
const pickOf = (f: Fate) => (f === "held" ? "stuck" : f);
/** В проде: слитое — после выкладки, сделанное без кода — сразу. */
const isOut = (x: Item, prod: number) => x.t.merged === undefined || x.t.merged <= prod;

/** Открытое у доски: всё в одном состоянии — так и сказано, иначе счётом. */
const openWord = (l: Item[]) => (!l.length ? "" : l.every((x) => x.fate === l[0].fate) && l[0].fate !== "wait" ? `${l.length} — ${FATE_WORD[l[0].fate]}` : `открыто ${l.length}`);

function Row({ l, s, most, home, whole, near, area }: { l: Line; s: Shop; near: number; /** строка области: что в ней есть и куда она идёт */ area?: { at?: Place; feats: Feat[]; w: Whole }; /** самая длинная полоса сделанного за сутки */ most: number; home: string; /** начало имени не одно на список — делить нечего */ whole: boolean }) {
  const d = l.deed, { now, prod } = s, held = l.open.filter((x) => x.fate === "work"), rest = l.open.filter((x) => x.fate !== "work"), to = area?.at ? `${home}/at/${area.at.path}` : d ? ticketPath(d.t.id) : `${home}/boards${l.board ? `?b=${l.id}` : ""}`, pack = d ? to : (f: Fate) => `${home}/boards?${l.board ? `b=${l.id}&` : ""}p=${pickOf(f)}`, at = d?.at;
  const own = ownWait(l) ? [d!] : [], over = d && !l.open.length && !own.length;
  const block = l.open.find((x) => x.fate === "you") ?? l.open.find((x) => x.fate === "held" || x.fate === "stuck") ?? (d?.fate === "stuck" ? d : undefined), slow = at === undefined ? block ?? l.open.find((x) => x.at === undefined) ?? own[0] : undefined;
  const out = prod === undefined ? [] : l.done.filter((x) => isOut(x, prod)), made = prod === undefined ? l.done : l.done.filter((x) => !isOut(x, prod)), fresh = (x: Item[]) => x.filter((y) => y.at! > now - DAY), [name, tail] = whole ? [l.title, ""] : nameParts(l.title);
  const lead = d ? [...new Set((l.open.some((x) => x.t.holder) ? l.open : [d]).flatMap((x) => x.t.holder ?? []))].map(nameOf) : l.board ? [l.board.owner] : [];
  return (
    <div className={`rr${d ? "" : " flow"}${over ? " over" : ""}`} data-line={l.id}>
      <Link to={to} className={`rr-name${tail ? "" : " whole"}${area ? " rr-area" : ""}`} title={area ? undefined : l.title}><b>{name}</b>{tail && <span> {tail}</span>}{area && <Tiles feats={area.feats} w={area.w} />}</Link>
      {prod !== undefined && <span className="rr-live">{d ? out.map((x) => <Mark key={x.t.id} x={x} />) : <Bar n={fresh(out).length} most={most} to={`${home}/boards?${l.board ? `b=${l.id}&` : ""}p=done`} />}</span>}
      <span className="rr-done">{d ? made.map((x) => <Mark key={x.t.id} x={x} />) : prod === undefined ? <Bar n={fresh(made).length} most={most} to={`${home}/boards?${l.board ? `b=${l.id}&` : ""}p=done`} /> : <Cell list={fresh(made)} cap={3} to={pack} />}</span>
      <span className="rr-now"><Cell list={held} cap={3} to={pack} /></span>
      <Days list={[...rest, ...own]} now={now} near={near} to={pack} />
      {area?.at?.to ? <span className="rr-to"><span className="clamp2">{area.at.to}</span></span> : <span className={`rr-when${slow && slow === block ? " hot" : ""}`}><span className={slow ? "clamp2" : undefined}>{!d ? openWord(l.open) : at !== undefined ? dueWord(at, now) : slow ? s.why(slow) : "готово"}</span>{(at !== undefined || !d) && lead.length > 0 && <small>{lead[0]}{lead.length > 1 && ` +${lead.length - 1}`}</small>}</span>}
    </div>
  );
}

/** Что в области есть: фича — столбик, высота — как часто ею пользуются люди; пустой — никто, низкий — считать нечего; красный — спотыкаются. Работа над фичами — правее, цветом. */
export const Tiles = ({ feats, w }: { feats: Feat[]; w: Whole }) => <span className="fts" aria-label={count(feats.length, ...w.unit)}>{[...feats].sort((a, b) => uses(b) - uses(a) || Number(!!b.use) - Number(!!a.use)).map((f) => <i key={f.id} className={`ft ${f.use ? `l${levelOf(f)}` : "un"}${trips(f) ? " trip" : ""}`} data-feat={f.id} />)}</span>;

const LEGEND = [["l4", "пользуются каждый день"], ["l1", "редко"], ["l0", "за месяц никто"], ["un", "людям не видна: не считаем"], ["l3 trip", "спотыкаются: отказы и повторы"]] as const;
/** Что значит столбик — по нажатию на слова над ними. */
const Legend = () => (
  <Popover position="bottom-start" shadow="md" width={290}>
    <Popover.Target><button type="button" className="rr-key">чем пользуются<IconInfoCircle size={13} stroke={1.7} /></button></Popover.Target>
    <Popover.Dropdown><p className="lg-say">Столбик — одна фича</p>{LEGEND.map(([c, t]) => <span key={c} className="lg"><i className={`ft ${c}`} />{t}</span>)}</Popover.Dropdown>
  </Popover>
);

/** Роадмап по областям: слева — что есть, посередине — что делается, справа — куда идём. Порядок строк постоянный: место запоминают глазами. */
export function Areas({ s, w, home }: { s: Shop; w: Whole; home: string }) {
  const near = useNear(), lines = w.places.map((p) => ({ p, l: { id: p.path, title: p.title, ...inPlace(s, w, p.path) } as Line })), rest = { id: "rest", title: "Вне областей", ...inPlace(s, w) } as Line, all = { id: "all", title: "Весь проект", done: [...lines.flatMap((x) => x.l.done), ...rest.done], open: s.open.filter((x) => x.fate !== "you") } as Line;
  const most = Math.max(1, ...[all, rest, ...lines.map((x) => x.l)].map((b) => b.done.filter((x) => x.at! > s.now - DAY).length));
  return (
    <div className={`road areas${s.prod === undefined ? "" : " has-live"}`} aria-label="Карта проекта">
      <DayHead now={s.now} near={near} prod={s.prod} made say={<span className="rr-is"><Link to={`${home}/page/system`}>что есть</Link>{w.feats.some((f) => f.use) && <Legend />}</span>} when="направление" />
      <Row l={all} s={s} near={near} most={most} home={home} whole />
      {lines.map(({ p, l }) => <Row key={p.path} l={l} s={s} near={near} most={most} home={home} whole area={{ at: p, feats: w.feats.filter((f) => f.place === p.path), w }} />)}
      {rest.open.length > 0 && <Row l={rest} s={s} near={near} most={most} home={home} whole area={{ feats: [], w }} />}
    </div>
  );
}

/** Шапка дней: у сетки она одна, липнет сверху. */
export const DayHead = ({ now, near, prod, made, say, when }: { now: number; near: number; prod?: number; /** есть ли столбец сделанного */ made?: boolean; say?: ReactNode; when?: string }) => (
  <div className="rr rr-head"><span className="rr-name">{say}</span>{prod !== undefined && <span className="rr-live">в проде</span>}{made && <span className="rr-done">сделано</span>}<span className="rr-now">сейчас</span>{Array.from({ length: near + 1 }, (_, i) => <span key={i} className={kind(i, near)}>{dayName(i, now, near)}</span>)}<span className="rr-none">без срока</span><span className="rr-when">{near === WIDE && when}</span></div>
);

/** Дела счётом — столько же, сколько знаков в сетке: части двух дел стоят в обеих строках; дело, у которого части кончились, а своя мера ещё идёт, — тоже остаток. */
export const sumOf = (s: Shop) => ({ done: s.deeds.reduce((n, d) => n + d.done.length, 0), left: s.deeds.reduce((n, d) => n + (d.open.length || Number(ownWait(d))), 0), last: Math.max(0, ...s.deeds.map((d) => d.deed!.at ?? 0)) });
export function Sum({ s, short }: { s: Shop; /** без последнего часа */ short?: boolean }) { const { left, last } = sumOf(s); return <><b>{count(s.deeds.length, "дело", "дела", "дел")}</b>{left > 0 && ` · осталось ${count(left, "часть", "части", "частей")}`}{last > 0 && !short && ` · не раньше ${dueWord(last, s.now)}`}</>; }

/** Первой строкой — весь проект: что в руках сейчас, видно сразу, хотя в дела входит не вся работа. Под ним дела, за ними доски. */
export function Road({ s, home, deedsOnly }: { s: Shop; home: string; /** страница одной доски: строка самой доски лишняя */ deedsOnly?: boolean }) {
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
}

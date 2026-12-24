// Сетка «Проекта» — одна на карту, дела и доски: что сделано, что в руках, что ждёт и чего никто не взял. Дней в ней нет: час тикета — когда его проверят, и
// «завтра 8» читали как «завтра готово 8». Прямоугольник — тикет, цвет — что с ним.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useWide } from "../../common.tsx";
import { ticketPath } from "../../session/index.ts";
import { FATE_WORD, type Fate, type Item } from "./model.ts";

/** Куда ведёт пачка: туда, где видны именно её тикеты. Сложенная из нескольких состояний — ко всей клетке. */
export type Go = string | ((f?: Fate) => string);

export const Mark = ({ x }: { x: Item }) => <Link to={ticketPath(x.t.id)} className={`tmk ${x.fate}${x.t.round ? " again" : ""}`} aria-label={`${x.t.title} — ${FATE_WORD[x.fate]}${x.t.round ? `, круг ${x.t.round}` : ""}`} data-ticket={x.t.id} data-root={x.t.root} />;

const RANK: Fate[] = ["you", "stuck", "work", "free", "wait", "done", "cut"];
/** Тикеты одной клетки: помещаются (cap) — штуками, нет — пачками по состоянию с числом, янтарная впереди; cap 0 — всегда числом: две пустые клетки за «2» не прочли. */
export function Cell({ list, cap, to }: { list: Item[]; cap: number; to: Go }) {
  if (list.length <= cap) return <>{[...list].sort((a, b) => RANK.indexOf(a.fate) - RANK.indexOf(b.fate)).map((x) => <Mark key={x.t.id} x={x} />)}</>;
  return <>{RANK.map((f) => { const l = list.filter((x) => x.fate === f); return l.length === 1 && cap ? <Mark key={f} x={l[0]} /> : l.length > 0 && <Link key={f} data-ticket={l.length === 1 ? l[0].t.id : undefined} to={l.length === 1 ? ticketPath(l[0].t.id) : typeof to === "string" ? to : to(f)} className={`tmk pack ${f}`} title={`${FATE_WORD[f]} ${l.length}`}>{l.length}</Link>; })}</>;
}
/** Справа от «сейчас» — остальное: ждёт или стоит; чего никто не взял. */
export const Rest = ({ list, cap, to }: { list: Item[]; cap: number; to: Go }) => <><span className="rr-wait"><Cell list={list.filter((x) => x.fate !== "free")} cap={cap} to={to} /></span><span className="rr-free"><Cell list={list.filter((x) => x.fate === "free")} cap={cap} to={to} /></span></>;

/** Шапка: у сетки она одна, липнет сверху. day — сделанное считают за сутки. */
export const Head = ({ prod, day, say, children }: { prod?: number; day?: boolean; say: ReactNode; children?: ReactNode }) => {
  const per = day && <i>за сутки</i>;
  return <div className="rr rr-head"><span className="rr-name">{say}</span>{prod !== undefined && <span className="rr-live">в проде{per}</span>}<span className="rr-done">сделано{per}</span><span className="rr-now">сейчас</span><span className="rr-wait">ждут</span><span className="rr-free">не взяты</span>{children}</div>;
};

/** Сколько строк видно на компьютере и на телефоне, и что не вошло: лишняя одна — встаёт сама, «ещё 1» не бывает. */
export function useCut<T>(list: T[], wide: number, phone: number): [T[], T[]] { const cap = useWide() ? wide : phone; return list.length - cap > 1 ? [list.slice(0, cap), list.slice(cap)] : [list, []]; }

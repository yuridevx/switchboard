// Сетка «Мастерской» — одна на дела, доски и сессии: «сейчас», дни до названного часа и последний столбец — без срока. Прямоугольник — тикет, цвет — что с ним.
import { useMediaQuery } from "@mantine/hooks";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ticketPath } from "../../session/index.ts";
import { FATE_WORD, type Fate, type Item } from "./model.ts";
import { colKey, colOf, DAY, NARROW, WIDE } from "./words.ts";

/** Куда ведёт пачка: туда, где видны именно её тикеты. Сложенная из нескольких состояний — ко всей клетке. */
export type Go = string | ((f?: Fate, col?: string) => string);

export const Mark = ({ x }: { x: Item }) => <Link to={ticketPath(x.t.id)} className={`tmk ${x.fate}${x.t.round ? " again" : ""}`} aria-label={`${x.t.title} — ${FATE_WORD[x.fate]}${x.t.round ? `, круг ${x.t.round}` : ""}`} data-ticket={x.t.id} data-root={x.t.root} />;

const RANK: Fate[] = ["you", "stuck", "work", "free", "wait", "done", "cut"];
/** Тикеты одной клетки: помещаются (cap) — штуками, нет — пачками по состоянию с числом; cap 0 — всегда числом: две пустые клетки за «2» не прочли. Пачек больше, чем влезает, — последние сложены в одну: янтарная впереди всегда. */
export function Cell({ list, cap, to, packs = 3 }: { list: Item[]; cap: number; to: Go; packs?: number }) {
  if (list.length <= cap) return <>{[...list].sort((a, b) => RANK.indexOf(a.fate) - RANK.indexOf(b.fate)).map((x) => <Mark key={x.t.id} x={x} />)}</>;
  const by = RANK.map((f) => ({ f, l: list.filter((x) => x.fate === f) })).filter((x) => x.l.length), tail = by.length > packs ? by.splice(packs - 1) : [];
  if (tail.length) by.push({ f: tail.some((x) => x.f === "wait") ? "wait" : tail[0].f, l: tail.flatMap((x) => x.l) });
  const folded = (l: Item[]) => tail.length > 0 && l === by.at(-1)!.l;
  return <>{by.map(({ f, l }) => (l.length === 1 && cap ? <Mark key={f} x={l[0]} /> : <Link key={f} data-ticket={l.length === 1 ? l[0].t.id : undefined} to={l.length === 1 ? ticketPath(l[0].t.id) : typeof to === "string" ? to : to(folded(l) ? undefined : f)} className={`tmk pack ${f}`} title={(folded(l) ? tail : [{ f, l }]).map((x) => `${FATE_WORD[x.f]} ${x.l.length}`).join(", ")}>{l.length}</Link>))}</>;
}
/** Дни справа от «сейчас»: каждый тикет — в своём. */
export const Days = ({ list, now, near, to }: { list: Item[]; now: number; near: number; to: Go }) => <>{Array.from({ length: near + 2 }, (_, i) => <span key={i} className={kind(i, near)}><Cell list={list.filter((x) => colOf(x.at, now, near) === i)} cap={i < 2 || i > near ? 3 : 2} packs={near === WIDE && (i < 2 || i > near) ? 3 : 2} to={typeof to === "string" ? to : (f) => to(f, colKey(i, near))} /></span>)}</>;

/** Сколько дней столбцами на этом экране. */
/** Сколько строк видно на компьютере и на телефоне, и что не вошло: лишняя одна — встаёт сама, «ещё 1» не бывает. */
export function useCut<T>(list: T[], wide: number, phone: number): [T[], T[]] { const cap = useNear() === NARROW ? phone : wide; return list.length - cap > 1 ? [list.slice(0, cap), list.slice(cap)] : [list, []]; }
export const useNear = () => (useMediaQuery("(max-width: 860px)", undefined, { getInitialValueInEffect: false }) ? NARROW : WIDE);
const kind = (i: number, near: number) => (i > near ? "rr-none" : i === near ? "rr-later" : i < 2 ? "rr-near" : "rr-day");
const dayName = (i: number, now: number, near: number): ReactNode => { const t = new Date(now + i * DAY); return i === 0 ? "сегодня" : i === 1 ? "завтра" : i === near ? "дальше" : <><i>{t.toLocaleDateString("ru-RU", { weekday: "short" })}</i><b>{t.getDate()}</b></>; };

/** Шапка дней: у сетки она одна, липнет сверху. */
export const DayHead = ({ now, near, prod, made, say, when }: { now: number; near: number; prod?: number; /** есть ли столбец сделанного */ made?: boolean; say?: ReactNode; when?: string }) => (
  <div className="rr rr-head"><span className="rr-name">{say}</span>{prod !== undefined && <span className="rr-live">в проде</span>}{made && <span className="rr-done">сделано</span>}<span className="rr-now">сейчас</span>{Array.from({ length: near + 1 }, (_, i) => <span key={i} className={kind(i, near)}>{dayName(i, now, near)}</span>)}<span className="rr-none">без срока</span><span className="rr-when">{near === WIDE && when}</span></div>
);

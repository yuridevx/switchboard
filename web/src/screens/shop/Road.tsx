// Роадмап: одна сетка на дела и доски. Слева от «сейчас» — сделанное, кусок за куском; справа — оставшееся по дням, когда оно кончится; в последнем
// столбце — то, у чего срока нет. Прямоугольник — тикет, цвет — что с ним; янтарное — только стоит или ждёт человека.
import { useMediaQuery } from "@mantine/hooks";
import { type CSSProperties, Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { FATE_WORD, type Fate, type Item, type Line, type Shop } from "./model.ts";
import { colOf, DAY, dueWord, midnight, nameParts, NARROW, whyOf, WIDE } from "./words.ts";

export const Mark = ({ x, flag }: { x: Item; flag?: boolean }) => (
  <Link to={ticketPath(x.t.id)} className={`tmk ${x.fate}${flag ? " flag" : ""}`} aria-label={`${x.t.title} — ${FATE_WORD[x.fate]}`} data-ticket={x.t.id} data-root={x.t.root} />
);

const RANK: Fate[] = ["you", "stuck", "held", "work", "free", "wait", "done", "cut"];
/** Тикеты одной клетки: помещаются — штуками, нет — пачками по состоянию с числом. */
export function Cell({ list, cap, to }: { list: Item[]; cap: number; to: string }) {
  if (!list.length) return null;
  const by = [...list].sort((a, b) => RANK.indexOf(a.fate) - RANK.indexOf(b.fate));
  if (by.length <= cap) return <>{by.map((x) => <Mark key={x.t.id} x={x} />)}</>;
  return <>{RANK.map((f) => [f, by.filter((x) => x.fate === f)] as const).filter(([, l]) => l.length).map(([f, l]) => (l.length === 1 ? <Mark key={f} x={l[0]!} /> : <Link key={f} to={to} className={`tmk pack ${f}`} title={`${count(l.length, "тикет", "тикета", "тикетов")}: ${FATE_WORD[f]}`}>{l.length}</Link>))}</>;
}

/** Сколько дней столбцами на этом экране. */
export const useNear = () => (useMediaQuery("(max-width: 860px)", undefined, { getInitialValueInEffect: false }) ? NARROW : WIDE);
const dayName = (i: number, now: number, near: number): ReactNode => { const t = midnight(now) + i * DAY + DAY / 2; return i === 0 ? "сегодня" : i === 1 ? "завтра" : i === near ? "дальше" : <><i>{new Date(t).toLocaleDateString("ru-RU", { weekday: "short" })}</i><b>{new Date(t).getDate()}</b></>; };
export const kind = (i: number, near: number) => (i > near ? "rr-none" : i === near ? "rr-later" : i < 2 ? "rr-near" : "rr-day");

function Row({ l, now, most, home, whole, near }: { l: Line; now: number; near: number; /** самая длинная полоса сделанного за сутки */ most: number; home: string; /** начало имени не одно на список — делить нечего */ whole: boolean }) {
  const d = l.deed, held = l.open.filter((x) => x.fate === "work"), rest = l.open.filter((x) => x.fate !== "work"), to = d ? ticketPath(d.t.id) : `${home}/boards?b=${l.id}`;
  // дело ждёт собственной проверки или часа — её знак стоит флажком в свой день
  const own = d && (d.t.term || (!l.open.length && d.fate === "wait")) ? d : undefined, over = d && !l.open.length && !own;
  const block = l.open.find((x) => x.fate === "you") ?? l.open.find((x) => x.fate === "held" || x.fate === "stuck") ?? (d?.fate === "stuck" ? d : undefined);
  const slow = l.at === undefined ? block ?? l.open.find((x) => x.at === undefined) : undefined, day = l.done.filter((x) => x.at! > now - DAY).length, [name, tail] = whole ? [l.title, ""] : nameParts(l.title);
  return (
    <div className={`rr${d ? "" : " flow"}${over ? " over" : ""}`} data-line={l.id}>
      <Link to={to} className="rr-name" title={l.title}><b>{name}</b>{tail && <span> {tail}</span>}</Link>
      <span className="rr-done" style={{ "--n": l.done.length } as CSSProperties}>{d ? l.done.map((x) => <Mark key={x.t.id} x={x} />) : day > 0 && <><b>{day}</b><i style={{ width: `${Math.max(3, (day / most) * 100)}px` }} /></>}</span>
      <span className="rr-now"><Cell list={held} cap={3} to={to} /></span>
      {Array.from({ length: near + 2 }, (_, i) => <span key={i} className={kind(i, near)}><Cell list={rest.filter((x) => colOf(x.at, now, near) === i)} cap={i < 2 || i > near ? 3 : 2} to={to} />{own && colOf(own.at, now, near) === i && <Mark x={own} flag />}</span>)}
      <span className={`rr-when${slow === block && block ? " hot" : ""}`}>{!d ? `открыто ${l.open.length}` : l.at !== undefined ? dueWord(l.at, now) : slow ? whyOf(slow, now) : "готово"}</span>
    </div>
  );
}

/** Шапка дней: у сетки она одна, липнет сверху. */
export const DayHead = ({ now, near, last }: { now: number; near: number; last?: string }) => (
  <div className="rr rr-head"><span className="rr-name" /><span className="rr-done">сделано</span><span className="rr-now">сейчас</span>{Array.from({ length: near + 1 }, (_, i) => <span key={i} className={kind(i, near)}>{dayName(i, now, near)}</span>)}<span className="rr-none">без срока</span><span className="rr-when">{last}</span></div>
);

export function Road({ s, home }: { s: Shop; home: string }) {
  const near = useNear(), boards = s.boards.filter((b) => b.open.length || b.done.length), most = Math.max(1, ...s.boards.map((b) => b.done.filter((x) => x.at! > s.now - DAY).length));
  const heads = [...s.deeds, ...boards].map((l) => nameParts(l.title)[0]), twice = new Set(heads.filter((h, i) => heads.indexOf(h) !== i));
  return (
    <div className="road" aria-label="Роадмап">
      <DayHead now={s.now} near={near} />
      {([["", s.deeds], ["Доски", boards]] as const).map(([word, list]) => list.length > 0 && <Fragment key={word}>{word && s.deeds.length > 0 && <div className="rr-sep">{word} <small>сделано за сутки</small></div>}{list.map((l) => <Row key={l.id} l={l} now={s.now} near={near} most={most} home={home} whole={twice.has(nameParts(l.title)[0])} />)}</Fragment>)}
    </div>
  );
}

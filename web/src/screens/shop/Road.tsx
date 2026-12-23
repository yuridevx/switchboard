// Роадмап: одна сетка на дела и доски. Слева от «сейчас» — сделанное, кусок за куском; справа — оставшееся по дням, когда оно кончится; в последнем
// столбце — то, у чего срока нет. Прямоугольник — тикет, цвет — что с ним; янтарное — только стоит или ждёт человека.
import { useMediaQuery } from "@mantine/hooks";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { count } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { FATE_WORD, type Fate, type Item, type Line, type Shop } from "./model.ts";
import { colOf, DAY, dueWord, midnight, nameOf, nameParts, NARROW, whyOf, WIDE } from "./words.ts";

export const Mark = ({ x }: { x: Item }) => (
  <Link to={ticketPath(x.t.id)} className={`tmk ${x.fate}`} aria-label={`${x.t.title} — ${FATE_WORD[x.fate]}`} data-ticket={x.t.id} data-root={x.t.root} />
);

const RANK: Fate[] = ["you", "stuck", "held", "work", "free", "wait", "done", "cut"];
/** Тикеты одной клетки: помещаются — штуками, нет — пачками по состоянию с числом. */
export function Cell({ list, cap, to }: { list: Item[]; cap: number; to: string }) {
  if (!list.length) return null;
  const by = [...list].sort((a, b) => RANK.indexOf(a.fate) - RANK.indexOf(b.fate));
  if (by.length <= cap) return <>{by.map((x) => <Mark key={x.t.id} x={x} />)}</>;
  return <>{RANK.map((f) => [f, by.filter((x) => x.fate === f)] as const).filter(([, l]) => l.length).map(([f, l]) => (l.length === 1 ? <Mark key={f} x={l[0]!} /> : <Link key={f} to={to} className={`tmk pack ${f}`} title={`${count(l.length, "тикет", "тикета", "тикетов")}: ${FATE_WORD[f]}`}>{l.length}</Link>))}</>;
}

/** Сколько сделано за сутки — полосой с числом. */
const Bar = ({ n, most }: { n: number; most: number }) => (n > 0 ? <><b>{n}</b><i style={{ width: `${Math.max(3, (n / most) * 100)}%` }} /></> : null);

/** Сколько дней столбцами на этом экране. */
export const useNear = () => (useMediaQuery("(max-width: 860px)", undefined, { getInitialValueInEffect: false }) ? NARROW : WIDE);
const dayName = (i: number, now: number, near: number): ReactNode => { const t = midnight(now) + i * DAY + DAY / 2; return i === 0 ? "сегодня" : i === 1 ? "завтра" : i === near ? "дальше" : <><i>{new Date(t).toLocaleDateString("ru-RU", { weekday: "short" })}</i><b>{new Date(t).getDate()}</b></>; };
export const kind = (i: number, near: number) => (i > near ? "rr-none" : i === near ? "rr-later" : i < 2 ? "rr-near" : "rr-day");

function Row({ l, now, live, most, home, whole, near }: { l: Line; now: number; live?: number; near: number; /** самая длинная полоса сделанного за сутки */ most: number; home: string; /** начало имени не одно на список — делить нечего */ whole: boolean }) {
  const d = l.deed, held = l.open.filter((x) => x.fate === "work"), rest = l.open.filter((x) => x.fate !== "work"), to = d ? ticketPath(d.t.id) : `${home}/boards?b=${l.id}`;
  // дело ждёт собственной проверки или часа — её знак стоит в свой день
  const own = d && !l.open.length && d.fate === "wait" ? d : undefined, over = d && !l.open.length && !own;
  const block = l.open.find((x) => x.fate === "you") ?? l.open.find((x) => x.fate === "held" || x.fate === "stuck") ?? (d?.fate === "stuck" ? d : undefined);
  const slow = l.at === undefined ? block ?? l.open.find((x) => x.at === undefined) ?? own : undefined, out = live === undefined ? [] : l.done.filter((x) => !x.t.merged || x.at! <= live), made = live === undefined ? l.done : l.done.filter((x) => x.t.merged && x.at! > live), fresh = (x: Item[]) => x.filter((y) => y.at! > now - DAY).length, [name, tail] = whole ? [l.title, ""] : nameParts(l.title);
  const lead = d ? [...new Set([...l.open.map((x) => x.t.holder), ...(l.open.some((x) => x.t.holder) ? [] : [d.t.holder])].filter(Boolean))] as string[] : l.board?.owner ? [l.board.owner] : [];
  return (
    <div className={`rr${d ? "" : " flow"}${over ? " over" : ""}`} data-line={l.id}>
      <Link to={to} className={`rr-name${tail ? "" : " whole"}`} title={l.title}><b>{name}</b>{tail && <span> {tail}</span>}</Link>
      {live !== undefined && <span className="rr-live">{d ? out.map((x) => <Mark key={x.t.id} x={x} />) : <Bar n={fresh(out)} most={most} />}</span>}
      <span className="rr-done">{d ? made.map((x) => <Mark key={x.t.id} x={x} />) : live === undefined ? <Bar n={fresh(made)} most={most} /> : <Cell list={made.filter((x) => x.at! > now - DAY)} cap={3} to={`${to}&p=done`} />}</span>
      <span className="rr-now"><Cell list={held} cap={3} to={to} /></span>
      {Array.from({ length: near + 2 }, (_, i) => <span key={i} className={kind(i, near)}><Cell list={rest.filter((x) => colOf(x.at, now, near) === i)} cap={i < 2 || i > near ? 3 : 2} to={to} />{own && colOf(own.at, now, near) === i && <Mark x={own} />}</span>)}
      <span className={`rr-when${slow === block && block ? " hot" : ""}`}><span className={slow ? "clamp2" : undefined}>{!d ? `открыто ${l.open.length}` : l.at !== undefined ? dueWord(l.at, now) : slow ? whyOf(slow, now) : "готово"}</span>{(l.at !== undefined || !d) && lead.length > 0 && <small>{d ? nameOf(lead[0]) : lead[0]}{lead.length > 1 && ` +${lead.length - 1}`}</small>}</span>
    </div>
  );
}

/** Шапка дней: у сетки она одна, липнет сверху. */
export const DayHead = ({ now, near, live, say }: { now: number; near: number; live?: number; say?: string }) => (
  <div className="rr rr-head"><span className="rr-name">{say}</span>{live !== undefined && <span className="rr-live">в проде</span>}<span className="rr-done">сделано</span><span className="rr-now">сейчас</span>{Array.from({ length: near + 1 }, (_, i) => <span key={i} className={kind(i, near)}>{dayName(i, now, near)}</span>)}<span className="rr-none">без срока</span><span className="rr-when">{near === WIDE && "не раньше"}</span></div>
);

/** Дела одной строкой: сколько их, сколько частей осталось и до какого дня. Часть двух дел считается один раз. */
export function sumOf(s: Shop) { const ids = (k: "done" | "open") => new Set(s.deeds.flatMap((d) => d[k].map((x) => x.t.id))).size; return { done: ids("done"), /** и дела, где части кончились, а своя мера ещё идёт */ left: ids("open") + s.deeds.filter((d) => !d.open.length && d.deed!.fate === "wait").length, last: Math.max(0, ...s.deeds.map((d) => d.at ?? 0)), none: s.deeds.filter((d) => d.at === undefined && d.open.length).length }; }
const sum = (s: Shop) => { const { left, last } = sumOf(s); return s.deeds.length ? [count(s.deeds.length, "дело", "дела", "дел"), left && `осталось ${count(left, "часть", "части", "частей")}`, last && `не раньше ${dueWord(last, s.now)}`].filter(Boolean).join(" · ") : undefined; };

export function Road({ s, home, deedsOnly, say }: { s: Shop; home: string; /** страница одной доски: строка самой доски лишняя */ deedsOnly?: boolean; /** сказать в углу, сколько осталось: над сеткой этого нет */ say?: boolean }) {
  const near = useNear(), boards = deedsOnly ? [] : s.boards.filter((b) => b.open.length || b.done.length), most = Math.max(1, ...s.boards.map((b) => b.done.filter((x) => x.at! > s.now - DAY).length));
  const heads = [...s.deeds, ...boards].map((l) => nameParts(l.title)[0]), twice = new Set(heads.filter((h, i) => heads.indexOf(h) !== i));
  return (
    <div className={`road${s.live === undefined ? "" : " has-live"}`} aria-label="Роадмап">
      {say && s.deeds.length > 0 && <div className="rr-sum">{sum(s)}</div>}
      <DayHead now={s.now} near={near} live={s.live} say={say ? sum(s) : undefined} />
      {([["", s.deeds], ["Доски", boards]] as const).map(([word, list]) => list.length > 0 && <Fragment key={word}>{word && s.deeds.length > 0 && <div className="rr-sep">{word} <small>сделано за сутки</small></div>}{list.map((l) => <Row key={l.id} l={l} now={s.now} live={s.live} near={near} most={most} home={home} whole={twice.has(nameParts(l.title)[0])} />)}</Fragment>)}
    </div>
  );
}

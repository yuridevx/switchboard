// «Доски»: на виду — что стоит и что в работе; тихое — одной строкой со счётом. Сверху — поиск по всем тикетам за всё время и отбор.
// Одна доска — страница линии: кто на ней, скорость, её числа, что её держит, дела и все тикеты.
import { boardDo, boardGet, type BookNumber, HUMAN, type OutputOf, type WorkshopDef, type WsBoard } from "@sb/protocol";
import { useDebouncedValue } from "@mantine/hooks";
import { IconArrowLeft, IconPlus, IconSearch, IconX } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { act } from "../../api.ts";
import { Failed, useCall } from "../../common.tsx";
import { daysTo, lasts } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { FATE_WORD, type Fate, isOut, type Item, type Shop, workOf } from "./model.ts";
import { Over } from "./News.tsx";
import { Goals } from "./Numbers.tsx";
import { boardOf, type Hand } from "./hands.ts";
import { Crew, Holds, Speed } from "./Pulse.tsx";
import { Road } from "./Road.tsx";
import { TicketRow } from "./Row.tsx";
import { SafeAsks } from "./Safe.tsx";
import type { Points } from "./Spark.tsx";
import { type Atlas, REST } from "./useMap.ts";
import { colWord, DAY, inCol, inView } from "./words.ts";

const RANK: Fate[] = ["you", "stuck", "work", "free", "wait", "done", "cut"];
/** Отбор: слово и что под него подходит; каждый тикет — под одним. «Стоит» — и ничьё, которое никто не берёт. */
const PICKS: Array<[string, string, Fate, (x: Item, s: Shop) => boolean]> = [
  ["stuck", "стоит", "stuck", (x) => x.fate === "stuck"], ["work", "в работе", "work", (x) => x.fate === "work"], ["free", "никто не взял", "free", (x) => x.fate === "free"],
  ["wait", "ждёт", "wait", (x) => x.fate === "wait"], ["you", "вопросы вам", "you", (x) => x.fate === "you"], ["over", "дела готовы", "done", (x, s) => s.over.some((o) => o.id === x.t.id)], ["done", "сделано за сутки", "done", (x, s) => x.fate === "done" && x.at! > s.now - DAY], ["cut", "снято", "cut", (x) => x.fate === "cut"],
];

/** Клетка, с которой пришли: у сделанного — в проде оно или ещё нет, у остального — день. */
const isMade = (col: string) => col === "live" || col === "made", inCell = (col: string, x: Item, s: Shop) => (isMade(col) ? x.fate === "done" && isOut(x, s) === (col === "live") : inCol(col, x.at, s.now));
/** Тихие тикеты доски — те, кому сейчас ничего не нужно: одной строкой, сколько и когда; нажал — списком. */
function Quiet({ list, fate, now, to }: { list: Item[]; fate: Fate; now: number; to: string }) {
  const days = ["сегодня", "завтра", "дальше", "без срока"].flatMap((w, i) => { const n = list.filter((x) => (x.at === undefined ? 3 : Math.min(2, Math.max(0, daysTo(x.at, now)))) === i).length; return n ? [`${w} ${n}`] : []; });
  return (
    <Link to={to} className="tr quiet">
      <i className={`tmk ${fate}`} />
      <span className="tr-text"><span className="tr-name">{FATE_WORD[fate]} <b>{list.length}</b></span><span className="tr-why">{fate === "free" ? `старший — ${lasts(Math.min(...list.map((x) => x.t.since)), now)}` : days.join(" · ")}</span></span>
    </Link>
  );
}

const phrases = (text: string) => text.split(/(?<=[.!?])\s+/), firstOf = (text: string) => phrases(text)[0].replace(/\.$/, "");
/** Новая задача словами человека: первая фраза — заголовок, остальное — суть. */
function Post({ text, boards, project }: { text: string; boards: WsBoard[]; project: string }) {
  const go = useNavigate(), title = firstOf(text), gist = phrases(text).slice(1).join(" ");
  const send = async (board: string) => { const r = await act(boardDo, { do: "post", project, board, title, ...(gist ? { gist } : {}) }, "Завели"); if (r) go(ticketPath(r.id)); };
  return <div className="bd-post"><span>Завести «{title}» на доску</span>{boards.map((b) => <button key={b.name} type="button" onClick={() => void send(b.name)}><IconPlus size={14} stroke={2.2} />{b.title}</button>)}</div>;
}

type Given = { s: Shop; boards: NonNullable<OutputOf<typeof boardGet>["boards"]>; def: WorkshopDef; hands: Hand[]; numbers: BookNumber[]; points: Points; home: string; project: string; /** карта проекта: с неё приходят к тикетам одной области */ map?: Atlas };
export function Boards({ s, boards, def, hands, numbers, points, home, project, map }: Given) {
  const [q, setQ] = useSearchParams(), { key } = useLocation(), go = useNavigate(), field = useRef<HTMLInputElement>(null), strip = useRef<HTMLDivElement>(null), pick = q.get("p") ?? "", board = q.get("b") ?? "", area = map ? q.get("a") ?? "" : "", col = q.get("d") ?? "", said = q.get("q") ?? "", making = q.has("new"), [text, type] = useState(said), [seen, see] = useState(said), [find] = useDebouncedValue(text.trim(), 250);
  // набранное живёт в поле, а в адрес уходит, когда рука остановилась: адрес догоняет не сразу, и поле, привязанное к нему, теряло буквы.
  // Адрес сменили мимо поля — «Назад», «Все доски», отбор — поле берёт его
  if (said !== seen) (see(said), said !== find && type(said));
  // отбор и поиск — одно из двух и оба в адресе: «Назад» из тикета возвращает к тому же списку
  const put = (key: "p" | "q" | "a" | "d", v: string) => setQ((x) => { for (const k of key === "q" ? ["p", "a", "d"] : ["new", "q"]) x.delete(k); v ? x.set(key, v) : x.delete(key); return x; }, { replace: true });
  useEffect(() => { if (find !== said) put("q", find); }, [find]); // eslint-disable-line react-hooks/exhaustive-deps -- пишет только остановившаяся рука
  // «Задача» из шапки ведёт сюда с любого раздела, и отсюда же — ещё раз
  useEffect(() => { if (making && !text) field.current!.focus(); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // на телефоне отбор — лента: выбранный — на виду, откуда бы ни пришли
  useEffect(() => { inView(strip.current, '[aria-checked="true"]'); }, [pick]);
  // чаще всего спрашивают об одном деле, и оно могло давно кончиться: ищет служба, по всем тикетам
  const on = useCall(boardGet, find ? { project, find } : null, { keep: true }), got = on.data?.boards, mine = (board ? [...s.items.values()].filter((x) => x.t.board === board) : [...s.open, ...workOf(s).filter((x) => x.t.state === "closed")]).filter((x) => (!area || (map?.at(x).area ?? REST) === area) && (!col || inCell(col, x, s))), chosen = PICKS.find(([p]) => p === pick);
  // вопросы владельцу сами его не встречают: их открывают счёт в шапке, отбор и поиск
  const open = mine.filter((x) => x.t.state !== "closed" && (x.fate !== "you" || !!board));
  const list: Item[] = find ? (got ?? []).flatMap((b) => b.tickets).filter((t) => !board || t.board === board).map((t) => s.items.get(t.id) ?? { t, fate: t.outcome === "done" ? "done" : "cut", at: t.moved }) : chosen ? mine.filter((x) => chosen[3](x, s)) : open;
  const sort = (a: Item, b: Item) => Number(!!b.t.urgent) - Number(!!a.t.urgent) || RANK.indexOf(a.fate) - RANK.indexOf(b.fate) || (a.t.state === "closed" ? b.at! - a.at! : (a.at ?? Infinity) - (b.at ?? Infinity)) || (b.t.behind ?? 0) - (a.t.behind ?? 0) || a.t.since - b.t.since;
  const roles = boards.filter((b) => b.owner !== HUMAN), one = !find && roles.find((b) => b.name === board), of = one && s.of(board), whole = !!(find || chosen || board || area || col), link = (b: string, p = "") => `?${new URLSearchParams({ b, ...(p ? { p } : {}) })}`, here = hands.filter((h) => boardOf(h, def) === board);
  const groups = [...roles, ...boards.filter((b) => b.owner === HUMAN)].map((b) => ({ b, list: list.filter((x) => x.t.board === b.name).sort(sort) })).filter((g) => g.list.length);
  /** Нашлось — открыть первое; не нашлось — на кнопку первой доски: заводит второе нажатие. Ответа на набранное ещё нет — ничего. */
  const enter = () => { if (!find || find !== text.trim() || !got || on.isPlaceholderData) return; const hit = groups[0]?.list[0]; if (hit) return void go(ticketPath(hit.t.id)); document.querySelector<HTMLElement>(".bd-post button")?.focus(); };
  return (
    <div className="bd">
      {one && of && (
        <>
          <header className="bd-one"><Link to="?" aria-label="Все доски"><IconArrowLeft size={18} stroke={2} /></Link><h2>{one.title}</h2><span>{one.about}</span></header>
          <div className="pulse"><Crew hands={here} owner={one.owner} s={of} home={home} /><Speed s={of} home={home} board={one.name} /><Goals list={numbers.filter((n) => n.owner === one.owner || n.board === board)} points={points} home={home} now={s.now} /><Holds s={of} home={home} hands={here} def={def} /></div>
          {of.deeds.length > 0 && <Road s={of} home={home} deedsOnly />}
        </>
      )}
      <div className="bd-bar">
        <label className="bd-find"><IconSearch size={16} stroke={2} /><input ref={field} value={text} onChange={(e) => type(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.preventDefault(), enter()); }} placeholder={making ? "Что сделать? Первая фраза — название" : "Найти или завести"} aria-label="Найти или завести" /></label>
        <div ref={strip} className="bd-picks" role="radiogroup" aria-label="Что с тикетом">
          {/* с клетки карты приходят к её тикетам: область и день снимаются нажатием */}
          {([["a", area && (area === REST ? "Вне областей" : map?.areas.find((x) => x.path === area)?.title ?? area)], ["d", col && colWord(col, s.now)]] as const).map(([k, w]) => w && <button key={k} type="button" className="bd-cut" aria-label={`Убрать отбор: ${w}`} onClick={() => put(k, "")}>{w}<IconX size={13} stroke={2.2} /></button>)}
          {!isMade(col) && <button type="button" role="radio" aria-checked={!chosen} onClick={() => put("p", "")}>Все<b>{open.length}</b></button>}
          {PICKS.map(([p, w, fate, fits]) => { const n = mine.filter((x) => fits(x, s)).length; return n > 0 && <button key={p} type="button" role="radio" aria-checked={pick === p} onClick={() => put("p", p)}><i className={`tmk ${fate}`} />{w}<b>{n}</b></button>; })}
        </div>
      </div>
      {board === boards.find((b) => b.owner === HUMAN)?.name && !find && <SafeAsks project={project} />}
      {/* готовые дела читают, а не разбирают по доскам: строкой с тем, чем кончилось */}
      {pick === "over" && !find ? <Over s={of || s} home={home} whole /> : groups.map(({ b, list: l }) => {
        const quiet = whole || l.length < 9 ? [] : (["free", "wait"] as const).map((f) => ({ f, list: l.filter((x) => x.fate === f && !x.t.urgent) })).filter((x) => x.list.length > 2), hidden = new Set(quiet.flatMap((x) => x.list));
        return (
          <section key={b.name} aria-label={b.title}>
            {!one && <h3 title={b.about}><Link to={link(b.name)}>{b.title}</Link><b>{l.length}</b><span className="trunc">{b.owner === HUMAN ? "" : def.roles[b.owner]?.title ?? b.owner}</span></h3>}
            {l.filter((x) => !hidden.has(x)).map((x) => <TicketRow key={x.t.id} x={x} s={s} />)}
            {quiet.map((x) => <Quiet key={x.f} list={x.list} fate={x.f} now={s.now} to={link(b.name, x.f)} />)}
          </section>
        );
      })}
      {find && on.error && <Failed error={on.error} retry={() => void on.refetch()} />}
      {!groups.length && (!find || got) && <p className="bd-none">Такого нет</p>}
      {find.length > 2 && !/^w?\d+$/.test(find) && roles.length > 0 && (making || !groups.length ? <Post text={find} boards={roles.filter((b) => !board || b.name === board)} project={project} /> : <div className="bd-post"><button type="button" onClick={() => setQ((x) => (x.set("new", ""), x), { replace: true })}><IconPlus size={14} stroke={2.2} />Завести «{firstOf(find)}»</button></div>)}
    </div>
  );
}

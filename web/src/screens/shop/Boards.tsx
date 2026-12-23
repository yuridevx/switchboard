// «Доски»: на виду — разговор: что ждёт человека, что стоит и что в работе; тихое — одной строкой со счётом. Сверху — поиск по всем тикетам за всё время и отбор.
// Одна доска — страница линии: кто на ней, скорость, её числа, что её держит, дела и все тикеты.
import { boardDo, boardGet, type BookNumber, HUMAN, type OutputOf, type WorkshopDef, type WsBoard } from "@sb/protocol";
import { useDebouncedValue } from "@mantine/hooks";
import { IconArrowLeft, IconFlagFilled, IconPlus, IconSearch } from "@tabler/icons-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { act } from "../../api.ts";
import { useCall } from "../../common.tsx";
import { StateMark, stIn } from "../../lib/state.tsx";
import { daysTo, lasts } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { FATE_WORD, type Fate, isFree, type Item, type Shop } from "./model.ts";
import { Goals } from "./Numbers.tsx";
import { boardOf, Crew, type Hand, Holds, type Points, Speed } from "./Pulse.tsx";
import { Road } from "./Road.tsx";
import { DAY, dueWord, nameOf } from "./words.ts";

const RANK: Fate[] = ["you", "stuck", "work", "held", "free", "wait", "done", "cut"];
/** Отбор: слово и что под него подходит. «Стоит» — и то, что держит ваш ответ; «никто не взял» — и то, что уже стоит ничьим. */
const PICKS: Array<[string, string, Fate, (x: Item, now: number) => boolean]> = [
  ["you", "ждёт вас", "you", (x) => x.fate === "you"], ["stuck", "стоит", "stuck", (x) => x.fate === "stuck" || x.fate === "held"], ["work", "в работе", "work", (x) => x.fate === "work"], ["free", "никто не взял", "free", isFree],
  ["wait", "ждёт", "wait", (x) => x.fate === "wait"], ["done", "сделано за сутки", "done", (x, now) => x.fate === "done" && x.at! > now - DAY], ["cut", "снято", "cut", (x) => x.fate === "cut"],
];

/** Кто ведёт: состояние его сессии знаком и имя. Никого нет — пусто. */
export function Who({ holder }: { holder?: string }) {
  const f = useFleet((x) => x), r = holder ? f.sessions[holder] : undefined;
  return <span className="who" data-session={r?.callsign}>{r && <StateMark st={stIn(f, r)} />}{holder && <span className="trunc">{nameOf(holder)}</span>}</span>;
}
export function TicketRow({ x, s }: { x: Item; s: Shop }) {
  const { t, fate, at } = x, closed = t.state === "closed", hot = fate === "stuck" || fate === "held" || !!t.round, why = fate === "work" && !t.round ? "" : fate === "you" ? (t.term ? `без ответа — ${t.term.or}` : "") : s.why(x);
  return (
    <Link to={ticketPath(t.id)} className={`tr ${fate}`} data-ticket={t.id}>
      <i className={`tmk ${fate}`} />
      <span className="tr-text"><span className="tr-name trunc">{t.urgent && <IconFlagFilled className="flagged" size={13} aria-label="срочно" />}{t.title}{!!t.count && t.count > 1 && <small> ×{t.count}</small>}</span>{why && <span className={`tr-why trunc${hot ? " hot" : ""}`}>{why}</span>}</span>
      <Who holder={t.holder} />
      <span className="tr-when">{closed ? `${lasts(at!, s.now)} назад` : <>{fate === "wait" && at !== undefined && <small>{lasts(t.since, s.now)} · </small>}{at !== undefined ? dueWord(at, s.now) : lasts(t.since, s.now)}</>}</span>
    </Link>
  );
}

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

/** Новая задача словами человека: первая фраза — заголовок, остальное — суть. */
function Post({ text, boards, project }: { text: string; boards: WsBoard[]; project: string }) {
  const go = useNavigate(), [first = "", ...rest] = text.split(/(?<=[.!?])\s+/), title = first.replace(/\.$/, ""), gist = rest.join(" ");
  const send = async (board: string) => { const r = await act(boardDo, { do: "post", project, board, title, ...(gist ? { gist } : {}) }, "Завели"); if (r) go(ticketPath(r.id)); };
  return <div className="bd-post"><span>Завести «{title}» на доску</span>{boards.map((b) => <button key={b.name} type="button" onClick={() => void send(b.name)}><IconPlus size={14} stroke={2.2} />{b.title}</button>)}</div>;
}

type Given = { s: Shop; boards: NonNullable<OutputOf<typeof boardGet>["boards"]>; def: WorkshopDef; hands: Hand[]; numbers: BookNumber[]; points: Points; home: string; project: string };
export function Boards({ s, boards, def, hands, numbers, points, home, project }: Given) {
  const [q, setQ] = useSearchParams(), pick = q.get("p") ?? "", board = q.get("b") ?? "", [text, type] = useState(""), [find] = useDebouncedValue(text.trim(), 250);
  // отбор и поиск — одно из двух: нажал отбор — поиск снят
  const put = (p: string) => (type(""), setQ((x) => { p ? x.set("p", p) : x.delete("p"); return x; }, { replace: true }));
  // чаще всего спрашивают об одном деле, и оно могло давно кончиться: ищет служба, по всем тикетам
  const got = useCall(boardGet, find ? { project, find } : null, { keep: true }).data?.boards, mine = [...s.items.values()].filter((x) => !board || x.t.board === board), chosen = PICKS.find(([p]) => p === pick);
  const list: Item[] = find ? (got ?? []).flatMap((b) => b.tickets).filter((t) => !board || t.board === board).map((t) => s.items.get(t.id) ?? { t, fate: t.outcome === "done" ? "done" : "cut", at: t.moved }) : mine.filter((x) => (chosen ? chosen[3](x, s.now) : x.t.state !== "closed"));
  const sort = (a: Item, b: Item) => Number(!!b.t.urgent) - Number(!!a.t.urgent) || RANK.indexOf(a.fate) - RANK.indexOf(b.fate) || (a.t.state === "closed" ? b.at! - a.at! : (a.at ?? Infinity) - (b.at ?? Infinity)) || (b.t.behind ?? 0) - (a.t.behind ?? 0) || a.t.since - b.t.since;
  const roles = boards.filter((b) => b.owner !== HUMAN), one = !find && roles.find((b) => b.name === board), of = one && s.of(board), whole = !!find || !!chosen || !!board, link = (b: string, p = "") => `?${new URLSearchParams({ b, ...(p ? { p } : {}) })}`, here = hands.filter((h) => boardOf(h, def) === board);
  const groups = [...boards.filter((b) => b.owner === HUMAN), ...roles].map((b) => ({ b, list: list.filter((x) => x.t.board === b.name).sort(sort) })).filter((g) => g.list.length);
  return (
    <div className="bd">
      {one && of && (
        <>
          <header className="bd-one"><Link to="?" aria-label="Все доски"><IconArrowLeft size={18} stroke={2} /></Link><h2>{one.title}</h2><span>{one.about}</span></header>
          <div className="pulse"><Crew hands={here} owner={one.owner} s={of} home={home} /><Speed s={of} /><Goals list={numbers.filter((n) => n.owner === one.owner || n.board === board)} points={points} home={home} /><Holds s={of} home={home} live={here.some((h) => h.live)} /></div>
          {of.deeds.length > 0 && <Road s={of} home={home} deedsOnly say />}
        </>
      )}
      <div className="bd-bar">
        <label className="bd-find"><IconSearch size={16} stroke={2} /><input value={text} onChange={(e) => type(e.currentTarget.value)} placeholder="Найти или завести" aria-label="Найти или завести" /></label>
        <div className="bd-picks" role="radiogroup" aria-label="Что с тикетом">
          <button type="button" role="radio" aria-checked={!chosen} onClick={() => put("")}>Все<b>{mine.filter((x) => x.t.state !== "closed").length}</b></button>
          {PICKS.map(([p, w, fate, fits]) => { const n = mine.filter((x) => fits(x, s.now)).length; return n > 0 && <button key={p} type="button" role="radio" aria-checked={pick === p} onClick={() => put(p)}><i className={`tmk ${fate}`} />{w}<b>{n}</b></button>; })}
        </div>
      </div>
      {groups.map(({ b, list: l }) => {
        const quiet = whole || l.length < 9 ? [] : (["free", "wait"] as const).map((f) => ({ f, list: l.filter((x) => x.fate === f && !x.t.urgent) })).filter((x) => x.list.length > 2), hidden = new Set(quiet.flatMap((x) => x.list));
        return (
          <section key={b.name} aria-label={b.title}>
            {!one && <h3 title={b.about}><Link to={link(b.name)}>{b.title}</Link><b>{l.length}</b><span className="trunc">{b.owner === HUMAN ? "" : def.roles[b.owner]?.title ?? b.owner}</span></h3>}
            {l.filter((x) => !hidden.has(x)).map((x) => <TicketRow key={x.t.id} x={x} s={s} />)}
            {quiet.map((x) => <Quiet key={x.f} list={x.list} fate={x.f} now={s.now} to={link(b.name, x.f)} />)}
          </section>
        );
      })}
      {!groups.length && (!find || got) && <p className="bd-none">Такого нет</p>}
      {find.length > 2 && !/^w?\d+$/.test(find) && roles.length > 0 && <Post text={find} boards={roles.filter((b) => !board || b.name === board)} project={project} />}
    </div>
  );
}

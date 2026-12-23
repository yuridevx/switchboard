// «Доски»: каждый открытый тикет — одна строка: знак, название, чего ждёт, кто ведёт. Сверху — поиск по открытым и сделанным и отбор по тому, что с тикетом.
import { boardDo, boardGet, type BookNumber, HUMAN, type OutputOf, type WorkshopDef, type WsBoard } from "@sb/protocol";
import { IconArrowLeft, IconFlagFilled, IconPlus, IconSearch } from "@tabler/icons-react";
import { type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { act } from "../../api.ts";
import { useCall } from "../../common.tsx";
import { StateMark, stIn } from "../../lib/state.tsx";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { FATE_WORD, type Fate, type Item, type Shop } from "./model.ts";
import { boardOf, Goals, type Hand, Holds, Speed, Team } from "./Pulse.tsx";
import { Road } from "./Road.tsx";
import { checkWord, colOf, DAY, dueWord, long, nameOf, NARROW } from "./words.ts";

type Pick = "" | Fate;
const PICKS: Array<[Pick, string]> = [["", "Все"], ["you", "ждёт вас"], ["stuck", "стоит"], ["work", "в работе"], ["free", "никто не взял"], ["wait", "ждёт"], ["done", "сделано за сутки"], ["cut", "снято"]];
const RANK: Fate[] = ["you", "stuck", "work", "held", "free", "wait", "done", "cut"];

/** Кто ведёт: состояние его сессии знаком и имя. Никого нет — пусто. */
export function Who({ holder }: { holder?: string }) {
  const f = useFleet((x) => x), s = holder ? f.sessions[holder] : undefined;
  if (!holder) return <span className="who" />;
  return <span className="who" data-session={s?.callsign}>{s && <StateMark st={stIn(f, s)} />}<span className="clamp1">{nameOf(holder)}</span></span>;
}
/** Чего ждёт тикет или почему стоит — словами; срок — последним, он читается по правому краю. */
export function reason(x: Item, now: number): ReactNode {
  switch (x.fate) {
    case "done": case "cut": return x.t.fact ?? "";
    case "stuck": return <span className="hot">{x.t.holder ? "молчит" : "никто не берёт"} {long(x.since!, now)}</span>;
    case "you": return <span className="hot">{x.t.term ? `идём так: ${x.t.term.or}` : ""}</span>;
    case "held": return <span className="hot">за вашим ответом</span>;
    case "free": return `никто не взял ${long(x.t.since, now)}`;
    case "work": return "";
    default: return x.t.term ? x.t.term.or : x.root ? <>за «{x.root.t.title}»</> : checkWord(x.t.waits?.[0]);
  }
}
export function TicketRow({ x, now }: { x: Item; now: number }) {
  return (
    <Link to={ticketPath(x.t.id)} className={`tr ${x.fate}`} data-ticket={x.t.id}>
      <i className={`tmk ${x.fate}`} />
      <span className="tr-text"><span className="tr-name clamp1">{x.t.urgent && <IconFlagFilled className="flagged" size={13} aria-label="срочно" />}{x.t.title}{!!x.t.count && x.t.count > 1 && <small> ×{x.t.count}</small>}</span><span className="tr-why clamp1">{reason(x, now)}</span></span>
      <Who holder={x.t.holder} />
      <span className="tr-when">{x.fate === "done" || x.fate === "cut" ? `${long(x.at!, now)} назад` : x.at !== undefined ? dueWord(x.at, now) : x.fate === "work" || x.fate === "you" ? long(x.t.since, now) : ""}</span>
    </Link>
  );
}

const DAYS = ["сегодня", "завтра", "дальше", "без срока"];
/** Тихие тикеты доски — те, кому сейчас ничего не нужно: одной строкой, сколько и когда; нажал — списком. */
function Quiet({ list, fate, now, to }: { list: Item[]; fate: Fate; now: number; to: string }) {
  const when = fate === "free" ? `старший — ${long(Math.min(...list.map((x) => x.t.since)), now)}` : DAYS.flatMap((w, i) => { const n = list.filter((x) => colOf(x.at, now, NARROW) === i).length; return n ? [`${w} ${n}`] : []; }).join(" · ");
  return (
    <Link to={to} className="tr quiet">
      <i className={`tmk ${fate}`} />
      <span className="tr-text"><span className="tr-name">{FATE_WORD[fate]} <b>{list.length}</b></span><span className="tr-why">{when}</span></span>
    </Link>
  );
}

/** Новая задача словами человека: то, чего не нашлось, заводят тут же. */
function Post({ text, boards, project, only }: { /** первая фраза — заголовок, остальное — суть */ text: string; boards: WsBoard[]; project: string; only: string }) {
  const go = useNavigate(), [title = "", ...rest] = text.split(/(?<=[.!?])\s+/), gist = rest.join(" "), list = boards.filter((b) => b.owner !== HUMAN && (!only || b.name === only));
  const send = async (board: string) => { const r = await act(boardDo, { do: "post", project, board, title: title.replace(/\.$/, ""), ...(gist ? { gist } : {}) }, "Завели"); if (r) go(ticketPath(r.id)); };
  return <div className="bd-post"><span>Завести «{title.replace(/\.$/, "")}» на доску</span>{list.map((b) => <button key={b.name} type="button" onClick={() => void send(b.name)}><IconPlus size={14} stroke={2.2} />{b.title}</button>)}</div>;
}

type Given = { s: Shop; boards: NonNullable<OutputOf<typeof boardGet>["boards"]>; def: WorkshopDef; hands: Hand[]; numbers: BookNumber[]; home: string; project: string };
export function Boards({ s, boards, def, hands, numbers, home, project }: Given) {
  const [q, setQ] = useSearchParams(), pick = (q.get("p") ?? "") as Pick, board = q.get("b") ?? "", [text, type] = useState(""), find = useDeferredValue(text.trim());
  const put = (k: string, v: string) => setQ((p) => { v ? p.set(k, v) : p.delete(k); return p; }, { replace: true });
  const over = useMemo(() => { const l = [...s.items.values()].filter((x) => !board || x.t.board === board).sort((a, b) => b.at! - a.at!); return { done: l.filter((x) => x.fate === "done" && x.at! > s.now - DAY), cut: l.filter((x) => x.fate === "cut") }; }, [s, board]);
  // «стоит» — и то, что держит ваш ответ: столько же, сколько говорит первый экран
  const fits = (x: Item, p: Pick) => !p || x.fate === p || (p === "stuck" && x.fate === "held");
  const count = (p: Pick) => (p === "done" || p === "cut" ? over[p].length : s.open.filter((x) => (!board || x.t.board === board) && fits(x, p)).length);
  // поиск идёт по всем тикетам за всё время: чаще всего спрашивают об одном деле, и оно могло давно кончиться
  const found = useCall(boardGet, find ? { project, find } : null, { keep: true }).data?.found;
  const list: Item[] = find ? (found ?? []).map((t) => s.items.get(t.id) ?? { t, fate: t.outcome === "done" ? "done" : "cut", at: t.moved }) : pick === "done" || pick === "cut" ? over[pick] : s.open.filter((x) => fits(x, pick));
  const sort = (a: Item, b: Item) => Number(!!b.t.urgent) - Number(!!a.t.urgent) || RANK.indexOf(a.fate) - RANK.indexOf(b.fate) || (a.fate === "done" || a.fate === "cut" ? b.at! - a.at! : (a.at ?? Infinity) - (b.at ?? Infinity)) || (b.t.behind ?? 0) - (a.t.behind ?? 0) || a.t.since - b.t.since;
  const groups = [...boards].sort((a, b) => Number(b.owner === HUMAN) - Number(a.owner === HUMAN)).map((b) => ({ b, list: list.filter((x) => x.t.board === b.name && (!board || board === b.name)).sort(sort) })).filter((g) => g.list.length || (!find && !pick && !board));
  const one = board && !find ? boards.find((b) => b.name === board) : undefined, of = one && s.of(board), whole = !!find || !!pick || !!board, owner = one ? def.boards[one.name]?.owner ?? "" : "";
  const link = (b: string, p = "") => `?${new URLSearchParams({ b, ...(p ? { p } : {}) })}`;
  return (
    <div className="bd">
      {one && of && one.owner !== HUMAN && (
        <>
          <header className="bd-one"><Link to="?" aria-label="Все доски"><IconArrowLeft size={18} stroke={2} /></Link><h2>{one.title}</h2><span>{one.about}</span></header>
          <div className="pulse"><Team hands={hands.filter((h) => boardOf(h, def) === board)} owner={owner} home={home} /><Speed s={of} /><Goals list={numbers.filter((n) => n.owner === owner || n.board === board)} home={home} /><Holds s={of} home={home} live={hands.some((h) => h.live && boardOf(h, def) === board)} /></div>
          {of.deeds.length > 0 && <Road s={of} home={home} deedsOnly say />}
        </>
      )}
      <div className="bd-bar">
        <label className="bd-find"><IconSearch size={16} stroke={2} /><input value={text} onChange={(e) => type(e.currentTarget.value)} placeholder="Найти или завести" aria-label="Найти или завести" /></label>
        <div className="bd-picks" role="radiogroup" aria-label="Что с тикетом">{PICKS.map(([p, w]) => { const n = count(p); return (n > 0 || !p) && <button key={p} type="button" role="radio" aria-checked={pick === p} onClick={() => put("p", p)}>{p && <i className={`tmk ${p}`} />}{w}<b>{n}</b></button>; })}</div>
      </div>
      {groups.map(({ b, list: l }) => {
        const quiet = whole || l.length < 9 ? [] : (["free", "wait"] as const).flatMap((f) => { const x = l.filter((y) => y.fate === f && !y.t.urgent); return x.length > 2 ? [{ f, list: x }] : []; }), hidden = new Set(quiet.flatMap((x) => x.list));
        return (
          <section key={b.name} aria-label={b.title}>
            {!one && <h3 title={b.about}><Link to={link(b.name)}>{b.title}</Link><b>{l.length || ""}</b><span>{b.owner === HUMAN ? "" : def.roles[b.owner]?.title ?? b.owner}</span></h3>}
            {l.filter((x) => !hidden.has(x)).slice(0, whole ? 400 : 60).map((x) => <TicketRow key={x.t.id} x={x} now={s.now} />)}
            {quiet.map((x) => <Quiet key={x.f} list={x.list} fate={x.f} now={s.now} to={link(b.name, x.f)} />)}
          </section>
        );
      })}
      {!groups.length && (!find || found) && <p className="bd-none">Такого нет</p>}
      {find.length > 2 && !/^w?\d+$/.test(find) && <Post text={find} boards={boards} project={project} only={board} />}
    </div>
  );
}

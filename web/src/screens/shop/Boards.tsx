// «Доски»: каждый открытый тикет — одна строка: знак, название, чего ждёт, кто ведёт. Сверху — поиск по открытым и сделанным и отбор по тому, что с тикетом.
import { boardGet, HUMAN, type OutputOf, type WorkshopDef } from "@sb/protocol";
import { IconSearch } from "@tabler/icons-react";
import { type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { StateMark, stIn } from "../../lib/state.tsx";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { type Fate, type Item, type Shop } from "./model.ts";
import { checkWord, DAY, dueWord, long, nameOf } from "./words.ts";

type Pick = "" | Fate;
const PICKS: Array<[Pick, string]> = [["", "Все"], ["stuck", "стоит"], ["work", "в работе"], ["free", "никто не взял"], ["wait", "ждёт своего часа"], ["you", "ждёт вас"], ["done", "сделано за сутки"]];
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
    case "done": return "";
    case "stuck": return <span className="hot">{x.t.holder ? "молчит" : "никто не берёт"} {long(x.since!, now)}</span>;
    case "you": return <span className="hot">{x.t.term ? `идём так: ${x.t.term.or}` : `ждёт вас ${long(x.t.since, now)}`}</span>;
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
      <span className="tr-text"><span className="tr-name clamp1">{x.t.title}</span><span className="tr-why clamp1">{reason(x, now)}</span></span>
      <Who holder={x.t.holder} />
      <span className="tr-when">{x.fate === "done" || x.fate === "cut" ? `${long(x.at!, now)} назад` : x.at !== undefined ? dueWord(x.at, now) : x.fate === "work" ? long(x.t.moved, now) : ""}</span>
    </Link>
  );
}

export function Boards({ s, boards, def }: { s: Shop; boards: NonNullable<OutputOf<typeof boardGet>["boards"]>; def: WorkshopDef }) {
  const [q, setQ] = useSearchParams(), pick = (q.get("p") ?? "") as Pick, board = q.get("b") ?? "", [text, type] = useState(""), find = useDeferredValue(text.trim().toLowerCase());
  const put = (k: string, v: string) => setQ((p) => { v ? p.set(k, v) : p.delete(k); return p; }, { replace: true });
  const day = useMemo(() => [...s.items.values()].filter((x) => x.fate === "done" && x.at! > s.now - DAY).sort((a, b) => b.at! - a.at!), [s]);
  const fits = (x: Item, p: Pick) => !p || x.fate === p || (p === "you" && x.fate === "held");
  const count = (p: Pick) => (p === "done" ? day.length : s.open.filter((x) => (!board || x.t.board === board) && fits(x, p)).length);
  const words = find.split(/\s+/).filter(Boolean), hit = (x: Item) => words.every((w) => x.t.title.toLowerCase().includes(w) || x.t.id.endsWith(w) || nameOf(x.t.holder).includes(w));
  // поиск идёт по всему — открытому и сделанному: чаще всего спрашивают об одном деле, и оно могло уже кончиться
  const list = find ? [...s.items.values()].filter(hit) : pick === "done" ? day : s.open.filter((x) => fits(x, pick));
  const sort = (a: Item, b: Item) => RANK.indexOf(a.fate) - RANK.indexOf(b.fate) || (a.fate === "done" || a.fate === "cut" ? b.at! - a.at! : (a.at ?? Infinity) - (b.at ?? Infinity)) || (b.t.behind ?? 0) - (a.t.behind ?? 0) || a.t.since - b.t.since;
  const groups = [...boards].sort((a, b) => Number(b.owner === HUMAN) - Number(a.owner === HUMAN)).map((b) => ({ b, list: list.filter((x) => x.t.board === b.name && (!board || board === b.name)).sort(sort) })).filter((g) => g.list.length || (!find && !pick && !board));
  return (
    <div className="bd">
      <div className="bd-bar">
        <label className="bd-find"><IconSearch size={16} stroke={2} /><input value={text} onChange={(e) => type(e.currentTarget.value)} placeholder="Найти дело или тикет" aria-label="Найти дело или тикет" /></label>
        <div className="bd-picks" role="radiogroup" aria-label="Что с тикетом">{PICKS.map(([p, w]) => { const n = count(p); return (n > 0 || !p) && <button key={p} type="button" role="radio" aria-checked={pick === p} onClick={() => put("p", p)}>{p && <i className={`tmk ${p}`} />}{w}<b>{n}</b></button>; })}</div>
        {board && <button type="button" className="bd-one" onClick={() => put("b", "")}>{def.boards[board]?.title ?? board} ✕</button>}
      </div>
      {groups.map(({ b, list: l }) => (
        <section key={b.name} aria-label={b.title}>
          <h3 title={b.about}><button type="button" onClick={() => put("b", board ? "" : b.name)}>{b.title}</button><b>{l.length || ""}</b><span>{b.owner === HUMAN ? "" : def.roles[b.owner]?.title ?? b.owner}</span></h3>
          {l.slice(0, find || board || pick ? 400 : 60).map((x) => <TicketRow key={x.t.id} x={x} now={s.now} />)}
        </section>
      ))}
      {!groups.length && <p className="bd-none">Такого нет</p>}
    </div>
  );
}

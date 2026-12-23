// Пульс — счёт всего списка одной строкой: нажатие ведёт к следующей такой сессии. Карточка — подробности строки под мышью.
import { modelName, type SessionRow, type WsRow } from "@sb/protocol";
import { IconTicket } from "@tabler/icons-react";
import { memo } from "react";
import { Link } from "react-router";
import { ago, resetWord } from "../lib/time.ts";
import { nameOfRow } from "../lib/work.ts";
import { type Hands } from "../lib/worklist.ts";
import { ticketPath } from "../session/index.ts";
import { LIT, type RowActs, saysOf, type St, ST_WORD, StateMark } from "./WorkRow.tsx";

/** Места у счётчиков постоянные, ноль — бледный: строка не прыгает, когда кто-то закончил. */
export function Pulse({ rows, st, at, tickets, on }: { rows: SessionRow[]; st: (s: SessionRow) => St; at?: string; tickets: Array<{ p: string; t: WsRow }>; on: Pick<RowActs, "open"> }) {
  const all = rows.map((s) => ({ c: s.callsign, st: st(s) }));
  return (
    <div className="pulse" role="toolbar" aria-label="Кто зовёт и работает">
      {LIT.map(({ st: k, of, word }) => {
        const mine = all.filter((x) => of.includes(x.st)), i = mine.findIndex((x) => x.c === at), next = mine[(i + 1) % (mine.length || 1)];
        return <button key={k} type="button" disabled={!mine.length} title={`${word}: ${mine.length}`} aria-label={`${word}: ${mine.length}`} onClick={() => next && on.open(next.c)}><StateMark st={k} />{mine.length}</button>;
      })}
      <Link className={tickets.length ? "" : "none"} to={tickets.length === 1 ? ticketPath(tickets[0].t.id) : `/workshop/${tickets[0]?.p ?? ""}`} title={`тикеты вам: ${tickets.length}`} aria-label={`тикеты вам: ${tickets.length}`}><IconTicket size={15} stroke={1.8} />{tickets.length}</Link>
    </div>
  );
}

/** Карточка строки: полное имя, состояние словами, фраза «сейчас» с возрастом, путь, тикеты, модель и позывной. */
export const Peek = memo(function Peek({ s, st, above, hands, at }: { s: SessionRow; st: St; above: SessionRow[]; hands?: Hands; at: { x: number; y: number } }) {
  const says = saysOf(s, st), until = st === "limit" ? s.wait : st === "rest" ? s.rest?.until : undefined, tickets = [...(hands?.stuck ?? []).map((t) => ({ t, stands: true })), ...(hands?.holds ?? []).map((t) => ({ t, stands: false }))];
  return (
    <div className="peek" role="status" style={{ left: at.x, top: Math.min(at.y, window.innerHeight - 220) }}>
      {above.length > 0 && <div className="pk-path">{above.map(nameOfRow).join(" › ")}</div>}
      <div className="pk-name">{nameOfRow(s)}</div>
      <div className="pk-st"><StateMark st={st} /><span>{ST_WORD[st]}{until ? ` — ${resetWord(until)}` : ""} · {ago(s.last ?? s.since)}</span></div>
      {says && says !== s.now?.text && <div className="pk-says">{says}</div>}
      {s.now && <div className="pk-says">{s.now.text}<span className="muted"> · {ago(s.now.at)}</span></div>}
      {tickets.map(({ t, stands }) => <Link key={t.id} className={`pk-tk${stands ? " stands" : ""}`} to={ticketPath(t.id)}><IconTicket size={13} />{t.title}</Link>)}
      <div className="pk-foot"><span>{s.spec.model ? modelName(s.spec.model) : ""}</span><span className="mono">{s.callsign}</span></div>
    </div>
  );
});

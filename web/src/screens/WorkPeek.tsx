// Карточка — подробности строки под мышью.
import { modelName, type SessionRow } from "@sb/protocol";
import { IconTicket } from "@tabler/icons-react";
import { memo } from "react";
import { Link } from "react-router";
import { ago, resetWord } from "../lib/time.ts";
import { nameOfRow } from "../lib/work.ts";
import { type Hands } from "../lib/worklist.ts";
import { ticketPath } from "../session/index.ts";
import { saysOf, type St, ST_WORD, StateMark } from "./WorkRow.tsx";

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
      {tickets.map(({ t, stands }) => <Link key={t.id} className={`pk-tk${stands ? " stands" : ""}`} to={ticketPath(t.id)}><IconTicket stroke={1.9} className="st" />{t.title}</Link>)}
      <div className="pk-foot"><span>{s.spec.model ? modelName(s.spec.model) : ""}</span><span className="mono">{s.callsign}</span></div>
    </div>
  );
});

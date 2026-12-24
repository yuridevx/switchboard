// Карточка строки «Работы»: подробности сессии под мышью — рядом со списком, над разговором. Список она не закрывает.
import { nameOfRow, type SessionRow } from "@sb/protocol";
import { IconFolder, IconTicket } from "@tabler/icons-react";
import { memo } from "react";
import { useModelWord } from "../lib/ModelPicker.tsx";
import { usePeek } from "../lib/peek.ts";
import type { ticketLines } from "../lib/tickets.ts";
import { ago, resetWord } from "../lib/time.ts";
import { isFolder } from "../lib/work.ts";
import { type St, ST_WORD, StateMark } from "../lib/state.tsx";
import { saysOf } from "./WorkRow.tsx";

/** Сколько мышь стоит на строке до карточки. */
const REST_MS = 450, CARD_H = 220;
/** Карточка строки списка встаёт справа от него: watch — на список. */
export const useRowPeek = (on: boolean) => usePeek({ on, sel: "[data-call]", rest: REST_MS, at: (row, e) => ({ c: row.dataset.call ?? "", x: e.currentTarget.getBoundingClientRect().right + 8, y: row.getBoundingClientRect().top }) });

/** Полное имя, состояние словами, фраза «сейчас» с возрастом, путь, тикеты, модель и позывной; owner — чья, если не моя. */
export const Peek = memo(function Peek({ s, st, above, crown, tickets = [], owner, at }: { s: SessionRow; st: St; above: SessionRow[]; /** чья она корневая */ crown?: string; tickets?: ReturnType<typeof ticketLines>; owner?: string; at: { x: number; y: number } }) {
  const modelWord = useModelWord(), says = saysOf(s, st), until = st === "limit" ? s.wait : st === "rest" ? s.rest?.until : undefined;
  return (
    <div className="peek" style={{ left: at.x, top: Math.max(8, Math.min(at.y, window.innerHeight - CARD_H)) }}>
      {(crown || above.length > 0) && <div className="pk-path">{crown ? `разговор проекта ${crown}` : above.map(nameOfRow).join(" › ")}</div>}
      <div className="pk-name">{nameOfRow(s)}</div>
      <div className="pk-st">{isFolder(s) ? <><IconFolder stroke={1.9} className="st fold" /><span>папка</span></> : <><StateMark st={st} /><span>{ST_WORD[st]}{until ? ` — ${resetWord(until)}` : ""} · {ago(s.last ?? s.since)}</span></>}</div>
      {says && says !== s.now?.text && <div className="pk-says">{says}</div>}
      {s.now && <div className="pk-says">{s.now.text}<span className="muted"> · {ago(s.now.at)}</span></div>}
      {s.archiveError && <div className="pk-says">не сохранилась в архив</div>}
      {/* открывают тикет из строки или из её меню: мышь ушла со списка — карточки уже нет */}
      {tickets.map((t) => <div key={t.id} className={`pk-tk${t.stuck ? " stands" : ""}`}><IconTicket stroke={1.9} className="st" />{t.text}</div>)}
      <div className="pk-foot"><span>{[s.spec.model && modelWord(s.spec.model), owner].filter(Boolean).join(" · ")}</span><span className="mono">{s.callsign}</span></div>
    </div>
  );
});

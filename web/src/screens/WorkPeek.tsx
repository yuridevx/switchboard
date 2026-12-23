// Карточка строки «Работы»: подробности сессии под мышью — рядом со списком, над разговором. Список она не закрывает.
import { modelName, type SessionRow } from "@sb/protocol";
import { IconFolder, IconTicket } from "@tabler/icons-react";
import { memo, type PointerEvent, useEffect, useRef, useState } from "react";
import { ago, resetWord } from "../lib/time.ts";
import { isFolder, nameOfRow } from "../lib/work.ts";
import { type Hands } from "../lib/worklist.ts";
import { type St, ST_WORD, StateMark } from "../lib/state.tsx";
import { saysOf } from "./WorkRow.tsx";

/** Сколько мышь стоит на строке до карточки; когда карточка уже есть — до следующей. */
const REST_MS = 450, NEXT_MS = 60, CARD_H = 220;
/** Карточка под мышью: встаёт, когда указатель постоял на строке, и уходит вместе с ним; пальцем не открывается. watch — на список. */
export function usePeek(on: boolean) {
  const [card, setCard] = useState<{ c: string; x: number; y: number } | null>(null), timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const off = () => (clearTimeout(timer.current), setCard(null));
  const onPointerOver = (e: PointerEvent<HTMLElement>) => {
    const row = on && e.pointerType === "mouse" ? (e.target as HTMLElement).closest<HTMLElement>("[data-call]") : null, c = row?.dataset.call;
    if (!row || !c) return off();
    if (c === card?.c) return;
    clearTimeout(timer.current);
    const at = { c, x: e.currentTarget.getBoundingClientRect().right + 8, y: row.getBoundingClientRect().top };
    timer.current = window.setTimeout(() => setCard(at), card ? NEXT_MS : REST_MS);
  };
  return { card, watch: { onPointerOver, onPointerLeave: off, onPointerDown: off, onScroll: off } };
}

/** Полное имя, состояние словами, фраза «сейчас» с возрастом, путь, тикеты, модель и позывной; owner — чья, если не моя. */
export const Peek = memo(function Peek({ s, st, above, crown, hands, owner, at }: { s: SessionRow; st: St; above: SessionRow[]; /** чья она корневая */ crown?: string; hands?: Hands; owner?: string; at: { x: number; y: number } }) {
  const says = saysOf(s, st), until = st === "limit" ? s.wait : st === "rest" ? s.rest?.until : undefined, tickets = [...(hands?.stuck ?? []).map((t) => ({ t, stands: true })), ...(hands?.holds ?? []).map((t) => ({ t, stands: false }))];
  return (
    <div className="peek" style={{ left: at.x, top: Math.max(8, Math.min(at.y, window.innerHeight - CARD_H)) }}>
      {(crown || above.length > 0) && <div className="pk-path">{crown ? `корневая · ${crown}` : above.map(nameOfRow).join(" › ")}</div>}
      <div className="pk-name">{nameOfRow(s)}</div>
      <div className="pk-st">{isFolder(s) ? <><IconFolder stroke={1.9} className="st fold" /><span>папка</span></> : <><StateMark st={st} /><span>{ST_WORD[st]}{until ? ` — ${resetWord(until)}` : ""} · {ago(s.last ?? s.since)}</span></>}</div>
      {says && says !== s.now?.text && <div className="pk-says">{says}</div>}
      {s.now && <div className="pk-says">{s.now.text}<span className="muted"> · {ago(s.now.at)}</span></div>}
      {s.archiveError && <div className="pk-says">точка не сохранилась</div>}
      {/* открывают тикет из строки или из её меню: мышь ушла со списка — карточки уже нет */}
      {tickets.map(({ t, stands }) => <div key={t.id} className={`pk-tk${stands ? " stands" : ""}`}><IconTicket stroke={1.9} className="st" />{t.title}</div>)}
      <div className="pk-foot"><span>{[s.spec.model && modelName(s.spec.model), owner].filter(Boolean).join(" · ")}</span><span className="mono">{s.callsign}</span></div>
    </div>
  );
});

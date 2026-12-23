// Карточка под курсором: у любого знака тикета и сессии — название целиком, что с ним, кто ведёт и до какого часа. Те, кто за ним ждёт, подсвечены.
import type { SessionRow } from "@sb/protocol";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ST_WORD, StateMark, stIn } from "../../lib/state.tsx";
import { count } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { FATE_WORD, type Shop } from "./model.ts";
import { dueWord, long, whyOf } from "./words.ts";

type Spot = { ticket?: string; session?: string; x: number; top: number; bottom: number };
export function Peek({ s, children }: { s?: Shop; children: ReactNode }) {
  const [at, set] = useState<Spot | null>(null), timer = useRef(0), f = useFleet((x) => x);
  useEffect(() => () => clearTimeout(timer.current), []);
  const over = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const el = (e.target as Element).closest<HTMLElement>("[data-ticket], [data-session]"); clearTimeout(timer.current);
    if (!el) return void (at && set(null));
    const r = el.getBoundingClientRect(), wide = r.width > 120;
    timer.current = window.setTimeout(() => set({ ticket: el.dataset.ticket, session: el.dataset.session, x: wide ? e.clientX : r.left + r.width / 2, top: r.top, bottom: r.bottom }), at ? 0 : 140);
  };
  const item = at?.ticket ? s?.items.get(at.ticket) : undefined, row: SessionRow | undefined = at?.session ? f.sessions[at.session] : item?.t.holder ? f.sessions[item.t.holder] : undefined, st = row && stIn(f, row);
  const up = at && at.bottom > innerHeight - 190;
  return (
    <div onPointerOver={over} onPointerLeave={() => (clearTimeout(timer.current), set(null))} onClick={() => set(null)}>
      {at?.ticket && <style>{`.shop .tmk[data-root="${at.ticket}"], .shop .tmk[data-ticket="${at.ticket}"] { outline: 2px solid var(--mantine-color-text); outline-offset: 1px; }`}</style>}
      {children}
      {at && s && (item || row) && (
        <div className="sh-peek" role="tooltip" style={{ left: Math.min(Math.max(12, at.x - 150), innerWidth - 332), ...(up ? { bottom: innerHeight - at.top + 8 } : { top: at.bottom + 8 }) }}>
          {item ? (
            <>
              <b>{item.t.title}</b>
              <span className={`pk ${item.fate}`}><i className={`tmk ${item.fate}`} />{item.fate === "done" ? `сделано ${long(item.at!, s.now)} назад` : item.fate === "wait" ? whyOf(item, s.now) : item.fate === "work" ? FATE_WORD.work : whyOf(item, s.now)}</span>
              {item.at !== undefined && item.fate !== "done" && item.fate !== "cut" && <span className="pk">до {dueWord(item.at, s.now)}</span>}
              {!!item.t.behind && <span className="pk">за ним {count(item.t.behind, "тикет", "тикета", "тикетов")}</span>}
            </>
          ) : <b>{row!.title ?? row!.callsign}</b>}
          {row && st && (!item || (item.fate !== "done" && item.fate !== "cut")) && <span className="pk who"><StateMark st={st} /><span>{item ? row.callsign.split("@")[0] : ST_WORD[st]}{row.now ? ` — ${row.now.text}` : ""}</span></span>}
        </div>
      )}
    </div>
  );
}

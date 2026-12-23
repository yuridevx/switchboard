// Карточка под курсором: у любого знака тикета и сессии — название целиком, что с ним, кто ведёт и до какого часа. Те, кто за ним ждёт, подсвечены.
import type { SessionRow } from "@sb/protocol";
import type { ReactNode } from "react";
import { usePeek } from "../../lib/peek.ts";
import { ST_WORD, StateMark, stIn } from "../../lib/state.tsx";
import { count } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { FATE_WORD, type Shop } from "./model.ts";
import { dueWord, long, whyOf } from "./words.ts";

export function Peek({ s, children }: { s?: Shop; children: ReactNode }) {
  const f = useFleet((x) => x), { card: at, watch } = usePeek({ sel: "[data-ticket], [data-session]", rest: 140, at: (el, e) => { const r = el.getBoundingClientRect(), { ticket, session } = el.dataset; return { c: ticket ?? session ?? "", ticket, session, x: r.width > 120 ? e.clientX : r.left + r.width / 2, top: r.top, bottom: r.bottom }; } });
  const item = at?.ticket ? s?.items.get(at.ticket) : undefined, row: SessionRow | undefined = at?.session ? f.sessions[at.session] : item?.t.holder ? f.sessions[item.t.holder] : undefined, st = row && stIn(f, row);
  const up = at && at.bottom > innerHeight - 190;
  return (
    <div {...watch}>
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

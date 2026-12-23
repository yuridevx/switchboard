// Карточка под курсором: знак тикета сам безымянный — она говорит название, что с ним, кто ведёт и до какого часа. Тот же тикет у других дел подсвечен.
import type { ReactNode } from "react";
import { usePeek } from "../../lib/peek.ts";
import { ST_WORD, StateMark, stIn } from "../../lib/state.tsx";
import { count, lasts, resetWord } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { FATE_WORD, type Shop } from "./model.ts";
import { trips, usedWord, type Whole } from "./whole.ts";
import { nameOf } from "./words.ts";

export function Peek({ s, w, children }: { s?: Shop; w?: Whole; children: ReactNode }) {
  const f = useFleet((x) => x), { card: at, watch } = usePeek({ sel: "[data-ticket]:not(.tr), [data-session], [data-feat]", rest: 140, at: (el, e) => { const r = el.getBoundingClientRect(), { ticket, session, feat } = el.dataset; return { c: ticket ?? session ?? feat ?? "", ticket, session, feat, x: r.width > 120 ? e.clientX : r.left + r.width / 2, top: r.top, bottom: r.bottom }; } });
  const f1 = at?.feat ? w?.feats.find((x) => x.id === at.feat) : undefined;
  const item = at?.ticket ? s?.items.get(at.ticket) : undefined, row = f.sessions[at?.session ?? item?.t.holder ?? ""], st = row && stIn(f, row), up = at && at.bottom > innerHeight - 190;
  return (
    <div {...watch}>
      {at?.ticket && <style>{`.shop .tmk:is([data-root="${at.ticket}"], [data-ticket="${at.ticket}"]) { outline: 2px solid var(--mantine-color-text); outline-offset: 1px; }`}</style>}
      {children}
      {at && s && (item || row || f1) && (
        <div className="sh-peek" role="tooltip" style={{ left: Math.min(Math.max(12, at.x - 150), innerWidth - 332), ...(up ? { bottom: innerHeight - at.top + 8 } : { top: at.bottom + 8 }) }}>
          <b>{f1 ? f1.title : item ? item.t.title : row!.title ?? nameOf(row!.callsign)}</b>
          {f1 && <><span className="pk">{f1.about}</span><span className={`pk${trips(f1) ? " hot" : ""}`}>{usedWord(f1)}</span></>}
          {item && <span className={`pk ${item.fate}`}><i className={`tmk ${item.fate}`} />{item.fate === "done" || item.fate === "cut" ? `${FATE_WORD[item.fate]} ${lasts(item.at!, s.now)} назад` : item.fate === "work" ? FATE_WORD.work : s.why(item)}</span>}
          {item && item.t.state !== "closed" && item.at !== undefined && <span className="pk">не раньше {resetWord(item.at, s.now)}</span>}
          {!!item?.t.behind && <span className="pk">за ним {count(item.t.behind, "тикет", "тикета", "тикетов")}</span>}
          {row && st && <span className="pk who"><StateMark st={st} /><span>{item ? nameOf(row.callsign) : ST_WORD[st]}{row.now ? ` — ${row.now.text}` : ""}</span></span>}
        </div>
      )}
    </div>
  );
}

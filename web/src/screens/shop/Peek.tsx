// Карточка под курсором: знак тикета и столбик записи сами безымянны — она говорит название, что с ним, кто ведёт и до какого часа; о записи — что это и чем
// пользуются. Тот же тикет у других дел подсвечен.
import { nameOfRow } from "@sb/protocol";
import type { ReactNode } from "react";
import { usePeek } from "../../lib/peek.ts";
import { ST_WORD, StateMark, stIn } from "../../lib/state.tsx";
import { back, count, resetWord } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { FATE_WORD, type Shop } from "./model.ts";
import { type Atlas, trips, usedWord } from "./useMap.ts";
import { nameOf } from "./words.ts";

export function Peek({ s, map, children }: { s?: Shop; map?: Atlas; children: ReactNode }) {
  const { card: at, watch } = usePeek({ sel: "[data-ticket]:not(.tr), [data-session], [data-feat]", rest: 140, at: (el, e) => { const r = el.getBoundingClientRect(), { ticket, session, feat } = el.dataset; return { c: ticket ?? session ?? feat ?? "", ticket, session, feat, x: r.width > 120 ? e.clientX : r.left + r.width / 2, top: r.top, bottom: r.bottom }; } });
  const feat = at?.feat ? map?.feats.get(at.feat) : undefined, used = feat && usedWord(feat, map?.of);
  const item = at?.ticket ? s?.items.get(at.ticket) : undefined, who = at?.session ?? item?.t.holder ?? "", row = useFleet((f) => f.sessions[who]), st = useFleet((f) => { const r = f.sessions[who]; return r && stIn(f, r); }), up = at && at.bottom > innerHeight - 190;
  return (
    <div {...watch}>
      {at?.ticket && <style>{`.shop .tmk:is([data-root="${at.ticket}"], [data-ticket="${at.ticket}"]) { outline: 2px solid var(--mantine-color-text); outline-offset: 1px; }`}</style>}
      {children}
      {at && s && (item || row || feat) && (
        <div className="sh-peek" role="tooltip" style={{ left: Math.min(Math.max(12, at.x - 150), innerWidth - 332), ...(up ? { bottom: innerHeight - at.top + 8 } : { top: at.bottom + 8 }) }}>
          <b>{feat ? feat.doc.title : item ? item.t.title : nameOfRow(row)}</b>
          {feat?.doc.about && <span className="pk">{feat.doc.about}</span>}
          {feat && used && <span className={`pk${trips(feat) ? " trip" : ""}`}>{used}</span>}
          {item && <span className={`pk ${item.fate}`}><i className={`tmk ${item.fate}`} />{item.fate === "done" || item.fate === "cut" ? `${FATE_WORD[item.fate]} ${back(item.at!, s.now)}` : item.fate === "work" ? FATE_WORD.work : s.why(item)}</span>}
          {item && item.t.state !== "closed" && item.fate !== "you" && item.at !== undefined && <span className="pk">не раньше {resetWord(item.at, s.now)}</span>}
          {!!item?.t.behind && <span className="pk">за ним {count(item.t.behind, "тикет", "тикета", "тикетов")}</span>}
          {row && st && <span className="pk who"><StateMark st={st} /><span>{item ? nameOf(row.callsign) : ST_WORD[st]}{row.now ? ` — ${row.now.text}` : ""}</span></span>}
        </div>
      )}
    </div>
  );
}

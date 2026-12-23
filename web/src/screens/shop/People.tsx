// «Сессии»: та же сетка, что у роадмапа, только строка — работник. Слева — что он сделал за сутки, посередине — что у него в руках, справа — когда и что
// проверит. Кто в деле — первыми, свободные — ниже.
import type { WorkshopDef } from "@sb/protocol";
import { IconPlus } from "@tabler/icons-react";
import { Fragment } from "react";
import { Link } from "react-router";
import { StateMark } from "../../lib/state.tsx";
import type { Item, Shop } from "./model.ts";
import { groupWord, type Hand } from "./Pulse.tsx";
import { Cell, DayHead, kind, useNear } from "./Road.tsx";
import { colOf, DAY, long } from "./words.ts";

export function People({ s, hands, def }: { s: Shop; hands: Hand[]; def: WorkshopDef }) {
  const near = useNear(), made = new Map<string, Item[]>();
  for (const x of s.items.values()) if (x.fate === "done" && x.t.holder && x.at! > s.now - DAY) made.set(x.t.holder, [...(made.get(x.t.holder) ?? []), x]);
  const most = Math.max(1, ...[...made.values()].map((l) => l.length)), groups = new Map<string, Hand[]>();
  for (const h of hands) { const g = h.live ? "работают" : groupWord(h.st); groups.set(g, [...(groups.get(g) ?? []), h]); }
  const empty = Object.entries(def.roles).filter(([name]) => !hands.some((h) => h.w.role === name));
  return (
    <div className="road men" aria-label="Сессии">
      <DayHead now={s.now} near={near} />
      {[...groups].map(([g, list], i) => (
        <Fragment key={g}>
          <div className="rr-sep">{i || g !== "работают" ? `${g[0]!.toUpperCase()}${g.slice(1)}` : "Работают"} <b>{list.length}</b></div>
          {list.map(({ w, s: row, st, live }) => {
            const own = w.tickets.flatMap((t) => s.items.get(t.id) ?? []), n = made.get(row.callsign)?.length ?? 0, to = `/work/${row.callsign}`, now = own.filter((x) => x.fate === "work"), rest = own.filter((x) => x.fate !== "work");
            return (
              <div key={row.callsign} className={`rr man${live ? "" : " calm"}`} data-line={row.callsign}>
                <Link to={to} className="rr-name" data-session={row.callsign}><StateMark st={st} /><b>{row.callsign.split("@")[0]}</b>{w.now && <span> {w.now.text}</span>}</Link>
                <span className="rr-done">{n > 0 && <><b>{n}</b><i style={{ width: `${Math.max(3, (n / most) * 100)}px` }} /></>}</span>
                <span className="rr-now"><Cell list={now} cap={3} to={to} /></span>
                {Array.from({ length: near + 2 }, (_, k) => <span key={k} className={kind(k, near)}><Cell list={rest.filter((x) => colOf(x.at, s.now, near) === k)} cap={k < 2 || k > near ? 3 : 2} to={to} /></span>)}
                <span className="rr-when">{live ? "" : long(row.last ?? row.since, s.now)}</span>
              </div>
            );
          })}
        </Fragment>
      ))}
      {empty.length > 0 && <><div className="rr-sep">Сессии нет <b>{empty.length}</b></div>{empty.map(([name, r]) => <div key={name} className="rr man calm"><span className="rr-name"><IconPlus size={14} /><b>{name}</b><span> {r.title}</span></span></div>)}</>}
    </div>
  );
}

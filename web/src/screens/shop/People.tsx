// «Сессии»: та же сетка, что у роадмапа, только строка — работник. Имя и дело словами тикета, слева — что сделано за сутки, посередине — что в руках,
// справа — когда и что проверит. Кто в деле — первыми, свободные — ниже.
import type { WorkshopDef } from "@sb/protocol";
import { IconPlus } from "@tabler/icons-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { StateMark } from "../../lib/state.tsx";
import { useFleet } from "../../store/fleet.ts";
import type { Item, Shop } from "./model.ts";
import { boardOf, groupWord, type Hand } from "./Pulse.tsx";
import { Cell, DayHead, kind } from "./Road.tsx";
import { colOf, DAY, long, NARROW as near, shopPath } from "./words.ts";

/** Чем занята: название тикета в руках; рук нет, а тикеты ждут своего часа — чего ждёт ближайший; иначе — её фраза. */
function does({ w, live }: Hand, now: Item[], rest: Item[], at: number): ReactNode {
  const said = w.now && <>{w.now.text}{at - w.now.at > 3_600_000 && <small> · {long(w.now.at, at)}</small>}</>;
  if (now.length) return <span className="does">{now[0]!.t.title}{now.length > 1 && <small> и ещё {now.length - 1}</small>}</span>;
  const next = [...rest].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))[0];
  return !live && next ? <span>ждёт «{next.t.title}»</span> : said && <span>{said}</span>;
}

export function People({ s, hands, def, project }: { s: Shop; hands: Hand[]; def: WorkshopDef; project: string }) {
  const made = new Map<string, Item[]>(), me = useFleet((f) => f.you?.person);
  for (const x of s.items.values()) if (x.fate === "done" && x.t.holder && x.at! > s.now - DAY) made.set(x.t.holder, [...(made.get(x.t.holder) ?? []), x]);
  const most = Math.max(1, ...[...made.values()].map((l) => l.length)), groups = new Map<string, Hand[]>();
  // по доскам: человек спрашивает о линии целиком — хозяйка доски и её сессии рядом; вне досок — последними
  for (const h of hands) { const g = boardOf(h, s, def) ?? ""; groups.set(g, [...(groups.get(g) ?? []), h]); }
  const busy = (l: Hand[]) => l.filter((h) => h.live && h.st !== "back").length;
  const rest = new Map<string, number>(); for (const h of hands) if (!h.live || h.st === "back") rest.set(groupWord(h.st), (rest.get(groupWord(h.st)) ?? 0) + 1);
  const total = [`работают ${busy(hands)} из ${hands.length}`, ...[...rest].map(([w, n]) => `${w} ${n}`)].join(" · "), empty = Object.entries(def.roles).filter(([name]) => !hands.some((h) => h.w.role === name));
  return (
    <div className="road men" aria-label="Сессии">
      <DayHead now={s.now} near={near} say={total} />
      {[...groups].sort((a, b) => Number(!a[0]) - Number(!b[0]) || busy(b[1]) - busy(a[1]) || b[1].length - a[1].length).map(([g, list]) => (
        <Fragment key={g}>
          <div className="rr-sep">{g ? <Link to={`${shopPath(project, "boards")}?b=${g}`}>{def.boards[g]!.title}</Link> : "Вне досок"} <small>{busy(list) ? `работают ${busy(list)} из ${list.length}` : "никто не работает"}</small></div>
          {list.map((h) => {
            const { w, s: row, st, live } = h, own = w.tickets.flatMap((t) => s.items.get(t.id) ?? []), n = made.get(row.callsign)?.length ?? 0, to = `/work/${row.callsign}`, now = own.filter((x) => x.fate === "work"), rest = own.filter((x) => x.fate !== "work");
            return (
              <div key={row.callsign} className={`rr man${live ? "" : " calm"}`} data-line={row.callsign}>
                <Link to={to} className="rr-name" data-session={row.callsign}><StateMark st={st} /><b>{row.callsign.split("@")[0]}</b>{w.human && <em title="С ней говорит человек: роль её не будит">{w.human === me ? "с вами" : "с человеком"}</em>}{does(h, now, rest, s.now)}</Link>
                <span className="rr-done">{n > 0 && <><b>{n}</b><i style={{ width: `${Math.max(3, (n / most) * 78)}px` }} /></>}</span>
                <span className="rr-now"><Cell list={now} cap={3} to={to} /></span>
                {Array.from({ length: near + 2 }, (_, k) => <span key={k} className={kind(k, near)}><Cell list={rest.filter((x) => colOf(x.at, s.now, near) === k)} cap={3} to={to} /></span>)}
                <span className="rr-when">{live ? "" : long(row.last ?? row.since, s.now)}</span>
              </div>
            );
          })}
        </Fragment>
      ))}
      {empty.length > 0 && <><div className="rr-sep">Сессии нет <b>{empty.length}</b></div>{empty.map(([name, r]) => <div key={name} className="rr man calm"><span className="rr-name"><IconPlus size={14} /><b>{name}</b><span>{r.title}</span></span></div>)}</>}
    </div>
  );
}

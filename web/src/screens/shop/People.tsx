// «Сессии»: строка — работник, справа — что у него в руках и что ждёт, и стоят они по доскам: человек спрашивает о линии целиком. Порядок от занятости не
// меняется: хозяйка доски первой, дальше по имени; занятость — знаком.
import { shopPath, type WorkshopDef } from "@sb/protocol";
import { IconPlus } from "@tabler/icons-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { StateMark } from "../../lib/state.tsx";
import { back, lasts, resetWord } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { Cell } from "./Grid.tsx";
import { boardOf, type Hand, restOf } from "./hands.ts";
import type { Item, Shop } from "./model.ts";
import { nameOf } from "./words.ts";

/** Чем занята: название тикета в руках; рук нет, а тикеты ждут — чего ждёт ближайший; иначе — её фраза с возрастом. */
function does({ s, live }: Hand, now: Item[], rest: Item[], at: number): ReactNode {
  if (now.length) return <span className="does">{now[0].t.title}{now.length > 1 && <small> и ещё {now.length - 1}</small>}</span>;
  const next = [...rest].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))[0];
  return !live && next ? <span>ждёт «{next.t.title}»</span> : s.now && <span>{s.now.text}{at - s.now.at > 3_600_000 && <small> · {lasts(s.now.at, at)}</small>}</span>;
}

export function People({ s, hands, def, project }: { s: Shop; hands: Hand[]; def: WorkshopDef; project: string }) {
  const me = useFleet((f) => f.you?.person), busy = (l: Hand[]) => l.filter((h) => h.live).length, rest = restOf(hands), total = `работают ${busy(hands)} из ${hands.length}${rest && ` · ${rest}`}`;
  const groups = [...Object.keys(def.boards), ""].map((b) => ({ b, list: hands.filter((h) => (boardOf(h, def) ?? "") === b).sort((x, y) => Number(y.role === def.boards[b]?.owner) - Number(x.role === def.boards[b]?.owner) || nameOf(x.s.callsign).localeCompare(nameOf(y.s.callsign), "ru", { numeric: true })) })).filter((g) => g.list.length);
  const empty = Object.entries(def.roles).filter(([name]) => !hands.some((h) => h.role === name));
  return (
    <div className="road men" aria-label="Сессии">
      <div className="rr-sum">{total}</div>
      <div className="rr rr-head"><span className="rr-name">{total}</span><span className="rr-now">сейчас</span><span className="rr-wait">ждут</span></div>
      {groups.map(({ b, list }) => (
        <Fragment key={b}>
          <div className="rr-sep">{b ? <Link to={`${shopPath(project, "boards")}?b=${b}`}>{def.boards[b].title}</Link> : "Вне досок"} {busy(hands) > 0 && <small>{busy(list) ? `работают ${busy(list)} из ${list.length}` : "никто не работает"}</small>}</div>
          {list.map((h) => {
            const { s: r, st, live, held } = h, to = `/work/${r.callsign}`, now = held.filter((x) => x.fate === "work"), wait = held.filter((x) => x.fate !== "work");
            return (
              <div key={r.callsign} className={`rr man${live ? "" : " calm"}`} data-line={r.callsign}>
                <Link to={to} className="rr-name" data-session={r.callsign}><StateMark st={st} /><b>{nameOf(r.callsign)}</b>{r.spec.human && <em title="С ней говорит человек: роль её не будит">{r.spec.human === me ? "с вами" : "с человеком"}</em>}{does(h, now, wait, s.now)}</Link>
                <span className="rr-now"><Cell list={now} cap={3} to={to} /></span>
                <span className="rr-wait"><Cell list={wait} cap={3} to={to} /></span>
                <span className="rr-when">{live ? "" : r.rest ? `до ${resetWord(r.rest.until, s.now)}` : back(r.last ?? r.since, s.now)}</span>
              </div>
            );
          })}
        </Fragment>
      ))}
      {empty.length > 0 && <><div className="rr-sep">Сессии нет <small>{empty.length}</small></div>{empty.map(([name, r]) => <div key={name} className="rr man calm"><span className="rr-name"><IconPlus size={14} /><b>{name}</b><span>{r.title}</span></span></div>)}</>}
    </div>
  );
}

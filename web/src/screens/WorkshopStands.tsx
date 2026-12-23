// «Обзор» мастерской, блок «Стоит»: тикеты, на которых держится работа, — корни цепочек ожидания и те, к кому не притрагивались дольше предела.
// Корень, счёт ждущих и час остановки считают службы при чтении досок. Доска не живая, а строка сессии — живая: держатель взялся за дело — тикет
// уже не стоит, хотя доска этого ещё не знает (standsNow договора; в пределе ли ожидание ответа или лимита, решила служба).
import { type SessionRow, standsNow, type WsRow } from "@sb/protocol";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { day, hhmm } from "../lib/time.ts";
import { ticketPath } from "../session/index.ts";
import { useFleet } from "../store/fleet.ts";

type Sessions = Record<string, SessionRow>;

/** За кем ждут больше, тот выше. */
const heavier = (a: WsRow, b: WsRow) => (b.behind ?? 0) - (a.behind ?? 0);
/** Вопросы человеку: сперва те, за кем ждут больше, потом старшие. */
export const foremost = (tickets: WsRow[]): WsRow[] => [...tickets].sort((a, b) => heavier(a, b) || a.since - b.since);
/** Что стоит в блоке: стоящие и корни, за которыми ждут. Выше — за кем ждут больше, при равенстве — кто стоит дольше. */
export function standing(tickets: WsRow[], sessions: Sessions): Array<{ t: WsRow; since?: number }> {
  return tickets.map((t) => ({ t, since: standsNow(t, sessions[t.holder ?? ""]) }))
    .filter(({ t, since }) => since !== undefined || (!!t.behind && !t.root))
    .sort((a, b) => heavier(a.t, b.t) || (a.since ?? Infinity) - (b.since ?? Infinity));
}

/** Знаки тикета, на котором держится работа, — одни на «Обзоре», плашке доски и странице тикета: с какого часа стоит (красным) и сколько за ним.
 *  why — и почему: на плашке и в «Обзоре» это говорит своя строка. */
export function Marks({ t, why }: { t: WsRow; why?: string }) {
  const since = standsNow(t, useFleet((f) => f.sessions[t.holder ?? ""]));
  return (
    <>
      {since !== undefined && <span className="why" data-since>стоит с {today(since) ? "" : `${day(since)} `}{hhmm(since)}{why && `: ${why}`}</span>}
      {!!t.behind && <span className="fnote" data-behind>за ним {t.behind}</span>}
    </>
  );
}
/** Какой это круг: сколько раз правка не удержала беду; кругов не было — слова нет. */
export const Round = ({ t }: { t?: WsRow }) => (t?.round ? <span className="fnote" data-round>круг {t.round}</span> : null);
const today = (t: number) => new Date(t).toDateString() === new Date().toDateString();
export function Stands({ rows, says }: { rows: ReturnType<typeof standing>; /** чего ждёт, кто ведёт и что он сейчас делает */ says: (t: WsRow) => ReactNode }) {
  if (!rows.length) return null;
  // «стоит» значит одно на всех экранах: в счёт идут только стоящие, те, кто лишь держит других, — рядом
  const still = rows.filter((x) => x.since !== undefined).length, hold = rows.filter((x) => x.t.behind).length, word = still ? "Стоит" : "Держат других";
  return (
    <section className="wboard" aria-label={word} data-over="stands">
      <header className="wboard-h"><h2>{word}</h2><span className="fnote">{still || hold}</span>{still > 0 && hold > 0 && <span className="fnote" data-hold>держат других {hold}</span>}</header>
      {rows.map(({ t }) => (
        <Link key={t.id} className="wwall" to={ticketPath(t.id)} data-stands={t.id}>
          <span className="wwall-h">
            <b>{t.title}</b>
            <Marks t={t} />
            <Round t={t} />
          </span>
          {says(t)}
        </Link>
      ))}
    </section>
  );
}

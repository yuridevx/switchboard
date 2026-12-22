// «Обзор» мастерской, блок «Дела»: сколько кусков сделано, кто их ведёт и когда дело кончится по темпу суток. Куски и дорогу считают службы при
// чтении досок; страница складывает из них «3 из 8» и день.
import { sessionName, type WsRow } from "@sb/protocol";
import { Link } from "react-router";
import { count, duration, resetWord } from "../lib/time.ts";
import { ticketPath } from "../session/index.ts";

type Deed = WsRow & Required<Pick<WsRow, "road" | "pieces">>;
/** Через сколько мс дело кончится: сколько осталось подряд — по темпу. Держится на том, что от темпа не зависит, темпа нет или осталась только проверка
 *  дела — срока нет. */
const rest = ({ road: { left, pace, on } }: Deed): number | undefined => (on || !left || pace === undefined ? undefined : left * pace);
/** Сделано из скольких: снятые, дубли и ложные тревоги не в счёт. */
const done = ({ pieces: { done = 0, ready = 0, work = 0, wait = 0 } }: Deed) => `${done} из ${done + ready + work + wait}`;

/** Дела: чей срок ближе, выше; без срока — ниже. byId — открытые тикеты; waits — чего ждёт тикет, словами. */
export function Deeds({ byId, waits }: { byId: ReadonlyMap<string, WsRow>; waits: (t: WsRow) => string }) {
  const rows = [...byId.values()].filter((t): t is Deed => !!t.road && !!t.pieces).sort((a, b) => (rest(a) ?? Infinity) - (rest(b) ?? Infinity) || a.since - b.since);
  if (!rows.length) return null;
  /** кто держит открытые куски — они и есть то, чего дело ждёт; никто — кто держит само дело */
  const hands = (t: Deed) => { const all = [...new Set((t.waits ?? []).flatMap((w) => byId.get(w)?.holder ?? []))]; return (all.length ? all : [t.holder ?? []].flat()).map(sessionName).join(", "); };
  /** из чего срок либо почему его нет */
  const why = (t: Deed) => {
    const { left, pace, on } = t.road, parts = `${count(left, "часть", "части", "частей")}${left > 1 ? " подряд" : ""}`;
    return on ? `ждёт: ${byId.get(on)?.title ?? on}` : !left ? waits(t) || "куски закрыты" : `${parts}, ${pace === undefined ? "за сутки ничего не закрыто" : `${left > 1 ? "по " : ""}${duration(pace)}`}`;
  };
  return (
    <section className="wboard" aria-label="Дела" data-over="deeds">
      <header className="wboard-h"><h2>Дела</h2><span className="fnote">{rows.length}</span></header>
      {rows.map((t) => {
        const ms = rest(t), who = hands(t);
        return (
          <Link key={t.id} className="wwall" to={ticketPath(t.id)} data-deed={t.id}>
            <span className="wwall-h">
              <b>{t.title}</b>
              {/* срок — оценка от нынешнего часа, а не от чтения: старое чтение прошедшего часа не покажет */}
              <span className="wdone"><span data-done>{done(t)}</span>{ms !== undefined ? <span data-till>≈ к {resetWord(Date.now() + ms)}</span> : !t.road.on && t.road.left > 0 && <span data-till>срок —</span>}</span>
            </span>
            <span className="fnote">{who && <><span className="mono">{who}</span> · </>}{why(t)}</span>
          </Link>
        );
      })}
    </section>
  );
}

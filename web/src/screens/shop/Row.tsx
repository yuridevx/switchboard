// Строка тикета — одна на досках и у частей дела: знак, название с причиной, кто ведёт и до какого часа.
import { OUTCOME_WORD } from "@sb/protocol";
import { IconFlagFilled } from "@tabler/icons-react";
import { memo } from "react";
import { Link } from "react-router";
import { StateMark, stIn } from "../../lib/state.tsx";
import { back, lasts } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import type { Item, Shop } from "./model.ts";
import { checkWord, dueWord, nameOf } from "./words.ts";

/** Кто ведёт: состояние его сессии знаком и имя. Никого нет — пусто. */
export function Who({ holder }: { holder?: string }) {
  // только состояние своей сессии: кадр о чужой строку не трогает
  const st = useFleet((f) => { const r = f.sessions[holder ?? ""]; return r && stIn(f, r); }), me = useFleet((f) => f.you?.person);
  return <span className="who" data-session={st && holder}>{st && <StateMark st={st} />}{holder && <span className="trunc">{nameOf(holder, me)}</span>}</span>;
}
export const TicketRow = memo(function TicketRow({ x, s }: { x: Item; s: Shop }) {
  const { t, fate, at } = x, closed = t.state === "closed", hot = fate === "stuck" || !!t.round, why = [
    // короткое — впереди причины: в конце строки оно уходило под многоточие. У вопроса человеку asker — кто спросил, а не поручение
    !closed && !!t.behind && `за ним ${t.behind}`, !closed && fate !== "you" && t.asker && (t.asker === t.holder ? "принимает" : `поручил ${nameOf(t.asker, s.me)}`),
    closed ? [fate === "cut" && OUTCOME_WORD[t.outcome ?? "dropped"], t.said?.text].filter(Boolean).join(" · ") : fate === "work" && !t.round ? "" : fate === "you" ? [t.said && `${nameOf(t.said.by, s.me)}: ${t.said.text}`, t.term && `без ответа — ${t.term.or}`].filter(Boolean).join(" · ") : s.why(x),
  ].filter(Boolean).join(" · ");
  return (
    <Link to={ticketPath(t.id)} className={`tr ${fate}`} data-ticket={t.id}>
      <i className={`tmk ${fate}`} />
      <span className="tr-text"><span className="tr-name trunc">{t.urgent && <IconFlagFilled className="flagged" size={13} aria-label="срочно" />}{t.title}{!!t.count && t.count > 1 && <small> ×{t.count}</small>}</span>{why && <span className={`tr-why trunc${hot ? " hot" : ""}`}>{why}</span>}</span>
      <Who holder={t.holder} />
      <span className="tr-when">{closed ? back(at!, s.now) : at === undefined ? lasts(t.since, s.now) : (fate === "you" ? dueWord : checkWord)(at, s.now)}</span>
    </Link>
  );
});
/** Сколько строк в узкой колонке: остальные — на доске. */
const SHOWN = 6;
/** Тикеты узкой колонкой: имя в две строки, под ним — кто и когда. */
export const TicketsSlim = ({ list, s }: { list: Item[]; s: Shop }) => <div className="shop slim">{list.slice(0, SHOWN).map((x) => <TicketRow key={x.t.id} x={x} s={s} />)}{list.length > SHOWN && <small>и ещё {list.length - SHOWN}</small>}</div>;

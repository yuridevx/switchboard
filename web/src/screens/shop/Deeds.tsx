// Дела рядом с картой: что с каждым — знаком, где посмотреть, сколько частей сделано и раньше какого дня не кончится. Состав, порядок и счёт — те же, что у раздела «Дела».
import { IconEye } from "@tabler/icons-react";
import { Link } from "react-router";
import { ticketPath } from "../../session/index.ts";
import { useCut } from "./Grid.tsx";
import { type Fate, FATE_WORD, type Line, type Shop } from "./model.ts";
import { ownWait, Sum } from "./Road.tsx";
import { colKey, colOf, colWord, DAY, nameParts, WIDE } from "./words.ts";

/** Что с делом: работают над частью, стоит, ждёт, всё сделано. */
const fateOf = (d: Line): Fate => (d.open.some((x) => x.fate === "work") ? "work" : [d.deed!, ...d.open].some((x) => x.fate === "stuck") ? "stuck" : d.open.length || ownWait(d) ? "wait" : "done");
/** Страницы, которые дело называет само: адресом в части для машин. */
export const looksOf = (d: Line) => (d.deed!.t.refs ?? []).filter((r) => r.startsWith("https:"));

export function Deeds({ s, home }: { s: Shop; home: string }) {
  // рядом с картой — сколько помещается на её высоте; на телефоне карта ниже, и увести её за экран дела не должны
  const [seen, rest] = useCut(s.deeds, 16, 5);
  if (!seen.length) return null;
  return (
    <section className="deeds" aria-label="Дела">
      <h2><Link to={`${home}/deeds`}><Sum s={s} short /></Link>{s.deeds.some((d) => looksOf(d).length) && <small><IconEye size={15} stroke={1.8} />посмотреть</small>}<small>не раньше</small></h2>
      {seen.map((d) => {
        const fate = fateOf(d), name = nameParts(d.title)[0], [look] = looksOf(d), done = d.done.length, fresh = d.done.filter((x) => x.at! > s.now - DAY).length, at = d.deed!.at;
        return (
          <div key={d.id} className={`deed ${fate}`}>
            <Link to={ticketPath(d.id)} data-ticket={d.id} title={d.title}><i className={`tmk ${fate}`} /><b className="trunc">{name}</b></Link>
            {look && <a href={look} target="_blank" rel="noreferrer" aria-label={`Посмотреть: ${name}`}><IconEye size={17} stroke={1.8} /></a>}
            <span title={fresh > 0 ? `${fresh} — за сутки` : undefined}>{fresh > 0 && <em>+{fresh}</em>}{done}/{done + (d.open.length || Number(ownWait(d)))}</span>
            <span>{fate === "done" ? "готово" : fate === "stuck" ? "стоит" : fate === "work" && at === undefined ? "сейчас" : d.open.length > 0 && d.open.every((x) => x.fate === "you") ? FATE_WORD.you : colWord(colKey(colOf(at, s.now), WIDE), s.now)}</span>
          </div>
        );
      })}
      {rest.length > 0 && <Link to={`${home}/deeds`} className="deed-more">ещё {rest.length}</Link>}
    </section>
  );
}

// Дела рядом с картой: что с каждым — знаком, где посмотреть, сколько частей сделано и раньше какого дня не кончится. Состав, порядок и счёт — те же, что у раздела «Дела».
import { IconEye } from "@tabler/icons-react";
import { Link } from "react-router";
import { ticketPath } from "../../session/index.ts";
import { useNear } from "./Grid.tsx";
import type { Fate, Line, Shop } from "./model.ts";
import { ownWait, Sum } from "./Road.tsx";
import { colKey, colOf, colWord, NARROW, nameParts, WIDE } from "./words.ts";

/** Сколько дел стоит рядом с картой — сколько помещается на её высоте; на телефоне карта ниже, и увести её за экран они не должны. */
const CAP = 16, CAP_PHONE = 5;
/** Что с делом: работают над частью, стоит, ждёт, всё сделано. */
const fateOf = (d: Line): Fate => (d.open.some((x) => x.fate === "work") ? "work" : [d.deed!, ...d.open].some((x) => x.fate === "stuck") ? "stuck" : d.open.length || ownWait(d) ? "wait" : "done");
/** Страницы, которые дело называет само: адресом в части для машин. */
export const looksOf = (d: Line) => (d.deed!.t.refs ?? []).filter((r) => r.startsWith("https:"));

export function Deeds({ s, home }: { s: Shop; home: string }) {
  const cap = useNear() === NARROW ? CAP_PHONE : CAP, rest = s.deeds.length - cap > 1 ? s.deeds.length - cap : 0;
  return (
    <section className="deeds" aria-label="Дела">
      <h2><Link to={`${home}/deeds`}><Sum s={s} short /></Link>{s.deeds.some((d) => looksOf(d).length) && <small><IconEye size={15} stroke={1.8} />посмотреть</small>}<small>не раньше</small></h2>
      {(rest ? s.deeds.slice(0, cap) : s.deeds).map((d) => {
        const fate = fateOf(d), name = nameParts(d.title)[0], [look] = looksOf(d), done = d.done.length, at = d.deed!.at;
        return (
          <div key={d.id} className={`deed ${fate}`}>
            <Link to={ticketPath(d.id)} data-ticket={d.id} title={d.title}><i className={`tmk ${fate}`} /><b className="trunc">{name}</b></Link>
            {look && <a href={look} target="_blank" rel="noreferrer" aria-label={`Посмотреть: ${name}`}><IconEye size={17} stroke={1.8} /></a>}
            <span>{done}/{done + (d.open.length || Number(ownWait(d)))}</span>
            <span>{fate === "done" ? "готово" : fate === "stuck" ? "стоит" : fate === "work" && at === undefined ? "сейчас" : colWord(colKey(colOf(at, s.now), WIDE), s.now)}</span>
          </div>
        );
      })}
      {rest > 0 && <Link to={`${home}/deeds`} className="deed-more">ещё {rest}</Link>}
    </section>
  );
}

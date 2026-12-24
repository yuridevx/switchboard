// Дела и просьбы рядом с картой: что с каждым — знаком и строкой под именем, где посмотреть, сколько частей сделано. Состав, порядок и счёт — те же, что у раздела «Дела».
import { IconEye } from "@tabler/icons-react";
import { Link } from "react-router";
import { ticketPath } from "../../session/index.ts";
import { useCut } from "./Grid.tsx";
import { FATE_WORD, type Line, liveWord, type Shop } from "./model.ts";
import { fateOf, leftOf, ownWait, Sum } from "./Road.tsx";
import { DAY, nameParts } from "./words.ts";

/** Страницы, которые дело называет само: адресом в части для машин. */
export const looksOf = (d: Line) => (d.deed!.t.refs ?? []).filter((r) => r.startsWith("https:"));

/** rows — сколько строк у карты рядом. */
export function Deeds({ s, home, rows }: { s: Shop; home: string; rows: number }) {
  // не длиннее карты: её строка — 36 точек с шапкой, у дела — 43 и ещё шапка и «ещё N»; на телефоне карта ниже, и увести её за экран дела не должны
  const [seen, rest] = useCut(s.deeds, Math.max(5, Math.floor(((rows + 1) * 36 - 62) / 43)), 5);
  if (!seen.length) return null;
  return (
    <section className="deeds" aria-label="Дела">
      <h2><Link to={`${home}/deeds`}><Sum s={s} /></Link>{s.deeds.some((d) => looksOf(d).length) && <small><IconEye size={15} stroke={1.8} />посмотреть</small>}</h2>
      {seen.map((d) => {
        const fate = fateOf(d), left = leftOf(d, s, fate), name = nameParts(d.title)[0], [look] = looksOf(d), done = d.done.length, fresh = d.done.filter((x) => x.at! > s.now - DAY).length;
        return (
          <div key={d.id} className={`deed ${fate}`}>
            <Link to={ticketPath(d.id)} data-ticket={d.id} title={d.title}><i className={`tmk ${fate}`} /><b className="trunc">{name}</b><small className="trunc" title={left}>{left}</small></Link>
            {look && <a href={look} target="_blank" rel="noreferrer" aria-label={`Посмотреть: ${name}`}><IconEye size={17} stroke={1.8} /></a>}
            <span title={fresh > 0 ? `${fresh} — за сутки` : undefined}>{fresh > 0 && <em>+{fresh}</em>}{done}/{done + (d.open.length || Number(ownWait(d)))}</span>
          </div>
        );
      })}
      {rest.length > 0 && <Link to={`${home}/deeds`} className="deed-more">ещё {rest.length}</Link>}
    </section>
  );
}

const CUT = 90;
/** Вы просили: что из этого вышло — своими словами он узнаёт просьбу, по имени дела найдёт её дальше. За две недели; whole — своим списком, все. */
export function Asked({ s, home, whole }: { s: Shop; home: string; whole?: boolean }) {
  const [seen, rest] = useCut(s.asked, whole ? Infinity : 5, whole ? Infinity : 3);
  if (!seen.length) return null;
  return (
    <section className="deeds asks" aria-label="Вы просили">
      <h2><Link to={`${home}/boards?p=asked`}><b>Вы просили</b> · {s.asked.filter((x) => x.t.state !== "closed").length} из {s.asked.length} ещё не готово</Link></h2>
      {seen.map((x) => {
        const d = s.deeds.find((y) => y.deed === x), fate = d ? fateOf(d) : x.fate, { text } = x.t.asked!, end = x.t.state === "closed" ? x.t.said?.text : d ? leftOf(d, s, fate) : s.why(x);
        return (
          <div key={x.t.id} className={`deed ${fate}`}>
            <Link to={ticketPath(x.t.id)} data-ticket={x.t.id} title={x.t.title}><i className={`tmk ${fate}`} /><b className="trunc">{nameParts(x.t.title)[0]}</b><small className="trunc" title={text}>«{text.length > CUT ? `${text.slice(0, CUT).trimEnd()}…` : text}»{end && ` — ${end}`}</small></Link>
            <span>{(x.fate === "done" && liveWord(x, s)) || FATE_WORD[fate]}</span>
          </div>
        );
      })}
      {rest.length > 0 && <Link to={`${home}/boards?p=asked`} className="deed-more">ещё {rest.length}</Link>}
    </section>
  );
}

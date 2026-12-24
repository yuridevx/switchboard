// Дела рядом с картой: что с каждым — знаком и строкой под именем, где посмотреть, сколько частей сделано. Состав, порядок и счёт — те же, что у раздела «Дела».
import { IconEye } from "@tabler/icons-react";
import { Link } from "react-router";
import { ticketPath } from "../../session/index.ts";
import { useCut } from "./Grid.tsx";
import type { Fate, Item, Line, Shop } from "./model.ts";
import { ownWait, Sum } from "./Road.tsx";
import { DAY, nameParts } from "./words.ts";

/** Что с делом: работают над частью, стоит, ждёт. Готовым открытое дело не бывает: части сделаны, а итога ещё никто не подвёл. */
const fateOf = (d: Line): Fate => (d.open.some((x) => x.fate === "work") ? "work" : [d.deed!, ...d.open].some((x) => x.fate === "stuck") ? "stuck" : "wait");
/** Что осталось и чего ждут. Дня здесь нет: час у тикета — когда его проверят, а «сегодня» у дела читали как «сегодня готово». */
function leftOf(d: Line, s: Shop, fate: Fate): string {
  const say = (word: string, l: Item[], q = "") => `${word}${q && "«"}${nameParts(l[0].t.title)[0]}${q && "»"}${l.length > 1 ? ` и ещё ${l.length - 1}` : ""}`, of = (f: Fate) => d.open.filter((x) => x.fate === f), you = of("you");
  if (fate === "work") return say("в работе: ", of("work"));
  if (fate === "stuck") return `стоит: ${s.why([...d.open, d.deed!].find((x) => x.fate === "stuck")!)}`;
  if (!d.open.length) return ownWait(d) ? "осталось: проверить итог" : "ждёт итога";
  if (you.length === d.open.length) return say("ждёт вас: ", you);
  // держит чужой тикет — он и назван: у пяти дел сразу это бывает одна выкладка
  const own = new Set(d.open.map((x) => x.t.id)), held = [...new Set(d.open.flatMap((x) => (x.root && !own.has(x.root.t.id) ? x.root : [])))];
  return held.length && d.open.every((x) => x.root) ? say("ждёт ", held, "«") : say("осталось: ", d.open);
}
/** Страницы, которые дело называет само: адресом в части для машин. */
export const looksOf = (d: Line) => (d.deed!.t.refs ?? []).filter((r) => r.startsWith("https:"));

/** rows — сколько строк у карты рядом. */
export function Deeds({ s, home, rows }: { s: Shop; home: string; rows: number }) {
  // не длиннее карты: её строка — 36 точек с шапкой, у дела — 43 и ещё шапка и «ещё N»; на телефоне карта ниже, и увести её за экран дела не должны
  const [seen, rest] = useCut(s.deeds, Math.max(5, Math.floor(((rows + 1) * 36 - 62) / 43)), 5);
  if (!seen.length) return null;
  return (
    <section className="deeds" aria-label="Дела">
      <h2><Link to={`${home}/deeds`}><Sum s={s} short /></Link>{s.deeds.some((d) => looksOf(d).length) && <small><IconEye size={15} stroke={1.8} />посмотреть</small>}</h2>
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

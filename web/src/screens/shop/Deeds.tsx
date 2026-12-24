// Просьбы смотрящего: что с каждой — знаком и строкой под именем. Слова об остатке — те же, что у раздела «Дела».
import { Link } from "react-router";
import { back } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { useCut } from "./Grid.tsx";
import { FATE_WORD, liveWord, type Shop } from "./model.ts";
import { fateOf, leftOf } from "./Road.tsx";

/** Вы просили: что из этого вышло. Просьба стоит именем тикета: сами слова без разговора вокруг ничего не говорят. За двое суток; whole — своим списком, все. */
export function Asked({ s, home, whole }: { s: Shop; home: string; whole?: boolean }) {
  const [seen, rest] = useCut(s.asked, whole ? Infinity : 5, whole ? Infinity : 3);
  if (!seen.length) return null;
  return (
    <section className="deeds asks" aria-label="Вы просили">
      <h2><Link to={`${home}/boards?p=asked`}><b>Вы просили</b> · {s.asked.filter((x) => x.t.state !== "closed").length} из {s.asked.length} ещё не готово</Link></h2>
      {seen.map((x) => {
        const d = s.deeds.find((y) => y.deed === x), fate = d ? fateOf(d) : x.fate, end = x.t.state === "closed" ? x.t.said?.text : d ? leftOf(d, s, fate) : fate === "free" ? `сказано ${back(x.t.asked!.at, s.now)}` : s.why(x);
        return (
          <div key={x.t.id} className={`deed ${fate}`}>
            <Link to={ticketPath(x.t.id)} data-ticket={x.t.id} title={x.t.title}><i className={`tmk ${fate}`} /><b className="trunc">{x.t.title}</b><small className="trunc" title={end}>{end}</small></Link>
            <span>{(x.fate === "done" && liveWord(x, s)) || FATE_WORD[fate]}</span>
          </div>
        );
      })}
      {rest.length > 0 && <Link to={`${home}/boards?p=asked`} className="deed-more">ещё {rest.length}</Link>}
    </section>
  );
}

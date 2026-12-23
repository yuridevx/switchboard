// «Числа»: плохие — первыми и крупно: значение против цели, куда идёт и кто этим занят. Числа в цели — ниже и мельче: их только пробегают глазами.
import { type BookNumber, termMs, type WorkshopDef } from "@sb/protocol";
import { Link } from "react-router";
import { ago } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import type { Shop } from "./model.ts";
import { goalWord, Spark, valueWord } from "./Pulse.tsx";
import { long, nameOf } from "./words.ts";

const bound = (n: BookNumber) => Number(/-?\d+(?:[.,]\d+)?/.exec(n.goal)![0].replace(",", "."));
/** Во сколько раз значение хуже цели: у «≤» и «=» — значение к порогу, у «≥» — порог к значению. */
const worse = (n: BookNumber) => { const g = bound(n), v = n.value!; return /[≥>]/.test(n.goal) ? (g + 1) / (Math.max(0, v) + 1) : (Math.abs(v) + 1) / (Math.abs(g) + 1); };
const late = (n: BookNumber, now: number) => !!n.silent || (n.at !== undefined && now - n.at > 2 * termMs(n.every));
/** Куда идёт: стало ближе к цели или дальше — по началу и концу отрезка. */
const trend = (n: BookNumber) => { const p = n.points ?? []; if (p.length < 4) return ""; const k = Math.max(1, Math.floor(p.length / 4)), avg = (l: Array<[number, number]>) => l.reduce((a, x) => a + x[1], 0) / l.length, a = avg(p.slice(0, k)), b = avg(p.slice(-k)), better = /[≥>]/.test(n.goal) ? b > a : b < a; return Math.abs(b - a) < Math.abs(a) * 0.05 + 1e-9 ? "" : better ? "лучше" : "хуже"; };

/** Что с плохим числом делают: тикет и кто его ведёт. */
function Fix({ n, s }: { n: BookNumber; s: Shop }) {
  const x = n.ticket ? s.items.get(n.ticket) : undefined;
  if (!n.ticket) return <span className="nm-fix none">тикета нет</span>;
  return <Link className={`nm-fix ${x?.fate ?? ""}`} to={ticketPath(n.ticket)} data-ticket={n.ticket}><i className={`tmk ${x?.fate ?? "wait"}`} />{n.holder ? nameOf(n.holder) : x?.since ? `никто не берёт ${long(x.since, s.now)}` : "никто не взял"}</Link>;
}
function Bad({ n, s, main }: { n: BookNumber; s: Shop; main?: boolean }) {
  const t = trend(n);
  return (
    <article className={`nm-card${n.out ? " out" : ""}${main ? " main" : ""}`} data-number={n.name}>
      <h4 className="clamp2" title={n.title}>{n.title}</h4>
      <div className="nm-val"><b>{n.value === undefined ? "—" : valueWord(n)}</b><span>цель {goalWord(n)}</span>{t && <em className={t === "лучше" ? "up" : "down"}>{t}</em>}</div>
      <Spark n={n} w={260} h={34} />
      {n.out && <Fix n={n} s={s} />}
    </article>
  );
}

/** Цель «не меньше нуля» у счёта выполнена всегда: числом её не повторяют. */
const idle = (n: BookNumber) => /^[≥>]/.test(n.goal.replace(/^>=/, "≥")) && bound(n) === 0;

export function Numbers({ numbers, now, s, def }: { numbers: BookNumber[]; now: number; s: Shop; def: WorkshopDef }) {
  if (!numbers.length) return <p className="bd-none">Чисел нет</p>;
  const main = numbers.find((n) => n.main), rest = numbers.filter((n) => n !== main), dumb = rest.filter((n) => n.value === undefined || late(n, now)), live = rest.filter((n) => !dumb.includes(n));
  const bad = live.filter((n) => n.out).sort((a, b) => worse(b) - worse(a)), good = live.filter((n) => !n.out), busy = bad.filter((n) => n.holder).length, none = bad.filter((n) => n.ticket && !n.holder).length;
  return (
    <div className="nm">
      <header className="nm-head">
        <div className="nm-bar" role="img" aria-label={`вне цели ${bad.length}, в цели ${good.length}, молчат ${dumb.length}`}><i className="bad" style={{ flex: bad.length }} /><i className="good" style={{ flex: good.length }} /><i style={{ flex: dumb.length }} /></div>
        <p><span className="nm-n"><b className="off">{bad.length}</b> вне цели</span><span className="nm-more">{[busy && `чинят ${busy}`, none && `тикет никто не взял ${none}`, bad.length - busy - none > 0 && `без тикета ${bad.length - busy - none}`].filter(Boolean).join(" · ")}</span><span className="nm-n"><b className="ok">{good.length}</b> в цели</span>{dumb.length > 0 && <span className="nm-n"><b>{dumb.length}</b> молчат</span>}</p>
      </header>
      {(main || bad.length > 0) && <div className="nm-grid">{main && <Bad n={main} s={s} main />}{bad.map((n) => <Bad key={n.name} n={n} s={s} />)}</div>}
      {good.length > 0 && <section><h3>В цели <b>{good.length}</b></h3><div className="nm-list">{good.map((n) => <div key={n.name} title={`${n.title}\n${def.roles[n.owner]?.title ?? n.owner}`}><span className="clamp1">{n.title}</span><Spark n={n} w={70} h={18} /><b>{valueWord(n)}</b><small>{!idle(n) && goalWord(n)}</small></div>)}</div></section>}
      {dumb.length > 0 && <section><h3>Мера молчит <b>{dumb.length}</b></h3><div className="nm-list dumb">{dumb.map((n) => <div key={n.name} title={n.silent?.why}><span className="clamp1">{n.title}</span><small>{n.value === undefined ? "снимка ещё нет" : `было ${valueWord(n)}${n.at ? `, ${ago(n.at, now)}` : ""}`}</small></div>)}</div></section>}
    </div>
  );
}

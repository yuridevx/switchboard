// «Ждёт вас»: вопросы и дела проекта, которые ждут человека. Открыл — прочёл суть, ответил тут же.
import { IconX } from "@tabler/icons-react";
import { memo, useState } from "react";
import { Link } from "react-router";
import { usePending } from "../../common.tsx";
import { count, lasts, plural, resetWord } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { Act } from "./Act.tsx";
import type { Item } from "./model.ts";
import { useNear } from "./Grid.tsx";
import { nameOf, WIDE } from "./words.ts";
import { Words } from "./Words.tsx";

/** Чем кончится молчание: что сделают сами и когда; срока нет — что о молчании сказал спросивший, сколько работы стоит, а не сказано ничего — сама беда. */
const silent = (gist = "") => /(?:^|[.\n] ?)((?:Без|Не ответите) [^.\n]*)/.exec(gist)?.[1]?.trim();
/** После вопроса сказано ещё — это и важно: он мог уже решиться. */
const last = ({ t }: Item) => t.said && `${nameOf(t.said.by)}: ${t.said.text}`;
const cost = ({ t }: Item, now: number) => (t.term ? `без ответа — ${t.term.or}, ${resetWord(t.term.at, now)}` : silent(t.gist) ?? (t.behind ? `без ответа ${plural(t.behind, "стоит", "стоят", "стоят")} ${count(t.behind, "тикет", "тикета", "тикетов")}` : t.gist?.split(/(?<=[.!?])\s|\n/)[0] || `ждёт ${lasts(t.since, now)}`));

/** Есть и срок, и последнее слово — по строке каждому; одно из двух — оно на две строки. */
const Foot = ({ said, cost, term }: { said?: string; cost: string; term: boolean }) => (said && term ? <small className="both" title={`${said}\n${cost}`}><span className="trunc">{said}</span><span className="trunc">{cost}</span></small> : <small title={said ?? cost}>{said ?? cost}</small>);

export const You = memo(function You({ list, now, home }: { list: Item[]; now: number; home: string }) {
  // отвеченный уходит сразу; пока ответ можно отменить, о нём говорит уведомление
  const sent = usePending((p) => p.items), all = list.filter((x) => !sent[x.t.id]), [open, set] = useState<string>(), at = all.find((x) => x.t.id === open), show = useNear() < WIDE ? 12 : 3;
  if (!all.length) return null;
  return (
    <section className="qs" aria-label="Ждёт вас">
      <h2>Ждёт вас<b>{all.length}</b></h2>
      <div className="you-row">
        {at ? (
          <div key={at.t.id} className="you-card open">
            <header><Link to={ticketPath(at.t.id)}>{at.t.title}</Link><small>{at.t.by && !/^[.~]/.test(at.t.by) && <><Link to={`/work/${at.t.by}`} data-session={at.t.by}>спросить {nameOf(at.t.by)}</Link> · </>}{[lasts(at.t.since, now), at.t.behind && `стоит ${at.t.behind}`, at.t.term && cost(at, now)].filter(Boolean).join(" · ")}</small><button type="button" aria-label="Свернуть" onClick={() => set(undefined)}><IconX size={16} /></button></header>
            {at.t.gist && <p><Words text={at.t.gist} /></p>}
            {at.t.said && <p className="you-said"><b>{nameOf(at.t.said.by)}</b>, {lasts(at.t.said.at, now)}: <Words text={at.t.said.text} /></p>}
            <Act t={at.t} human auto done={() => set(undefined)} />
          </div>
        ) : all.slice(0, show).map((x) => (
          <div key={x.t.id} className="you-card">
            <Link to={ticketPath(x.t.id)} className="clamp2" title={x.t.title}>{x.t.title}</Link>
            <span className="you-foot"><Foot said={last(x)} cost={cost(x, now)} term={!!x.t.term} /><button type="button" onClick={() => set(x.t.id)}>{x.t.term ? "Возразить" : x.t.asker ? "Ответить" : "Открыть"}</button></span>
          </div>
        ))}
        {!at && all.length > show && <Link to={`${home}/boards?b=human`} className="you-more">все {all.length}</Link>}
      </div>
    </section>
  );
});

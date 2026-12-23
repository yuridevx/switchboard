// «Ждёт вас»: вопросы проекта человеку. Открыл — прочёл суть, ответил тут же: слово ложится строкой в тикет, сессия его слышит, вопрос уходит.
import { kindOf } from "@sb/protocol";
import { IconX } from "@tabler/icons-react";
import { useState } from "react";
import { Link } from "react-router";
import { count, plural } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { Answer } from "./Act.tsx";
import type { Item } from "./model.ts";
import { Words } from "./Words.tsx";
import { useNear } from "./Road.tsx";
import { dueWord, long, nameOf, WIDE } from "./words.ts";

/** Чем кончится молчание: что сделают сами и когда; срока у вопроса нет — что о молчании сказал спросивший, сколько работы стоит, а не сказано ничего — сама беда. */
const silent = (gist = "") => /(?:^|[.\n] ?)((?:Без|Не ответите) [^.\n]*)/.exec(gist)?.[1]?.trim();
const cost = (x: Item, now: number) => (x.t.term ? `без ответа — ${x.t.term.or}, ${dueWord(x.t.term.at, now)}` : silent(x.t.gist) ?? (x.t.behind ? `без ответа ${plural(x.t.behind, "стоит", "стоят", "стоят")} ${count(x.t.behind, "тикет", "тикета", "тикетов")}` : (x.t.gist?.split(/(?<=[.!?])\s|\n/)[0] || `ждёт ${long(x.t.since, now)}`)));

/** Открытый вопрос: суть, кто спросил и ответ. */
function Ask({ x, now, close }: { x: Item; now: number; close: () => void }) {
  return (
    <div className="you-card open">
      <header><Link to={ticketPath(x.t.id)}>{x.t.title}</Link><small>{[nameOf(x.t.by), long(x.t.since, now), x.t.behind && `стоит ${x.t.behind}`, x.t.term && cost(x, now)].filter(Boolean).join(" · ")}</small><button type="button" aria-label="Свернуть" onClick={close}><IconX size={16} /></button></header>
      {x.t.gist && <p><Words text={x.t.gist} /></p>}
      <Answer t={x.t} auto done={close} />
    </div>
  );
}

export function You({ list, now, home }: { list: Item[]; now: number; home: string }) {
  const [open, set] = useState<string>(), at = list.find((x) => x.t.id === open), phone = useNear() < WIDE;
  return (
    <section className="qs" aria-label="Ждёт вас">
      <h2>Ждёт вас<b>{list.length}</b></h2>
      <div className="you-row">
        {at ? <Ask key={at.t.id} x={at} now={now} close={() => set(undefined)} /> : list.slice(0, phone ? 12 : 3).map((x) => (
          <div key={x.t.id} className="you-card">
            <Link to={ticketPath(x.t.id)} className="clamp2" title={x.t.title}>{x.t.title}</Link>
            <span className="you-foot"><small className="clamp2" title={cost(x, now)}>{cost(x, now)}</small><button type="button" onClick={() => set(x.t.id)}>{x.t.term ? "Возразить" : !x.t.by || kindOf(x.t.by) === "session" ? "Ответить" : "Сделано"}</button></span>
          </div>
        ))}
        {!at && list.length > (phone ? 12 : 3) && <Link to={`${home}/boards?b=human`} className="you-more">ещё {list.length - (phone ? 12 : 3)}</Link>}
      </div>
    </section>
  );
}

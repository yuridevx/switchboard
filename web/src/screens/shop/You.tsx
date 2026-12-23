// «Ждёт вас»: вопросы проекта человеку. Открыл — прочёл суть, ответил тут же: слово ложится строкой в тикет, сессия его слышит, вопрос уходит.
import { boardGet } from "@sb/protocol";
import { IconX } from "@tabler/icons-react";
import { useState } from "react";
import { Link } from "react-router";
import { useCall } from "../../common.tsx";
import { ticketPath } from "../../session/index.ts";
import { Quick, Say } from "./Act.tsx";
import type { Item } from "./model.ts";
import { Words } from "./Words.tsx";
import { useNear } from "./Road.tsx";
import { dueWord, long, nameOf, WIDE } from "./words.ts";

/** Чем кончится молчание: что сделают сами и когда, либо кто из-за него стоит. */
const cost = (x: Item, now: number) => (x.t.term ? `идём так: ${x.t.term.or}, до ${dueWord(x.t.term.at, now)}` : `${x.t.behind ? `без ответа стоит ${x.t.behind}` : "никого не держит"} · ${long(x.t.since, now)}`);

/** Открытый вопрос: суть, кто спросил, быстрые ответы и своё слово. */
function Ask({ x, now, project, close }: { x: Item; now: number; project: string; close: () => void }) {
  const t = useCall(boardGet, { project, ticket: x.t.id }).data?.ticket;
  return (
    <div className="you-card open">
      <header><Link to={ticketPath(x.t.id)}>{x.t.title}</Link><small>{[t && nameOf(t.by), cost(x, now)].filter(Boolean).join(" · ")}</small><button type="button" aria-label="Свернуть" onClick={close}><IconX size={16} /></button></header>
      {t && <p><Words text={t.gist || t.ready} /></p>}
      {t && <footer><Quick t={t} /><Say id={x.t.id} hint={x.t.term ? "Возразить" : "Ответить"} auto /></footer>}
    </div>
  );
}

export function You({ list, now, home, project }: { list: Item[]; now: number; home: string; project: string }) {
  const [open, set] = useState<string>(), at = list.find((x) => x.t.id === open), phone = useNear() < WIDE;
  return (
    <section className="asks" aria-label="Ждёт вас">
      <h2>Ждёт вас<b>{list.length}</b></h2>
      <div className="you-row">
        {at ? <Ask key={at.t.id} x={at} now={now} project={project} close={() => set(undefined)} /> : list.slice(0, phone ? 12 : 3).map((x) => (
          <div key={x.t.id} className="you-card">
            <Link to={ticketPath(x.t.id)} className="clamp2" title={x.t.title}>{x.t.title}</Link>
            <span className="you-foot"><small>{cost(x, now)}</small><button type="button" onClick={() => set(x.t.id)}>{x.t.term ? "Возразить" : "Ответить"}</button></span>
          </div>
        ))}
        {!at && list.length > (phone ? 12 : 3) && <Link to={`${home}/boards?b=human`} className="you-more">ещё {list.length - (phone ? 12 : 3)}</Link>}
      </div>
    </section>
  );
}

// «Ждёт вас»: вопросы проекта человеку. Прочёл — ответил тут же: слово ложится строкой в тикет, сессия его слышит, вопрос уходит.
import { boardDo } from "@sb/protocol";
import { IconArrowUp } from "@tabler/icons-react";
import { useState } from "react";
import { Link } from "react-router";
import { act } from "../../api.ts";
import { ticketPath } from "../../session/index.ts";
import type { Item } from "./model.ts";
import { dueWord, long } from "./words.ts";

/** Слово человека к тикету: одна строка ввода — у вопроса и на странице тикета. */
export function Say({ id, hint, auto }: { id: string; hint: string; auto?: boolean }) {
  const [text, set] = useState(""), [busy, wait] = useState(false), on = text.trim();
  const send = async () => { if (!on || busy) return; wait(true); if (await act(boardDo, { do: "add", ticket: id, line: on })) set(""); wait(false); };
  return (
    <form className="say" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <input value={text} onChange={(e) => set(e.currentTarget.value)} placeholder={hint} aria-label={hint} autoFocus={auto} enterKeyHint="send" />
      <button type="submit" aria-label="Отправить" disabled={!on || busy}><IconArrowUp size={16} stroke={2.2} /></button>
    </form>
  );
}

export function You({ list, now, home }: { list: Item[]; now: number; home: string }) {
  const [open, set] = useState<string>();
  return (
    <section className="asks" aria-label="Ждёт вас">
      <h2>Ждёт вас<b>{list.length}</b></h2>
      <div className="you-row">
        {list.slice(0, 3).map((x) => (
          <div key={x.t.id} className={`you-card${open === x.t.id ? " open" : ""}`}>
            <Link to={ticketPath(x.t.id)} className="clamp2" title={x.t.title}>{x.t.title}</Link>
            {open === x.t.id ? <Say id={x.t.id} hint={x.t.term ? "Возразить" : "Ответить"} auto /> : (
              <span className="you-foot"><small>{x.t.term ? `идём так: ${x.t.term.or}, до ${dueWord(x.t.term.at, now)}` : `${x.t.behind ? `без ответа стоит ${x.t.behind}` : "никого не держит"} · ${long(x.t.since, now)}`}</small><button type="button" onClick={() => set(x.t.id)}>{x.t.term ? "Возразить" : "Ответить"}</button></span>
            )}
          </div>
        ))}
        {list.length > 3 && <Link to={`${home}/boards?b=human`} className="you-more">ещё {list.length - 3}</Link>}
      </div>
    </section>
  );
}

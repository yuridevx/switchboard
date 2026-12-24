// «Документы» — обзоры: страницы, которые пульт собирает сам. Журнал — кто и когда положил и убрал документы; здесь же — память сессии текстом.
import type { LogEntry } from "@sb/protocol";
import { useState } from "react";
import { Link } from "react-router";
import { Failed } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { byDay, hhmm, num, plural } from "../../lib/time.ts";
import { useLog, useMemoryText } from "./book.ts";
import { MdText } from "./md.tsx";
import { useDocs } from "./shared.tsx";

/** Сколько записей одного коммита называет строка: хранительница правит их десятками, дальше — счёт. */
const NAMED = 8;
/** Строка на коммит: кто и когда, какие записи положил и какие убрал. Имя живой сессии ведёт в её разговор. Слова — у коммита, который писала не машина:
 *  она перечисляет в нём записи. own — журнал одного документа: его имя в строках не нужно. */
export function Journal({ log, more, own }: { log: LogEntry[]; /** сколько коммитов постарше не вошло в ответ служб */ more?: number; own?: boolean }) {
  const t = useDocs(), [whole, open] = useState(""), commits = log.reduce<LogEntry[][]>((all, e) => { const last = all.at(-1); if (last?.[0].at === e.at && last[0].who === e.who) last.push(e); else all.push([e]); return all; }, []);
  return (
    <div className="jlog">
      {byDay(commits, (l) => l[0].at).map(([day, list]) => (
        <section key={day} className="tlink-g">
          <b>{day}</b>
          {list.map((l) => {
            const { id, at, who, text } = l[0], name = who.split("@")[0];
            return (
              <div key={id} className="jrow" data-log={id}>
                <time>{hhmm(at)}</time>
                {t.talks.includes(who) ? <Link to={`/work/${who}`} data-talk={who}>{name}</Link> : <span>{name}</span>}
                <span>
                  {own ? l[0].what === "gone" && "убрал" : l.slice(0, whole === id ? undefined : NAMED).map((e) => (e.what === "gone" ? <s key={e.id} data-doc={e.doc}>{e.doc}</s> : <button key={e.id} type="button" data-doc={e.doc} onClick={() => t.toPage(e.doc)}>{t.rows.find((r) => r.id === e.doc)?.title ?? e.doc}</button>))}
                  {!own && whole !== id && l.length > NAMED && <button type="button" className="muted" onClick={() => open(id)}>и ещё {l.length - NAMED}</button>}
                  {!text.startsWith(`${who}: `) && <em>{text}</em>}
                </span>
              </div>
            );
          })}
        </section>
      ))}
      {!!more && <p className="muted">ещё {more} раньше</p>}
    </div>
  );
}

/** Журнал всего проекта. */
export function LogPage() {
  const t = useDocs(), q = useLog(t.project, { place: "" });
  return q.error ? <Failed error={q.error} retry={q.refetch} /> : <div className="scroll tlistp">{q.loaded && <Journal log={q.log} more={q.more} />}</div>;
}

/** Сессия: сообщение «память целиком» для выбранных тегов — тем же текстом, как его получит модель перед первым сообщением, после сжатия и очистки.
 *  Теги — из словаря проекта: здесь их выбирают, как у сессии. */
export function SessionPage() {
  const t = useDocs(), [tags, setTags] = useLocal<string[]>(`docs.session.tags.${t.project}`, []), on = tags.filter((x) => t.tagDefs.some((d) => d.name === x)), q = useMemoryText(t.project, on), n = q.data?.text.length;
  return (
    <div className="scroll tlistp">
      <div className="ttags" role="group" aria-label="Теги сессии">
        {t.tagDefs.map(({ name: x, title, about }) => <button key={x} type="button" aria-pressed={on.includes(x)} data-tag={x} title={about} onClick={() => setTags(on.includes(x) ? on.filter((y) => y !== x) : [...on, x].sort())}>{title ?? x}</button>)}
      </div>
      {q.error ? <Failed error={q.error} retry={() => void q.refetch()} /> : !!n && <section className="tlink-g" data-session><b>{num(n)} {plural(n, "знак", "знака", "знаков")}</b><MdText md={q.data!.text} /></section>}
    </div>
  );
}

// «Документы» — обзоры: страницы, которые пульт собирает сам. Журнал — кто и когда
// положил и убрал документы, у строки — разговор, где это было. Здесь же — память сессии текстом и документы проекта по тегу.
import type { LogEntry, LogWhat } from "@sb/protocol";
import { Failed } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { count, hhmm } from "../../lib/time.ts";
import { useLog, useMemoryText } from "./book.ts";
import { MdText, SourceToggle } from "./md.tsx";
import { DocRow, useDocs } from "./shared.tsx";

/* ===== Журнал: строки журналов документов, новое сверху ===== */
const WHAT: Record<LogWhat, string> = { drew: "нарисовал", gone: "убрал" };
const dayOf = (at: number) => new Date(at).toLocaleDateString("ru", { day: "numeric", month: "long" });

/** Строки журнала по дням. У строки: кто, что нарисовал или убрал, ссылка на документ и на разговор. own — журнал одного документа: его имя в строках не нужно. */
export function LogRows({ log, more, own }: { log: LogEntry[]; /** сколько строк постарше не вошло в ответ служб */ more?: number; own?: boolean }) {
  const t = useDocs();
  if (!log.length) return <div className="hole" data-log-none>В журнале пока ничего нет.</div>;
  return (
    <div className="jlog" data-log-rows={log.length}>
      {[...new Set(log.map((e) => dayOf(e.at)))].map((d) => (
        <section key={d} className="lgroup">
          <span className="lwhere">{d}</span>
          {log.filter((e) => dayOf(e.at) === d).map((e) => (
            <div key={e.id} className="jrow" data-log={e.id} data-what={e.what} data-doc={e.doc}>
              <span className="jwhen">{hhmm(e.at)}</span>
              <span className="jwho trunc">{e.who}</span>
              <span className="jbody">
                <span className="jwhat">{WHAT[e.what]}</span>
                <span>{e.text}</span>
              </span>
              <span className="jlinks">
                {!own && <button type="button" className="gwhere" data-to-doc={e.doc} onClick={() => t.toPage(e.doc)}>{t.rows.find((r) => r.id === e.doc)?.title ?? e.doc}</button>}
                {((where) => where && t.talks.includes(where) && <button type="button" className="gwhere" data-talk={where} onClick={() => t.toTalk(where)}>в разговоре</button>)(e.session)}
              </span>
            </div>
          ))}
        </section>
      ))}
      {more ? <div className="jmore" data-log-more={more}>ещё {more} раньше</div> : null}
    </div>
  );
}

/** Журнал всего проекта. */
export function LogPage() {
  const t = useDocs();
  const q = useLog(t.project, { place: "" });
  if (q.error) return <Failed error={q.error} retry={q.refetch} />;
  return (
    <div className="scroll tlistp" data-journal>
      {q.loaded && <LogRows log={q.log} more={q.more} />}
    </div>
  );
}

/* ===== Сессия: что память проекта кладёт в сессию — тем же текстом, как его получит модель ===== */
/** Сообщение «память целиком» для выбранных тегов: его сессия получает перед первым сообщением, после сжатия и очистки.
 *  Теги — из словаря проекта: здесь их выбирают, как у сессии. */
export function SessionPage() {
  const t = useDocs();
  const [tags, setTags] = useLocal<string[]>(`docs.session.tags.${t.project}`, []);
  const on = tags.filter((x) => t.tagDefs.some((d) => d.name === x));
  const q = useMemoryText(t.project, on);
  const flip = (x: string) => setTags(on.includes(x) ? on.filter((y) => y !== x) : [...on, x].sort());
  return (
    <div className="scroll tlistp tsview" data-session>
      <div className="ttags" role="group" aria-label="Теги сессии">
        {t.tagDefs.map((d) => <button key={d.name} type="button" aria-pressed={on.includes(d.name)} data-tag={d.name} title={d.about} onClick={() => flip(d.name)}>{d.title ?? d.name}</button>)}
      </div>
      <section className="lgroup" data-layer="memory">
        <span className="lwhere"><b>Память проекта</b>{q.data ? count(q.data.text.length, "знак", "знака", "знаков").replace(/^\d+/, (n) => Number(n).toLocaleString("ru")) : ""}<span className="grow" /><SourceToggle /></span>
        {q.error ? <Failed error={q.error} retry={() => void q.refetch()} /> : q.data && <div className="spage"><div className="spre"><MdText md={q.data.text} /></div></div>}
      </section>
    </div>
  );
}

/* ===== Тег: документы всего проекта поперёк дерева ===== */
export function TagPage({ tag }: { tag: string }) {
  const t = useDocs();
  const docs = t.rows.filter((r) => r.tags?.includes(tag)).sort((a, b) => a.place.localeCompare(b.place));
  if (!docs.length) return <div className="hole" data-tag={tag}>Документов с этим тегом нет.</div>;
  const among = docs.map((r) => r.id);
  return (
    <div className="scroll tlistp" data-tag={tag}>
      {[...new Set(docs.map((r) => r.place))].map((place) => (
        <section key={place || "~"} className="lgroup">
          <button type="button" className="lwhere" onClick={() => t.toPlace(place)}>{t.pathOf(place)}</button>
          {docs.filter((r) => r.place === place).map((r) => (
            <DocRow key={r.id} doc={r} cls="trow" attrs={{ "data-doc": r.id }} open={() => t.toPage(r.id, among)} sub={r.about}>
              <span className="vkind">{t.kindOf(r)}</span>
            </DocRow>
          ))}
        </section>
      ))}
    </div>
  );
}

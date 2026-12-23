// «Документы» — обзоры: страницы, которые пульт собирает сам. Карта — места проекта на два уровня с погружением. Журнал — кто и когда
// положил и убрал документы, у строки — разговор, где это было. Здесь же — память сессии текстом и документы проекта по тегу.
import type { LogEntry, LogWhat } from "@sb/protocol";
import { useState } from "react";
import { Failed } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { count, hhmm } from "../../lib/time.ts";
import { useLog, useMemoryText } from "./book.ts";
import { MdText, SourceToggle } from "./md.tsx";
import { DocRow, onKey, parentOf, useDocs } from "./shared.tsx";

/* ===== Журнал: строки журналов документов, новое сверху ===== */
const WHAT: Partial<Record<LogWhat, string>> = { drew: "нарисовал", gone: "убрал" };
const dayOf = (at: number) => new Date(at).toLocaleDateString("ru", { day: "numeric", month: "long" });

/** Строки журнала по дням. У строки: кто, что нарисовал или убрал, ссылка на документ и на разговор. own — журнал одного документа: его имя в строках не нужно. */
export function LogRows({ log: all, more, own }: { log: LogEntry[]; /** сколько строк постарше не вошло в ответ служб */ more?: number; own?: boolean }) {
  const t = useDocs();
  const log = all.filter((e) => WHAT[e.what]);
  if (!log.length && !more) return <div className="hole" data-log-none>В журнале пока ничего нет.</div>;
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

/* ===== Карта: место, что в нём и что в том — с погружением ===== */
const RH = 34, NH = 26, X = [14, 236, 492] as const, W = [176, 206, 214] as const, MW = 724;

export function MapPage() {
  const t = useDocs();
  const [at, setAt] = useState("");
  const kidsOf = (p: string) => t.places.filter((g) => parentOf(g.path) === p);
  let y = 10;
  const items = kidsOf(at).map((k) => {
    const place = k.path, gs = kidsOf(place), h = Math.max(1, gs.length) * RH;
    const o = { place, title: k.title, y: y + h / 2, gs: gs.map((g, i) => ({ place: g.path, title: g.title, y: y + i * RH + RH / 2 })) };
    y += h + 12;
    return o;
  });
  // корень стоит у верха: длинная карта читается сверху вниз
  const H = Math.max(y, 96), cy = items.length ? Math.min((items[0].y + items[items.length - 1].y) / 2, 150) : H / 2;
  const link = (c: 0 | 1, y1: number, y2: number) => { const x1 = X[c] + W[c], x2 = X[c + 1], m = (x1 + x2) / 2; return `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`; };
  // погружение: место, в котором есть ещё места, становится корнем карты; последнее место открывается своей страницей
  const dive = (place: string) => (kidsOf(place).length ? setAt(place) : t.toPlace(place));
  const node = (c: 0 | 1 | 2, place: string, title: string, ny: number, run: () => void) => (
    <g key={place || "~"} className={`mnode${c === 0 ? " root" : ""}`} data-map={place || "~"} role="button" tabIndex={0} onClick={run} onKeyDown={onKey(run)}>
      <title>{t.pathOf(place)}</title>
      <rect x={X[c]} y={ny - NH / 2} width={W[c]} height={NH} rx="7" />
      <text x={X[c] + 11} y={ny + 4.5}>{title}</text>
    </g>
  );
  const up = at ? at.split("/").map((_, i, a) => a.slice(0, i).join("/")) : [];
  return (
    <div className="scroll tmap" data-map-at={at || "~"}>
      {up.length > 0 && <nav className="tcrumbs" aria-label="Выше по карте">{up.map((p) => <button key={p || "~"} type="button" onClick={() => setAt(p)}>{t.titleOf(p)}</button>)}</nav>}
      <svg viewBox={`0 0 ${MW} ${H}`} style={{ maxWidth: MW * 1.35 }} role="group" aria-label={`Карта: ${t.titleOf(at)}`}>
        {items.map((k) => <path key={"l" + k.place} className="mlink" d={link(0, cy, k.y)} />)}
        {items.flatMap((k) => k.gs.map((g) => <path key={"l" + g.place} className="mlink" d={link(1, k.y, g.y)} />))}
        {node(0, at, t.titleOf(at), cy, () => t.toPlace(at))}
        {items.map((k) => node(1, k.place, k.title, k.y, () => dive(k.place)))}
        {items.flatMap((k) => k.gs.map((g) => node(2, g.place, g.title, g.y, () => dive(g.place))))}
      </svg>
    </div>
  );
}

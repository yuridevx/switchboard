// «Документы» — обзоры: страницы, которые пульт собирает сам из реестра документов; в реестре документов их нет.
// Список — отбор по частям документов («Ждёт слова», «Эталоны на ревью»): что ждёт слова, человек решает прямо в списке,
// решения копятся в изменениях сессии. Карта — места проекта на два уровня с погружением. Журнал — что с документами делали
// и откуда это взялось: строки журналов документов подряд, у каждой — разговор, где сказано. Здесь же — список комментариев,
// что ждут отправки, и документы проекта по тегу.
import { DOCS_BRIEF, SKILLS_PLUGIN, docLog, docSession, fixed, under, type Entity, type LogEntry, type LogWhat, type Part } from "@sb/protocol";
import { IconMessage, IconX } from "@tabler/icons-react";
import { useState } from "react";
import { Failed, useCall } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { count } from "../../lib/time.ts";
import { Said, DocRow, EVERY, Tile, type ListSpec, byPart, byState, onKey, parentOf, stateWord, useDocs, wordKey, type DocsCtx } from "./shared.tsx";

/* ===== Комментарии, что ждут отправки: их бывает много и на разных страницах ===== */
export function NotesPage() {
  const t = useDocs();
  if (!t.notes.length) return <div className="hole" data-notes-list>Комментариев, которые ждут отправки, нет.</div>;
  return (
    <div className="scroll tlistp" data-notes-list>
      {[...new Set(t.notes.map((n) => n.page))].map((id) => {
        const row = t.rows.find((r) => r.id === id);
        return (
          <section key={id} className="lgroup" data-notes-of={id}>
            <button type="button" className="lwhere" onClick={() => t.toPage(id)}>{row ? `${t.pathOf(row.place)} / ${row.title}` : id}</button>
            {t.notes.filter((n) => n.page === id).map((n) => (
              <div key={n.id} className="lrow nrow" data-note={n.id} role="button" tabIndex={0} onClick={() => t.toPage(id)} onKeyDown={onKey(() => t.toPage(id))}>
                <IconMessage size={15} stroke={1.6} className="tglyph" />
                <span className="lrow-t"><b>{n.label}</b><span>{n.text}</span></span>
                <button type="button" className="ndel" aria-label="Удалить комментарий" onClick={(e) => { e.stopPropagation(); t.dropNote(n.id); }}><IconX size={14} /></button>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

/* ===== Журнал: строки журналов документов, новое сверху ===== */
const WHAT: Record<LogWhat, string> = { drew: "нарисовал", offer: "предложил", yes: "закрепил", no: "отклонил", drop: "снял", check: "проверка" };
const dayOf = (at: number) => new Date(at).toLocaleDateString("ru", { day: "numeric", month: "long" });
const timeOf = (at: number) => new Date(at).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });

/** Строки журнала по дням. У строки: кто и что сделал, слова части или что нарисовано и ссылки —
 *  на документ (и часть на его странице), на версию, на разговор. own — журнал одного документа: его имя в строках не нужно. */
export function LogRows({ log, own }: { log: LogEntry[]; own?: boolean }) {
  const t = useDocs();
  if (!log.length) return <div className="hole" data-log-none>В журнале пока ничего нет.</div>;
  return (
    <div className="jlog" data-log-rows={log.length}>
      {[...new Set(log.map((e) => dayOf(e.at)))].map((d) => (
        <section key={d} className="lgroup">
          <span className="lwhere">{d}</span>
          {log.filter((e) => dayOf(e.at) === d).map((e) => (
            <div key={e.id} className="jrow" data-log={e.id} data-what={e.what} data-doc={e.doc}>
              <span className="jwhen">{timeOf(e.at)}</span>
              <span className="jwho trunc">{e.who}</span>
              <span className="jbody">
                <span className="jwhat">{e.what === "drew" && (e.rev ?? 1) > 1 ? "перерисовал" : WHAT[e.what]}</span>
                {e.part ? <b>{e.text}</b> : <span>{e.text}</span>}
              </span>
              <span className="jlinks">
                {!own && <button type="button" className="gwhere" data-to-doc={e.doc} onClick={() => t.toPage(e.doc, undefined, e.part)}>{t.rows.find((r) => r.id === e.doc)?.title ?? e.doc}</button>}
                {e.what === "drew" && e.rev != null && <button type="button" className="gwhere" data-rev={e.rev} onClick={() => t.toPage(e.doc, undefined, undefined, e.rev)}>версия {e.rev}</button>}
                {e.session && t.talks.includes(e.session) && <button type="button" className="gwhere" data-talk={e.session} onClick={() => t.toTalk(e.session!)}>в разговоре</button>}
              </span>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** Журнал места — данными: журналы документов этого места и ниже. */
export function LogPage({ row }: { row: Entity }) {
  const t = useDocs();
  const q = useCall(docLog, { project: t.project, place: row.place }, { refetch: EVERY });
  if (q.error) return <Failed error={q.error} retry={() => void q.refetch()} />;
  return <div className="scroll tlistp" data-journal>{q.data && <LogRows log={q.data.log} />}</div>;
}

/* ===== Сессия: что документы проекта кладут в сессию — тем же текстом и в том же порядке, как его получит модель ===== */
const nChars = (n: number) => count(n, "знак", "знака", "знаков").replace(/^\d+/, n.toLocaleString("ru"));

/** Что получит сессия проекта с выбранными тегами — три слоя по порядку прихода. Системный промпт стоит с запуска процесса:
 *  закреплённое документов корня проекта (всем) и документов с тегами сессии — дословно, и описание системы документов, одно
 *  на все проекты. Список скилов Claude Code называет перед первым ходом. Индекс приходит в первый ход и после сжатия. Всё это — один ответ системы документов: его же получает компьютер сессии; экран только показывает. Теги — из
 *  словаря устава проекта: здесь их выбирают, как у сессии. */
export function SessionPage() {
  const t = useDocs();
  const [tags, setTags] = useLocal<string[]>(`docs.session.tags.${t.project}`, []);
  const on = tags.filter((x) => t.tagDefs.some((d) => d.name === x));
  const q = useCall(docSession, { project: t.project, tags: on }, { refetch: EVERY });
  if (q.error) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const prompt = q.data?.prompt ?? [], skills = q.data?.skills ?? [], index = (q.data?.index ?? []).map((l) => l.text).join("\n");
  const line = (s: { doc: string; about: string }) => `- ${SKILLS_PLUGIN}:${s.doc}: ${s.about}`;
  const listed = skills.reduce((n, s) => n + line(s).length + 1, 0);
  const titleOf = (doc: string) => t.rows.find((r) => r.id === doc)?.title ?? doc;
  const flip = (x: string) => setTags(on.includes(x) ? on.filter((y) => y !== x) : [...on, x].sort());
  return (
    <div className="scroll tlistp tsess" data-session>
      <div className="ttags" role="group" aria-label="Теги сессии">
        {t.tagDefs.map((d) => <button key={d.name} type="button" aria-pressed={on.includes(d.name)} data-tag={d.name} title={d.about} onClick={() => flip(d.name)}>{d.title ?? d.name}</button>)}
      </div>
      <section className="lgroup" data-layer="prompt">
        <span className="lwhere"><b>Системный промпт</b>{nChars(prompt.reduce((n, p) => n + p.title.length + p.text.length, 0) + DOCS_BRIEF.length)}</span>
        {[...new Set(prompt.map((p) => p.doc))].map((doc) => {
          const mine = prompt.filter((p) => p.doc === doc), by = mine[0]!.tag;
          return (
            <div key={doc} className="spage" data-prompt={doc}>
              <div className="lrow sdoc" role="button" tabIndex={0} onClick={() => t.toPage(doc)} onKeyDown={onKey(() => t.toPage(doc))}>
                <span className="lrow-t">{titleOf(doc)}</span>
                <span className="muted lrow-by">{by ?? t.pathOf(mine[0]!.place)}</span>
              </div>
              {mine.map((p) => <p key={p.part} className="sfix" data-part={p.part}><span className="tlock" />{p.text ? `${p.title}\n${p.text}` : p.title}</p>)}
            </div>
          );
        })}
        <div className="spage" data-prompt="~system">
          <div className="lrow sdoc sfixed"><span className="lrow-t">Система документов</span><span className="muted lrow-by">{nChars(DOCS_BRIEF.length)}</span></div>
          <pre className="spre">{DOCS_BRIEF}</pre>
        </div>
      </section>
      <section className="lgroup" data-layer="skills">
        <span className="lwhere"><b>Скилы</b>{skills.length ? `${skills.length} · ${nChars(listed)} в списке` : "нет"}</span>
        {skills.map((s) => (
          <div key={s.doc} className="lrow skrow" data-skill={s.doc} role="button" tabIndex={0} onClick={() => t.toPage(s.doc)} onKeyDown={onKey(() => t.toPage(s.doc))}>
            <span className="mono">{SKILLS_PLUGIN}:{s.doc}</span>
            <span className="skabout">{s.about}</span>
            <span className="muted lrow-by">версия {s.rev} · {nChars(s.text.length)}</span>
          </div>
        ))}
      </section>
      <section className="lgroup" data-layer="index">
        <span className="lwhere"><b>Индекс</b>{index ? nChars(index.length) : "нет"}</span>
        {index && <div className="spage"><pre className="spre">{index}</pre></div>}
      </section>
    </div>
  );
}

/* ===== Тег: документы всего проекта поперёк дерева ===== */
export function TagPage({ tag }: { tag: string }) {
  const t = useDocs();
  const docs = t.rows.filter((r) => r.tags?.includes(tag)).sort((a, b) => a.place.localeCompare(b.place) || byState(a, b));
  if (!docs.length) return <div className="hole" data-tag={tag}>Документов с этим тегом нет.</div>;
  const among = docs.map((r) => r.id);
  return (
    <div className="scroll tlistp" data-tag={tag}>
      {[...new Set(docs.map((r) => r.place))].map((place) => (
        <section key={place || "~"} className="lgroup">
          <button type="button" className="lwhere" onClick={() => t.toPlace(place)}>{t.pathOf(place)}</button>
          {docs.filter((r) => r.place === place).map((r) => (
            <DocRow key={r.id} doc={r} cls="trow" attrs={{ "data-doc": r.id }} open={() => t.toPage(r.id, among)} mark={<Tile state={r.state} />} sub={r.about ?? r.note}>
              <span className="vkind">{t.kindOf(r)}</span>
              <span className="vkind">{stateWord(t.kinds.find((k) => k.name === r.kind), r.state)}</span>
            </DocRow>
          ))}
        </section>
      ))}
    </div>
  );
}

/* ===== Список: сохранённый отбор по частям документов ===== */

/** Что попадает в список: части документов места списка и ниже — по состоянию и виду документа. */
export const listOf = (t: DocsCtx, spec: ListSpec, row: Entity) => t.said
  .filter((s) => under(row.place, s.place) && (!spec.state || spec.state.includes(s.state)) && (!spec.kind || t.rows.find((r) => r.id === s.doc)?.kind === spec.kind))
  .sort((a, b) => a.place.localeCompare(b.place) || byPart(a, b));

export function ListPage({ spec, row }: { spec: ListSpec; row: Entity }) {
  const t = useDocs();
  const list = listOf(t, spec, row);
  // документы списка листаются подряд: человек проходит их один за другим
  const among = [...new Set(list.map((s) => s.doc))];
  // строка открывает документ и показывает свою часть на его странице
  const open = (s: Part) => t.toPage(s.doc, among, s.id);
  const docOf = (s: Part) => t.rows.find((r) => r.id === s.doc);
  if (!list.length) return <div className="hole" data-list>Здесь ничто не ждёт слова.</div>;
  if (spec.thumbs) {
    return (
      <div className="scroll tlistp" data-list>
        <div className="drows lcards">
          {list.map((s) => { const e = docOf(s); return e && <DocRow key={s.id} doc={e} cls="lcard" attrs={{ "data-part": s.id, "data-pend": t.words[wordKey(s)] }} open={() => open(s)} sub={t.pathOf(s.place)}><Said s={s} /></DocRow>; })}
        </div>
      </div>
    );
  }
  const places = [...new Set(list.map((s) => s.place))];
  return (
    <div className="scroll tlistp" data-list>
      {places.map((place) => (
        <section key={place || "~"} className="lgroup">
          <button type="button" className="lwhere" onClick={() => t.toPlace(place)}>{t.pathOf(place)}</button>
          {list.filter((s) => s.place === place).map((s) => (
            <div key={s.id} className="lrow" data-part={s.id} data-pend={t.words[wordKey(s)]} role="button" tabIndex={0} onClick={() => open(s)} onKeyDown={onKey(() => open(s))}>
              <Tile state={s.state} />
              <span className="lrow-t">{s.title}</span>
              <span className="muted lrow-by trunc">{docOf(s)?.title ?? ""}</span>
              <Said s={s} />
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/* ===== Карта: место, что в нём и что в том — с погружением ===== */
const RH = 34, NH = 26, X = [14, 236, 492] as const, W = [176, 206, 214] as const, MW = 724;

export function MapPage({ row }: { row: Entity }) {
  const t = useDocs();
  const [at, setAt] = useState(row.place);
  const kidsOf = (p: string) => t.places.filter((g) => parentOf(g.path) === p);
  let y = 10;
  const items = kidsOf(at).map((k) => {
    const place = k.path, gs = kidsOf(place), h = Math.max(1, gs.length) * RH;
    const o = { place, title: k.title, y: y + h / 2, gs: gs.map((g, i) => ({ place: g.path, title: g.title, y: y + i * RH + RH / 2 })) };
    y += h + 12;
    return o;
  });
  // корень стоит у верха: длинная карта читается сверху вниз
  const H = Math.max(y, 96), cy = items.length ? Math.min((items[0]!.y + items[items.length - 1]!.y) / 2, 150) : H / 2;
  const link = (c: 0 | 1, y1: number, y2: number) => { const x1 = X[c] + W[c], x2 = X[c + 1]!, m = (x1 + x2) / 2; return `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`; };
  // погружение: место, в котором есть ещё места, становится корнем карты; последнее место открывается своей страницей
  const dive = (place: string) => (kidsOf(place).length ? setAt(place) : t.toPlace(place));
  const node = (c: 0 | 1 | 2, place: string, title: string, ny: number, run: () => void) => {
    const mine = t.said.filter((s) => under(place, s.place)), bad = mine.some((s) => s.state === "bad"), ask = mine.some((s) => s.state === "ask"), lock = mine.some(fixed);
    let mx = X[c] + W[c] - 12;
    const mark = (cls: string) => {
      const el = cls === "lock"
        ? <g key={cls} className="mmark lock"><rect x={mx - 4} y={ny - 1.5} width="8" height="6" rx="1.2" /><path d={`M${mx - 2.2},${ny - 1.5} v-1.6 a2.2,2.2 0 0 1 4.4,0 v1.6`} /></g>
        : <circle key={cls} className={`mmark ${cls}`} cx={mx} cy={ny} r="4" />;
      mx -= 13;
      return el;
    };
    return (
      <g key={place || "~"} className={`mnode${c === 0 ? " root" : ""}`} data-map={place || "~"} role="button" tabIndex={0} onClick={run} onKeyDown={onKey(run)}>
        <title>{t.pathOf(place)}</title>
        <rect x={X[c]} y={ny - NH / 2} width={W[c]} height={NH} rx="7" />
        <text x={X[c] + 11} y={ny + 4.5}>{title}</text>
        {bad && mark("bad")}{ask && mark("ask")}{lock && mark("lock")}
      </g>
    );
  };
  const up = at === row.place ? [] : at.slice(row.place ? row.place.length + 1 : 0).split("/").map((_, i, a) => [row.place, ...a.slice(0, i)].filter(Boolean).join("/"));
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

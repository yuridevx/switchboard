// Структура проекта слева на экране «Документы»: места и документы на своих местах, а при поиске — найденное.
import { type EntityState, fixed, type MemoryDoc, under } from "@sb/protocol";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { useEffect } from "react";
import { useLocal } from "../../lib/local.ts";
import { useFound } from "./book.ts";
import { asPattern, Glyph, ORDER, OVERVIEW, parentOf, pathUp, useDocs, useRank } from "./shared.tsx";

/** Структура проекта, как файлы: места раскрываются, документы лежат на своих местах. Знаки документа и места: комментарии ждут
 *  отправки, нарушено, ждёт слова, замок — есть закреплённое. Документ без замка свободен: агент меняет его сам.
 *  find — слова поиска: вместо дерева — найденные службой документы всего проекта: по именам, описаниям, тегам и частям. */
export function Tree({ at, sel, name, find, pick }: { at: string; /** выбранная строка: место или документ */ sel: string; name: string; find: string; /** смена проекта — у имени корня */ pick?: React.ReactNode }) {
  const t = useDocs(), rank = useRank();
  const [opened, setOpened] = useLocal<string[]>(`docs.open.${t.project}`, []);
  const found = useFound(t, find ? asPattern(find) : "");
  // место на пути к открытому раскрывается само
  useEffect(() => {
    const add = pathUp(at).filter((p) => !opened.includes(p));
    if (add.length) setOpened([...opened, ...add]);
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  const docs = t.rows.filter((r) => !t.many(r.kind)).sort((a, b) => rank(a) - rank(b));
  // полоска состояний места — по первому виду, которого сотни
  const mass = t.kinds.find((k) => k.many)?.name, things = t.rows.filter((r) => r.kind === mass);
  const out: React.ReactNode[] = [];
  const docRow = (p: MemoryDoc, level: number, where?: boolean) => {
    const mine = t.said.filter((s) => s.doc === p.id);
    return (
      <button key={"p:" + p.id} type="button" className={`tnode tfile${sel === "page:" + p.id ? " sel" : ""}`} style={{ paddingLeft: 12 + level * 12 }} data-page={p.id} title={p.about ?? undefined} onClick={() => t.toPage(p.id)}>
        <Glyph data={p.kind === OVERVIEW} />
        <span className="trunc">{p.title}</span>
        {where && <span className="tpath trunc">{t.titleOf(p.place)}</span>}
        {mine.some((s) => s.state === "bad") && <i className="tmark bad" />}
        {p.state === "ask" && <i className="tmark ask" />}
        {mine.some(fixed) && <span className="tlock" />}
      </button>
    );
  };
  if (find) {
    const hits = [...(found ?? [])].sort((a, b) => rank(a) - rank(b));
    return (
      <nav className="ttree scroll" aria-label="Найдено" {...(found ? { "data-found": hits.length } : {})}>
        {hits.length ? hits.slice(0, 80).map((p) => docRow(p, 0, true)) : found && <span className="tnone tnofound">Ничего не найдено</span>}
      </nav>
    );
  }
  const placeRow = (place: string, title: string, level: number) => {
    const mine = t.said.filter((s) => under(place, s.place)), n: Partial<Record<EntityState, number>> = {};
    for (const e of things) if (under(place, e.place)) n[e.state] = (n[e.state] ?? 0) + 1;
    const fold = place !== "" && (t.places.some((g) => parentOf(g.path) === place) || docs.some((p) => p.place === place)), on = opened.includes(place);
    const signs = (
      <>
        {mine.some((s) => s.state === "bad") && <i className="tmark bad" />}
        {mine.some((s) => s.state === "ask") && <i className="tmark ask" />}
        {mine.some((s) => s.place === place && fixed(s)) && <span className="tlock" />}
        <span className="tbar">{ORDER.filter((s) => n[s]).map((s) => <i key={s} className={s} style={{ flexGrow: n[s] }} />)}</span>
      </>
    );
    return (
      <div key={"g:" + place} className={`tnode${sel === "at:" + place ? " sel" : ""}${level ? "" : " top"}`} style={{ paddingLeft: 12 + level * 12 }} data-place={place || "~"}>
        {fold ? <button type="button" className="tchev" aria-label={on ? "Свернуть" : "Раскрыть"} aria-expanded={on} onClick={() => setOpened(on ? opened.filter((p) => p !== place) : [...opened, place])}>{on ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}</button> : place !== "" && <span className="tchev" />}
        <button type="button" className="tname" onClick={() => t.toPlace(place)}>
          <span className="trunc">{title}</span>
          {place !== "" && signs}
        </button>
        {/* корень структуры — сам проект: сменить его можно здесь же, у имени */}
        {place === "" && <>{pick}<span className="tsigns">{signs}</span></>}
      </div>
    );
  };
  const walk = (parent: string, level: number) => {
    for (const p of docs) if (p.place === parent) out.push(docRow(p, level));
    for (const g of t.places) {
      if (parentOf(g.path) !== parent) continue;
      out.push(placeRow(g.path, g.title, level));
      if (opened.includes(g.path)) walk(g.path, level + 1);
    }
  };
  out.push(placeRow("", name, 0));
  walk("", 1);
  return <nav className="ttree scroll" aria-label="Структура">{out}</nav>;
}

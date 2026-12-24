// Структура проекта слева на экране «Документы»: места и документы на своих местах, а при поиске — найденное.
import { type MemoryDoc, under } from "@sb/protocol";
import { IconChevronDown, IconChevronRight, IconHistory, IconLayoutSidebarLeftCollapse, IconRobot, IconSearch, IconUsers, IconX } from "@tabler/icons-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { Failed } from "../../common.tsx";
import { Hit } from "../../lib/Hit.tsx";
import { useLocal } from "../../lib/local.ts";
import { count } from "../../lib/time.ts";
import { useFound } from "./book.ts";
import { type Overview, parentOf, pathUp, useDocs, useRank } from "./shared.tsx";

/** Структура проекта, как файлы: места раскрываются, документы лежат на своих местах. */
function Tree({ at, sel }: { at: string; /** выбранная строка: место или документ */ sel: string }) {
  const t = useDocs(), rank = useRank();
  const [opened, setOpened] = useLocal<string[]>(`docs.open.${t.project}`, []);
  // место на пути к открытому раскрывается само — когда его открыли: свёрнутое потом рукой остаётся свёрнутым
  const reveal = useEffectEvent(() => {
    const add = pathUp(at).filter((p) => !opened.includes(p));
    if (add.length) setOpened([...opened, ...add]);
  });
  useEffect(() => reveal(), [at]);
  // открытое — на виду, когда его открыли: места, раскрытые выше, уводили его за край. Дальше листает рука
  const nav = useRef<HTMLElement>(null), seen = useRef("");
  useEffect(() => { const row = seen.current !== sel && nav.current?.querySelector(".sel"); if (row) { seen.current = sel; row.scrollIntoView({ block: "nearest" }); } });
  const docs = [...t.rows].sort((a, b) => rank(a) - rank(b));
  const out: React.ReactNode[] = [];
  const docRow = (p: MemoryDoc, level: number) => (
    <button key={"p:" + p.id} type="button" className={`tnode tfile${sel === "page:" + p.id ? " sel" : ""}`} style={{ paddingLeft: 34 + level * 12 }} data-page={p.id} title={p.about ?? undefined} onClick={() => t.toPage(p.id)}>
      <span>{p.title}</span>
    </button>
  );
  const placeRow = (place: string, title: string, level: number) => {
    const fold = t.places.some((g) => parentOf(g.path) === place) || docs.some((p) => p.place === place), on = opened.includes(place);
    return (
      <div key={"g:" + place} className={`tnode${sel === "at:" + place ? " sel" : ""}`} style={{ paddingLeft: 12 + level * 12 }} data-place={place}>
        {fold ? <button type="button" className="tchev" aria-label={on ? "Свернуть" : "Раскрыть"} aria-expanded={on} onClick={() => setOpened(on ? opened.filter((p) => p !== place) : [...opened, place])}>{on ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}</button> : <span className="tchev" />}
        <button type="button" className="tname" onClick={() => t.toPlace(place)}>
          <span className="trunc">{title}</span>
        </button>
      </div>
    );
  };
  const walk = (parent: string, level: number) => {
    for (const p of docs) if (p.place === parent) out.push(docRow(p, level));
    for (const g of t.places) {
      // записей в месте нет ни одной — вести туда незачем; реестр ещё не пришёл — места стоят все
      if (parentOf(g.path) !== parent || (docs.length > 0 && !docs.some((p) => under(g.path, p.place)))) continue;
      out.push(placeRow(g.path, g.title, level));
      if (opened.includes(g.path)) walk(g.path, level + 1);
    }
  };
  walk("", 0);
  return <nav ref={nav} className="ttree scroll" aria-label="Структура">{out}</nav>;
}

/** Найденное — вместо структуры: записи всего проекта, лучшая первой; у записи её место и строка, за которую она нашлась. */
function Hits({ find, sel, found, error, refetch }: { find: string; sel: string } & ReturnType<typeof useFound>) {
  const t = useDocs();
  return (
    <nav className="ttree scroll" aria-label="Найдено" {...(found ? { "data-found": found.length } : {})}>
      {error ? <Failed error={error} retry={refetch} /> : found && <span className="tnone tnofound">{found.length ? count(found.length, "запись", "записи", "записей") : "Ничего не найдено"}</span>}
      {found?.slice(0, 80).map(({ row, line }) => (
        <button key={row.id} type="button" className={`tnode tfile thit${sel === "page:" + row.id ? " sel" : ""}`} data-page={row.id} onClick={() => t.toPage(row.id)}>
          <span><b><Hit text={row.title} q={find} /></b><small>{t.titleOf(row.place)}</small>{line && <span className="tline clamp2"><Hit text={line} q={find} /></span>}</span>
        </button>
      ))}
    </nav>
  );
}

/** Значки обзоров проекта в шапке структуры. */
const VIEW_ICON: Record<Overview["id"], typeof IconHistory> = { log: IconHistory, session: IconRobot, use: IconUsers };

/** Левая колонка: поиск, обзоры проекта и структура. Шапка — сам поиск: проект и раздел названы в шапке над экраном. Слова поиска
 *  держит экран: колонку убирают и возвращают, а они остаются. failed — реестр не перечитался, а записи на экране есть. */
export function Side({ at, sel, page, find, setFind, ready, hide, failed }: {
  at: string; sel: string; /** открытый документ или обзор */ page: string | undefined; find: string; setFind: (words: string) => void; /** открыта, чтобы искать */ ready: boolean; hide: () => void; failed: React.ReactNode;
}) {
  const t = useDocs(), words = find.trim().toLowerCase(), hits = useFound(t, words), best = hits.found?.[0]?.row;
  return (
    <section className="pane list" aria-label="Документы">
      <div className="ttop">
        <button type="button" className="ttoggle" aria-label="Убрать структуру" title="Убрать структуру" onClick={hide}><IconLayoutSidebarLeftCollapse size={18} stroke={1.6} /></button>
        <label className="tfind">
          <IconSearch size={15} stroke={1.7} />
          <input value={find} onChange={(e) => setFind(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && best) t.toPage(best.id); }} placeholder="Найти" aria-label="Найти в документах" autoFocus={ready} />
          {find && <button type="button" aria-label="Сбросить поиск" onClick={() => setFind("")}><IconX size={14} /></button>}
        </label>
        {/* обзоры проекта — страницы, которые пульт собирает сам: значками в шапке структуры, в самой структуре — только места и документы */}
        <nav className="tviews" aria-label="Обзоры">
          {t.views.map((v) => {
            const I = VIEW_ICON[v.id];
            return (
              <button key={v.id} type="button" className="ttoggle" data-page={v.id} aria-label={v.title} title={v.title} aria-pressed={page === v.id} onClick={() => t.toPage(v.id)}>
                <I size={17} stroke={1.6} />
              </button>
            );
          })}
        </nav>
      </div>
      {failed && <div className="tmemfail" data-memory-failed>{failed}</div>}
      {words ? <Hits find={words} sel={sel} {...hits} /> : <Tree at={at} sel={sel} />}
    </section>
  );
}

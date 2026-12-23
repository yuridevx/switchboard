// Структура проекта слева на экране «Документы»: места и документы на своих местах, а при поиске — найденное.
import { Menu } from "@mantine/core";
import { type EntityState, fixed, type MemoryDoc, under } from "@sb/protocol";
import { IconChevronDown, IconChevronRight, IconHistory, IconHourglassEmpty, IconLayoutSidebarLeftCollapse, IconMap2, IconRobot, IconSearch, IconSelector, IconUsers, IconX } from "@tabler/icons-react";
import { useEffect, useEffectEvent } from "react";
import { Failed } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { useFound } from "./book.ts";
import { asPattern, Glyph, Marks, ORDER, OVERVIEW, parentOf, pathUp, useDocs, useRank } from "./shared.tsx";

/** Структура проекта, как файлы: места раскрываются, документы лежат на своих местах. Знаки документа и места: комментарии ждут
 *  отправки, нарушено, ждёт слова, замок — есть закреплённое. Документ без замка свободен: агент меняет его сам.
 *  find — слова поиска: вместо дерева — найденные службой документы всего проекта: по именам, описаниям, тегам и частям. */
function Tree({ at, sel, name, find, pick }: { at: string; /** выбранная строка: место или документ */ sel: string; name: string; find: string; /** смена проекта — у имени корня */ pick?: React.ReactNode }) {
  const t = useDocs(), rank = useRank();
  const [opened, setOpened] = useLocal<string[]>(`docs.open.${t.project}`, []);
  const { found, error, refetch } = useFound(t, find ? asPattern(find) : "");
  // место на пути к открытому раскрывается само — когда его открыли: свёрнутое потом рукой остаётся свёрнутым
  const reveal = useEffectEvent(() => {
    const add = pathUp(at).filter((p) => !opened.includes(p));
    if (add.length) setOpened([...opened, ...add]);
  });
  useEffect(() => reveal(), [at]);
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
        <Marks bad={mine.some((s) => s.state === "bad")} ask={p.state === "ask"} lock={mine.some(fixed)} />
      </button>
    );
  };
  if (find) {
    const hits = [...(found ?? [])].sort((a, b) => rank(a) - rank(b));
    return (
      <nav className="ttree scroll" aria-label="Найдено" {...(found ? { "data-found": hits.length } : {})}>
        {error ? <Failed error={error} retry={refetch} /> : hits.length ? hits.slice(0, 80).map((p) => docRow(p, 0, true)) : found && <span className="tnone tnofound">Ничего не найдено</span>}
      </nav>
    );
  }
  const placeRow = (place: string, title: string, level: number) => {
    const mine = t.said.filter((s) => under(place, s.place)), n: Partial<Record<EntityState, number>> = {};
    for (const e of things) if (under(place, e.place)) n[e.state] = (n[e.state] ?? 0) + 1;
    const fold = place !== "" && (t.places.some((g) => parentOf(g.path) === place) || docs.some((p) => p.place === place)), on = opened.includes(place);
    const signs = (
      <>
        <Marks bad={mine.some((s) => s.state === "bad")} ask={mine.some((s) => s.state === "ask")} lock={mine.some((s) => s.place === place && fixed(s))} />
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

/** Другой проект — у имени корня структуры. */
export function ProjectPick({ value, all, onPick }: { value: string; all: { id: string; name: string }[]; onPick: (project: string) => void }) {
  return (
    <Menu position="bottom-start" withinPortal>
      <Menu.Target><button type="button" className="tswitch" aria-label="Проект" title="Другой проект"><IconSelector size={14} stroke={1.8} /></button></Menu.Target>
      <Menu.Dropdown>
        {all.map((x) => <Menu.Item key={x.id} data-project={x.id} fw={x.id === value ? 700 : undefined} onClick={() => onPick(x.id)}>{x.name}</Menu.Item>)}
      </Menu.Dropdown>
    </Menu>
  );
}

/** Значки обзоров проекта в шапке структуры. */
const VIEW_ICON: Record<string, typeof IconHistory> = { wait: IconHourglassEmpty, log: IconHistory, map: IconMap2, session: IconRobot, use: IconUsers };

/** Левая колонка: поиск, обзоры проекта и структура. Шапка — сам поиск: раздел виден в панели слева, проект — корнем структуры. Слова поиска
 *  держит экран: колонку убирают и возвращают, а они остаются. failed — реестр не перечитался, а записи на экране есть. */
export function Side({ at, sel, name, page, find, setFind, hide, failed, pick }: {
  at: string; sel: string; name: string; /** открытый документ или обзор */ page: string | undefined; find: string; setFind: (words: string) => void; hide: () => void; failed: React.ReactNode; pick: React.ReactNode;
}) {
  const t = useDocs();
  return (
    <section className="pane list" aria-label="Документы">
      <div className="ttop">
        <button type="button" className="ttoggle" aria-label="Убрать структуру" title="Убрать структуру" onClick={hide}><IconLayoutSidebarLeftCollapse size={18} stroke={1.6} /></button>
        <label className="tfind">
          <IconSearch size={15} stroke={1.7} />
          <input value={find} onChange={(e) => setFind(e.currentTarget.value)} placeholder="Найти" aria-label="Найти в документах" />
          {find && <button type="button" aria-label="Сбросить поиск" onClick={() => setFind("")}><IconX size={14} /></button>}
        </label>
        {/* обзоры проекта — страницы, которые пульт собирает сам: значками в шапке структуры, в самой структуре — только места и документы */}
        <nav className="tviews" aria-label="Обзоры">
          {t.views.filter((v) => v.place === "").map((v) => {
            const I = VIEW_ICON[v.id] ?? IconHistory;
            return (
              <button key={v.id} type="button" className="ttoggle" data-page={v.id} aria-label={v.title} title={v.title} aria-pressed={page === v.id} onClick={() => t.toPage(v.id)}>
                <I size={17} stroke={1.6} />
                {v.id === "wait" && t.said.some((s) => s.state === "ask") && <i className="tmark ask" />}
              </button>
            );
          })}
        </nav>
      </div>
      {failed && <div className="tmemfail" data-memory-failed>{failed}</div>}
      <Tree at={at} sel={sel} name={name} find={find.trim().toLowerCase()} pick={pick} />
    </section>
  );
}

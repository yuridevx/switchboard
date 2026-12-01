// «Документы» — всё, чем человек управляет проектом: устав, правила, дизайны, эталоны, срезы, источники. Каждый документ —
// визуальная страница для человека: её рисует агент, и живёт она по правилам
// дизайн-документа — правка агента жёлтая, «прочитал» — клавиша A, «да» закрепляет, «нет» убирает. Часть документа закреплена
// (замок: меняет только слово человека, держит проверка), предложена (жёлтая, ждёт слова) или свободна (агент меняет сам).
// Закреплённое и есть источник: у части видно, чьим словом и в каком разговоре она закреплена. Документ можно закрепить целиком —
// тогда агент его только уточняет. Документ без закреплённого свободен: такой срез — одноразовый.
// У документа три вида: страница; версия для агента — текст, который складывает служба; связи и журнал — что его страница
// показывает и где показаны его части, схема вида, версии и что с ним делали. Оглавление места для агента складывается само —
// из имён и описаний документов. Экран — три колонки одной работы.
// Слева — структура проекта, как файлы: места (система → группа) и документы на своих местах; документы, которых сотни, — в месте;
// сверху — поиск по именам, описаниям, тегам и частям. В центре — одно: место или документ. Справа — рабочая сессия: разговор
// с тем, кто рисует страницы. Человек просит показать, говорит у элемента страницы, как должно быть, и там же говорит «да» или
// «нет»; слова копятся над полем ввода и применяются разом — «Закрепить изменения».
import {
  PART_WORD, docBook, docGet, docGrep, docList, docLog, docSay, docsSite, factoryGet, fixed, message, peopleList, siteDb, siteGet, ticketList, under,
  type Entity, type EntityState, type KindDef, type Part, type Say, type SessionRow, type Ticket,
} from "@sb/protocol";
/** Обязательные блоки вида, которых нет на странице документа, — из замечаний службы. */
const lacks = (row: Entity) => (row.notes ?? []).flatMap((n) => (n.block ? [n.block] : []));
import { Menu } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconArrowUpRight, IconChevronDown, IconChevronRight, IconHistory, IconHourglassEmpty, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconLock, IconLockOpen, IconMap2, IconMarkdown, IconMessage, IconPhoto, IconRobot, IconSearch, IconSelector, IconTarget, IconX } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { newPath } from "../shell/NewSession.tsx";
import { act } from "../api.ts";
import { api } from "../api.ts";
import { Failed, Lamp, useCall, useLabels } from "../common.tsx";
import { STATE_LAMP } from "../lib/factory.ts";
import { getLocal, setLocal, useLocal } from "../lib/local.ts";
import { useSplit } from "../lib/Split.tsx";
import { ago } from "../lib/time.ts";
import { Chat } from "../session/Conversation.tsx";
import { useFleet } from "../store/fleet.ts";
import { ListPage, LogPage, LogRows, MapPage, NotesPage, SessionPage, TagPage, listOf } from "./docs/pages.tsx";
import { DocRow, EVERY, Glyph, asPattern, Line, ORDER, OVERVIEW, Tile, DocsProvider, byPart, byState, onKey, overviewsOf, parentOf, stateWord, useDocs, wholeKey, wordKey, type Note, type Overview, type DocsCtx, type Words } from "./docs/shared.tsx";

/** Значки обзоров проекта в шапке структуры. */
const VIEW_ICON: Record<string, typeof IconHistory> = { wait: IconHourglassEmpty, log: IconHistory, map: IconMap2, session: IconRobot };
/** Работа места — тикеты: показана рядом с видами сущностей. */
const WORK = "~work";
const SIGN: Record<Say, string> = { yes: "+", drop: "−" };
const pathUp = (place: string) => (place ? place.split("/").map((_, i, a) => a.slice(0, i + 1).join("/")) : []);
const Tiles = ({ list, kind, open }: { list: Entity[]; kind: KindDef | undefined; open: (e: Entity) => void }) => (
  <span className="etiles">{list.map((r) => <button key={r.id} type="button" className={`etile ${r.state}`} title={`${r.title}: ${stateWord(kind, r.state)}`} aria-label={r.title} onClick={() => open(r)} />)}</span>
);
/** Плитка словами: сколько документов в ряду и сколько из них не в порядке — словом состояния из устава. Читается без наведения. */
const Count = ({ list, kind }: { list: Entity[]; kind: KindDef | undefined }) => {
  const off = list.filter((r) => r.state === "bad").length;
  return <span className="ecount">{list.length > 0 && list.length}{off > 0 && <> · <b>{off} {stateWord(kind, "bad")}</b></>}</span>;
};
const Quality = ({ q }: { q: number }) => <span className="equal"><i style={{ width: `${Math.round(q * 100)}%` }} /><b>{q.toFixed(2).replace(".", ",")}</b></span>;

/** Сколько сущностей видно и без обзора: больше — сверху встаёт плитка состояний и отбор по состоянию. */
const MANY = 12;

/** Сущности самого места одной карточкой: строки — сначала те, что требуют внимания. Когда их много, над строками плитка
 *  состояний одним взглядом и отбор по состоянию словами устава; когда мало — только строки. */
function EntityList({ rows, kind }: { rows: Entity[]; kind: KindDef }) {
  const t = useDocs();
  const [only, setOnly] = useState<EntityState | null>(null);
  useEffect(() => setOnly(null), [kind.name]);
  const present = ORDER.filter((s) => rows.some((r) => r.state === s)), many = rows.length > MANY;
  const shown = (only && many ? rows.filter((r) => r.state === only) : rows).slice(0, 300);
  const open = (e: Entity) => t.toPage(e.id, shown.map((r) => r.id));
  return (
    <div className="elist" data-kind={kind.name}>
      {many && (
        <div className="ehere">
          <Tiles list={rows} kind={kind} open={open} />
          {present.length > 1 && (
            <nav className="ctypes" role="tablist" aria-label="Состояние">
              <button type="button" role="tab" aria-selected={!only} onClick={() => setOnly(null)}>Все</button>
              {present.map((s) => <button key={s} type="button" role="tab" aria-selected={only === s} onClick={() => setOnly(s)}><Tile state={s} /> {stateWord(kind, s)}</button>)}
            </nav>
          )}
        </div>
      )}
      {/* каждый документ — строкой с превью своей страницы, как документы места */}
      <section className="drows">
        {shown.map((r) => (
          <DocRow key={r.id} doc={r} attrs={{ "data-entity": r.id }} open={() => open(r)} mark={<Tile state={r.state} />} sub={r.note}>
            {r.quality != null && <Quality q={r.quality} />}
            <span className="vkind">{stateWord(kind, r.state)}</span>
            <span className="fwhen">{r.at ? ago(r.at) : ""}</span>
          </DocRow>
        ))}
        {rows.length > 300 && !only && <span className="muted">и ещё {rows.length - 300}</span>}
      </section>
    </div>
  );
}

/** Работа места: его тикеты дорожками состояния. */
function Work({ tickets, who, open }: { tickets: Ticket[]; who: (t: Ticket) => string; open: (t: Ticket) => void }) {
  const lanes: Array<[string, Ticket[]]> = [
    ["В работе", tickets.filter((t) => t.state === "work")], ["Встало", tickets.filter((t) => t.state === "stop")], ["В очереди", tickets.filter((t) => t.state === "ready" || t.state === "wait")],
    ["Сделано", tickets.filter((t) => t.state === "done").slice(0, 30)],
  ];
  return (
    <div className="elist" data-work>
      {lanes.filter(([, list]) => list.length).map(([word, list]) => (
        <section key={word} className="erows" aria-label={word}>
          <b>{word}</b>
          {list.map((t) => (
            <div key={t.id} className="erow" role="button" tabIndex={0} data-ticket={t.id} onClick={() => open(t)} onKeyDown={onKey(() => open(t))}>
              <span className={`lamp ${t.dropped ? "stopped" : STATE_LAMP[t.state]}`} />
              <span className="erow-t"><b>{t.id}</b> {t.title}</span>
              <span className="chip">{who(t)}</span>
              <span className="muted erow-n trunc">{t.why ?? t.session ?? ""}</span>
              <span className="fwhen">{ago(t.moved)}</span>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** Документы места по порядку видов — как их назвал устав фабрики. */
const useRank = () => {
  const { kinds } = useDocs();
  return (e: Entity) => { const i = kinds.findIndex((k) => k.name === e.kind); return i >= 0 ? i : 99; };
};

/** Структура проекта, как файлы: места раскрываются, документы лежат на своих местах. Знаки документа и места: комментарии ждут
 *  отправки, нарушено, ждёт слова, замок — есть закреплённое. Документ без замка свободен: агент меняет его сам.
 *  find — слова поиска: вместо дерева — найденные службой документы всего проекта: по именам, описаниям, тегам и частям. */
/** Текст документа для агента целиком: служба отдаёт его частями в пределе ответа, экран дочитывает по «дальше с». */
function useAgentText(input: { project: string; doc: string; rev?: number } | null) {
  return useQuery({
    queryKey: [docGet.name, input], enabled: input !== null, retry: false,
    queryFn: async () => {
      const md: string[] = [];
      for (let from: number | undefined = 1; from !== undefined;) {
        const got: { md: string; next?: number } = await api.call(docGet, { ...input!, from });
        md.push(got.md);
        from = got.next;
      }
      return md.join("\n");
    },
  });
}

function Tree({ at, sel, name, find, pick }: { at: string; /** выбранная строка: место или документ */ sel: string; name: string; find: string; /** смена проекта — у имени корня */ pick?: React.ReactNode }) {
  const t = useDocs(), rank = useRank();
  const [opened, setOpened] = useLocal<string[]>(`docs.open.${t.project}`, []);
  const found = useCall(docGrep, find ? { project: t.project, pattern: asPattern(find), mode: "docs" } : null);
  // место на пути к открытому раскрывается само
  useEffect(() => {
    const add = pathUp(at).filter((p) => !opened.includes(p));
    if (add.length) setOpened([...opened, ...add]);
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  const docs = t.rows.filter((r) => !t.many(r.kind)).sort((a, b) => rank(a) - rank(b));
  // полоска состояний места — по первому виду, которого сотни
  const mass = t.kinds.find((k) => k.many)?.name, things = t.rows.filter((r) => r.kind === mass);
  // где лежат комментарии, что ждут отправки: документ и его место
  const noted = t.notes.flatMap((n) => { const r = t.rows.find((x) => x.id === n.page); return r ? [{ page: r.id, place: r.place }] : []; });
  const out: React.ReactNode[] = [];
  const docRow = (p: Entity, level: number, where?: boolean) => {
    const mine = t.said.filter((s) => s.doc === p.id);
    return (
      <button key={"p:" + p.id} type="button" className={`tnode tfile${sel === "page:" + p.id ? " sel" : ""}`} style={{ paddingLeft: 12 + level * 12 }} data-page={p.id} title={p.about ?? undefined} onClick={() => t.toPage(p.id)}>
        <Glyph data={p.kind === OVERVIEW} />
        <span className="trunc">{p.title}</span>
        {where && <span className="tpath trunc">{t.titleOf(p.place)}</span>}
        {noted.some((n) => n.page === p.id) && <IconMessage size={13} stroke={1.8} className="tnoted" />}
        {mine.some((s) => s.state === "bad") && <i className="tmark bad" />}
        {p.state === "ask" && <i className="tmark ask" />}
        {mine.some(fixed) && <span className="tlock" />}
      </button>
    );
  };
  if (find) {
    const hits = (found.data?.found ?? []).flatMap((f) => t.rows.find((r) => r.id === f.doc) ?? []).sort((a, b) => rank(a) - rank(b));
    return (
      <nav className="ttree scroll" aria-label="Найдено" {...(found.data ? { "data-found": hits.length } : {})}>
        {hits.length ? hits.slice(0, 80).map((p) => docRow(p, 0, true)) : found.data && <span className="tnone tnofound">Ничего не найдено</span>}
      </nav>
    );
  }
  const placeRow = (place: string, title: string, level: number) => {
    const mine = t.said.filter((s) => under(place, s.place)), n: Partial<Record<EntityState, number>> = {};
    for (const e of things) if (under(place, e.place)) n[e.state] = (n[e.state] ?? 0) + 1;
    const fold = place !== "" && (t.places.some((g) => parentOf(g.path) === place) || docs.some((p) => p.place === place)), on = opened.includes(place);
    const signs = (
      <>
        {noted.some((x) => under(place, x.place)) && <IconMessage size={13} stroke={1.8} className="tnoted" />}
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

/** Шапка страницы — одна плоская строка: путь, имя и то, что ставит страница. Не помещается — сжимаются путь и источник. */
function PageHead({ up, title, children }: { up: string[]; title: string; children?: React.ReactNode }) {
  const t = useDocs();
  return (
    <header className="tphead">
      <nav className="tcrumbs" aria-label="Выше">{up.map((p) => <button key={p || "~"} type="button" onClick={() => t.toPlace(p)}>{t.titleOf(p)}</button>)}</nav>
      <h2>{title}</h2>
      {children}
    </header>
  );
}
/** Из чего и кем построена страница — коротко: у пути остаются два последних звена, целиком он в подсказке. */
const brief = (s: string) => (s.includes("/") && !s.includes(" ") ? s.split("/").slice(-2).join("/") : s);

/** Шапка места: путь мест над именем — по нему идут вверх; справа — то, что ставит место. */
function Head({ up, title, about, children }: { up: string[]; title: string; /** что это за место — строкой из реестра */ about?: string | null; children?: React.ReactNode }) {
  const t = useDocs();
  return (
    <header className="thead">
      {up.length > 0 && <nav className="tcrumbs" aria-label="Выше">{up.map((p) => <button key={p || "~"} type="button" onClick={() => t.toPlace(p)}>{t.titleOf(p)}</button>)}</nav>}
      <div className="thead-row"><h2>{title}</h2><span className="grow" />{children}</div>
      {about && <p className="tdesc">{about}</p>}
    </header>
  );
}

/** Виды одного и того же: страница — для человека; версия для агента — текст; у документа ещё связи и журнал. */
type View = "page" | "agent" | "info";
function Views({ value, pick, info }: { value: View; pick: (v: View) => void; /** третий вид есть только у документа */ info?: boolean }) {
  return (
    <span className="tforms" role="tablist" aria-label="Вид">
      <button type="button" role="tab" aria-selected={value === "page"} aria-label="Страница" title="Страница — для человека" onClick={() => pick("page")}><IconPhoto size={16} stroke={1.6} /></button>
      <button type="button" role="tab" aria-selected={value === "agent"} aria-label="Версия для агента" title="Версия для агента — текст, который складывает служба" onClick={() => pick("agent")}><IconMarkdown size={16} stroke={1.6} /></button>
      {info && <button type="button" role="tab" aria-selected={value === "info"} aria-label="Связи и журнал" title="Связи и журнал: что показывает, где показан, схема вида, версии, откуда что взялось" onClick={() => pick("info")}><IconHistory size={16} stroke={1.6} /></button>}
    </span>
  );
}
/** То, что читает агент: текст как есть. Человек его только смотрит — слово он говорит на странице. */
const AgentText = ({ id, md }: { id: string; md: string | undefined }) => <div className="scroll tagent"><pre data-agent={id}>{md ?? ""}</pre></div>;

/** Текст без разметки — для миниатюры. */
const bare = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^#+\s*/gm, "").replace(/\|[-| ]+\|/g, " ").replace(/[*`|]/g, " ").replace(/\s+/g, " ").trim();

/** Превью обзора: у списка — первое, что в нём сейчас стоит, у остальных — одна строка, что это. */
function TextThumb({ v }: { v: Overview }) {
  const t = useDocs();
  const spec = v.spec.view === "list" ? v.spec : undefined, listed = spec ? listOf(t, spec, v) : [];
  // список документов (эталоны на ревью) называет документы, список частей — сами части
  const word = (s: Part) => (spec?.thumbs ? t.rows.find((r) => r.id === s.doc)?.title ?? s.title : bare(s.title).slice(0, 110));
  return (
    <div className="vtext">
      {listed.length ? listed.slice(0, 7).map((s) => <p key={s.id} className={s.state}><i className="tmark ask" />{word(s)}</p>) : <p className="free">{v.about}</p>}
    </div>
  );
}

/** Обзор на месте документа: шапка — только место и имя. Ни замка, ни версий, ни вида для агента у обзора нет. */
function OverviewPage({ v }: { v: Overview }) {
  return (
    <>
      <PageHead up={[v.place]} title={v.title}>
        <span className="tkindw">обзор</span>
      </PageHead>
      {v.spec.view === "list" ? <ListPage spec={v.spec} row={v} /> : v.spec.view === "map" ? <MapPage row={v} /> : v.spec.view === "session" ? <SessionPage /> : <LogPage row={v} />}
    </>
  );
}

/** Документ или обзор места строкой: превью, имя с замком, если в нём есть закреплённое, описание одной строкой, вид
 *  и то, что требует внимания. */
function DocCard({ v }: { v: Entity }) {
  const t = useDocs();
  const on = t.said.filter((s) => s.doc === v.id), waits = on.filter((s) => s.state === "ask").length, broken = on.filter((s) => s.state === "bad").length;
  const view = t.views.find((x) => x.id === v.id);
  // превью перечитывается, когда в документе что-то закрепили или предложили
  return (
    <DocRow doc={v} cls={`vcard${v.state === "ask" ? " ask" : ""}`} attrs={{ "data-view": v.id }} open={() => t.toPage(v.id)} mark={on.some(fixed) && <span className="tlock" />} sub={v.about}
      fresh={on.map((s) => s.id + s.state).join()} thumb={view && <TextThumb v={view} />}>
      {waits > 0 && <span className="schip ask">ждут слова: {waits}</span>}
      {broken > 0 && <span className="schip bad">нарушено: {broken}</span>}
      {(v.notes?.length ?? 0) > 0 && <span className="schip bad" title={v.notes!.map((n) => n.text).join("\n")}>замечания</span>}
      <span className="vkind">{t.kindOf(v)}</span>
      <span className="fwhen">{v.at ? ago(v.at) : ""}</span>
    </DocRow>
  );
}

/** Место: что закреплено в его документах, сами документы и то, что лежит внутри. Второй вид места — оглавление для агента:
 *  служба складывает его сама из имён и описаний документов. */
function Place({ at, tickets, posts }: { at: string; tickets: Ticket[]; posts: Record<string, { title?: string }> }) {
  const t = useDocs(), rank = useRank();
  const go = useNavigate();
  const [kindPick, setKind] = useLocal("docs.kind", "");
  const [tag, setTag] = useState("");
  const [view, setView] = useState<View>("page");
  const index = useCall(docList, view === "agent" ? { project: t.project, place: at } : null);
  // документы, которых сотни: плиткой и списком, сначала те, что требуют внимания
  const things = useMemo(() => t.rows.filter((r) => t.many(r.kind)).sort((a, b) => byState(a, b) || (a.quality ?? 2) - (b.quality ?? 2) || a.title.localeCompare(b.title, "ru")), [t.rows, t.kinds]); // eslint-disable-line react-hooks/exhaustive-deps
  const below = things.filter((e) => under(at, e.place));
  const present = t.kinds.filter((k) => below.some((e) => e.kind === k.name));
  // работа места — тикеты, чей предмет (key) — это место или место ниже
  const workHere = tickets.filter((x) => x.key !== undefined && (at === "" ? t.places.some((g) => x.key === g.path) : under(at, x.key)));
  const kind = kindPick === WORK && workHere.length ? WORK : (present.find((k) => k.name === kindPick) ?? present[0])?.name ?? (workHere.length ? WORK : "");
  const k = t.kinds.find((x) => x.name === kind);
  const ofKind = below.filter((e) => e.kind === kind);
  const tags = [...new Set(ofKind.flatMap((e) => e.tags ?? []))].sort((a, b) => a.localeCompare(b, "ru"));
  const tagOn = tags.includes(tag) ? tag : "";
  const shown = tagOn ? ofKind.filter((e) => e.tags?.includes(tagOn)) : ofKind;
  const kids = t.places.filter((g) => parentOf(g.path) === at);
  const here = shown.filter((e) => e.place === at);
  const docs = [...t.rows.filter((r) => !t.many(r.kind) && r.place === at).sort((a, b) => rank(a) - rank(b)), ...t.views.filter((v) => v.place !== "" && v.place === at)];
  // целиком закреплённый документ виден замком на своей карточке; строками стоят части
  const own = t.said.filter((s) => s.place === at && !s.whole && !t.many(t.rows.find((r) => r.id === s.doc)?.kind ?? "")).sort(byPart);
  const up = at ? ["", ...pathUp(at).slice(0, -1)] : [];
  // закреплённое выше действует и здесь: по знаку на место — от ближнего к проекту, состояния плиткой
  const ups = [...up].reverse().map((place) => [place, t.said.filter((s) => s.place === place && !s.whole).sort(byPart)] as const).filter(([, held]) => held.length);
  const docOf = (s: Part) => t.rows.find((r) => r.id === s.doc);
  const head = <Head up={up} title={t.titleOf(at)} about={t.places.find((g) => g.path === at)?.about}><Views value={view} pick={setView} /></Head>;
  if (view === "agent") return <div className="tplace-agent" data-at={at || "~"}><div className="thub thub-head">{head}</div><AgentText id={`at:${at}`} md={index.data?.index} /></div>;
  return (
    <div className="scroll thub" data-at={at || "~"}>
      {head}

      {/* закреплённое места: части его документов — что ждёт слова и что закреплено; строка открывает свой документ и показывает
          часть на его странице; что закреплено выше и действует здесь — знаками состояний */}
      <div className="gist here" role="list" aria-label="Закреплено здесь">
        {own.map((s) => <Line key={s.id} s={s} open={() => t.toPage(s.doc, undefined, s.id)} where={{ title: docOf(s)?.title ?? s.doc, go: () => t.toPage(s.doc, undefined, s.id) }} />)}
        {(ups.length > 0 || !own.length) && (
          <div className="tups">
            <span className="tnone">{own.length ? "Сверху действует" : ups.length ? "Здесь ничего не закреплено. Сверху действует" : "Здесь ничего не закреплено"}</span>
            {ups.map(([place, held]) => (
              <button key={place || "~"} type="button" data-up={place || "~"} onClick={() => t.toPlace(place)}>
                {t.titleOf(place)}
                <span className="etiles">{held.map((s) => <i key={s.id} className={`etile ${s.state}`} title={`${s.title}: ${PART_WORD[s.state]}`} />)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {docs.length > 0 && <div className="drows tdocs" role="list" aria-label="Документы места">{docs.map((v) => <DocCard key={v.id} v={v} />)}</div>}

      {(present.length > 0 || workHere.length > 0) && (
        <div className="tpick">
          {present.length + (workHere.length ? 1 : 0) > 1 ? (
            <nav className="ctypes" role="tablist" aria-label="Вид">
              {present.map((x) => <button key={x.name} type="button" role="tab" aria-selected={kind === x.name} onClick={() => setKind(x.name)}>{x.title}</button>)}
              {workHere.length > 0 && <button type="button" role="tab" aria-selected={kind === WORK} onClick={() => setKind(WORK)}>Работа</button>}
            </nav>
          ) : <h3 className="tkind">{kind === WORK ? "Работа" : k?.title}</h3>}
          {tags.length > 0 && <nav className="ttags" aria-label="Тег">{tags.map((x) => <button key={x} type="button" aria-pressed={tagOn === x} onClick={() => setTag(tagOn === x ? "" : x)}>{x}</button>)}</nav>}
        </div>
      )}
      {kind === WORK ? <Work tickets={workHere} who={(x) => (x.to ? posts[x.to]?.title ?? x.to : "бэклог")} open={(x) => go(`/factory/${t.project}/t/${x.id}`)} /> : (
        <>
          {kids.length > 0 && (
            <section className="tkids" aria-label="Внутри">
              {kids.map((g) => {
                const place = g.path, held = t.said.filter((s) => under(place, s.place)), mine = shown.filter((e) => under(place, e.place));
                return (
                  <div key={place} className="egroup" data-group={place}>
                    <button type="button" className="tkid" onClick={() => t.toPlace(place)}>
                      <span className="trunc">{g.title}</span>
                      {held.some((s) => s.state === "bad") && <i className="tmark bad" />}
                      {held.some((s) => s.state === "ask") && <i className="tmark ask" />}
                      {held.some(fixed) && <span className="tlock" />}
                    </button>
                    <Count list={mine} kind={k} />
                    <Tiles list={mine} kind={k} open={(e) => t.toPage(e.id, mine.map((r) => r.id))} />
                  </div>
                );
              })}
            </section>
          )}
          {here.length > 0 && k && <EntityList rows={here} kind={k} />}
        </>
      )}
    </div>
  );
}

type FromPage = { sb?: string; id?: string | null; to?: string; href?: string; word?: Say | null } | null;
/** Комментарии человека к элементам страниц, которые он ещё не отправил сессии: строки базы сайта. */
const NOTES_SQL = "SELECT id, page, label, text FROM sb_comments WHERE ticket IS NULL ORDER BY id";
/** Одна ли это страница сайта: тот же файл и то же имя страницы в адресе. */
const samePage = (a: URL, b: URL) => a.pathname === b.pathname && (a.searchParams.get("page") ?? a.search) === (b.searchParams.get("page") ?? b.search);

/** Связи и журнал документа — сведениями, не картинкой: что это за документ, схема его вида (какие блоки обязаны быть на
 *  странице и каких нет), что его страница показывает из других документов и где показаны его части, на что он ссылается
 *  и кто на него, и журнал — версии, предложения, слова человека, исходы проверок и откуда они. */
function InfoView({ row }: { row: Entity }) {
  const t = useDocs();
  const log = useCall(docLog, { project: t.project, doc: row.id });
  const k = t.kinds.find((x) => x.name === row.kind), mine = t.said.filter((s) => s.doc === row.id);
  const title = (id: string) => t.rows.find((r) => r.id === id)?.title ?? id;
  const shows = t.refs.filter((r) => r.from === row.id && r.part).flatMap((r) => { const p = t.said.find((s) => s.id === r.part); return p ? [p] : []; });
  const shownIn = t.refs.flatMap((r) => { const p = r.part ? mine.find((s) => s.id === r.part) : undefined; return p ? [{ from: r.from, p }] : []; });
  const to = t.refs.flatMap((r) => (r.from === row.id && r.to ? [r.to] : [])), back = t.refs.filter((r) => r.to === `page/${row.id}`).map((r) => r.from);
  const jump = (addr: string) => (addr.startsWith("page/") ? t.toPage(addr.slice(5)) : t.toPlace(addr.replace(/^at\/?/, "")));
  const name = (addr: string) => (addr.startsWith("page/") ? title(addr.slice(5)) : t.pathOf(addr.replace(/^at\/?/, "")));
  const group = (word: string, key: string, rows: React.ReactNode[]) => rows.length > 0 && <div className="tlink-g" data-links={key}><b>{word}</b>{rows}</div>;
  return (
    <div className="scroll tinfo" data-info={row.id}>
      {row.about && <p className="tdesc">{row.about}</p>}
      {(k?.must?.length ?? 0) > 0 && (
        <div className="tschema" role="list" aria-label="Схема вида">
          {k!.must!.map((m) => <span key={m.name} role="listitem" className={`schip ${lacks(row).includes(m.name) ? "bad" : "ok"}`} data-must={m.name}>{lacks(row).includes(m.name) ? "нет: " : ""}{m.title}</span>)}
        </div>
      )}
      {shows.length + shownIn.length + to.length + back.length > 0 && (
        <section className="tlinks" aria-label="Связи">
          {group("Показывает из других документов", "shows", shows.map((p) => <button key={p.id} type="button" className="tlink" onClick={() => t.toPage(p.doc, undefined, p.id)}><span className="tlock" /><span className="tlink-t">{p.title}</span><span className="muted">{title(p.doc)}</span></button>))}
          {group("Его части показаны в", "shown", shownIn.map(({ from, p }) => <button key={from + p.id} type="button" className="tlink" onClick={() => t.toPage(from, undefined, p.id)}><span className="tlink-t">{title(from)}</span><span className="muted">{p.title}</span></button>))}
          {group("Ссылается на", "to", to.map((a) => <button key={a} type="button" className="tlink" onClick={() => jump(a)}><span className="tlink-t">{name(a)}</span></button>))}
          {group("На него ссылаются", "back", back.map((id) => <button key={id} type="button" className="tlink" onClick={() => t.toPage(id)}><span className="tlink-t">{title(id)}</span></button>))}
        </section>
      )}
      {log.error ? <Failed error={log.error} retry={() => void log.refetch()} /> : log.data && <LogRows log={log.data.log} own />}
    </div>
  );
}

/** Документ — визуальная страница: её рисует агент или пульт по данным. Части документа стоят на ней выносками; всё о части
 *  страница узнаёт у службы сама, а слово человека о ней передаёт экрану — оно встаёт в изменения. Экран говорит странице
 *  только то, что знает он один: какие слова уже сказаны и какие разговоры можно открыть. Комментарии человек пишет на
 *  странице; они копятся, а отправляет их экран — сессии, которую он выбрал. В шапке — теги, замок «целиком» и ещё два вида
 *  документа: версия для агента и связи с журналом. Прежняя версия открывается из журнала.
 *  bind — страница отдаёт экрану свой вход; onNotes — комментарии изменились. */
function DocView({ row, bind, onNotes }: { row: Entity; bind: (tell: ((m: object) => void) | null) => void; onNotes: () => void }) {
  const t = useDocs();
  const now = useRef(t);
  now.current = t;
  const from = useLocation().state as { among?: string[]; sel?: string; rev?: number } | null, among = from?.among;
  // прежняя версия: её страница и её текст — из службы
  const old = from?.rev && from.rev !== (row.rev ?? 1) ? from.rev : undefined;
  const past = useAgentText(old ? { project: t.project, doc: row.id, rev: old } : null);
  const agentDoc = useAgentText(old ? null : { project: t.project, doc: row.id });
  const url = row.page ? t.urlOf(row.page) : undefined;
  const frame = useRef<HTMLIFrameElement>(null);
  const [view, setView] = useState<View>("page");
  // прежняя версия — её текст: страницу прежней версии сайт не хранит
  const shown: View = old ? "agent" : view;
  // часть, с которой документ открыт (из закреплённого места, списка или журнала): страница покажет её, как только расставит выноски
  const want = useRef(from?.sel);
  // прежняя версия открывается страницей, из какого бы вида её ни позвали
  useEffect(() => { if (old) setView("page"); }, [old]);
  const tell = (m: object) => frame.current?.contentWindow?.postMessage(m, "*");
  /** Что знает только экран: какие слова человек уже сказал (о документе целиком — на его части) и какие разговоры можно открыть. */
  const pend = () => {
    const { words, said, talks } = now.current;
    const mine = Object.fromEntries(Object.entries(words).flatMap(([key, w]) => { const id = key.startsWith("doc:") ? said.find((s) => s.whole && wordKey(s) === key)?.id : key; return id ? [[id, w]] : []; }));
    return { sb: "pend", words: mine, talks };
  };
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as FromPage;
      if (!m || !frame.current || e.source !== frame.current.contentWindow) return;
      const { toPage, toPlace, toTalk, word, said, rows, urlOf } = now.current;
      if (m.sb === "ready") {
        tell(pend());
        if (want.current) { tell({ sb: "sel", id: want.current }); want.current = undefined; }
      }
      else if (m.sb === "word" && m.id) { const p = said.find((s) => s.id === m.id); word(p ? wordKey(p) : m.id, m.word ?? null); }
      else if (m.sb === "to" && m.to?.startsWith("talk/")) toTalk(m.to.slice(5));
      else if (m.sb === "to" && m.to) (m.to.startsWith("page/") ? toPage(m.to.slice(5)) : toPlace(m.to.replace(/^at\/?/, "")));
      else if (m.sb === "to" && m.href) {
        // обычная ссылка страницы на другую страницу сайта: открывается документом реестра, незнакомая — в новой вкладке
        const to = new URL(m.href), hit = rows.find((r) => { const u = r.page ? urlOf(r.page) : undefined; return !!u && samePage(new URL(u), to); });
        if (hit) toPage(hit.id); else window.open(m.href, "_blank", "noopener");
      }
      else if (m.sb === "notes") onNotes();
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!url) return;
    bind(tell);
    return () => bind(null);
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  // страница узнаёт, что человек решил и что закреплённое или связи изменились
  useEffect(() => tell(pend()), [t.words, t.talks]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => tell({ sb: "fresh" }), [t.said, t.refs]); // eslint-disable-line react-hooks/exhaustive-deps

  const k = t.kinds.find((x) => x.name === row.kind), i = among?.indexOf(row.id) ?? -1;
  const mine = t.said.filter((s) => s.doc === row.id);
  // что ждёт слова в этом документе: его предложения и те, что его страница показывает из других документов
  const asks = t.said.filter((s) => s.state === "ask" && !t.words[wordKey(s)] && (s.doc === row.id || t.refs.some((r) => r.from === row.id && r.part === s.id)));
  // замок «целиком»: документ — источник, агент его только уточняет. Слово о нём копится и применяется со всеми
  const locked = mine.some((s) => s.whole && fixed(s)), key = wholeKey(row.id), said = t.words[key];
  const lock = () => t.word(key, said ? null : locked ? "drop" : "yes");
  return (
    <>
      <PageHead up={[row.place]} title={row.title}>
        {mine.some(fixed) && <span className="tlock" role="img" aria-label="Есть закреплённое" title="В документе есть закреплённое" />}
        <span className="tkindw">{t.kindOf(row)}</span>
        {k?.states && <span className={`tstate ${row.state}`}>{stateWord(k, row.state)}</span>}
        {row.quality != null && <Quality q={row.quality} />}
        {k?.states && row.note && <span className="tclip second"><span className="tsub">{row.note}</span></span>}
        {lacks(row).length > 0 && <span className="schip bad" data-lacks title="Схема вида: каких блоков нет на странице">нет: {k?.must?.filter((m) => lacks(row).includes(m.name)).map((m) => m.title).join(", ")}</span>}
        {(row.notes ?? []).some((n) => !n.block) && <span className="schip bad" data-notes title={row.notes!.filter((n) => !n.block).map((n) => n.text).join("\n")}>замечания: {row.notes!.filter((n) => !n.block).length}</span>}
        {(row.tags?.length ?? 0) > 0 && <span className="tclip">{row.tags!.slice(0, 3).map((x) => <button key={x} type="button" className="ttag" data-tag={x} title={`Все документы проекта с тегом «${x}»`} onClick={() => t.toTag(x)}>{x}</button>)}</span>}
        <span className="grow" />
        {row.made && <span className="tclip first"><span className="tmade" data-made title={`из ${row.made.from} строит ${row.made.by}`}>{brief(row.made.from)} → {brief(row.made.by)}{row.made.commit && ` · ${row.made.commit}`}{row.at ? ` · ${ago(row.at)}` : ""}</span></span>}
        {among && i >= 0 && among.length > 1 && (
          <span className="tpager" role="group" aria-label="Листать">
            <button type="button" aria-label="Предыдущий" disabled={i === 0} onClick={() => t.toPage(among[i - 1]!, among)}>‹</button>
            <span>{i + 1} из {among.length}</span>
            <button type="button" aria-label="Следующий" disabled={i === among.length - 1} onClick={() => t.toPage(among[i + 1]!, among)}>›</button>
          </span>
        )}
        {asks.length > 1 && <button type="button" className="tall" onClick={() => asks.forEach((s) => t.word(wordKey(s), "yes"))}>Да на все: {asks.length}</button>}
        <button type="button" className="twhole" aria-pressed={locked} data-pend={said} aria-label={locked ? "Снять замок с документа" : "Закрепить документ целиком"} title={locked ? "Документ закреплён целиком: агент его только уточняет. Нажмите, чтобы снять" : "Закрепить документ целиком: агент сможет только уточнять"} onClick={lock}>{locked ? <IconLock size={16} stroke={1.7} /> : <IconLockOpen size={16} stroke={1.6} />}</button>
        {!old && <Views value={view} pick={setView} info />}
      </PageHead>
      {old && <div className="tver" data-rev={old}><span>Версия {old} из {row.rev ?? 1}</span><button type="button" className="gwhere" onClick={() => t.toPage(row.id)}>К текущей</button></div>}
      {!url ? <div className="hole" hidden={shown !== "page"} />
        : <iframe ref={frame} key={url} name="sb-doc" className="siteframe" title={row.title} src={url} hidden={shown !== "page"} />}
      {shown === "agent" && ((old ? past : agentDoc).error ? <Failed error={(old ? past : agentDoc).error} retry={() => void (old ? past : agentDoc).refetch()} /> : <AgentText id={row.id} md={(old ? past : agentDoc).data} />)}
      {shown === "info" && <InfoView row={row} />}
    </>
  );
}

/** Какая сессия работает: сессии этого проекта, за ними остальные. Ей идут сообщения, комментарии и весть о закреплённом. */
function SessionPick({ value, project, onPick }: { value: string; project: string; onPick: (callsign: string) => void }) {
  const sessions = useFleet((f) => f.sessions);
  const labels = useLabels();
  const nameOf = (s: SessionRow) => labels.of(s.callsign) ?? s.title ?? s.spec.name;
  const all = Object.values(sessions).filter((s) => s.state !== "stopped" && s.state !== "failed").sort((a, b) => a.callsign.localeCompare(b.callsign));
  const mine = all.filter((s) => s.spec.project === project), rest = all.filter((s) => s.spec.project !== project);
  const item = (s: SessionRow) => (
    <Menu.Item key={s.callsign} data-session={s.callsign} fw={s.callsign === value ? 700 : undefined} leftSection={<Lamp state={s.state} />} onClick={() => onPick(s.callsign)}>
      <span className="tsess-item"><span className="trunc">{nameOf(s)}</span><span className="mono muted trunc">{s.callsign}</span></span>
    </Menu.Item>
  );
  const cur = sessions[value];
  return (
    <Menu position="bottom-start" withinPortal width={320} styles={{ dropdown: { maxHeight: "min(520px, 70vh)", overflowY: "auto" } }}>
      <Menu.Target><button type="button" className="tsess" aria-label="Рабочая сессия" title="Какая сессия работает"><span className="trunc">{cur ? nameOf(cur) : value || "Выбрать сессию"}</span><IconChevronDown size={15} stroke={1.8} /></button></Menu.Target>
      <Menu.Dropdown>
        {mine.map(item)}
        {mine.length > 0 && rest.length > 0 && <Menu.Divider />}
        {rest.map(item)}
      </Menu.Dropdown>
    </Menu>
  );
}

/** Изменения рабочей сессии — всё, что накоплено и ещё не ушло: комментарии человека к страницам (уйдут сессии одним разом)
 *  и его слова о секциях документов и о документах целиком — «да», «снять» (применятся одним разом; у каждого подписан
 *  документ). Сообщения сессии шлёт только экран:
 *  и комментарии, и весть о закреплённом — одной формой: первая строка говорит, о чём оно.
 *  about — первая строка сообщения о документе. */
function Tray({ chat, site, about, onDone }: { chat: string; site: string; about: (row: Entity) => string; onDone: () => void }) {
  const t = useDocs(), notes = t.notes, noted = new Set(notes.map((n) => n.page)).size;
  // слово о части — по её имени; слово о документе целиком — по имени документа
  type Mine = { key: string; w: Say; text: string; doc: string; sel: string | undefined; send: { part?: string; doc?: string; word: Say } };
  const mine = Object.entries(t.words).flatMap(([key, w]): Mine[] => {
    if (key.startsWith("doc:")) { const r = t.rows.find((x) => x.id === key.slice(4)); return r ? [{ key, w, text: "Документ целиком", doc: r.id, sel: undefined, send: { doc: r.id, word: w } }] : []; }
    const s = t.said.find((x) => x.id === key);
    return s ? [{ key, w, text: s.title, doc: s.doc, sel: s.id, send: { part: s.id, word: w } }] : [];
  });
  if (!mine.length && !notes.length) return null;
  const title = (id: string) => t.rows.find((r) => r.id === id)?.title ?? id;
  // комментарии — сессии: по сообщению на документ; отправленные помечаются в базе сайта именем сессии
  const send = async () => {
    for (const page of [...new Set(notes.map((n) => n.page))]) {
      const row = t.rows.find((r) => r.id === page);
      if (!(await act(message, { to: chat, text: `[${row ? about(row) : page}]\n${notes.filter((n) => n.page === page).map((n) => `«${n.label}»: ${n.text}`).join("\n")}` }))) return;
    }
    await act(siteDb, { name: site, sql: "UPDATE sb_comments SET ticket = ? WHERE ticket IS NULL", params: [chat] });
    notifications.show({ message: "Комментарии ушли сессии", color: "teal" });
    onDone();
  };
  // слова — службе документов; весть о них — сессии: что закреплено, что снято, каким тикетом ушло то, что надо свести
  const fix = async () => {
    const r = await act(docSay, { project: t.project, says: mine.map((x) => x.send) }, "Документы изменены");
    if (!r) return;
    const lines = mine.map((x) => `${SIGN[x.w]} ${x.sel ? x.text : `${title(x.doc)} — целиком`}`);
    for (const x of mine) t.word(x.key, null);
    onDone();
    await act(message, { to: chat, text: `[Закреплено]\n${lines.join("\n")}${r.ticket ? `\nтикет: ${r.ticket}` : ""}` });
  };
  return (
    <div className="tray" role="group" aria-label="Изменения">
      {notes.length > 0 && (
        <div className="tnotes" data-notes={notes.length}>
          <button type="button" className="tnotes-open" onClick={t.toNotes}><IconMessage size={14} stroke={1.7} /><span className="trunc">Комментарии: {notes.length}{noted > 1 ? `, страниц ${noted}` : ""}</span></button>
          <button type="button" className="tsend" data-send aria-label={`Отправить комментарии сессии ${chat}`} title={`Отправить комментарии сессии ${chat}`} onClick={() => void send()}>Отправить</button>
        </div>
      )}
      {mine.map((x) => (
        <div key={x.key} className="tword" data-word={x.w} data-for={x.key}>
          <span className="tlock" /><i>{SIGN[x.w]}</i>
          <span className="tword-t" role="button" tabIndex={0} onClick={() => t.toPage(x.doc, undefined, x.sel)} onKeyDown={onKey(() => t.toPage(x.doc, undefined, x.sel))}>{x.text}<small>{title(x.doc)}</small></span>
          <button type="button" aria-label="Вернуть" onClick={() => t.word(x.key, null)}>×</button>
        </div>
      ))}
      {mine.length > 0 && <button type="button" className="tgo" onClick={() => void fix()}>Закрепить изменения</button>}
    </div>
  );
}

export function Docs() {
  const { project, page: pageId, tag, "*": splat } = useParams() as { project?: string; page?: string; tag?: string; "*"?: string };
  const { pathname } = useLocation();
  const go = useNavigate();
  const qc = useQueryClient();
  const all = useCall(factoryGet, {});
  const people = useCall(peopleList, {});
  const have = all.data?.projects ?? [];
  const [last, setLast] = useLocal("docs.project", "");
  const pick = project ?? (have.find((x) => x.project === last) ?? have[0])?.project;
  useEffect(() => {
    if (!project && pick) go(`/docs/${pick}`, { replace: true });
    if (project && project !== last) setLast(project);
  }, [project, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const fac = useCall(factoryGet, pick ? { project: pick } : null);
  const def = fac.data?.factory?.def;
  // адрес страниц документов заводит служба документов при первом документе проекта: имя — по правилу договора
  const siteName = pick ? docsSite(pick) : "";
  // реестр проекта экран берёт, когда открылся и когда в журнале появилась строка: своего опроса у реестра нет
  const docs = useCall(docBook, pick && def ? { project: pick } : null);
  const has = (docs.data?.docs.length ?? 0) > 0;
  const site = useCall(siteGet, has ? { name: siteName } : null);
  // рабочая сессия: какую выбрал человек; пока не выбрал — та, что ведёт сайт фабрики. Ей идут сообщения, комментарии и весть о закреплённом
  const [picked, setPicked] = useLocal(`docs.chat.${pick ?? ""}`, "");
  const sessions = useFleet((f) => f.sessions);
  const chat = picked && sessions[picked] ? picked : site.data?.by;
  const busy = chat ? sessions[chat]?.state === "busy" : false;
  const journal = useCall(docLog, pick && def ? { project: pick } : null);
  const list = useCall(ticketList, pick && def ? { project: pick } : null, { refetch: EVERY });
  const drafts = useCall(siteDb, has ? { name: siteName, sql: NOTES_SQL } : null, { refetch: EVERY });
  // документы перечитываются по событию: конец хода рабочей сессии и новая строка журнала проекта
  const fresh = useCallback(() => { for (const k of ["doc.book", "doc.list", "doc.get", "doc.log", "doc.session", "site.db", "ticket.list"]) void qc.invalidateQueries({ queryKey: [k] }); }, [qc]);
  useEffect(() => { if (!busy) fresh(); }, [busy, fresh]);
  // единственный опрос документов: «что в журнале после строки, которую экран уже видел»; нового нет — строк ноль
  const line = journal.data?.line;
  const news = useCall(docLog, pick && def && line !== undefined ? { project: pick, after: line } : null, { refetch: EVERY });
  const seen = useRef(0);
  useEffect(() => {
    const now = news.data?.line ?? 0;
    if (line === undefined || now <= Math.max(line, seen.current)) return;
    seen.current = now;
    fresh();
  }, [news.data, line, fresh]);
  const wordsKey = `docs.words.${pick ?? ""}`;
  const [words] = useLocal<Words>(wordsKey, {});
  const [tree, setTree] = useLocal("docs.tree", true);
  const [find, setFind] = useState("");
  // границы трёх панелей тянутся; ширины хранятся долями экрана — при смене окна отношение сохраняется
  const space = useRef<HTMLDivElement>(null);
  const left = useSplit({ key: "docs.w.tree", initial: 0.17, min: 190, rest: 660, ratio: true, cssVar: "--ttree", label: "Ширина структуры" }, tree, space);
  const right = useSplit({ key: "docs.w.chat", initial: 0.26, min: 320, rest: 540, right: true, ratio: true, cssVar: "--tchat", label: "Ширина рабочей сессии" }, true, space);
  // вход открытой страницы: ей говорят, что комментарии ушли
  const page = useRef<((m: object) => void) | null>(null);
  const bind = useCallback((tell: ((m: object) => void) | null) => void (page.current = tell), []);

  const rows = useMemo(() => docs.data?.docs ?? [], [docs.data]);
  const said = useMemo(() => docs.data?.parts ?? [], [docs.data]);
  const refs = useMemo(() => docs.data?.refs ?? [], [docs.data]);
  const log = useMemo(() => journal.data?.log ?? [], [journal.data]);
  // комментарий помнит свою страницу сайта — путь файла; экран сводит её к документу, чья это страница
  const notes = useMemo(() => ((drafts.data?.rows ?? []) as unknown as Note[]).map((n) => ({ ...n, page: rows.find((r) => r.page === n.page)?.id ?? n.page })), [drafts.data, rows]);
  const talks = useMemo(() => Object.keys(sessions), [sessions]);
  // клавиши дизайн-документа работают и из пульта: C включает комментарий на открытой странице, A отмечает блок под курсором
  // прочитанным, Esc выключает комментарий — своей панели у страницы в рамке нет
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as Element | null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.code === "KeyC") page.current?.({ sb: "c" });
      else if (e.code === "KeyA") page.current?.({ sb: "a" });
      else if (e.key === "Escape") page.current?.({ sb: "c", on: false });
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
  const base = `/docs/${pick}`;
  const name = people.data?.projects.find((x) => x.id === pick)?.name ?? pick ?? "";
  const ctx = useMemo<DocsCtx>(() => {
    const kinds: KindDef[] = def?.kinds ?? [], places = def?.places ?? [];
    const titleOf = (place: string) => (place ? places.find((p) => p.path === place)?.title ?? place.split("/").pop()! : name);
    return {
      project: pick ?? "", rows, places, views: overviewsOf(rows, kinds, places), said, refs, log, kinds, tagDefs: def?.tags ?? [], words, talks,
      word: (id, w) => { const next = { ...getLocal<Words>(wordsKey, {}) }; if (w) next[id] = w; else delete next[id]; setLocal(wordsKey, next); },
      toPlace: (place) => go(place ? `${base}/at/${place}` : `${base}/at`),
      toPage: (id, among, sel, rev) => go(`${base}/page/${id}`, among || sel || rev ? { state: { among, sel, rev } } : undefined),
      toTag: (x) => go(`${base}/tag/${encodeURIComponent(x)}`),
      toTalk: (session) => { if (session !== chat) setPicked(session); },
      titleOf, pathOf: (place) => (place ? pathUp(place).map(titleOf).join(" / ") : name),
      urlOf: (p) => (site.data ? new URL(p, new URL(site.data.url, location.href)).href : undefined),
      kindOf: (e) => (e.kind === OVERVIEW ? "обзор" : kinds.find((k) => k.name === e.kind)?.one ?? ""),
      many: (kind) => !!kinds.find((k) => k.name === kind)?.many,
      notes, toNotes: () => go(`${base}/notes`),
      dropNote: (id) => void act(siteDb, { name: siteName, sql: "DELETE FROM sb_comments WHERE id = ? AND ticket IS NULL", params: [id] }).then(() => { fresh(); page.current?.({ sb: "fresh" }); }),
    };
  }, [pick, rows, said, refs, log, def, words, talks, chat, name, site.data, base, notes]); // eslint-disable-line react-hooks/exhaustive-deps

  // документ, который рабочая сессия только что нарисовала, открывается сам: сессия его показывает. Узнаётся по журналу:
  // новая строка «нарисовал» первой версии от этой сессии
  const known = useRef<{ project: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!journal.data || !pick) return;
    const was = known.current, ids = new Set(log.map((e) => e.id));
    const drawn = was?.project === pick ? log.find((e) => !was.ids.has(e.id) && e.what === "drew" && e.rev === 1 && e.who === chat) : undefined;
    // строка журнала пришла раньше самого документа — подождём его: строка остаётся неучтённой
    if (drawn && !rows.some((r) => r.id === drawn.doc)) ids.delete(drawn.id);
    known.current = { project: pick, ids };
    // документ с предложением не открывается: предложение и так встало в закреплённое его места и ждёт слова там
    if (drawn && ids.has(drawn.id) && !said.some((s) => s.doc === drawn.doc && s.state === "ask")) ctx.toPage(drawn.doc);
  }, [log, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  if (all.error) return <Failed error={all.error} retry={() => void all.refetch()} />;
  if (fac.error) return <Failed error={fac.error} retry={() => void fac.refetch()} />;
  if (!pick || !def) return <div className="hole">{all.data && !have.length ? "Проектов с уставом нет." : null}</div>;

  const view = pageId ? ctx.views.find((v) => v.id === pageId) : undefined;
  const row = pageId ? rows.find((r) => r.id === pageId) ?? view : undefined;
  const at = pageId ? row?.place ?? "" : splat ?? "";
  const listing = !pageId && splat === undefined && pathname.endsWith("/notes");
  // о чём сообщение сессии: открытое место или документ — первой строкой; одна форма у реплик человека, комментариев и вести о закреплённом
  const aboutDoc = (r: Entity) => `${ctx.pathOf(r.place)} / ${r.title} · page/${r.id}`;
  const about = row ? `${ctx.pathOf(row.place)} / ${row.title}` : ctx.pathOf(at);
  const head = row ? aboutDoc(row) : `${about}${at ? ` · at/${at}` : ""}`;
  const main = docs.data && !has ? <div className="hole">У проекта пока нет документов.</div>
    : docs.error ? <Failed error={docs.error} retry={() => void docs.refetch()} />
    : listing ? <><PageHead up={[""]} title="Комментарии" /><NotesPage /></>
    : tag ? <><PageHead up={[""]} title={`Тег «${tag}»`} /><TagPage tag={tag} /></>
    : view ? <OverviewPage key={view.id} v={view} />
    : pageId ? (row ? <DocView key={row.id} row={row} bind={bind} onNotes={fresh} /> : <div className="hole">{docs.data ? "Такого документа в реестре нет." : null}</div>)
    : <Place key={at} at={at} tickets={list.data?.tickets ?? []} posts={def.posts} />;
  const wrap = (text: string) => (text.startsWith("/") ? text : `[${head}]\n${text}`);
  return (
    <DocsProvider value={ctx}>
      <div ref={space} className={`tspace${tree ? "" : " notree"}${left.pulling || right.pulling ? " pulling" : ""}`} style={{ ...left.style, ...right.style }}>
        {left.edge}
        {right.edge}
        {!tree && <button type="button" className="ttoggle out" aria-label="Показать структуру" title="Показать структуру" onClick={() => setTree(true)}><IconLayoutSidebarLeftExpand size={18} stroke={1.6} /></button>}
        {tree && <section className="pane list" aria-label="Документы">
          {/* шапка структуры — сам поиск: раздел виден в панели слева, проект — корнем структуры */}
          <div className="ttop">
            <button type="button" className="ttoggle" aria-label="Убрать структуру" title="Убрать структуру" onClick={() => setTree(false)}><IconLayoutSidebarLeftCollapse size={18} stroke={1.6} /></button>
            <label className="tfind">
              <IconSearch size={15} stroke={1.7} />
              <input value={find} onChange={(e) => setFind(e.currentTarget.value)} placeholder="Найти" aria-label="Найти в документах" />
              {find && <button type="button" aria-label="Сбросить поиск" onClick={() => setFind("")}><IconX size={14} /></button>}
            </label>
            {/* обзоры проекта — страницы, которые пульт собирает сам: значками в шапке структуры, в самой структуре — только места и документы */}
            <nav className="tviews" aria-label="Обзоры">
              {ctx.views.filter((v) => v.place === "").map((v) => {
                const I = VIEW_ICON[v.id] ?? IconHistory;
                return (
                  <button key={v.id} type="button" className="ttoggle" data-page={v.id} aria-label={v.title} title={v.title} aria-pressed={pageId === v.id} onClick={() => ctx.toPage(v.id)}>
                    <I size={17} stroke={1.6} />
                    {v.id === "wait" && said.some((s) => s.state === "ask") && <i className="tmark ask" />}
                  </button>
                );
              })}
            </nav>
          </div>
          <Tree at={at} sel={listing || tag ? "" : row && !ctx.many(row.kind) ? "page:" + row.id : "at:" + at} name={name} find={find.trim().toLowerCase()} pick={have.length > 1 && (
            <Menu position="bottom-start" withinPortal>
              <Menu.Target><button type="button" className="tswitch" aria-label="Проект" title="Другой проект"><IconSelector size={14} stroke={1.8} /></button></Menu.Target>
              <Menu.Dropdown>
                {have.map((x) => <Menu.Item key={x.project} data-project={x.project} fw={x.project === pick ? 700 : undefined} onClick={() => go(`/docs/${x.project}`)}>{people.data?.projects.find((p) => p.id === x.project)?.name ?? x.project}</Menu.Item>)}
              </Menu.Dropdown>
            </Menu>
          )} />
        </section>}
        <section className="pane detail tmain">{main}</section>
        <aside className="pane tchat" aria-label="Рабочая сессия">
          {chat && sessions[chat] ? (
            <Chat key={chat} callsign={chat} slot={{
              wrap,
              title: <SessionPick value={chat} project={pick} onPick={setPicked} />,
              more: <Link to={`/work/${chat}`} className="tfull" aria-label="Весь разговор" title="Весь разговор на экране «Работа»"><IconArrowUpRight size={18} stroke={1.6} /></Link>,
              above: <Tray chat={chat} site={siteName} about={aboutDoc} onDone={() => { fresh(); page.current?.({ sb: "fresh" }); }} />,
              top: <div className="tabout" data-about={row ? `page/${row.id}` : at ? `at/${at}` : "at/"}><IconTarget size={15} stroke={1.7} /><span className="trunc tabout-at">{about}</span></div>,
              asks: def.asks,
            }} />
          ) : (
            // рабочей сессии нет (её убрали или документы ещё никто не клал): выбрать другую или открыть новую в этом проекте
            <div className="hole tnochat">
              <SessionPick value="" project={pick} onPick={setPicked} />
              <Link to={newPath({ project: pick })} className="tnew" data-new-session>Новая сессия</Link>
            </div>
          )}
        </aside>
      </div>
    </DocsProvider>
  );
}

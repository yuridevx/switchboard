// «Документы» — всё, чем человек управляет проектом: устав, правила, дизайны, эталоны, срезы, источники. Каждый документ —
// визуальная страница для человека: её рисует агент, и живёт она по правилам
// документа — «да» закрепляет, комментарий возвращает агенту. Часть документа закреплена
// (замок: меняет только слово человека, держит проверка), предложена (жёлтая, ждёт слова) или свободна (агент меняет сам).
// Закреплённое и есть источник: у части видно, чьим словом и в каком разговоре она закреплена. Документ можно закрепить целиком —
// тогда агент его только уточняет. Документ без закреплённого свободен: такой срез — одноразовый.
// У документа три вида: страница; версия для агента — сам файл записи; связи и журнал — на что он ссылается, кто на него и что с ним
// делали. Экран — три колонки одной работы.
// Слева — структура проекта, как файлы: места (система → группа) и документы на своих местах; документы, которых сотни, — в месте;
// сверху — поиск по именам, описаниям, тегам и частям. В центре — одно: место или документ. Справа — рабочая сессия: разговор
// с тем, кто рисует страницы. Человек просит показать, говорит у элемента страницы, как должно быть, и там же говорит «да» или
// «нет»; слова копятся над полем ввода и применяются разом — «Закрепить изменения».
import { Menu } from "@mantine/core";
import { docsSite, type KindDef, message, peopleList, projectSay, siteDb, siteGet, workDictionary } from "@sb/protocol";
import { IconArrowLeft, IconArrowUpRight, IconHistory, IconHourglassEmpty, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconMap2, IconRobot, IconSearch, IconSelector, IconTarget, IconX } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { act } from "../api.ts";
import { Failed, useCall, useWide } from "../common.tsx";
import { useSplit } from "../lib/Split.tsx";
import { useLocal } from "../lib/local.ts";
import { AddrOpen, Chat, docsPath, type FromFeed } from "../session/index.ts";
import { newPath } from "../shell/NewSession.tsx";
import { useFleet } from "../store/fleet.ts";
import { useBook, useLog } from "./docs/book.ts";
import { SessionPick } from "./docs/chat.tsx";
import { DocView, OverviewPage, PageHead } from "./docs/doc.tsx";
import { TagPage } from "./docs/pages.tsx";
import { Place } from "./docs/place.tsx";
import { type DocsCtx, DocsProvider, type Note, OVERVIEW, overviewsOf, pathUp } from "./docs/shared.tsx";
import { Tree } from "./docs/tree.tsx";

/** Значки обзоров проекта в шапке структуры. */
const VIEW_ICON: Record<string, typeof IconHistory> = { wait: IconHourglassEmpty, log: IconHistory, map: IconMap2, session: IconRobot };

/** Комментарии человека к элементам страниц, которые он ещё не отправил сессии: строки базы сайта. */
const NOTES_SQL = "SELECT id, page, label, text FROM sb_comments WHERE ticket IS NULL ORDER BY id";

export function Docs() {
  const { project, page: pageId, tag, "*": splat } = useParams() as { project?: string; page?: string; tag?: string; "*"?: string };
  const go = useNavigate();
  // телефон — главное место разбора: одна колонка, раздел открывается сразу разбором «Ждёт слова»
  const wide = useWide();
  // проекты экрана — записи проектов флота: свои, у админа — все
  const people = useCall(peopleList, {});
  const you = useFleet((f) => f.you);
  const have = useMemo(() => (people.data?.projects ?? []).filter((x) => you?.admin || (!!you && x.members.includes(you.person))), [people.data, you]);
  const [last, setLast] = useLocal("docs.project", "");
  const pick = project ?? (have.find((x) => x.id === last) ?? have[0])?.id;
  useEffect(() => {
    if (!project && pick) go(wide ? `/docs/${pick}` : `/docs/${pick}/page/wait`, { replace: true });
    if (project && project !== last) setLast(project);
  }, [project, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  // словарь проекта — виды, места, теги и готовые просьбы — отдаёт мастерская проекта; определения нет — словарь пуст
  const dict = useCall(workDictionary, pick ? { project: pick } : null);
  const words = dict.data;
  // адрес сайта записей проекта: имя — по правилу договора
  const siteName = pick ? docsSite(pick) : "";
  // чтения документов и базы сайта перечитываются по кадру «изменилось» их служб: опросов и своих «перечитай» у экрана нет
  // память есть у проекта, чья запись называет папку в git
  const mem = pick && words && people.data?.projects.find((x) => x.id === pick)?.repo ? pick : null;
  const book = useBook(mem);
  const { rows, said, refs } = book, has = rows.length > 0;
  const site = useCall(siteGet, has ? { name: siteName } : null);
  // рабочая сессия: какую выбрал человек; пока не выбрал — та, что ведёт сайт документов. Ей идут сообщения, комментарии и весть о закреплённом
  const [picked, setPicked] = useLocal(`docs.chat.${pick ?? ""}`, "");
  const sessions = useFleet((f) => f.sessions);
  // человек пришёл по адресу документа из ленты сессии: эта сессия и становится рабочей — она встаёт справа
  const from = (useLocation().state as FromFeed | null)?.chat;
  useEffect(() => { if (from && from !== picked) setPicked(from); }, [from]); // eslint-disable-line react-hooks/exhaustive-deps
  const chat = picked && sessions[picked] ? picked : site.data?.by;
  const journal = useLog(mem, { place: "" });
  const drafts = useCall(siteDb, has ? { name: siteName, sql: NOTES_SQL } : null);
  const [panel, setPanel] = useLocal("docs.tree", true);
  // на телефоне структура встаёт на весь экран по кнопке и уходит, как только человек что-то в ней выбрал
  const [menu, setMenu] = useState(false);
  const here = useLocation().pathname;
  useEffect(() => setMenu(false), [here]);
  const tree = wide ? panel : menu, setTree = wide ? setPanel : setMenu;
  const [find, setFind] = useState("");
  // границы трёх панелей тянутся; ширины хранятся долями экрана — при смене окна отношение сохраняется
  const space = useRef<HTMLDivElement>(null);
  const left = useSplit({ key: "docs.w.tree", initial: 0.17, min: 190, rest: 660, ratio: true, cssVar: "--ttree", label: "Ширина структуры" }, wide && tree, space);
  const right = useSplit({ key: "docs.w.chat", initial: 0.26, min: 320, rest: 540, right: true, ratio: true, cssVar: "--tchat", label: "Ширина рабочей сессии" }, wide, space);
  // вход открытой страницы: ей говорят, что комментарии ушли
  const page = useRef<((m: object) => void) | null>(null);
  const bind = useCallback((tell: ((m: object) => void) | null) => void (page.current = tell), []);

  const log = journal.log;
  // комментарий помнит свою страницу сайта — путь файла; экран сводит её к документу, чья это страница
  const notes = useMemo(() => ((drafts.data?.rows ?? []) as unknown as Note[]).map((n) => ({ ...n, page: rows.find((r) => r.page === n.page)?.id ?? n.page })), [drafts.data, rows]);
  const talks = useMemo(() => Object.keys(sessions), [sessions]);
  // клавиши страницы работают и из пульта: C включает комментарий на открытой странице, Esc выключает — своей панели
  // у страницы в рамке нет
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as Element | null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.code === "KeyC") page.current?.({ sb: "c" });
      else if (e.key === "Escape") page.current?.({ sb: "c", on: false });
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
  const base = `/docs/${pick}`;
  const name = people.data?.projects.find((x) => x.id === pick)?.name ?? pick ?? "";
  const ctx = useMemo<DocsCtx>(() => {
    const kinds: KindDef[] = words?.kinds ?? [], named = words?.places ?? [];
    // место документа, которого в словаре нет, стоит в структуре под своим путём: записи проекта без словаря видны
    const bare = [...new Set(rows.flatMap((r) => pathUp(r.place)))].filter((p) => !named.some((g) => g.path === p)).sort();
    const places = [...named, ...bare.map((path) => ({ path, title: path.split("/").pop()! }))];
    const titleOf = (place: string) => (place ? places.find((p) => p.path === place)?.title ?? place.split("/").pop()! : name);
    return {
      project: pick ?? "", rows, places, views: overviewsOf(rows, kinds, places), said, refs, log, kinds, tagDefs: words?.tags ?? [], talks,
      // слово человека применяется сразу, и его видно на месте — замком у секции, плиткой в разборе: всплывающего подтверждения нет;
      // сессиям закреплённое доходит сверкой документов — своего сообщения о нём экран не шлёт
      say: (says) => void (async () => {
        if (!(await act(projectSay, { project: pick ?? "", says }))) return;
        page.current?.({ sb: "fresh" });
      })(),
      toPlace: (place) => go(place ? `${base}/at/${place}` : `${base}/at`),
      toAddr: (addr) => go(docsPath(pick ?? "", addr)),
      toPage: (id, among, sel) => go(`${base}/page/${id}`, among || sel ? { state: { among, sel } } : undefined),
      toTag: (x) => go(`${base}/tag/${encodeURIComponent(x)}`),
      toTalk: (session) => { if (session !== chat) setPicked(session); },
      titleOf, pathOf: (place) => (place ? pathUp(place).map(titleOf).join(" / ") : name),
      urlOf: (p) => (site.data ? new URL(p, new URL(site.data.url, location.href)).href : undefined),
      kindOf: (e) => (e.kind === OVERVIEW ? "обзор" : kinds.find((k) => k.name === e.kind)?.one ?? e.kind),
      many: (kind) => !!kinds.find((k) => k.name === kind)?.many,
    };
  }, [pick, rows, said, refs, log, words, talks, chat, name, site.data, base]); // eslint-disable-line react-hooks/exhaustive-deps

  // комментарий человека к странице сразу уходит рабочей сессии — сообщением о своём документе; отправленное помечается в базе
  // сайта её именем. Сессии нет — комментарий ждёт, пока её выберут
  const sending = useRef(false);
  useEffect(() => {
    if (!chat || !notes.length || sending.current) return;
    sending.current = true;
    void (async () => {
      const ids = notes.map((n) => n.id);
      let sent = true;
      for (const id of new Set(notes.map((n) => n.page))) {
        const r = rows.find((x) => x.id === id);
        sent = !!(await act(message, { to: chat, text: `[${r ? `${ctx.pathOf(r.place)} / ${r.title} · page/${r.id}` : id}]\n${notes.filter((n) => n.page === id).map((n) => `«${n.label}»: ${n.text}`).join("\n")}` }));
        if (!sent) break;
      }
      if (sent) await act(siteDb, { name: siteName, sql: `UPDATE sb_comments SET ticket = ? WHERE ticket IS NULL AND id IN (${ids.map(() => "?").join(",")})`, params: [chat, ...ids] });
      sending.current = false;
      page.current?.({ sb: "fresh" });
    })();
  }, [chat, notes]); // eslint-disable-line react-hooks/exhaustive-deps

  // документ, который рабочая сессия только что нарисовала, открывается сам: сессия его показывает. Узнаётся по журналу:
  // новая строка «нарисовал» от этой сессии о записи с одним коммитом
  const known = useRef<{ project: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!journal.loaded || !pick) return;
    const was = known.current, ids = new Set(log.map((e) => e.id));
    const drawn = was?.project === pick ? log.find((e) => !was.ids.has(e.id) && e.what === "drew" && e.who === chat && (rows.find((r) => r.id === e.doc)?.rev ?? 1) === 1) : undefined;
    // строка журнала пришла раньше самого документа — подождём его: строка остаётся неучтённой
    if (drawn && !rows.some((r) => r.id === drawn.doc)) ids.delete(drawn.id);
    known.current = { project: pick, ids };
    // документ с предложением не открывается: предложение и так встало в закреплённое его места и ждёт слова там
    if (drawn && ids.has(drawn.id) && !said.some((s) => s.doc === drawn.doc && s.state === "ask")) ctx.toPage(drawn.doc);
  }, [log, rows, journal.loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  if (people.error) return <Failed error={people.error} retry={() => void people.refetch()} />;
  if (dict.error) return <Failed error={dict.error} retry={() => void dict.refetch()} />;
  // есть ли у проекта папка памяти, говорит список проектов: без него экран молчит
  if (!people.data || !pick || !words) return <div className="hole">{people.data && !have.length ? "Проектов нет." : null}</div>;

  const view = pageId ? ctx.views.find((v) => v.id === pageId) : undefined;
  const row = pageId ? rows.find((r) => r.id === pageId) ?? view : undefined;
  const at = pageId ? row?.place ?? "" : splat ?? "";
  // о чём сообщение сессии: открытое место или документ — первой строкой; одна форма у реплик человека, комментариев и вести о закреплённом
  const about = row ? `${ctx.pathOf(row.place)} / ${row.title}` : ctx.pathOf(at);
  const head = row ? `${about} · page/${row.id}` : `${about}${at ? ` · at/${at}` : ""}`;
  // реестр не перечитался, а записи на экране есть: они остаются, отказ стоит вверху структуры; показывать нечего — отказ в середине
  const main = book.error && !has ? <Failed error={book.error} retry={book.refetch} />
    : !mem ? <div className="hole">У проекта нет папки памяти.</div>
    : book.loaded && !has ? <div className="hole">У проекта пока нет документов.</div>
    : tag ? <><PageHead up={[""]} title={`Тег «${tag}»`} /><TagPage tag={tag} /></>
    : view ? <OverviewPage key={view.id} v={view} bind={bind} side={<span className="narrow-only"><SessionPick value={chat ?? ""} project={pick} onPick={setPicked} /></span>} />
    : pageId ? (row ? <DocView key={row.id} row={row} bind={bind} back={chat && sessions[chat] ? <Link to={`/work/${chat}`} className="tback narrow-only" data-back={chat} aria-label="Вернуться в работу" title="Вернуться в работу"><IconArrowLeft size={16} stroke={1.8} /><span className="trunc">{sessions[chat].spec.name}</span></Link> : undefined} /> : <div className="hole">{book.loaded ? "Такого документа в реестре нет." : null}</div>)
    : <Place key={at} at={at} />;
  const wrap = (text: string) => (text.startsWith("/") ? text : `[${head}]\n${text}`);
  return (
    <DocsProvider value={ctx}>
      {/* адрес документа или места в тексте экрана открывает сам экран; лента справа открывает его своим входом */}
      <AddrOpen value={ctx.toAddr}>
      <div ref={space} className={`tspace${tree ? "" : " notree"}${!wide && tree ? " menu" : ""}${left.pulling || right.pulling ? " pulling" : ""}`} style={{ ...left.style, ...right.style }}>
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
          {book.error && has && <div className="tmemfail" data-memory-failed><Failed error={book.error} retry={book.refetch} /></div>}
          <Tree at={at} sel={tag ? "" : row && !ctx.many(row.kind) ? "page:" + row.id : "at:" + at} name={name} find={find.trim().toLowerCase()} pick={have.length > 1 && (
            <Menu position="bottom-start" withinPortal>
              <Menu.Target><button type="button" className="tswitch" aria-label="Проект" title="Другой проект"><IconSelector size={14} stroke={1.8} /></button></Menu.Target>
              <Menu.Dropdown>
                {have.map((x) => <Menu.Item key={x.id} data-project={x.id} fw={x.id === pick ? 700 : undefined} onClick={() => go(`/docs/${x.id}`)}>{x.name}</Menu.Item>)}
              </Menu.Dropdown>
            </Menu>
          )} />
        </section>}
        <section className="pane detail tmain">{main}</section>
        {/* на телефоне разговора на экране нет: рабочая сессия названа в шапке разбора */}
        {wide && <aside className="pane tchat" aria-label="Рабочая сессия">
          {chat && sessions[chat] ? (
            <Chat key={chat} callsign={chat} slot={{
              wrap,
              title: <SessionPick value={chat} project={pick} onPick={setPicked} />,
              more: <Link to={`/work/${chat}`} className="tfull" aria-label="Весь разговор" title="Весь разговор на экране «Работа»"><IconArrowUpRight size={18} stroke={1.6} /></Link>,
              top: <div className="tabout" data-about={row ? `page/${row.id}` : at ? `at/${at}` : "at/"}><IconTarget size={15} stroke={1.7} /><span className="trunc tabout-at">{about}</span></div>,
              asks: words.asks,
            }} />
          ) : (
            // рабочей сессии нет (её убрали или документы ещё никто не клал): выбрать другую или открыть новую в этом проекте
            <div className="hole tnochat">
              <SessionPick value="" project={pick} onPick={setPicked} />
              <Link to={newPath({ project: pick })} className="tnew" data-new-session>Новая сессия</Link>
            </div>
          )}
        </aside>}
      </div>
      </AddrOpen>
    </DocsProvider>
  );
}

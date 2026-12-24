// «Документы» — всё, чем человек управляет проектом: устав, правила, дизайны, эталоны, записи фич. Каждый документ — визуальная страница
// для человека: её рисует агент, а человек правит его комментарием к любому месту страницы.
// У документа три вида: страница; версия для агента — сам файл записи; связи и журнал — на что он ссылается, кто на него и что с ним
// делали. Экран — три колонки одной работы.
// Сверху — шапка проекта, та же, что у остальных его разделов. Слева — структура, как файлы: места (система → группа) и документы на своих местах;
// сверху — поиск по именам, описаниям, тегам и частям. В центре — одно: место или документ. Справа — рабочая сессия: разговор
// с корневой проекта или с той, кого выбрал человек.
import { bySerial, docsSite, type KindDef, peopleList, sessionName, siteGet, workDictionary, workshopGet, shopPath } from "@sb/protocol";
import { IconArrowLeft, IconArrowUpRight, IconLayoutSidebarLeftExpand, IconSearch, IconTarget } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { Failed, useCall, useSame, useWide } from "../common.tsx";
import { useSplit } from "../lib/Split.tsx";
import { useLocal } from "../lib/local.ts";
import { aimAt, areaOf } from "../lib/map.ts";
import { AddrOpen, Chat, docsPath, type FromFeed } from "../session/index.ts";
import { newPath } from "../shell/NewSession.tsx";
import { useFleet } from "../store/fleet.ts";
import { About, AboutArea } from "./docs/about.tsx";
import { Aim } from "./docs/aim.tsx";
import { useBook } from "./docs/book.ts";
import { SessionPick, useNotes } from "./docs/chat.tsx";
import { DocView, OverviewPage, usePage } from "./docs/doc.tsx";
import { Place } from "./docs/place.tsx";
import { type DocsCtx, DocsProvider, FEATURE, overviewsOf, pathUp, PhoneBar } from "./docs/shared.tsx";
import { Side } from "./docs/tree.tsx";
import { DocsHead, Up, useLastProject } from "./shop/Head.tsx";
import { Say } from "./shop/Say.tsx";

export function Docs() {
  const { project, page: pageId, "*": splat } = useParams() as { project?: string; page?: string; "*"?: string };
  const go = useNavigate();
  // телефон — одна колонка: место или документ
  const wide = useWide();
  // проекты экрана — записи проектов флота: свои, у админа — все
  const people = useCall(peopleList, {});
  const you = useFleet((f) => f.you);
  const have = useMemo(() => (people.data?.projects ?? []).filter((x) => you?.admin || (!!you && x.members.includes(you.person))), [people.data, you]);
  const pick = useLastProject(project, have);
  useEffect(() => { if (!project && pick) go(`/docs/${pick}`, { replace: true }); }, [project, pick, go]);
  // словарь проекта — виды, места, теги и готовые просьбы — отдаёт мастерская проекта; определения нет — словарь пуст
  const dict = useCall(workDictionary, pick ? { project: pick } : null);
  const words = dict.data;
  // адрес сайта записей проекта: имя — по правилу договора
  const siteName = pick ? docsSite(pick) : "";
  // чтения документов и базы сайта перечитываются по кадру «изменилось» их служб: опросов и своих «перечитай» у экрана нет
  // память есть у проекта, чья запись называет папку в git
  const mem = pick && people.data?.projects.find((x) => x.id === pick)?.repo ? pick : null;
  const book = useBook(mem);
  const { rows, refs, aims } = book, has = rows.length > 0;
  // адрес страниц спрашивают вместе с реестром, а не после него: реестр читает git две секунды, и страница записи ждала бы дважды
  const site = useCall(siteGet, mem ? { name: siteName } : null);
  // рабочая сессия: какую выбрал человек; не выбрал — корневая проекта: она всегда живая. Ей идут сообщения и комментарии
  const [picked, setPicked] = useLocal(`docs.chat.${pick ?? ""}`, "");
  const sessions = useFleet((f) => f.sessions);
  // у записи под корнем карты справа два вида: «О ней» и разговор; какой — помнится. Пришли из ленты сессии — на виду разговор
  const [side, setSide] = useLocal<"about" | "talk">("docs.side", "about");
  // человек пришёл по адресу документа из ленты сессии: эта сессия и становится рабочей — она встаёт справа
  const from = (useLocation().state as FromFeed | null)?.chat;
  useEffect(() => { if (from) (setPicked(from), setSide("talk")); }, [from, setPicked, setSide]);
  const root = bySerial(Object.values(sessions), people.data?.projects.find((x) => x.id === pick)?.root)?.callsign;
  const chat = picked && sessions[picked] ? picked : root;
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
  const { bind, tell } = usePage();

  const talks = useSame(Object.keys(sessions));
  const base = `/docs/${pick}`;
  const name = people.data?.projects.find((x) => x.id === pick)?.name ?? pick ?? "";
  const ctx = useMemo<DocsCtx>(() => {
    const kinds: KindDef[] = words?.kinds ?? [], named = words?.places ?? [];
    // место документа, которого в словаре нет, стоит в структуре под своим путём: записи проекта без словаря видны
    const bare = [...new Set(rows.flatMap((r) => pathUp(r.place)))].filter((p) => !named.some((g) => g.path === p)).sort();
    const places = [...named, ...bare.map((path) => ({ path, title: path.split("/").pop()! }))];
    const titleOf = (place: string) => (place ? places.find((p) => p.path === place)?.title ?? place.split("/").pop()! : name);
    return {
      project: pick ?? "", rows, places, views: overviewsOf(rows), refs, aims, kinds, tagDefs: words?.tags ?? [], talks,
      toPlace: (place) => go(place ? `${base}/at/${place}` : `${base}/at`),
      toAddr: (addr) => go(docsPath(pick ?? "", addr)),
      toPage: (id) => go(`${base}/page/${id}`),
      toTag: (x) => { setFind(`#${x}`); setTree(true); },
      toTalk: (session) => go(`/work/${session}`),
      titleOf, pathOf: (place) => (place ? pathUp(place).map(titleOf).join(" / ") : name),
      urlOf: (p) => (site.data ? new URL(p, new URL(site.data.url, location.href)).href : undefined),
      kindOf: (e) => kinds.find((k) => k.name === e.kind)?.one ?? "",
    };
  }, [pick, rows, refs, aims, words, talks, name, site.data, base, go, setTree]);

  const { unsent, wrote, take, went } = useNotes(has ? siteName : null, chat, rows, ctx.pathOf, tell);
  /** Сессию выбрали рукой: ей уходит и то, что ждало выбора. */
  const choose = (callsign: string) => { setPicked(callsign); take(); };
  const map = useCall(workshopGet, pick ? { project: pick } : null, { quiet: true }).data?.def.map;

  if (people.error) return <Failed error={people.error} retry={() => void people.refetch()} />;
  if (dict.error) return <Failed error={dict.error} retry={() => void dict.refetch()} />;
  // есть ли у проекта папка памяти, говорит список проектов: без него экран молчит. Словарь и реестр ещё идут — шапка проекта и его места уже стоят, молчит
  // только то, что говорит о записях
  if (!people.data || !pick) return <div className="hole">{people.data && !have.length ? "Проектов нет." : null}</div>;
  const wait = !words || (!!mem && !book.loaded);

  const view = pageId ? ctx.views.find((v) => v.id === pageId) : undefined;
  const row = pageId ? rows.find((r) => r.id === pageId) : undefined;
  const at = pageId ? row?.place ?? "" : splat ?? "";
  // о чём сообщение сессии: открытое место или документ — первой строкой; одна форма у реплик человека и комментариев
  const about = row ? `${ctx.pathOf(row.place)} / ${row.title}` : view ? `${name} / ${view.title}` : ctx.pathOf(at);
  const addr = row ?? view ? `page/${(row ?? view)!.id}` : `at/${at}`, head = row || view || at ? `${about} · ${addr}` : about;
  // место на карте; прямо под её корнем — область: о ней тоже есть что сказать
  const spot = map !== undefined && !pageId ? areaOf(at, map) : undefined, area = !!spot && spot === at;
  // колонка «О ней» — у областей, у записей карты и у фич проекта, который карту ещё не назвал: о них есть что сказать; у остальных справа разговор, как был
  const known = area || (!!row && !row.shared && (row.kind === FEATURE || (map !== undefined && !!areaOf(row.place, map)))), named = row?.title ?? ctx.titleOf(at), aim = row && aimAt(aims, row.place, row.id) && <Aim place={row.place} page={row.id} />, told = row ? <>{wide && aim}<About row={row} /></> : <AboutArea at={at} project={ctx.project} />;
  // выбор помнится долго: слово уйдёт не корневой — поле называет кому, пока оно не отправлено
  const say = known && <Say key={addr} to={chat} at={`${pick}/${addr}`} ask={`Сказать ${chat && chat !== root ? `${sessionName(chat)} ` : ""}о «${named}»`} head={head} draw={row && map !== undefined && areaOf(row.place, map) ? `${shopPath(pick)}?${new URLSearchParams({ at: areaOf(row.place, map)!, see: row.id })}` : undefined} pick={<SessionPick value="" project={pick} onPick={choose} />} />;
  // телефон: глубже корня документов; over — место над открытым: у записи — её место, у места — то, что выше, у верхних — сами «Документы»
  const deep = !!pageId || !!at, over = (row ? row.place : pathUp(at).at(-2)) ?? "";
  // над записью и местом на телефоне одна строка: путь вверх, структура и, если пришли из ленты, возврат в работу
  const bar = !wide && deep && (
    <>
      <Up project={pick} name={name} over={[over, over ? ctx.titleOf(over) : "Документы"]} />
      <button type="button" className="ttoggle" aria-label="Показать структуру" title="Показать структуру" onClick={() => setTree(true)}><IconLayoutSidebarLeftExpand size={18} stroke={1.6} /></button>
      {row && from && chat && sessions[chat] && <Link to={`/work/${chat}`} className="tback" data-back={chat} aria-label="Вернуться в работу" title="Вернуться в работу"><IconArrowLeft size={16} stroke={1.8} /><span className="trunc">{sessions[chat].spec.name}</span></Link>}
    </>
  );
  // реестр не перечитался, а записи на экране есть: они остаются, отказ стоит вверху структуры; показывать нечего — отказ в середине
  const main = wait ? <>{bar && <header className="tphead">{bar}</header>}<div className="thub"><div className="sh-wait" /></div></> : book.error && !has ? <Failed error={book.error} retry={book.refetch} />
    : !mem ? <div className="hole">У проекта нет папки памяти.</div>
    : !has ? <div className="hole">У проекта пока нет документов.</div>
    : view ? <OverviewPage key={view.id} v={view} />
    : pageId ? (row ? <DocView key={row.id} row={row} bind={bind} wrote={wrote} sent={went(row.id)} over={!wide && known && aim} under={!wide && known && told} say={!wide && say} unsent={unsent(row.id) && <SessionPick value={chat ?? ""} project={pick} onPick={choose} />} /> : <div className="hole">Такого документа в реестре нет.</div>)
    : <>{bar && <header className="tphead">{bar}</header>}<Place key={at} at={at} vision={map !== undefined && at === map ? book.vision : undefined} under={!wide && known && told} />{!wide && say}</>;
  const wrap = (text: string) => (text.startsWith("/") ? text : `[${head}]\n${text}`);
  return (
    <DocsProvider value={ctx}>
      {/* адрес документа или места в тексте экрана открывает сам экран; лента справа открывает его своим входом */}
      <AddrOpen value={ctx.toAddr}>
      {(wide || !deep) && <DocsHead project={pick} />}
      <div ref={space} className={`tspace${tree ? "" : " notree"}${!wide && tree ? " menu" : ""}${left.pulling || right.pulling ? " pulling" : ""}`} style={{ ...left.style, ...right.style }}>
        {left.edge}
        {right.edge}
        {/* на телефоне это поле поиска: структура встаёт на весь экран, и слово набирают сразу */}
        {!tree && !bar && <button type="button" className="ttoggle out" aria-label="Показать структуру" title="Показать структуру" onClick={() => setTree(true)}>{wide ? <IconLayoutSidebarLeftExpand size={18} stroke={1.6} /> : <><IconSearch size={16} stroke={1.8} />Найти запись</>}</button>}
        {tree && (
          <Side at={at} sel={row ? "page:" + row.id : view ? "" : "at:" + at} page={pageId} find={find} setFind={setFind} ready={!wide && !deep} hide={() => setTree(false)}
            failed={book.error && has && <Failed error={book.error} retry={book.refetch} />} />
        )}
        <section className="pane detail tmain"><PhoneBar value={bar || null}>{main}</PhoneBar></section>
        {/* на телефоне разговора на экране нет: рабочая сессия названа в шапке места */}
        {wide && <aside className="pane tchat" aria-label={known && side === "about" ? `О «${named}»` : "Рабочая сессия"}>
          {!wait && known && (
            <nav className="ab-tabs" role="tablist" aria-label={`Рядом с «${named}»`}>
              {([["about", "О ней"], ["talk", "Разговор"]] as const).map(([id, word]) => <button key={id} type="button" role="tab" aria-selected={side === id} onClick={() => setSide(id)}>{word}</button>)}
            </nav>
          )}
          {wait ? null : known && side === "about" ? <div className="scroll ab-side">{say}{told}</div> : chat && sessions[chat] ? (
            <Chat key={chat} callsign={chat} slot={{
              wrap,
              title: <SessionPick value={chat} project={pick} onPick={choose} />,
              more: <Link to={`/work/${chat}`} className="tfull" aria-label="Весь разговор" title="Весь разговор на экране «Работа»"><IconArrowUpRight size={18} stroke={1.6} /></Link>,
              top: <div className="tabout" data-about={addr}><IconTarget size={15} stroke={1.7} /><span className="trunc tabout-at">{about}</span></div>,
              asks: words.asks,
            }} />
          ) : (
            // рабочей сессии нет: корневой у проекта ещё нет — выбрать другую или открыть новую в этом проекте
            <div className="hole tnochat">
              <SessionPick value="" project={pick} onPick={choose} />
              <Link to={newPath({ project: pick })} className="tnew" data-new-session>Новая сессия</Link>
            </div>
          )}
        </aside>}
      </div>
      </AddrOpen>
    </DocsProvider>
  );
}

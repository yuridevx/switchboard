// «Мастерская»: проект одной картиной — шапка с проектом, вкладками и паузой; под ней раздел. Чтения на весь экран одни (useShop).
import { bookHistory, peopleList, type Project, shopPath, sitesFresh, workshopPause, type WsBoard } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconChevronDown, IconPlayerPause, IconPlayerPlay, IconPlus } from "@tabler/icons-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from "react-router";
import { useShallow } from "zustand/react/shallow";
import { act } from "../../api.ts";
import { Failed, NONE, useCall, useMyPrefs } from "../../common.tsx";
import { useProjectBoards } from "../../lib/boards.ts";
import { useLocal } from "../../lib/local.ts";
import { AT_WORK, stIn } from "../../lib/state.tsx";
import { byHand } from "../../lib/work.ts";
import { count } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { Areas } from "./Areas.tsx";
import { Boards } from "./Boards.tsx";
import { useHands } from "./hands.ts";
import { Look } from "./Look.tsx";
import { seatsIn, shopOf } from "./model.ts";
import { News } from "./News.tsx";
import { Numbers } from "./Numbers.tsx";
import { Peek } from "./Peek.tsx";
import { People } from "./People.tsx";
import { Crew, Holds, Main, Speed, type Verdict, verdict } from "./Pulse.tsx";
import { Road } from "./Road.tsx";
import { Setup } from "./Setup.tsx";
import { useMap } from "./useMap.ts";
import { useShop } from "./useShop.ts";
import "./shop.css";

const TABS = [["", "Карта"], ["deeds", "Дела"], ["boards", "Доски"], ["people", "Сессии"], ["numbers", "Числа"], ["setup", "Устройство"]] as const;

export function Workshop() {
  const { project, tab } = useParams(), go = useNavigate(), [last, setLast] = useLocal("workshop.project", ""), people = useCall(peopleList, {});
  const projects = people.data?.projects ?? [], pick = project ?? (projects.find((p) => p.id === last) ?? projects.find((p) => p.repo) ?? projects[0])?.id;
  useEffect(() => { if (!project && pick) go(shopPath(pick), { replace: true }); if (project && project !== last) setLast(project); }, [project, pick, go, last, setLast]);
  if (people.error) return <Failed error={people.error} retry={() => void people.refetch()} />;
  if (!project || !people.data) return <div className="hole">{people.data && !pick ? "Проектов нет" : null}</div>;
  return <Screen key={project} project={project} tab={tab ?? ""} projects={projects} />;
}

const tickets = (boards: WsBoard[] = []) => boards.some((b) => b.tickets.length > 0);
/** Меню проектов — они же одним взглядом: идёт, стоит и за чем, сколько ждёт вас. С тикетами на досках — первыми, внутри обеих половин порядок тот, что
 *  человек поставил на «Работе». Доски — та же общая копия, что у её списка; читаются до нажатия, и в открытом меню строки не переставляются. */
function Projects({ projects, project, tab, word, children }: { projects: Project[]; project: string; tab: string; /** слово открытого проекта — то же, что в шапке */ word?: Verdict; children?: ReactNode }) {
  const { boards, ready } = useProjectBoards(projects), hand = useMyPrefs().values.projects as string[] | undefined, [list, setList] = useState<Project[]>(NONE), full = (p: Project) => tickets(boards.get(p.id));
  const lay = () => { const all = [...projects].sort(byHand(hand ?? NONE)); setList(ready ? [...all.filter(full), ...all.filter((p) => !full(p))] : all); };
  return (
    <Menu position="bottom-start" offset={4} width={300} onOpen={lay}>
      <Menu.Target><button type="button" className="sh-proj" aria-label="Проект">{projects.find((p) => p.id === project)?.name ?? project}<IconChevronDown size={16} stroke={2} /></button></Menu.Target>
      <Menu.Dropdown className="sh-menu">
        {list.map((p) => { const at = { p, tab, boards: boards.get(p.id), bare: ready && !full(p) }; return p.id === project ? <Pick key={p.id} {...at} on word={word} /> : <Other key={p.id} {...at} />; })}
        {children}
      </Menu.Dropdown>
    </Menu>
  );
}
type At = { p: Project; tab: string; boards?: WsBoard[]; /** тикетов на досках нет */ bare: boolean };
function Pick({ p, tab, on, boards, bare, word }: At & { on?: boolean; word?: Verdict }) {
  const go = useNavigate();
  return <Menu.Item onClick={() => go(shopPath(p.id, tab))} className="sh-pick" data-on={on} data-bare={bare || undefined}><span>{p.name}</span>{word && <small className={word.tone}>{word.word}</small>}</Menu.Item>;
}
/** Слово о соседнем проекте — по его доскам и сессиям: определение и пауза его не прочитаны. */
function Other({ boards = NONE, ...at }: At) {
  const own = useFleet(useShallow((f) => Object.values(f.sessions).filter((s) => s.spec.project === at.p.id).map((s) => s.callsign))), f = useFleet(useMemo(() => seatsIn([...new Set([...own, ...boards.flatMap((b) => b.tickets.flatMap((t) => t.holder ?? []))])]), [own, boards]));
  const word = useMemo(() => { const s = shopOf(boards, f, Date.now()); return s.items.size ? verdict(s, own.some((c) => f.sessions[c] && AT_WORK.has(stIn(f, f.sessions[c])))) : undefined; }, [boards, f, own]);
  return <Pick {...at} boards={boards} word={word} />;
}

/** Место прокрутки у каждого шага истории: новый раздел открывается сверху, «Назад» возвращает туда, откуда ушли. */
const places = new Map<string, number>();
function usePlace(at: string) {
  const ref = useRef<HTMLDivElement>(null), { key } = useLocation(), back = useNavigationType() === "POP";
  // только на смене раздела: набор поиска и отбор меняют адрес, а место — нет
  useLayoutEffect(() => { ref.current!.scrollTop = back ? places.get(key) ?? 0 : 0; }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, onScroll: () => void places.set(key, ref.current!.scrollTop) };
}

function Screen({ project, tab, projects }: { project: string; tab: string; projects: Project[] }) {
  const { s, def, boards, refused, retry, onBook, applied, home } = useShop(project), hands = useHands(project, def, s), book = onBook.data, numbers = book?.numbers ?? [], points = useCall(bookHistory, { project }, { quiet: true }).data?.points ?? {}, fresh = useCall(sitesFresh, { project }, { quiet: true }), paused = applied?.paused, word = s && verdict(s, hands.some((h) => h.live), paused);
  // карту включает определение; у остальных первым стоят «Дела»
  const has = def?.map !== undefined, map = useMap(project, s, def), tabs = !def ? [] : has ? TABS : TABS.flatMap(([id, w]) => (id === "deeds" ? [] : [[id, id ? w : "Дела"] as const]));
  const [q] = useSearchParams(), place = usePlace(`${tab} ${q.get("b") ?? ""} ${q.has("new")}`), pause = () => void act(workshopPause, { project, on: !paused });
  const body = () => {
    if (refused) return <Failed error={refused} retry={retry} />;
    if (!s || !def || !boards || (!tab && map.wait)) return <div className="sh-wait" />;
    if (tab === "boards") return <Boards s={s} boards={boards} def={def} hands={hands} numbers={numbers} points={points} home={home} project={project} />;
    if (tab === "people") return <People s={s} hands={hands} def={def} project={project} />;
    if (tab === "setup") return <Setup project={project} a={applied} s={s} hands={hands} connections={book?.connections} now={book?.now} />;
    if (tab !== "numbers") return (
      <>
        {!tab && map.atlas?.vision && <Link to={docsPath(project, "page/direction")} className="aim">{map.atlas.vision}</Link>}
        {!tab && <Look list={fresh.isPending ? undefined : fresh.data?.sites ?? []} now={s.now} />}
        {/* над картой — только сами числа: подробности на своих разделах */}
        <div className={`pulse${!tab && has ? " short" : ""}`}><Crew hands={hands} s={s} home={home} /><Speed s={s} to={`${home}/boards?p=done`} deeds={numbers.some((x) => x.main)} /><Main list={numbers} points={points} home={home} s={s} /><Holds s={s} home={home} hands={hands} def={def} paused={paused} /></div>
        {!tab && has ? map.atlas ? <><Areas s={s} map={map.atlas} home={home} project={project} /><News map={map.atlas} project={project} /></> : <Failed error={map.error} retry={map.retry} /> : <Road s={s} home={home} />}
      </>
    );
    return onBook.error ? <Failed error={onBook.error} retry={() => void onBook.refetch()} /> : book && <Numbers numbers={numbers} points={points} now={book.now} s={s} def={def} />;
  };
  return (
    <div className="scroll" {...place}>
      <Peek s={s}>
        <div className="page shop">
          <header className={`sh-head${paused ? " paused" : ""}`}>
            <Projects projects={projects} project={project} tab={tab} word={word}>{applied && !paused && <Menu.Item className="sh-rest" leftSection={<IconPlayerPause size={15} />} onClick={pause}>Поставить на паузу</Menu.Item>}</Projects>
            {word && <span className={`sh-word ${word.tone}`}>{word.word}</span>}
            <nav role="tablist" aria-label="Разделы мастерской">{tabs.map(([id, w]) => <Link key={id} role="tab" aria-selected={tab === id} to={shopPath(project, id)}>{w}</Link>)}</nav>
            {/* вопросы его не встречают: их число — ссылкой, отвечает он, когда сам захочет */}
            {!!s?.you.length && <Link to={`${shopPath(project, "boards")}?b=human`} className="sh-ask">{count(s.you.length, "вопрос", "вопроса", "вопросов")}</Link>}
            {/* без досок ролей завести задачу некуда */}
            {!!s?.boards.length && <Link to={`${shopPath(project, "boards")}?new`} className="sh-new"><IconPlus size={16} stroke={2} />Задача</Link>}
            {applied && <button type="button" className="sh-pause" onClick={pause}>{paused ? <><IconPlayerPlay size={15} />Снять паузу</> : <><IconPlayerPause size={15} />Пауза</>}</button>}
          </header>
          {body()}
        </div>
      </Peek>
    </div>
  );
}

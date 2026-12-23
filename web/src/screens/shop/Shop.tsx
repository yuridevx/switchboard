// «Мастерская»: проект одной картиной. Слева — сделано, посередине — сейчас, справа — впереди; та же сетка у дел, досок и сессий.
import { bookHistory, peopleList, type Project, workshopPause } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconChevronDown, IconPlayerPause, IconPlayerPlay, IconPlus } from "@tabler/icons-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from "react-router";
import { act } from "../../api.ts";
import { Failed, useCall } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { stIn } from "../../lib/state.tsx";
import { count } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { humanOf, useBoards } from "../WorkTop.tsx";
import { Boards } from "./Boards.tsx";
import { Look } from "./Look.tsx";
import { LIVE, shopOf } from "./model.ts";
import { Numbers } from "./Numbers.tsx";
import { Peek } from "./Peek.tsx";
import { News, PlacePage, RecordPage, Say } from "./Place.tsx";
import { People } from "./People.tsx";
import { Crew, Holds, Main, Speed, useHands, verdict } from "./Pulse.tsx";
import { Areas, Road } from "./Road.tsx";
import { Setup } from "./Setup.tsx";
import { useShop } from "./useShop.ts";
import { useWhole, type Whole } from "./whole.ts";
import { shopPath } from "./words.ts";
import { You } from "./You.tsx";
import "./shop.css";

const TABS = [["", "Карта"], ["deeds", "Дела"], ["boards", "Доски"], ["people", "Сессии"], ["numbers", "Числа"], ["setup", "Устройство"]] as const;

export function Workshop() {
  const { project, tab, page, "*": at } = useParams(), go = useNavigate(), [last, setLast] = useLocal("workshop.project", ""), people = useCall(peopleList, {});
  const projects = people.data?.projects ?? [], pick = project ?? (projects.find((p) => p.id === last) ?? projects.find((p) => p.repo) ?? projects[0])?.id;
  useEffect(() => { if (!project && pick) go(shopPath(pick), { replace: true }); if (project && project !== last) setLast(project); }, [project, pick, go, last, setLast]);
  if (people.error) return <Failed error={people.error} retry={() => void people.refetch()} />;
  if (!project || !people.data) return <div className="hole">{people.data && !pick ? "Проектов нет" : null}</div>;
  return <Screen key={project} project={project} tab={tab ?? ""} at={at} page={page} projects={projects} />;
}

/** Меню проектов — они же одним взглядом: идёт, стоит и за чем, сколько ждёт вас. Доски читает та же общая копия, что у списка «Работы». */
function Projects({ projects, project, tab }: { projects: Project[]; project: string; tab: string }) {
  const go = useNavigate(), f = useFleet((x) => x), { boards } = useBoards(projects, f.sessions);
  return <>{projects.map((p) => {
    const own = boards.get(p.id) ?? [], asks = humanOf(own).length, s = own.length ? shopOf(own, f, Date.now()) : undefined;
    const word = s?.items.size ? verdict(s, Object.values(f.sessions).filter((x) => x.spec.project === p.id).map((x) => { const st = stIn(f, x); return { s: x, held: [], st, live: LIVE.has(st) }; })) : undefined;
    return <Menu.Item key={p.id} onClick={() => go(shopPath(p.id, tab))} className="sh-pick" data-on={p.id === project || undefined}><span>{p.name}</span>{word && <small className={word.tone}>{word.word}</small>}{asks > 0 && <b title="ждут вас">{asks}</b>}</Menu.Item>;
  })}</>;
}
/** Куда идёт проект — его видение одной фразой и направление строками: слова человека, их пишут только по его просьбе. */
const Aim = ({ w, home }: { w: Whole; home: string }) => <Link to={`${home}/page/direction`} className="aim"><b>{w.vision}</b></Link>;

/** Место прокрутки у каждого шага истории: новый раздел открывается сверху, «Назад» возвращает туда, откуда ушли. */
const places = new Map<string, number>();
function usePlace(at: string) {
  const ref = useRef<HTMLDivElement>(null), { key } = useLocation(), back = useNavigationType() === "POP";
  const enter = useEffectEvent(() => { if (ref.current) ref.current.scrollTop = back ? places.get(key) ?? 0 : 0; });
  useLayoutEffect(() => enter(), [at]);
  return { ref, onScroll: () => { if (ref.current) places.set(key, ref.current.scrollTop); } };
}

function Screen({ project, tab, at, page, projects }: { project: string; tab: string; /** открытая область или запись */ at?: string; page?: string; projects: Project[] }) {
  const { s, def, boards, onBoards, onBook, applied, home } = useShop(project), hands = useHands(project, def, s), numbers = onBook.data?.numbers ?? [], points = useCall(bookHistory, { project }, { quiet: true }).data?.points ?? {}, paused = applied?.paused, word = s && verdict(s, hands, paused);
  const w = useWhole(project), map = w && tab === "", tabs = TABS.filter(([id]) => id !== "deeds" || w);
  const [q] = useSearchParams(), place = usePlace(`${tab} ${at ?? ""} ${page ?? ""} ${q.get("b") ?? ""} ${q.has("new")}`), here = w?.places.find((p) => p.path === at), feat = w?.feats.find((f) => f.id === page), name = projects.find((p) => p.id === project)?.name ?? project, pause = () => void act(workshopPause, { project, on: !paused });
  return (
    <div className="scroll" {...place}>
      <Peek s={s} w={w}>
        <div className="page shop">
          <header className={`sh-head${paused ? " paused" : ""}${at !== undefined || page !== undefined ? " deep" : ""}`}>
            <Menu position="bottom-start" offset={4} width={300}>
              <Menu.Target><button type="button" className="sh-proj" aria-label="Проект">{projects.find((p) => p.id === project)?.name ?? project}<IconChevronDown size={16} stroke={2} /></button></Menu.Target>
              <Menu.Dropdown><Projects projects={projects} project={project} tab={tab} />{applied && !paused && <Menu.Item className="sh-rest" leftSection={<IconPlayerPause size={15} />} onClick={pause}>Поставить на паузу</Menu.Item>}</Menu.Dropdown>
            </Menu>
            {word && <span className={`sh-word ${word.tone}`}>{word.word}</span>}
            <nav role="tablist" aria-label="Разделы мастерской">{tabs.map(([id, name]) => <Link key={id} role="tab" aria-selected={tab === id && !at && !page} to={shopPath(project, id)}>{!w && !id ? "Роадмап" : name}</Link>)}</nav>
            {w && !!s?.you.length && <Link to={`${shopPath(project, "boards")}?b=human`} className="sh-ask">{count(s.you.length, "вопрос", "вопроса", "вопросов")} вам</Link>}
            <Link to={`${shopPath(project, "boards")}?new`} className="sh-new" aria-label="Завести задачу"><IconPlus size={16} stroke={2} /><span>Задача</span></Link>
            {applied && <button type="button" className="sh-pause" onClick={pause}>{paused ? <><IconPlayerPlay size={15} />Снять паузу</> : <><IconPlayerPause size={15} />Пауза</>}</button>}
          </header>
          {onBoards.error ? <Failed error={onBoards.error} retry={() => void onBoards.refetch()} /> : !(s && def && boards) ? <div className="sh-wait" />
            : at !== undefined || page !== undefined ? w && (here ? <PlacePage at={here} s={s} w={w} home={home} title={name} project={project} /> : <RecordPage f={feat} page={page ?? ""} at={w.places.find((p) => feat && (feat.place === p.path || feat.place.startsWith(`${p.path}/`)))} s={s} w={w} home={home} title={name} project={project} />)
            : tab === "boards" ? <Boards s={s} boards={boards} def={def} hands={hands} numbers={numbers} points={points} home={home} project={project} />
            : tab === "people" ? <People s={s} hands={hands} def={def} project={project} />
            : tab === "numbers" ? onBook.error ? <Failed error={onBook.error} retry={() => void onBook.refetch()} /> : onBook.data && <Numbers numbers={numbers} points={points} now={onBook.data.now} s={s} def={def} />
            : tab === "setup" ? <Setup a={applied} s={s} hands={hands} connections={onBook.data?.connections} now={onBook.data?.now} /> : (
            <>
              {map && <div className="aim-row">{w.vision && <Aim w={w} home={home} />}<Say project={project} about={name} addr={`project/${project}`} /></div>}
              {!w && <You list={s.you} now={s.now} home={home} />}
              {(map || !w) && <Look project={project} now={s.now} />}
              <div className={`pulse${map ? " short" : ""}`}><Crew hands={hands} s={s} home={home} /><Speed s={s} to={`${home}/boards?p=done`} deeds={numbers.some((x) => x.main)} /><Main list={numbers} points={points} home={home} s={s} /><Holds s={s} home={home} hands={hands} def={def} paused={paused} /></div>
              {map ? <><Areas s={s} w={w} home={home} /><News w={w} home={home} /></> : <Road s={s} home={home} />}
            </>
          )}
        </div>
      </Peek>
    </div>
  );
}

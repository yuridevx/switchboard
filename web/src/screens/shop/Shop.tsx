// «Мастерская»: проект одной картиной. Слева — сделано, посередине — сейчас, справа — впереди; та же сетка у дел, досок и сессий.
import { actingDef, boardGet, type BookNumber, bookGet, CallError, peopleList, type Project, works, workshopGet, workshopPause } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconChevronDown, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
import { useEffect, useMemo } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { act } from "../../api.ts";
import { Failed, useCall, useShown } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { useFleet } from "../../store/fleet.ts";
import { humanOf, useBoards } from "../WorkTop.tsx";
import { Boards } from "./Boards.tsx";
import { Look } from "./Look.tsx";
import { shopOf } from "./model.ts";
import { Numbers } from "./Numbers.tsx";
import { Peek } from "./Peek.tsx";
import { People } from "./People.tsx";
import { Crew, Holds, Main, Speed, useHands, verdict } from "./Pulse.tsx";
import { Road } from "./Road.tsx";
import { Setup } from "./Setup.tsx";
import { You } from "./You.tsx";
import { shopPath } from "./words.ts";
import "./shop.css";

const TABS = [["", "Роадмап"], ["boards", "Доски"], ["people", "Сессии"], ["numbers", "Числа"], ["setup", "Устройство"]] as const;
/** С какого часа сделанное уже в проде: число книги, помеченное live, — возраст кода в проде, часов. */
export const liveAt = (numbers?: BookNumber[]) => { const n = numbers?.find((x) => x.live && x.value !== undefined); return n ? n.at! - n.value! * 3_600_000 : undefined; };
const bare = (e: unknown) => (e instanceof CallError && e.word === "no_workshop" ? e : null);

export function Workshop() {
  const { project, tab } = useParams(), go = useNavigate(), [last, setLast] = useLocal("workshop.project", ""), people = useCall(peopleList, {});
  const projects = people.data?.projects ?? [], pick = project ?? (projects.find((p) => p.id === last) ?? projects.find((p) => p.repo) ?? projects[0])?.id;
  useEffect(() => { if (!project && pick) go(shopPath(pick), { replace: true }); if (project && project !== last) setLast(project); }, [project, pick, go, last, setLast]);
  if (people.error) return <Failed error={people.error} retry={() => void people.refetch()} />;
  if (!project || !people.data) return <div className="hole">{people.data && !pick ? "Проектов нет" : null}</div>;
  return <Screen key={project} project={project} tab={tab ?? ""} projects={projects} />;
}

/** Меню проектов — они же одним взглядом: где работают и где ждут вас. Доски читает та же общая копия, что у списка «Работы». */
function Projects({ projects, project, tab }: { projects: Project[]; project: string; tab: string }) {
  const go = useNavigate(), sessions = useFleet((f) => f.sessions), { boards } = useBoards(projects, sessions), live = (p: string) => Object.values(sessions).filter((s) => s.spec.project === p && works(s)).length;
  return <>{projects.map((p) => { const n = live(p.id), asks = humanOf(boards.get(p.id)).length; return <Menu.Item key={p.id} onClick={() => go(shopPath(p.id, tab))} className="sh-pick" data-on={p.id === project || undefined}><span>{p.name}</span>{n > 0 && <span className="go" title="работают">{n}</span>}{asks > 0 && <b title="ждут вас">{asks}</b>}</Menu.Item>; })}</>;
}

/** Шапка: проект, разделы, пауза. */
export function Head({ project, tab, projects, paused, word }: { project: string; tab: string; projects: Project[]; /** определения нет — паузы тоже */ paused?: boolean; /** идёт, стоит, на паузе */ word?: ReturnType<typeof verdict> }) {
  const name = projects.find((p) => p.id === project)?.name ?? project;
  return (
    <header className={`sh-head${paused ? " paused" : ""}`}>
      <Menu position="bottom-start" offset={4} width={230}>
        <Menu.Target><button type="button" className="sh-proj" aria-label="Проект">{name}<IconChevronDown size={16} stroke={2} /></button></Menu.Target>
        <Menu.Dropdown><Projects projects={projects} project={project} tab={tab} /></Menu.Dropdown>
      </Menu>
      {word && <span className={`sh-word ${word.tone}`}>{word.word}</span>}
      <nav role="tablist" aria-label="Разделы мастерской">{TABS.map(([id, w]) => <Link key={id} role="tab" aria-selected={tab === id} to={shopPath(project, id)}>{w}</Link>)}</nav>
      {paused !== undefined && <button type="button" className="sh-pause" onClick={() => void act(workshopPause, { project, on: !paused })}>{paused ? <><IconPlayerPlay size={15} />Снять паузу</> : <><IconPlayerPause size={15} />Пауза</>}</button>}
    </header>
  );
}

function Screen({ project, tab, projects }: { project: string; tab: string; projects: Project[] }) {
  const onBoards = useCall(boardGet, { project }), onBook = useCall(bookGet, { project }), onDef = useCall(workshopGet, { project }), none = bare(onDef.error);
  useShown(none);
  const def = useMemo(() => (onDef.data || none ? actingDef(project, onDef.data?.def) : undefined), [onDef.data, none, project]), sessions = useFleet((f) => f.sessions), boards = onBoards.data?.boards;
  const live = liveAt(onBook.data?.numbers), s = useMemo(() => boards && shopOf(boards, sessions, Date.now(), live), [boards, sessions, live]), hands = useHands(project, def, s), error = onBoards.error, home = shopPath(project);
  return (
    <div className="scroll">
      <Peek s={s}>
        <div className="page shop">
          <Head project={project} tab={tab} projects={projects} paused={onDef.data ? !!onDef.data.paused : undefined} word={s && def ? verdict(s, hands, !!onDef.data?.paused) : undefined} />
          {error ? <Failed error={error} retry={() => void onBoards.refetch()} /> : !(s && def && boards) ? <div className="sh-wait" /> : (tab === "boards" ? <Boards s={s} boards={boards} def={def} hands={hands} numbers={onBook.data?.numbers ?? []} home={home} project={project} />
            : tab === "people" ? <People s={s} hands={hands} def={def} project={project} />
            : tab === "numbers" ? onBook.error ? <Failed error={onBook.error} retry={() => void onBook.refetch()} /> : onBook.data && <Numbers numbers={onBook.data.numbers} now={onBook.data.now} s={s} def={def} />
            : tab === "setup" ? <Setup a={onDef.data} s={s} hands={hands} connections={onBook.data?.connections} now={onBook.data?.now} /> : (
            <>
              {s.you.length > 0 && <You list={s.you} now={s.now} home={home} project={project} />}
              <Look project={project} now={s.now} />
              <div className="pulse"><Crew hands={hands} to={`${home}/people`} s={s} home={home} /><Speed s={s} /><Main n={onBook.data?.numbers.find((x) => x.main)} list={onBook.data?.numbers ?? []} home={home} s={s} /><Holds s={s} home={home} live={hands.some((h) => h.live)} /></div>
              <Road s={s} home={home} say={onBook.data?.numbers.some((x) => x.main)} />
            </>
          ))}
        </div>
      </Peek>
    </div>
  );
}

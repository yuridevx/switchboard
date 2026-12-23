// «Мастерская»: проект одной картиной. Слева — сделано, посередине — сейчас, справа — впереди; та же сетка у дел, досок и сессий.
import { actingDef, boardGet, bookGet, bookHistory, CallError, peopleList, type Project, works, workshopGet, workshopPause } from "@sb/protocol";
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
import { shopPath } from "./words.ts";
import { You } from "./You.tsx";
import "./shop.css";

const TABS = [["", "Роадмап"], ["boards", "Доски"], ["people", "Сессии"], ["numbers", "Числа"], ["setup", "Устройство"]] as const;
const bare = (e: unknown) => (e instanceof CallError && e.word === "no_workshop" ? e : null);

/** Чтения одного проекта и картина из них: доски, определение, книга. */
export function useShop(project: string) {
  const onBoards = useCall(boardGet, { project, full: true }), onBook = useCall(bookGet, { project }), onDef = useCall(workshopGet, { project }), people = useCall(peopleList, {}), none = bare(onDef.error), f = useFleet((x) => x), boards = onBoards.data?.boards, prod = onBook.data?.prod, paused = onDef.data?.paused;
  useShown(none);
  const def = useMemo(() => (onDef.data || none ? actingDef(project, onDef.data?.def) : undefined), [onDef.data, none, project]), s = useMemo(() => (boards && def ? shopOf(boards, f, Date.now(), { def, prod, paused }) : undefined), [boards, f, def, prod, paused]);
  return { s, def, boards, onBoards, onBook, applied: onDef.data, home: shopPath(project), name: people.data?.projects.find((p) => p.id === project)?.name };
}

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
  const go = useNavigate(), sessions = useFleet((f) => f.sessions), { boards } = useBoards(projects, sessions);
  return <>{projects.map((p) => { const n = Object.values(sessions).filter((s) => s.spec.project === p.id && works(s)).length, asks = humanOf(boards.get(p.id)).length; return <Menu.Item key={p.id} onClick={() => go(shopPath(p.id, tab))} className="sh-pick" data-on={p.id === project || undefined}><span>{p.name}</span>{n > 0 && <span className="go" title="работают">{n}</span>}{asks > 0 && <b title="ждут вас">{asks}</b>}</Menu.Item>; })}</>;
}

function Screen({ project, tab, projects }: { project: string; tab: string; projects: Project[] }) {
  const { s, def, boards, onBoards, onBook, applied, home } = useShop(project), hands = useHands(project, def, s), numbers = onBook.data?.numbers ?? [], points = useCall(bookHistory, { project }, { quiet: true }).data?.points ?? {}, paused = applied?.paused, word = s && verdict(s, hands, paused);
  return (
    <div className="scroll">
      <Peek s={s}>
        <div className="page shop">
          <header className={`sh-head${paused ? " paused" : ""}`}>
            <Menu position="bottom-start" offset={4} width={230}>
              <Menu.Target><button type="button" className="sh-proj" aria-label="Проект">{projects.find((p) => p.id === project)?.name ?? project}<IconChevronDown size={16} stroke={2} /></button></Menu.Target>
              <Menu.Dropdown><Projects projects={projects} project={project} tab={tab} /></Menu.Dropdown>
            </Menu>
            {word && <span className={`sh-word ${word.tone}`}>{word.word}</span>}
            <nav role="tablist" aria-label="Разделы мастерской">{TABS.map(([id, w]) => <Link key={id} role="tab" aria-selected={tab === id} to={shopPath(project, id)}>{w}</Link>)}</nav>
            {applied && <button type="button" className="sh-pause" aria-label={paused ? "Снять паузу" : "Пауза"} onClick={() => void act(workshopPause, { project, on: !paused })}>{paused ? <><IconPlayerPlay size={15} />Снять паузу</> : <><IconPlayerPause size={15} /><span>Пауза</span></>}</button>}
          </header>
          {onBoards.error ? <Failed error={onBoards.error} retry={() => void onBoards.refetch()} /> : !(s && def && boards) ? <div className="sh-wait" />
            : tab === "boards" ? <Boards s={s} boards={boards} def={def} hands={hands} numbers={numbers} points={points} home={home} project={project} />
            : tab === "people" ? <People s={s} hands={hands} def={def} project={project} />
            : tab === "numbers" ? onBook.error ? <Failed error={onBook.error} retry={() => void onBook.refetch()} /> : onBook.data && <Numbers numbers={numbers} points={points} now={onBook.data.now} s={s} def={def} />
            : tab === "setup" ? <Setup a={applied} s={s} hands={hands} connections={onBook.data?.connections} now={onBook.data?.now} /> : (
            <>
              <You list={s.you} now={s.now} home={home} />
              <Look project={project} now={s.now} />
              <div className="pulse"><Crew hands={hands} s={s} home={home} /><Speed s={s} /><Main list={numbers} points={points} home={home} s={s} /><Holds s={s} home={home} hands={hands} def={def} paused={paused} /></div>
              <Road s={s} home={home} say={numbers.some((x) => x.main)} />
            </>
          )}
        </div>
      </Peek>
    </div>
  );
}

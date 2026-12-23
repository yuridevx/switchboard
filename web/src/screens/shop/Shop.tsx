// «Мастерская»: проект одной картиной — шапка с проектом, вкладками и паузой; под ней раздел. Чтения на весь экран одни (useShop).
import { bookHistory, peopleList, type Project, works, workshopPause } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconChevronDown, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useShallow } from "zustand/react/shallow";
import { act } from "../../api.ts";
import { Failed, useCall } from "../../common.tsx";
import { humanOf, useProjectBoards } from "../../lib/boards.ts";
import { useLocal } from "../../lib/local.ts";
import { useFleet } from "../../store/fleet.ts";
import { Boards } from "./Boards.tsx";
import { useHands } from "./hands.ts";
import { Look } from "./Look.tsx";
import { Numbers } from "./Numbers.tsx";
import { Peek } from "./Peek.tsx";
import { People } from "./People.tsx";
import { Crew, Holds, Main, Speed, verdict } from "./Pulse.tsx";
import { Road } from "./Road.tsx";
import { Setup } from "./Setup.tsx";
import { useShop } from "./useShop.ts";
import { shopPath } from "./words.ts";
import { You } from "./You.tsx";
import "./shop.css";

const TABS = [["", "Роадмап"], ["boards", "Доски"], ["people", "Сессии"], ["numbers", "Числа"], ["setup", "Устройство"]] as const;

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
  const go = useNavigate(), boards = useProjectBoards(projects), busy = useFleet(useShallow((f) => projects.map((p) => Object.values(f.sessions).filter((s) => s.spec.project === p.id && works(s)).length)));
  return <>{projects.map((p, i) => { const n = busy[i], asks = humanOf(boards.get(p.id)).length; return <Menu.Item key={p.id} onClick={() => go(shopPath(p.id, tab))} className="sh-pick" data-on={p.id === project || undefined}><span>{p.name}</span>{n > 0 && <span className="go" title="работают">{n}</span>}{asks > 0 && <b title="ждут вас">{asks}</b>}</Menu.Item>; })}</>;
}

function Screen({ project, tab, projects }: { project: string; tab: string; projects: Project[] }) {
  const { s, def, boards, refused, retry, onBook, applied, home } = useShop(project), hands = useHands(project, def, s), book = onBook.data, numbers = book?.numbers ?? [], points = useCall(bookHistory, { project }, { quiet: true }).data?.points ?? {}, paused = applied?.paused, word = s && verdict(s, hands, paused);
  const body = () => {
    if (refused) return <Failed error={refused} retry={retry} />;
    if (!s || !def || !boards) return <div className="sh-wait" />;
    if (tab === "boards") return <Boards s={s} boards={boards} def={def} hands={hands} numbers={numbers} points={points} home={home} project={project} />;
    if (tab === "people") return <People s={s} hands={hands} def={def} project={project} />;
    if (tab === "setup") return <Setup project={project} a={applied} s={s} hands={hands} connections={book?.connections} now={book?.now} />;
    if (tab !== "numbers") return (
      <>
        <You list={s.you} now={s.now} home={home} />
        <Look project={project} now={s.now} />
        <div className="pulse"><Crew hands={hands} s={s} home={home} /><Speed s={s} deeds={numbers.some((x) => x.main)} /><Main list={numbers} points={points} home={home} s={s} /><Holds s={s} home={home} hands={hands} def={def} paused={paused} /></div>
        <Road s={s} home={home} />
      </>
    );
    return onBook.error ? <Failed error={onBook.error} retry={() => void onBook.refetch()} /> : book && <Numbers numbers={numbers} points={points} now={book.now} s={s} def={def} />;
  };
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
          {body()}
        </div>
      </Peek>
    </div>
  );
}

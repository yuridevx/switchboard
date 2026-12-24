// Шапка проекта — одна на все его разделы: имя с меню проектов, идёт ли работа, разделы, вопросы и «Пауза». «Документы» стоят под ней же.
import { peopleList, type Project, shopPath, workshopGet, workshopPause, type WsBoard } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconChevronDown, IconChevronLeft, IconHelpCircle, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { act } from "../../api.ts";
import { NONE, useCall, useMyPrefs } from "../../common.tsx";
import { type BoardsRead, useProjectBoards } from "../../lib/boards.ts";
import { useLocal } from "../../lib/local.ts";
import { byHand } from "../../lib/work.ts";
import { count, plural } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { useBrief, useGoing } from "./useBrief.ts";
import { type Verdict, verdict } from "./model.ts";
import { wordTo } from "./Pulse.tsx";
import { useSafe } from "./Safe.tsx";
import { useShop } from "./useShop.ts";
import { inView } from "./words.ts";
import "./shop.css";

/** Проекты, которые человеку можно открыть: свои, у админа — все. Кто пришёл или что есть, ещё не прочитано — undefined. */
export function useMine(all?: Project[]): Project[] | undefined {
  const you = useFleet((f) => f.you);
  return useMemo(() => (you ? all?.filter((p) => you.admin || p.members.includes(you.person)) : undefined), [all, you]);
}
/** Проект экрана: открытый по адресу — он и помнится, у «Документов» и мастерской один; адрес без проекта — прошлый, иначе первый с памятью. */
export function useLastProject(project: string | undefined, all: Project[] = []): string | undefined {
  const [last, setLast] = useLocal("project.last", "");
  useEffect(() => { if (project && project !== last) setLast(project); }, [project, last, setLast]);
  return project ?? (all.find((p) => p.id === last) ?? all.find((p) => p.repo) ?? all[0])?.id;
}

/** «Документы» среди разделов: адреса у них свои. */
export const DOCS = "docs";
const pathOf = (project: string, tab: string) => (tab === DOCS ? `/docs/${project}` : shopPath(project, tab));
/** Разделы по порядку. Карта есть у проекта, который назвал её корень в определении; у остальных на первом адресе — дела. */
const tabsOf = (map: boolean): Array<readonly [id: string, word: string]> => [...(map ? [["", "Карта"] as const] : []), [DOCS, "Документы"], [map ? "deeds" : "", "Дела"], ["boards", "Доски"], ["people", "Сессии"], ["numbers", "Числа"], ["setup", "Устройство"]];

/** Меню проектов — они же одним взглядом: идёт, стоит и за чем. С тикетами на досках — первыми, внутри обеих половин порядок тот, что
 *  человек поставил на «Работе». Доски соседей — та же общая копия, что у её списка; читаются до нажатия, а потом только при открытом меню, и в нём строки не
 *  переставляются. Доски открытого проекта страница уже прочла. */
function Projects({ project, tab, word, own, children }: { project: string; tab: string; /** слово открытого проекта и его доски — те же, что у страницы */ word?: Verdict; own: WsBoard[]; children?: ReactNode }) {
  const [open, setOpen] = useState(false), projects = useCall(peopleList, {}).data?.projects ?? NONE, { boards, ready } = useProjectBoards(projects.filter((p) => p.id !== project), open), hand = useMyPrefs().values.projects as string[] | undefined, [list, setList] = useState<Project[]>(NONE), full = (p: Project) => !!(p.id === project ? own : boards.get(p.id)?.boards)?.some((b) => b.tickets.length);
  const lay = () => { const all = [...projects].sort(byHand(hand ?? NONE)); setList(ready ? [...all.filter(full), ...all.filter((p) => !full(p))] : all); };
  return (
    <Menu position="bottom-start" offset={4} width={300} onOpen={lay} onChange={setOpen}>
      <Menu.Target><button type="button" className="sh-proj" aria-label="Проект"><span className="trunc">{projects.find((p) => p.id === project)?.name ?? project}</span><IconChevronDown size={16} stroke={2} style={{ flex: "none" }} /></button></Menu.Target>
      <Menu.Dropdown className="sh-menu">
        {list.map((p) => { const at = { p, tab, read: boards.get(p.id), bare: ready && !full(p) }; return p.id === project ? <Pick key={p.id} {...at} on word={word} /> : <Other key={p.id} {...at} />; })}
        {children}
      </Menu.Dropdown>
    </Menu>
  );
}
type At = { p: Project; tab: string; read?: BoardsRead; /** тикетов на досках нет */ bare: boolean };
function Pick({ p, tab, on, bare, word }: At & { on?: boolean; word?: Verdict }) {
  const go = useNavigate();
  return <Menu.Item onClick={() => go(pathOf(p.id, tab))} className="sh-pick" data-on={on} data-bare={bare || undefined}><span>{p.name}</span>{word && <small className={word.tone}>{word.word}</small>}</Menu.Item>;
}
const Other = (at: At) => <Pick {...at} word={useBrief(at.p.id, at.read)?.word} />;

export function ProjectHead({ project, tab, shop }: { project: string; tab: string; shop: ReturnType<typeof useShop> }) {
  const { asks } = useSafe(project), { s, def, applied, boards = NONE } = shop, going = useGoing(project, boards), waits = (s?.you.length ?? 0) + asks.length, paused = applied?.paused, word = s && verdict(s, going, paused), pause = () => void act(workshopPause, { project, on: !paused }), nav = useRef<HTMLElement>(null);
  // на телефоне разделы не помещаются в строку: открытый — на виду
  useEffect(() => { inView(nav.current, '[aria-selected="true"]'); }, [tab, def]);
  return (
    <header className={`sh-head${paused ? " paused" : ""}`}>
      <Projects project={project} tab={tab} word={word} own={boards}>{applied && !paused && <Menu.Item className="sh-rest" leftSection={<IconPlayerPause size={15} />} onClick={pause}>Поставить на паузу</Menu.Item>}</Projects>
      {word && <Link to={wordTo(s, word, shop.home)} className={`sh-word ${word.tone}`}>{word.word}</Link>}
      <nav ref={nav} role="tablist" aria-label="Разделы проекта">{/* пока определение не прочитано, первый раздел неизвестен: ряд не переставляется */}{def && tabsOf(def.map !== undefined).map(([id, w]) => <Link key={id} role="tab" aria-selected={tab === id} to={pathOf(project, id)}>{w}</Link>)}</nav>
      {/* вопросы его не встречают: их число — ссылкой, отвечает он, когда сам захочет */}
      {waits > 0 && <Link to={s?.you.length ? `${shopPath(project, "boards")}?b=human` : shopPath(project, "setup")} className="sh-ask" aria-label={`${count(waits, "вопрос", "вопроса", "вопросов")} вам`}><IconHelpCircle size={18} stroke={1.7} />{waits}<span>{plural(waits, "вопрос", "вопроса", "вопросов")} вам</span></Link>}
      {applied && <button type="button" className="sh-pause" onClick={pause}>{paused ? <><IconPlayerPlay size={15} />Снять паузу</> : <><IconPlayerPause size={15} />Пауза</>}</button>}
    </header>
  );
}

/** Телефон, запись или место: вместо шапки проекта — путь вверх: проект и место над открытым. Проект с картой ведёт на неё, без карты — к его документам. */
export function Up({ project, name, over }: { project: string; name: string; /** место над открытым: путь и имя */ over?: readonly [path: string, title: string] }) {
  const map = useCall(workshopGet, { project, full: true }, { quiet: true }).data?.def.map;
  return (
    <nav className="shop sh-up" aria-label="Вверх">
      <Link to={pathOf(project, map === undefined ? DOCS : "")}><IconChevronLeft size={18} stroke={1.8} style={{ flex: "none" }} /><span className="trunc">{name}</span></Link>
      {over && <>·<Link to={`${pathOf(project, DOCS)}/at/${over[0]}`}><span className="trunc">{over[1]}</span></Link></>}
    </nav>
  );
}

/** Та же шапка над «Документами»: картину проекта она читает сама, и минута в ней экран под собой не перерисовывает. */
export function DocsHead({ project }: { project: string }) {
  return <div className="shop sh-top"><ProjectHead project={project} tab={DOCS} shop={useShop(project)} /></div>;
}

// Шапка проекта — одна на все его разделы: имя с меню проектов, идёт ли работа, разделы, вопросы, «Задача» и «Пауза». «Документы» стоят под ней же.
import { peopleList, type Project, shopPath, workshopGet, workshopPause, type WsBoard, type WsPause } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconChevronDown, IconChevronLeft, IconHelpCircle, IconPlayerPause, IconPlayerPlay, IconPlus } from "@tabler/icons-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useShallow } from "zustand/react/shallow";
import { act } from "../../api.ts";
import { NONE, useCall, useMyPrefs } from "../../common.tsx";
import { useProjectBoards } from "../../lib/boards.ts";
import { useLocal } from "../../lib/local.ts";
import { AT_WORK, stIn } from "../../lib/state.tsx";
import { byHand } from "../../lib/work.ts";
import { count, plural } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { useHands } from "./hands.ts";
import { seatsIn, type Shop, shopOf } from "./model.ts";
import { type Verdict, verdict, wordTo } from "./Pulse.tsx";
import { useSafe } from "./Safe.tsx";
import { useShop } from "./useShop.ts";
import { inView, nameParts } from "./words.ts";
import "./shop.css";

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

const tickets = (boards: WsBoard[] = []) => boards.some((b) => b.tickets.length > 0);
/** Меню проектов — они же одним взглядом: идёт, стоит и за чем. С тикетами на досках — первыми, внутри обеих половин порядок тот, что
 *  человек поставил на «Работе». Доски — та же общая копия, что у её списка; читаются до нажатия, и в открытом меню строки не переставляются. */
function Projects({ project, tab, word, children }: { project: string; tab: string; /** слово открытого проекта — то же, что в шапке */ word?: Verdict; children?: ReactNode }) {
  const projects = useCall(peopleList, {}).data?.projects ?? NONE, { boards, paused, ready } = useProjectBoards(projects), hand = useMyPrefs().values.projects as string[] | undefined, [list, setList] = useState<Project[]>(NONE), full = (p: Project) => tickets(boards.get(p.id));
  const lay = () => { const all = [...projects].sort(byHand(hand ?? NONE)); setList(ready ? [...all.filter(full), ...all.filter((p) => !full(p))] : all); };
  return (
    <Menu position="bottom-start" offset={4} width={300} onOpen={lay}>
      <Menu.Target><button type="button" className="sh-proj" aria-label="Проект"><span className="trunc">{projects.find((p) => p.id === project)?.name ?? project}</span><IconChevronDown size={16} stroke={2} style={{ flex: "none" }} /></button></Menu.Target>
      <Menu.Dropdown className="sh-menu">
        {list.map((p) => { const at = { p, tab, boards: boards.get(p.id), paused: paused.get(p.id), bare: ready && !full(p) }; return p.id === project ? <Pick key={p.id} {...at} on word={word} /> : <Other key={p.id} {...at} />; })}
        {children}
      </Menu.Dropdown>
    </Menu>
  );
}
type At = { p: Project; tab: string; boards?: WsBoard[]; paused?: WsPause; /** тикетов на досках нет */ bare: boolean };
function Pick({ p, tab, on, bare, word }: At & { on?: boolean; word?: Verdict }) {
  const go = useNavigate();
  return <Menu.Item onClick={() => go(pathOf(p.id, tab))} className="sh-pick" data-on={on} data-bare={bare || undefined}><span>{p.name}</span>{word && <small className={word.tone}>{word.word}</small>}</Menu.Item>;
}
/** Соседний проект и слово о нём — по его доскам, паузе и сессиям: определение его не прочитано. */
function useBrief(project: string, boards: WsBoard[] = NONE, paused?: WsPause): { s: Shop; word: Verdict } | undefined {
  const own = useFleet(useShallow((f) => Object.values(f.sessions).filter((s) => s.spec.project === project).map((s) => s.callsign))), f = useFleet(useMemo(() => seatsIn([...new Set([...own, ...boards.flatMap((b) => b.tickets.flatMap((t) => t.holder ?? []))])]), [own, boards]));
  return useMemo(() => { const s = shopOf(boards, f, Date.now(), { paused }); return s.items.size ? { s, word: verdict(s, own.some((c) => f.sessions[c] && AT_WORK.has(stIn(f, f.sessions[c]))), paused) } : undefined; }, [boards, f, own, paused]);
}
const Other = ({ boards, paused, ...at }: At) => <Pick {...at} word={useBrief(at.p.id, boards, paused)?.word} />;
/** Проект одной строкой в списке «Работы»: идёт ли, сколько дел готово за сутки и чего ждут. Нажали — его страница. */
export function Brief({ project, boards, paused }: { project: string; boards?: WsBoard[]; paused?: WsPause }) {
  const got = useBrief(project, boards, paused), c = got?.s.causes[0], n = got?.s.over.length ?? 0;
  if (!got) return null;
  return <Link to={shopPath(project)} className="said brief" onClick={(e) => e.stopPropagation()}>{[got.word.word, n > 0 && `${count(n, "дело", "дела", "дел")} за сутки`, c?.hold === "ticket" && `${c.n} ждут «${nameParts(c.x!.t.title)[0]}»`].filter(Boolean).join(" · ")}</Link>;
}

export function ProjectHead({ project, tab, shop, working }: { project: string; tab: string; shop: ReturnType<typeof useShop>; /** работает ли сейчас хоть одна его сессия */ working: boolean }) {
  const { asks } = useSafe(project), { s, def, applied } = shop, waits = (s?.you.length ?? 0) + asks.length, paused = applied?.paused, word = s && verdict(s, working, paused), pause = () => void act(workshopPause, { project, on: !paused }), nav = useRef<HTMLElement>(null);
  // на телефоне разделы не помещаются в строку: открытый — на виду
  useEffect(() => { inView(nav.current, '[aria-selected="true"]'); }, [tab, def]);
  return (
    <header className={`sh-head${paused ? " paused" : ""}`}>
      <Projects project={project} tab={tab} word={word}>{applied && !paused && <Menu.Item className="sh-rest" leftSection={<IconPlayerPause size={15} />} onClick={pause}>Поставить на паузу</Menu.Item>}</Projects>
      {word && <Link to={wordTo(s, word, shop.home)} className={`sh-word ${word.tone}`}>{word.word}</Link>}
      <nav ref={nav} role="tablist" aria-label="Разделы проекта">{/* пока определение не прочитано, первый раздел неизвестен: ряд не переставляется */}{def && tabsOf(def.map !== undefined).map(([id, w]) => <Link key={id} role="tab" aria-selected={tab === id} to={pathOf(project, id)}>{w}</Link>)}</nav>
      {/* вопросы его не встречают: их число — ссылкой, отвечает он, когда сам захочет */}
      {waits > 0 && <Link to={s?.you.length ? `${shopPath(project, "boards")}?b=human` : shopPath(project, "setup")} className="sh-ask" aria-label={`${count(waits, "вопрос", "вопроса", "вопросов")} вам`}><IconHelpCircle size={18} stroke={1.7} />{waits}<span>{plural(waits, "вопрос", "вопроса", "вопросов")} вам</span></Link>}
      {/* без досок ролей завести задачу некуда */}
      {!!s?.boards.length && <Link to={`${shopPath(project, "boards")}?new`} className="sh-new" aria-label="Задача"><IconPlus size={16} stroke={2} /><span>Задача</span></Link>}
      {applied && <button type="button" className="sh-pause" onClick={pause}>{paused ? <><IconPlayerPlay size={15} />Снять паузу</> : <><IconPlayerPause size={15} />Пауза</>}</button>}
    </header>
  );
}

/** Телефон, запись или место: вместо шапки проекта — путь вверх: проект и место над открытым. Проект с картой ведёт на неё, без карты — к его документам. */
export function Up({ project, name, over }: { project: string; name: string; /** место над открытым: путь и имя */ over?: readonly [path: string, title: string] }) {
  const map = useCall(workshopGet, { project }, { quiet: true }).data?.def.map;
  return (
    <nav className="shop sh-up" aria-label="Вверх">
      <Link to={pathOf(project, map === undefined ? DOCS : "")}><IconChevronLeft size={18} stroke={1.8} style={{ flex: "none" }} /><span className="trunc">{name}</span></Link>
      {over && <>·<Link to={`${pathOf(project, DOCS)}/at/${over[0]}`}><span className="trunc">{over[1]}</span></Link></>}
    </nav>
  );
}

/** Та же шапка над «Документами»: картину проекта она читает сама, и минута в ней экран под собой не перерисовывает. */
export function DocsHead({ project }: { project: string }) {
  const shop = useShop(project), working = useHands(project, shop.def, shop.s).some((h) => h.live);
  return <div className="shop sh-top"><ProjectHead project={project} tab={DOCS} shop={shop} working={working} /></div>;
}

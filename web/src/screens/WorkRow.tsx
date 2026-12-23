// Строка дерева «Работы»: одна сессия — одна строка одной высоты. Три канала, у каждого одно дело: значок — состояние, слова — кто она и чем занята,
// правый край — время. Дерево говорит только место; занятость ничего не двигает.
import { asks, type SessionRow, works, type WsRow } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconChevronDown, IconChevronRight, IconFolder, IconFolderOpen, IconGripVertical, IconInfinity, IconTicket } from "@tabler/icons-react";
import { type CSSProperties, memo, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { ModelIcon } from "../lib/ModelIcon.tsx";
import { hhmm } from "../lib/time.ts";
import { askWord, isFolder } from "../lib/work.ts";
import { branchId } from "../lib/worklist.ts";
import { spoken, ticketPath } from "../session/index.ts";

/** Состояние сессии — одно, в порядке внимания человека. */
export const STATES = ["ask", "failed", "done", "busy", "back", "pack", "start", "other", "limit", "rest", "stop", "asleep", "off", "stopped", "idle"] as const;
export type St = (typeof STATES)[number];
export const ST_WORD: Record<St, string> = {
  ask: "ждёт вас", failed: "сбой", done: "закончила — не прочитано", busy: "работает", back: "ход кончен, фон идёт", pack: "сжимает контекст", start: "запускается", other: "ждёт ответа не от вас",
  limit: "ждёт сброса лимита", rest: "отдыхает до часа", stop: "останавливается", asleep: "компьютер спит — сообщение разбудит", off: "нет связи", stopped: "остановлена", idle: "свободна",
};
/** link — что с её машиной: потеряна или заказанная спит. */
export function stateOf(s: SessionRow, me: string, link?: "off" | "asleep"): St {
  if (link === "off") return "off";
  if (s.state === "failed" && !s.wait) return "failed";
  if (s.ask) return asks(s, me) ? "ask" : "other";
  if (s.wait) return "limit";
  if (link) return link;
  if (s.state === "starting") return "start";
  if (s.state === "stopping") return "stop";
  if (s.compacting) return "pack";
  if (s.state === "busy") return "busy";
  if (works(s)) return "back";
  if (s.unread?.includes(me)) return "done";
  if (s.rest) return "rest";
  return s.state === "stopped" ? "stopped" : "idle";
}
/** Кто под свёрнутой веткой зовёт человека — по порядку важности — и кто в деле. */
const CALLS: Array<[St, string]> = [["ask", "ждут вас"], ["failed", "упали"], ["done", "закончили"]], AT_WORK = new Set<St>(["busy", "back", "pack", "start"]);
/** Насколько строка видна: стоит без процесса или связи — бледно, свободна и отдыхает — спокойно; чьё время важно — тёмным. */
const COLD = new Set<St>(["off", "stopped"]), CALM = new Set<St>(["idle", "rest", "asleep", "stop"]), TIMED = new Set<St>(["ask", "failed", "done", "limit", "rest"]);

/** Значок состояния. Все одного размера — круг в одной клетке: сменилось состояние — сменился рисунок, а не место и не величина.
 *  Полный круг со знаком — зовёт вас; синее — в деле; кольцо — ждёт или стоит, внутри — чего. */
export function StateMark({ st }: { st: St }) {
  const line = { fill: "none", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const disc = (c: string) => <circle cx="6" cy="6" r="5.25" className={`f-${c}`} />, ring = (c: string, dash?: string) => <circle cx="6" cy="6" r="4.5" className={`s-${c}`} {...line} strokeDasharray={dash} />;
  const face: Record<St, ReactNode> = {
    ask: <>{disc("wait")}<path d="M4.45 4.6a1.6 1.6 0 1 1 2.35 1.42c-.52.28-.8.56-.8 1.03" className="s-on" {...line} strokeWidth={1.35} /><circle cx="6" cy="8.85" r=".78" className="f-on" /></>,
    failed: <>{disc("fail")}<path d="M6 3.1v3.3" className="s-on" {...line} strokeWidth={1.55} /><circle cx="6" cy="8.7" r=".85" className="f-on" /></>,
    done: <>{disc("idle")}<path d="M3.6 6.2 5.3 7.9 8.5 4.5" className="s-on" {...line} /></>,
    busy: disc("busy"),
    back: <>{ring("busy")}<circle cx="6" cy="6" r="2" className="f-busy" /></>,
    pack: <>{disc("busy")}<path d="M3.7 6h4.6" className="s-on" {...line} /></>,
    start: ring("busy", "2.3 2.41"),
    stop: ring("mute", "2.3 2.41"),
    other: <>{ring("wait")}<circle cx="6" cy="6" r="1.6" className="f-wait" /></>,
    limit: <>{ring("wait")}<path d="M6 3.8V6l1.5 1" className="s-wait" {...line} strokeWidth={1.25} /></>,
    rest: <path d="M10.6 7.5A4.75 4.75 0 0 1 4.5 1.4 4.8 4.8 0 1 0 10.6 7.5Z" className="s-busy" {...line} strokeWidth={1.4} />,
    asleep: <>{ring("mute")}<path d="M4.6 4.5h2.8L4.6 7.5h2.8" className="s-mute" {...line} strokeWidth={1.1} /></>,
    off: <>{ring("mute")}<path d="M3 9 9 3" className="s-mute" {...line} strokeWidth={1.3} /></>,
    stopped: <>{ring("mute")}<rect x="4.4" y="4.4" width="3.2" height="3.2" rx=".6" className="f-mute" /></>,
    idle: ring("calm"),
  };
  return <svg className="st" viewBox="0 0 12 12" role="img" aria-label={ST_WORD[st]} data-st={st}>{face[st]}</svg>;
}

/** Слова состояния — продолжением имени: только у тех, кому есть что сказать. */
export function saysOf(s: SessionRow, st: St): string | undefined {
  switch (st) {
    case "ask": case "other": return askWord(s.ask!);
    case "failed": return s.error ?? "сбой";
    case "done": return s.result ? spoken(s.result).trim() : "закончила";
    case "busy": case "back": return s.now?.text ?? s.doing;
    case "pack": case "start": case "stop": return ST_WORD[st];
    case "limit": return "сброс лимита";
    case "rest": return s.rest?.text || s.now?.text;
    case "off": return "нет связи";
    case "asleep": case "stopped": case "idle": return undefined;
  }
}
const DAY = 24 * 60;
/** Правый край одним коротким словом: сколько прошло с последней работы; у ждущих своего часа — этот час, а не сегодня — через сколько дней. */
export function timeOf(s: SessionRow, st: St, now = Date.now()): string {
  const until = st === "limit" ? s.wait : st === "rest" ? s.rest?.until : undefined, min = Math.max(0, Math.round((until ? until - now : now - (s.last ?? s.since)) / 60_000));
  if (until && min < DAY) return hhmm(until);
  return min < 60 ? `${min || "<1"}м` : min < DAY ? `${Math.floor(min / 60)}ч` : min < 14 * DAY ? `${Math.floor(min / DAY)}д` : `${Math.floor(min / 7 / DAY)}н`;
}

const Stands = () => <span className="tk stands" role="img" aria-label="тикет стоит"><IconTicket stroke={1.9} /></span>;
/** Кто под свёрнутым: в первой клетке — самый важный из тех, кто зовёт, за ними — вставший тикет; во второй — работает ли кто-то. */
export const Lit = memo(function Lit({ sts, jam }: { sts: St[]; /** у кого-то из них стоит тикет */ jam?: boolean }) {
  const calls = CALLS.find(([st]) => sts.includes(st)), busy = sts.some((x) => AT_WORK.has(x));
  return <><span className="ic" title={calls?.[1]}>{calls ? <StateMark st={calls[0]} /> : jam && <Stands />}</span><span className="ic" title={busy ? "работают" : undefined}>{busy && <StateMark st="busy" />}</span></>;
}, alike);

/** Свойства те же — не рисуется: списки сверяются по содержимому, их складывают заново на каждый кадр. */
export function alike<P extends object>(a: P, b: P): boolean {
  return (Object.keys({ ...a, ...b }) as Array<keyof P>).every((k) => {
    const x: unknown = a[k], y: unknown = b[k];
    return Object.is(x, y) || (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => Object.is(v, y[i])));
  });
}

/** Что стоит в строке — «Вид списка». */
export type Shows = { doing: boolean; ticket: boolean; model: boolean; when: boolean; call: boolean };
/** menu — открыть меню этой строки; без позывного — закрыть. */
export type RowActs = { open: (c: string) => void; fold: (id: string, self?: boolean) => void; grab: (c: string, e: PointerEvent) => void; menu: (c?: string) => void };
export type RowProps = {
  s: SessionRow; st: St; label: string; /** чем тёзки различаются */ tag?: string; depth: number; says?: string; time: string; shows: Shows; on: RowActs;
  /** состояния всех, кто под ней: она верхняя */ under?: St[]; /** у неё или у кого-то под ней стоит тикет */ jam?: boolean; shut?: boolean;
  selected?: boolean; dragging?: boolean; /** на неё кладут */ target?: boolean; /** строку можно взять */ free?: boolean; group?: string; stuck?: WsRow[]; holds?: WsRow[]; /** что это за тикеты и почему стоят — подсказкой знака */ tells?: string;
  /** под рукой у строки ручка: потянуть — перенести, нажать — меню */ acts?: boolean; /** меню открыто — его пункты */ menu?: ReactNode;
};
/** Куда ведут тикеты сессии: один — на свою страницу, несколько — на доски проекта. */
export const ticketsPath = (project: string | undefined, all: WsRow[]): string => (all.length > 1 ? `/workshop/${project ?? ""}/boards` : ticketPath(all[0].id));
const Ticket = ({ s, stuck = [], holds = [], tells }: { s: SessionRow; stuck?: WsRow[]; holds?: WsRow[]; tells?: string }) => {
  const all = stuck.length ? stuck : holds;
  return all.length ? <Link className={stuck.length ? "tk stands" : "tk"} title={tells} to={ticketsPath(s.spec.project, all)} aria-label={stuck.length ? "тикет стоит" : "держит тикет"} onClick={(e) => e.stopPropagation()}><IconTicket stroke={1.9} /></Link> : null;
};

export const Row = memo(function Row({ s, st, label, tag, depth, says, time, shows, on, under, jam, shut, selected, dragging, target, free, group, stuck, holds, tells, acts, menu }: RowProps) {
  const c = s.callsign, folder = isFolder(s), lit = !!under && !!shut, colon = label.indexOf(": "), role = colon > 0 && colon < 48 ? colon + 1 : 0;
  const Shape = under && !shut ? IconFolderOpen : IconFolder;
  return (
    <div className={`rowwrap${under ? " over" : ""}${dragging ? " dragging" : ""}${target ? " target" : ""}`} data-drag-id={c} data-drag-group={group} data-depth={depth} onPointerDown={free ? (e) => on.grab(c, e) : undefined}>
      <div className={`cl${selected ? " sel" : ""}${under ? " top" : ""}${folder || CALM.has(st) ? " calm" : COLD.has(st) ? " cold" : ""}`} role="button" tabIndex={0} data-call={c} aria-current={selected || undefined}
        style={{ "--d": Math.min(depth, 8) } as CSSProperties} onClick={() => on.open(c)} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && on.open(c)}>
        {under ? <button type="button" className="chev" aria-expanded={!shut} aria-label={`${shut ? "Раскрыть" : "Свернуть"}: ${label}`} onClick={(e) => (e.stopPropagation(), on.fold(branchId(s), true))}>{shut ? <IconChevronRight /> : <IconChevronDown />}</button> : <span className="chev" />}
        {folder ? <Shape stroke={1.9} className="st fold" role="img" aria-label="папка" /> : <StateMark st={st} />}
        <span className="nm">
          <span className="who"><span className="name">{role ? <><b>{label.slice(0, role)}</b>{label.slice(role)}</> : label}</span>{(shows.call || tag) && <span className="tag">{shows.call ? c : tag}</span>}{s.spec.persist && <IconInfinity stroke={1.9} className="inf" role="img" aria-label="непрерывный режим" />}</span>
          {shows.doing && says && !shut && <span className="said">{says}</span>}
        </span>
        {/* клетки — по включённым выключателям: выключенное отдаёт место имени. От состояния их число не зависит. У свёрнутой две клетки свои: кто зовёт и кто работает */}
        <span className="end">
          {lit ? <Lit sts={under} jam={jam} /> : <>{shows.ticket && <span className="ic"><Ticket s={s} stuck={stuck} holds={holds} tells={tells} /></span>}{shows.model && <span className="ic">{!folder && <ModelIcon model={s.spec.model} />}</span>}</>}
          {(shows.when || lit) && <span className={`tm${TIMED.has(st) ? " hot" : ""}`}>{lit ? under.length : folder ? "" : time}</span>}
        </span>
        {acts && <Handle c={c} label={label} on={on} menu={menu} />}
      </div>
    </div>
  );
}, alike);

/** Одна кнопка под рукой: потянуть — перенести, нажать — меню. Меню одно на список: оно есть у той строки, где его открыли. */
function Handle({ c, label, on, menu }: { c: string; label: string; on: RowActs; menu?: ReactNode }) {
  const knob = <button type="button" className="handle" data-grab aria-haspopup="menu" title={"Потянуть — перенести\nНажать — меню"} aria-label={`Место и действия: ${label}`} onClick={(e) => (e.stopPropagation(), menu || on.menu(c))}><IconGripVertical stroke={2.4} /></button>;
  return (
    <span className="rowacts">
      {menu ? (
        <Menu opened onChange={() => on.menu()} withinPortal position="bottom-end" offset={4} width={232}>
          <Menu.Target>{knob}</Menu.Target>
          <Menu.Dropdown onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>{menu}</Menu.Dropdown>
        </Menu>
      ) : knob}
    </span>
  );
}

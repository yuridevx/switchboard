// Строка дерева «Работы»: одна сессия — одна строка одной высоты. Три канала, у каждого одно дело: значок — состояние, слова — кто она и чем занята,
// правый край — время. Дерево говорит только место; занятость ничего не двигает.
import type { SessionRow, WsRow } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconChevronDown, IconChevronRight, IconFolder, IconFolderOpen, IconGripVertical, IconInfinity, IconTicket } from "@tabler/icons-react";
import { type CSSProperties, memo, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { ModelIcon } from "../lib/ModelIcon.tsx";
import { haltSays } from "../lib/names.tsx";
import { AT_WORK, type St, ST_WORD, StateMark } from "../lib/state.tsx";
import { hhmm } from "../lib/time.ts";
import { askWord, isFolder } from "../lib/work.ts";
import { branchId } from "../lib/worklist.ts";
import { spoken, ticketPath } from "../session/index.ts";
import "./work.css";

/** Кто под свёрнутой веткой зовёт человека — по порядку важности — и кто в деле. */
const CALLS: Array<[St, string]> = [["ask", "ждут вас"], ["failed", "упали"], ["done", "закончили"]];
/** Насколько строка видна: стоит без процесса или связи — бледно, свободна и отдыхает — спокойно; чьё время важно — тёмным. */
const COLD = new Set<St>(["off", "stopped"]), CALM = new Set<St>(["idle", "rest", "asleep", "stopping"]), TIMED = new Set<St>(["ask", "failed", "done", "limit", "rest"]);

/** Слова состояния — продолжением имени: только у тех, кому есть что сказать. */
export function saysOf(s: SessionRow, st: St): string | undefined {
  switch (st) {
    case "ask": case "other": return askWord(s.ask!);
    case "failed": return s.error ?? "сбой";
    case "done": return s.result ? spoken(s.result).trim() : "закончила";
    case "busy": case "back": return s.now?.text ?? s.doing;
    case "pack": case "starting": case "stopping": return ST_WORD[st];
    case "limit": return "сброс лимита";
    case "rest": return s.rest?.text || s.now?.text;
    case "off": return "нет связи";
    case "stopped": return s.halt && !isFolder(s) ? haltSays(s.halt) : undefined;
    case "asleep": case "idle": return undefined;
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
/** Кто под свёрнутым: в первой клетке — самый важный из тех, кто зовёт, за ними — тикет: вопрос человеку с доски, а нет его — вставший; во второй — работает ли кто-то. Вопрос с доски висит днями и нового не закрывает. */
const Lit = memo(function Lit({ sts, jam, asks }: { sts: St[]; /** у кого-то из них стоит тикет */ jam?: boolean; asks?: ReactNode }) {
  const calls = CALLS.find(([st]) => sts.includes(st)), busy = sts.some((x) => AT_WORK.has(x));
  return <><span className="ic" title={calls?.[1]}>{calls ? <StateMark st={calls[0]} /> : asks || (jam && <Stands />)}</span><span className="ic" title={busy ? "работают" : undefined}>{busy && <StateMark st="busy" />}</span></>;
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

/** Имя, слова и клетки: одни у строки сессии и у заголовка проекта, где стоит его корневая; нет сессии — нет и её слов и клеток. */
export function Face({ s, st, name, tag, brief, says, time, shows, under = [], jam, shut, stuck, holds, tells, asks }: { /** вместо фразы сессии — слова о проекте, и у свёрнутого */ brief?: ReactNode; s?: SessionRow; st?: St; name: ReactNode; tag?: string; says?: string; time?: string; shows: Shows; /** состояния всех, кто под ней */ under?: St[]; jam?: boolean; shut?: boolean; stuck?: WsRow[]; holds?: WsRow[]; /** подсказка знака тикета */ tells?: string; /** вопросы человеку с досок проекта — на месте её тикета; у свёрнутого — после тех, кто зовёт */ asks?: ReactNode }) {
  const folder = !!s && isFolder(s), lit = under.length > 0 && !!shut;
  return (
    <>
      <span className="nm">
        <span className="who"><span className="name">{name}</span>{(tag || (shows.call && s)) && <span className="tag">{shows.call && s ? s.callsign : tag}</span>}{s?.spec.persist && <IconInfinity stroke={1.9} className="inf" role="img" aria-label="непрерывный режим" />}</span>
        {brief ? shows.doing && brief : shows.doing && says && !shut && <span className="said">{says}</span>}
      </span>
      {/* клетки — по включённым выключателям: выключенное отдаёт место имени. От состояния их число не зависит. У свёрнутой две клетки свои: кто зовёт и кто работает */}
      <span className="end">
        {lit ? <Lit sts={under} jam={jam} asks={shows.ticket && asks} /> : <>{shows.ticket && <span className="ic">{asks || (s && <Ticket s={s} stuck={stuck} holds={holds} tells={tells} />)}</span>}{shows.model && <span className="ic">{s && !folder && <ModelIcon model={s.spec.model} />}</span>}</>}
        {(shows.when || lit) && <span className={`tm${st && TIMED.has(st) ? " hot" : ""}`}>{lit ? under.length : folder ? "" : time}</span>}
      </span>
    </>
  );
}

export const Row = memo(function Row({ s, st, label, tag, depth, says, time, shows, on, under, jam, shut, selected, dragging, target, free, group, stuck, holds, tells, acts, menu }: RowProps) {
  const c = s.callsign, folder = isFolder(s), colon = label.indexOf(": "), role = colon > 0 && colon < 48 ? colon + 1 : 0;
  const Shape = under && !shut ? IconFolderOpen : IconFolder;
  return (
    <div className={`rowwrap${under ? " over" : ""}${dragging ? " dragging" : ""}${target ? " target" : ""}`} data-drag-id={c} data-drag-group={group} data-depth={depth} onPointerDown={free ? (e) => on.grab(c, e) : undefined}>
      <div className={`cl${selected ? " sel" : ""}${under ? " top" : ""}${folder || CALM.has(st) ? " calm" : COLD.has(st) ? " cold" : ""}`} role="button" tabIndex={0} data-call={c} aria-current={selected || undefined}
        style={{ "--d": Math.min(depth, 8) } as CSSProperties} onClick={() => on.open(c)} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && on.open(c)}>
        {under ? <button type="button" className="chev" aria-expanded={!shut} aria-label={`${shut ? "Раскрыть" : "Свернуть"}: ${label}`} onClick={(e) => (e.stopPropagation(), on.fold(branchId(s), true))}>{shut ? <IconChevronRight /> : <IconChevronDown />}</button> : <span className="chev" />}
        {folder ? <Shape stroke={1.9} className="st fold" role="img" aria-label="папка" /> : <StateMark st={st} />}
        <Face s={s} st={st} name={role ? <><b>{label.slice(0, role)}</b>{label.slice(role)}</> : label} tag={tag} says={says} time={time} shows={shows} under={under} jam={jam} shut={shut} stuck={stuck} holds={holds} tells={tells} />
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

/** Строки сессий на чужом экране: без отступа стрелки и ручек списка. */
export const RowList = ({ children }: { children: ReactNode }) => <div className="here">{children}</div>;

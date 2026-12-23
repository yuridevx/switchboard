// Строка дерева: одна сессия — одна строка одной высоты. Три канала, у каждого одно дело: значок — состояние, слова — кто она и чем занята,
// правый край — время. Дерево говорит только место; занятость ничего не двигает.
import { asks, isUp, type SessionRow, works, type WsRow } from "@sb/protocol";
import { Menu } from "@mantine/core";
import { IconArrowBarToLeft, IconArrowDown, IconArrowUp, IconChevronDown, IconChevronRight, IconCornerDownRight, IconFolder, IconFolderOpen, IconFolderPlus, IconGripVertical, IconInfinity, IconMessagePlus, IconPencil, IconTicket, IconTrash } from "@tabler/icons-react";
import { memo, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { ModelIcon } from "../lib/ModelIcon.tsx";
import { hhmm } from "../lib/time.ts";
import { askWord } from "../lib/work.ts";
import { spoken, ticketPath } from "../session/index.ts";
import { newPath } from "../shell/NewSession.tsx";

/** Состояние сессии — одно, в порядке внимания человека. */
export const STATES = ["ask", "failed", "done", "busy", "back", "pack", "start", "other", "limit", "rest", "stop", "asleep", "off", "stopped", "idle"] as const;
export type St = (typeof STATES)[number];
export const ST_WORD: Record<St, string> = {
  ask: "ждёт вас", failed: "сбой", done: "закончила — не прочитано", busy: "работает", back: "ход кончен, фон идёт", pack: "сжимает контекст", start: "запускается", other: "ждёт ответа не от вас",
  limit: "ждёт сброса лимита", rest: "отдыхает до часа", stop: "останавливается", asleep: "компьютер спит — сообщение разбудит", off: "нет связи", stopped: "остановлена", idle: "свободна",
};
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
/** Зовёт человека · в деле: по ним светит свёрнутая ветка. */
export const LIT: Array<{ st: St; of: St[]; word: string }> = [
  { st: "ask", of: ["ask"], word: "ждут вас" }, { st: "failed", of: ["failed"], word: "упали" }, { st: "done", of: ["done"], word: "закончили" }, { st: "busy", of: ["busy", "back", "pack", "start"], word: "работают" },
];
const WARM = new Set<St>(["ask", "failed", "done", "busy", "back", "pack", "start", "other", "limit"]);

/** Значок состояния. Все одного размера — круг 10,5 точки в клетке 12: сменилось состояние — сменился рисунок, а не место и не величина.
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
    default: return undefined;
  }
}
/** Правый край: сколько прошло с последней работы; у ждущих часа — сам час. */
export function timeOf(s: SessionRow, st: St, now = Date.now()): string {
  const until = st === "limit" ? s.wait : st === "rest" ? s.rest?.until : undefined;
  if (until) return hhmm(until);
  const min = Math.max(0, Math.round((now - (s.last ?? s.since)) / 60_000));
  return min < 60 ? `${min || "<1"}м` : min < 1440 ? `${Math.floor(min / 60)}ч` : min < 14 * 1440 ? `${Math.floor(min / 1440)}д` : `${Math.floor(min / 10080)}н`;
}

/** Кто под свёрнутым: в первой клетке — самый важный из тех, кто зовёт, во второй — работают ли. Клетки те же, что у тикета и модели. */
export const Lit = memo(function Lit({ sts }: { sts: St[] }) {
  const calls = LIT.slice(0, 3).find(({ of }) => sts.some((x) => of.includes(x))), busy = sts.some((x) => LIT[3].of.includes(x));
  return <><span className="ic" title={calls?.word}>{calls && <StateMark st={calls.st} />}</span><span className="ic" title={busy ? LIT[3].word : undefined}>{busy && <StateMark st="busy" />}</span></>;
}, (a, b) => a.sts.join() === b.sts.join());

export type Shows = { doing: boolean; ticket: boolean; model: boolean; when: boolean; call: boolean };
export type RowActs = { open: (c: string) => void; fold: (id: string, self?: boolean) => void; grab: (c: string, e: PointerEvent) => void; go: (to: string) => void; shift: (c: string, d: -1 | 1) => void; place: (c: string) => void; root: (c: string) => void; name: (c: string) => void; drop: (c: string) => void; folder: (project: string, top?: string) => void };
export type RowProps = {
  s: SessionRow; st: St; label: string; /** чем тёзки различаются */ tag?: string; depth: number; says?: string; time: string; shows: Shows; on: RowActs;
  /** состояния всех, кто под ней: она верхняя */ under?: St[]; shut?: boolean; selected?: boolean; dragging?: boolean; target?: boolean; free?: boolean; acts?: boolean; group?: string;
  stuck?: WsRow[]; holds?: WsRow[];
};
const Ticket = ({ s, stuck = [], holds = [] }: { s: SessionRow; stuck?: WsRow[]; holds?: WsRow[] }) => {
  const all = stuck.length ? stuck : holds;
  return all.length ? <Link className={stuck.length ? "tk stands" : "tk"} title={all.length > 1 ? `тикетов: ${all.length}` : undefined} to={all.length > 1 ? `/workshop/${s.spec.project ?? ""}/boards` : ticketPath(all[0].id)} aria-label={stuck.length ? "тикет стоит" : "держит тикет"} onClick={(e) => e.stopPropagation()}><IconTicket stroke={1.9} /></Link> : null;
};
const same = (a: RowProps, b: RowProps) => (Object.keys({ ...a, ...b }) as Array<keyof RowProps>).every((k) => { const x: unknown = a[k], y: unknown = b[k]; return Object.is(x, y) || (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => Object.is(v, y[i]))); });

export const Row = memo(function Row({ s, st, label, tag, depth: d, says, time, shows, on, under, shut, selected, dragging, target, free, acts, group, stuck, holds }: RowProps) {
  const c = s.callsign, folder = !!under && !isUp(s.state) && s.state !== "failed", colon = label.indexOf(": "), role = colon > 0 && colon < 48 ? colon + 1 : 0, F = shut ? IconFolder : IconFolderOpen;
  return (
    <div className={`rowwrap${under ? " over" : ""}${dragging ? " dragging" : ""}${target ? " target" : ""}`} data-drag-id={c} data-drag-group={group} data-depth={d} onPointerDown={free ? (e) => on.grab(c, e) : undefined}>
      <div className={`cl${selected ? " sel" : ""}${under ? " top" : ""}${WARM.has(st) && !folder ? " warm" : ""}${st === "off" || st === "stopped" ? " cold" : ""}${st === "ask" || st === "failed" || st === "done" ? " calls" : ""}`} role="button" tabIndex={0} data-call={c} aria-current={selected || undefined}
        style={{ "--d": Math.min(d, 8) } as React.CSSProperties} onClick={() => on.open(c)} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && on.open(c)}>
        {under ? <button type="button" className="chev kidsbtn" aria-expanded={!shut} aria-label={`${shut ? "Раскрыть" : "Свернуть"}: ${label}`} onClick={(e) => (e.stopPropagation(), on.fold(s.serial ?? c, true))}>{shut ? <IconChevronRight /> : <IconChevronDown />}</button> : <span className="chev" />}
        {folder ? <F stroke={1.9} className="st fold" role="img" aria-label="папка" /> : <StateMark st={st} />}
        <span className="nm">
          <span className="who"><span className="name">{role ? <><b>{label.slice(0, role)}</b>{label.slice(role)}</> : label}</span>{(shows.call || tag) && <span className="tag">{shows.call ? c : tag}</span>}{s.spec.persist && <IconInfinity stroke={1.9} className="inf" role="img" aria-label="непрерывный режим" />}</span>
          {shows.doing && says && !shut && <span className="said">{says}</span>}
        </span>
        {/* клетки — по включённым выключателям: выключенное отдаёт место имени. От состояния их число не зависит. У свёрнутой две клетки свои: кто зовёт и кто работает */}
        <span className="end">
          {under && shut ? <Lit sts={under} /> : <>{shows.ticket && <span className="ic"><Ticket s={s} stuck={stuck} holds={holds} /></span>}{shows.model && <span className="ic">{!folder && <ModelIcon model={s.spec.model} />}</span>}</>}
          {(shows.when || (under && shut)) && <span className={`tm${st === "limit" || st === "rest" ? " till" : ""}`}>{under && shut ? under.length : folder ? "" : time}</span>}
        </span>
        {acts && <RowMenu s={s} label={label} folder={folder} on={on} />}
      </div>
    </div>
  );
}, same);

/** Одна кнопка под рукой: потянуть — перенести, нажать — меню. */
function RowMenu({ s, label, folder, on }: { s: SessionRow; label: string; folder: boolean; on: RowActs }) {
  const c = s.callsign;
  return (
    <span className="rowacts">
      <Menu withinPortal position="bottom-end" offset={4} width={232}>
        <Menu.Target><button type="button" className="handle" data-grab title={"Потянуть — перенести\nНажать — меню"} aria-label={`Место и действия: ${label}`} onClick={(e) => e.stopPropagation()}><IconGripVertical stroke={2.4} /></button></Menu.Target>
        <Menu.Dropdown onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <Menu.Item leftSection={<IconCornerDownRight size={15} />} onClick={() => on.place(c)}>Поставить под…</Menu.Item>
          <Menu.Item leftSection={<IconArrowUp size={15} />} onClick={() => on.shift(c, -1)}>Выше</Menu.Item>
          <Menu.Item leftSection={<IconArrowDown size={15} />} onClick={() => on.shift(c, 1)}>Ниже</Menu.Item>
          {s.spec.under && <Menu.Item leftSection={<IconArrowBarToLeft size={15} />} onClick={() => on.root(c)}>В корень проекта</Menu.Item>}
          <Menu.Divider />
          <Menu.Item leftSection={<IconMessagePlus size={15} />} onClick={() => on.go(newPath({ project: s.spec.project, under: c }))}>Новая сессия под ней</Menu.Item>
          <Menu.Item leftSection={<IconFolderPlus size={15} />} onClick={() => on.folder(s.spec.project ?? "", c)}>Новая папка под ней…</Menu.Item>
          <Menu.Divider />
          <Menu.Item leftSection={<IconPencil size={15} />} onClick={() => on.name(c)}>Переименовать…</Menu.Item>
          {folder && <Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={() => on.drop(c)}>Убрать папку</Menu.Item>}
        </Menu.Dropdown>
      </Menu>
    </span>
  );
}

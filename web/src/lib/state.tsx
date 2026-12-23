// Что с сессией прямо сейчас: одно состояние, его слово и значок — на всех экранах, где речь о сессии.
import { asks, type SessionRow, type SessionState, works } from "@sb/protocol";
import type { ReactNode } from "react";
import { type Link, linkOf, type Picture } from "../store/fleet.ts";
import { limitWait, restWord } from "./time.ts";

/** Состояние сессии — одно, в порядке внимания человека. */
export const STATES = ["ask", "failed", "done", "busy", "back", "pack", "starting", "other", "limit", "rest", "stopping", "asleep", "off", "stopped", "idle"] as const;
export type St = (typeof STATES)[number];
export const ST_WORD: Record<St, string> = {
  ask: "ждёт вас", failed: "сбой", done: "закончила — не прочитано", busy: "работает", back: "ход кончен, фон идёт", pack: "сжимает контекст", starting: "запускается", other: "ждёт ответа не от вас",
  limit: "ждёт сброса лимита", rest: "отдыхает до часа", stopping: "останавливается", asleep: "компьютер спит — сообщение разбудит", off: "нет связи", stopped: "остановлена", idle: "свободна",
};
/** В деле: ход, сжатие, запуск — и фоновая работа после хода. */
export const AT_WORK: ReadonlySet<St> = new Set<St>(["busy", "back", "pack", "starting"]);
/** link — что с её машиной (linkOf). */
export function stateOf(s: SessionRow, me: string, link?: Link): St {
  if (link === "off") return "off";
  if (s.state === "failed" && !s.wait) return "failed";
  if (s.ask) return asks(s, me) ? "ask" : "other";
  if (s.wait) return "limit";
  if (link) return link;
  if (s.state === "starting" || s.state === "stopping") return s.state;
  if (s.compacting) return "pack";
  if (s.state === "busy") return "busy";
  if (works(s)) return "back";
  if (s.unread?.includes(me)) return "done";
  if (s.rest) return "rest";
  return s.state === "stopped" ? "stopped" : "idle";
}
/** Состояние сессии по картине флота: глазами того, кто смотрит, и со связью её машины. */
export const stIn = (f: Pick<Picture, "machines" | "you">, s: SessionRow): St => stateOf(s, f.you?.person ?? "", linkOf(f.machines, s.callsign));
/** Группа состояния: зовёт человека, в деле, свободна, стоит. Она одна у фильтра списка и порядка строк — та же, что у знака. Ждущая чужого ответа
 *  или сброса лимита — в деле: её ход не кончен. */
export type Group = "wait" | "run" | "idle" | "down";
export const GROUP: Record<St, Group> = {
  ask: "wait", failed: "wait", done: "wait", busy: "run", back: "run", pack: "run", starting: "run", other: "run", limit: "run", rest: "idle", asleep: "idle", idle: "idle", stopping: "down", off: "down", stopped: "down",
};
const ORDER: Group[] = ["wait", "run", "idle", "down"];
/** Срочность для человека: вопрос ему, дальше — по группам; внутри — новые первыми. */
export const byUrgency = (f: Pick<Picture, "machines" | "you">) => {
  const rank = (s: SessionRow) => { const st = stIn(f, s); return st === "ask" ? -1 : ORDER.indexOf(GROUP[st]); };
  return (a: SessionRow, b: SessionRow) => rank(a) - rank(b) || (b.last ?? b.since) - (a.last ?? a.since);
};
/** Ждёт ли что-то этого человека — лампа на пункте «Работа»: в списке стоит вопрос ему или законченное, которого он не читал. Сбой без вопроса лампу
 *  не держит: он бывает чужим и стоит днями. */
export const waitsYou = (p: Picture): boolean => Object.values(p.sessions).some((s) => { const st = stIn(p, s); return st === "ask" || st === "done" || (st === "failed" && asks(s, p.you?.person ?? "")); });
/** Состояние словами: работает — чем занята, ждёт часа — до какого. */
export const wordOf = (s: SessionRow, st: St): string => (st === "limit" ? limitWait(s.wait!) : st === "rest" ? restWord(s.rest!) : ((st === "busy" || st === "back") && s.doing) || ST_WORD[st]);
/** Слово о процессе, когда самой строки сессии под рукой нет: числа машины, работник мастерской. */
export const STATE_WORD: Record<SessionState, string> = { ...ST_WORD, waiting: "ждёт ответа" };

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
    starting: ring("busy", "2.3 2.41"),
    stopping: ring("mute", "2.3 2.41"),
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

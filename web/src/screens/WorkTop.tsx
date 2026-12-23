// «Работа»: выключатели вида, верх проекта — счёт, карта сессий, вопросы человеку с доски мастерской — и слова и знаки строки: чем занята, какой тикет держит.
import { boardGet, forHuman, linkOf, type Project, type SessionRow, type WsBoard, type WsRow } from "@sb/protocol";
import { IconTicket } from "@tabler/icons-react";
import { useQueries } from "@tanstack/react-query";
import { memo, useMemo } from "react";
import { Link } from "react-router";
import { api } from "../api.ts";
import { ROW_PARTS } from "../common.tsx";
import { useLocal } from "../lib/local.ts";
import { resetWord } from "../lib/time.ts";
import { askWord, phaseWord } from "../lib/work.ts";
import { type Cell, cellOf, type Hands, handsOf } from "../lib/worklist.ts";
import { spoken, ticketPath } from "../session/index.ts";
import { phaseOf } from "../store/fleet.ts";
import "./work.css";

/** Доски проектов, чьи сессии в картине: они есть у каждого, а проекта без сессий на «Работе» нет. Перечитываются, когда служба мастерской говорит «изменилось» (reads.ts). */
export function useBoards(projects: Project[] | undefined, sessions: Record<string, SessionRow>) {
  const live = new Set(Object.values(sessions).map((s) => s.spec.project)), shops = (projects ?? []).filter((p) => live.has(p.id)).map((p) => p.id);
  const got = useQueries({ queries: shops.map((project) => ({ queryKey: [boardGet.name, { project }], queryFn: () => api.call(boardGet, { project }), retry: false })) });
  const boards = useMemo(() => new Map(shops.map((p, i) => [p, got[i].data?.boards ?? []])), [shops.join(), got.map((x) => x.dataUpdatedAt).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const hands = useMemo(() => handsOf([...boards.values()].flat(), sessions), [boards, sessions]);
  return { boards, hands };
}
export const humanOf = (boards: WsBoard[] = []): WsRow[] => boards.flatMap((b) => b.tickets.filter((t) => forHuman(b, t)));

/** Что показывает список: части строки и шапки проекта. Помнит устройство; о новой части записи нет — она встаёт по умолчанию. */
const VIEW = { ...ROW_PARTS, ticket: true, nested: true, asks: true, count: false, map: false };
export function useView(): [typeof VIEW, (v: typeof VIEW) => void] {
  const [kept, save] = useLocal<Partial<typeof VIEW>>("work.row", VIEW);
  return [useMemo(() => ({ ...VIEW, ...kept }), [kept]), save];
}

/** Чего ждёт тикет — коротко. */
const waitWord = ({ waits, term }: WsRow) => {
  if (!waits?.length) return term ? `ждёт до ${resetWord(term.at)}` : "";
  const { kind, name } = linkOf(waits[0]);
  return `ждёт ${kind === "check" ? "проверки" : kind === "pr" ? `запроса ${name.slice(name.indexOf("#"))}` : "другого тикета"}`;
};
/** Подпись сессии — имя и под ним это: чего ждёт, почему упала, до какого часа стоит, чем кончила — пока человек этого не прочёл, — а в остальное
 *  время её собственная фраза «сейчас» с возрастом: её пишет сама сессия, и она могла устареть; фразы нет — чем занят ход. */
export function deedOf(s: SessionRow, me: string): { text?: string; at?: number } {
  if (s.ask) return { text: askWord(s.ask) };
  if (s.state === "failed" && !s.wait) return { text: s.error ?? "сбой" };
  const phase = phaseOf(s), done = !phase && s.result && s.unread?.includes(me) ? spoken(s.result).trim() : "";
  return done ? { text: done } : s.now && phase !== "limit" && phase !== "rest" ? s.now : { text: phaseWord(s) };
}

/** Тикеты в руках — знаком на строке: вставший — «стоп», остальные — тикетом. Один открывает его, несколько — доски проекта. */
export function Held({ project, stuck = [], holds = [] }: { project: string; stuck?: WsRow[]; holds?: WsRow[] }) {
  const all = stuck.length ? stuck : holds, n = all.length > 1 ? all.length : null;
  if (!all.length) return null;
  return <Link className={stuck.length ? "stuck" : "held"} to={n ? `/workshop/${project}/boards` : ticketPath(all[0].id)} aria-label={stuck.length ? undefined : "Держит тикет"} title={all.map((t) => [t.title, waitWord(t)].filter(Boolean).join(" · ")).join("\n")} onClick={(e) => e.stopPropagation()}>{stuck.length ? "стоп" : <IconTicket size={13} />}{n && ` ${n}`}</Link>;
}
/** Вопросы человеку с досок проекта — числом в его шапке: один открывает его, несколько — доски. */
export const Asks = ({ project, tickets }: { project: string; tickets: WsRow[] }) =>
  <Link className="asks" to={tickets.length > 1 ? `/workshop/${project}/boards` : ticketPath(tickets[0].id)} title={tickets.map((t) => t.title).join("\n")} aria-label={`Вопросы вам: ${tickets.length}`}><IconTicket size={13} />{tickets.length}</Link>;

const COUNT: Array<[Cell, string]> = [["ask", "ждут вас"], ["stuck", "встали"], ["run", "работают"], ["rest", "отдыхают"], ["free", "свободны"]];
const CELL: Record<Cell, string> = { ask: "ждёт вас", stuck: "работа встала", run: "работает", rest: "отдыхает", new: "закончила", holds: "держит тикет", free: "свободна" };
/** Клетка карты. on — один на всю карту. */
const Dot = memo(({ c, name, cell, here, on }: { c: string; name: string; cell: Cell; here: boolean; on: (c: string) => void }) =>
  <button type="button" tabIndex={-1} data-cell={cell} data-of={c} aria-current={here || undefined} aria-label={`${name} — ${CELL[cell]}`} title={`${name}\n${CELL[cell]}`} onClick={() => on(c)} />);
/** Счёт и карта — по всем сессиям проекта, а не по фильтру. Клетка — сессия, порядок по позывному: у каждой своё место, занятость его не меняет. */
export function Sum({ project, rows, hands, me, open, count, map, onPick }: { project: string; rows: SessionRow[]; hands: Map<string, Hands>; me: string; open?: string; count: boolean; map: boolean; onPick: (c: string) => void }) {
  const cells = [...rows].sort((a, b) => a.callsign.localeCompare(b.callsign)).map((s) => ({ s, cell: cellOf(s, me, hands.get(s.callsign)) }));
  // держит тикет, но не занята — тоже свободна: тикет — знак на её строке
  const n = (c: Cell) => cells.filter((x) => x.cell === c || (c === "free" && x.cell === "holds")).length;
  return (
    <div className="psum" data-project={project}>
      {count && <div className="pcount">{COUNT.map(([c, word]) => n(c) > 0 && <span key={c}><i data-cell={c} />{word} <b>{n(c)}</b></span>)}</div>}
      {map && <div className="pmap">{cells.map(({ s, cell }) => <Dot key={s.callsign} c={s.callsign} name={s.title ?? s.spec.name} cell={cell} here={s.callsign === open} on={onPick} />)}</div>}
    </div>
  );
}

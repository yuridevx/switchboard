// «Работа»: верх проекта — счёт, карта сессий, вопросы человеку с доски мастерской — и слова строки о деле: чем занята, на чём стоит.
import { boardGet, CallError, HUMAN, linkOf, type OutputOf, type Project, type SessionRow, type WsBoard, type WsRow } from "@sb/protocol";
import { useQueries } from "@tanstack/react-query";
import { memo, useMemo } from "react";
import { Link } from "react-router";
import { api } from "../api.ts";
import { ago, resetWord } from "../lib/time.ts";
import { phaseWord } from "../lib/work.ts";
import { type Cell, cellOf, type Hands, handsOf } from "../lib/worklist.ts";
import { spoken } from "../session/index.ts";
import { phaseOf } from "../store/fleet.ts";
import "./work.css";

/** Мастерской у проекта нет — это ответ, а не сбой чтения: досок нет. */
const bare = (e: unknown): OutputOf<typeof boardGet> => { if (e instanceof CallError && e.word === "no_workshop") return { boards: [] }; throw e; };
/** Доски мастерских проектов. Перечитываются, когда служба мастерской говорит «изменилось» (reads.ts). */
export function useBoards(projects: Project[] | undefined, sessions: Record<string, SessionRow>) {
  const shops = (projects ?? []).filter((p) => p.repo).map((p) => p.id);
  const got = useQueries({ queries: shops.map((project) => ({ queryKey: [boardGet.name, { project }], queryFn: () => api.call(boardGet, { project }).catch(bare), retry: false })) });
  const boards = useMemo(() => new Map(shops.map((p, i) => [p, got[i].data?.boards ?? []])), [shops.join(), got.map((x) => x.dataUpdatedAt).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const hands = useMemo(() => handsOf([...boards.values()].flat(), sessions), [boards, sessions]);
  return { boards, hands, ready: !!projects && got.every((x) => !x.isPending) };
}
export const humanOf = (boards: WsBoard[] = []): WsRow[] => boards.filter((b) => b.owner === HUMAN).flatMap((b) => b.tickets);
const ticketPath = (project: string, id: string) => `/workshop/${project}/t/${id}`;

/** Чего ждёт тикет — коротко, для строки списка. */
const waitWord = ({ waits, term }: WsRow) => {
  if (!waits?.length) return term ? `до ${resetWord(term.at)}` : "";
  const { kind, name } = linkOf(waits[0]);
  return kind === "check" ? "проверки" : kind === "pr" ? `запроса ${name.slice(name.indexOf("#"))}` : "другого тикета";
};
/** Дело сессии одной фразой: чего ждёт, почему упала, чем занята, чем кончила — пока человек этого не прочёл, — на каком тикете стоит. */
export function deedOf(s: SessionRow, me: string, hands?: Hands): string | undefined {
  if (s.ask) return s.ask.kind === "plan" ? "ждёт решения по плану" : s.ask.text;
  if (s.state === "failed" && !s.wait) return s.error ?? "сбой";
  if (phaseOf(s)) return phaseWord(s);
  const done = s.result && s.unread?.includes(me) ? spoken(s.result).trim() : "";
  if (done) return done;
  if (hands?.stuck.length) return hands.stuck[0].title;
  const mine = hands?.holds[0], on = mine && waitWord(mine);
  return mine && `${on ? `ждёт ${on}` : "держит"}: ${mine.title}`;
}

/** Знак вставшей работы: один тикет — открывает его, несколько — доски проекта. */
export function Stuck({ project, stuck: all = [] }: { project: string; stuck?: WsRow[] }) {
  if (!all.length) return null;
  return <Link className="stuck" to={all.length > 1 ? `/workshop/${project}/boards` : ticketPath(project, all[0].id)} title={all.map((t) => t.title).join("\n")} onClick={(e) => e.stopPropagation()}>стоп{all.length > 1 ? ` ${all.length}` : ""}</Link>;
}

const COUNT: Array<[Cell, string]> = [["ask", "ждут вас"], ["stuck", "встали"], ["run", "работают"], ["rest", "отдыхают"], ["free", "свободны"]];
const CELL: Record<Cell, string> = { ask: "ждёт вас", stuck: "работа встала", run: "работает", rest: "отдыхает", new: "закончила", holds: "держит тикет", free: "свободна" };
/** Клетка карты. on — один на всю карту. */
const Dot = memo(({ c, name, cell, here, on }: { c: string; name: string; cell: Cell; here: boolean; on: (c: string) => void }) =>
  <button type="button" tabIndex={-1} data-cell={cell} data-of={c} aria-current={here || undefined} aria-label={`${name} — ${CELL[cell]}`} title={`${name}\n${CELL[cell]}`} onClick={() => on(c)} />);
/** Счёт и карта — по всем сессиям проекта, а не по фильтру. Клетка — сессия, порядок по позывному: у каждой своё место, занятость его не меняет. */
export function Sum({ project, rows, hands, me, open, tickets, onPick }: { project: string; rows: SessionRow[]; hands: Map<string, Hands>; me: string; open?: string; tickets: WsRow[]; onPick: (c: string) => void }) {
  const cells = [...rows].sort((a, b) => a.callsign.localeCompare(b.callsign)).map((s) => ({ s, cell: cellOf(s, me, hands.get(s.callsign)) }));
  const n = (c: Cell) => cells.filter((x) => x.cell === c).length + (c === "ask" ? tickets.length : 0);
  return (
    <div className="psum" data-project={project}>
      <div className="pcount">{COUNT.map(([c, word]) => n(c) > 0 && <span key={c}><i data-cell={c} />{word} <b>{n(c)}</b></span>)}</div>
      <div className="pmap">{cells.map(({ s, cell }) => <Dot key={s.callsign} c={s.callsign} name={s.title ?? s.spec.name} cell={cell} here={s.callsign === open} on={onPick} />)}</div>
      {tickets.map((t) => <Link key={t.id} className="pask" to={ticketPath(project, t.id)}><span className="lamp waiting" /><span className="grow">{t.title}</span><span className="muted">{ago(t.since)}</span></Link>)}
    </div>
  );
}

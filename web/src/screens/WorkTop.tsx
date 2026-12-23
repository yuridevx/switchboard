// «Работа»: выключатели вида и доски проектов — какие тикеты держат сессии и что доски спрашивают у человека.
import { boardGet, forHuman, type Project, type SessionRow, type WsBoard, type WsRow } from "@sb/protocol";
import { IconTicket } from "@tabler/icons-react";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link } from "react-router";
import { api } from "../api.ts";
import { useSame } from "../common.tsx";
import { useLocal } from "../lib/local.ts";
import { titlesOf } from "../lib/tickets.ts";
import { handsOf } from "../lib/worklist.ts";
import { type Shows, ticketsPath } from "./WorkRow.tsx";

/** Доски проектов, чьи сессии в картине: они есть у каждого, а проекта без сессий на «Работе» нет. Перечитываются, когда служба мастерской говорит «изменилось» (reads.ts). */
export function useBoards(projects: Project[] | undefined, sessions: Record<string, SessionRow>) {
  const live = new Set(Object.values(sessions).map((s) => s.spec.project)), shops = useSame((projects ?? []).filter((p) => live.has(p.id)).map((p) => p.id));
  const got = useQueries({ queries: shops.map((project) => ({ queryKey: [boardGet.name, { project }], queryFn: () => api.call(boardGet, { project }), retry: false })) });
  const read = useSame(got.map((x) => x.data));
  const boards = useMemo(() => new Map(shops.map((p, i) => [p, read[i]?.boards ?? []])), [shops, read]);
  const hands = useMemo(() => handsOf([...boards.values()].flat(), sessions), [boards, sessions]);
  const titles = useMemo(() => titlesOf([...boards.values()].flat()), [boards]);
  return { boards, hands, titles };
}
export const humanOf = (boards: WsBoard[] = []): WsRow[] => boards.flatMap((b) => b.tickets.filter((t) => forHuman(b, t)));

/** Что стоит в строке. Помнит устройство; о новой части записи нет — она встаёт по умолчанию. */
const VIEW: Shows = { doing: true, ticket: true, model: true, when: true, call: false };
export function useView(): [Shows, (v: Shows) => void] {
  const [kept, save] = useLocal<Partial<Shows>>("work.shows", VIEW);
  return [useMemo(() => ({ ...VIEW, ...kept }), [kept]), save];
}

/** Вопросы человеку с досок проекта — знаком в его шапке: один открывает его, несколько — доски. */
export const Asks = ({ project, tickets }: { project: string; tickets: WsRow[] }) =>
  <Link className="asks tk stands" to={ticketsPath(project, tickets)} title={tickets.map((t) => t.title).join("\n")} aria-label={`Вопросы вам: ${tickets.length}`} onClick={(e) => e.stopPropagation()}><IconTicket stroke={1.9} /></Link>;

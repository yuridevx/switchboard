// «Работа»: выключатели вида и доски проектов — какие тикеты держат сессии и что доски спрашивают у человека.
import type { Project, SessionRow, WsRow } from "@sb/protocol";
import { IconTicket } from "@tabler/icons-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { useProjectBoards } from "../lib/boards.ts";
import { useLocal } from "../lib/local.ts";
import { titlesOf } from "../lib/tickets.ts";
import { handsOf } from "../lib/worklist.ts";
import { type Shows, ticketsPath } from "./WorkRow.tsx";

/** Доски проектов списка, тикеты в руках у сессий и заголовки тикетов. */
export function useBoards(projects: Project[] | undefined, sessions: Record<string, SessionRow>) {
  const { boards } = useProjectBoards(projects);
  const hands = useMemo(() => handsOf([...boards.values()].flat(), sessions), [boards, sessions]);
  const titles = useMemo(() => titlesOf([...boards.values()].flat()), [boards]);
  return { boards, hands, titles };
}

/** Что стоит в строке. Помнит устройство; о новой части записи нет — она встаёт по умолчанию. */
const VIEW: Shows = { doing: true, ticket: true, model: true, when: true, call: false };
export function useView(): [Shows, (v: Shows) => void] {
  const [kept, save] = useLocal<Partial<Shows>>("work.shows", VIEW);
  return [useMemo(() => ({ ...VIEW, ...kept }), [kept]), save];
}

/** Вопросы человеку с досок проекта — знаком в его шапке: один открывает его, несколько — доски. */
export const Asks = ({ project, tickets }: { project: string; tickets: WsRow[] }) =>
  <Link className="asks tk stands" to={ticketsPath(project, tickets)} title={tickets.map((t) => t.title).join("\n")} aria-label={`Вопросы вам: ${tickets.length}`} onClick={(e) => e.stopPropagation()}><IconTicket stroke={1.9} /></Link>;

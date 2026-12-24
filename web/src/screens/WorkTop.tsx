// «Работа»: выключатели вида и доски проектов — какие тикеты держат сессии и что доски спрашивают у человека.
import type { Project, SessionRow } from "@sb/protocol";
import { useMemo } from "react";
import { useProjectBoards } from "../lib/boards.ts";
import { useLocal } from "../lib/local.ts";
import { titlesOf } from "../lib/tickets.ts";
import { handsOf } from "../lib/worklist.ts";
import type { Shows } from "./WorkRow.tsx";

/** Доски проектов списка, тикеты в руках у сессий и заголовки тикетов. */
export function useBoards(projects: Project[] | undefined, sessions: Record<string, SessionRow>) {
  const { boards } = useProjectBoards(projects);
  const all = useMemo(() => [...boards.values()].flatMap((r) => r.boards), [boards]), hands = useMemo(() => handsOf(all, sessions), [all, sessions]), titles = useMemo(() => titlesOf(all), [all]);
  return { boards, hands, titles };
}

/** Что стоит в строке. Помнит устройство; о новой части записи нет — она встаёт по умолчанию. */
const VIEW: Shows = { doing: true, ticket: true, model: true, when: true, call: false };
export function useView(): [Shows, (v: Shows) => void] {
  const [kept, save] = useLocal<Partial<Shows>>("work.shows", VIEW);
  return [useMemo(() => ({ ...VIEW, ...kept }), [kept]), save];
}

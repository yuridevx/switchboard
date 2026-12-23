// Доски проектов — одна копия списку «Работы», меню «Мастерской» и общему поиску.
import { boardGet, forHuman, type Project, type WsBoard, type WsRow } from "@sb/protocol";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api.ts";
import { useSame } from "../common.tsx";
import { useFleet } from "../store/fleet.ts";

/** Доски проектов, чьи сессии в картине: они есть у каждого, а проекта без сессий на «Работе» нет. Перечитываются, когда служба мастерской говорит «изменилось» (reads.ts). */
export function useProjectBoards(projects: Project[] = []): Map<string, WsBoard[]> {
  const shops = useFleet(useShallow((f) => { const live = new Set(Object.values(f.sessions).map((s) => s.spec.project)); return projects.filter((p) => live.has(p.id)).map((p) => p.id); }));
  const got = useQueries({ queries: shops.map((project) => ({ queryKey: [boardGet.name, { project }], queryFn: () => api.call(boardGet, { project }), retry: false })) });
  const read = useSame(got.map((x) => x.data));
  return useMemo(() => new Map(shops.map((p, i) => [p, read[i]?.boards ?? []])), [shops, read]);
}
/** Что доски спрашивают у человека. */
export const humanOf = (boards: WsBoard[] = []): WsRow[] => boards.flatMap((b) => b.tickets.filter((t) => forHuman(b, t)));

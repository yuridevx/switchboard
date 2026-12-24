// Доски проектов — одна копия списку «Работы», меню «Мастерской» и общему поиску.
import { boardGet, forHuman, type Project, type WsBoard, type WsPause, type WsRow } from "@sb/protocol";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { readOf, useSame } from "../common.tsx";
import { useFleet } from "../store/fleet.ts";

/** Доски проектов, чьи сессии в картине: они есть у каждого, а проекта без сессий на «Работе» нет. Перечитываются, когда служба мастерской говорит «изменилось» (reads.ts).
 *  ready — ответили все: до того «тикетов нет» значит «ещё не прочитано». */
export function useProjectBoards(projects: Project[] = []): { boards: Map<string, WsBoard[]>; paused: Map<string, WsPause | undefined>; ready: boolean } {
  const shops = useFleet(useShallow((f) => { const live = new Set(Object.values(f.sessions).map((s) => s.spec.project)); return projects.filter((p) => live.has(p.id)).map((p) => p.id); }));
  const got = useQueries({ queries: shops.map((project) => readOf(boardGet, { project })) });
  const read = useSame(got.map((x) => x.data));
  return { boards: useMemo(() => new Map(shops.map((p, i) => [p, read[i]?.boards ?? []])), [shops, read]), paused: new Map(shops.map((p, i) => [p, read[i]?.paused])), ready: got.every((x) => !x.isPending) };
}
/** Что доски спрашивают у человека. */
export const humanOf = (boards: WsBoard[] = []): WsRow[] => boards.flatMap((b) => b.tickets.filter((t) => forHuman(b, t)));

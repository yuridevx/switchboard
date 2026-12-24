// Доски проектов — одна копия списку «Работы», меню «Мастерской» и общему поиску.
import { boardGet, type Project, type WsBoard, type WsOver, type WsPause } from "@sb/protocol";
import { type Query, useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { NONE, readOf, useSame } from "../common.tsx";
import { useFleet } from "../store/fleet.ts";

/** Доски одного проекта, его пауза, дела, что кончились за сутки, и когда сделан последний тикет. */
export type BoardsRead = { boards: WsBoard[]; paused?: WsPause; over?: WsOver[]; made?: number };
/** Досок нет: служба отказала или ещё не ответила. */
export const UNREAD: BoardsRead = { boards: NONE };
/** Доски проектов, чьи сессии в картине: они есть у каждого, а проекта без сессий на «Работе» нет. Перечитываются, когда служба мастерской говорит «изменилось» (reads.ts).
 *  Проекта в списке нет — его доски ещё не прочитаны; ready — ответили все. on: false — доски сейчас никто не видит: берётся первый ответ, а устаревший ждёт, пока на него посмотрят. */
export function useProjectBoards(projects: Project[] = [], on = true): { boards: Map<string, BoardsRead>; ready: boolean } {
  const shops = useFleet(useShallow((f) => { const live = new Set(Object.values(f.sessions).map((s) => s.spec.project)); return projects.filter((p) => live.has(p.id)).map((p) => p.id); }));
  const got = useQueries({ queries: shops.map((project) => ({ ...readOf(boardGet, { project }), staleTime: Infinity, enabled: (q: Query) => on || q.state.data === undefined })) });
  const read = useSame(got.map((x) => (x.isPending ? undefined : (x.data as BoardsRead | undefined) ?? UNREAD)));
  return { boards: useMemo(() => new Map(shops.flatMap((p, i) => (read[i] ? [[p, read[i]] as const] : []))), [shops, read]), ready: !read.includes(undefined) };
}

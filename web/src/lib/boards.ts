// Работа проектов — одна копия списку «Работы», меню проектов и общему поиску: у проекта на мастерской это доски, у проекта на Верфи — её ответ.
import { boardGet, CallError, type OutputOf, type Project, type WsBoard, type WsOver, type WsPause, yardGet } from "@sb/protocol";
import { type Query, useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { NONE, readOf, useSame } from "../common.tsx";
import { useFleet } from "../store/fleet.ts";

type YardRead = OutputOf<typeof yardGet>;
/** Доски одного проекта, его пауза, дела, что кончились за сутки, и когда сделан последний тикет; yard — проект на Верфи: досок у него нет. */
export type BoardsRead = { boards: WsBoard[]; paused?: WsPause; over?: WsOver[]; made?: number; yard?: YardRead };
/** Досок нет: служба отказала или ещё не ответила. */
export const UNREAD: BoardsRead = { boards: NONE };
/** Проект на Верфи: доски отказали и назвали её. Спрашивать модель вперёд незачем — у проектов на мастерской это было бы лишним чтением. */
export const onYard = (e: unknown): boolean => e instanceof CallError && e.word === "other_model";
const wraps = new WeakMap<YardRead, BoardsRead>();
const wrapped = (yard: YardRead): BoardsRead => wraps.get(yard) ?? wraps.set(yard, { boards: NONE, yard }).get(yard)!;
/** Доски проектов, чьи сессии в картине: они есть у каждого, а проекта без сессий на «Работе» нет. Перечитываются, когда служба мастерской или Верфь говорит «изменилось» (reads.ts).
 *  Проекта в списке нет — его доски ещё не прочитаны; ready — ответили все. on: false — доски сейчас никто не видит: берётся первый ответ, а устаревший ждёт, пока на него посмотрят. */
export function useProjectBoards(projects: Project[] = [], on = true): { boards: Map<string, BoardsRead>; ready: boolean } {
  const shops = useFleet(useShallow((f) => { const live = new Set(Object.values(f.sessions).map((s) => s.spec.project)); return projects.filter((p) => live.has(p.id)).map((p) => p.id); }));
  const seen = (q: Query) => on || q.state.data === undefined, got = useQueries({ queries: shops.map((project) => ({ ...readOf(boardGet, { project }), staleTime: Infinity, enabled: seen })) });
  const yards = useQueries({ queries: shops.map((project, i) => ({ ...readOf(yardGet, { project }), staleTime: Infinity, enabled: (q: Query) => onYard(got[i].error) && seen(q) })) });
  const read = useSame(got.map((x, i) => { const { data } = yards[i]; return x.isPending ? undefined : !onYard(x.error) ? (x.data as BoardsRead | undefined) ?? UNREAD : data ? wrapped(data) : yards[i].error ? UNREAD : undefined; }));
  return { boards: useMemo(() => new Map(shops.flatMap((p, i) => (read[i] ? [[p, read[i]] as const] : []))), [shops, read]), ready: !read.includes(undefined) };
}

// Оборванное не по просьбе — смертью процесса, перезагрузкой, переездом: что записать и продолжит ли сессия сама. Правило одно на все три случая.
import type { CoreRecord } from "./store.ts";

/** Что оборвалось: почему; шёл ли ход; сколько работ вёл процесс; что было отдано ему и не взято в ход. human — ход был за человеком: его велели
 *  прервать или он ждал ответа. moved — сессия встала на другом компьютере. told — новый процесс об этом знает и продолжает: умер снова, не кончив
 *  хода, — второй сбой подряд. */
export type Broken = { why: string; turn?: true; works?: number; human?: "stopped" | "asked"; lost?: Array<{ from?: string; text: string }>; moved?: true; told?: true };

/** Оборванное — по записи сессии, какой она была в этот миг; works — счёт работ, когда запись его уже не несёт. */
export function cutOf({ turn, state, tasks }: Pick<CoreRecord, "turn" | "state" | "tasks">, why: string, works = tasks?.length ?? 0): Broken {
  const human = turn?.stopped && turn.stopped !== "cut" ? "stopped" : state === "waiting" ? "asked" : undefined;
  return { why, ...(turn && !turn.service && !turn.order ? { turn: true, ...(human ? { human } : {}) } : {}), ...(works ? { works } : {}) };
}

/** Продолжит ли сессия сама: есть что — ход, итог работ, неотвеченное — и человек её не держит. */
export const goes = (b: Broken): boolean => !b.human && !!(b.turn || b.works || b.lost);

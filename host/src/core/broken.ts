// Оборванное не по просьбе — смертью процесса, перезагрузкой, переездом: что записать и продолжит ли сессия сама. Правило одно на все три случая.
import type { Halt, SessionState } from "@sb/protocol";

/** Что оборвалось: почему; шёл ли ход; сколько работ вёл процесс; что было отдано ему и не взято в ход. human — ход был за человеком: его велели
 *  прервать или он ждал ответа. moved — сессия встала на другом компьютере. told — новый процесс об этом знает и продолжает: умер снова, не кончив
 *  хода, — второй сбой подряд. */
export type Broken = { why: string; turn?: true; works?: number; human?: "stopped" | "asked"; lost?: Array<{ from?: string; text: string }>; moved?: true; told?: true };

type Rec = { turn?: { stopped?: Pick<Halt, "why"> }; service?: true; ordered?: true; state?: SessionState; tasks?: string[] };
/** Ход из записи, которую могла сделать сборка 136: о прерванном ходе она писала только «да», и лишь по просьбе прервать; кто просил, не хранила. */
export const turnOf = <T extends { stopped?: Halt }>(turn: T | undefined, machine: string): T | undefined => ((turn?.stopped as unknown) === true ? { ...turn!, stopped: { why: "asked", by: `@${machine}` } } : turn);

/** Оборванное — по записи сессии, какой она была в этот миг; works — счёт работ, когда запись его уже не несёт. Ход назван в записи с первым ответом
 *  модели; занята, а работ и приказа нет — он идёт и до ответа: с живой работой и за приказом сессия занята и между ходами. */
export function cutOf({ turn, service, ordered, state, tasks }: Rec, why: string, works = tasks?.length ?? 0): Broken {
  const going = !!turn || (state === "busy" && !works && !ordered), human = turn?.stopped?.why === "asked" ? "stopped" : state === "waiting" ? "asked" : undefined;
  return { why, ...(going && !service ? { turn: true, ...(human ? { human } : {}) } : {}), ...(works ? { works } : {}) };
}

/** Продолжит ли сессия сама: есть что — ход, итог работ, неотвеченное — и человек её не держит. */
export const goes = (b: Broken): boolean => !b.human && !!(b.turn || b.works || b.lost);

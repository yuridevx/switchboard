// Корневая сессия проекта: кто она, записано у проекта. В списке она — сам заголовок проекта, поэтому в дереве её строки нет: кто стоит под ней, стоит на
// верхнем уровне проекта, раньше остальных.
import { byPlace, bySerial, type OutputOf, peopleList, type Project, type SessionRow } from "@sb/protocol";
import { useMemo } from "react";
import { useCall } from "../common.tsx";
import { reads } from "../reads.ts";

/** Номера корневых. */
export type Roots = Set<string>;
const rootsOf = (projects: Project[] = []): Roots => new Set(projects.flatMap((p) => p.root ?? []));
/** Корневые проектов, до которых человек достаёт; список ещё не прочитан — ни одной. */
export function useRoots(): Roots {
  const people = useCall(peopleList, {});
  return useMemo(() => rootsOf(people.data?.projects), [people.data]);
}
/** Имя проекта, чья эта сессия корневая. */
export const useCrown = (s: SessionRow): string | undefined => useCall(peopleList, {}).data?.projects.find((p) => p.root && p.root === s.serial)?.name;
/** Они же в этот миг — действию, а не показу. */
export const rootsNow = (): Roots => rootsOf(reads.getQueryData<OutputOf<typeof peopleList>>([peopleList.name, {}])?.projects);
/** Корневая проекта среди строк картины; не назначена или её не видно — нет. */
export const rootOf = (rows: SessionRow[], project?: Project): SessionRow | undefined => bySerial(rows, project?.root);
/** Строки дерева: без корневых. */
export const seated = (rows: SessionRow[], roots: Roots): SessionRow[] => (roots.size ? rows.filter((s) => !s.serial || !roots.has(s.serial)) : rows);
/** Порядок соседей: на верхнем уровне проекта те, кто под корневой, — раньше тех, кто стоит в нём сам; под остальными — по месту. */
export const bySeat = (roots: Roots) => (a: SessionRow, b: SessionRow): number => {
  const first = (s: SessionRow) => Number(!!s.spec.under && roots.has(s.spec.under));
  return first(b) - first(a) || byPlace(a, b);
};

// Чтения проекта на Верфи: цели с делами и числами — одним ответом, как менялись числа, корневая сессия. Ими живут все его экраны.
import { bookHistory, bySerial, type Project, shopPath, yardGet } from "@sb/protocol";
import { useMemo } from "react";
import { useCall, useMinute } from "../../common.tsx";
import { useFleet } from "../../store/fleet.ts";
import { type Goal, leadOf, type Yard, wordsOf, yardOf } from "./model.ts";

export type YardOn = { project: string; y: Yard; now: number; points: Record<string, Array<[number, number]>>; /** корневая сессия: ей говорят о проекте целиком */ root?: string; /** первая страница целей */ home: string };
export function useYard({ id: project, name, root: serial }: Project, map: boolean): { on?: YardOn; root?: string; error?: unknown; retry: () => void } {
  const got = useCall(yardGet, { project, full: true }), points = useCall(bookHistory, { project }, { quiet: true }).data?.points, root = useFleet((f) => bySerial(Object.values(f.sessions), serial)?.callsign), now = useMinute(), page = got.data?.page;
  const y = useMemo(() => page && yardOf(page, name), [page, name]);
  return { on: y && { project, y, now, points: points ?? {}, root, home: shopPath(project, map ? "goals" : "") }, root, error: y ? undefined : got.error, retry: () => void got.refetch() };
}
/** Страница цели: первая страница целей с её именем. */
export const goalPath = ({ home }: Pick<YardOn, "home">, tag: string): string => `${home}?g=${encodeURIComponent(tag)}`;
/** Слова о цели — её ведущей: что она сейчас делает и чего ждёт, говорит она сама; молчит или ведёт не она — что видно по делам. */
export function useWords({ y }: Pick<YardOn, "y">, g: Goal): string {
  const own = useFleet((f) => (g.lead && g.state !== "paused" && g.state !== "waits" ? f.sessions[g.lead]?.now?.text : undefined));
  return own ?? wordsOf(y, g);
}
/** Кому говорить о цели: её ведущей, а сессии нет — корневой. */
export const hearsOf = ({ root }: Pick<YardOn, "root">, g: Goal): string | undefined => leadOf(g)?.lead ?? root;

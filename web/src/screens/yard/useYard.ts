// Чтения проекта на Верфи: цели с делами и числами — одним ответом, как менялись числа, корневая сессия. Ими живут все его экраны.
import { bookHistory, bySerial, type Project, shopPath, type YardAsk, yardGet } from "@sb/protocol";
import { useEffect, useMemo } from "react";
import { sayRefused } from "../../api.ts";
import { useCall, useMinute } from "../../common.tsx";
import { useFleet } from "../../store/fleet.ts";
import { type Goal, leadOf, type Yard, wordsOf, yardOf } from "./model.ts";

/** Набранное в ответ: живёт по вопросу, а не по карточке — ушёл со страницы и вернулся, слова на месте. about — о чём был вопрос, id — чьё дело. */
export const typed = new Map<string, { text: string; about: string; id: string }>();
export const askKey = (project: string, a: YardAsk) => `${project} ${a.question}`;

export type YardOn = { project: string; y: Yard; now: number; points: Record<string, Array<[number, number]>>; /** корневая сессия: ей говорят о проекте целиком */ root?: string; /** первая страница целей */ home: string };
export function useYard({ id: project, name, root: serial }: Project, map: boolean): { on?: YardOn; root?: string; error?: unknown; retry: () => void } {
  const got = useCall(yardGet, { project, page: true }), points = useCall(bookHistory, { project }, { quiet: true }).data?.points, root = useFleet((f) => bySerial(Object.values(f.sessions), serial)?.callsign), now = useMinute(), page = got.data?.page;
  const y = useMemo(() => page && yardOf(page, name), [page, name]);
  // вопрос решили или сменили, пока человек писал: карточки больше нет, а слова его целы — строкой наверху, как у опоздавшего ответа
  useEffect(() => {
    for (const [key, was] of typed) if (y && key.startsWith(`${project} `) && !y.asks.some((a) => askKey(project, a) === key)) {
      const now = y.asks.find((a) => a.id === was.id);
      typed.delete(key);
      sayRefused(`Ответ «${was.text}» не ушёл: вопрос «${was.about}» ${now ? `сменили — теперь спрашивают «${now.text}»` : "уже решён"}`);
    }
  }, [y, project]);
  return { on: y && { project, y, now, points: points ?? {}, root, home: shopPath(project, map ? "goals" : "") }, root, error: y ? undefined : got.error, retry: () => void got.refetch() };
}
/** Страница цели: первая страница целей с её именем. */
export const goalPath = ({ home }: Pick<YardOn, "home">, tag: string): string => `${home}?g=${encodeURIComponent(tag)}`;
/** Слова о цели — её ведущей: что она сейчас делает и чего ждёт, говорит она сама; молчит или ведёт не она — что видно по делам. */
export function useWords({ y }: Pick<YardOn, "y">, g: Goal): string {
  const own = useFleet((f) => (g.lead && !["paused", "waits", "idle"].includes(g.state) ? f.sessions[g.lead]?.now?.text : undefined));
  return own ?? wordsOf(y, g);
}
/** Кому говорить о цели: её ведущей, а сессии нет — корневой. */
export const hearsOf = ({ root }: Pick<YardOn, "root">, g: Goal): string | undefined => leadOf(g)?.lead ?? root;

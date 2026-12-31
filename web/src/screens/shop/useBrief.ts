// Проект одной строкой — в списке «Работы» и в меню проектов: по его доскам, паузе и сессиям. Определение соседа не прочитано: чья доска ничья, здесь не знают.
import type { SessionRow, WsBoard } from "@sb/protocol";
import { useMemo } from "react";
import { useMinute } from "../../common.tsx";
import { type BoardsRead, UNREAD } from "../../lib/boards.ts";
import { AT_WORK, stIn } from "../../lib/state.tsx";
import { type Picture, useFleet } from "../../store/fleet.ts";
import { briefOf } from "../yard/model.ts";
import { seatsIn, seatsOf, shopOf, type Verdict, verdict } from "./model.ts";

/** Кто двигает проект: в деле его сессия — с тикетом или без — либо та, что держит его тикет (held). Слово «идёт» и число работающих считают одних и тех же. */
export const moving = (f: Pick<Picture, "sessions" | "machines" | "you">, project: string, held: { has(callsign: string): boolean }) => (s: SessionRow): boolean => (s.spec.project === project || held.has(s.callsign)) && AT_WORK.has(stIn(f, s));
export function useGoing(project: string, boards: WsBoard[]): boolean {
  const seats = useMemo(() => new Set(seatsOf(boards)), [boards]);
  return useFleet((f) => Object.values(f.sessions).some(moving(f, project, seats)));
}
/** Проект одной строкой: слово о нём, сколько дел кончено за сутки, чего ждут больше всего, что ждёт смотрящего. */
export type Brief = { word: Verdict; done: number; holds?: { title: string; n: number }; asks: Array<{ id: string }> };
/** Слово о проекте — то же, что на его странице; работы у него нет — ничего. */
export function useBrief(project: string, { boards, paused, over, made, yard }: BoardsRead = UNREAD): Brief | undefined {
  const f = useFleet(useMemo(() => seatsIn(seatsOf(boards)), [boards])), now = useMinute(), going = useGoing(project, boards), s = useMemo(() => shopOf(boards, f, now, { paused, over, made }), [boards, f, now, paused, over, made]), [c] = s.causes;
  if (yard) return briefOf(yard, going);
  return s.items.size || s.over.length ? { word: verdict(s, going, paused), done: s.over.length, ...(c?.hold === "ticket" ? { holds: { title: c.x!.t.title, n: c.n } } : {}), asks: s.you.map((x) => x.t) } : undefined;
}

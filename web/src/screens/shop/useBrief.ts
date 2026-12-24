// Проект одной строкой — в списке «Работы» и в меню проектов: по его доскам, паузе и сессиям. Определение соседа не прочитано: чья доска ничья, здесь не знают.
import type { SessionRow, WsBoard } from "@sb/protocol";
import { useMemo } from "react";
import { useMinute } from "../../common.tsx";
import { type BoardsRead, UNREAD } from "../../lib/boards.ts";
import { AT_WORK, stIn } from "../../lib/state.tsx";
import { type Picture, useFleet } from "../../store/fleet.ts";
import { seatsIn, seatsOf, type Shop, shopOf, type Verdict, verdict } from "./model.ts";

/** Кто двигает проект: в деле его сессия — с тикетом или без — либо та, что держит его тикет (held). Слово «идёт» и число работающих считают одних и тех же. */
export const moving = (f: Pick<Picture, "sessions" | "machines" | "you">, project: string, held: { has(callsign: string): boolean }) => (s: SessionRow): boolean => (s.spec.project === project || held.has(s.callsign)) && AT_WORK.has(stIn(f, s));
export function useGoing(project: string, boards: WsBoard[]): boolean {
  const seats = useMemo(() => new Set(seatsOf(boards)), [boards]);
  return useFleet((f) => Object.values(f.sessions).some(moving(f, project, seats)));
}
/** Картина и слово о проекте — те же, что на его странице; тикетов у него нет — ничего. */
export function useBrief(project: string, { boards, paused, over, made }: BoardsRead = UNREAD): { s: Shop; word: Verdict } | undefined {
  const f = useFleet(useMemo(() => seatsIn(seatsOf(boards)), [boards])), now = useMinute(), going = useGoing(project, boards), s = useMemo(() => shopOf(boards, f, now, { paused, over, made }), [boards, f, now, paused, over, made]);
  return s.items.size || s.over.length ? { s, word: verdict(s, going, paused) } : undefined;
}

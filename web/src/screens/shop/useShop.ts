// Чтения одного проекта — доски, определение, книга — и картина из них: ею пользуются экран и страница тикета.
import { actingDef, boardGet, bookGet, bySerial, CallError, type OutputOf, peopleList, shopPath, type WorkshopDef, workshopGet } from "@sb/protocol";
import { useMemo } from "react";
import { useCall, useMinute, useShown } from "../../common.tsx";
import { useFleet } from "../../store/fleet.ts";
import { seatsIn, seatsOf, shopOf } from "./model.ts";

const bare = (e: unknown) => (e instanceof CallError && e.word === "no_workshop" ? e : null);

/** Чтения одного проекта и картина из них: доски, определение, книга. on: false — проект на Верфи: досок у него нет, и спрашивать о них нечего. */
export function useShop(project: string, on = true) {
  const onBoards = useCall(boardGet, on ? { project, full: true } : null), onBook = useCall(bookGet, on ? { project } : null), onDef = useCall(workshopGet, on ? { project, full: true } : null), applied = onDef.data as (OutputOf<typeof workshopGet> & { def: WorkshopDef }) | undefined, people = useCall(peopleList, {}), none = bare(onDef.error), { boards, over, made, usual } = onBoards.data ?? {}, prod = onBook.data?.prod, paused = applied?.paused;
  useShown(none);
  const def = useMemo(() => (applied || none ? actingDef(project, applied?.def) : undefined), [applied, none, project]);
  // кадров о чужих сессиях на рабочем флоте несколько в секунду: картина считается, когда сменилось состояние её держателей и работников, и раз в
  // минуту — в ней стоят «сколько ждёт» и «до какого часа»
  const seats = useMemo(() => seatsIn(boards && def ? seatsOf(boards, def) : []), [boards, def]), f = useFleet(seats), now = useMinute();
  const own = people.data?.projects.find((p) => p.id === project), root = useFleet((f) => bySerial(Object.values(f.sessions), own?.root)?.callsign);
  const s = useMemo(() => (boards && def ? shopOf(boards, f, now, { def, prod, paused, over, made, usual }) : undefined), [boards, f, now, def, prod, paused, over, made, usual]);
  /** картины не будет: доски или определение не прочитаны */
  const refused = onBoards.error ?? (none ? null : onDef.error), retry = () => { void onBoards.refetch(); void onDef.refetch(); };
  return { s, def, boards, refused, retry, onBook, applied, home: shopPath(project), name: own?.name, /** корневая сессия проекта: ей говорят, когда больше некому */ root };
}

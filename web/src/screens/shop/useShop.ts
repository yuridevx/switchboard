// Чтения одного проекта — доски, определение, книга — и картина из них: ею пользуются экран и страница тикета.
import { actingDef, boardGet, bookGet, bySerial, CallError, peopleList, shopPath, workshopGet } from "@sb/protocol";
import { useMemo } from "react";
import { useCall, useMinute, useShown } from "../../common.tsx";
import { useFleet } from "../../store/fleet.ts";
import { seatsIn, seatsOf, shopOf } from "./model.ts";

const bare = (e: unknown) => (e instanceof CallError && e.word === "no_workshop" ? e : null);

/** Чтения одного проекта и картина из них: доски, определение, книга. */
export function useShop(project: string) {
  const onBoards = useCall(boardGet, { project, full: true }), onBook = useCall(bookGet, { project }), onDef = useCall(workshopGet, { project }), people = useCall(peopleList, {}), none = bare(onDef.error), { boards, over, made, usual } = onBoards.data ?? {}, prod = onBook.data?.prod, paused = onDef.data?.paused;
  useShown(none);
  const def = useMemo(() => (onDef.data || none ? actingDef(project, onDef.data?.def) : undefined), [onDef.data, none, project]);
  // кадров о чужих сессиях на рабочем флоте несколько в секунду: картина считается, когда сменилось состояние её держателей и работников, и раз в
  // минуту — в ней стоят «сколько ждёт» и «до какого часа»
  const seats = useMemo(() => seatsIn(boards && def ? seatsOf(boards, def) : []), [boards, def]), f = useFleet(seats), now = useMinute();
  const own = people.data?.projects.find((p) => p.id === project), root = useFleet((f) => bySerial(Object.values(f.sessions), own?.root)?.callsign);
  const s = useMemo(() => (boards && def ? shopOf(boards, f, now, { def, prod, paused, over, made, usual }) : undefined), [boards, f, now, def, prod, paused, over, made, usual]);
  /** картины не будет: доски или определение не прочитаны */
  const refused = onBoards.error ?? (none ? null : onDef.error), retry = () => { void onBoards.refetch(); void onDef.refetch(); };
  return { s, def, boards, refused, retry, onBook, applied: onDef.data, home: shopPath(project), name: own?.name, /** корневая сессия проекта: ей говорят, когда больше некому */ root };
}

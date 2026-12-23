// Чтения одного проекта — доски, определение, книга — и картина из них: ею пользуются экран и страница тикета.
import { actingDef, boardGet, bookGet, CallError, peopleList, workshopGet } from "@sb/protocol";
import { useMemo } from "react";
import { useCall, useShown } from "../../common.tsx";
import { useFleet } from "../../store/fleet.ts";
import { shopOf } from "./model.ts";
import { shopPath } from "./words.ts";

const bare = (e: unknown) => (e instanceof CallError && e.word === "no_workshop" ? e : null);

/** Чтения одного проекта и картина из них: доски, определение, книга. */
export function useShop(project: string) {
  const onBoards = useCall(boardGet, { project, full: true }), onBook = useCall(bookGet, { project }), onDef = useCall(workshopGet, { project }), people = useCall(peopleList, {}), none = bare(onDef.error), f = useFleet((x) => x), boards = onBoards.data?.boards, prod = onBook.data?.prod, paused = onDef.data?.paused;
  useShown(none);
  const def = useMemo(() => (onDef.data || none ? actingDef(project, onDef.data?.def) : undefined), [onDef.data, none, project]), s = useMemo(() => (boards && def ? shopOf(boards, f, Date.now(), { def, prod, paused }) : undefined), [boards, f, def, prod, paused]);
  /** картины не будет: доски или определение не прочитаны */
  const refused = onBoards.error ?? (none ? null : onDef.error), retry = () => { void onBoards.refetch(); void onDef.refetch(); };
  return { s, def, boards, refused, retry, onBook, applied: onDef.data, home: shopPath(project), name: people.data?.projects.find((p) => p.id === project)?.name };
}

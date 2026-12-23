// Порядок проектов в списке «Работы»: заголовок тянут мышью или пальцем, либо «Выше» и «Ниже» в его меню. Порядок — настройка человека: он один на всех
// его устройствах. Жест — тот же, что у строк сессий; на его время проекты стоят одними заголовками: сквозь проект на шестьдесят строк не дотянуться.
import { notifications } from "@mantine/notifications";
import { type PointerEvent, type RefObject, useLayoutEffect, useRef } from "react";
import { Undo } from "../common.tsx";
import { EDGE_PX as EDGE, useRowDrag } from "../lib/drag.ts";
import { placed } from "../lib/work.ts";

/** Группа жеста: в ней одни проекты, строк сессий он не видит. */
export const ORDER = "projects";
/** Ниже этого над краем списка брошенный проект не ставим: видно и его первые строки. */
const ROOM = 96;

/** order — порядок всех проектов, saved — каким он записан; seen — проекты на экране, без «Без проекта»; box — список. */
export function useProjectOrder({ box, ghost, order, saved, seen, nameOf, save }: { box: RefObject<HTMLDivElement | null>; ghost: RefObject<HTMLElement | null>; order: string[]; saved: string[]; seen: string[]; nameOf: (id: string) => string; save: (order: string[]) => void }) {
  /** Откуда взяли заголовок и как стоял список; up — его понесли, а не просто нажали; land — куда проект лёг: его видно там же и когда список раскрылся. */
  const from = useRef<{ top: number; scroll: number; up?: boolean; land?: { id: string; y: number; saved: string[] } } | null>(null);
  const put = (id: string, before: string | null, how: string) => {
    const next = placed(order, seen, id, before);
    if (next.join() === order.join()) return false;
    save(next);
    notifications.hide(ORDER);
    notifications.show({ id: ORDER, autoClose: 6000, message: <Undo label={`${nameOf(id)} — ${how}`} onUndo={() => (notifications.hide(ORDER), save(saved))} /> });
    return true;
  };
  const drag = useRowDrag({ box, ghost, group: ORDER, onDrop: ({ id, before }) => {
    const el = box.current!, area = el.getBoundingClientRect(), heads = [...el.querySelectorAll<HTMLElement>(`[data-drag-group="${ORDER}"]`)];
    const y = heads.find((x) => x.dataset.dragId === before)?.getBoundingClientRect().top ?? heads.at(-1)!.getBoundingClientRect().bottom;
    if (put(id, before, "на новом месте") && from.current) from.current.land = { id, y: Math.max(area.top, Math.min(y, area.bottom - ROOM)), saved };
  } });
  const lifted = drag.dragging;
  useLayoutEffect(() => {
    const el = box.current, was = from.current;
    if (!el || !was) return;
    if (lifted) {
      // список собрался вокруг руки: взятый заголовок — там же, где был. Влезают все — все и на виду, у края им не тесно
      const head = el.querySelector(`[data-drag-id="${CSS.escape(lifted)}"]`);
      if (!head) return;
      was.up = true;
      el.scrollTop = 0;
      const end = el.lastElementChild!.getBoundingClientRect().bottom - el.getBoundingClientRect().top, room = el.clientHeight - EDGE - end, up = Math.max(head.getBoundingClientRect().top - was.top, room > 0 ? -room : -Infinity);
      el.style.paddingTop = `${Math.max(0, -up)}px`;
      el.style.paddingBottom = `${Math.max(0, up + el.clientHeight - end)}px`;
      el.scrollTop = Math.max(0, up);
      return;
    }
    if (!was.up) return;
    el.style.paddingTop = el.style.paddingBottom = "";
    el.scrollTop = was.scroll;
    // проекта в списке может уже не быть: его удалили или спрятал фильтр
    const laid = was.land && el.querySelector(`[data-drop-group="${CSS.escape(was.land.id)}"]`);
    if (laid) el.scrollTop += laid.getBoundingClientRect().top - was.land!.y;
    // новый порядок приходит следующим показом: до него место не забываем
    if (was.land?.saved !== saved) from.current = null;
  }, [lifted, saved, box]);
  return {
    lifted, line: drag.line,
    grab: (id: string, e: PointerEvent) => { from.current = { top: e.currentTarget.getBoundingClientRect().top, scroll: box.current!.scrollTop }; drag.onPointerDown(id)(e); },
    shift: (id: string, d: -1 | 1) => { const i = seen.indexOf(id); if (seen[i + d]) put(id, seen[d < 0 ? i - 1 : i + 2] ?? null, d < 0 ? "выше" : "ниже"); },
  };
}

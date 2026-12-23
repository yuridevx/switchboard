// Перетаскивание строк списка мышью и пальцем: палец — после удержания, Esc отменяет, у края список прокручивается сам, место показывает линия.
// Группы могут стоять колонками: строка падает в ту, над которой указатель.
// Строки помечены data-drag-id и data-drag-group, группы — data-drop-group: на заголовках внутри списка или на самом списке, когда группа одна.
// data-drag-into — то, на что только кладут: заголовок группы, имя — её же.
import { useEffect, useRef, useState } from "react";
import { dropTarget } from "./work.ts";

/** Полоса у края, где список прокручивается сам. */
export const EDGE_PX = 48;
const HOLD_MS = 350, START_PX = 5, CANCEL_PX = 9, SCROLL_PX = 14, REST_MS = 600;

/** into — на какую строку положили (список с вложением); нет — место между строк, перед before. */
export type Drop = { id: string; before: string | null; group: string; into?: string };

export function useRowDrag(o: { box: React.RefObject<HTMLElement | null>; onDrop: (d: Drop) => void; enabled?: boolean; /** строку кладут и внутрь строки */ nest?: boolean; /** в счёт идут строки одной этой группы, и занимает она весь список */ group?: string; /** указатель постоял над строкой: раскрыть её */ onRest?: (id: string) => void; /** едет за указателем */ ghost?: React.RefObject<HTMLElement | null> }) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [line, setLine] = useState<number | null>(null);
  const [over, setOver] = useState<{ into?: string; before: string | null } | null>(null);
  /** где линия по ширине: края группы, в которую падает строка */
  const [span, setSpan] = useState<{ left: number; width: number } | null>(null);
  const live = useRef<{ id: string; target: ReturnType<typeof dropTarget>; stop: () => void } | null>(null);
  const onDrop = useRef(o.onDrop);
  onDrop.current = o.onDrop;
  const onRest = useRef(o.onRest);
  onRest.current = o.onRest;

  useEffect(() => () => live.current?.stop(), []);

  /** Положить на строку: начало жеста. */
  const onPointerDown = (id: string) => (e: React.PointerEvent) => {
    if (o.enabled === false || e.button !== 0 || (e.target as HTMLElement).closest("button:not([data-grab]), a, input, textarea, [role=menuitem]")) return;
    const box = o.box.current;
    if (!box) return;
    const touch = e.pointerType !== "mouse";
    const x0 = e.clientX, y0 = e.clientY;
    let started = false, free = false, armed = false, x = x0, y = y0, raf = 0, rest: { id?: string; at: number } = { at: 0 };
    const hold = touch ? setTimeout(() => begin(), HOLD_MS) : null;

    const measure = () => {
      const boxRect = box.getBoundingClientRect();
      const top = boxRect.top - box.scrollTop;
      const rows = [...box.querySelectorAll<HTMLElement>("[data-drag-id], [data-drag-into]")].map((el) => {
        const r = el.getBoundingClientRect(), into = el.dataset.dragInto;
        return { id: into ?? el.dataset.dragId!, group: into ?? el.dataset.dragGroup!, top: r.top, bottom: r.bottom, whole: into !== undefined };
      }).filter((r) => r.id !== id && (o.group === undefined || r.group === o.group));
      // группа одна — её несёт сам список: он тоже в счёт
      const all = o.group !== undefined ? [{ group: o.group, top: boxRect.top, bottom: boxRect.bottom, left: boxRect.left, right: boxRect.right }] : [...(box.dataset.dropGroup === undefined ? [] : [box]), ...box.querySelectorAll<HTMLElement>("[data-drop-group]")].map((el) => {
        const r = el.getBoundingClientRect();
        return { group: el.dataset.dropGroup!, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      });
      // колонки: в счёт идут группы под указателем по ширине; указатель между колонками — все
      const under = all.filter((g) => x >= g.left && x <= g.right);
      const groups = under.length ? under : all;
      // взяли и отпустили, не сдвинув, — места не называли
      armed ||= Math.hypot(x - x0, y - y0) > CANCEL_PX;
      const t = armed && (o.group === undefined || rows.length) ? dropTarget(rows, groups, y, o.nest) : null;
      setOver((was) => (was?.into === t?.into && was?.before === t?.before ? was : t));
      if (rest.id !== t?.into) rest = { id: t?.into, at: performance.now() };
      else if (rest.id && rest.at && performance.now() - rest.at > REST_MS) (onRest.current?.(rest.id), (rest.at = 0));
      if (o.ghost?.current) o.ghost.current.style.transform = `translate(${x + 12}px, ${y + 10}px)`;
      const g = t && groups.find((q) => q.group === t.group);
      setSpan(g ? { left: g.left - boxRect.left, width: g.right - g.left } : null);
      live.current && (live.current.target = t);
      setLine(t && t.into === undefined ? t.lineY - top : null);
    };
    const scroll = () => {
      const r = box.getBoundingClientRect();
      const edge = y < r.top + EDGE_PX ? -1 : y > r.bottom - EDGE_PX ? 1 : 0;
      // взяли у самого края: список стоит, пока указатель не пошёл к нему
      if (!edge || (y - y0) * edge > START_PX) free = true;
      if (free) box.scrollTop += edge * SCROLL_PX;
      measure();
      raf = requestAnimationFrame(scroll);
    };
    const begin = () => {
      started = true;
      setDragging(id);
      document.body.style.userSelect = "none";
      live.current = { id, target: null, stop };
      raf = requestAnimationFrame(scroll);
    };
    const move = (ev: PointerEvent) => {
      x = ev.clientX;
      y = ev.clientY;
      const far = Math.hypot(ev.clientX - x0, ev.clientY - y0);
      if (!started) {
        // палец сдвинулся до конца удержания — это прокрутка, не перетаскивание
        if (touch) return void (far > CANCEL_PX && stop());
        if (far > START_PX) begin();
        return;
      }
      ev.preventDefault();
    };
    const up = () => {
      const t = live.current?.target;
      const was = started;
      stop();
      if (was) {
        // отпускание после перетаскивания — не щелчок по строке
        const kill = (ev: Event) => (ev.stopPropagation(), ev.preventDefault());
        window.addEventListener("click", kill, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", kill, true), 60);
      }
      if (was && t) onDrop.current({ id, before: t.before, group: t.group, ...(t.into ? { into: t.into } : {}) });
    };
    const key = (ev: KeyboardEvent) => ev.key === "Escape" && stop();
    const noScroll = (ev: TouchEvent) => started && ev.preventDefault();
    function stop() {
      if (hold) clearTimeout(hold);
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", key);
      window.removeEventListener("touchmove", noScroll);
      document.body.style.userSelect = "";
      live.current = null;
      setDragging(null);
      setLine(null);
      setOver(null);
      setSpan(null);
    }
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", key);
    window.addEventListener("touchmove", noScroll, { passive: false });
  };

  return { dragging, line, over, span, onPointerDown };
}

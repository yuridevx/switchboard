// Карточка под мышью — одна на все экраны: встаёт, когда указатель постоял на элементе, и уходит вместе с ним; пальцем не открывается.
// Что искать под указателем и где ставить карточку, говорит экран.
import { type PointerEvent, useEffect, useRef, useState } from "react";

/** Когда карточка уже есть, следующая встаёт почти сразу. */
const NEXT_MS = 60;
export function usePeek<C extends { c: string }>({ on = true, sel, rest, at }: { on?: boolean; /** что под мышью имеет карточку */ sel: string; /** сколько мышь стоит до первой */ rest: number; at: (el: HTMLElement, e: PointerEvent<HTMLElement>) => C }) {
  const [card, set] = useState<C | null>(null), timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const off = () => (clearTimeout(timer.current), set(null));
  const onPointerOver = (e: PointerEvent<HTMLElement>) => {
    const el = on && e.pointerType === "mouse" ? (e.target as HTMLElement).closest<HTMLElement>(sel) : null, next = el && at(el, e);
    if (!next?.c) return off();
    if (next.c === card?.c) return;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => set(next), card ? NEXT_MS : rest);
  };
  return { card, watch: { onPointerOver, onPointerLeave: off, onPointerDown: off, onScroll: off } };
}

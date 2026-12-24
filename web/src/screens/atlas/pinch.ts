// Приблизить и отдалить жестом: щипок на экране и на тачпаде. Ступеней две — карта и область, поэтому жест не тянет картинку, а зовёт переход.
import { type RefObject, useEffect, useRef } from "react";

/** Насколько развести пальцы, чтобы это был жест, и сколько после него не слушать: хвост того же движения. */
const FAR = 0.35, REST = 700;
/** turn: into — то, что под пальцами, когда приближают; отдаляют — пусто. */
export function usePinch(ref: RefObject<HTMLElement | null>, turn: (into?: Element) => void) {
  const now = useRef(turn); now.current = turn;
  useEffect(() => {
    const el = ref.current!, off = new AbortController(); let sum = 0, from = 0, rest = 0;
    const go = (k: number, at: Element) => { if (Math.abs(k) < FAR || performance.now() < rest) return; rest = performance.now() + REST; sum = 0; now.current(k > 0 ? at : undefined); };
    const span = ({ touches: [a, b] }: TouchEvent) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    el.addEventListener("wheel", (e) => { if (!e.ctrlKey) return; e.preventDefault(); sum -= e.deltaY / 100; go(sum, e.target as Element); }, { passive: false, signal: off.signal });
    el.addEventListener("touchstart", (e) => { if (e.touches.length === 2) from = span(e); }, { passive: true, signal: off.signal });
    el.addEventListener("touchmove", (e) => { if (e.touches.length !== 2 || !from) return; e.preventDefault(); go(Math.log(span(e) / from), e.target as Element); }, { passive: false, signal: off.signal });
    return () => off.abort();
  }, [ref]);
}

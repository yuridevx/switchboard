// Место в ленте: у конца либо у верхней видимой записи. Держит его наблюдатель размера, что бы ленту ни меняло: новая запись, загрузившаяся
// картинка, отрезок раньше, выросшее поле ввода. Место лежит в записи истории браузера — «Назад» и перезагрузка возвращают на него сами.
import { useEffect, useLayoutEffect, useRef } from "react";

/** Запись ленты и сколько от верха окна до её верха. */
type Place = { key: string; dy: number };

export function usePlace(loading: boolean) {
  const box = useRef<HTMLDivElement>(null), place = useRef<Place | null>((history.state as { place?: Place } | null)?.place ?? null);
  /** куда ленту поставила сама страница и сколько её тогда было: такую прокрутку рука не делала */
  const put = useRef(-1), room = useRef(0), hand = useRef(false);
  /** адрес, под которым лента открыта. «Назад» меняет адрес раньше, чем страница об этом узнаёт: в этот промежуток запись истории уже чужая */
  const own = useRef(location.hash);
  useEffect(() => {
    const on = () => void (own.current = location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  const byHand = () => void (hand.current = true);
  const roomOf = (el: HTMLElement) => el.scrollHeight - el.clientHeight;
  // обёртка записи своей рамки не имеет — меряется её содержимое
  const rows = () => [...box.current!.querySelectorAll<HTMLElement>("[data-key]")];
  const rowOf = (key: string) => rows().find((r) => r.dataset.key === key);
  const topOf = (r: HTMLElement) => r.firstElementChild!.getBoundingClientRect().top - box.current!.getBoundingClientRect().top;

  // прочитанная лента этой записи не держит — открывается в конце
  useLayoutEffect(() => {
    if (!loading && place.current && !rowOf(place.current.key)) place.current = null;
  }, [loading]);
  useEffect(() => {
    const el = box.current!, seen = new ResizeObserver(() => {
      room.current = roomOf(el);
      const at = place.current, row = at && rowOf(at.key);
      if (at && !row) return;
      const by = row ? topOf(row) - at!.dy : el.scrollHeight;
      if (Math.abs(by) >= 1) el.scrollTop += by;
      put.current = el.scrollTop;
    });
    seen.observe(el), seen.observe(el.firstElementChild!);
    return () => seen.disconnect();
  }, []);

  return {
    toEnd: () => void (place.current = null),
    box: {
      ref: box, onWheel: byHand, onTouchMove: byHand, onPointerDown: byHand, onKeyDown: byHand,
      onScroll() {
        const el = box.current!, all = rows(), left = roomOf(el) - el.scrollTop;
        if (!all.length || el.scrollTop === put.current) return;
        // лента с тех пор изменилась, а рука её не трогала — подвинул браузер: место поставит наблюдатель в этом же кадре
        if (roomOf(el) !== room.current && !hand.current) return;
        put.current = -1;
        const near = left < 80, edge = el.getBoundingClientRect().top;
        const row = near ? undefined : all.find((r) => r.firstElementChild!.getBoundingClientRect().bottom > edge);
        place.current = row ? { key: row.dataset.key!, dy: topOf(row) } : null;
      },
      onScrollEnd() {
        hand.current = false;
        if (location.hash === own.current) history.replaceState(place.current && { place: place.current }, "");
      },
    },
  };
}

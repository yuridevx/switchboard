// Место прокрутки разделов проекта.
import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

/** Место прокрутки у каждого шага истории: новый раздел открывается сверху, «Назад» возвращает туда, откуда ушли. */
const places = new Map<string, number>();
export function usePlace(at: string, /** содержимое на экране: раньше места, куда вернуться, ещё нет */ ready: boolean) {
  const ref = useRef<HTMLDivElement>(null), { key } = useLocation(), back = useNavigationType() === "POP";
  // только на смене раздела: набор поиска и отбор меняют адрес, а место — нет
  useLayoutEffect(() => { if (ready && ref.current) ref.current.scrollTop = back ? places.get(key) ?? 0 : 0; }, [at, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, onScroll: () => void (ready && places.set(key, ref.current!.scrollTop)) };
}

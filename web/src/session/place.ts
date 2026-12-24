// Место ленты: у низа она едет за новым, иначе стоит на строке, на которую смотрит человек; ушёл по ссылке и вернулся — на той же строке.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Anchor, atEnd, floor, hold, keyed, mark, rowAt, stuckAfter, toEnd, wantsOlder } from "./anchor.ts";
import type { Talk } from "./talk.ts";

/** Место ленты, с которого человек ушёл к документу или в разговор другой сессии: вид (focus — только итоги ходов), строка ленты с нажатой ссылкой
 *  (форк из меню — у верха окна) и её сдвиг от верха окна; строки нет — лента стояла у конца; end — у конца ли она стояла. Возврат ставит ленту на него один раз; строка, а не
 *  число точек, — сессия могла дописать ленту. Ключ — позывной сессии и то, где стояла лента: у «Работы» и у колонки «Документов» места свои. */
type Left = { focus: boolean; end: boolean; row?: string; off: number };
const leftAt = new Map<string, Left>();
const placeKey = (callsign: string, column: boolean): string => (column ? `column ${callsign}` : callsign);

/** Вид и место ленты разговора. box — её окно, rows — столбец строк; leave — запомнить место перед уходом: по нажатой ссылке или по верху окна.
 *  ask — вопрос, которого ждёт сессия. */
export function usePlace(callsign: string, column: boolean, talk: Talk, ask?: string) {
  const { view, loading, asides, older, more, loadMore } = talk;
  const box = useRef<HTMLDivElement>(null);
  // у низа ли лента: stick — для расчётов между отрисовками, stuck — его же для кнопки «К последнему»
  const stick = useRef(true), [stuck, setStuck] = useState(true), pin = (on: boolean) => setStuck((stick.current = on));
  const place = placeKey(callsign, column), anchor = useRef<Anchor | null>(null);
  // место, на которое лента ещё не вернулась: снимается, когда она встала на него, и когда человек прокрутил её сам
  const back = useRef(leftAt.get(place));
  useEffect(() => void leftAt.delete(place), [place]);
  // колонка чужого экрана показывает итоги ходов: шаги сессии — на экране «Работа»
  const [focus, setFocus] = useState(back.current?.focus ?? column);
  const leave = useCallback((link?: Element) => {
    // форк из меню нажат не в ленте: место — строка у верха окна; лента у конца открывается в конце и так
    const el = box.current!, row = link ? link.closest<HTMLElement>("[data-row]") : stick.current ? null : keyed(anchor.current);
    leftAt.set(place, { focus, end: stick.current, off: 0, ...(row ? { row: row.dataset.row, off: row.getBoundingClientRect().top - el.getBoundingClientRect().top } : {}) });
  }, [place, focus]);
  /** строка, на которую лента встала сама: пока человек ничего не сделал, на своём месте держится она, а не верхняя в окне, что бы ни дорисовалось
   *  вокруг. Прокрутка, нажатие и клавиша в ленте её отпускают: раскрытое должно остаться под пальцем */
  const kept = useRef<{ el: Element; y: number } | null>(null);
  const loosen = () => void (kept.current = null);
  const toLast = () => {
    const el = box.current;
    back.current = undefined;
    loosen();
    if (el) toEnd(el, rows.current!, null);
    pin(true);
    anchor.current = null;
  };
  // Лента держит место: у низа — едет за новым; иначе строка у верха окна остаётся, где была, что бы ни выросло над ней.
  // Потом — нужна ли страница раньше (wantsOlder). Зовётся после каждой отрисовки ленты, смены её высоты и прокрутки.
  const rows = useRef<HTMLDivElement>(null);
  const wants = more && older === "idle" && !loading;
  /** куда лента встала сама: по этому месту её прокрутка отличается от прокрутки человека */
  const put = useRef(NaN);
  /** высота страницы: повернули телефон или встала клавиатура — строки у низа едут вместе с ним */
  const tall = useRef(0);
  const settle = useRef((_scrolled?: boolean) => {});
  settle.current = (scrolled) => {
    const el = box.current;
    if (!el) return;
    // прокрутку дала сама лента, встав у низа, а до её события содержимое успело вырасти (догрузились картинки, страница прошлого
    // копии): человек ленту не крутил — она остаётся у низа и встаёт на него снова
    const own = !!scrolled && Math.abs(el.scrollTop - put.current) < 1, was = el.scrollTop;
    if (scrolled && !own) (back.current = undefined), loosen(), (put.current = NaN), pin(stuckAfter(el, stick.current)), floor(el, rows.current!);
    if (tall.current !== innerHeight && stick.current) anchor.current = null;
    tall.current = innerHeight;
    if (stick.current) { if (!scrolled || own) toEnd(el, rows.current!, anchor.current), (put.current = el.scrollTop); }
    else {
      // держать больше нечего — на вопрос ответили, вид сменили: дальше стоит верхняя строка окна
      if (!kept.current?.el.isConnected) loosen();
      const by = kept.current ? { ...kept.current, scroll: was, height: el.scrollHeight } : anchor.current;
      if (by) hold(el, by);
      if (el.scrollTop !== was) put.current = el.scrollTop;
    }
    anchor.current = mark(el, rows.current!);
    if (wants && wantsOlder(el, stick.current)) loadMore();
  };
  // talk.view меняется и со страницей прошлого копии: её записи стоят выше своего разговора
  useLayoutEffect(() => settle.current(), [view, loading, asides, older, focus]);
  useEffect(() => {
    const seen = new ResizeObserver(() => settle.current());
    seen.observe(rows.current!);
    // и само окно ленты: поле ввода выросло или встала клавиатура телефона — окно стало ниже, а низ ленты должен остаться над полем
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);
  // куда встаёт открытая лента, по порядку: на первый неотвеченный вопрос сессии (он карточками в конце ленты); иначе на место,
  // откуда человек ушёл; иначе остаётся в конце. Место не у низа — сама вниз больше не едет
  const stand = (on: HTMLElement, off: number, end = true) => {
    const el = box.current!;
    back.current = undefined;
    el.scrollTop = Math.max(0, el.scrollTop + on.getBoundingClientRect().top - el.getBoundingClientRect().top - off);
    put.current = el.scrollTop;
    // у низа ли лента, решается здесь: своя прокрутка этого не меняет. Ушёл не от конца — к концу и не встанет, пока строки ниже не нарисованы
    // и место лишь выглядит концом
    pin(end && atEnd(el));
    kept.current = stick.current ? null : { el: on, y: el.getBoundingClientRect().top + off };
    anchor.current = mark(el, rows.current!);
  };
  useEffect(() => {
    const card = loading ? null : box.current?.querySelector<HTMLElement>("[data-ask][data-open]");
    if (card) stand(card, 12);
  }, [ask, loading]);
  useEffect(() => {
    const left = back.current;
    if (!left?.row || loading) return;
    const row = rowAt(rows.current!, left.row);
    if (row) stand(row, left.off, left.end);
    else back.current = undefined;
  }, [loading, view]);
  return { box, rows, stuck, focus, setFocus, scrolled: () => settle.current(true), toLast, leave, loosen };
}

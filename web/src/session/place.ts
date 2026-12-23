// Место ленты: у низа она едет за новым, иначе стоит на строке, на которую смотрит человек; ушёл по ссылке и вернулся — на той же строке.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Anchor, atEnd, hold, keyed, mark, rowAt, stuckAfter, wantsOlder } from "./anchor.ts";
import type { Talk } from "./talk.ts";

/** Место ленты, с которого человек ушёл к документу или в разговор другой сессии: вид (focus — только итоги ходов), строка ленты с нажатой ссылкой
 *  (форк из меню — у верха окна) и её сдвиг от верха окна; строки нет — лента стояла у конца. Возврат ставит ленту на него один раз; строка, а не
 *  число точек, — сессия могла дописать ленту. Ключ — позывной сессии и то, где стояла лента: у «Работы» и у колонки «Документов» места свои. */
type Left = { focus: boolean; row?: string; off: number };
const leftAt = new Map<string, Left>();
const placeKey = (callsign: string, column: boolean): string => (column ? `column ${callsign}` : callsign);

/** Вид и место ленты разговора. box — её окно, rows — столбец строк; leave — запомнить место перед уходом: по нажатой ссылке или по верху окна.
 *  ask — вопрос, которого ждёт сессия. */
export function usePlace(callsign: string, column: boolean, talk: Talk, ask?: string) {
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
    leftAt.set(place, { focus, off: 0, ...(row ? { row: row.dataset.row, off: row.getBoundingClientRect().top - el.getBoundingClientRect().top } : {}) });
  }, [place, focus]);
  const toLast = () => {
    const el = box.current;
    back.current = undefined;
    if (el) el.scrollTop = el.scrollHeight;
    pin(true);
  };
  // Лента держит место: у низа — едет за новым; иначе строка у верха окна остаётся, где была, что бы ни выросло над ней.
  // Потом — нужна ли страница раньше (wantsOlder). Зовётся после каждой отрисовки ленты, смены её высоты и прокрутки.
  const rows = useRef<HTMLDivElement>(null);
  const wants = talk.more && talk.older === "idle" && !talk.loading;
  /** куда лента встала сама, когда держалась у низа: по этому месту её прокрутка отличается от прокрутки человека */
  const put = useRef(-1);
  const settle = useRef((_scrolled?: boolean) => {});
  settle.current = (scrolled) => {
    const el = box.current;
    if (!el) return;
    // прокрутку дала сама лента, встав у низа, а до её события содержимое успело вырасти (догрузились картинки, страница прошлого
    // копии): человек ленту не крутил — она остаётся у низа и встаёт на него снова
    const own = !!scrolled && stick.current && Math.abs(el.scrollTop - put.current) < 1;
    if (scrolled && !own) (back.current = undefined), pin(stuckAfter(el, stick.current));
    if (stick.current) { if (!scrolled || own) (el.scrollTop = el.scrollHeight), (put.current = el.scrollTop); }
    else if (anchor.current) hold(el, anchor.current);
    anchor.current = mark(el, rows.current!);
    if (wants && wantsOlder(el, stick.current)) talk.loadMore();
  };
  // talk.view меняется и со страницей прошлого копии: её записи стоят выше своего разговора
  useLayoutEffect(() => settle.current(), [talk.view, talk.loading, talk.asides, talk.older, focus]);
  useEffect(() => {
    const seen = new ResizeObserver(() => settle.current());
    seen.observe(rows.current!);
    // и само окно ленты: поле ввода выросло или встала клавиатура телефона — окно стало ниже, а низ ленты должен остаться над полем
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);
  // куда встаёт открытая лента, по порядку: на первый неотвеченный вопрос сессии (он карточками в конце ленты); иначе на место,
  // откуда человек ушёл; иначе остаётся в конце. Место не у низа — сама вниз больше не едет
  const stand = (on: HTMLElement, off: number) => {
    const el = box.current!;
    back.current = undefined;
    el.scrollTop = Math.max(0, el.scrollTop + on.getBoundingClientRect().top - el.getBoundingClientRect().top - off);
    // всё уместилось без прокрутки — её события не будет: у низа ли лента, решается здесь
    pin(atEnd(el));
  };
  useEffect(() => {
    const card = talk.loading ? null : box.current?.querySelector<HTMLElement>("[data-ask][data-open]");
    if (card) stand(card, 12);
  }, [ask, talk.loading]);
  // место старше прочитанного — лента дочитывает до него страницами, как прокрутка. Дальше, чем человек уже дочитывал сам, она не идёт
  useEffect(() => {
    const left = back.current;
    if (!left?.row || talk.loading || talk.older === "loading") return;
    const row = rowAt(rows.current!, left.row);
    if (row) stand(row, left.off);
    else if (row === undefined && talk.more && talk.older === "idle") talk.loadMore(true);
    else back.current = undefined;
  }, [talk.loading, talk.older, talk.view]); // eslint-disable-line react-hooks/exhaustive-deps
  return { box, rows, stuck, focus, setFocus, scrolled: () => settle.current(true), toLast, leave };
}

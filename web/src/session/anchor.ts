// Якорь ленты: строка у верха окна и её место на экране. Высота над окном изменилась — вставилась страница истории,
// раскрылась строка, догрузилась картинка — окно встаёт так, чтобы якорь остался на месте. Якорение самого браузера
// у ленты выключено (overflow-anchor: none): в Safari его нет, а два механизма спорили бы.

/** el — строка ленты; y — её верх на экране при прокрутке scroll: полоса над лентой двигает её окно, а строка должна остаться; height — высота содержимого на тот момент: по ней окно держится, если строки уже нет. */
export type Anchor = { el: Element; y: number; scroll: number; height: number };

/** Края ленты — индикатор истории и плашка машины — стоят над строками и якорем не бывают: страница встаёт между ними и первой строкой. */
const edge = (el: Element) => el.hasAttribute("data-edge");

/** Первая строка, чей низ ниже верха окна: строки идут сверху вниз — поиск делением пополам. */
export function mark(box: HTMLElement, rows: Element): Anchor | null {
  const top = box.getBoundingClientRect().top;
  const all = rows.children;
  let lo = 0, hi = all.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid].getBoundingClientRect().bottom > top) hi = mid;
    else lo = mid + 1;
  }
  while (lo < all.length && edge(all[lo])) lo++;
  const el = all[lo];
  return el ? { el, y: el.getBoundingClientRect().top, scroll: box.scrollTop, height: box.scrollHeight } : null;
}

/** Вернуть якорь на его место. Где строке быть, известно и после прокрутки: прежнее место минус пройденное окном; что сверх того — выросло
 *  над ней, на это окно и сдвигается. Строки уже нет — на сколько выросло содержимое. Меньше пикселя — дробь прокрутки, а не сдвиг. */
export function hold(box: HTMLElement, a: Anchor): void {
  const moved = a.el.isConnected
    ? a.el.getBoundingClientRect().top - (a.y - (box.scrollTop - a.scroll))
    : box.scrollHeight - a.height;
  if (Math.abs(moved) >= 1) box.scrollTop += moved;
}

/** Столбец не ниже того, что видно в окне: ушла строка «Размышляет…», карточка вопроса, блок над полем ввода — место внизу остаётся пустым, и его
 *  займёт следующее, а прочитанное вниз не едет. by — на сколько строки ниже своих мест. Содержимое выросло — высота ничего не значит. */
export function floor(box: HTMLElement, rows: HTMLElement, by = 0): void {
  const top = (el: Element) => el.getBoundingClientRect().top;
  rows.style.minHeight = `${top(box) - top(rows) + box.clientHeight - (parseFloat(getComputedStyle(box).paddingBottom) || 0) + by}px`;
}

/** Лента — в конец; строка-якорь ниже, чем стояла, не встаёт. Якоря нет — лента встаёт заново, столбец по содержимому. */
export function toEnd(box: HTMLElement, rows: HTMLElement, a: Anchor | null): void {
  if (a?.el.isConnected) floor(box, rows, a.el.getBoundingClientRect().top - a.y);
  else rows.style.minHeight = "";
  box.scrollTop = box.scrollHeight;
}

/** Строка с ключом, по которой место находится заново: сам якорь либо ближайшая к нему ниже, а нет — выше. */
export function keyed(a: Anchor | null): HTMLElement | null {
  const from = (step: "nextElementSibling" | "previousElementSibling") => { let el = a?.el ?? null; while (el && !el.hasAttribute("data-row")) el = el[step]; return el as HTMLElement | null; };
  return from("nextElementSibling") ?? from("previousElementSibling");
}

/** Чья запись и какая: ключ строки — «[разговор-источник:]запись:номер», у строк фокуса — с хвостом. Строка вне записей — null. */
const recordOf = (key: string) => { const m = /^(?:(.+):)?(\d+):\d+/.exec(key); return m && { talk: m[1] ?? "", seq: Number(m[2]) }; };

/** Строка с этим ключом; её в ленте уже нет (в фокусе итог хода сменился, разговор откатили) — ближайшая после той же записи. */
export function rowAt(box: Element, key: string): HTMLElement | null {
  const rows = [...box.querySelectorAll<HTMLElement>("[data-row]")], want = recordOf(key);
  const same = rows.find((r) => r.dataset.row === key);
  if (same || !want) return same ?? null;
  const near = rows.flatMap((el) => { const at = recordOf(el.dataset.row!); return at?.talk === want.talk ? [{ el, seq: at.seq }] : []; });
  return (near.find((r) => r.seq >= want.seq) ?? near.at(-1))?.el ?? null;
}

/** Лента у низа: до конца меньше 80 px, а в низком окне — меньше его половины. Дочитка у низа (wantsOlder) встаёт на полутора окнах, запас
 *  прокрутки тогда — от половины окна: с порогом больше половины лента в окне ниже 160 px оставалась бы «у низа» и у самого верха,
 *  и прокрутка историю не дочитывала бы. */
export const atEnd = (box: HTMLElement): boolean =>
  box.scrollHeight - box.scrollTop - box.clientHeight < Math.min(80, box.clientHeight / 2);

/** У низа ли лента после прокрутки. Окно высотой 0 — лента сжата полем ввода и клавиатурой: человек его не крутил, прокрутку дала раскладка,
 *  и «у низа» остаётся каким было. Иначе лента отлипла бы от низа и, вернувшись, не поехала бы за новым. */
export const stuckAfter = (box: HTMLElement, was: boolean): boolean => (box.clientHeight ? atEnd(box) : was);

/** Пора читать страницу раньше: до верха ленты меньше полутора окон. Лента у низа (stuck) человеком не прокручена — она дочитывает, только
 *  пока короче полутора окон: с такой от низа уже уходят, а дальше страницы читает прокрутка. Иначе разговор из свёрнутых ходов
 *  на открытии читал бы страницу за страницей, пока не наберёт два с половиной окна. */
export const wantsOlder = (box: HTMLElement, stuck: boolean): boolean =>
  box.scrollTop < box.clientHeight * 1.5 && (!stuck || box.scrollHeight < box.clientHeight * 1.5);

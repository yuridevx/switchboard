// Якорь ленты: окно не прыгает, когда над ним растёт содержимое. Раскладки в тесте нет — её считает модель: строки с высотами
// стоят столбцом, окно — прокрутка над ним. Настоящая раскладка — в живой проверке ленты в браузере.
import { describe, expect, it } from "vitest";
import { type Anchor, atEnd, hold, mark, stuckAfter, wantsOlder } from "./anchor.ts";

const VIEW = 600;
/** Лента-модель: окно высотой view и столбец строк; верх строки — сумма высот над ней минус прокрутка. */
function feed(heights: number[], view = VIEW) {
  const box = document.createElement("div"), rows = document.createElement("div");
  box.append(rows);
  document.body.append(box); // строка-якорь — в документе: вне его hold считает её ушедшей
  let scroll = 0;
  const h = new Map<Element, number>();
  const total = () => [...rows.children].reduce((n, el) => n + h.get(el)!, 0);
  Object.defineProperties(box, {
    scrollTop: { get: () => scroll, set: (v: number) => void (scroll = Math.max(0, Math.min(v, total() - view))) },
    scrollHeight: { get: total },
    clientHeight: { get: () => view },
  });
  box.getBoundingClientRect = () => ({ top: 100, bottom: 100 + view }) as DOMRect;
  const row = (height: number, edge?: string) => {
    const el = document.createElement("div");
    h.set(el, height);
    if (edge) el.setAttribute("data-edge", edge);
    el.getBoundingClientRect = () => {
      let top = 100 - scroll;
      for (const x of rows.children) { if (x === el) break; top += h.get(x)!; }
      return { top, bottom: top + h.get(el)! } as DOMRect;
    };
    return el;
  };
  rows.append(...heights.map((x) => row(x)));
  return { box, rows, row, top: (el: Element) => el.getBoundingClientRect().top, resize: (el: Element, to: number) => void h.set(el, to) };
}
const heights = (n: number) => Array.from({ length: n }, (_, i) => 40 + (i * 37) % 130);

describe("якорь ленты", () => {
  // чьё: слово владельца 8 дек. — «чтобы не прыгало окно, а оставалось относительно на месте»
  it("страница раньше встала над лентой: строка у верха окна — на том же месте, ±2 px", () => {
    const f = feed(heights(80));
    f.box.scrollTop = 310;
    const a = mark(f.box, f.rows)!, seen = [...f.rows.children].slice(3, 12), was = seen.map(f.top);
    f.rows.prepend(...heights(80).map((x) => f.row(x + 11)));
    // без якоря окно показало бы страницу раньше: строки ушли на её высоту
    expect(Math.abs(f.top(seen[0]) - was[0])).toBeGreaterThan(5000);
    hold(f.box, a);
    seen.forEach((el, i) => expect(Math.abs(f.top(el) - was[i])).toBeLessThanOrEqual(2));
  });

  it("человек крутит ленту, пока страница встаёт: окно проходит своё, выросшее над ним — не добавляется", () => {
    const f = feed(heights(80));
    f.box.scrollTop = 900;
    const a = mark(f.box, f.rows)!, was = f.top(a.el);
    f.box.scrollTop -= 250;
    f.rows.prepend(...heights(40).map((x) => f.row(x)));
    hold(f.box, a);
    expect(Math.abs(f.top(a.el) - (was + 250))).toBeLessThanOrEqual(2);
  });

  it("строка над окном раскрылась и свернулась, картинка над окном догрузилась: видимое стоит", () => {
    const f = feed(heights(80));
    f.box.scrollTop = 2000;
    const above = f.rows.children[2];
    for (const to of [900, 20, 480]) {
      const a = mark(f.box, f.rows)!, was = f.top(a.el);
      f.resize(above, to);
      hold(f.box, a);
      expect(Math.abs(f.top(a.el) - was)).toBeLessThanOrEqual(2);
    }
  });

  // чьё: проба совета 25 дек. — телефон повернули, и вместо строки 66 у верха окна встала 53
  it("телефон повернули, и содержимое стало короче места окна: обрезка прокрутки браузером — не ход человека, строка стоит", () => {
    const f = feed(heights(80));
    f.box.scrollTop = f.box.scrollHeight - VIEW - 200;
    const a = mark(f.box, f.rows)!, was = f.top(a.el), before = f.box.scrollTop;
    for (const el of [...f.rows.children].slice(0, 40)) f.resize(el, 20);
    f.box.scrollTop = before;
    expect(f.box.scrollTop).toBeLessThan(before);
    hold(f.box, a);
    expect(Math.abs(f.top(a.el) - was)).toBeLessThanOrEqual(2);
  });

  it("у самого верха якорь — первая строка, а не индикатор над ней: страница встаёт между ними, строка стоит", () => {
    const f = feed(heights(20));
    const edge = f.row(22, "loading");
    f.rows.prepend(edge);
    const first = f.rows.children[1], a = mark(f.box, f.rows)!, was = f.top(first);
    expect(a.el).toBe(first);
    edge.after(...heights(80).map((x) => f.row(x)));
    hold(f.box, a);
    expect(Math.abs(f.top(first) - was)).toBeLessThanOrEqual(2);
  });

  it("строки-якоря в ленте уже нет: окно сдвигается на сколько выросло содержимое", () => {
    const f = feed(heights(80));
    f.box.scrollTop = 310;
    const a: Anchor = mark(f.box, f.rows)!, below = f.rows.children[9], was = f.top(below);
    const r = a.el.getBoundingClientRect();
    a.el.replaceWith(f.row(r.bottom - r.top));
    f.rows.prepend(f.row(200));
    hold(f.box, a);
    expect(Math.abs(f.top(below) - was)).toBeLessThanOrEqual(2);
  });

  it("страница раньше нужна, когда до верха меньше полутора окон", () => {
    const f = feed(heights(80));
    f.box.scrollTop = VIEW * 1.5 + 1;
    expect(wantsOlder(f.box, false)).toBe(false);
    f.box.scrollTop = VIEW * 1.5 - 1;
    expect(wantsOlder(f.box, false)).toBe(true);
  });

  // чьё: находка совета 8 дек. — разговор из свёрнутых ходов на открытии читал страницы подряд, пока лента не наберёт 2,5 окна
  it("открытая лента у низа дочитывает страницы, пока короче полутора окон; дальше — когда человек ушёл от низа", () => {
    const PAGE = 100; // страница истории из одних вызовов инструментов сворачивается в строку
    const open = (stuck: (f: ReturnType<typeof feed>) => boolean) => {
      const f = feed([PAGE]);
      let asked = 0;
      for (; asked < 50 && wantsOlder(f.box, stuck(f)); asked++) {
        f.rows.prepend(f.row(PAGE));
        f.box.scrollTop = f.box.scrollHeight;
      }
      return { f, asked };
    };
    // без правила низа лента читала бы до 2,5 окна: 15 строк, 14 запросов
    expect(open(() => false).asked).toBe(14);
    const { f, asked } = open(() => true);
    expect(asked).toBe(8);
    expect(f.box.scrollHeight).toBe(VIEW * 1.5);
    // человек ушёл от низа: прокрутка читает дальше
    f.box.scrollTop -= 200;
    expect(wantsOlder(f.box, false)).toBe(true);
  });

  // чьё: находка совета 8 дек. — в окне ниже 160 px запас прокрутки после дочитки у низа меньше 80 px, лента у верха считалась «у низа»
  it("низкое окно: лента, дочитанная у низа до полутора окон, у самого верха уже не у низа — прокрутка читает страницу раньше", () => {
    for (const view of [150, 100, 60]) {
      const f = feed([25], view);
      f.box.scrollTop = f.box.scrollHeight;
      for (let n = 0; n < 50 && wantsOlder(f.box, atEnd(f.box)); n++) {
        f.rows.prepend(f.row(25));
        f.box.scrollTop = f.box.scrollHeight;
      }
      expect(f.box.scrollHeight).toBeLessThanOrEqual(view * 1.5 + 25);
      expect(atEnd(f.box)).toBe(true);
      f.box.scrollTop = 0;
      expect(atEnd(f.box)).toBe(false);
      expect(wantsOlder(f.box, atEnd(f.box))).toBe(true);
    }
  });

  it("обычное окно: лента у низа, пока до конца меньше 80 px", () => {
    const f = feed(heights(80));
    f.box.scrollTop = f.box.scrollHeight - VIEW - 79;
    expect(atEnd(f.box)).toBe(true);
    f.box.scrollTop -= 2;
    expect(atEnd(f.box)).toBe(false);
  });

  // чьё: находка совета 8 дек. — окно, сжатое до нуля, на прокрутке от раскладки отвечало «не у низа», и лента отлипала
  it("окно высотой 0: прокрутка от раскладки не меняет «у низа» — лента у низа остаётся у низа, ушедшая — ушедшей", () => {
    const f = feed(heights(80), 0);
    f.box.scrollTop = f.box.scrollHeight;
    expect(atEnd(f.box)).toBe(false);
    expect(stuckAfter(f.box, true)).toBe(true);
    expect(stuckAfter(f.box, false)).toBe(false);
    // окно с высотой: решает место прокрутки
    const g = feed(heights(80));
    g.box.scrollTop = g.box.scrollHeight;
    expect(stuckAfter(g.box, false)).toBe(true);
    g.box.scrollTop = 0;
    expect(stuckAfter(g.box, true)).toBe(false);
  });
});

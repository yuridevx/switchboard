// Место в ленте. Раскладки у тестовой среды нет — её даёт тест: окно 300, запись высотой 100 (или своей), прокрутка упирается в края, как в браузере.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { usePlace } from "./place.ts";

const WINDOW = 300;
let sizes: Record<string, number>, resized: () => void;
beforeEach(() => {
  (sizes = {}), history.replaceState(null, "");
  vi.stubGlobal("ResizeObserver", class { constructor(f: () => void) { resized = f; } observe() {} disconnect() {} });
});
afterEach(() => (cleanup(), vi.unstubAllGlobals()));

function Feed({ keys, loading }: { keys: string[]; loading: boolean }) {
  const p = usePlace(loading);
  return <div data-testid="feed" {...p.box}><div>{keys.map((k) => <div key={k} data-key={k}><p>{k}</p></div>)}</div><button onClick={p.toEnd}>в конец</button></div>;
}
function open(keys: string[], loading = false) {
  const r = render(<Feed keys={keys} loading={loading} />), el = r.getByTestId("feed"), tall = (k: string) => sizes[k] ?? 100;
  let at = 0;
  const rows = () => [...el.querySelectorAll<HTMLElement>("[data-key]")].map((x) => x.dataset.key!), whole = () => rows().reduce((n, k) => n + tall(k), 0), room = () => Math.max(0, whole() - WINDOW);
  Object.defineProperties(el, {
    clientHeight: { get: () => WINDOW }, scrollHeight: { get: () => Math.max(WINDOW, whole()) },
    scrollTop: { get: () => (at = Math.min(at, room())), set: (v: number) => (at = Math.max(0, Math.min(v, room()))) },
  });
  const lay = () => rows().forEach((k, i, all) => {
    const p = el.querySelector(`[data-key="${k}"]`)!.firstElementChild!;
    p.getBoundingClientRect = () => { const top = all.slice(0, i).reduce((n, x) => n + tall(x), 0) - el.scrollTop; return { top, bottom: top + tall(k) } as DOMRect; };
  });
  el.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  const show = (next: string[], still = false) => (r.rerender(<Feed keys={next} loading={still} />), lay(), resized());
  lay(), resized();
  return { el, show, resize: () => resized(), hand: (top: number) => (fireEvent.wheel(el), (el.scrollTop = top), fireEvent.scroll(el), fireEvent(el, new Event("scrollend"))), left: () => el.scrollHeight - el.scrollTop - WINDOW, end: () => fireEvent.click(r.getByText("в конец")) };
}
const ten = Array.from({ length: 10 }, (_, i) => `k${i}`);

test("лента у конца остаётся у конца: новая запись, выросшая картинка", () => {
  const f = open(ten);
  expect(f.left()).toBe(0);
  f.show([...ten, "new"]);
  expect(f.left()).toBe(0);
  (sizes.k3 = 400), f.resize();
  expect(f.left()).toBe(0);
});

test("ушли от конца — запись под рукой стоит на месте: снизу дописали, сверху дочитали и догрузили картинку", () => {
  const f = open(ten);
  f.hand(250); // верх окна — середина k2
  f.show([...ten, "new"]);
  expect(f.el.scrollTop).toBe(250);
  f.show(["a", "b", ...ten, "new"]);
  expect(f.el.scrollTop).toBe(450);
  (sizes.a = 300), f.resize();
  expect(f.el.scrollTop).toBe(650);
});

test("место — в записи истории: открытая с ним лента встаёт на него, у конца записи нет", () => {
  const f = open(ten);
  f.hand(250);
  expect(history.state).toEqual({ place: { key: "k2", dy: -50 } });
  cleanup();
  const again = open([], true);
  again.show([...ten, "new"]);
  expect(again.el.scrollTop).toBe(250);
  again.end(), again.resize(), again.hand(800);
  expect([again.left(), history.state]).toEqual([0, null]);
});

test("адрес уже сменился, а страница о переходе ещё не знает — чужое место в истории не затирается", () => {
  const f = open(ten), theirs = { place: { key: "z", dy: 7 } };
  history.replaceState(theirs, "", "#/session/other");
  f.hand(250);
  expect(history.state).toEqual(theirs);
  history.replaceState(null, "", "#");
});

test("картинки ещё не выросли, и до места не хватает высоты — лента встаёт на него, когда они догрузятся", () => {
  history.replaceState({ place: { key: "k8", dy: 0 } }, "");
  sizes.k9 = 50;
  const f = open([], true);
  f.show(ten);
  fireEvent.scroll(f.el); // прокрутка самой страницы — не рука
  (sizes.k9 = 600), f.resize();
  expect(f.el.scrollTop).toBe(800);
});

test("записи из истории в ленте больше нет — открывается в конце", () => {
  history.replaceState({ place: { key: "gone", dy: 0 } }, "");
  const f = open([], true);
  f.show(ten);
  expect(f.left()).toBe(0);
});

test("браузер подвинул ленту сам, пока она менялась, — это не рука: место прежнее", () => {
  const f = open(ten);
  sizes.k9 = 10; // стала короче — прокрутка упёрлась — и снова выросла до события
  expect(f.el.scrollTop).toBe(610);
  (sizes.k9 = 500), fireEvent.scroll(f.el), f.resize();
  expect(f.left()).toBe(0);
});

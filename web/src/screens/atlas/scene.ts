// Сцена области: рисунок хозяина карты — первый svg страницы её записи. Страницы пишут сессии, а в адресе приложения лежит пропуск человека: чужой svg
// в документ не вставляют. Отсюда выходят картинка (адрес blob — в ней браузер скриптов не исполняет и наружу не ходит) и места предметов — числа и слова.
import { useEffect, useState } from "react";
import { getText } from "../../api.ts";

/** Предмет сцены — запись области: id — её имя, x, y, r — где стоит, tip — что он значит. Стоят по порядку обхода. */
export type Thing = { id: string; x: number; y: number; r: number; tip?: string };
export type Scene = { things: Thing[]; /** «это там, где…» */ mark?: string; /** адрес картинки; near — с мелкими предметами */ paint: (dark: boolean, near: boolean) => string; /** сцена без предметов и предмет отдельно — чтобы выделялся сам рисунок, а не круг поверх него */ bare: (dark: boolean) => string; one: (dark: boolean, t: Thing) => string };
/** Во сколько раз вырез предмета больше его радиуса: рисунок выходит за круг. */
export const CUT = 1.5;
/** Рамка сцены. */
export const W = 1200, H = 900;
/** Земля сцены тише предметов с самого начала: контур светлее, тени почти нет — цвет и плотность у того, что значит. */
const QUIET = "svg:root { --art-ink: light-dark(#a9b5c4, #3d4b68); --art-shade: light-dark(rgb(20 34 60 / .05), rgb(0 0 0 / .12)); --art-steel: light-dark(#dbe6ef, #1c2c4d); --art-land: light-dark(#edf1f3, #17233c); --art-near: light-dark(#e6ecf0, #1a2844); --art-lite: transparent; }";
/** Издали предмет меньше этого — сор: остаются силуэт и крупное. */
const SMALL = 110;

export function sceneOf(page: string, inks: string): Scene | undefined {
  const svg = new DOMParser().parseFromString(page, "text/html").querySelector("svg");
  if (!svg) return undefined;
  const things = [...svg.querySelectorAll<SVGElement>("[data-part]")].map((e, i) => { const [x, y, r] = (e.dataset.at ?? "").split(/[\s,]+/).map(Number); return { part: e.dataset.part!, id: e.dataset.part!.replace(/^page\//, ""), x, y, r, n: Number(e.dataset.n ?? i), tip: e.dataset.tip }; }).filter((t) => t.r > 0).sort((a, b) => a.n - b.n);
  const far = [".d2", ".d3", ...things.filter((t) => t.r < SMALL).map((t) => `[data-part=${JSON.stringify(t.part)}]`)].join(), made = new Map<string, string>();
  const part = (id: string) => `[data-part=${JSON.stringify(`page/${id}`)}]`;
  const draw = (key: string, dark: boolean, css: string, crop?: string) => {
    if (!made.has(key)) {
      const one = svg.cloneNode(true) as SVGSVGElement, style = one.ownerDocument.createElementNS(one.namespaceURI, "style");
      one.style.colorScheme = dark ? "dark" : "light"; style.textContent = `${inks} ${css}`; one.prepend(style);
      if (crop) { one.setAttribute("viewBox", crop); one.removeAttribute("width"); one.removeAttribute("height"); }
      made.set(key, URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(one)], { type: "image/svg+xml" })));
    }
    return made.get(key)!;
  };
  const paint = (dark: boolean, near: boolean) => draw(`${dark} ${near}`, dark, near ? "" : `${far} { display: none; }`);
  return {
    things, mark: svg.getAttribute("aria-label") ?? undefined, paint,
    bare: (dark) => draw(`${dark} bare`, dark, things.map((t) => part(t.id)).join() + `{ display: none; } ${QUIET}`),
    one: (dark, t) => draw(`${dark} ${t.id}`, dark, `* { visibility: hidden; } ${part(t.id)}, ${part(t.id)} * { visibility: visible; }`, `${t.x - t.r * CUT} ${t.y - t.r * CUT} ${2 * t.r * CUT} ${2 * t.r * CUT}`),
  };
}

// сцен столько, сколько областей: прочитанная живёт, пока открыта страница
const read = new Map<string, Promise<Scene | undefined>>(); let inks: Promise<string> | undefined;
export function useScene(url?: string): Scene | undefined {
  const [got, set] = useState<{ url: string; scene?: Scene }>();
  useEffect(() => {
    if (!url) return;
    let on = true;
    inks ??= getText(new URL("_sb/art.css", document.baseURI).href);
    if (!read.has(url)) read.set(url, Promise.all([getText(url), inks]).then(([page, css]) => sceneOf(page, css), () => (read.delete(url), undefined)));
    void read.get(url)!.then((scene) => on && set({ url, scene }));
    return () => { on = false; };
  }, [url]);
  return got && got.url === url ? got.scene : undefined;
}

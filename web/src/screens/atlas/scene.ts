// Сцена области: рисунок хозяина карты — первый svg страницы её записи. Страницы пишут сессии, а в адресе приложения лежит пропуск человека: чужой svg
// в документ не вставляют. Отсюда выходят картинка (адрес blob — в ней браузер скриптов не исполняет и наружу не ходит) и места предметов — числа и слова.
import { useEffect, useState } from "react";
import { getText } from "../../api.ts";

/** Предмет сцены — запись области: id — её имя, x, y, r — где стоит, tip — что он значит. Стоят по порядку обхода. */
export type Thing = { id: string; x: number; y: number; r: number; tip?: string };
export type Scene = { things: Thing[]; /** «это там, где…» */ mark?: string; /** адрес картинки; near — с мелкими предметами */ paint: (dark: boolean, near: boolean) => string };
/** Рамка сцены. */
export const W = 1200, H = 900;
/** Издали предмет меньше этого — сор: остаются силуэт и крупное. */
const SMALL = 110;

export function sceneOf(page: string, inks: string): Scene | undefined {
  const svg = new DOMParser().parseFromString(page, "text/html").querySelector("svg");
  if (!svg) return undefined;
  const things = [...svg.querySelectorAll<SVGElement>("[data-part]")].map((e, i) => { const [x, y, r] = (e.dataset.at ?? "").split(/[\s,]+/).map(Number); return { part: e.dataset.part!, id: e.dataset.part!.replace(/^page\//, ""), x, y, r, n: Number(e.dataset.n ?? i), tip: e.dataset.tip }; }).filter((t) => t.r > 0).sort((a, b) => a.n - b.n);
  const far = [".d2", ".d3", ...things.filter((t) => t.r < SMALL).map((t) => `[data-part=${JSON.stringify(t.part)}]`)].join(), made = new Map<string, string>();
  const paint = (dark: boolean, near: boolean) => {
    const key = `${dark} ${near}`;
    if (!made.has(key)) {
      const one = svg.cloneNode(true) as SVGSVGElement, style = one.ownerDocument.createElementNS(one.namespaceURI, "style");
      one.style.colorScheme = dark ? "dark" : "light"; style.textContent = near ? inks : `${inks} ${far} { display: none; }`; one.prepend(style);
      made.set(key, URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(one)], { type: "image/svg+xml" })));
    }
    return made.get(key)!;
  };
  return { things, mark: svg.getAttribute("aria-label") ?? undefined, paint };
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

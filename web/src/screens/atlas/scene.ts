// Рисунок листа: svg страницы записи с меткой data-sheet — пустая у главного, имя раздела у вложенных; у области метки может не быть — это первый svg с предметами. Страницы пишут сессии, а в адресе приложения лежит пропуск человека: чужой svg
// в документ не вставляют. Отсюда выходят картинка и места предметов — числа и слова. Картинка — адресом data:, а не blob: — в <img> браузер скриптов не исполняет и наружу не ходит, а открытая своей вкладкой
// она страницей приложения не становится: пропуска ей не прочесть.
import { useEffect, useState } from "react";
import { getText } from "../../api.ts";

/** Предмет рисунка: id — его имя, запись — без приставки «page/»; title — слово под ним, когда записи нет; x, y, r — где стоит, tip — что он значит. Стоят по порядку обхода. */
export type Thing = { id: string; x: number; y: number; r: number; title?: string; tip?: string; /** свой лист: «page/имя» — другая запись, «#имя» — раздел этой; нет — только слова */ to?: string };
export type Scene = { things: Thing[]; /** «это там, где…» */ mark?: string; /** имя вложенного листа */ title?: string; /** адрес картинки; near — с мелкими предметами */ paint: (dark: boolean, near: boolean) => string; /** сцена без предметов и предмет отдельно — чтобы выделялся сам рисунок, а не круг поверх него */ bare: (dark: boolean) => string; one: (dark: boolean, t: Thing) => string };
/** Во сколько раз вырез предмета больше его радиуса: рисунок выходит за круг. */
export const CUT = 1.5;
/** Рамка сцены. */
export const W = 1200, H = 900;
/** Земля сцены тише предметов с самого начала: контур светлее, тени почти нет — цвет и плотность у того, что значит. */
const QUIET = "svg:root { --art-ink: light-dark(#a9b5c4, #3d4b68); --art-shade: light-dark(rgb(20 34 60 / .05), rgb(0 0 0 / .12)); --art-steel: light-dark(#dbe6ef, #1c2c4d); --art-land: light-dark(#edf1f3, #17233c); --art-near: light-dark(#e6ecf0, #1a2844); --art-lite: transparent; }";
/** Издали предмет меньше этого — сор: остаются силуэт и крупное. */
const SMALL = 110;

export function sceneOf(page: string, inks: string, section = ""): Scene | undefined {
  const doc = new DOMParser().parseFromString(page, "text/html"), all = [...doc.querySelectorAll("svg")], svg = all.find((e) => e.dataset.sheet === section) ?? (section ? undefined : all.find((e) => !e.dataset.sheet && e.querySelector("[data-part]")));
  if (!svg) return undefined;
  const things = [...svg.querySelectorAll<SVGElement>("[data-part]")].map((e, i) => { const [x, y, r] = (e.dataset.at ?? "").split(/[\s,]+/).map(Number); return { part: e.dataset.part!, to: /^(page\/|#)/.test(e.dataset.part!) ? e.dataset.part : undefined, id: e.dataset.part!.replace(/^page\//, ""), x, y, r, n: Number(e.dataset.n ?? i), tip: e.dataset.tip, title: e.dataset.name }; }).filter((t) => t.r > 0).sort((a, b) => a.n - b.n);
  const far = [".d2", ".d3", ...things.filter((t) => t.r < SMALL).map((t) => `[data-part=${JSON.stringify(t.part)}]`)].join(), made = new Map<string, string>();
  const part = (t: Thing) => `[data-part=${JSON.stringify(t.to ?? t.id)}]`;
  const draw = (key: string, dark: boolean, css: string, crop?: string) => {
    if (!made.has(key)) {
      const one = svg.cloneNode(true) as SVGSVGElement, style = one.ownerDocument.createElementNS(one.namespaceURI, "style");
      one.style.colorScheme = dark ? "dark" : "light"; style.textContent = `${inks} ${css}`; one.prepend(style);
      if (crop) { one.setAttribute("viewBox", crop); one.removeAttribute("width"); one.removeAttribute("height"); }
      made.set(key, `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(one))}`);
    }
    return made.get(key)!;
  };
  const paint = (dark: boolean, near: boolean) => draw(`${dark} ${near}`, dark, near ? "" : `${far} { display: none; }`);
  return {
    things, mark: svg.getAttribute("aria-label") ?? undefined, title: svg.dataset.name, paint,
    bare: (dark) => draw(`${dark} bare`, dark, things.map((t) => part(t)).join() + `{ display: none; } ${QUIET}`),
    one: (dark, t) => draw(`${dark} ${t.id}`, dark, `* { visibility: hidden; } ${part(t)}, ${part(t)} * { visibility: visible; }`, `${t.x - t.r * CUT} ${t.y - t.r * CUT} ${2 * t.r * CUT} ${2 * t.r * CUT}`),
  };
}

// прочитанный лист живёт, пока открыта страница
const read = new Map<string, Promise<Scene | undefined>>(); let inks: Promise<string> | undefined;
/** Лист страницы; ещё читается — не сказано, рисунка на нём нет — null. */
export function useScene(url?: string, section = ""): Scene | null | undefined {
  const key = url && `${url}#${section}`, [got, set] = useState<{ key: string; scene: Scene | null }>();
  useEffect(() => {
    if (!url || !key) return;
    let on = true;
    inks ??= getText(new URL("_sb/art.css", document.baseURI).href);
    if (!read.has(key)) read.set(key, Promise.all([getText(url), inks]).then(([page, css]) => sceneOf(page, css, section), () => (read.delete(key), undefined)));
    void read.get(key)!.then((scene) => on && set({ key, scene: scene ?? null }));
    return () => { on = false; };
  }, [url, key, section]);
  return !url ? null : got?.key === key ? got!.scene : undefined;
}
/** Области ещё не нарисовали: её части — кружками на тех же местах, что держит порядок записей. */
export function plainOf(ids: string[]): Scene {
  const cols = Math.ceil(Math.sqrt(ids.length * 1.5)), rows = Math.ceil(ids.length / cols), dx = W / cols, dy = H / rows, r = Math.min(dx * 0.26, dy * 0.26, 90);
  return { things: ids.map((id, i) => ({ id, r, x: dx * ((i % cols) + 0.5), y: dy * (Math.floor(i / cols) + 0.42) })), paint: () => "", bare: () => "", one: () => "" };
}

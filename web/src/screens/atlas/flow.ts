// Ход части: рисунок её записи разбирается на шаги и стрелки, и карта рисует его сама. Записи пишут сессии, а в адресе приложения лежит пропуск человека: чужая
// разметка в документ не вставляется — отсюда выходят только числа, слова и пути из букв и чисел.
export type Step = { id: string; /** вопрос, удача, отказ */ kind?: "ask" | "good" | "bad"; tip?: string; x: number; y: number; w: number; h: number; lines: Word[] };
export type Word = { x: number; y: number; t: string };
export type Way = { d: string; dash: boolean; words: Word[] };
export type Run = { title: string; w: number; h: number; steps: Step[]; ways: Way[] };

const num = (e: Element, k: string) => Number(e.getAttribute(k)) || 0, PATH = /^[MLHVCSQTAZmlhvcsqtaz\d\s.,-]+$/, KINDS = new Set(["ask", "good", "bad"]);
/** Пояснение без адреса кода: он для сессий. */
const plain = (tip?: string) => tip?.replace(/\s*\(код:[\s\S]*$/, "").trim() || undefined;
const words = (g: Element): Word[] => [...g.querySelectorAll("text")].map((t) => ({ x: num(t, "x"), y: num(t, "y"), t: t.textContent ?? "" }));

/** Ходы записи по порядку, каждый под своим заголовком. */
export function runsOf(md: string, title: string): Run[] {
  let head = title;
  return md.split(/(^## .*$|<svg[\s\S]*?<\/svg>)/m).flatMap((p): Run[] => {
    if (p.startsWith("## ")) head = p.slice(3).replace(/\{#.*$/, "").trim();
    if (!p.startsWith("<svg")) return [];
    const svg = new DOMParser().parseFromString(p, "text/html").querySelector("svg")!, [, , w, h] = (svg.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
    const steps = [...svg.querySelectorAll<SVGElement>("[data-node]")].flatMap((g): Step[] => { const r = g.querySelector("rect"), k = g.dataset.kind ?? ""; return r ? [{ id: g.dataset.node!, kind: KINDS.has(k) ? (k as Step["kind"]) : undefined, tip: plain(g.dataset.tip), x: num(r, "x"), y: num(r, "y"), w: num(r, "width"), h: num(r, "height"), lines: words(g) }] : []; });
    const ways = [...svg.querySelectorAll<SVGElement>("[data-link]")].flatMap((g): Way[] => { const e = [...g.querySelectorAll("path")].at(-1), d = e?.getAttribute("d") ?? ""; return PATH.test(d) ? [{ d, dash: /dasharray/.test(e!.getAttribute("style") ?? ""), words: words(g) }] : []; });
    return w > 0 && h > 0 && steps.length > 1 ? [{ title: head, w, h, steps, ways }] : [];
  });
}

/** Просвет между ходами и место под заголовок. */
const GAP = 56, HEAD = 34;
export type Laid = { w: number; h: number; at: Array<{ x: number; y: number }> };
/** Ходы на поле: столько в ряд, чтобы вышли крупнее всего; на узком — столбиком. */
export function layOf(runs: Run[], box: { w: number; h: number }, wide: boolean): Laid {
  const lay = (cols: number): Laid => { let y = 0; const at: Laid["at"] = [], w = Math.max(...runs.map((r) => r.w)); for (let i = 0; i < runs.length; i += cols) { const row = runs.slice(i, i + cols); row.forEach((_, n) => at.push({ x: n * (w + GAP), y: y + HEAD })); y += Math.max(...row.map((r) => r.h)) + HEAD + GAP; } return { w: Math.min(cols, runs.length) * (w + GAP) - GAP, h: y - GAP, at }; };
  if (!wide) return lay(1);
  const size = (l: Laid) => Math.min(box.w / l.w, box.h / l.h);
  return runs.map((_, i) => lay(i + 1)).reduce((a, b) => (size(b) > size(a) ? b : a));
}

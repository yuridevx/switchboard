// «Вижу так»: ход части — узлы и стрелки, которые человек правит. Нынешний берётся из рисунка записи, обратно выходят рисунок и разница словами.
export type Step = { id: string; x: number; y: number; w: number; h: number; t: string; /** вопрос, итог, отказ */ kind?: string; /** прежнее имя */ was?: string; cut?: boolean; add?: boolean };
export type Way = { a: string; b: string; word?: string; cut?: boolean; add?: boolean; /** ведёт в обход этого убранного шага */ past?: string };
export type Sketch = { steps: Step[]; ways: Way[]; /** от руки */ ink: Array<Array<[number, number]>> };
export type Run = { title: string; sketch: Sketch };
const NS = "http://www.w3.org/2000/svg", num = (e: Element, k: string) => Number(e.getAttribute(k));

/** Ходы записи: каждый рисунок с узлами — под своим заголовком. */
export function runsOf(md: string, title: string): Run[] {
  let head = title;
  return md.split(/(^## .*$|<svg[\s\S]*?<\/svg>)/m).flatMap((p): Run[] => {
    if (p.startsWith("## ")) head = p.slice(3).replace(/\{#.*$/, "").trim();
    if (!p.startsWith("<svg")) return [];
    const doc = new DOMParser().parseFromString(p, "text/html"), steps = [...doc.querySelectorAll<SVGElement>("[data-node]")].flatMap((g): Step[] => { const r = g.querySelector("rect"); return r ? [{ id: g.dataset.node!, x: num(r, "x"), y: num(r, "y"), w: num(r, "width"), h: num(r, "height"), t: [...g.querySelectorAll("text")].map((x) => x.textContent).join(" "), kind: g.dataset.kind }] : []; });
    const ways = [...doc.querySelectorAll<SVGElement>("[data-link]")].map((g): Way => { const [a, b] = g.dataset.link!.split(">"); return { a, b, word: g.querySelector("text")?.textContent ?? undefined }; });
    return steps.length > 1 ? [{ title: head, sketch: { steps, ways, ink: [] } }] : [];
  });
}

const cap = (s: Step) => `«${s.t}»`;
/** Чем своё отличается от нынешнего — строками: это и есть задание. Стрелки убранного шага не называются: они ушли с ним. */
export function unlike({ steps, ways, ink }: Sketch): string[] {
  const by = new Map(steps.map((s) => [s.id, s])), of = (w: Way) => `${cap(by.get(w.a)!)} → ${cap(by.get(w.b)!)}${w.word ? ` (${w.word})` : ""}`, whole = (w: Way) => !by.get(w.a)?.cut && !by.get(w.b)?.cut;
  return [
    ...steps.filter((s) => s.cut).map((s) => `убрано: ${cap(s)}`), ...steps.filter((s) => s.add).map((s) => `добавлено: ${cap(s)}`),
    ...steps.filter((s) => s.was !== undefined && !s.cut && !s.add).map((s) => `было «${s.was}» — стало ${cap(s)}`),
    ...ways.filter((w) => w.cut && whole(w)).map((w) => `связь снята: ${of(w)}`), ...ways.filter((w) => w.add && whole(w)).map((w) => `проведено: ${of(w)}`),
    ...(ink.length ? ["дорисовано от руки"] : []),
  ];
}

/** Стрелка от рамки к рамке: прямая между краями; на пути чужой шаг — обходит его слева. */
export function line(a: Step, b: Step, all: Step[]): { d: string; mid: [number, number]; round?: boolean } {
  const mx = [a.x + a.w / 2, b.x + b.w / 2], my = [a.y + a.h / 2, b.y + b.h / 2];
  if (all.some((s) => s !== a && s !== b && [0.2, 0.35, 0.5, 0.65, 0.8].some((t) => { const x = mx[0] + (mx[1] - mx[0]) * t, y = my[0] + (my[1] - my[0]) * t; return x > s.x && x < s.x + s.w && y > s.y && y < s.y + s.h; }))) { const x = Math.min(a.x, b.x) - 18, to = b.x - 3; return { d: `M${a.x} ${my[0]}L${x} ${my[0]}L${x} ${my[1]}L${to} ${my[1]}M${to - 7} ${my[1] - 4}L${to} ${my[1]}L${to - 7} ${my[1] + 4}`, mid: [x, (my[0] + my[1]) / 2], round: true }; }
  const c = (s: Step) => [s.x + s.w / 2, s.y + s.h / 2], [p, q] = [c(a), c(b)], edge = (s: Step, [x, y]: number[], [tx, ty]: number[], gap: number) => { const dx = tx - x, dy = ty - y, k = Math.min(dx ? (s.w / 2 + gap) / Math.abs(dx) : 9, dy ? (s.h / 2 + gap) / Math.abs(dy) : 9, 1); return [Math.round(x + dx * k), Math.round(y + dy * k)]; };
  const from = edge(a, p, q, 0), to = edge(b, q, p, 3), an = Math.atan2(to[1] - from[1], to[0] - from[0]), wing = (d: number) => `${(to[0] - 8 * Math.cos(an + d)).toFixed(1)} ${(to[1] - 8 * Math.sin(an + d)).toFixed(1)}`;
  return { d: `M${from.join(" ")}L${to.join(" ")}M${wing(-0.5)}L${to.join(" ")}L${wing(0.5)}`, mid: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] };
}
/** Где слово стрелки: у стоячей — справа, у лежачей — над ней. */
export const wordAt = (a: Step, b: Step, all: Step[]): [number, number] => { const { mid: [x, y] } = line(a, b, all); return Math.abs(a.x + a.w / 2 - b.x - b.w / 2) < 12 ? [x + 14, y + 4] : [x, y - 7]; };
/** Слова шага строками: сколько войдёт в его ширину. */
export function rows(t: string, w: number): string[] {
  const max = Math.max(8, Math.floor((w - 14) / 7.1)), out = [""];
  for (const word of t.split(/\s+/)) if (`${out.at(-1)} ${word}`.trim().length > max && out.at(-1)) out.push(word); else out[out.length - 1] = `${out.at(-1)} ${word}`.trim();
  return out.slice(0, 3);
}
/** Поле слева: им идут стрелки в обход. */
export const SIDE = 14;
export function frameOf({ steps, ink }: Sketch): { w: number; h: number } {
  return { w: Math.max(360, ...steps.map((s) => s.x + s.w + 10), ...ink.flat().map(([x]) => x + 6)), h: Math.max(...steps.map((s) => s.y + s.h + 12), ...ink.flat().map(([, y]) => y + 6)) };
}
const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Рисунок отдельным файлом — в тикет: краски светлой и тёмной схемы внутри, адресов нет. */
export function svgOf(k: Sketch): string {
  const { w, h } = frameOf(k), by = new Map(k.steps.map((s) => [s.id, s]));
  return `<svg xmlns="${NS}" viewBox="${-SIDE} 0 ${w + SIDE} ${h}" font-family="system-ui, sans-serif" font-size="13"><style>:root{--fg:light-dark(#16211c,#e8efeb);--line:light-dark(#c3cdc8,#46534d);--bg:light-dark(#fff,#1a211e);--go:light-dark(#1d7a50,#58c08d);--bad:light-dark(#c0392b,#f0857a)}rect{fill:var(--bg);stroke:var(--line);stroke-width:1.4}text{fill:var(--fg);text-anchor:middle}path{fill:none;stroke:var(--line);stroke-width:1.6}.add rect,path.add{stroke:var(--go);stroke-width:2.2}.cut{opacity:.55}.cut path,path.cut{stroke:var(--bad)}polyline{fill:none;stroke:var(--go);stroke-width:3;stroke-linecap:round;stroke-linejoin:round}</style>${k.ways.flatMap((l) => { const a = by.get(l.a), b = by.get(l.b); if (!a || !b) return []; const { d, round } = line(a, b, k.steps), [x, y] = wordAt(a, b, k.steps); if (round && (l.cut || a.cut || b.cut)) return []; return [`<path class="${l.add ? "add" : l.cut || a.cut || b.cut ? "cut" : ""}" d="${d}"/>${l.word ? `<text x="${x}" y="${y}" font-size="11">${safe(l.word)}</text>` : ""}`]; }).join("")}${k.steps.map((s) => `<g class="${s.cut ? "cut" : s.add || s.was !== undefined ? "add" : ""}"><rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="10"/>${rows(s.t, s.w).map((t, i, l) => `<text x="${s.x + s.w / 2}" y="${s.y + s.h / 2 + 4.5 + (i - (l.length - 1) / 2) * 15}">${safe(t)}</text>`).join("")}${s.cut ? `<path d="M${s.x + 8} ${s.y + s.h - 6}L${s.x + s.w - 8} ${s.y + 6}"/>` : ""}</g>`).join("")}${k.ink.map((l) => `<polyline points="${l.map((p) => p.join(",")).join(" ")}"/>`).join("")}</svg>`;
}

// ——— правки: каждая отдаёт новый рисунок, прежний остаётся в «Отменить»
const GAP = 34, H = 42;
/** Шаг после названного: встаёт под ним, что ниже — сдвигается; стрелка вниз идёт через него. */
export function after(k: Sketch, from: Step | undefined, id: string): Sketch {
  if (!from) { const { h } = frameOf(k); return { ...k, steps: [...k.steps, { id, x: 10, y: h, w: 206, h: H, t: "", add: true }] }; }
  const y = from.y + from.h + GAP, low = k.steps.some((s) => s.y < y + H + 8 && s.y + s.h > y - 8 && s.x < from.x + from.w && s.x + s.w > from.x && s !== from), by = new Map(k.steps.map((s) => [s.id, s])), down = k.ways.find((w) => w.a === from.id && !w.cut && !w.word && !by.get(w.b)!.cut && by.get(w.b)!.y > from.y && Math.abs(by.get(w.b)!.x - from.x) < 20);
  const steps = low ? k.steps.map((s) => (s.y >= from.y + from.h ? { ...s, y: s.y + H + GAP } : s)) : k.steps;
  return { ...k, ink: low ? k.ink.map((l) => l.map(([x, q]): [number, number] => [x, q >= from.y + from.h ? q + H + GAP : q])) : k.ink, steps: [...steps, { id, x: from.x, y, w: from.w, h: H, t: "", add: true }], ways: [...k.ways.flatMap((w): Way[] => (w !== down ? [w] : w.add ? [] : [{ ...w, cut: true }])), { a: from.id, b: id, add: true }, ...(down ? [{ a: id, b: down.b, add: true }] : [])] };
}
/** Убрать и вернуть: своё исчезает, нынешнее остаётся зачёркнутым. Ход не рвётся: кто вёл к убранному, ведёт к тому, что было за ним; вернули — обход снят. */
export function drop(k: Sketch, id: string): Sketch {
  const s = k.steps.find((x) => x.id === id)!, by = new Map(k.steps.map((x) => [x.id, x])), live = (w: Way) => !w.cut && !by.get(w.a)?.cut && !by.get(w.b)?.cut;
  if (s.cut) return { ...k, steps: k.steps.map((x) => (x === s ? { ...s, cut: undefined } : x)), ways: k.ways.filter((w) => w.past !== id) };
  const out = k.ways.filter((w) => w.a === id && live(w) && by.get(w.b)!.y > s.y).sort((a, b) => Math.abs(by.get(a.b)!.x - s.x) - Math.abs(by.get(b.b)!.x - s.x))[0], into = k.ways.filter((w) => w.b === id && live(w));
  const past = out ? into.filter((w) => !k.ways.some((o) => o.a === w.a && o.b === out.b && live(o))).map((w): Way => ({ a: w.a, b: out.b, word: w.word, add: true, past: id })) : [];
  return s.add ? { ...k, steps: k.steps.filter((x) => x !== s), ways: [...k.ways.filter((w) => w.a !== id && w.b !== id).filter((w) => !past.some((p) => p.a === w.a && p.b === w.b)), ...past.map((p) => k.ways.find((w) => w.cut && w.a === p.a && w.b === p.b)).map((was, i) => (was ? { ...was, cut: undefined } : { ...past[i], past: undefined }))] } : { ...k, steps: k.steps.map((x) => (x === s ? { ...s, cut: true } : x)), ways: [...k.ways, ...past] };
}
export const dropWay = (k: Sketch, i: number): Sketch => ({ ...k, ways: k.ways[i].add ? k.ways.filter((_, n) => n !== i) : k.ways.map((w, n) => (n === i ? { ...w, cut: !w.cut } : w)) });
export const name = (k: Sketch, id: string, t: string): Sketch => ({ ...k, steps: k.steps.map((s) => (s.id !== id ? s : s.add ? { ...s, t } : { ...s, t, was: t === (s.was ?? s.t) ? undefined : s.was ?? s.t })) });
export const move = (k: Sketch, id: string, x: number, y: number): Sketch => ({ ...k, steps: k.steps.map((s) => (s.id === id ? { ...s, x: Math.max(4, Math.round(x)), y: Math.max(4, Math.round(y)) } : s)) });
export const join = (k: Sketch, a: string, b: string): Sketch => (a === b || k.ways.some((w) => w.a === a && w.b === b && !w.cut) ? k : { ...k, ways: [...k.ways, { a, b, add: true }] });

// Ход части: строки её записи — «1. Шаг. Пояснение (код: …)», исходы под ним «- нет → …», «- да → шаг 3: …» — раскладываются схемой. Рисунка в записи нет: схему карта
// строит сама, поэтому она всегда говорит то же, что текст.
export type Word = { x: number; y: number; t: string };
export type Step = { id: string; /** вопрос; конец хода; исход в сторону, дальше которого хода нет */ kind?: "ask" | "good" | "stop"; title: string; tip?: string; /** свой лист: раздел этой записи «#имя» или другая запись «page/имя» */ open?: string; x: number; y: number; w: number; h: number; lines: string[] };
export type Way = { d: string; word?: Word };
export type Run = { /** имя раздела: по нему ход открывают из шага */ id?: string; title: string; w: number; h: number; steps: Step[]; ways: Way[] };

const MAIN = 212, SIDE = 116, LEFT = 24, NEXT = 38, GAP = 34, LINE = 16;
/** Имя шага — первая фраза: кончает её точка или другой знак конца, а кавычка бывает и посреди фразы; имя ссылкой — у шага свой лист. Адрес кода — для сессий, человеку его не показывают. */
function said(text: string): Pick<Step, "title" | "tip" | "open"> {
  const t = text.replace(/\s*\(код:[\s\S]*$/, "").trim(), [, title, rest] = /^((?:\[[^\]]*\]\([^)]*\)|.)*?[.?!…](?=\s|$)|.*)\s*([\s\S]*)$/.exec(t)!, link = /^\[([^\]]+)\]\(([^)]+)\)/.exec(title), bare = (s: string) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();
  return { title: bare(title).replace(/\.$/, ""), tip: bare(rest) || undefined, open: link?.[2] };
}
const rows = (t: string, w: number) => { const max = Math.floor((w - 18) / 7), out = [""]; for (const word of t.split(/\s+/)) if (`${out.at(-1)} ${word}`.trim().length > max && out.at(-1)) out.push(word); else out[out.length - 1] = `${out.at(-1)} ${word}`.trim(); return out; };
const tall = (lines: string[]) => Math.max(36, lines.length * LINE + 20);

type Out = ReturnType<typeof said> & { word: string; /** ведёт к шагу */ to?: number; /** исход в сторону возвращается к шагу */ back?: number };
type Row = ReturnType<typeof said> & { n: number; outs: Out[] };
function read(body: string): Row[] {
  const list: Row[] = [];
  for (const l of body.split("\n")) {
    const step = /^(\d+)\. (.+)$/.exec(l), out = /^(\s+)- (?:([^→]*?) )?→ (?:шаг (\d+)(?::\s*)?)?(.*)$/.exec(l), last = list.at(-1);
    if (step) list.push({ n: Number(step[1]), outs: [], ...said(step[2]) });
    else if (out && last) { const to = out[3] ? Number(out[3]) : undefined; if (out[1].length > 3 && last.outs.length) last.outs.at(-1)!.back = to; else last.outs.push({ word: out[2] ?? "", to, ...said(out[4]) }); }
  }
  return list;
}

function lay(list: Row[], title: string, id?: string): Run {
  const steps: Step[] = [], ways: Way[] = [], at = new Map<number, Step>(), side: Array<{ from: Step; box: Step; o: Out }> = []; let y = 0;
  list.forEach((r, i) => {
    const lines = rows(r.title, MAIN), off = r.outs.filter((o) => o.to === undefined).map((o) => ({ o, lines: rows(o.title, SIDE) })), h = tall(lines), sum = off.reduce((n, s) => n + tall(s.lines) + 10, -10), box = Math.max(h, sum);
    const s: Step = { id: `${r.n}`, title: r.title, tip: r.tip, open: r.open, kind: r.title.endsWith("?") ? "ask" : i === list.length - 1 ? "good" : undefined, x: LEFT, y: y + (box - h) / 2, w: MAIN, h, lines };
    steps.push(s); at.set(r.n, s);
    let top = y + (box - Math.max(sum, 0)) / 2;
    off.forEach(({ o, lines: l }, n) => { const b: Step = { id: `${r.n}.${n}`, title: o.title, tip: o.tip, open: o.open, kind: o.back === undefined ? "stop" : undefined, x: LEFT + MAIN + GAP, y: top, w: SIDE, h: tall(l), lines: l }; top += b.h + 10; steps.push(b); side.push({ from: s, box: b, o }); });
    y += box + NEXT;
  });
  const mid = (s: Step) => s.y + s.h / 2, main = (s: Step) => LEFT + MAIN / 2, right = LEFT + MAIN + GAP + SIDE + 12;
  list.forEach((r, i) => {
    const s = at.get(r.n)!, next = list[i + 1], go = r.outs.filter((o) => o.to !== undefined); if (!go.length && next) go.push({ word: "", title: "", to: next.n });
    go.forEach((o) => { const t = at.get(o.to!); if (!t) return; if (next && o.to === next.n) ways.push({ d: `M${main(s)} ${s.y + s.h}V${t.y}`, word: o.word ? { x: main(s) + 8, y: s.y + s.h + 15, t: o.word } : undefined }); /* не к соседу — дорожкой слева */ else ways.push({ d: `M${s.x} ${mid(s)}H8V${mid(t)}H${t.x}`, word: o.word ? { x: 0, y: mid(s) - 6, t: o.word } : undefined }); });
  });
  for (const { from, box, o } of side) {
    ways.push({ d: `M${from.x + from.w} ${mid(box) < from.y || mid(box) > from.y + from.h ? mid(from) : mid(box)}${mid(box) < from.y || mid(box) > from.y + from.h ? `H${box.x - GAP / 2}V${mid(box)}` : ""}H${box.x}`, word: o.word ? { x: from.x + from.w + 5, y: mid(box) - 6, t: o.word } : undefined });
    const t = o.back === undefined ? undefined : at.get(o.back); if (t) ways.push({ d: `M${box.x + box.w} ${mid(box)}H${right}V${t.y - 13}H${t.x + t.w - 26}V${t.y}` });
  }
  return { id, title, w: right + 8, h: y - NEXT, steps, ways };
}

/** Ходы записи по порядку. Раздел, который открывают из шага, на общем листе не стоит — он сам лист. */
export function runsOf(md: string, section?: string): Run[] {
  const all = md.split(/^## /m).slice(1).flatMap((p): Array<{ id?: string; title: string; list: Row[] }> => { const [, title, id] = /^(.*?)(?:\s*\{#([\w-]+)\})?\s*$/m.exec(p.slice(0, p.indexOf("\n") + 1 || undefined).trim())!, list = read(p); return list.length > 1 ? [{ id, title, list }] : []; });
  const inner = new Set(all.flatMap((r) => r.list.flatMap((s) => [s.open, ...s.outs.map((o) => o.open)])).flatMap((o) => (o?.startsWith("#") ? [o.slice(1)] : [])));
  return all.filter((r) => (section ? r.id === section : !r.id || !inner.has(r.id))).map((r) => lay(r.list, r.title, r.id));
}

/** Просвет между ходами и место под заголовок. */
const BETWEEN = 48, HEAD = 34;
export type Laid = { w: number; h: number; at: Array<{ x: number; y: number }> };
/** Ходы на листе: столько в ряд, чтобы вышли крупнее всего; на узком — столбиком. */
export function layOf(runs: Run[], box: { w: number; h: number }, wide: boolean): Laid {
  const of = (cols: number): Laid => { let y = 0; const at: Laid["at"] = [], w = Math.max(...runs.map((r) => r.w)); for (let i = 0; i < runs.length; i += cols) { const row = runs.slice(i, i + cols); row.forEach((_, n) => at.push({ x: n * (w + BETWEEN), y: y + HEAD })); y += Math.max(...row.map((r) => r.h)) + HEAD + BETWEEN; } return { w: Math.min(cols, runs.length) * (w + BETWEEN) - BETWEEN, h: y - BETWEEN, at }; };
  if (!wide) return of(1);
  const size = (l: Laid) => Math.min(box.w / l.w, box.h / l.h);
  return runs.map((_, i) => of(i + 1)).reduce((a, b) => (size(b) > size(a) ? b : a));
}

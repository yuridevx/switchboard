// Рисунок секции — блок svg в файле записи. Узел рисунка несёт пояснение (data-tip) и подписи (text внутри него).
// Здесь рисунок читается в строки текста: разметку разбирает проход по тегам, а не шаблон, — вложенные узлы и знак «>» в пояснении его не ломают.

const ENTITIES: { [name: string]: string } = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? all;
    return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

type Tag = { name: string; closes: boolean; empty: boolean; tip: string | undefined; end: number };

/** Тег, который начинается в позиции at (там стоит «<»): имя, вид и пояснение; end — позиция за ним. Значения атрибутов в кавычках читаются целиком. */
function tagAt(s: string, at: number): Tag {
  let i = at + 1;
  const closes = s[i] === "/";
  if (closes) i++;
  const from = i;
  while (i < s.length && !/[\s/>]/.test(s[i]!)) i++;
  const name = s.slice(from, i);
  let tip: string | undefined, empty = false;
  while (i < s.length && s[i] !== ">") {
    if (/\s/.test(s[i]!)) { i++; continue; }
    if (s[i] === "/") { empty = s[i + 1] === ">"; i++; continue; }
    const a = i;
    while (i < s.length && !/[\s=/>]/.test(s[i]!)) i++;
    const key = s.slice(a, i);
    while (/\s/.test(s[i] ?? "")) i++;
    if (s[i] !== "=") continue;
    i++;
    while (/\s/.test(s[i] ?? "")) i++;
    const q = s[i];
    let value: string;
    if (q === '"' || q === "'") {
      const close = s.indexOf(q, i + 1);
      value = s.slice(i + 1, close < 0 ? s.length : close);
      i = close < 0 ? s.length : close + 1;
    } else {
      const b = i;
      while (i < s.length && !/[\s>]/.test(s[i]!)) i++;
      value = s.slice(b, i);
    }
    if (key === "data-tip") tip = value;
  }
  return { name, closes, empty, tip, end: Math.min(i + 1, s.length) };
}

/** Служебные куски разметки без тегов и текста рисунка: комментарий, CDATA, объявления. Позиция за куском или -1. */
function skipAt(s: string, at: number): number {
  for (const [open, close] of [["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?", "?>"], ["<!", ">"]] as const) {
    if (!s.startsWith(open, at)) continue;
    const end = s.indexOf(close, at + open.length);
    return end < 0 ? s.length : end + close.length;
  }
  return -1;
}

/** Рисунок, который начинается в позиции at текста (там стоит «<svg»), строками: пояснение узла — «  · …», подпись — своей строкой;
 *  порядок — как в файле, так что подписи узла идут под его пояснением. end — позиция за закрывающим тегом рисунка. */
export function figure(text: string, at: number): { lines: string[]; end: number } {
  const lines: string[] = [];
  let i = at, depth = 0, label = "", inText = 0;
  while (i < text.length) {
    if (text[i] !== "<") {
      const next = text.indexOf("<", i);
      const stop = next < 0 ? text.length : next;
      if (inText) label += text.slice(i, stop);
      i = stop;
      continue;
    }
    const skipped = skipAt(text, i);
    if (skipped >= 0) { i = skipped; continue; }
    const tag = tagAt(text, i);
    i = tag.end;
    if (tag.closes) {
      depth--;
      if (inText && depth < inText) {
        if (oneLine(label)) lines.push(decode(oneLine(label)));
        label = "";
        inText = 0;
      }
      if (depth <= 0) break;
      continue;
    }
    if (tag.tip !== undefined && oneLine(tag.tip)) lines.push("  · " + decode(oneLine(tag.tip)));
    if (tag.empty) continue;
    depth++;
    if (tag.name === "text" && !inText) inText = depth;
    // части подписи (tspan) — одна подпись: между ними пробел
    else if (inText) label += " ";
  }
  return { lines, end: i };
}

/** Текст без разметки рисунков: каждый блок svg вне ограды кода заменён своими строками, прочий текст — как есть. */
export function plain(body: string): string {
  let out = "", i = 0, fence = false;
  while (i < body.length) {
    const nl = body.indexOf("\n", i);
    const end = nl < 0 ? body.length : nl + 1;
    const line = body.slice(i, end);
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const at = fence ? -1 : line.search(/<svg[\s>]/);
    if (at < 0) { out += line; i = end; continue; }
    const fig = figure(body, i + at);
    out += line.slice(0, at) + fig.lines.join("\n");
    i = fig.end;
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

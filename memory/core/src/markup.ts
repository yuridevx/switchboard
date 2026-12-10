// Проход по разметке тегов — один на рисунок записи (svg) и страницу сайта (html): открытие, закрытие и текст по порядку.
// Это не разбор документа: дерева нет, есть стек имён открытых элементов — его хватает, чтобы знать, внутри чего стоит текст.

const ENTITIES: { [name: string]: string } = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Знаки, записанные сущностями (&lt;, &#8212;), — самими знаками. */
export const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? all;
    return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
/** Текст одной строкой: пробелы и переносы — одним пробелом. */
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export type Tag = { name: string; closes: boolean; empty: boolean; attrs: Map<string, string>; end: number };

/** Тег, который начинается в позиции at (там стоит «<»): имя строчными, вид и атрибуты; end — позиция за ним.
 *  Значения атрибутов в кавычках читаются целиком: знак «>» в пояснении тег не закрывает. */
export function tagAt(s: string, at: number): Tag {
  let i = at + 1;
  const closes = s[i] === "/";
  if (closes) i++;
  const from = i;
  while (i < s.length && !/[\s/>]/.test(s[i]!)) i++;
  const name = s.slice(from, i).toLowerCase(), attrs = new Map<string, string>();
  let empty = false;
  while (i < s.length && s[i] !== ">") {
    if (/\s/.test(s[i]!)) { i++; continue; }
    if (s[i] === "/") { empty = s[i + 1] === ">"; i++; continue; }
    const a = i;
    while (i < s.length && !/[\s=/>]/.test(s[i]!)) i++;
    const key = s.slice(a, i).toLowerCase();
    while (/\s/.test(s[i] ?? "")) i++;
    if (s[i] !== "=") { attrs.set(key, ""); continue; }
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
    if (!attrs.has(key)) attrs.set(key, value);
  }
  return { name, closes, empty, attrs, end: Math.min(i + 1, s.length) };
}

/** Служебные куски разметки без тегов и текста: комментарий, CDATA, объявления. Позиция за куском или -1. */
function skipAt(s: string, at: number): number {
  for (const [open, close] of [["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?", "?>"], ["<!", ">"]] as const) {
    if (!s.startsWith(open, at)) continue;
    const end = s.indexOf(close, at + open.length);
    return end < 0 ? s.length : end + close.length;
  }
  return -1;
}

/** Элементы html без закрывающего тега и элементы, чьё содержимое — не разметка. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW = new Set(["script", "style"]);

export type Walk = { open(tag: Tag): void; close(name: string): void; text(chunk: string): void };

/** Проход с позиции at до конца текста. one — до закрытия элемента, который открыт первым (так читается один рисунок).
 *  html — правила страницы: элементы без закрывающего тега закрыты сразу, содержимое script и style — текст, а не теги.
 *  Закрывающий тег закрывает и всё, что открыто внутри его элемента и своего тега не получило (p, li). Возвращает позицию конца. */
export function walk(src: string, at: number, on: Walk, o: { one?: boolean; html?: boolean } = {}): number {
  const stack: string[] = [];
  let i = at;
  while (i < src.length) {
    // «<», за которым не имя и не служебный кусок, — знак текста («a < b»)
    const lt = src[i] === "<" && /[a-z/!?]/i.test(src[i + 1] ?? "");
    if (!lt) {
      let next = src.indexOf("<", i + 1);
      while (next >= 0 && !/[a-z/!?]/i.test(src[next + 1] ?? "")) next = src.indexOf("<", next + 1);
      const stop = next < 0 ? src.length : next;
      on.text(src.slice(i, stop));
      i = stop;
      continue;
    }
    const skipped = skipAt(src, i);
    if (skipped >= 0) { i = skipped; continue; }
    const tag = tagAt(src, i);
    i = tag.end;
    if (tag.closes) {
      const from = stack.lastIndexOf(tag.name);
      if (from < 0) continue;
      while (stack.length > from) on.close(stack.pop()!);
      if (o.one && !stack.length) return i;
      continue;
    }
    on.open(tag);
    if (tag.empty || (o.html && VOID.has(tag.name))) {
      on.close(tag.name);
      if (o.one && !stack.length) return i;
      continue;
    }
    stack.push(tag.name);
    if (o.html && RAW.has(tag.name)) {
      const m = new RegExp(`</${tag.name}[\\s>]`, "i").exec(src.slice(i));
      const stop = m ? i + m.index : src.length;
      on.text(src.slice(i, stop));
      i = stop;
    }
  }
  while (stack.length) on.close(stack.pop()!);
  return i;
}

// Рисунок секции — блок svg в файле записи. Узел рисунка несёт пояснение (data-tip) и подписи (text внутри него).
// Здесь рисунок читается в строки текста: разметку разбирает проход по тегам, а не шаблон, — вложенные
// узлы и знак «>» в пояснении его не ломают.
import { decode, oneLine, walk } from "./markup.ts";

/** Рисунок, прочитанный из файла: lines — строки текста: пояснение узла — «  · …», подпись — своей строкой, порядок — как в файле, подписи узла идут под
 *  его пояснением; wide — ширина по viewBox, 0 — не названа; src — разметка как в файле: с ней он встаёт на страницу. */
export type Figure = { lines: string[]; wide: number; src: string };

/** Рисунок, который начинается в позиции at текста (там стоит «<svg»); end — позиция за его закрывающим тегом. */
function figure(text: string, at: number): Figure & { end: number } {
  const lines: string[] = [], open: boolean[] = [];
  // label — подпись, которая ещё копится; open — открытые элементы, true — тот, что её начал
  let label = "", inText = false, wide = 0;
  const end = walk(text, at, {
    open(tag) {
      const tip = oneLine(decode(tag.attrs.get("data-tip") ?? ""));
      if (!open.length) wide = Number((tag.attrs.get("viewbox") ?? "").trim().split(/[\s,]+/)[2]) || 0;
      if (tip) lines.push("  · " + tip);
      const starts = tag.name === "text" && !inText;
      // части подписи (tspan) — одна подпись: между ними пробел
      if (starts) inText = true; else if (inText) label += " ";
      open.push(starts);
    },
    close() {
      if (!open.pop()) return;
      const cap = oneLine(decode(label));
      label = "";
      inText = false;
      if (cap) lines.push(cap);
    },
    text(chunk) { if (inText) label += chunk; },
  }, { one: true });
  return { lines, wide, src: text.slice(at, end), end };
}

/** Тело секции кусками по порядку: текст как в файле и рисунки (блоки svg вне ограды кода). */
export function pieces(body: string): (string | Figure)[] {
  const out: (string | Figure)[] = [];
  let text = "", i = 0, fence = false;
  while (i < body.length) {
    const nl = body.indexOf("\n", i);
    const end = nl < 0 ? body.length : nl + 1;
    const line = body.slice(i, end);
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const at = fence ? -1 : line.search(/<svg[\s>]/);
    if (at < 0) { text += line; i = end; continue; }
    const fig = figure(body, i + at);
    out.push(text + line.slice(0, at), fig);
    text = "";
    i = fig.end;
  }
  out.push(text);
  return out;
}

/** Текст без разметки рисунков: каждый рисунок заменён своими строками, прочий текст — как есть. */
export function plain(body: string): string {
  return pieces(body).map((p) => (typeof p === "string" ? p : p.lines.join("\n"))).join("").replace(/\n{3,}/g, "\n\n").trim();
}

// Рисунок секции — блок svg в файле записи. Узел рисунка несёт пояснение (data-tip) и подписи (text внутри него).
// Здесь рисунок читается в строки текста и в меры для замечаний: разметку разбирает проход по тегам, а не шаблон, — вложенные
// узлы и знак «>» в пояснении его не ломают.
import { decode, oneLine, walk } from "./markup.ts";

/** Рисунок, прочитанный из файла. */
export type Figure = {
  /** строки текста: пояснение узла — «  · …», подпись — своей строкой; порядок — как в файле, подписи узла идут под его пояснением */
  lines: string[];
  /** размер по viewBox; 0 — не назван */
  wide: number; tall: number;
  /** узлы с пояснением и их подписи: подпись принадлежит ближайшему узлу, внутри которого стоит */
  nodes: { tip: string; caps: string[] }[];
  /** подписи вне узла с пояснением */
  loose: string[];
  /** все подписи рисунка */
  caps: string[];
  /** разметка рисунка как в файле: с ней он встаёт на страницу */
  src: string;
};

/** Рисунок, который начинается в позиции at текста (там стоит «<svg»); end — позиция за его закрывающим тегом. */
export function figure(text: string, at: number): Figure & { end: number } {
  const fig: Figure = { lines: [], wide: 0, tall: 0, nodes: [], loose: [], caps: [], src: "" };
  // открытые элементы: узел с пояснением (у самого рисунка пояснение — строка, но не узел) и подпись, которая ещё копится
  const open: { node: Figure["nodes"][number] | null; label: boolean }[] = [];
  let label = "", inText = 0;
  const end = walk(text, at, {
    open(tag) {
      const root = !open.length, tip = oneLine(decode(tag.attrs.get("data-tip") ?? ""));
      if (root) [, , fig.wide = 0, fig.tall = 0] = (tag.attrs.get("viewbox") ?? "").trim().split(/[\s,]+/).map((n) => Number(n) || 0);
      if (tip) fig.lines.push("  · " + tip);
      const node = tip && !root ? { tip, caps: [] } : null;
      if (node) fig.nodes.push(node);
      const starts = tag.name === "text" && !inText;
      // части подписи (tspan) — одна подпись: между ними пробел
      if (starts) inText = open.length + 1; else if (inText) label += " ";
      open.push({ node, label: starts });
    },
    close() {
      const el = open.pop();
      if (!el?.label) return;
      const cap = oneLine(decode(label));
      label = "";
      inText = 0;
      if (!cap) return;
      fig.lines.push(cap);
      fig.caps.push(cap);
      const node = open.findLast((x) => x.node)?.node;
      if (node) node.caps.push(cap); else fig.loose.push(cap);
    },
    text(chunk) { if (inText) label += chunk; },
  }, { one: true });
  return { ...fig, src: text.slice(at, end), end };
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

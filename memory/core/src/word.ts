// Слово человека о записи — правкой файла: «да» ставит ждущей секции знак 🔒, «снять» убирает ждущую секцию из записи, а закреплённую
// делает снова рабочей; слово о записи целиком ставит и снимает fixed: whole в шапке.
// Чистая функция над текстом файла; кто сказал слово и как оно сверено, знает тот, кто зовёт, — в файл это не пишется.
import { keyOf as key, outline, parse } from "./record.ts";

/** Слово человека о записи целиком: yes — шапка получает fixed: whole, drop — теряет. null — шапки нет либо запись уже такая. */
function whole(lines: string[], end: number, word: "yes" | "drop"): string | null {
  if (end < 0) return null;
  const at = lines.findIndex((l, n) => n > 0 && n < end && /^fixed\s*:/.test(l)), is = at > 0 && /^fixed\s*:\s*["']?whole["']?\s*$/.test(lines[at]!);
  if ((word === "yes") === is) return null;
  if (word === "yes") lines.splice(at > 0 ? at : end, at > 0 ? 1 : 0, "fixed: whole");
  else lines.splice(at, 1);
  return lines.join("\n");
}

/** Слово человека о записи. О секции name: yes — ждущая закреплена (знак 🟡 → 🔒); секция с instead заменяет закреплённую — та
 *  убирается; drop — ждущая убрана, закреплённая снова рабочая: знак 🔒, чем держится и строки «нарушена» уходят, текст остаётся.
 *  name не названо — все ждущие секции записи разом. o.whole — слово о записи целиком: yes закрепляет её (fixed: whole в шапке),
 *  drop отпускает. Ответ — новый текст файла; null — слову не о чем: такой секции нет, она не в том состоянии, запись уже такая. */
export function say(text: string, word: "yes" | "drop", name?: string, o: { whole?: boolean } = {}): string | null {
  const { lines, head, sections: at } = outline(text), { sections } = parse(text);
  if (o.whole) return whole(lines, head, word);
  const told = sections.map((s, i) => ({ s, i })).filter(({ s }) => (name === undefined ? s.state === "ask" : key(s) === name && (s.state === "ask" || (s.state === "fixed" && word === "drop"))));
  if (!told.length) return null;
  const gone = new Set<number>(), off = new Set<number>();
  for (const { s, i } of told) {
    const from = at[i]!.from;
    if (s.state === "fixed") {
      // снять закреплённое: секция остаётся рабочим текстом записи
      lines[from] = lines[from]!.replace(/^## 🔒\s+/u, "## ").replace(/\s+held=[^\s}]+/, "");
      for (let n = from + 1; n < at[i]!.to && (!lines[n]!.trim() || lines[n]!.trim().startsWith("нарушена:")); n++) if (lines[n]!.trim()) off.add(n);
      // предложенная замена снятой секции заменять больше нечего: она остаётся обычным предложением
      sections.forEach((x, j) => { if (x.state === "ask" && x.instead === key(s)) lines[at[j]!.from] = lines[at[j]!.from]!.replace(/\s+instead=[^\s}]+/, ""); });
      continue;
    }
    if (word === "drop") { gone.add(i); continue; }
    // знак — первым в заголовке; instead отслужило: заменённой секции в записи больше нет
    lines[from] = lines[from]!.replace("🟡", "🔒").replace(/\s+instead=[^\s}]+/, "");
    const old = s.instead ? sections.findIndex((x) => x.state === "fixed" && key(x) === s.instead) : -1;
    if (old >= 0) gone.add(old);
  }
  return lines.filter((_, n) => !off.has(n) && ![...gone].some((i) => n >= at[i]!.from && n < at[i]!.to)).join("\n");
}

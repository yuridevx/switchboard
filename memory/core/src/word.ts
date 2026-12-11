// Слово человека о секции записи — правкой файла: «да» ставит ждущей секции знак 🔒, «снять» убирает её из записи.
// Чистая функция над текстом файла; кто сказал слово и как оно сверено, знает тот, кто зовёт, — в файл это не пишется.
import { parse, type Section } from "./record.ts";

const key = (s: Section) => s.name || s.title;

/** Строки файла по секциям: с какой строки секция начинается (её заголовок) и где кончается. Заголовок в ограде кода секцию не начинает —
 *  как в разборе записи. */
function spans(lines: string[]): { from: number; to: number }[] {
  const starts: number[] = [];
  // шапка между строками «---» секций не несёт
  let i = lines[0] === "---" ? lines.indexOf("---", 1) + 1 : 0, fence = false;
  for (; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i]!)) fence = !fence;
    else if (!fence && lines[i]!.startsWith("## ")) starts.push(i);
  }
  return starts.map((from, n) => ({ from, to: starts[n + 1] ?? lines.length }));
}

/** Слово человека о записи: yes — ждущая секция name закреплена (знак 🟡 → 🔒); секция с instead заменяет закреплённую — та
 *  убирается; drop — ждущая секция убрана. name не названо — все ждущие секции записи разом. Ответ — новый текст файла;
 *  null — ждущей секции с этим именем (или ни одной ждущей) в записи нет. */
export function say(text: string, word: "yes" | "drop", name?: string): string | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n"), at = spans(lines), sections = parse(text).sections;
  const asked = sections.map((s, i) => ({ s, i })).filter(({ s }) => s.state === "ask" && (name === undefined || key(s) === name));
  if (!asked.length) return null;
  const gone = new Set<number>();
  for (const { s, i } of asked) {
    if (word === "drop") { gone.add(i); continue; }
    const from = at[i]!.from;
    // знак — первым в заголовке; instead отслужило: заменённой секции в записи больше нет
    lines[from] = lines[from]!.replace("🟡", "🔒").replace(/\s+instead=[^\s}]+/, "");
    const old = s.instead ? sections.findIndex((x) => x.state === "fixed" && key(x) === s.instead) : -1;
    if (old >= 0) gone.add(old);
  }
  return lines.filter((_, n) => ![...gone].some((i) => n >= at[i]!.from && n < at[i]!.to)).join("\n");
}

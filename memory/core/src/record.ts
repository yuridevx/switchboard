// Запись памяти — файл .md: шапка, секции второго уровня, рисунки секций. Разбор один на всё: проверку записи, сообщение памяти, страницу.
import { plain } from "./figure.ts";

/** Шапка файла. whole — запись закреплена целиком (fixed: whole). */
export type Head = { name: string; description: string; type: string; tags: string[]; whole: boolean };

/** Секция записи. state: fixed — закреплена словом человека (🔒), ask — ждёт его слова (🟡), work — рабочая. */
export type Section = {
  /** Имя секции из {#имя}; у рабочей его может не быть — тогда "". */
  name: string;
  title: string;
  state: "work" | "ask" | "fixed";
  /** Чем держится закреплённая: code, process, etalon, number; "" — не названо. */
  held: string;
  /** Имя закреплённой секции, которую эта заменяет; "" — никакую. */
  instead: string;
  /** Строки «нарушена: …» без метки. */
  broken: string[];
  /** Текст секции как в файле — без строк «нарушена». */
  body: string;
};

/** Разобранная запись. head: null — у файла нет шапки. lead — текст до первой секции. */
export type MemoryRecord = { head: Head | null; lead: Section; sections: Section[] };

const unquote = (s: string) => (/^(".*"|'.*')$/.test(s) ? s.slice(1, -1) : s);
const list = (s: string) => s.replace(/^\[|\]$/g, "").split(",").map((t) => unquote(t.trim())).filter(Boolean);

/** Имя секции: своё, а без него — заголовок. */
export const keyOf = (s: Pick<Section, "name" | "title">) => s.name || s.title;

/** Строки файла: head — закрывающая строка шапки (-1 — шапки нет), sections — где секция начинается (её заголовок) и где кончается. Шапка
 *  стоит между двумя строками «---» в начале файла; заголовок второго уровня внутри ограды кода секцию не начинает. Счёт один: им
 *  запись разбирают и по нему же её правит слово человека. */
export function outline(text: string): { lines: string[]; head: number; sections: { from: number; to: number }[] } {
  const lines = text.replace(/\r\n/g, "\n").split("\n"), starts: number[] = [];
  const head = lines[0] === "---" ? lines.findIndex((l, n) => n > 0 && l.trimEnd() === "---") : -1;
  let fence = false;
  for (let n = head + 1; n < lines.length; n++) {
    if (/^\s*(```|~~~)/.test(lines[n]!)) fence = !fence;
    else if (!fence && lines[n]!.startsWith("## ")) starts.push(n);
  }
  return { lines, head, sections: starts.map((from, n) => ({ from, to: starts[n + 1] ?? lines.length })) };
}

/** Шапка: строки «ключ: значение». */
function headOf(lines: string[]): Head {
  const keys = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon > 0) keys.set(line.slice(0, colon).trim(), unquote(line.slice(colon + 1).trim()));
  }
  return { name: keys.get("name") ?? "", description: keys.get("description") ?? "", type: keys.get("type") ?? "", tags: list(keys.get("tags") ?? ""), whole: keys.get("fixed") === "whole" };
}

const HEADING = /^## (?:(🟡|🔒)\s+)?(.*?)(?:\s*\{#([^\s}]+)([^}]*)\})?\s*$/u;

/** Секция из заголовка и строк под ним: строки «нарушена:» сразу под заголовком — сообщения о расхождении, а не текст секции.
 *  Кто и какими словами закрепил секцию, в файле не пишется: это коммит с именем и словами человека. */
function section(heading: RegExpExecArray | null, lines: string[]): Section {
  const props = new Map((heading?.[4] ?? "").trim().split(/\s+/).filter(Boolean).map((p) => p.split("=", 2) as [string, string]));
  const s: Section = { name: heading?.[3] ?? "", title: heading?.[2] ?? "", state: heading?.[1] === "🔒" ? "fixed" : heading?.[1] === "🟡" ? "ask" : "work", held: props.get("held") ?? "", instead: props.get("instead") ?? "", broken: [], body: "" };
  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line.startsWith("нарушена:")) s.broken.push(line.slice(9).trim());
    else if (line) break;
  }
  s.body = lines.slice(i).join("\n").trim();
  return s;
}

/** Разбор файла записи. */
export function parse(text: string): MemoryRecord {
  const { lines, head, sections } = outline(text);
  return {
    head: head < 0 ? null : headOf(lines.slice(1, head)),
    lead: section(null, lines.slice(head + 1, sections[0]?.from)),
    sections: sections.map(({ from, to }) => section(HEADING.exec(lines[from]!), lines.slice(from + 1, to))),
  };
}

/** Закреплённое записи: её секции 🔒; запись с fixed: whole закреплена целиком — одной частью с именем записи в заголовке. */
export function fixed(text: string): Section[] {
  const rec = parse(text);
  if (!rec.head?.whole) return rec.sections.filter((s) => s.state === "fixed");
  const { lines, head } = outline(text);
  return [{ ...section(null, lines.slice(head + 1)), title: rec.head.name, state: "fixed" }];
}

/** Текст секции без разметки рисунка: пояснение узла строкой «· …», подписи строками. Нигде не хранится — складывается из файла. */
export const sectionText = (s: Section): string => plain(s.body);

/** Слова секции для замка: заголовок, подписи, пояснения и текст — без различий в пробелах. Перерисованный рисунок слов не меняет. */
export const words = (s: Section): string => `${s.title} ${sectionText(s)}`.replace(/\s+/g, " ").trim();

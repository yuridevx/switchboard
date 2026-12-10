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
  /** Строка происхождения «слово: …» без метки; "" — нет. */
  word: string;
  /** Строки «нарушена: …» без метки. */
  broken: string[];
  /** Текст секции как в файле — без строк происхождения и «нарушена». */
  body: string;
};

/** Разобранная запись. head: null — у файла нет шапки. lead — текст до первой секции. */
export type MemoryRecord = { head: Head | null; lead: Section; sections: Section[] };

const unquote = (s: string) => (/^(".*"|'.*')$/.test(s) ? s.slice(1, -1) : s);
const list = (s: string) => s.replace(/^\[|\]$/g, "").split(",").map((t) => unquote(t.trim())).filter(Boolean);

/** Шапка и тело файла. Шапка — строки «ключ: значение» между двумя строками «---» в начале файла. */
export function head(text: string): { head: Head | null; body: string } {
  const src = text.replace(/\r\n/g, "\n");
  const end = src.startsWith("---\n") ? src.indexOf("\n---", 3) : -1;
  if (end < 0) return { head: null, body: src };
  const keys = new Map<string, string>();
  for (const line of src.slice(4, end).split("\n")) {
    const colon = line.indexOf(":");
    if (colon > 0) keys.set(line.slice(0, colon).trim(), unquote(line.slice(colon + 1).trim()));
  }
  const rest = src.indexOf("\n", end + 1);
  return {
    head: { name: keys.get("name") ?? "", description: keys.get("description") ?? "", type: keys.get("type") ?? "", tags: list(keys.get("tags") ?? ""), whole: keys.get("fixed") === "whole" },
    body: rest < 0 ? "" : src.slice(rest + 1),
  };
}

const HEADING = /^## (?:(🟡|🔒)\s+)?(.*?)(?:\s*\{#([^\s}]+)([^}]*)\})?\s*$/u;

/** Секция из заголовка и строк под ним: строки «слово:» и «нарушена:» сразу под заголовком уходят в свои поля. */
function section(heading: RegExpExecArray | null, lines: string[]): Section {
  const props = new Map((heading?.[4] ?? "").trim().split(/\s+/).filter(Boolean).map((p) => p.split("=", 2) as [string, string]));
  const s: Section = { name: heading?.[3] ?? "", title: heading?.[2] ?? "", state: heading?.[1] === "🔒" ? "fixed" : heading?.[1] === "🟡" ? "ask" : "work", held: props.get("held") ?? "", instead: props.get("instead") ?? "", word: "", broken: [], body: "" };
  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line.startsWith("слово:")) s.word = line.slice(6).trim();
    else if (line.startsWith("нарушена:")) s.broken.push(line.slice(9).trim());
    else if (line) break;
  }
  s.body = lines.slice(i).join("\n").trim();
  return s;
}

/** Разбор файла записи. Заголовок второго уровня внутри ограды кода секцию не начинает. */
export function parse(text: string): MemoryRecord {
  const { head: h, body } = head(text);
  const parts: { heading: RegExpExecArray | null; lines: string[] }[] = [{ heading: null, lines: [] }];
  let fence = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = fence || !line.startsWith("## ") ? null : HEADING.exec(line);
    if (heading) parts.push({ heading, lines: [] });
    else parts.at(-1)!.lines.push(line);
  }
  const [lead, ...sections] = parts.map((p) => section(p.heading, p.lines));
  return { head: h, lead: lead!, sections };
}

/** Закреплённое записи: её секции 🔒; запись с fixed: whole закреплена целиком — одной частью с именем записи в заголовке. */
export function fixed(text: string): Section[] {
  const rec = parse(text);
  if (!rec.head?.whole) return rec.sections.filter((s) => s.state === "fixed");
  const { body } = head(text);
  return [{ ...section(null, body.split("\n")), title: rec.head.name, state: "fixed" }];
}

/** Текст секции без разметки рисунка: пояснение узла строкой «· …», подписи строками. Нигде не хранится — складывается из файла. */
export const sectionText = (s: Section): string => plain(s.body);

/** Слова секции для замка: заголовок, подписи, пояснения и текст — без различий в пробелах. Перерисованный рисунок слов не меняет. */
export const words = (s: Section): string => `${s.title} ${sectionText(s)}`.replace(/\s+/g, " ").trim();

// Запись памяти — файл .md: шапка, секции второго уровня, рисунки секций. Разбор один на всё: проверку записи, сообщение памяти, страницу.
import { plain } from "./figure.ts";

/** Куда идём: главный рисунок записи одобрил человек. place — место или page — запись, которую он ведёт; записи ещё нет — оба: place — где она встанет.
 *  by — кто сказал, at — день, text — его слова, say — куда идём, одной фразой. */
export type Aim = { place?: string; page?: string; by: string; at: number; text: string; say: string };
/** Шапка файла. code — пути кода, которые держит запись; news — последнее, что в ней стало иначе: день (полночь UTC, мс) и слова, fresh — запись о совсем новом;
 *  aim — её рисунок одобрен. null — строка есть, а чего-то из этого в ней нет. */
export type Head = { name: string; description: string; type: string; tags: string[]; code: string[]; news?: { at: number; text: string; fresh?: true } | null; aim?: Aim | null };

/** Секция записи: name — имя из {#имя}, его может не быть — тогда ""; body — текст секции, как в файле. */
export type Section = { name: string; title: string; body: string };

/** Разобранная запись. head: null — у файла нет шапки. lead — текст до первой секции. */
export type MemoryRecord = { head: Head | null; lead: Section; sections: Section[] };

const unquote = (s: string) => (/^(".*"|'.*')$/.test(s) ? s.slice(1, -1) : s);
const list = (s: string) => s.replace(/^\[|\]$/g, "").split(",").map((t) => unquote(t.trim())).filter(Boolean);

/** Имя секции: своё, а без него — заголовок. */
export const keyOf = (s: Pick<Section, "name" | "title">) => s.name || s.title;

/** Строки файла: head — закрывающая строка шапки (-1 — шапки нет), sections — где секция начинается (её заголовок) и где кончается. Шапка
 *  стоит между двумя строками «---» в начале файла; заголовок второго уровня внутри ограды кода секцию не начинает. */
function outline(text: string): { lines: string[]; head: number; sections: { from: number; to: number }[] } {
  const lines = text.replace(/\r\n/g, "\n").split("\n"), starts: number[] = [];
  const head = lines[0] === "---" ? lines.findIndex((l, n) => n > 0 && l.trimEnd() === "---") : -1;
  let fence = false;
  for (let n = head + 1; n < lines.length; n++) {
    if (/^\s*(```|~~~)/.test(lines[n]!)) fence = !fence;
    else if (!fence && lines[n]!.startsWith("## ")) starts.push(n);
  }
  return { lines, head, sections: starts.map((from, n) => ({ from, to: starts[n + 1] ?? lines.length })) };
}

/** Строка «2026-12-24 что стало иначе», а о совсем новом — «2026-12-24 новое: что это». Дня или слов нет — null. */
function newsOf(s: string): Head["news"] {
  const m = /^(\d{4}-\d\d-\d\d)(?:\s*[—–:-])?\s+(новое:\s*)?(\S.*)$/i.exec(s), at = m ? Date.parse(m[1]!) : NaN;
  return Number.isNaN(at) ? null : { at, text: m![3]!, ...(m![2] ? { fresh: true } : {}) };
}

/** Строка «page/fork 2026-12-23 владелец «ок» Одно нажатие — и копия»: место (at/…) или запись (page/…), день, кто, его слова и фраза. */
function aimOf(s: string): Aim | null {
  const m = /^(?=at\/|page\/)(?:at\/(\S*)\s+)?(?:page\/(\S+)\s+)?(\d{4}-\d\d-\d\d)\s+([^«]*[^«\s])\s*«(.+?)»\s+(\S.*)$/.exec(s), at = m ? Date.parse(m[3]!) : NaN;
  return Number.isNaN(at) ? null : { place: m![1], page: m![2], by: m![4]!, at, text: m![5]!, say: m![6]! };
}

/** Шапка: строки «ключ: значение». */
function headOf(lines: string[]): Head {
  const keys = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon > 0) keys.set(line.slice(0, colon).trim(), unquote(line.slice(colon + 1).trim()));
  }
  const news = keys.get("news"), aim = keys.get("aim");
  return { name: keys.get("name") ?? "", description: keys.get("description") ?? "", type: keys.get("type") ?? "", tags: list(keys.get("tags") ?? ""), code: list(keys.get("code") ?? ""), ...(news ? { news: newsOf(news) } : {}), ...(aim ? { aim: aimOf(aim) } : {}) };
}

/** Заголовок секции: слова и имя; прочее в скобках имени словами заголовка не становится. */
const HEADING = /^## (.*?)(?:\s*\{#([^\s}]+)[^}]*\})?\s*$/u;
const section = (heading: RegExpExecArray | null, lines: string[]): Section => ({ name: heading?.[2] ?? "", title: heading?.[1] ?? "", body: lines.join("\n").trim() });

/** Разбор файла записи. */
export function parse(text: string): MemoryRecord {
  const { lines, head, sections } = outline(text);
  return {
    head: head < 0 ? null : headOf(lines.slice(1, head)),
    lead: section(null, lines.slice(head + 1, sections[0]?.from)),
    sections: sections.map(({ from, to }) => section(HEADING.exec(lines[from]!), lines.slice(from + 1, to))),
  };
}

/** Ссылки текста на записи (page/имя) и места (at/путь), каждая один раз. text — слова пункта, начатого ссылкой на место, после тире: так запись
 *  области говорит, кому и что она даёт — «- [Работа проекта](at/system/work) — доски и роли». */
export function linksOf(text: string): { to: string; text?: string }[] {
  const said = new Map([...text.matchAll(/^[ \t]*[-*] \[[^\]\n]*\]\((at\/[^)\s]*)\)[ \t]*[—–:-][ \t]*(\S.*?)[ \t\r]*$/gm)].reverse().map((m) => [m[1]!, m[2]!]));
  return [...new Set([...text.matchAll(/\]\(((?:page|at)\/[^)\s]*)\)/g)].map((m) => m[1]!))].map((to) => ({ to, ...(said.has(to) ? { text: said.get(to)! } : {}) }));
}

/** Слова записи без шапки: пояснение узла рисунка — строкой «· …», подписи — строками. Нигде не хранится — складывается из файла. */
export function wordsOf(text: string): string {
  const { lines, head } = outline(text);
  return plain(lines.slice(head + 1).join("\n"));
}

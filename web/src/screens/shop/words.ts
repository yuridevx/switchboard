// Слова «Проекта»: час, имя дела. Чего ждёт тикет — lib/tickets.ts, час и сколько прошло — lib/time.ts.
import { sessionName } from "@sb/protocol";
import { daysTo, dueDay, resetWord } from "../../lib/time.ts";

export const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Час тикета: сегодня и завтра — часом, дальше хватает дня. */
export const dueWord = (t: number, now: number) => (daysTo(t, now) > 1 ? dueDay(t, now) : resetWord(t, now));
/** Час чужого тикета — когда его посмотрят, а не когда кончат: «до 22:12» читали как срок. */
export const checkWord = (t: number, now: number) => `проверят ${dueWord(t, now)}`.replace(/ (?=\d\d:)/, " в ");
/** Выбранное в ленте — на виду. Двигается сама лента: scrollIntoView листал бы и страницу под ней, и «Назад» терял место. */
export const inView = (strip: HTMLElement | null, sel: string) => { const el = strip?.querySelector(sel)?.getBoundingClientRect(), box = strip?.getBoundingClientRect(); if (strip && el && box) strip.scrollLeft += el.left - box.left - (box.width - el.width) / 2; };
export const nameOf = (holder?: string) => (holder ? (holder.startsWith("~") ? "вы" : sessionName(holder)) : "");
/** Имя дела — до двоеточия, пояснение — после: имя видно целиком, пояснение сжимается. */
export function nameParts(title: string): [string, string] {
  const [, quoted, tail] = /^Дизайн «([^»]{3,64})»:? ?(.*)$/.exec(title) ?? [], plain = /^Дизайн: (.)(.+)$/.exec(title);
  if (quoted) return [quoted[0].toUpperCase() + quoted.slice(1), tail];
  if (plain) return nameParts(plain[1].toUpperCase() + plain[2]);
  const i = title.search(/: | — /);
  return i > 7 && i < 44 ? [title.slice(0, i), title.slice(i + (title[i] === ":" ? 2 : 3))] : [title, ""];
}

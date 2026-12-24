// Слова и столбцы «Мастерской»: день, имя дела, адрес экрана. Чего ждёт тикет — lib/tickets.ts, час и сколько прошло — lib/time.ts.
import { sessionName } from "@sb/protocol";
import { daysTo, dueDay, resetWord } from "../../lib/time.ts";

export const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Сколько дней стоит своими столбцами: на широком — пять, на телефоне — сегодня и завтра; дальше — одним столбцом. */
export const WIDE = 5, NARROW = 2;
/** Столбец срока: сегодня — 0, завтра — 1 … near и дальше — near; срока нет — последний. */
export const colOf = (at: number | undefined, now: number, near = WIDE) => (at === undefined ? near + 1 : Math.min(near, Math.max(0, daysTo(at, now))));
/** Тот же столбец в адресе досок: «1» — завтра, «5+» — дальше, «-» — без срока; у сделанного — live и made: в проде и остальное. */
export const colKey = (i: number, near: number) => (i > near ? "-" : i === near ? `${near}+` : String(i));
export const inCol = (key: string, at: number | undefined, now: number) => { const n = parseInt(key, 10); return key === "-" || at === undefined ? key === "-" && at === undefined : colOf(at, now, key.endsWith("+") ? n : n + 1) === n; };
export const colWord = (key: string, now: number) => (key === "live" ? "в проде" : key === "made" ? "сделано" : key === "-" ? "без срока" : key.endsWith("+") ? "дальше" : key === "0" ? "сегодня" : key === "1" ? "завтра" : dueDay(now + Number(key) * DAY, now));
/** Раньше какого часа не кончится: сегодня и завтра — часом, дальше хватает дня. */
export const dueWord = (t: number, now: number) => (daysTo(t, now) > 1 ? dueDay(t, now) : resetWord(t, now));
/** То же словами там, где над часом нет «не раньше»: голый час читали как срок сдачи. */
export const afterWord = (t: number, now: number) => `после ${dueWord(t, now)}`.replace("после завтра", "завтра после");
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

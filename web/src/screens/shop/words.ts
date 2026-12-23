// Слова и столбцы «Мастерской»: день, имя дела, адрес экрана. Чего ждёт тикет — lib/tickets.ts, час и сколько прошло — lib/time.ts.
import { sessionName } from "@sb/protocol";
import { daysTo, dueDay, resetWord } from "../../lib/time.ts";

export const DAY = 86_400_000;
export const shopPath = (project: string, tab = "") => `/workshop/${project}${tab ? `/${tab}` : ""}`;
/** Сколько дней стоит своими столбцами: на широком — пять, на телефоне — сегодня и завтра; дальше — одним столбцом. */
export const WIDE = 5, NARROW = 2;
/** Столбец срока: сегодня — 0, завтра — 1 … near и дальше — near; срока нет — последний. */
export const colOf = (at: number | undefined, now: number, near = WIDE) => (at === undefined ? near + 1 : Math.min(near, Math.max(0, daysTo(at, now))));
/** Раньше какого часа не кончится: сегодня и завтра — часом, дальше хватает дня. */
export const dueWord = (t: number, now: number) => (daysTo(t, now) > 1 ? dueDay(t, now) : resetWord(t, now));
/** Чем кончился тикет. */
export const OUTCOME = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" } as const;
export const nameOf = (holder?: string) => (holder ? (holder.startsWith("~") ? "вы" : sessionName(holder)) : "");
/** Имя дела — до двоеточия, пояснение — после: имя видно целиком, пояснение сжимается. */
export function nameParts(title: string): [string, string] {
  const [, quoted, tail] = /^Дизайн «([^»]{3,64})»:? ?(.*)$/.exec(title) ?? [], plain = /^Дизайн: (.)(.+)$/.exec(title);
  if (quoted) return [quoted, tail];
  if (plain) return nameParts(plain[1].toUpperCase() + plain[2]);
  const i = title.search(/: | — /);
  return i > 7 && i < 44 ? [title.slice(0, i), title.slice(i + (title[i] === ":" ? 2 : 3))] : [title, ""];
}

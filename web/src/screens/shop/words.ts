// Слова «Мастерской»: когда, почему и кто — одни на роадмап, доски, сессии и страницу тикета.
import { sessionName } from "@sb/protocol";
import { ago, hhmm } from "../../lib/time.ts";
import type { Item } from "./model.ts";

export const DAY = 86_400_000;
export const shopPath = (project: string, tab = "") => `/workshop/${project}${tab ? `/${tab}` : ""}`;
/** Сколько дней стоит своими столбцами: на широком — неделя, на телефоне — сегодня и завтра; дальше — одним столбцом. */
export const WIDE = 5, NARROW = 2;
export const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
/** Столбец срока: сегодня — 0, завтра — 1 … near и дальше — near; срока нет — последний. */
export const colOf = (at: number | undefined, now: number, near = WIDE) => (at === undefined ? near + 1 : Math.min(near, Math.max(0, Math.round((midnight(at) - midnight(now)) / DAY))));
/** Когда — словами: сегодня и завтра с часом, дальше — днём. */
export const dueWord = (at: number, now: number) => { const i = colOf(at, now); return i === 0 ? (at - now < 60_000 ? "вот-вот" : `сегодня ${hhmm(at)}`) : i === 1 ? `завтра ${hhmm(at)}` : new Date(at).toLocaleDateString("ru-RU", { ...(i < WIDE ? { weekday: "short" } : {}), day: "numeric", month: "short" }); };
export const nameOf = (holder?: string) => (holder ? (holder.startsWith("~") ? "вы" : sessionName(holder)) : "");
/** Сколько стоит: «14 ч», «8 дн». */
export const long = (t: number, now: number) => { const h = (now - t) / 3_600_000; return h < 1 ? ago(t, now) : h < 48 ? `${Math.floor(h)} ч` : `${Math.floor(h / 24)} дн`; };

/** Что сказала мера — без служебного имени и повтора «рано». */
export const checkWord = (w = "") => { const pr = /#(\d+)$/.exec(w); return pr ? `запрос ${pr[1]} ещё не слит` : w.replace(/^check:\S+(?: — )?/, "").replace(/^(?:рано:? ?)+/, "").replace(/ *\([^)]*\)/g, ""); };
/** Почему ещё не кончено — одной фразой: кто должен двинуть и чего ждёт. */
export function whyOf(x: Item, now: number): string {
  const who = nameOf(x.t.holder);
  switch (x.fate) {
    case "you": return "ждёт вас";
    case "held": return "за вашим ответом";
    case "stuck": return `${who ? `${who} молчит` : "никто не берёт"} ${long(x.since!, now)}`;
    case "work": return who;
    case "free": return `никто не взял ${long(x.t.since, now)}`;
    case "wait": { if (x.t.term) return x.t.term.or; if (x.root) return `за «${x.root.t.title}»`; const w = x.t.waits?.[0] ?? "", said = checkWord(w); return said ? (w.startsWith("check:") ? `мера: ${said}` : said) : "ждёт"; }
    default: return "";
  }
}
/** Имя дела — до двоеточия, пояснение — после: имя видно целиком, пояснение сжимается. */
export function nameParts(title: string): [string, string] {
  const quoted = /^Дизайн «([^»]{3,64})»:? ?(.*)$/.exec(title);
  if (quoted) return [quoted[1]!, quoted[2]!];
  const i = title.search(/: | — /);
  return i > 7 && i < 44 ? [title.slice(0, i), title.slice(i + (title[i] === ":" ? 2 : 3))] : [title, ""];
}

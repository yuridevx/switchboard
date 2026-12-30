// Тикет словами: чего он ждёт и почему стоит — одни слова доске, странице тикета, «Обзору» и карточке сессии на «Работе».
import { linkOf, type WsBoard, type WsRow } from "@sb/protocol";
import type { St } from "./state.tsx";
import type { Hands } from "./worklist.ts";
import { resetWord } from "./time.ts";

/** Заголовки открытых тикетов по номеру: ожидание называют заголовком. */
export type Titles = Map<string, string>;
export const titlesOf = (boards: WsBoard[]): Titles => new Map(boards.flatMap((b) => b.tickets.map((t) => [t.id, t.title])));
/** Чего ждёт тикет — словами: корень цепочки, на котором она кончается, иначе первое ожидание, и счёт остальных; ждёт только срока — до какого
 *  часа и что будет сделано. say — слова ссылки, которая не тикет. */
export const waitWord = ({ waits = [], term, root }: Pick<WsRow, "waits" | "term" | "root">, titles?: Titles, say?: (w: string) => string) => {
  if (!waits.length) return term ? `ждёт до ${resetWord(term.at)}: ${term.or}` : "";
  const on = root ?? waits[0], title = titles?.get(on);
  return `ждёт${title || !say ? `: ${title ?? on}` : ` ${say(on)}`}${waits.length > 1 ? ` и ещё ${waits.length - 1}` : ""}`;
};
/** Имена проверок и чисел — из определения мастерской. */
type Names = Partial<Record<"checks" | "numbers", Record<string, { title?: string }>>>;
/** Ожидание словами человека, а не ссылкой: мера и число — именем из определения и ответом. Тикета нет среди открытых своего проекта — он в другом. */
export const waitHuman = (w: string, names: Names = {}): string => {
  const { kind, name } = linkOf(w);
  if (kind === "pr") return `запрос на слияние ${name.slice(name.indexOf("#"))}`;
  if (kind === "ticket") return "тикет другого проекта";
  const [, id = name, said] = /^(\S+)(?: — (.*))?$/.exec(name) ?? [], title = names[kind === "number" ? "numbers" : "checks"]?.[id]?.title;
  if (kind === "number") return `число «${title ?? id}»${said ? ` — ${said.replace(/^рано: /, "")}` : ""}`;
  return (title ? `меру «${title}»` : "проверку проекта") + (said ? ` — ${said}` : "");
};
/** Держатель, который дела сам не продолжит, — причина стоянки: фразой и, где имя уже стоит рядом, одним словом. */
export const DOWN: Partial<Record<St, { why: string; brief: string }>> = { stopped: { why: "держит остановленная сессия", brief: "остановлена" }, failed: { why: "держит упавшая сессия", brief: "упала" }, off: { why: "держит сессия без связи", brief: "нет связи" } };
/** Почему тикет стоит: чего ждёт; ожиданий нет — что с держателем (seat); не названо ничего — так и сказано. */
export const whyStands = (t: WsRow, titles: Titles, o: { def?: Names; seat?: St } = {}): string =>
  waitWord(t, titles, (w) => waitHuman(w, o.def)) || (t.state !== "taken" ? "никто не взял" : ((o.seat && DOWN[o.seat]?.why) ?? "дела по нему нет, а чего ждёт, держатель не сказал"));

/** Что с тикетом в руках у сессии. Стоит ли он сейчас, уже решил тот, кто раскладывал (handsOf): держатель взялся — не стоит, хотя доска ещё помнит. */
const heldWord = (t: WsRow, stuck: boolean, titles: Titles, seat?: St): string => (stuck ? `стоит${t.stands ? ` с ${resetWord(t.stands)}` : ""}: ${whyStands(t, titles, { seat })}` : waitWord(t, titles, (w) => waitHuman(w)));
/** Строки карточки сессии, стоящие первыми: заголовок и, если есть что сказать, что с тикетом. seat — что с самой сессией. */
export const ticketLines = ({ stuck, holds }: Hands, titles: Titles, seat?: St): Array<{ id: string; stuck: boolean; text: string }> =>
  [...stuck, ...holds].map((t) => ({ id: t.id, stuck: stuck.includes(t), text: [t.title, heldWord(t, stuck.includes(t), titles, seat)].filter(Boolean).join(" — ") }));

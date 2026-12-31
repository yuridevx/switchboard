// Сводка ведущей — чистое правило: что сказать, кому и когда. Повод — новое и вставшее; без повода сводки нет. Новое скажут раз, вставшее повторят в первой
// сводке суток, а стоит дольше early — слышит и ведущая выше; над верхней — человек. Вставшее в сводке всё, в работе и дальше по порядку — по пять.
import { type Goal, leadOf, type Tree } from "./tree.ts";

const DAY = 86_400_000, SHOWN = 5;
/** Повод: goal — чья цель; key — чем он отличается от других; stands — стоит, пока его не решат: повторяют и поднимают выше. rank — порядок в сводке. */
export type News = { goal: Goal; key: string; text: string; stands?: true };
/** Что ведущей уже сказано: key → когда появился и когда сказан последний раз; сказать ещё не успели — at 0. */
export type Told = ReadonlyMap<string, { first: number; at: number }>;
export type Due = { lead: Goal | null; news: News[] };

/** Кому что пора сказать. told — по тегу цели ведущей, "" — человек; early — сколько повод терпит у одной ведущей. */
export function due(all: News[], told: (lead: string) => Told, early: (g: Goal) => number, now: number): { say: Due[]; keep: { who: string; key: string; first: number; at: number }[] } {
  const by = new Map<string, Due>(), keep: { who: string; key: string; first: number; at: number }[] = [];
  const put = (lead: Goal | null, n: News, repeat: boolean) => {
    const who = lead?.tag ?? "", was = told(who).get(n.key), first = was?.first ?? now;
    keep.push({ who, key: n.key, first, at: was?.at ?? 0 });
    if (!was?.at || (repeat && now - was.at >= DAY)) by.set(who, { lead, news: [...(by.get(who)?.news ?? []), n] });
    return first;
  };
  for (const n of all) {
    let lead: Goal | null = leadOf(n.goal), first = put(lead, n, !!n.stands);
    // стоит дольше, чем терпят у этой ведущей, — слышит и та, что выше; над верхней — человек, раз в сутки
    while (n.stands && lead && now - first >= early(lead)) { lead = lead.up ? leadOf(lead.up) : null; first = put(lead, n, true); }
  }
  return { say: [...by.values()], keep };
}

/** Сводка словами. head — её цель одной строкой, live — что в работе, next — что дальше по порядку. */
export function digestText(head: string, news: News[], live: string[], next: string[]): string {
  const some = (title: string, rows: string[]) => (rows.length ? [`${title}:`, ...rows.slice(0, SHOWN).map((x) => `— ${x}`), ...(rows.length > SHOWN ? [`— и ещё ${rows.length - SHOWN}: yard_get`] : [])] : []);
  const stands = news.filter((n) => n.stands).map((n) => `— ${n.text}`), fresh = news.filter((n) => !n.stands).map((n) => `— ${n.text}`);
  return [head, ...(stands.length ? ["Ждёт твоего решения — задача (task), правка строк (edit) или «не нужно» (drop):", ...stands] : []), ...(fresh.length ? ["Новое:", ...fresh] : []), ...some("В работе", live), ...some("Дальше по порядку", next)].join("\n");
}

/** Поводы с целью: чьи они сейчас. Тег убрали из определения — его поводы у проекта. */
export const newsIn = ({ of, top }: Tree, tag: string | null): Goal => (tag && of.get(tag)) || top;

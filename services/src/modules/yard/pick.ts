// Кому свободная рука — чистое правило. Красных чисел всегда больше, чем рук: дело о красном числе заводится, только когда до него дошла рука, а до того само
// число и есть напоминание. Сначала срочное и сторожа, дело человека, начатое с «нет»; потом сверху вниз: первая по списку не взятая цель — её дела, её красные
// числа, цели под ней. Взятая цель со всем, что под ней, — в конце.
import { type Goal, sizeOf, type Tree, upward } from "./tree.ts";

/** Дело, которому нужна задача работнику. human — его завёл или о нём просил человек; again — его строка сказала «нет»; for — цели дел, которые его ждут. */
export type Want = { n: number; tag: string; since: number; urgent?: boolean; human?: boolean; again?: boolean; for?: string[]; /** чьё оно: названной или той, что его уже делала; занята — ждёт её */ who?: string; /** места в пределе ей не нужно: она названа или своя рука */ free?: true; own?: string; /** прервано у неё же словами ведущей: начатое идёт сразу, что бы ещё ни было у неё в руках */ on?: true };
/** Красное число без своего дела. place — где его чинят, holds — сколько целей держит это место. */
export type Red = { number: string; part?: string; tag: string; urgent?: boolean; place?: string; holds: number; own?: string };
/** crowded — место числа уже чинят ради другой цели, вот её тег: дело встанет отложенным. to — чьими руками; пусто — придёт новая. */
export type Slot = ({ want: Want; red?: undefined; crowded?: undefined } | { red: Red; want?: undefined; crowded?: string }) & { to?: string };

/** Цели в порядке рук: сверху вниз по списку, взятые со всем, что под ними, — в конце. */
export function lineUp({ top }: Tree, taken: (g: Goal) => boolean): Goal[] {
  const later: Goal[] = [], walk = (g: Goal): Goal[] => [g, ...g.kids.flatMap((k) => (taken(k) ? (later.push(k), []) : walk(k)))], line = walk(top);
  // взятая внутри взятой встаёт за нею же
  for (const g of later) line.push(...walk(g));
  return line;
}

/** Очередь за руками и те, кому рука нашлась сейчас. busy — сколько рук занято в самой цели; mending — какие места чинят и ради чьей цели; held — у кого дело в руках: второго не дают.
 *  own у дела и числа — постоянная рука места: берёт первой и сверх предела, а занята — приходит новая; shut — новых здесь сейчас не открывают, кроме как на срочное. */
export function pick(tree: Tree, taken: (g: Goal) => boolean, busy: ReadonlyMap<string, number>, mending: ReadonlyMap<string, string>, wants: Want[], reds: Red[], held: ReadonlySet<string> = new Set(), shut: (g: Goal) => boolean = () => false): { queue: Slot[]; now: Slot[] } {
  const at = new Map(lineUp(tree, taken).map((g, i) => [g.tag, i])), seat = (tag: string) => at.get(tag) ?? 0;
  const key = (s: Slot): number[] => (s.want
    ? [s.want.urgent ? 0 : s.want.human ? 1 : s.want.again ? 2 : 3, Math.min(...[s.want.tag, ...(s.want.for ?? [])].map(seat)), 0, s.want.since]
    : [s.red.urgent ? 0 : 3, seat(s.red.tag), 1, -s.red.holds]);
  const queue = [...wants.map((want): Slot => ({ want })), ...reds.map((red): Slot => ({ red }))].map((s) => ({ s, k: key(s) })).sort((a, b) => { const i = a.k.findIndex((x, j) => x !== b.k[j]); return i < 0 ? 0 : a.k[i]! - b.k[i]!; }).map((x) => x.s);
  const used = new Map<string, number>(), full = new Set(held), places = new Map(mending), now: Slot[] = [], goal = (tag: string) => tree.of.get(tag) ?? tree.top, take = (g: Goal, n: number) => { for (const x of upward(g)) used.set(x.tag, (used.get(x.tag) ?? 0) + n); }, room = (g: Goal) => upward(g).every((x) => (used.get(x.tag) ?? 0) < sizeOf(x));
  for (const [tag, n] of busy) take(goal(tag), n);
  for (const s of queue) {
    const { tag, own, urgent } = s.want ?? s.red, g = goal(tag), place = s.red?.place, other = place === undefined ? undefined : places.get(place), to = s.want?.who ?? (own && !full.has(own) ? own : undefined), free = s.want?.free || (!!to && to === own);
    if (!s.want?.on && ((!free && !room(g)) || (to ? full.has(to) : !urgent && shut(g)))) continue;
    // отложенное дело руки не занимает: она идёт к следующему
    if (s.red && other !== undefined && other !== s.red.tag) { now.push({ red: s.red, crowded: other }); continue; }
    now.push(to ? { ...s, to } : s);
    if (to) full.add(to);
    if (!free) take(g, 1);
    if (s.red && place !== undefined) places.set(place, s.red.tag);
  }
  return { queue, now };
}

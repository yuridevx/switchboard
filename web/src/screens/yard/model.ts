// Верфь глазами страницы: ответ службы целиком — цели деревом, у каждой её дела, числа и те, кто её ждёт. Состояние, очередь и место числа называет служба: здесь их раскладывают
// и говорят словами. Записей и чтений здесь нет.
import { goalOf, inGoal, type OutputOf, type YardAsk, type YardCell, type YardGoal, type yardGet, type YardRow } from "@sb/protocol";
import type { Verdict } from "../shop/model.ts";
import { valueWord } from "../shop/Spark.tsx";
import type { Brief } from "../shop/useBrief.ts";

type Page = NonNullable<OutputOf<typeof yardGet>["page"]>;
/** Цель со своим окружением. own — её дела, far — дела других целей, которых она ждёт; cells — числа, которыми она держится, holds — числа других целей, которые держит её место. */
export type Goal = YardGoal & { over?: Goal; kids: Goal[]; own: YardRow[]; far: YardRow[]; cells: YardCell[]; holds: YardCell[] };
export type Yard = { top: Goal; goals: Goal[]; of: ReadonlyMap<string, Goal>; asks: YardAsk[] };

/** name — имя проекта: так зовётся верхняя цель. */
export function yardOf({ goals, cells, cases, asks }: Page, name: string): Yard {
  const all = goals.map((g): Goal => ({ ...g, ...(g.up ? {} : { title: name }), kids: [], own: cases.filter((c) => c.tag === g.tag), far: cases.filter((c) => c.also?.includes(g.tag)), cells: cells.filter((c) => c.tag === g.tag), holds: cells.filter((c) => c.from === g.tag) })), of = new Map(all.map((g) => [g.tag, g]));
  for (const g of all) if (g.up) { g.over = of.get(g.up); g.over?.kids.push(g); }
  // ближайший по сроку вопрос — первым: до его часа ответ ещё что-то меняет
  return { top: all.find((g) => !g.up)!, goals: all, of, asks: [...asks].sort((a, b) => (a.till ?? Infinity) - (b.till ?? Infinity) || a.since - b.since) };
}
/** Цель и всё под ней. */
export const branch = (g: Goal): Goal[] => [g, ...g.kids.flatMap(branch)];
/** Цели над этой, от верхней. */
export const pathOf = (g: Goal): Goal[] => (g.over ? [...pathOf(g.over), g.over] : []);
/** Ветка ведущей: её цель и всё под ней, до следующей ведущей. */
export const led = (g: Goal): Goal[] => [g, ...g.kids.filter((k) => !k.lead).flatMap(led)];
/** Кто отвечает за цель: своя ведущая, а нет её — ближайшая сверху. */
export const leadOf = (g: Goal): Goal | undefined => (g.lead ? g : g.over && leadOf(g.over));
/** Дела, которые сейчас в чьих-то руках, — у цели со всем, что под ней. */
export const handsIn = (g: Goal): YardRow[] => branch(g).flatMap((x) => x.own.filter((c) => c.state === "go"));
/** Столько рук видно поштучно; больше — один знак и число: в строке цели и у места на карте. */
export const HANDS = 4;
/** Которая она в очереди за рукой среди целей: сколько у цели впереди дел и чисел, человеку не важно. */
export const nthOf = ({ goals }: Yard, g: Goal): number => goals.filter((x) => x.queue !== undefined && x.queue < (g.queue ?? Infinity)).length + 1;
/** Скольких целей держит место: чьи числа о нём сейчас красные. */
export const holding = (g: Goal): number => new Set(g.holds.flatMap((c) => (c.out ? c.tag : []))).size;
export const heldWord = (n: number): string => `держит ${n} ${n % 10 === 1 && n % 100 !== 11 ? "цель" : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? "цели" : "целей"}`;

/* ===== Число словами ===== */

const ru = (v: number) => v.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
/** Значение рядом с целью и сама цель: «61 % → 80 %», «3 → 0 падений в час» — единица длиннее знака стоит раз, у цели; «не больше» и «не меньше» видно по самому числу. */
export const nearWord = (value: number, goal: string): string => { const { unit } = goalOf(goal), word = valueWord({ value, goal }); return unit && unit !== "%" ? word.slice(0, -unit.length - 1) : word; };
export const goalWord = (goal: string): string => { const { at, unit } = goalOf(goal); return [ru(at), unit].filter(Boolean).join(" "); };
/** Число цели словами: у одинаковых — сколько из них в цели. */
export const numberWord = (g: Pick<YardGoal, "value" | "goal" | "parts">): { now: string; to: string } | undefined =>
  (g.value === undefined || !g.goal ? undefined : g.parts ? { now: ru(g.value), to: `из ${g.parts.length}` } : { now: nearWord(g.value, g.goal), to: `→ ${goalWord(g.goal)}` });
/** Какую часть дороги до цели прошли, 0…1: сколько есть от того, сколько надо, а где надо меньше — наоборот. Цель «ноль» части не имеет: взята или нет. */
export function share(value: number, goal: string): number | undefined {
  const { at } = goalOf(goal);
  if (inGoal(value, goal)) return 1;
  const part = value < at ? value / at : at / value;
  return at === 0 || !Number.isFinite(part) ? undefined : Math.min(1, Math.max(0, part));
}

/** Дело — человеку: сперва то, что ждёт его или встало, дальше в работе, ожидание ответа, очередь, присмотр, готовое. */
export const RANK: Record<YardRow["state"], number> = { you: 0, stuck: 1, go: 2, wait: 3, next: 4, watch: 5, over: 6 };
const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** Что сказать о цели, когда ведущая о ней молчит: на паузе, в очереди, чем заняты, за чем стоит. */
export function wordsOf(y: Yard, g: Goal): string {
  if (g.state === "paused") return "На паузе";
  const hot = branch(g).flatMap((x) => x.own).filter((c) => c.state !== "over" && c.state !== "watch").sort((a, b) => RANK[a.state] - RANK[b.state] || b.moved - a.moved)[0];
  if (g.state === "won") return "В цели";
  if (g.state === "idle") return "Вне цели, а дел нет";
  if (g.state === "waits") return `Ждёт рук: ${nthOf(y, g)}-я в очереди`;
  return hot ? (hot.state === "go" ? hot.title : hot.state === "you" ? capital(hot.step) : `${hot.title}: ${hot.step}`) : holding(g) ? `Место, которое ${heldWord(holding(g))}` : "";
}

/* ===== Проект одной строкой ===== */

const WORD: Partial<Record<YardGoal["state"], Verdict>> = { won: { word: "цель взята", tone: "ok" }, paused: { word: "на паузе", tone: "stop" }, go: { word: "в работе", tone: "ok" }, stands: { word: "стоит", tone: "stop" }, idle: { word: "дел нет", tone: "stop" }, waits: { word: "стоит", tone: "stop" } };
/** Проект на Верфи строкой списка: идёт, пока кто-то работает; иначе — что с верхней целью. Дел и чисел у него нет — ничего. */
export function briefOf({ goals = [], mine = [] }: OutputOf<typeof yardGet>, going: boolean): Brief | undefined {
  const top = goals[0], word = going ? { word: "идёт", tone: "go" as const } : top && WORD[top.state];
  return word && (goals.length > 1 || top?.cases || top?.day || top?.number || mine.length) ? { word, done: top?.day ?? 0, asks: mine } : undefined;
}

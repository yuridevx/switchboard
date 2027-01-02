// Слова целей у мест карты: своё число, «держит 5 целей», рука. Стоят в строке под подписью, которую автор листа отвёл под живое, — карте это не стоит ничего; ставит их скрипт
// листа (sheet.js), складывает страница. Цвет — у того, что чинят или что встало; ждущее своей очереди серое: вне цели всегда половина чисел, и красить её всю — не сказать ничего.
// Выбрали цель — остальная карта гаснет, а у зажжённых мест видно, что её держит; выбрали место, которым пользуются все, — кого держит оно.
import type { YardCell } from "@sb/protocol";
import { areaOf, stepsOf } from "../../lib/map.ts";
import { valueWord } from "../shop/Spark.tsx";
import { branch, type Goal, goalWord, HANDS, handsIn, heldWord, holding, nearWord, numberWord, type Yard } from "./model.ts";

type Tint = "blue" | "amber" | "go" | "muted";
type Bit = { text: string; tint?: Tint; bold?: true; /** рука: рисуется кружком */ dot?: true };
/** Слово у места: tag — чья это цель; glow — место зажжено этой краской, lit — не гаснет вместе с остальной картой. */
export type Mark = { bits: Bit[]; say: string; tag: string; glow?: Tint; lit?: true };

const TINT: Record<Goal["state"], Tint> = { go: "blue", stands: "amber", idle: "amber", won: "go", paused: "muted", waits: "muted", blank: "muted" };
const bold = (text: string, tint: Tint): Bit => ({ text, tint, bold: true }), soft = (text: string): Bit => ({ text, tint: "muted" });
/** Показать на карте есть что: цель держат числа других мест, или её место держит других. */
export const onMap = (g: Goal): boolean => branch(g).some((x) => x.cells.some((c) => c.place)) || g.holds.length > 0;

/** Адрес места на листе и лист, на котором он стоит: место — на листе выше, запись — на листе своего места, лист записи — на ней самой. */
export function seatOf(place: string, top: string): { leaf: string; addr: string } {
  const steps = stepsOf(place), last = steps.at(-1)!, at = steps[0] === top ? "" : steps[0];
  if (steps.length === 1) { const up = last.slice(0, Math.max(0, last.lastIndexOf("/"))); return { leaf: up === top ? "" : up, addr: `at/${last}` }; }
  return { leaf: [at, ...steps.slice(1, -1)].join(""), addr: last[0] === "~" ? `#${last.slice(1)}` : `page/${last.slice(1)}` };
}
function goalBits(g: Goal): Bit[] {
  const n = numberWord(g), held = holding(g);
  if (n) return g.state === "won" ? [bold(`✓ ${g.parts ? `${n.now} ${n.to}` : valueWord({ value: g.value, goal: g.goal! })}`, "go")] : [bold(n.now, TINT[g.state]), soft(n.to)];
  return held ? [bold(heldWord(held), TINT[g.state])] : [];
}
const dots = (n: number): Bit[] => (n > HANDS ? [{ text: "●", tint: "blue", dot: true }, { text: String(n), tint: "blue" }] : Array.from({ length: n }, (): Bit => ({ text: "●", tint: "blue", dot: true })));
const say = (g: Goal): string => { const n = numberWord(g); return `${g.title}: ${n ? `${n.now} ${n.to}` : heldWord(holding(g))}`; };
const cellWord = (c: YardCell): string => (c.value === undefined ? "?" : valueWord(c));

/** Слова открытого листа; chain — его путь, пусто — вся карта. Адрес места один на все листы, а у листа записи («#лист») — только на ней самой: чужой не назван. */
export function marksOf({ goals }: Yard, top: string, chain: string): Record<string, Mark> {
  return Object.fromEntries(goals.flatMap((g): Array<[string, Mark]> => {
    if (!g.place || g.place === top) return [];
    const { leaf, addr } = seatOf(g.place, top), bits = [...goalBits(g), ...dots(handsIn(g).length)];
    return bits.length && (addr[0] !== "#" || leaf === chain) ? [[addr, { bits, say: say(g), tag: g.tag }]] : [];
  }));
}
/** Выбрана цель: её место и то, что её держит, — или те, кого держит её место. Слова — у областей общей карты. */
export function marksBy({ of, goals }: Yard, top: string, by: Goal): Record<string, Mark> {
  const area = (place?: string) => place && areaOf(stepsOf(place)[0], top), out: Record<string, Mark> = {}, mine = area(by.place), own = goalBits(by);
  if (mine) out[`at/${mine}`] = { bits: [...(by.place !== mine ? [{ text: by.title, bold: true as const }] : []), ...own], say: say(by), tag: by.tag, glow: by.state === "won" ? "go" : "blue" };
  // держит других — видно кого; иначе — чем держится она сама со всем, что под ней
  const out_ = !!by.holds.length && !by.number, cells = out_ ? by.holds : branch(by).flatMap((g) => g.cells), groups = new Map<string, YardCell[]>();
  for (const c of cells) { const at = area(out_ ? of.get(c.tag)?.place : c.place); if (at && at !== mine) groups.set(at, [...(groups.get(at) ?? []), c]); }
  const whose = (c: YardCell): Bit[] => (c.tag === by.tag ? [] : [{ text: of.get(c.tag)?.title ?? c.tag }]);
  for (const [at, here] of groups) {
    const red = here.filter((c) => c.out), [first] = red, tags = new Set(red.map((c) => c.tag)).size;
    const bits = !first ? [bold("✓", "go")] : red.length === 1 ? [...whose(first), bold(nearWord(first.value!, first.goal), "amber"), soft(`→ ${goalWord(first.goal)}`)] : tags > 1 && !out_ ? [bold(heldWord(tags), "amber")] : [bold(cellWord(first), "amber"), soft(`и ещё ${red.length - 1}`)];
    // нажали — о том, кто здесь стоит: цель этого места, а держат её — та, чьё число
    const seat = out_ ? of.get((first ?? here[0]).tag) : goals.find((g) => g.place === (first ?? here[0]).place);
    out[`at/${at}`] = { bits, say: (red.length ? red : here).map((c) => `${of.get(c.tag)?.title ?? c.tag}: ${c.title} ${cellWord(c)}, нужно ${c.goal}`).join("; "), tag: seat?.tag ?? (first ?? here[0]).tag, ...(red.length ? { glow: "amber" as const } : { lit: true as const }) };
  }
  return out;
}

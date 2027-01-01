// Число книги: значение и цель словами, знак «в цели или нет» и как оно менялось.
import { type BookNumber, goalOf, termMs } from "@sb/protocol";

export const valueWord = ({ value, goal }: Pick<BookNumber, "value" | "goal">, v = value!) => { const { at, unit } = goalOf(goal); return [/* сотые доли при цели в единицах */ v > 0 && v < 0.1 && v * 10 <= at ? "почти 0" : v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }), unit].filter(Boolean).join(" "); };
/** В цели число или нет — знаком, а не одним цветом. */
export const Sign = ({ n }: { n: BookNumber }) => (n.value === undefined ? null : <i className="sign">{n.out ? "✕" : "✓"}</i>);
/** Мера молчит: не ответила или снимок старше двух сроков. Такое число ни в цели, ни вне её — оно прошлое. */
export const quiet = (n: BookNumber, now: number) => !!n.silent || (n.at !== undefined && now - n.at > 2 * termMs(n.every));
/** Цель рядом со значением: единица у них одна, она стоит у значения. */
export const goalWord = (n: BookNumber) => { const { sign, at } = goalOf(n.goal); return `${sign} ${at.toLocaleString("ru-RU")}`; };
export type Points = Record<string, Array<[number, number]>>;
/** Как число менялось; пунктир — цель. Истории нет — место пустое. */
export function Spark({ n, points, w = 288, h = 46 }: { n: BookNumber; points: Points; w?: number; h?: number }) {
  const p = points[n.name] ?? []; if (p.length < 2) return <span className="spark" />;
  const goal = goalOf(n.goal).at, vs = [...p.map((x) => x[1]), goal], lo = Math.min(...vs), hi = Math.max(...vs), t0 = p[0][0], t1 = p.at(-1)![0];
  const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * (w - 6) + 1, Y = (v: number) => h - 4 - ((v - lo) / Math.max(1e-9, hi - lo)) * (h - 8);
  return (
    <svg className={`spark${n.out ? " out" : ""}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`${n.title}: было ${valueWord(n, p[0][1])}, сейчас ${valueWord(n)}`}>
      <line x1={0} x2={w} y1={Y(goal)} y2={Y(goal)} className="goal" />
      <path d={p.map(([t, v], i) => `${i ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join("")} />
    </svg>
  );
}

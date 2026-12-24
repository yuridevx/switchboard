// Где на поле стоят области и как между ними идут стрелки: рисунок, под ним подпись — имя и знаки. Размер подписи считается, а не меряется: место держится одним и тем же до прихода шрифтов.
import { H, W } from "./scene.ts";

/** Места поля — доли его ширины и высоты: где область по счёту словаря, там она и стоит всегда; первая — посередине и крупнее, новая берёт следующее место, и прежние не
 *  сдвигаются. Ряды не ровные: по ровной сетке место не запоминают. Места кончились — поле растёт вниз рядами, и его возят. */
const WIDE: Array<[number, number]> = [[50, 47], [13, 15], [36, 13], [64, 14], [87, 17], [11, 48], [88, 50], [14, 80], [37, 82], [63, 81], [86, 83], [31, 42], [70, 43]];
const SLIM: Array<[number, number]> = [[50, 41], [18, 13], [50, 11], [82, 14], [16, 39], [84, 42], [17, 65], [50, 67], [83, 66], [32, 89], [69, 90]];
const slot = (i: number, wide: boolean): [number, number] => { const own = wide ? WIDE : SLIM, cols = wide ? [14, 37, 63, 86] : [50, 18, 82], n = i - own.length; return own[i] ?? [cols[n % cols.length], 113 + 29 * Math.floor(n / cols.length)]; };
/** Ширина рисунка издали — доля поля. */
const PIC = { wide: 14.5, slim: 23, first: 1.32 };
/** Подпись, как её ставит .star-say: ширина строки, высота строки имени, ширина буквы, просвет между именем и знаками. Полоса знаков — на четыре: столько их у главной области. */
const SAY = { wide: { max: 190, line: 18, char: 8.5, gap: 3 }, slim: { max: 116, line: 15, char: 7.2, gap: 1 } }, UNDER = 3, SIGNS = { w: 112, h: 18 };

export type Spot<P = unknown> = { p: P; x: number; y: number; /** рисунок */ w: number; h: number; /** подпись под ним */ say: { w: number; h: number } };
const sayOf = (title: string, wide: boolean) => { const s = SAY[wide ? "wide" : "slim"], len = title.length * s.char, rows = title.includes(" ") ? Math.ceil(len / s.max) : 1; return { w: Math.max(SIGNS.w, Math.min(s.max, rows > 1 ? (len / rows) * 1.2 : len)), h: UNDER + rows * s.line + s.gap + SIGNS.h }; };
export function spotsOf<P extends { title: string }>(places: P[], size: { w: number; h: number }, wide: boolean): Array<Spot<P>> {
  // на узком ряды делят высоту, которая остаётся без рисунка сверху и подписи в две строки снизу: последний ряд виден со знаками и под полосой
  const pic = Math.min((size.w * (wide ? PIC.wide : PIC.slim)) / 100, size.h * 0.24), half = (pic * H) / W / 2, top = half + 8, foot = half + UNDER + 2 * SAY.slim.line + SAY.slim.gap + SIGNS.h + 4, ys = SLIM.map(([, y]) => y), lo = Math.min(...ys), hi = Math.max(...ys);
  return places.map((p, i) => { const [x, y] = slot(i, wide), w = pic * (i ? 1 : PIC.first); return { p, x: (x * size.w) / 100, y: wide ? (y * size.h) / 100 - 14 : top + ((y - lo) / (hi - lo)) * (size.h - top - foot), w, h: (w * H) / W, say: sayOf(p.title, wide) }; });
}

/** Высота поля: до знаков последнего ряда, но не меньше окна. */
export const groundOf = (spots: Spot[], h: number) => Math.max(h, ...spots.map((s) => s.y + s.h / 2 + s.say.h + 4));

/** Точка на рисунке или на подписи; gap — просвет вокруг. */
const inside = (s: Spot, x: number, y: number, gap: number) => Math.hypot((x - s.x) / (s.w * 0.54 + gap), (y - s.y) / (s.h * 0.56 + gap)) < 1 || (Math.abs(x - s.x) < s.say.w / 2 + gap && y > s.y && y < s.y + s.h / 2 + s.say.h + gap);
/** Дуга между серединами областей, чуть выгнута: точка доли t — at(t, t), опора куска от s до t — at(s, t). */
const bend = (a: Spot, b: Spot) => { const bow = 0.06, cx = (a.x + b.x) / 2 - (b.y - a.y) * bow, cy = (a.y + b.y) / 2 + (b.x - a.x) * bow; return (s: number, t: number) => [a.x * (1 - s) * (1 - t) + cx * (s + t - 2 * s * t) + b.x * s * t, a.y * (1 - s) * (1 - t) + cy * (s + t - 2 * s * t) + b.y * s * t] as const; };
const STEPS = Array.from({ length: 101 }, (_, i) => i / 100);
/** Идёт ли путь по чужому рисунку или подписи. */
export const through = (a: Spot, b: Spot, all: Spot[]) => all.some((s) => s !== a && s !== b && STEPS.some((t) => inside(s, ...bend(a, b)(t, t), 0)));
/** Путь от края до края рисунка вместе с подписью; между ними нет места — пути нет. */
export function arc(a: Spot, b: Spot): string {
  const at = bend(a, b), from = (STEPS.findLast((t) => inside(a, ...at(t, t), 0)) ?? 0) + 0.01, to = STEPS.find((t) => inside(b, ...at(t, t), 6)) ?? 1, say = (s: number, t: number) => at(s, t).map((n) => n.toFixed(1)).join(" ");
  return from < to ? `M${say(from, from)}Q${say(from, to)} ${say(to, to)}` : "";
}

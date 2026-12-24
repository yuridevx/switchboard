import { expect, it } from "vitest";
import { arc, spotsOf } from "./spots.ts";

const NAMES = ["Сессии", "Работа проекта", "Страница и телефон", "Наблюдение и история", "Связь сессий и людей", "Выкладка и проверки", "Файлы и сайты", "Флот и машины", "Документы и память", "Ресурсы и аккаунты"].map((title) => ({ title }));
/** Точки пути вместе с остриём. */
const points = (d: string) => { const [x0, y0, x1, y1, x2, y2] = d.match(/-?[\d.]+/g)!.map(Number); return Array.from({ length: 41 }, (_, i) => { const t = i / 40, u = 1 - t; return [u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2]; }); };
// чьё: владелец смотрит карту с телефона (w1474); 624 — поле на 390×844, 572 — под полосой «Уведомления выключены»
it.each([624, 572])("телефон, поле высотой %i: знаки каждой области на поле, стрелка не заходит на подпись", (h) => {
  const spots = spotsOf(NAMES, { w: 390, h }, false), under = (s: (typeof spots)[number]) => s.y + s.h / 2 + s.say.h;
  for (const s of spots) { expect(s.y - s.h / 2).toBeGreaterThanOrEqual(0); expect(under(s)).toBeLessThanOrEqual(h); }
  const [hub, ...rest] = spots;
  for (const [a, b] of rest.flatMap((s) => [[s, hub], [hub, s]])) {
    const d = arc(a, b);
    expect(d, `${a.p.title} → ${b.p.title}`).not.toBe("");
    for (const [x, y] of points(d)) for (const s of [a, b]) expect(Math.abs(x - s.x) < s.say.w / 2 - 1 && y > s.y + s.h / 2 && y < under(s) - 1, `${a.p.title} → ${b.p.title} на «${s.p.title}»`).toBe(false);
  }
});

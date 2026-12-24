import { expect, it } from "vitest";
import { arc, groundOf, spotsOf, through } from "./spots.ts";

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
// чьё: vizmem-lead (w1477, w1479) — двенадцатая область poe2-act легла на вторую, потом задела её знаки там, где поле ниже
it.each([[true, 875, 746], [true, 1040, 640], [true, 1280, 760], [true, 1920, 1000], [false, 390, 624], [false, 390, 572]])("шестнадцать областей, широкий экран %s, поле %i×%i: ни рисунки, ни подписи не перекрываются", (wide, w, h) => {
  const spots = spotsOf([...NAMES, ...["Книга ударов", "Проверка и выпуск", "Карты и испытания", "Вещи и золото", "Бой: уйти и бить", "Рост героя"].map((title) => ({ title }))], { w, h }, wide);
  const boxes = spots.flatMap((s) => [{ s, x: s.x - s.w / 2, y: s.y - s.h / 2, w: s.w, h: s.h }, { s, x: s.x - s.say.w / 2, y: s.y + s.h / 2, w: s.say.w, h: s.say.h }]), over = boxes.flatMap((a, i) => boxes.slice(i + 1).flatMap((b) => (a.s !== b.s && a.x + a.w > b.x && b.x + b.w > a.x && a.y + a.h > b.y && b.y + b.h > a.y ? [`${a.s.p.title} — ${b.s.p.title}`] : [])));
  expect(over).toEqual([]);
  expect(groundOf(spots.slice(0, 11), h)).toBe(h); // одиннадцать видны без движения
});
it("путь по чужой подписи главным не бывает", () => {
  const spots = spotsOf(Array.from({ length: 12 }, () => ({ title: "Проверка и выпуск" })), { w: 875, h: 746 }, true);
  expect([through(spots[0], spots[5], spots), through(spots[0], spots[5], spots.slice(0, 11))]).toEqual([true, false]); // двенадцатая стоит между первой и шестой
});

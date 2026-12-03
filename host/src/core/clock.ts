// Часы ядра: время журнала, все пределы и такты. На стенде их двигает тест.
/** clearTimeout снимает и таймер, и такт. */
export type Clock = { now(): number; setTimeout(fn: () => void, ms: number): unknown; setInterval(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void };

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

/** Ожидание со значением вместо отказа: обещание или late() за предел ms. Предел с отказом — within договора
 *  с часами ядра. Саму работу не прерывает: что прервать, знает вызывающий. */
export function waitOr<T>(clock: Clock, p: Promise<T>, ms: number, late: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = clock.setTimeout(() => resolve(late()), ms);
    p.then(resolve, reject).finally(() => clock.clearTimeout(timer));
  });
}

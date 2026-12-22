// Часы теста страницы: таймеры и Date каждого теста — поддельные часы vitest. Время идёт, только когда его двигает тест
// (vi.advanceTimersByTime…) или ожидание testing-library: её waitFor и findBy при поддельных часах сами двигают время шагами по 50 мс.
// Мок флота создаётся внутри теста — его ответ через 90 мс и такт живых сессий идут по этим же часам.
import { afterEach, beforeEach, vi } from "vitest";

// testing-library узнаёт поддельные часы по глобальному jest и setTimeout.clock (так она устроена) и двигает их через jest.advanceTimersByTime
(globalThis as { jest?: unknown }).jest = { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) };

beforeEach(() => void vi.useFakeTimers());
// Тест вышел за предел, а его waitFor ещё крутится: предел ожидания лежал в часах этого теста и уже не наступит. Конец он узнаёт сам — по
// настоящим часам, но только если его шаг попал между тестами: этот оборот цикла событий и даёт ему шаг. Без него ожидание крутилось на
// часах следующих тестов до конца файла и держало процесс
afterEach(async () => {
  vi.useRealTimers();
  await new Promise((r) => setImmediate(r));
});

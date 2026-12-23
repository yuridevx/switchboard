// Поиск по списку сессий: одно правило для страницы (экран «Работа») и объекта флота (fleet.list).

/** Правило слов: какие слова запроса есть в тексте, без регистра. Одно на поиск сессий и на похожие тикеты мастерской. */
export function wordsIn(text: string, q: string): string[] {
  const hay = text.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter((w) => w && hay.includes(w));
}
/** Правило поиска: каждое слово запроса есть в тексте; пустой запрос подходит всему. */
export const hasWords = (text: string, q: string): boolean => wordsIn(text, q).length === q.split(/\s+/).filter(Boolean).length;

/** Поиск по списку сессий: слова запроса — в названии или в позывном. */
export const found = (s: { title?: string; callsign: string }, q: string): boolean => hasWords(`${s.title ?? ""} ${s.callsign}`, q);

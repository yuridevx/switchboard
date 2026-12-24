// Имя сессии и поиск словами человека: одно правило слов для обеих страниц, объекта флота (fleet.list), досок и записей памяти.

/** Падежное окончание русского слова; основа не короче четырёх букв, у короткого слова — трёх. */
const ENDING = /^(?:(.{4,}?)[аеёиоуыюяйь]{1,2}(?:[мх]и?|в|го|му)?|(.{3})[аеёиоуыюяйь])$/;
/** Слова запроса шаблонами: слово узнаётся с начала слова текста и без окончания — «письмом» находит «письмо», число — и после буквы: «1286» — «w1286»; «е» и «ё» — одна буква.
 *  Предлог — одна-две русские буквы — рядом с другими словами не ищется. */
export function signsOf(q: string): RegExp[] {
  const all = [...new Set(q.toLowerCase().match(/[\p{L}\p{N}]+/gu))], said = all.filter((w) => !/^[а-яё]{1,2}$/.test(w));
  return (said.length ? said : all).map((w) => new RegExp(`(?<!${/^\d/.test(w) ? "\\p{N}" : "[\\p{L}\\p{N}]"})${w.replace(ENDING, "$1$2").replace(/[её]/g, "[её]")}`, "iu"));
}
/** Правило поиска: каждое слово запроса есть в тексте; пустой запрос подходит всему. */
export const hasWords = (text: string, q: string): boolean => signsOf(q).every((sign) => sign.test(text));

/** Имя сессии для людей: заголовок строки — его называет машина, — а нет его, имя из позывного. */
export const nameOfRow = (s: { title?: string; spec: { name: string } }): string => s.title ?? s.spec.name;

/** Поиск по списку сессий: слова запроса — в названии или в позывном. */
export const found = (s: { title?: string; callsign: string }, q: string): boolean => hasWords(`${s.title ?? ""} ${s.callsign}`, q);

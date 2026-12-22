// Семейство и версия модели, поиск модели словами, кто пишет память. Правило одно — у служб, машины и страницы; каталога оно не знает.


/** Предложение списка моделей: провайдер и модель каталога. */
export type Offer = { key: string; model: string; name?: string };

/** Слова имени модели: без пометки окна ([1m]), строчными, по разделителям. */
const modelTokens = (model: string): string[] => model.replace(/\[1m\]$/, "").toLowerCase().split(/[^a-z0-9а-яё]+/).filter(Boolean);
const isNumber = (t: string) => /^\d+$/.test(t);
/** Группа из восьми цифр в имени — дата выпуска, а не версия: claude-opus-4-5-20251101 — это Opus 4.5. */
const isDate = (t: string) => /^\d{8}$/.test(t);
/** Семейство модели — её имя без чисел версии: «claude-opus-5-5» → «claude-opus», «gpt-6.3-astra» → «gpt-astra», «gemini-4-neon-high» →
 *  «gemini-neon-high». Таблицы семейств нет: новое семейство работает без правки кода. Правило одно на флот — его спрашивают список
 *  пишущих память, модель роли, значок страницы и «/model». */
export const modelFamily = (model: string): string => modelTokens(model).filter((t) => !isNumber(t)).join("-");
/** Версия модели — числа её имени группами слева направо; дата версией не считается. */
export const modelVersion = (model: string): number[] => modelTokens(model).filter((t) => isNumber(t) && !isDate(t)).map(Number);
/** Подходит ли модель словам семейства: каждое слово есть в её имени целым словом. Версия не важна: словам «gpt astra» подходят
 *  gpt-6.3-astra и gpt-7-astra; слову «sol» не подходит «solar». */
export function modelFits(words: string, model: string): boolean {
  const have = new Set(modelTokens(model)), want = modelTokens(words);
  return want.length > 0 && want.every((w) => have.has(w));
}
/** Кто пишет память проекта, когда его определение списка не называет: строка — слова семейства, версия не важна (слово пользователя
 *  16 дек. 2026: «Для всех передовых моделей память разрешена», «сол тоже», «только не гемини а конкретно неон»). Список флота один — здесь:
 *  он же — значение поля writers определения мастерской и словаря проекта по умолчанию. */
export const MEMORY_WRITERS = ["fable", "opus", "gpt astra", "gpt sol", "neon"];
/** Пишет ли модель память: подходит хоть одной строке списка. Сравнивается только имя модели, без имени провайдера: Sonnet на аккаунте
 *  Gemini строке «neon» не подходит. Списка нет — список флота. Модели нет — не пишет. */
export const writesMemory = (writers: string[] | undefined, model: string | undefined): boolean => !!model && (writers ?? MEMORY_WRITERS).some((w) => modelFits(w, model));
const newer = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? -1) !== (b[i] ?? -1)) return (a[i] ?? -1) - (b[i] ?? -1);
  return 0;
};
/** Из найденных моделей — последняя версия семейства. Найдены модели нескольких семейств: семейство, чьи слова есть у каждого из остальных
 *  («gpt-astra» при «gpt-astra-mini», «claude-opus» при «claude-opus-high»), выигрывает; такого нет — найденное как есть: слова подошли
 *  разным семействам, выбирать за человека нельзя. Одна и та же последняя версия у двух провайдеров — обе. */
export function latestModels<T extends Offer>(found: T[]): T[] {
  if (found.length < 2) return found;
  const families = [...new Set(found.map((o) => modelFamily(o.model)))];
  const words = (f: string) => new Set(f.split("-"));
  const top = families.find((f) => families.every((g) => [...words(f)].every((w) => words(g).has(w))));
  if (!top) return found;
  const mine = found.filter((o) => modelFamily(o.model) === top);
  const last = mine.reduce((a, b) => (newer(modelVersion(b.model), modelVersion(a.model)) > 0 ? b : a));
  return mine.filter((o) => newer(modelVersion(o.model), modelVersion(last.model)) === 0);
}
/** Одно правило «слова → модели»: его зовут и поиск списка на странице, и машина для «/model слова» из сообщения.
 *  Слово — часть имени модели, её семейства или провайдера; подходят модели, где нашлись все слова. Точное имя модели выигрывает у остальных. */
export function findModels<T extends Offer>(words: string, offers: T[]): T[] {
  const flat = (t: string) => t.toLowerCase().replace(/[._]/g, "-");
  const parts = flat(words).split(/\s+/).filter(Boolean);
  if (!parts.length) return offers;
  const exact = offers.filter((o) => flat(o.model) === parts.join(" "));
  if (exact.length) return exact;
  return offers.filter((o) => {
    const hay = flat([o.key, o.model, o.name ?? ""].join(" "));
    return parts.every((p) => hay.includes(p));
  });
}
/** Модели, которые человек назвал словами «/model»: из найденного — где каждое слово есть в имени целиком («sol» — не «solar»), нет таких — всё
 *  найденное; из них — последняя версия семейства. */
export function namedModels<T extends Offer>(words: string, offers: T[]): T[] {
  const found = findModels(words, offers), whole = found.filter((o) => modelFits(words, `${o.key} ${o.model} ${o.name ?? ""}`));
  return latestModels(whole.length ? whole : found);
}
// Неймспейсы и поиск по списку сессий: одно правило для страницы (экран «Работа») и объекта флота (fleet.list).

/** Неймспейс — папка списка: имя сессии пишется словами через дефис, и каждое слово — уровень папок (poe2-judge-boss-neon лежит в judge / boss).
 *  Папку собирает слово, которое на своём уровне стоит у двух и больше строк; одиночки остаются строками своей папки. Папки вложены на любую глубину.
 *  Начало, общее всем именам списка, пропускается: в проекте, где все позывные начинаются с его имени, папки идут со следующего слова.
 *  Папка, в которой лежит одна подпапка и ни одной своей строки, сливается с ней в одну с составным именем. Своей записи у неймспейса нет: он читается из позывного. */
export type Space<T> = { /** имя папки — слово позывного */ space: string; /** начало имён её сессий */ prefix: string; spaces: Space<T>[]; /** строки самой папки, мимо подпапок */ items: T[] };
export function spacesOf<T>(items: T[], call: (x: T) => string): { /** общее начало имён, которое пропущено */ head: string; spaces: Space<T>[]; rest: T[] } {
  const words = new Map(items.map((x) => [x, call(x).slice(0, call(x).indexOf("@")).split("-")]));
  let d = 0;
  while (items.length > 1 && items.every((x) => words.get(x)!.length > d + 1 && words.get(x)![d] === words.get(items[0]!)![d])) d++;
  const head = d ? words.get(items[0]!)!.slice(0, d).join("-") + "-" : "";
  const fold = (list: T[], at: number, before: string): { spaces: Space<T>[]; rest: T[] } => {
    const by = new Map<string, T[]>();
    for (const x of list) {
      const w = words.get(x)![at];
      if (w !== undefined) (by.get(w) ?? (by.set(w, []), by.get(w)!)).push(x);
    }
    const spaces: Space<T>[] = [], inside = new Set<T>();
    for (const [w, group] of by) {
      if (group.length < 2) continue;
      group.forEach((x) => inside.add(x));
      let space = w, prefix = before + w, inner = fold(group, at + 1, prefix + "-");
      while (!inner.rest.length && inner.spaces.length === 1) {
        const only = inner.spaces[0]!;
        space += "-" + only.space, prefix = only.prefix, inner = { spaces: only.spaces, rest: only.items };
      }
      spaces.push({ space, prefix, spaces: inner.spaces, items: inner.rest });
    }
    return { spaces: spaces.sort((x, y) => x.space.localeCompare(y.space)), rest: list.filter((x) => !inside.has(x)) };
  };
  return { head, ...fold(items, d, head) };
}

/** Все строки папки: свои и вложенных папок. */
export const spaceItems = <T>(sp: Space<T>): T[] => [...sp.spaces.flatMap(spaceItems), ...sp.items];

/** Правило слов: какие слова запроса есть в тексте, без регистра. Одно на поиск сессий и на похожие тикеты мастерской. */
export function wordsIn(text: string, q: string): string[] {
  const hay = text.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter((w) => w && hay.includes(w));
}
/** Правило поиска: каждое слово запроса есть в тексте; пустой запрос подходит всему. */
export const hasWords = (text: string, q: string): boolean => wordsIn(text, q).length === q.split(/\s+/).filter(Boolean).length;

/** Поиск по списку сессий: слова запроса — в названии или в позывном. */
export const found = (s: { title?: string; callsign: string }, q: string): boolean => hasWords(`${s.title ?? ""} ${s.callsign}`, q);

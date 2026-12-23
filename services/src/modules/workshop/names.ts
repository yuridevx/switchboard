// Что названо в тикете: файлы кода и записи проекта — именами, как они стоят в его тексте. К какому месту проекта это ложится, служба не знает:
// карту считает страница по записям памяти.
import type { Db } from "../../records.ts";

/** Имя: запись (page/имя), путь файла с расширением либо одно имя файла кода. Адрес сайта и путь на диске — не имя файла проекта. */
const NAME = /(?<![\w/.:~@-])(?:page\/[\w-]+|(?:[\w.-]+\/)+[\w.-]*\w\.[a-z]\w{0,4}|[\w-][\w.-]*\.(?:[cm]?[jt]sx?|css|html|go|rs|py|sql))(?![\w/-])/g;
/** Имена текста, каждое один раз, по порядку. */
export const namesIn = (text: string): string[] => [...new Set(text.match(NAME))];

/** Разобранное — под меткой правки тикета (tickets.rev): у каждой правки она своя, поэтому устареть ему нечем. Память экземпляра, а не запись: текст
 *  всех тикетов доски — до двух мегабайт на чтение, а меняется у одного-двух. Прежние метки не нужны никому: набралось много — список с начала. */
const known = new Map<string, string[]>(), KNOWN_MAX = 10_000;

/** Что названо в тикетах ns: в заголовке, сути, условии, хронологии, части для машин и ссылках. Ничего не названо — тикета в ответе нет. */
export async function namesOf(d: Db, ns: number[]): Promise<Map<number, string[]>> {
  const revs = await d.all<{ n: number; rev: string }>("SELECT n, rev FROM tickets WHERE n IN (SELECT value FROM json_each(?))", JSON.stringify(ns));
  const rev = new Map(revs.map((r) => [r.n, r.rev])), fresh = revs.filter((r) => !known.has(r.rev)).map((r) => r.n);
  // метка и текст — одним чтением: тикет, поправленный между запросами, встаёт под своей новой
  const texts = !fresh.length ? [] : await d.all<{ n: number; rev: string; text: string }>(
    `SELECT t.n, t.rev, concat_ws(char(10), t.title, t.gist, t.ready, (SELECT group_concat(text, char(10)) FROM lines WHERE n = t.n), t.machine, t.links) AS text
      FROM tickets t WHERE t.n IN (SELECT value FROM json_each(?))`, JSON.stringify(fresh));
  if (known.size > KNOWN_MAX) known.clear();
  for (const t of texts) (rev.set(t.n, t.rev), known.set(t.rev, namesIn(t.text)));
  return new Map([...rev].flatMap(([n, r]) => { const names = known.get(r) ?? []; return names.length ? [[n, names] as const] : []; }));
}

// Что о работе считают одинаково, какой бы ни была её модель: похожая открытая, замечания к словам для людей, кольцо ожиданий.
import { LINE_MAX, SERVICE } from "@memory/core";
import { type Note, WS_GIST_LINES, WS_TITLE_MAX } from "@sb/protocol";

/** Значимые слова текста: от четырёх знаков, без повторов — предлоги и союзы сходства не дают. */
const keyWords = (text: string): string[] => [...new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [])];
/** Сколько похожих называет ответ на пост. */
const SIMILAR_MAX = 5;

/** Похожая открытая работа: слова заголовка одного стоят в заголовке и сути другого — не меньше двух и не меньше половины, в любую
 *  сторону. Слово сверяется буква в букву: без окончаний лишних похожих вдвое больше, а дублей названо столько же (53 слитых дубля, 24 дек. 2026). Ближе — больше общих слов. */
export function similar<T extends { title: string; gist: string }>(title: string, gist: string, open: T[]): T[] {
  const mine = keyWords(title), text = `${title} ${gist}`;
  const common = (words: string[], hay: string) => {
    const low = hay.toLowerCase(), hits = words.filter((w) => low.includes(w)).length;
    return hits >= 2 && hits * 2 >= words.length ? hits : 0;
  };
  return open.map((s) => ({ s, hits: Math.max(common(mine, `${s.title} ${s.gist}`), common(keyWords(s.title), text)) })).filter((x) => x.hits).sort((a, b) => b.hits - a.hits).slice(0, SIMILAR_MAX).map((x) => x.s);
}

/** Замечания к части для людей — подсказка, запись прошла: человек читает заголовок, суть и строки глазами. Мера строки и шаблон
 *  служебного — те же, что у страниц памяти. */
export function notesOf(i: { title?: string; gist?: string; ready?: string; line?: string; or?: string }): Note[] {
  const notes: Note[] = [];
  const cut = (l: string) => (l.length > 60 ? `${l.slice(0, 60)}…` : l);
  if (i.title && i.title.length > WS_TITLE_MAX) notes.push({ sign: "длинно", text: `заголовок — ${i.title.length} знаков при мере ${WS_TITLE_MAX}: в заголовке — что болит, одной фразой; остальное — в суть (gist) и часть для машин (machine). Переписать — do: "edit"` });
  const gist = (i.gist ?? "").split("\n").filter((l) => l.trim());
  if (gist.length > WS_GIST_LINES) notes.push({ sign: "длинно", text: `суть — ${gist.length} строк при мере ${WS_GIST_LINES}: в сути — что и зачем; журналы, шаги и сырьё — в часть для машин (machine). Переписать — do: "edit"` });
  const people = [i.title, ...gist, i.ready, i.line, i.or].filter((l): l is string => !!l);
  const long = [...gist, i.ready, i.line, i.or].find((l) => l !== undefined && l.length > LINE_MAX);
  if (long) notes.push({ sign: "длинно", text: `«${cut(long)}» — строка в ${long.length} знаков при мере ${LINE_MAX}: строка для людей — одна фраза; подробности — в часть для машин (machine)` });
  for (const l of people) {
    const hit = SERVICE.exec(l);
    if (hit) { notes.push({ sign: "служебное", text: `«${hit[0]}» в строке «${cut(l)}» — путь, имя инструмента или номер тикета в части для людей: человек по ним не пойдёт. Назови вещь человеческим именем, а это перенеси в machine или links` }); break; }
  }
  return notes;
}

/** Путь по ожиданиям открытой работы от self обратно к себе через одну из links: такая ссылка замкнула бы кольцо. Кольца нет — null. */
export function loop(open: ReadonlyMap<string, readonly string[]>, self: string, links: readonly string[]): string[] | null {
  const seen = new Set<string>();
  const walk = (at: string, path: string[]): string[] | null => {
    if (at === self) return path;
    if (seen.has(at)) return null;
    seen.add(at);
    for (const next of open.get(at) ?? []) {
      const found = walk(next, [...path, next]);
      if (found) return found;
    }
    return null;
  };
  for (const first of links) {
    const path = walk(first, [self, first]);
    if (path) return path;
  }
  return null;
}

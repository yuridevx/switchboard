// Поиск по записям памяти словами человека: какая запись ближе и строка, за которую она нашлась. Правило слов одно на флот (signsOf).
import { signsOf } from "@sb/protocol";

/** Что ищут в записи: name — её имя и имя файла, about — описание, tags — теги, text — слова текста, рисунки — строками. */
type Sought = { name: string; about: string; tags: string; text: string };

/** Строка без разметки. Найденное слово — в её начале: в узкой колонке списка человек видит знаков пятьдесят. */
function shown(line: string, signs: RegExp[]): string {
  const bare = line.replace(/\{#[^}]*\}|\*\*|`/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]*>/g, " ").replace(/^[\s·#>*|-]+/, "").replace(/\s+/g, " ").trim();
  const at = Math.min(...signs.map((s) => bare.search(s)).filter((n) => n >= 0)), from = at > 30 && at < Infinity ? Math.min(bare.indexOf(" ", at - 20) + 1, at) : 0;
  return `${from ? "…" : ""}${bare.slice(from, from + 120)}${bare.length > from + 120 ? "…" : ""}`;
}

/** Записи по словам запроса, лучшие первыми. Слово весит по месту — в имени 3, в описании и тегах 2, в тексте 1 — и тем больше, чем меньше записей его несут.
 *  Запись, набравшая меньше трети лучшей, не отвечает: по одному слову видны все записи с ним, по нескольким — близкие. line — строка, где слов больше и они реже; среди
 *  равных — первая, описание раньше текста.
 *  Чем проверено: 200 запросов, набранных вслепую, на 191 записи sbdev (24 дек. 2026) — нужная в первых восьми у 72 из 100, поиском буква в букву — у 12. */
export function seek<T extends Sought>(records: T[], q: string): (T & { line: string })[] {
  const signs = signsOf(q), at = records.map((r) => signs.map((s) => (s.test(r.name) ? 3 : s.test(`${r.about} ${r.tags}`) ? 2 : s.test(r.text) ? 1 : 0)));
  const rare = signs.map((_, i) => Math.log(1 + records.length / (1 + at.filter((a) => a[i]).length))), weigh = (marks: number[]) => marks.reduce((sum, m, i) => sum + m * rare[i]!, 0);
  const near = records.map((r, n) => ({ r, sum: weigh(at[n]!) })).filter((x) => x.sum > 0).sort((a, b) => b.sum - a.sum);
  return near.filter((x) => x.sum * 3 >= near[0]!.sum).map(({ r }) => {
    let line = r.about, top = weigh(signs.map((s) => +s.test(line)));
    for (const l of r.text.split("\n")) { const sum = weigh(signs.map((s) => +s.test(l))); if (sum > top) (line = l, top = sum); }
    return { ...r, line: shown(line, signs) };
  });
}

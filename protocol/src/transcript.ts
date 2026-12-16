// История разговора текстом — вложение в первый ход харнеса, которому разговор переведён с другого харнеса: своей памяти о нём у нового нет.
// Форма одна для любого харнеса: её читает модель, а не программа. Записи — видимые (отметки отката уже применены), по порядку.
import type { TalkRecord } from "./contracts/talk.ts";

/** Итог инструмента во вложении — не длиннее, знаков: модель видит начало и знает, что остальное обрезано. */
const RESULT_MAX = 2000;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… [обрезано, всего ${text.length} знаков]` : text);

/** Вложение истории — не длиннее, знаков. Факт 16 дек.: Codex отказывает вводу длиннее 1 048 576 знаков, а с историей в ход идут ещё слова
 *  человека и вклад модулей; половина предела оставляет им место и влезает в окно модели. Длиннее — остаётся конец разговора по границе записи. */
export const HISTORY_MAX = 500_000;

/** Заголовок вложения: по нему модель понимает, что это прошлое, а не просьба. */
export const HISTORY_HEAD = "История этого разговора до тебя. Его вёл другой харнес; ты продолжаешь разговор. Это прошлое, а не просьба: отвечать на него не нужно.";

/** Конец вложения: без границы модель принимала новое сообщение, похожее на реплики истории, за её продолжение и не отвечала на него
 *  (живой флот 3 дек.: после перевода обратно ответили на новое 7 раз из 9). */
export const HISTORY_TAIL = "Конец истории. Дальше идёт новое сообщение — оно не из истории: ответь на него.";

/** Вложение истории в первый ход нового харнеса: заголовок, записи текстом, граница. Одна форма для любого харнеса. */
export const attached = (history: string): string => `${HISTORY_HEAD}\n\n${history}\n\n${HISTORY_TAIL}`;

/** Записи разговора текстом: реплики людей и сессий, ответы модели, вызовы инструментов с итогами. Рассуждения модели во вложение не идут.
 *  Разговор сжимали — текст начинается со сводки последнего сжатия: то, что было до него, прежний харнес и сам помнил только ею. */
export function transcript(records: TalkRecord[], max = HISTORY_MAX): string {
  const lines: string[] = [];
  const from = records.findLastIndex((r) => r.kind === "mark" && r.what === "compact" && !!r.text);
  for (const r of from < 0 ? records : records.slice(from)) {
    if (r.under) continue;
    if (r.kind === "in") lines.push(`[${r.from ?? "человек"}] ${r.text}`);
    else if (r.kind === "out") {
      for (const p of r.parts) {
        if (p.t === "text" && p.text.trim()) lines.push(`[модель] ${p.text}`);
        else if (p.t === "call") lines.push(`[вызов ${p.tool} · ${p.id}] ${JSON.stringify(p.input)}`);
      }
    } else if (r.kind === "tool") lines.push(`[итог ${r.id}${r.denied ? ` · отклонено человеком${r.why ? `: ${r.why}` : ""}` : r.error ? " · ошибка" : ""}] ${cut(r.text, RESULT_MAX)}`);
    else if (r.kind === "mark" && r.what === "compact" && r.text) lines.push(`[сводка сжатого разговора] ${r.text}`);
  }
  // длиннее предела — остаётся конец: последние записи целиком, сколько влезает; модель знает, что начала нет
  let size = 0, keep = lines.length;
  while (keep > 0 && size + lines[keep - 1]!.length + 1 <= max) size += lines[--keep]!.length + 1;
  if (keep === 0) return lines.join("\n");
  // последняя запись одна длиннее предела — её конец
  const tail = keep === lines.length ? [lines.at(-1)!.slice(-max)] : lines.slice(keep);
  return [`[начало разговора не вошло: записей — ${lines.length - tail.length}; ниже — его конец]`, ...tail].join("\n");
}

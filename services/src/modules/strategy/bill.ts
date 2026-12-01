// Счёт подписки Claude: поля из текста PDF счёта Stripe. Распознаётся один раз; ни файл, ни текст не хранятся.
// Текст приходит таким, каким его отдал разборщик PDF: дефис он может отдать нулевым знаком, пробел — неразрывным.
import { Refusal, type Bill } from "@sb/protocol";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = (word: string): number => MONTHS.indexOf(word.toLowerCase().slice(0, 3)) + 1;
const day = (y: number, m: number, d: number): string => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** Сумма к оплате: знак валюты перед числом или её слово после. */
const AMOUNT: Array<[RegExp, string]> = [[/Amount due\s*(-?)\$([\d,]+\.\d{2})/i, "USD"], [/Amount due\s*(-?)()([\d,]+\.\d{2})\s*kr/i, "SEK"]];

/** Поля счёта и день, когда он выписан. Чего-то не нашлось — отказ называет всё ненайденное разом. */
export function parse(raw: string): Bill & { issued: string } {
  const t = raw.replace(/ /g, " ").replace(/\u0000/g, "-");
  const miss: string[] = [];
  const invoice = /Invoice number\s*([A-Z0-9]+-\d+)/.exec(t)?.[1];
  if (!invoice) miss.push("номер (Invoice number)");
  const iss = /Date of issue\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/.exec(t);
  if (!iss || !month(iss[1]!)) miss.push("день счёта (Date of issue)");
  // почта аккаунта — первая в счёте, кроме почты продавца
  const account = (t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []).map((e) => e.toLowerCase()).find((e) => !e.endsWith("@anthropic.com"));
  if (!account) miss.push("почта аккаунта");
  const paid = AMOUNT.flatMap(([re, currency]) => { const m = re.exec(t); return m ? [{ amount: Number(`${m[1]}${m.at(-1)!.replace(/,/g, "")}`), currency }] : []; })[0];
  if (!paid) miss.push("сумма (Amount due)");
  // период: «Dec 2, 2026 – Jan 2, 2027» или «Dec 2 – Jan 2, 2027»
  const p = /([A-Za-z]{3,9})\s+(\d{1,2})(?:,\s*(\d{4}))?\s*[–—-]\s*([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})/.exec(t);
  if (!p || !month(p[1]!) || !month(p[4]!)) miss.push("период (Dec 2, 2026 – Jan 2, 2027)");
  const low = t.toLowerCase();
  const tier = /claude ultra|max plan - 20x/.test(low) ? ("10x" as const) : /claude max|max plan - 5x/.test(low) ? ("5x" as const) : undefined;
  if (!tier) miss.push("план (Max plan - 5x или 20x)");
  if (miss.length) throw new Refusal("bad_bill", `счёт не распознан — не найдено: ${miss.join(", ")}. Нужен весь текст счёта из PDF`);
  const y2 = Number(p![6]), m1 = month(p![1]!), m2 = month(p![4]!);
  // год начала в счёте назван не всегда: период через Новый год начинается годом раньше
  const y1 = p![3] ? Number(p![3]) : m1 > m2 ? y2 - 1 : y2;
  return { account: account!, invoice: invoice!, tier: tier!, start: day(y1, m1, Number(p![2])), end: day(y2, m2, Number(p![5])), ...paid!, issued: day(Number(iss![3]), month(iss![1]!), Number(iss![2])) };
}

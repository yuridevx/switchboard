// Счёт подписки ресурса: поля из текста PDF. Продавец в тексте называет вид ресурса и форму счёта: Anthropic и OpenAI — счёт Stripe,
// Google Play — квитанция заказа. Поля общие. Распознаётся один раз; ни файл, ни текст не хранятся.
// Текст приходит таким, каким его отдал разборщик PDF: дефис он может отдать нулевым знаком, пробел — неразрывным.
import { CHATGPT, CLAUDE, GEMINI, Refusal, type AccountKind, type Bill } from "@sb/protocol";

/** Поля счёта: kind — вид ресурса по продавцу, account — почта из счёта; какой это ресурс флота, решает план. */
export type Parsed = Omit<Bill, "by"> & { kind: AccountKind; invoice: string; issued: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = (word: string): number => MONTHS.indexOf(word.toLowerCase().slice(0, 3)) + 1;
const day = (y: number, m: number, d: number): string => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** «Dec 25, 2026» после слова → день. */
const dayAfter = (t: string, word: RegExp): string | undefined => {
  const m = new RegExp(`${word.source}\\s*([A-Za-z]+)\\s+(\\d{1,2}),\\s*(\\d{4})`, "i").exec(t);
  return m && month(m[1]!) ? day(Number(m[3]), month(m[1]!), Number(m[2])) : undefined;
};
const MAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SIGN: Record<string, string> = { $: "USD", "₺": "TRY", "€": "EUR", "£": "GBP" };
/** Сумма после слова: знак валюты перед числом или «kr» после; дробная часть — два знака после последней точки или запятой. */
function money(t: string, word: RegExp): { amount: number; currency: string } | undefined {
  const m = new RegExp(`${word.source}\\s*(-?)([$₺€£]?)(\\d[\\d.,]*\\d)\\s*(kr)?`, "i").exec(t);
  const currency = m && (m[2] ? SIGN[m[2]] : m[4] ? "SEK" : undefined);
  if (!m || !currency) return undefined;
  const cents = /[.,]\d{2}$/.test(m[3]!), digits = m[3]!.replace(/[.,]/g, "");
  return { amount: Number(`${m[1]}${cents ? `${digits.slice(0, -2)}.${digits.slice(-2)}` : digits}`), currency };
}
/** Продавец называет вид ресурса. */
const SELLERS: Array<[RegExp, AccountKind]> = [[/Google Play/i, GEMINI], [/OpenAI/i, CHATGPT], [/Anthropic/i, CLAUDE]];
const SELLER_WORD = "продавец (Anthropic, OpenAI или Google Play)";

/** Тариф строкой: у Claude — 5x или 10x, у ChatGPT — название плана. */
function tierOf(kind: AccountKind | undefined, t: string): string | undefined {
  if (kind === CHATGPT) { const m = /ChatGPT\s+([A-Za-z]+)/.exec(t); return m ? `ChatGPT ${m[1]}` : undefined; }
  const low = t.toLowerCase();
  return /claude ultra|max plan - 20x/.test(low) ? "10x" : /claude max|max plan - 5x/.test(low) ? "5x" : undefined;
}

/** Счёт Stripe: Anthropic и OpenAI. */
function stripe(kind: AccountKind | undefined, t: string, miss: string[]): Omit<Parsed, "kind"> | undefined {
  const invoice = /Invoice number\s*([A-Z0-9]+-\d+)/.exec(t)?.[1];
  if (!invoice) miss.push("номер (Invoice number)");
  const issued = dayAfter(t, /Date of issue/);
  if (!issued) miss.push("день счёта (Date of issue)");
  // почта аккаунта — первая в счёте, кроме почты продавца
  const account = (t.match(new RegExp(MAIL.source, "g")) ?? []).map((e) => e.toLowerCase()).find((e) => !/@(anthropic|openai)\.com$/.test(e));
  if (!account) miss.push("почта аккаунта");
  const paid = money(t, /Amount due/);
  if (!paid) miss.push("сумма (Amount due)");
  // период: «Dec 2, 2026 – Jan 2, 2027» или «Dec 2 – Jan 2, 2027»
  const p = /([A-Za-z]{3,9})\s+(\d{1,2})(?:,\s*(\d{4}))?\s*[–—-]\s*([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})/.exec(t);
  if (!p || !month(p[1]!) || !month(p[4]!)) miss.push("период (Dec 2, 2026 – Jan 2, 2027)");
  const tier = tierOf(kind, t);
  if (!tier) miss.push(kind === CHATGPT ? "план (ChatGPT Pro)" : "план (Max plan - 5x или 20x)");
  if (miss.length) return undefined;
  const y2 = Number(p![6]), m1 = month(p![1]!), m2 = month(p![4]!);
  // год начала в счёте назван не всегда: период через Новый год начинается годом раньше
  const y1 = p![3] ? Number(p![3]) : m1 > m2 ? y2 - 1 : y2;
  return { account: account!, invoice: invoice!, tier: tier!, start: day(y1, m1, Number(p![2])), end: day(y2, m2, Number(p![5])), ...paid!, issued: issued! };
}

/** Квитанция Google Play: период — от дня заказа до дня продления. */
function receipt(t: string, miss: string[]): Omit<Parsed, "kind"> | undefined {
  const invoice = /Order number:\s*(\S+)/.exec(t)?.[1];
  if (!invoice) miss.push("номер (Order number)");
  const issued = dayAfter(t, /Order date:/);
  if (!issued) miss.push("день заказа (Order date)");
  const account = new RegExp(`Your account:\\s*(${MAIL.source})`).exec(t)?.[1]?.toLowerCase();
  if (!account) miss.push("почта аккаунта (Your account)");
  const end = dayAfter(t, /automatically\s+renew\s+on/);
  if (!end) miss.push("день продления (automatically renew on)");
  const paid = money(t, /Total:/);
  if (!paid) miss.push("сумма (Total)");
  // название подписки — строка под «Item Price», до скобок и цены
  const tier = /Item Price\s*\n([^\n(]+?)\s*[($₺€£]/.exec(t)?.[1];
  if (!tier) miss.push("подписка (строка под Item Price)");
  return miss.length ? undefined : { account: account!, invoice: invoice!, tier: tier!, start: issued!, end: end!, ...paid!, issued: issued! };
}

/** Поля счёта. Чего-то не нашлось — отказ называет всё ненайденное разом. */
export function parse(raw: string): Parsed {
  const t = raw.replace(/\u00a0/g, " ").replace(/\u0000/g, "-");
  const kind = SELLERS.find(([re]) => re.test(t))?.[1];
  const miss: string[] = kind ? [] : [SELLER_WORD];
  const got = kind === GEMINI ? receipt(t, miss) : stripe(kind, t, miss);
  if (!got || !kind) throw new Refusal("bad_bill", `счёт не распознан — не найдено: ${miss.join(", ")}. Нужен весь текст счёта из PDF`);
  return { kind, ...got };
}

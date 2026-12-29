// Окна лимитов в ответах провайдера: что аккаунт назвал заголовками — таблицей по виду — и какое окно Claude закрыл отказом 429.
// Имена окон — как в таблице окон договора.
import { ACCOUNT_SHUT, CHATGPT, clock, LIMIT_WORD, PROBED, WINDOWS, type AccountKind, type LimitWindow } from "@sb/protocol";
import { AUTH_DOWN } from "./upstream.ts";

export const FIVE = "five_hour", WEEK = "seven_day", FABLE = "seven_day_overage_included";
/** Имя окна в заголовках Claude → имя окна. */
const HEADER: Record<string, string> = { "5h": FIVE, "7d": WEEK, "7d_oi": FABLE };
const UNIFIED = "anthropic-ratelimit-unified";

export type Headers = Record<string, string | string[] | undefined>;
const one = (h: Headers, name: string): string | undefined => { const v = h[name]; return Array.isArray(v) ? v[0] : v; };

/** Окна ChatGPT — заголовки ответа бэкенда подписки, как их читает открытый Codex CLI: два места (primary, secondary), у каждого — потрачено
 *  в процентах, длина окна в минутах и час сброса, секунды. Имя окна — по его длине, а не по месту: места провайдер меняет. */
const CODEX_SLOTS = ["primary", "secondary"];
const CODEX_MINUTES: Record<number, string> = { 300: WINDOWS.codex.five, 10080: WINDOWS.codex.long };
function codex(h: Headers, at: number): Record<string, LimitWindow> {
  const out: Record<string, LimitWindow> = {};
  for (const slot of CODEX_SLOTS) {
    const used = one(h, `x-codex-${slot}-used-percent`), name = CODEX_MINUTES[Number(one(h, `x-codex-${slot}-window-minutes`))];
    // места нет либо оно пустое — окна нет
    if (!used || !Number.isFinite(Number(used)) || !name) continue;
    out[name] = { used: Number(used) / 100, resets: (Number(one(h, `x-codex-${slot}-reset-at`)) || 0) * 1000, at };
  }
  return out;
}

/** Окна из заголовков ответа аккаунта — по его виду: что названо числом. Antigravity и Kimi окон в ответе не называют: их отдаёт запрос квоты. */
const READ: Record<AccountKind, (h: Headers, at: number) => Record<string, LimitWindow>> = { claude, chatgpt: codex, gemini: () => ({}), kimi: () => ({}) };
export const read = (kind: AccountKind, h: Headers, at: number): Record<string, LimitWindow> => READ[kind](h, at);

/** Окна ответа, которые идут службе. У вида с пробой — как названы: запись «выбрано» поправит проба. У вида без пробы (ChatGPT) окно, названное выбранным,
 *  закрывает аккаунт только из отказа 429: он отвечает и сверх 100 % (факт дев-флота 6 дек.), а заголовки окна ставит в любой ответ — и в отказ не о лимите
 *  (факт прода 7 дек.: 401 «Too many concurrent requests» с неделей 100 % закрыл аккаунт до сброса недели). Из успешного ответа такое окно идёт
 *  с пометкой over: число настоящее, аккаунт открыт. Из отказа не-429 оно не идёт вовсе: такой отказ о лимите не говорит — им аккаунт
 *  ни закрыть, ни открыть после отказа 429 нельзя (стоп совета 7 дек.: 429 → 500 открывал исчерпанный аккаунт). */
export const told = (kind: AccountKind, windows: Record<string, LimitWindow>, status: number): Record<string, LimitWindow> =>
  PROBED[kind] ? windows
    : Object.fromEntries(Object.entries(windows).flatMap(([n, w]) => (w.used < 1 ? [[n, w]] : status < 400 ? [[n, { ...w, over: true as const }]] : [])));

/** Остаток кредитов сверх подписки из заголовков ответа — число ресурса: его называет только ChatGPT. Заголовка нет — числа нет. */
export const credits = (kind: AccountKind, h: Headers): number | undefined => {
  const v = kind === "chatgpt" ? one(h, "x-codex-credits-balance") : undefined;
  return v && Number.isFinite(Number(v)) ? Number(v) : undefined;
};

/** Окна из заголовков ответа Claude. У ответа без заголовков лимитов (count_tokens) окон нет. */
function claude(h: Headers, at: number): Record<string, LimitWindow> {
  const out: Record<string, LimitWindow> = {};
  for (const [short, name] of Object.entries(HEADER)) {
    const used = Number(one(h, `${UNIFIED}-${short}-utilization`));
    if (!Number.isFinite(used)) continue;
    out[name] = { used, resets: (Number(one(h, `${UNIFIED}-${short}-reset`)) || 0) * 1000, at };
  }
  return out;
}

/** Окно закрылось — словами журнала. */
export const shutWord = (account: string, name: string, resets: number): string => `${account}: ${LIMIT_WORD[name] ?? name} — всё потрачено${resets ? `, закрыто до ${clock(resets)}` : ""}`;

/** Отказ 429: какое окно Claude закрыл и до какого часа. Окно не названо — отказ не по окну (много вызовов разом или короткая пауза). */
export function closed(h: Headers): { name: string; resets: number } | undefined {
  const claim = one(h, `${UNIFIED}-representative-claim`);
  const short = Object.keys(HEADER).find((k) => HEADER[k] === claim) ?? Object.keys(HEADER).find((k) => one(h, `${UNIFIED}-${k}-status`) === "rejected");
  if (!short) return undefined;
  return { name: HEADER[short]!, resets: (Number(one(h, `${UNIFIED}-${short}-reset`) ?? one(h, `${UNIFIED}-reset`)) || 0) * 1000 };
}

/** Заголовки лимитов ответа для журнала: окна и срок повтора; значений токенов в них нет. */
export const refusalHeaders = (h: Headers): Record<string, string> =>
  Object.fromEntries(Object.keys(h).filter((k) => k.startsWith("anthropic-ratelimit") || k.startsWith("x-codex-") || k === "retry-after").map((k) => [k, one(h, k) ?? ""]));

/** Отказ «этим входом нельзя»: 401 либо 403, которым провайдер закрыл сам аккаунт (ACCOUNT_SHUT) вида с пробой: иначе вернуть его нечем. Прочие 403 — отказ вызову, а не входу: они отдаются программе модели как есть. 401 ChatGPT со словами сбоя сервера входа
 *  OpenAI (AUTH_DOWN) — сбой сервера: аккаунт остаётся в выборе. */
export const barred = (kind: AccountKind, status: number, why = ""): boolean =>
  (status === 401 && !(kind === CHATGPT && AUTH_DOWN.test(why))) || (status === 403 && !!PROBED[kind] && ACCOUNT_SHUT.test(why));

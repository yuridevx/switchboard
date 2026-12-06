// Окна лимитов в ответах провайдера: что аккаунт назвал заголовками — таблицей по виду — и какое окно Claude закрыл отказом 429.
// Имена окон — как в таблице окон договора.
import { WINDOWS, type AccountKind, type LimitWindow } from "@sb/protocol";

export const FIVE = "five_hour", WEEK = "seven_day", FABLE = "seven_day_overage_included";
/** Имя окна в заголовках Claude → имя окна. */
const HEADER: Record<string, string> = { "5h": FIVE, "7d": WEEK, "7d_oi": FABLE };
const UNIFIED = "anthropic-ratelimit-unified";

export type Headers = Record<string, string | string[] | undefined>;
const one = (h: Headers, name: string): string | undefined => { const v = h[name]; return Array.isArray(v) ? v[0] : v; };

/** Окна ChatGPT — заголовки ответа бэкенда подписки, как их читает открытый Codex CLI: два места (primary, secondary), у каждого — потрачено
 *  в процентах, длина окна в минутах и час сброса, секунды. Имя окна — по его длине, а не по месту: места провайдер меняет. */
const CODEX_SLOTS = ["primary", "secondary"];
const CODEX_MINUTES: Record<number, string> = { 300: WINDOWS.codex.five, 10080: WINDOWS.codex.week };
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

/** Окна из заголовков ответа аккаунта — по его виду: что названо числом. Antigravity окон в ответе не называет: их отдаёт запрос квоты. */
const READ: Record<AccountKind, (h: Headers, at: number) => Record<string, LimitWindow>> = { claude, chatgpt: codex, gemini: () => ({}) };
export const read = (kind: AccountKind, h: Headers, at: number): Record<string, LimitWindow> => READ[kind](h, at);

/** Закрывает ли аккаунт окно, названное выбранным в успешном ответе, — по виду. ChatGPT отвечает и сверх 100 % (факт дев-флота 6 дек.),
 *  а пробы, которая поправила бы запись, у него нет: его закрывает отказ провайдера, а не число в ответе. */
const SPENT_CLOSES: Record<AccountKind, boolean> = { claude: true, chatgpt: false, gemini: true };
/** Окна ответа, которые идут службе: из успешного ответа — без выбранных, если у этого вида они аккаунт не закрывают; из отказа — все. */
export const told = (kind: AccountKind, windows: Record<string, LimitWindow>, ok: boolean): Record<string, LimitWindow> =>
  ok && !SPENT_CLOSES[kind] ? Object.fromEntries(Object.entries(windows).filter(([, w]) => w.used < 1)) : windows;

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

/** Отказ 429: какое окно Claude закрыл и до какого часа. Окно не названо — отказ не по окну (аккаунт полон или короткая пауза). */
export function closed(h: Headers): { name: string; resets: number } | undefined {
  const claim = one(h, `${UNIFIED}-representative-claim`);
  const short = Object.keys(HEADER).find((k) => HEADER[k] === claim) ?? Object.keys(HEADER).find((k) => one(h, `${UNIFIED}-${k}-status`) === "rejected");
  if (!short) return undefined;
  return { name: HEADER[short]!, resets: (Number(one(h, `${UNIFIED}-${short}-reset`) ?? one(h, `${UNIFIED}-reset`)) || 0) * 1000 };
}

/** Заголовки лимитов ответа для журнала: окна и срок повтора; значений токенов в них нет. */
export const refusalHeaders = (h: Headers): Record<string, string> =>
  Object.fromEntries(Object.keys(h).filter((k) => k.startsWith("anthropic-ratelimit") || k.startsWith("x-codex-") || k === "retry-after").map((k) => [k, one(h, k) ?? ""]));

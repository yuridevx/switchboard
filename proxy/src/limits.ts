// Окна лимитов в ответах Claude: что аккаунт назвал заголовками и какое окно он закрыл отказом 429. Имена окон — как у провайдера.
import type { LimitWindow } from "@sb/protocol";

export const FIVE = "five_hour", WEEK = "seven_day", FABLE = "seven_day_overage_included";
/** Имя окна в заголовках Claude → имя окна. */
const HEADER: Record<string, string> = { "5h": FIVE, "7d": WEEK, "7d_oi": FABLE };
const UNIFIED = "anthropic-ratelimit-unified";

export type Headers = Record<string, string | string[] | undefined>;
const one = (h: Headers, name: string): string | undefined => { const v = h[name]; return Array.isArray(v) ? v[0] : v; };

/** Окна из заголовков ответа Claude: что названо числом. У ответа без заголовков лимитов (count_tokens) окон нет. */
export function read(h: Headers, at: number): Record<string, LimitWindow> {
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

/** Заголовки отказа для журнала: лимиты и срок повтора. */
export const refusalHeaders = (h: Headers): Record<string, string> =>
  Object.fromEntries(Object.keys(h).filter((k) => k.startsWith("anthropic-ratelimit") || k === "retry-after").map((k) => [k, one(h, k) ?? ""]));

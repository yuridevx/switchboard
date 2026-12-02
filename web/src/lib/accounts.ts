// Аккаунты Claude на экране флота: аккаунт — ключ флота с протоколом claude; его числа — общие для флота, их отдаёт машина, которую спросил экран.
import { CLAUDE, type Account, type CLAUDE_CHANNELS, type ChannelUse, type KeyRow } from "@sb/protocol";

/** Канал аккаунта Claude. */
export type ClaudeChannel = (typeof CLAUDE_CHANNELS)[number];

export type LimitRow = Account["limits"][number];
/** Столбец аккаунта: один на флот. */
export type Column = {
  name: string;
  /** токен принят машиной, которую спросил экран */
  ok: boolean;
  why?: string;
  /** режимы двух каналов аккаунта */
  channels: Record<ClaudeChannel, ChannelUse>;
  /** аккаунт ведёт стратегия подписок: срок его окна называет она */
  led: boolean;
  /** итог правила машины у недели аккаунта: срок и сколько к этому часу должно быть потрачено; потрачено меньше — аккаунт недобирает */
  due?: number;
  pace?: number;
  /** Claude ответил этой машине «аккаунт полон» */
  full: boolean;
  /** до какого времени действует токен, мс */
  expires?: number;
  limits: LimitRow[];
};

/** Два числа аккаунта, те же, что на странице Claude: неделя целиком и окно Fable. */
export const WEEK = "seven_day", FABLE = "seven_day_overage_included", FIVE = "five_hour";
export const meterOf = (limits: LimitRow[]) => ({ week: limits.find((l) => l.name === WEEK), fable: limits.find((l) => l.name === FABLE), five: limits.find((l) => l.name === FIVE) });

export const WARN = 0.7, BAD = 0.9;
export const limitTone = (used: number): "teal" | "orange" | "red" => (used > BAD ? "red" : used > WARN ? "orange" : "teal");

/** Аккаунты Claude среди ключей флота. */
export const claudeKeys = (keys: KeyRow[]) => keys.filter((k) => k.protocol === CLAUDE);

/** Строки экрана аккаунтов: по ключу флота на аккаунт; числа, годность и порядок — от машины, которую спросили; негодный токен — в конце. */
export function columns(keys: KeyRow[], accounts: Account[]): Column[] {
  const at = (name: string) => { const i = accounts.findIndex((a) => a.name === name); return i < 0 ? accounts.length : i; };
  return claudeKeys(keys).map((k) => {
    const a = accounts.find((x) => x.name === k.name);
    const bad = a && !a.ok, week = a?.limits.find((l) => l.name === WEEK);
    return {
      name: k.name, ok: !bad, ...(bad ? { why: a.why ?? "Claude не принял токен" } : {}), channels: { fable: k.channels?.fable ?? { mode: "auto" }, other: k.channels?.other ?? { mode: "auto" } }, led: !!k.strategy,
      ...(week?.due !== undefined ? { due: week.due } : {}), ...(week?.pace !== undefined ? { pace: week.pace } : {}), full: !!a?.full, ...(k.expires !== undefined ? { expires: k.expires } : {}), limits: a?.limits ?? [],
    };
  }).sort((x, y) => Number(y.ok) - Number(x.ok) || at(x.name) - at(y.name) || x.name.localeCompare(y.name));
}

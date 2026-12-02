// Аккаунты на экране флота: аккаунт — ключ флота вида claude или gemini (подписка, которую флот делит между сессиями);
// его числа — общие для флота, их отдаёт машина, которую спросил экран. Каналы вида и окна канала — таблицы договора.
import { isAccount, KIND_CHANNELS, WINDOWS, type Account, type AccountKind, type Channel, type ChannelUse, type KeyRow } from "@sb/protocol";

export type LimitRow = Account["limits"][number];
/** Столбец аккаунта: один на флот. */
export type Column = {
  name: string;
  /** вид аккаунта: от него — каналы и окна */
  kind: AccountKind;
  /** вход принят машиной, которую спросил экран */
  ok: boolean;
  why?: string;
  /** режимы каналов аккаунта — по каналам его вида */
  channels: Partial<Record<Channel, ChannelUse>>;
  /** аккаунт ведёт стратегия подписок: срок его окна называет она */
  led: boolean;
  /** Claude ответил этой машине «аккаунт полон» */
  full: boolean;
  /** до какого времени действует токен, мс */
  expires?: number;
  /** окна аккаунта; у недели канала — срок и черта темпа, итог правила машины */
  limits: LimitRow[];
};

/** Два числа аккаунта, те же, что на странице Claude: неделя целиком и окно Fable. */
export const WEEK = "seven_day", FABLE = "seven_day_overage_included", FIVE = "five_hour";
export const meterOf = (limits: LimitRow[]) => ({ week: limits.find((l) => l.name === WEEK), fable: limits.find((l) => l.name === FABLE), five: limits.find((l) => l.name === FIVE) });

/** Окно аккаунта — то, что тратится: неделя с её пятью часами; срок и черта темпа стоят у недели. parts — каналы, которые тратят это окно,
 *  и сколько каждый потратил. Строка экрана — окно, у любого вида. */
export type Meter = { week?: LimitRow; five?: LimitRow; parts: Array<{ ch: Channel; used: number }> };
/** Окна аккаунта по таблицам договора: каналы с общей неделей — одно окно на всех (Claude), канал со своей неделей — своё окно (Antigravity). */
export function metersOf(c: Pick<Column, "kind" | "limits">): Meter[] {
  const find = (name: string) => c.limits.find((l) => l.name === name);
  const chans = KIND_CHANNELS[c.kind];
  return [...new Set(chans.map((ch) => WINDOWS[ch].week))].map((name) => {
    const mine = chans.filter((ch) => WINDOWS[ch].week === name), week = find(name), used = week?.used ?? 0;
    // неделю делят каналы: долю канала со своим потолком называет сама неделя (fable), остальное — канала без потолка
    const capped = Math.min(used, week?.fable ?? 0);
    return { week, five: find(WINDOWS[mine[0]!].five), parts: mine.map((ch) => ({ ch, used: mine.length === 1 ? used : WINDOWS[ch].cap ? capped : used - capped })) };
  });
}

export const WARN = 0.7, BAD = 0.9;
export const limitTone = (used: number): "teal" | "orange" | "red" => (used > BAD ? "red" : used > WARN ? "orange" : "teal");

/** Вид аккаунта словом — заголовок его секции. */
export const KIND_WORD: Record<AccountKind, string> = { claude: "Claude", gemini: "Gemini" };
/** Вход не принят, а причины машина не назвала. */
const REFUSED: Record<AccountKind, string> = { claude: "Claude не принял токен", gemini: "Google не принял вход" };

/** Строки экрана аккаунтов: по ключу флота на аккаунт любого вида; числа, годность и порядок — от машины, которую спросили; негодный вход — в конце. */
export function columns(keys: KeyRow[], accounts: Account[]): Column[] {
  const at = (name: string) => { const i = accounts.findIndex((a) => a.name === name); return i < 0 ? accounts.length : i; };
  return keys.flatMap((k): Column[] => {
    if (!isAccount(k.protocol)) return [];
    const kind = k.protocol, a = accounts.find((x) => x.name === k.name);
    const bad = a && !a.ok;
    return [{
      name: k.name, kind, ok: !bad, ...(bad ? { why: a.why ?? REFUSED[kind] } : {}), channels: Object.fromEntries(KIND_CHANNELS[kind].map((ch) => [ch, k.channels?.[ch] ?? { mode: "auto" }])), led: !!k.strategy,
      full: !!a?.full, ...(k.expires !== undefined ? { expires: k.expires } : {}), limits: a?.limits ?? [],
    }];
  }).sort((x, y) => Number(y.ok) - Number(x.ok) || at(x.name) - at(y.name) || x.name.localeCompare(y.name));
}

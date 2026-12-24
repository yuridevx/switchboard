// Ресурсы на экранах флота: ресурс — ключ флота вида claude, chatgpt, gemini или kimi (подписка, которую флот делит между сессиями);
// его числа — общие для флота, их отдаёт служба ключей. Каналы вида, окна канала и полосы вида — таблицы и функция договора.
import { barsOf, CLAUDE, isAccount, KIND_CHANNELS, KIND_WORD, MODE_WORD, resourceLabel, WINDOWS, type AccountKind, type Bar, type Channel, type ChannelUse, type KeyRow, type Limit, type Tier } from "@sb/protocol";

export type LimitRow = Limit;
/** Строка ресурса: одна на флот. */
export type Column = {
  name: string;
  /** вид ресурса: от него — каналы и полосы */
  kind: AccountKind;
  /** та же почта есть и у ресурса другого вида: к имени нужен вид */
  twin?: true;
  /** вход принят */
  ok: boolean;
  why?: string;
  /** режимы каналов ресурса — по каналам его вида */
  channels: Partial<Record<Channel, ChannelUse>>;
  /** метка «беречь Fable» */
  keep: boolean;
  /** тариф ресурса: от него ёмкость недели в общем остатке пула */
  tier?: Tier;
  /** до какого времени действует токен, мс */
  expires?: number;
  /** статический прокси ресурса: хост и порт; не задан — поля нет */
  proxy?: string;
  /** окна ресурса; у недели канала — срок, черта темпа, запас Fable и час «остынет в»: итог правила службы */
  limits: LimitRow[];
};

/** Имя ресурса одной строкой — подпись для чтения с экрана: почта до @, а у почты, общей двум видам, — и слово вида. На экране вид называет значок (Who). */
export const labelOf = (c: Pick<Column, "name" | "kind" | "twin">): string => `${resourceLabel(c.name)}${c.twin ? ` · ${KIND_WORD[c.kind]}` : ""}`;

/** Полоса ресурса с числами: полоса вида из договора, её окно и её пять часов, как их назвала служба. */
export type BarRow = Bar & { row?: LimitRow; fiveRow?: LimitRow };
export function barRows(c: Pick<Column, "kind" | "limits">): BarRow[] {
  const find = (name?: string) => c.limits.find((l) => l.name === name);
  return barsOf(c.kind).map((b) => ({ ...b, row: find(b.name), fiveRow: find(b.five) }));
}
/** Канал полосы ресурс не тратит: выключен. */
export const isOff = (c: Pick<Column, "channels">, b: Bar): boolean => c.channels[b.channel]?.mode === "off";
/** Почему ресурс или его полосу не тратят — одним словом на «Ресурсы» и «План»; тратят — пусто. */
export const closedWord = (c: Column, b?: Bar): string | undefined => (!c.ok ? "вход не принят" : b && isOff(c, b) ? MODE_WORD.off : undefined);
/** Полоса — свой потолок канала (окно Fable), а не неделя. */
export const isCap = (b: Bar): boolean => WINDOWS[b.channel].cap?.name === b.name;

/** Строки ресурсов: по ключу флота на ресурс любого вида; числа, годность и порядок — от службы ключей; негодный вход — в конце. */
export function columns(keys: KeyRow[]): Column[] {
  const same = (k: KeyRow) => keys.some((x) => x !== k && isAccount(x.protocol) && x.protocol !== k.protocol && resourceLabel(x.name) === resourceLabel(k.name));
  return keys.flatMap((k): Column[] => {
    if (!isAccount(k.protocol)) return [];
    const kind = k.protocol, bad = k.ok === false;
    return [{
      name: k.name, kind, ...(same(k) ? { twin: true as const } : {}), ok: !bad, ...(bad ? { why: k.why ?? `${KIND_WORD[kind]} не принял вход` } : {}), channels: Object.fromEntries(KIND_CHANNELS[kind].map((ch) => [ch, k.channels?.[ch] ?? { mode: "auto" }])), keep: !!k.keep,
      ...(k.tier ? { tier: k.tier } : {}), ...(k.expires !== undefined ? { expires: k.expires } : {}), ...(k.proxy ? { proxy: k.proxy } : {}), limits: k.limits ?? [],
    }];
  }).sort((x, y) => Number(y.ok) - Number(x.ok));
}

/** Ёмкость недели ресурса в единицах: тариф 10x — 10, 5x — 5; у вида без тарифов — 1; тариф Claude неизвестен — ёмкости нет. */
export const sizeOf = (c: Pick<Column, "kind" | "tier">): number | undefined => (c.kind !== CLAUDE ? 1 : c.tier === "10x" ? 10 : c.tier === "5x" ? 5 : undefined);

/** Остаток пула по одной полосе: left — доля оставшегося (сумма оставшихся единиц на сумму ёмкостей), n — сколько ресурсов в сумме,
 *  blind — сколько ресурсов без тарифа в сумму не вошло. */
export type PoolLeft = { name: string; word: string; channel: Channel; left?: number; n: number; blind: number };
/** Общий остаток пула по каждой полосе его ресурсов: сумма оставшихся единиц уникальных ресурсов, делённая на сумму их ёмкостей, — не среднее
 *  процентов: полный 5x и пустой 10x — это 33 %, а не 50 %. Ресурс без тарифа в сумму не входит и считается отдельно. Имя полосы: окно со своим
 *  потолком — его канал (Fable); длинное окно вида, где оно одно, — вид (Claude, ChatGPT, Kimi); иначе канал (Gemini, Claude и GPT). */
export function poolLeft(cols: Column[]): PoolLeft[] {
  const sums = new Map<string, { word: string; channel: Channel; left: number; size: number; n: number; blind: number }>();
  for (const c of new Map(cols.filter((x) => x.ok).map((x) => [x.name, x])).values()) {
    const bars = barRows(c), weeks = bars.filter((b) => !isCap(b)), size = sizeOf(c);
    for (const b of bars) {
      if (!b.row) continue;
      const x = sums.get(b.name) ?? { word: isCap(b) || weeks.length > 1 ? b.word : KIND_WORD[c.kind], channel: b.channel, left: 0, size: 0, n: 0, blind: 0 };
      sums.set(b.name, size === undefined ? { ...x, blind: x.blind + 1 } : { ...x, left: x.left + size * (1 - Math.min(1, b.row.used)), size: x.size + size, n: x.n + 1 });
    }
  }
  return [...sums].map(([name, x]) => ({ name, word: x.word, channel: x.channel, ...(x.size ? { left: x.left / x.size } : {}), n: x.n, blind: x.blind }));
}

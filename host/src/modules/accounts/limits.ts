// Правила выбора аккаунта: чистые функции над записью аккаунта. Время — мс, доли — 0..1. Вид аккаунта (Claude, Antigravity) — таблица договора:
// его каналы и окна каждого канала; правила ниже от вида не зависят.
// Числа окон — только из ответов провайдера: в них весь расход аккаунта, и флота, и вне флота. Порога ниже ста нет: аккаунт работает до отказа.
// У Claude два канала, Fable и обычные модели: оба тратят одну неделю, у Fable в ней свой потолок. У Antigravity — Gemini и «Claude и GPT»:
// у каждого своя неделя и свои пять часов. У канала режим — ступень аккаунта в выборе.
// Лестница выбора: режим канала → ручной порядок → счёт. Счёт стоит на одной величине — давлении: остаток канала на оставшиеся часы окна, в неделях;
// 1 — нетронутая обычная неделя, та же корзина на 36 часов — 4,7. Длина окна в давление не входит: срочность — это сколько осталось и на сколько часов.
// Здесь из окон считаются факты лестницы: открыт ли аккаунт, давление, отставание от темпа. Сравнение аккаунтов, выбор и перенос тёплой сессии —
// общее правило договора над этими фактами (chooseAccount, steerAccount, orderAccounts). Своего учёта расхода у переноса нет:
// потратили — счётчик Claude вырос — давление упало. Так он сам подстраивается и под расход вне флота.
import { channelOf, chooseAccount, CLAUDE, KIND_CHANNELS, orderAccounts, steerAccount, WINDOWS, type AccountKind, type Candidate as Seated, type Channel, type ChannelUse, type Choice as Picked, type Rung } from "@sb/protocol";

export { channelOf };

/** Окно лимита: used — доля; resets — час сброса, мс (0 — неизвестен); at — когда пришло. */
export type Window = { used: number; resets: number; at: number };
/** Запись аккаунта; имя записи — почта. kind — вид аккаунта: не назван — Claude. tail — хвост значения ключа: сменился — токен новый. channels — режимы каналов из списка ключей.
 *  strategy — аккаунт стоит в плане подписок: его берут сессии проектов, подключённых к плану; при равном счёте его берут раньше аккаунта вне плана.
 *  paid — до какого часа оплачена подписка аккаунта в плане: к нему тратится лимит последней недели, после него аккаунт закрыт, пока план не назовёт новый. */
export type Account = { ok: boolean; why?: string; kind?: AccountKind; tail?: string; channels?: Partial<Record<Channel, ChannelUse>>; strategy?: boolean; paid?: number; limits: Record<string, Window> };
/** К каким аккаунтам подключён проект: под стратегией целиком либо названные. */
export type Route = { strategy?: boolean; accounts: string[] };

export const FIVE = "five_hour", WEEK = "seven_day", FABLE = "seven_day_overage_included";
/** Имя окна в заголовках Claude → имя окна. */
const HEADER: Record<string, string> = { "5h": FIVE, "7d": WEEK, "7d_oi": FABLE };
const UNIFIED = "anthropic-ratelimit-unified";
const HOUR_MS = 3_600_000;
const WEEK_MS = 168 * HOUR_MS;
const EPS = 1e-9;
/** Черта темпа: аккаунт недобирает, пока его давление выше трёх четвертей давления нетронутой обычной недели, — то есть он должен идти на треть
 *  быстрее ровной траты: работа приходит неровно, а несгоревший остаток дороже ранней траты. Решение агента 1 дек. (слово пользователя — «агрессивно»,
 *  без числа); проверено моделью host/test/controller.test.ts. */
export const LATE = 1 / 1.3;

type Headers = Record<string, string | string[] | undefined>;
const one = (h: Headers, name: string): string | undefined => { const v = h[name]; return Array.isArray(v) ? v[0] : v; };


/** Окна из заголовков ответа Claude: что названо числом. У ответа без заголовков лимитов (count_tokens) окон нет. */
export function read(h: Headers, at: number): Record<string, Window> {
  const out: Record<string, Window> = {};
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

/** Окно, чей сброс ещё не прошёл. */
const live = (a: Account, name: string, now: number) => {
  const w = a.limits[name];
  return w && (w.resets === 0 || w.resets > now) ? w : undefined;
};
const used = (a: Account, name: string, now: number) => live(a, name, now)?.used ?? 0;

/** Каналы аккаунта — по его виду. */
export const channelsOf = (a: Pick<Account, "kind">): readonly Channel[] => KIND_CHANNELS[a.kind ?? CLAUDE];

/** Остаток аккаунта для канала: доля недели канала, которую сессия может потратить. Канал со своим потолком ограничен ещё и его окном. */
export function remainder(a: Account, channel: Channel, now: number): number {
  const w = WINDOWS[channel];
  const week = 1 - used(a, w.week, now);
  return w.cap ? Math.min(week, w.cap.share * (1 - used(a, w.cap.name, now))) : week;
}

/** Режим канала аккаунта. Записи нет — «по счёту»: правило одно для списка ключей и для записи машины. */
export const useOf = (a: Pick<Account, "channels">, channel: Channel): ChannelUse => a.channels?.[channel] ?? { mode: "auto" };

/** Аккаунт выключен человеком: все его каналы выключены — флот им не пользуется вовсе, токен машина не берёт. */
export const isOff = (a: Pick<Account, "channels" | "kind"> | undefined): boolean => !!a && channelsOf(a).every((ch) => useOf(a, ch).mode === "off");

/** Открыт каналу: канал есть у аккаунта этого вида, токен принят, канал не выключен, подписка оплачена, его пять часов и неделя не выбраны, остаток есть.
 *  Каналу со своим потолком нужно ещё и открытое окно потолка. */
export function open(a: Account | undefined, channel: Channel, now: number): boolean {
  const w = WINDOWS[channel];
  if (!a?.ok || !channelsOf(a).includes(channel) || useOf(a, channel).mode === "off" || (a.paid !== undefined && a.paid <= now) || used(a, w.five, now) >= 1 || used(a, w.week, now) >= 1) return false;
  return remainder(a, channel, now) > EPS;
}

/** Когда аккаунт снова открыт каналу: самый поздний сброс окон, которые его держат; 0 — открыт, канал выключен, токен не принят или сброс неизвестен. */
export function usableAt(a: Account, channel: Channel, now: number): number {
  if (!a.ok || !channelsOf(a).includes(channel) || useOf(a, channel).mode === "off" || open(a, channel, now)) return 0;
  const w = WINDOWS[channel];
  const at = (name: string) => (used(a, name, now) >= 1 ? (live(a, name, now)?.resets ?? 0) : 0);
  return Math.max(at(w.five), at(w.week), w.cap ? at(w.cap.name) : 0);
}

/** Срок канала аккаунта — час, к которому надо потратить его лимит: час сброса недели канала;
 *  неделя не начата или машина ещё не видела ответа аккаунта — 168 часов от сейчас. Подписка кончается раньше — срок её конец: за ним лимит не потратить. */
export function due(a: Account, channel: Channel, now: number): number {
  const w = live(a, WINDOWS[channel].week, now), reset = w && w.resets ? w.resets : now + WEEK_MS;
  return a.paid !== undefined && a.paid > now ? Math.min(reset, a.paid) : reset;
}

/** Давление канала: остаток на оставшиеся до срока часы, в неделях: 1 — нетронутая обычная неделя, та же корзина на 36 часов — 4,7.
 *  Счётчик — из ответа провайдера, поэтому расход вне флота уже в нём. */
export const pressure = (a: Account, channel: Channel, now: number): number => (remainder(a, channel, now) * WEEK_MS) / Math.max(HOUR_MS, due(a, channel, now) - now);

/** Темп — черта долей недели: сколько должно быть потрачено к этому часу, чтобы давление недели не было выше LATE. Для страницы: она рисует черту
 *  и недобор до неё. */
export const pace = (a: Account, channel: Channel, now: number): number => Math.max(0, 1 - (LATE * Math.max(HOUR_MS, due(a, channel, now) - now)) / WEEK_MS);

/** Открыт ли аккаунт проекту сессии: подключения нет — любой; «стратегия» — только аккаунты под ней; список — только названные аккаунты без стратегии. */
export const routed = (a: Account, name: string, route?: Route): boolean => !route || (route.strategy ? !!a.strategy : !a.strategy && route.accounts.includes(name));

/** Чья сессия спрашивает: её канал, подключение её проекта и ручной порядок аккаунтов вне плана. */
export type Ask = { channel: Channel; route?: Route; order?: string[] };
/** Факт лестницы для сессии с тем, что пишется в строку решения: rem — остаток канала, hours — часы до срока. */
export type Fact = Rung & { rem: number; hours: number };
/** Кандидат — строка решения: открытый факт, тёплые сессии аккаунта на машине и счёт. */
export type Candidate = Seated<Fact>;
/** Решение: лучший аккаунт; wait — открытых нет: когда ближайший откроется, мс. */
export type Choice = Picked<Fact>;

/** Факты лестницы для сессии — аккаунты, открытые её проекту, по имени: режим её канала, место в ручном порядке, давление, «недобирает»;
 *  аккаунт, закрытый каналу, несёт until — час, когда откроется (0 — неизвестен). */
function facts(all: Record<string, Account>, ask: Ask, now: number): Fact[] {
  return Object.keys(all).sort().filter((n) => routed(all[n]!, n, ask.route)).map((n) => {
    const a = all[n]!, p = pressure(a, ask.channel, now);
    // ручной порядок — только у аккаунтов, которые ведёт человек
    const rank = a.strategy || !ask.order ? -1 : ask.order.indexOf(n);
    return {
      account: n, rem: remainder(a, ask.channel, now), hours: Math.max(1, (due(a, ask.channel, now) - now) / HOUR_MS), pressure: p, mode: useOf(a, ask.channel).mode,
      ...(p > LATE + EPS ? { behind: true as const } : {}), ...(a.strategy ? { led: true as const } : {}), ...(rank >= 0 ? { rank } : {}),
      ...(open(a, ask.channel, now) ? {} : { until: usableAt(a, ask.channel, now) }),
    };
  });
}

/** Выбор аккаунта новой или остывшей сессии: верхний на лестнице её канала и проекта. */
export const choose = (all: Record<string, Account>, ask: Ask, warm: Record<string, number>, now: number, skip?: (name: string) => boolean): Choice =>
  chooseAccount(facts(all, ask, now), warm, skip);

/** Аккаунты в порядке лестницы — как их возьмёт новая сессия: сначала открытые, сверху вниз; за ними закрытые. Для страницы: она ставит строки в этом порядке. */
export const ladder = (all: Record<string, Account>, ask: Ask, warm: Record<string, number>, now: number): string[] => orderAccounts(facts(all, ask, now), warm);

/** Контроллер: куда перевести тёплую сессию с аккаунта bound — или никуда; ответ — аккаунт и причина словами для строки истории. */
export const steer = (all: Record<string, Account>, ask: Ask, bound: string, warm: Record<string, number>, now: number, skip?: (name: string) => boolean): { account: string; why: string } | undefined =>
  steerAccount(facts(all, ask, now), bound, warm, skip);

/** Ближайший будущий сброс закрытого окна; Infinity — закрытых нет или аккаунт выключен: его сброса никто не ждёт. */
export const nextReset = (a: Account, now: number): number => (isOff(a) ? Infinity : Math.min(...Object.values(a.limits).filter((w) => w.used >= 1 && w.resets > now).map((w) => w.resets), Infinity));

/** Окна наружу: живые и недели каналов — у недели срок и темп, итог правила выбора: страница их только рисует; у недели, в которой у канала
 *  свой потолок, — сколько из неё этот канал потратил (fable). */
export function shown(a: Account, now: number): Array<{ name: string; used: number; resets?: number; at?: number; fable?: number; due?: number; pace?: number }> {
  const weeks = new Map(channelsOf(a).map((ch) => [WINDOWS[ch].week, ch]));
  const capped = channelsOf(a).map((ch) => WINDOWS[ch]).find((w) => w.cap);
  return [...new Set([...weeks.keys(), ...Object.keys(a.limits).filter((n) => live(a, n, now))])].map((n) => {
    const w = live(a, n, now), ch = weeks.get(n);
    return {
      name: n, used: w?.used ?? 0, ...(w?.resets ? { resets: w.resets } : {}), ...(w ? { at: w.at } : {}),
      ...(capped?.cap && n === capped.week ? { fable: capped.cap.share * used(a, capped.cap.name, now) } : {}),
      ...(ch ? { due: due(a, ch, now), pace: pace(a, ch, now) } : {}),
    };
  });
}

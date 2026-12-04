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
import { channelDue as due, channelFact, channelOf, channelOpen as open, channelPace as pace, channelPressure as pressure, channelRemainder as remainder, channelUse as useOf, chooseAccount, kindChannels as channelsOf, LATE, liveWindow as live, manualRank, orderAccounts, routeAllows, steerAccount, WINDOWS, type AccountSeen, type Candidate as Seated, type Channel, type Choice as Picked, type LimitWindow, type Rung } from "@sb/protocol";

// Расчёт фактов канала из окон — правило договора: его же зовёт служба ключей. Здесь — имена, которыми им пользуется модуль аккаунтов.
export { channelOf, channelsOf, due, LATE, open, pace, pressure, remainder, useOf };

export type Window = LimitWindow;
/** Запись аккаунта — аккаунт глазами хозяина окон: форма договора. */
export type Account = AccountSeen;
/** К каким аккаунтам подключён проект: под стратегией целиком либо названные. */
export type Route = { strategy?: boolean; accounts: string[] };

export const FIVE = "five_hour", WEEK = "seven_day", FABLE = "seven_day_overage_included";
/** Имя окна в заголовках Claude → имя окна. */
const HEADER: Record<string, string> = { "5h": FIVE, "7d": WEEK, "7d_oi": FABLE };
const UNIFIED = "anthropic-ratelimit-unified";
const HOUR_MS = 3_600_000;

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

const used = (a: Account, name: string, now: number) => live(a, name, now)?.used ?? 0;

/** Аккаунт выключен человеком: все его каналы выключены — флот им не пользуется вовсе, токен машина не берёт. */
export const isOff = (a: Pick<Account, "channels" | "kind"> | undefined): boolean => !!a && channelsOf(a).every((ch) => useOf(a, ch).mode === "off");

/** Открыт ли аккаунт проекту сессии: подключения нет — любой; «стратегия» — только аккаунты под ней; список — только названные аккаунты без стратегии. */
export const routed = (a: Account, name: string, route?: Route): boolean => routeAllows(route, name, !!a.strategy);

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
    const a = all[n]!, { pull: _pull, ...fact } = channelFact(a, ask.channel, now), rank = manualRank(a, n, ask.order);
    return {
      account: n, rem: remainder(a, ask.channel, now), hours: Math.max(1, (due(a, ask.channel, now) - now) / HOUR_MS), ...fact,
      ...(a.strategy ? { led: true as const } : {}), ...(rank !== undefined ? { rank } : {}),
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

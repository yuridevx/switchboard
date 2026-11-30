// Правила выбора аккаунта Claude: чистые функции над записью аккаунта. Время — мс, доли — 0..1.
// Числа окон — только из заголовков ответа Claude: в них весь расход аккаунта, и флота, и вне флота. Порога ниже ста нет: аккаунт работает до отказа.
// Аккаунт — два канала, Fable и обычные модели: оба тратят одну неделю, у Fable в ней свой потолок. У канала режим — ступень аккаунта в выборе.
// Лестница выбора: режим канала → хочет ли аккаунт тратиться (стоит в ручном порядке или отстаёт от темпа) → аккаунт под стратегией раньше остальных →
// ручной порядок либо отставание. Отставание — одна величина: остаток, делённый на оставшуюся долю окна аккаунта; выше порога — аккаунт отстаёт от темпа.
// Контроллер (steer) — то же правило для тёплой сессии: она уходит на аккаунт выше по лестнице. Своего учёта расхода у него нет:
// потратили — счётчик Claude вырос — аккаунт догнал темп — ступень снята. Так он сам подстраивается и под расход вне флота.
import { channelOf, type Channel, type ChannelMode, type ChannelUse } from "@sb/protocol";

export { channelOf };

/** Окно лимита: used — доля; resets — час сброса, мс (0 — неизвестен); at — когда пришло. */
export type Window = { used: number; resets: number; at: number };
/** Запись аккаунта; имя записи — почта. tail — хвост значения ключа: сменился — токен новый. channels — режимы каналов из списка ключей.
 *  strategy — аккаунт ведёт стратегия подписок: окно, за которое надо потратить его лимит (от последнего обнуления счётчика до ближайшего);
 *  не названо — аккаунт ведёт человек, окно — неделя по часу сброса. */
export type Account = { ok: boolean; why?: string; tail?: string; channels?: Partial<Record<Channel, ChannelUse>>; strategy?: { from: number; to: number }; limits: Record<string, Window> };
/** К каким аккаунтам подключён проект: под стратегией целиком либо названные. */
export type Route = { strategy?: boolean; accounts: string[] };

export const FIVE = "five_hour", WEEK = "seven_day", FABLE = "seven_day_overage_included";
/** Имя окна в заголовках Claude → имя окна. */
const HEADER: Record<string, string> = { "5h": FIVE, "7d": WEEK, "7d_oi": FABLE };
const UNIFIED = "anthropic-ratelimit-unified";
/** Потолок Fable в неделе: окно Fable — половина недели (заголовок fallback-percentage Claude). */
export const CAP = 0.5;
const HOUR_MS = 3_600_000;
const WEEK_MS = 168 * HOUR_MS;
const EPS = 1e-9;
/** Порог отставания: аккаунт отстаёт от темпа, пока его остаток больше трёх четвертей оставшейся доли окна, — то есть он должен идти на треть
 *  быстрее ровной траты: работа приходит неровно, а несгоревший остаток дороже ранней траты. Решение агента 1 дек. (слово пользователя — «агрессивно»,
 *  без числа); проверено моделью host/test/controller.test.ts. */
export const LATE = 1 / 1.3;
/** Порог переноса тёплой сессии при равной ступени: тот аккаунт отстаёт в полтора раза сильнее. Без порога сессии качались бы между аккаунтами,
 *  идущими вровень, и каждый перенос стоил бы перезаписи кэша разговора. Решение агента 1 дек., проверено той же моделью. */
export const GAP = 1.5;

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

/** Остаток аккаунта для канала: доля недели, которую сессия канала может потратить. Fable ограничен ещё и своим окном. */
export function remainder(a: Account, channel: Channel, now: number): number {
  const week = 1 - used(a, WEEK, now);
  return channel === "fable" ? Math.min(week, CAP * (1 - used(a, FABLE, now))) : week;
}

/** Режим канала аккаунта. Записи нет — «по счёту»: правило одно для списка ключей и для записи машины. */
export const useOf = (a: Pick<Account, "channels">, channel: Channel): ChannelUse => a.channels?.[channel] ?? { mode: "auto" };

/** Аккаунт выключен человеком: оба канала выключены — флот им не пользуется вовсе, токен машина не берёт. */
export const isOff = (a: Pick<Account, "channels"> | undefined): boolean => !!a && useOf(a, "fable").mode === "off" && useOf(a, "other").mode === "off";

/** Открыт каналу: токен принят, канал не выключен, пять часов и неделя не выбраны, остаток есть. Сессии Fable нужно ещё и открытое окно Fable. */
export function open(a: Account | undefined, channel: Channel, now: number): boolean {
  if (!a?.ok || useOf(a, channel).mode === "off" || used(a, FIVE, now) >= 1 || used(a, WEEK, now) >= 1) return false;
  return remainder(a, channel, now) > EPS;
}

/** Когда аккаунт снова открыт каналу: самый поздний сброс окон, которые его держат; 0 — открыт, канал выключен, токен не принят или сброс неизвестен. */
export function usableAt(a: Account, channel: Channel, now: number): number {
  if (!a.ok || useOf(a, channel).mode === "off" || open(a, channel, now)) return 0;
  const at = (name: string) => live(a, name, now)?.resets ?? 0;
  return Math.max(used(a, FIVE, now) >= 1 ? at(FIVE) : 0, used(a, WEEK, now) >= 1 ? at(WEEK) : 0, channel === "fable" && used(a, FABLE, now) >= 1 ? at(FABLE) : 0);
}

/** Окно аккаунта — отрезок, за который надо потратить его лимит: названное стратегией, иначе неделя по часу сброса;
 *  неделя не начата или машина ещё не видела ответа аккаунта — полные 168 часов от сейчас. */
export function span(a: Account, now: number): { from: number; to: number } {
  if (a.strategy && a.strategy.to > now) return a.strategy;
  const w = live(a, WEEK, now);
  return w && w.resets ? { from: w.resets - WEEK_MS, to: w.resets } : { from: now, to: now + WEEK_MS };
}

/** Отставание канала: остаток, делённый на оставшуюся долю окна. 1 — тратится ровно; больше — медленнее; меньше — с опережением.
 *  Счётчик — из ответа Claude, поэтому расход вне флота уже в нём. */
export function lag(a: Account, channel: Channel, now: number): number {
  const { from, to } = span(a, now);
  return (remainder(a, channel, now) * (to - from)) / Math.max(HOUR_MS, to - now);
}

/** Аккаунт отстаёт от темпа: его неделя тратится медленнее порога. */
export const behind = (a: Account, now: number): boolean => lag(a, "other", now) > LATE + EPS;

/** Темп — та же граница долей недели: сколько должно быть потрачено к этому часу, чтобы аккаунт не отставал. Для страницы: она рисует черту. */
export function pace(a: Account, now: number): number {
  const { from, to } = span(a, now);
  return Math.max(0, 1 - (LATE * Math.max(HOUR_MS, to - now)) / (to - from));
}

/** Открыт ли аккаунт проекту сессии: подключения нет — любой; «стратегия» — только аккаунты под ней; список — только названные аккаунты без стратегии. */
export const routed = (a: Account, name: string, route?: Route): boolean => !route || (route.strategy ? !!a.strategy : !a.strategy && route.accounts.includes(name));

/** Чья сессия спрашивает: её канал, подключение её проекта и ручной порядок аккаунтов вне плана. */
export type Ask = { channel: Channel; route?: Route; order?: string[] };
/** Кандидат — строка решения: остаток, часы до конца окна, тёплые сессии аккаунта на машине; lag — отставание; score — оно же, делённое на (1 + тёплые):
 *  по нему выбирает новая сессия. step — ступень лестницы; mode, behind, led (аккаунт под стратегией) и rank — из чего она сложена. */
export type Candidate = { account: string; rem: number; hours: number; warm: number; lag: number; score: number; step: number; mode: ChannelMode; behind?: true; led?: true; rank?: number };
/** Решение: лучший аккаунт; wait — открытых нет: когда ближайший откроется, мс. */
export type Choice = { account?: string; candidates: Candidate[]; wait?: number };

const TIER: Record<ChannelMode, number> = { off: -1, auto: 0, first: 1, burn: 2 };
/** Ступени одного режима: по ним видно, что перенос между аккаунтами не меняет режим. */
const tier = (c: Candidate) => TIER[c.mode];

/** Кандидаты сессии: открытые её каналу и проекту, не пропущенные вызовом. */
function candidates(all: Record<string, Account>, ask: Ask, warm: Record<string, number>, now: number, skip: (name: string) => boolean): Candidate[] {
  return Object.keys(all).sort().filter((n) => !skip(n) && routed(all[n]!, n, ask.route) && open(all[n], ask.channel, now)).map((n) => {
    const a = all[n]!, mode = useOf(a, ask.channel).mode, w = warm[n] ?? 0, l = lag(a, ask.channel, now), late = behind(a, now);
    // ручной порядок — только у аккаунтов, которые ведёт человек
    const rank = a.strategy || !ask.order ? -1 : ask.order.indexOf(n);
    return {
      account: n, rem: remainder(a, ask.channel, now), hours: Math.max(1, (span(a, now).to - now) / HOUR_MS), warm: w, lag: l, score: l / (1 + w), mode,
      step: TIER[mode] * 4 + (rank >= 0 || late ? 2 : 0) + (a.strategy ? 1 : 0), ...(late ? { behind: true as const } : {}), ...(a.strategy ? { led: true as const } : {}), ...(rank >= 0 ? { rank } : {}),
    };
  });
}

/** Стоит ли x выше y на лестнице: ступень; при равной — ручной порядок, затем счёт; при равном счёте — у кого меньше тёплых. */
function above(x: Candidate, y: Candidate): boolean {
  if (x.step !== y.step) return x.step > y.step;
  if (x.rank !== undefined || y.rank !== undefined) return (x.rank ?? Infinity) < (y.rank ?? Infinity);
  return x.score > y.score + EPS || (Math.abs(x.score - y.score) <= EPS && x.warm < y.warm);
}

/** Выбор аккаунта новой или остывшей сессии: верхний на лестнице. Счёт — отставание, делённое на (1 + тёплые сессии): занятый аккаунт уступает свободному,
 *  и сессии, открытые разом, расходятся по аккаунтам сами. */
export function choose(all: Record<string, Account>, ask: Ask, warm: Record<string, number>, now: number, skip: (name: string) => boolean = () => false): Choice {
  const list = candidates(all, ask, warm, now, skip);
  const best = list.reduce<Candidate | undefined>((b, c) => (!b || above(c, b) ? c : b), undefined);
  if (best) return { account: best.account, candidates: list };
  // час сброса — по всем аккаунтам, открытым проекту: пропущенный в этом вызове откроется тем же сбросом
  const times = Object.keys(all).filter((n) => routed(all[n]!, n, ask.route)).map((n) => usableAt(all[n]!, ask.channel, now)).filter((t) => t > now);
  return { candidates: list, ...(times.length ? { wait: Math.min(...times) } : {}) };
}

/** Аккаунты в порядке лестницы — как их возьмёт новая сессия: сначала открытые, сверху вниз; за ними закрытые. Для страницы: она ставит строки в этом порядке. */
export function ladder(all: Record<string, Account>, ask: Ask, warm: Record<string, number>, now: number): string[] {
  const top = candidates(all, ask, warm, now, () => false).sort((x, y) => (above(x, y) ? -1 : above(y, x) ? 1 : 0)).map((c) => c.account);
  return [...top, ...Object.keys(all).sort().filter((n) => !top.includes(n))];
}

/** Контроллер: куда перевести тёплую сессию с аккаунта bound — или никуда. Сессия уходит вверх по лестнице и никогда вниз:
 *  на аккаунт с режимом выше; при том же режиме — на стоящий выше в ручном порядке либо на отстающий от темпа, чей счёт больше в GAP раз.
 *  Счёт тот же, что у выбора новой сессии, — отставание, делённое на занятость: иначе выбор расселял бы сессии, а перенос сгонял обратно.
 *  На аккаунт, который идёт по темпу, сессию не переводят: его лимит не сгорит и так, а перенос стоит перезаписи кэша.
 *  Толпой на один аккаунт сессии не уйдут: каждая перенесённая занимает его в счёте, и следующей он уже не так выгоден.
 *  Ответ — аккаунт и причина словами для строки истории. */
export function steer(all: Record<string, Account>, ask: Ask, bound: string, warm: Record<string, number>, now: number, skip: (name: string) => boolean = () => false): { account: string; why: string } | undefined {
  const list = candidates(all, ask, warm, now, skip);
  const me = list.find((c) => c.account === bound);
  if (!me) return undefined;
  const better = (x: Candidate): string | undefined => {
    if (tier(x) !== tier(me)) return tier(x) > tier(me) ? `режим «${x.mode === "burn" ? "выжечь" : "первым"}»` : undefined;
    if (x.rank !== undefined && me.rank !== undefined) return x.rank < me.rank ? "выше в порядке траты" : undefined;
    return x.behind && x.step >= me.step && x.score > GAP * me.score + EPS ? "отстаёт от темпа" : undefined;
  };
  const to = list.filter((c) => c.account !== bound && better(c)).reduce<Candidate | undefined>((b, c) => (!b || above(c, b) ? c : b), undefined);
  return to ? { account: to.account, why: better(to)! } : undefined;
}

/** Ближайший будущий сброс закрытого окна; Infinity — закрытых нет или аккаунт выключен: его сброса никто не ждёт. */
export const nextReset = (a: Account, now: number): number => (isOff(a) ? Infinity : Math.min(...Object.values(a.limits).filter((w) => w.used >= 1 && w.resets > now).map((w) => w.resets), Infinity));

/** Окна наружу: живые; у недели — сколько из неё потратил Fable. */
export function shown(a: Account, now: number): Array<{ name: string; used: number; resets?: number; at: number; fable?: number }> {
  return Object.keys(a.limits).filter((n) => live(a, n, now)).map((n) => {
    const w = a.limits[n]!;
    return { name: n, used: w.used, ...(w.resets ? { resets: w.resets } : {}), at: w.at, ...(n === WEEK ? { fable: CAP * used(a, FABLE, now) } : {}) };
  });
}

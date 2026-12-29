// Лестница аккаунтов: кто открыт, кто горяч и кого брать. Правило, а не договор: зовут его служба ключей, посредник и страница.
import { type AccountKind, Channel, ChannelMode, ChannelUse, CLAUDE, EVERY, isProvider, type KeyRow, KIND_CHANNELS, KINDS, Ladder, LadderChannel, Limit, Pool, ProjectRoute, WINDOWS } from "./keys.ts";

/** Факт лестницы — аккаунт в канале и проекте одной сессии: строка лестницы службы, уже отобранная под её канал и подключение её проекта.
 *  Открыт — режим не «выключен» и until не назван; горяч — назван hotUntil. Часы until и hotUntil, которые уже прошли, машина снимает сама:
 *  правило сравнения часов не знает. */
export type Rung = Omit<LadderChannel, "pull"> & { account: string };
/** Кандидат — открытый факт с тем, что знает только машина: warm — тёплые сессии аккаунта на ней; score — квадрат давления, делённый на (1 + тёплые):
 *  вдвое теснее — вчетверо важнее, занятый уступает свободному. */
export type Candidate<R extends Rung = Rung> = R & { warm: number; score: number };
/** Решение: лучший аккаунт; wait — взять некого: час, когда ближайший откроется, мс; why — чего ждут в этот час: kept — аккаунт закрыт
 *  запасом Fable; нет — сброса окна. */
export type Choice<R extends Rung = Rung> = { account?: string; candidates: Candidate<R>[]; wait?: number; why?: "kept" };
const SCORE_EPS = 1e-9;
const TIER: Record<ChannelMode, number> = { off: -1, auto: 0, first: 1 };
/** Во сколько раз счёт другого аккаунта выше своего, чтобы тёплая сессия перешла: разница меньше не стоит одного вызова без кэша. Прогон по
 *  вызовам 25–29 дек.: к сбросам сгорает 38 → 26 % недели, переездов тёплых — 9–12 в сутки (дизайн «Сначала то, что скоро сгорит»). */
const MOVE_GAP = 2;

/** Кандидаты сессии: открытые факты, не пропущенные вызовом, со счётом. */
function seated<R extends Rung>(rungs: R[], warm: Record<string, number>, skip: (name: string) => boolean): Candidate<R>[] {
  return rungs.filter((r) => r.mode !== "off" && r.until === undefined && !skip(r.account)).map((r) => {
    const w = warm[r.account] ?? 0;
    return { ...r, warm: w, score: (r.pressure * r.pressure) / (1 + w) };
  });
}

/** Счёт на сетке допуска: равными считаются счета одной клетки. Сравнение «разница меньше допуска» порядком не было бы: a ≈ b и b ≈ c
 *  при a < c — и итог сортировки зависел бы от порядка входа. */
const grid = (score: number) => Math.round(score / SCORE_EPS);
/** Порядок лестницы: режим; затем счёт; при равном счёте — у кого меньше тёплых. Меньше нуля — x выше y. */
const ladderOrder = (x: Candidate, y: Candidate): number => TIER[y.mode] - TIER[x.mode] || grid(y.score) - grid(x.score) || x.warm - y.warm;
/** Кандидаты в порядке, в каком их берёт новая сессия: не горячие выше горячих; внутри — по лестнице; горячие, равные на лестнице, — тот, что
 *  остынет раньше; равные во всём — по имени: итог не зависит от порядка входа. Порядок один — его берут и выбор, и строки страницы. */
const ranked = <R extends Rung>(list: Candidate<R>[]): Candidate<R>[] =>
  [...list].sort((x, y) => Number(x.hotUntil !== undefined) - Number(y.hotUntil !== undefined) || ladderOrder(x, y) || (x.hotUntil ?? 0) - (y.hotUntil ?? 0) || (x.account < y.account ? -1 : x.account > y.account ? 1 : 0));

/** Одно правило выбора аккаунта на флот: его зовут машина — с тёплыми сессиями, для рассадки, — и служба ключей — без них, для порядка строк страницы.
 *  Вход — факты лестницы, а не окна: давление, «закрыт до» и «остынет в» считает хозяин окон.
 *  own — аккаунт тёплой сессии: она переходит, только когда не горячий аккаунт стоит режимом выше или его счёт больше её собственного в MOVE_GAP раз, —
 *  перенос стоит вызова без кэша. Новая, остывшая или лишившаяся аккаунта сессия (own не назван либо закрыт) берёт верхний.
 *  Горячий аккаунт — его пять часов идут быстрее времени — сессию не получает: сверх окна он не отдаст. Среди не горячих — верхний на лестнице:
 *  в счёте давление делится на (1 + тёплые сессии), занятый уступает свободному, и сессии, открытые разом, расходятся по аккаунтам сами.
 *  Все кандидаты горячие — берётся горячий по той же лестнице: режим, счёт с тёплыми сессиями машины — сессии расходятся по аккаунтам, а не
 *  садятся на один; среди равных — тот, что остынет раньше. «Горяч» выбирает
 *  между аккаунтами и сессию не запирает: открытый аккаунт отдаёт своё окно до конца, а закрывает его только выбранное окно (слово владельца
 *  16 дек.: единственный открытый аккаунт в начале окна горяч от малого расхода, и отказ «горячие» дёргал всю работу). Открытых нет — ждать
 *  часа, когда первый откроется.
 *  skip — аккаунты, которые этот вызов уже пробовал или машина сейчас взять не может. Час ожидания — по всем фактам: пропущенный в этом вызове
 *  откроется тем же сбросом. */
export function chooseAccount<R extends Rung>(rungs: R[], warm: Record<string, number> = {}, skip: (name: string) => boolean = () => false, own?: string): Choice<R> {
  const list = seated(rungs, warm, skip), best = ranked(list)[0], mine = list.find((c) => c.account === own);
  const better = !mine || !best || (best.hotUntil === undefined && (TIER[best.mode] > TIER[mine.mode] || (best.mode === mine.mode && best.score > mine.score * MOVE_GAP)));
  if (best) return { account: better ? best.account : mine.account, candidates: list };
  const hours = rungs.filter((r) => r.mode !== "off" && r.until).map((r) => ({ at: r.until!, ...(r.kept ? { why: "kept" as const } : {}) })).sort((x, y) => x.at - y.at);
  return { candidates: list, ...(hours[0] ? { wait: hours[0].at, ...(hours[0].why ? { why: hours[0].why } : {}) } : {}) };
}

/** Аккаунты в порядке лестницы — как их возьмёт новая сессия: сначала открытые и не горячие, сверху вниз; за ними горячие; за ними остальные в порядке входа. */
export function orderAccounts(rungs: Rung[], warm: Record<string, number> = {}): string[] {
  const open = ranked(seated(rungs, warm, () => false)).map((c) => c.account);
  return [...open, ...rungs.map((r) => r.account).filter((n) => !open.includes(n))];
}
/* ===== Факты лестницы из окон: одно правило на флот — его зовут служба ключей и машина ===== */

/** Окно лимита: used — доля; resets — час сброса, мс (0 — неизвестен); at — когда пришло. over — окно названо выбранным в ответе, которым провайдер
 *  не отказал по лимиту: аккаунт отвечает сверх окна (ChatGPT на кредитах сверх подписки). Такое окно — измерение для человека: аккаунт оно не закрывает
 *  и канал не закрывает, а в счёте лестницы остаток такого окна — 0; закрывает отказ 429 — он приходит окном без over. Ставит посредник у вида без пробы (PROBED).
 *  zero — час, когда окно стало нетронутым (первый ответ с used 0), мс: его помнит служба ключей. Провайдер обнуляет неделю и посреди цикла,
 *  час сброса при этом прежний. */
export type LimitWindow = { used: number; resets: number; at: number; over?: true; zero?: number };
/** Аккаунт глазами хозяина окон; имя записи — почта. kind — вид аккаунта: не назван — Claude. tail — версия значения ключа: сменилась — вход новый.
 *  channels — режимы каналов. paid — до какого часа оплачена подписка аккаунта Claude: к нему тратится лимит последней недели, после него аккаунт
 *  закрыт, пока план не назовёт новый. keep — метка «беречь Fable»: обычные модели не трогают остаток недели, который нужен окну Fable. */
export type AccountSeen = { ok: boolean; why?: string; refusedAt?: number; kind?: AccountKind; tail?: string; channels?: Partial<Record<Channel, ChannelUse>>; paid?: number; keep?: boolean; limits: Record<string, LimitWindow> };
const HOUR_MS = 3_600_000;
const FIVE_MS = 5 * HOUR_MS;
/** Сколько длится длинное окно канала, мс: неделя, у Kimi — месяц. Аккаунты сравниваются внутри канала, поэтому мера у вида своя. */
const longMs = (channel: Channel) => EVERY[WINDOWS[channel].every].ms;
/** Начало окна по часу его сброса: месяц — календарный. */
const beganAt = (channel: Channel, resets: number) => (WINDOWS[channel].every === "month" ? new Date(resets).setUTCMonth(new Date(resets).getUTCMonth() - 1) : resets - longMs(channel));
const EPS = 1e-9;
/** Черта темпа для страницы: аккаунт недобирает, пока его давление выше трёх четвертей давления нетронутой обычной недели, — то есть он должен идти на треть
 *  быстрее ровной траты: работа приходит неровно, а несгоревший остаток дороже ранней траты. Решение агента 1 дек. (слово пользователя — «агрессивно»,
 *  без числа); проверено моделью host/test/controller.test.ts. */
const LATE = 1 / 1.3;

/** Окна своего потолка каналов: имя окна → его доля недели и имя этой недели. */
const CAPS: Record<string, { share: number; week: string }> = Object.fromEntries(Object.values(WINDOWS).flatMap((w) => (w.cap ? [[w.cap.name, { share: w.cap.share, week: w.long }]] : [])));
/** Окно, чей сброс ещё не прошёл. Окно своего потолка провайдер называет не в каждом ответе, и его запись переживает сброс недели: запись старше
 *  свежей записи недели, по которой канал потратил больше всей недели (доля потолка × окно > неделя), живой не считается — потолок нетронут. */
const liveWindow = (a: Pick<AccountSeen, "limits">, name: string, now: number): LimitWindow | undefined => {
  const w = a.limits[name], fresh = (x?: LimitWindow) => (x && (x.resets === 0 || x.resets > now) ? x : undefined);
  const cap = CAPS[name], week = cap && fresh(a.limits[cap.week]);
  return week && w && w.at < week.at && cap.share * w.used > week.used + EPS ? undefined : fresh(w);
};
/** Два чтения одного окна. Потрачено — для счёта лестницы: число как названо, и у окна over тоже: подписки в нём не осталось, остаток и давление — 0,
 *  аккаунт на кредитах идёт после аккаунтов с живой подпиской (решение дизайна «Ресурсы и план» 7 дек.: кредиты к сбросу недели не сгорают). */
const usedOf = (a: AccountSeen, name: string, now: number) => Math.min(1, liveWindow(a, name, now)?.used ?? 0);
/** Закрыто — окно выбрано и аккаунт сверх него не отвечает: окно over канал не закрывает. */
const shut = (a: AccountSeen, name: string, now: number) => { const w = liveWindow(a, name, now); return !!w && w.used >= 1 && !w.over; };
/** Не оплачен: подписка кончилась, а нового платежа нет. */
const unpaid = (a: Pick<AccountSeen, "paid">, now: number): boolean => a.paid !== undefined && a.paid <= now;
/** Канал отвечает сверх любого своего окна — пяти часов, недели или потолка: ответ сверх окна — кредиты, остатка подписки для счёта нет, а канал открыт. */
const beyond = (a: AccountSeen, channel: Channel, now: number) => { const w = WINDOWS[channel]; return [w.five, w.long, ...(w.cap ? [w.cap.name] : [])].some((n) => !!liveWindow(a, n, now)?.over); };

/** Каналы аккаунта — по его виду. */
const kindChannels = (a: Pick<AccountSeen, "kind">): readonly Channel[] => KIND_CHANNELS[a.kind ?? CLAUDE];
/** Режим канала аккаунта. Записи нет — «по счёту»: правило одно для списка ключей, лестницы и записи машины. */
const channelUse = (a: Pick<AccountSeen, "channels">, channel: Channel): ChannelUse => a.channels?.[channel] ?? { mode: "auto" };

/** Аккаунт выключен человеком: выключены все его каналы — его токеном к провайдеру не ходит никто. */
export const accountOff = (a: Pick<AccountSeen, "kind" | "channels">): boolean => kindChannels(a).every((ch) => channelUse(a, ch).mode === "off");
/** Провайдеры, из чьих каталогов выбирают модель: вид аккаунтов — один провайдер с общим каталогом, ключ провайдера — сам себе провайдер.
 *  Вид, чьи аккаунты человек выключил все, — не провайдер. */
export const providersOf = (keys: Pick<KeyRow, "name" | "protocol" | "channels">[]): string[] =>
  [...KINDS.filter((kind) => keys.some((k) => k.protocol === kind && !accountOff({ kind, channels: k.channels }))), ...keys.filter((k) => isProvider(k.protocol)).map((k) => k.name)];

/** Срок канала аккаунта — час, к которому надо потратить его лимит: час сброса длинного окна канала (недели, у Kimi — месяца);
 *  окно не начато или флот ещё не видел ответа аккаунта — вся его длина от сейчас. Подписка кончается раньше — срок её конец: за ним лимит не потратить. */
function channelDue(a: AccountSeen, channel: Channel, now: number): number {
  const w = liveWindow(a, WINDOWS[channel].long, now), reset = w && w.resets ? w.resets : now + longMs(channel);
  return a.paid !== undefined && a.paid > now ? Math.min(reset, a.paid) : reset;
}

/** Потолок, под который канал аккаунта держит запас: свой потолок соседнего канала той же недели — у аккаунта с меткой «беречь Fable». */
const keptCap = (a: AccountSeen, channel: Channel) =>
  a.keep && !WINDOWS[channel].cap ? kindChannels(a).map((ch) => WINDOWS[ch]).find((x) => x.cap && x.long === WINDOWS[channel].long)?.cap : undefined;

/** Длина ровной траты запаса — от начала недели до срока канала. Начало — час, когда неделя стала нетронутой: после сброса посреди
 *  цикла (22 дек.: 93 % → 0 за 48 ч до срока) целому окну Fable нужен весь его потолок, а не доля прошедшей недели. Флот этого часа не видел — срок минус неделя. */
function keptSpan(a: AccountSeen, channel: Channel, now: number): number {
  const zero = liveWindow(a, WINDOWS[channel].long, now)?.zero ?? 0;
  return Math.min(longMs(channel), channelDue(a, channel, now) - Math.min(now, zero));
}

/** Запас Fable — доля недели, которую обычные модели не трогают на аккаунте с меткой «беречь Fable»: не больше остатка недели, остатка окна Fable
 *  в долях недели и ровной траты его потолка от начала недели до срока — запас сжимается к сроку, и остаток, который Fable уже не успеет взять,
 *  достаётся обычным. У канала со своим потолком и у аккаунта без метки запаса нет. */
export function channelReserve(a: AccountSeen, channel: Channel, now: number): number {
  const w = WINDOWS[channel], cap = keptCap(a, channel);
  if (!cap) return 0;
  return Math.min(1 - usedOf(a, w.long, now), cap.share * (1 - usedOf(a, cap.name, now)), (cap.share * Math.max(0, channelDue(a, channel, now) - now)) / keptSpan(a, channel, now));
}

/** Остаток аккаунта для канала: доля недели канала, которую сессия может потратить. Канал со своим потолком ограничен ещё и его окном;
 *  обычным моделям остаток недели достаётся без запаса Fable. */
export function channelRemainder(a: AccountSeen, channel: Channel, now: number): number {
  const w = WINDOWS[channel];
  if (beyond(a, channel, now)) return 0;
  const week = 1 - usedOf(a, w.long, now);
  return w.cap ? Math.min(week, w.cap.share * (1 - usedOf(a, w.cap.name, now))) : week - channelReserve(a, channel, now);
}

/** Открыт каналу: канал есть у аккаунта этого вида, вход принят, канал не выключен, подписка оплачена, его пять часов и неделя не выбраны, остаток есть.
 *  Каналу со своим потолком нужно ещё и открытое окно потолка. */
export function channelOpen(a: AccountSeen | undefined, channel: Channel, now: number): boolean {
  const w = WINDOWS[channel];
  if (!a?.ok || !kindChannels(a).includes(channel) || channelUse(a, channel).mode === "off" || unpaid(a, now) || shut(a, w.five, now) || shut(a, w.long, now) || (w.cap && shut(a, w.cap.name, now))) return false;
  return beyond(a, channel, now) || channelRemainder(a, channel, now) > EPS;
}

/** Закрыт только запасом Fable: окна не выбраны и подписка оплачена, а остаток недели сохранён целиком. */
function channelKept(a: AccountSeen, channel: Channel, now: number): boolean {
  const w = WINDOWS[channel];
  return a.ok && channelUse(a, channel).mode !== "off" && !unpaid(a, now) && !shut(a, w.five, now) && !shut(a, w.long, now)
    && channelReserve(a, channel, now) > 0 && !channelOpen(a, channel, now);
}

/** Когда аккаунт снова открыт каналу, без новых ответов провайдера: самый поздний сброс окон, которые его держат; закрыт только запасом Fable —
 *  час, когда сжимающийся запас станет меньше остатка недели: срок − остаток недели × длина ровной траты ÷ доля потолка. Сброс недели — только когда выбрана
 *  сама неделя. 0 — открыт, канал выключен, вход не принят или сброс неизвестен. */
function channelUsableAt(a: AccountSeen, channel: Channel, now: number): number {
  if (!a.ok || !kindChannels(a).includes(channel) || channelUse(a, channel).mode === "off" || channelOpen(a, channel, now)) return 0;
  const w = WINDOWS[channel];
  if (channelKept(a, channel, now)) return channelDue(a, channel, now) - ((1 - usedOf(a, w.long, now)) * keptSpan(a, channel, now)) / keptCap(a, channel)!.share;
  const at = (name: string) => (shut(a, name, now) ? (liveWindow(a, name, now)?.resets ?? 0) : 0);
  return Math.max(at(w.five), at(w.long), w.cap ? at(w.cap.name) : 0);
}

/** Час, когда аккаунт остынет. Горяч — пять часов идут быстрее времени: потрачено больше, чем прошло от начала окна по черте до его конца или срока
 *  канала, что раньше; час — начало окна + потрачено × длина черты. Час уже прошёл — аккаунт остыл; конец пяти часов неизвестен — 0: не горяч. */
function channelHotUntil(a: AccountSeen, channel: Channel, now: number): number {
  const five = liveWindow(a, WINDOWS[channel].five, now);
  // пять часов over: стена пройдена, а аккаунт отвечает — не горяч
  if (!five?.resets || five.over) return 0;
  const start = five.resets - FIVE_MS;
  return start + five.used * Math.max(0, Math.min(five.resets, channelDue(a, channel, now)) - start);
}

/** Давление канала: остаток на оставшиеся до срока часы, в неделях своего потолка: 1 — нетронутая неделя (у канала со своим потолком — нетронутый
 *  потолок), та же корзина на 36 часов — 4,7. Счётчик — из ответа провайдера, поэтому расход вне флота уже в нём. */
const channelPressure = (a: AccountSeen, channel: Channel, now: number): number =>
  ((channelRemainder(a, channel, now) / (WINDOWS[channel].cap?.share ?? 1)) * longMs(channel)) / Math.max(HOUR_MS, channelDue(a, channel, now) - now);

/** Темп — черта долей недели: сколько должно быть потрачено к этому часу, чтобы давление недели не было выше LATE. Для страницы: она рисует черту
 *  и недобор до неё. */
export const channelPace = (a: AccountSeen, channel: Channel, now: number): number => Math.max(0, 1 - (LATE * Math.max(HOUR_MS, channelDue(a, channel, now) - now)) / longMs(channel));

/** Факты канала аккаунта на час now: режим, давление, «закрыт до» (0 — час неизвестен; поля нет — открыт), «остынет в» и час «все сюда».
 *  Нажатие «все сюда» — о неделе, в которую нажали: началась следующая — его в лестнице нет. Десять минут — нетронутой неделе Gemini: она
 *  начинается с первого вызова, а он приходит уже после нажатия. */
export function channelFact(a: AccountSeen, channel: Channel, now: number): LadderChannel {
  const use = channelUse(a, channel), hot = channelHotUntil(a, channel, now), resets = liveWindow(a, WINDOWS[channel].long, now)?.resets ?? 0;
  return {
    mode: use.mode, pressure: channelPressure(a, channel, now),
    ...(channelOpen(a, channel, now) ? {} : { until: channelUsableAt(a, channel, now), ...(channelKept(a, channel, now) ? { kept: true as const } : {}) }),
    ...(hot > now ? { hotUntil: hot } : {}), ...(use.pull && use.pull >= beganAt(channel, resets) - 10 * 60_000 ? { pull: use.pull } : {}),
  };
}

/** Лестница флота на час now — из записей хозяина окон: аккаунты по имени, каналы каждого — по его виду. */
export function ladderOf(accounts: Record<string, AccountSeen>, routes: ProjectRoute[], pools: Pool[], now: number): Ladder {
  return {
    at: now, routes, pools,
    accounts: Object.keys(accounts).sort().map((name) => {
      const a = accounts[name]!;
      return {
        name, kind: a.kind ?? CLAUDE, tail: a.tail ?? "", ok: a.ok, ...(a.why ? { why: a.why } : {}), ...(a.refusedAt !== undefined ? { refusedAt: a.refusedAt } : {}), seenAt: Math.max(0, ...Object.values(a.limits).map((w) => w.at)),
        channels: Object.fromEntries(kindChannels(a).map((ch) => [ch, channelFact(a, ch, now)])),
      };
    }),
  };
}

/** Строки лестницы под канал — все аккаунты флота с этим каналом, без отбора по проекту: порядок строк экрана. */
export function channelRungs(ladder: Ladder, channel: Channel): Rung[] {
  return ladder.accounts.flatMap((a) => {
    const c = a.channels[channel];
    if (!c) return [];
    const { pull: _pull, ...fact } = c;
    return [{ account: a.name, ...fact }];
  });
}

/** Что дано проекту сессии — слово отбора: all — все ресурсы; pools — ресурсы его пулов; none — у сессии нет проекта либо у проекта нет записи. */
export type Grant = { kind: "all" } | { kind: "pools"; names: Set<string> } | { kind: "none" };
export function grantOf(ladder: Pick<Ladder, "routes" | "pools">, project?: string): Grant {
  const r = project === undefined ? undefined : ladder.routes.find((x) => x.project === project);
  if (r?.all) return { kind: "all" };
  // пулы проекта разом: ресурс из двух его пулов в отборе один
  if (r?.pools) return { kind: "pools", names: new Set((ladder.pools ?? []).filter((p) => r.pools!.includes(p.name)).flatMap((p) => p.accounts)) };
  return { kind: "none" };
}

/** Доступен ли ресурс хоть одному проекту: проекту даны все ресурсы либо ресурс стоит в пуле, данном проекту. Недоступный никому
 *  машины не пробуют: вне пулов ресурс не трогается. */
export const reachable = (ladder: Pick<Ladder, "routes" | "pools">, name: string): boolean =>
  ladder.routes.some((r) => r.all || (ladder.pools ?? []).some((p) => r.pools?.includes(p.name) && p.accounts.includes(name)));

/** Строки лестницы под канал и проект одной сессии — вход общего правила выбора (chooseAccount): кандидаты сессии — ресурсы с её каналом
 *  из объединения пулов её проекта без повторов; проекту даны все — все. Сессия без проекта и проект без записи кандидатов не имеют. */
export function ladderRungs(ladder: Ladder, channel: Channel, project?: string): Rung[] {
  const grant = grantOf(ladder, project), rungs = channelRungs(ladder, channel);
  if (grant.kind === "none") return [];
  return grant.kind === "all" ? rungs : rungs.filter((r) => grant.names.has(r.account));
}
/* ===== Аккаунты флота для страницы и сессий: окна, срок и темп — итог правила службы ===== */

/** Окна аккаунта наружу: живые и недели каналов — у недели срок, темп, запас Fable и час «остынет в»; что закрыто — у окна и у полосы канала. */
export function accountLimits(a: AccountSeen, now: number): Limit[] {
  const weeks = new Map(kindChannels(a).map((ch) => [WINDOWS[ch].long, ch])), bars = new Set([...weeks.keys(), ...kindChannels(a).flatMap((ch) => WINDOWS[ch].cap?.name ?? [])]);
  return [...new Set([...weeks.keys(), ...Object.keys(a.limits).filter((n) => liveWindow(a, n, now))])].map((n) => {
    const w = liveWindow(a, n, now), ch = weeks.get(n);
    const reserve = ch ? channelReserve(a, ch, now) : 0, hot = ch ? channelHotUntil(a, ch, now) : 0;
    const full = shut(a, n, now), kept = !!ch && channelKept(a, ch, now), why = !bars.has(n) ? "" : unpaid(a, now) ? "не оплачен" : kept ? "запас Fable" : "";
    const opens = unpaid(a, now) ? 0 : kept ? channelUsableAt(a, ch, now) : full && w ? w.resets : 0;
    return {
      name: n, used: w?.used ?? 0, ...(w?.resets ? { resets: w.resets } : {}), ...(w ? { at: w.at } : {}), ...(full ? { full: true as const } : {}), ...(why ? { shut: why } : {}), ...(opens ? { opens } : {}),
      ...(ch ? { due: channelDue(a, ch, now), pace: channelPace(a, ch, now) } : {}),
      ...(reserve > EPS ? { reserve } : {}), ...(hot > now ? { hotUntil: hot } : {}),
    };
  });
}

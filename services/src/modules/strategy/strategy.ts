// План подписок ресурсов флота: аккаунтов Claude, ChatGPT, Antigravity и Kimi. Страница называет отрезок — план отдаёт по каждому ресурсу полосы его окон
// (полосы вида — функция договора barsOf), оплату и действующую запись подписки.
// Цикл «платёж и сразу кенсел» — только у Claude: подписка оплачена на месяц и кончается сама. Счётчики окон у пары «аккаунт и тариф» свои,
// сетка сбросов недели — одна на аккаунт и оплату не замечает. Месяц 10x начинают за 36 часов до сброса недели: он накрывает шесть недель счётчика —
// 36 часов до сброса, четыре полные недели и 36 часов после пятого сброса (слово пользователя 3 дек. 2026: «кенсел + 6 недель за 31 день»).
// Неделя, где 10x кончился, на его счётчике выжжена: следующий 10x — за 36 часов до сброса недели после неё, а между ними аккаунт идёт на 5x,
// чей счётчик не тронут (слово пользователя 8 дек. 2026; модель цикла — запись памяти проекта «Дизайн: ресурсы и план»). План называет шаги цикла:
// «купить 5x» в конец 10x и «повысить до 10x». У ChatGPT и Antigravity подписка продлевается сама: «оплачено до» — день продления, отметка на плане;
// срок траты и выбор она не меняет, ресурс после неё не закрывается (дизайн «Ресурсы и план», решение совета 6 дек. 2026).
// Шаги считаются из двух чисел ресурса — тарифа и «оплачено до»: их пишет любая запись покупки — счёт, границы руками, час платежа.
// Запись подписки — из счёта (текст PDF распознаётся целиком, слово пользователя 3 дек. 2026) или границы, записанные руками; у ресурса она одна —
// действующая — и лежит в записи ресурса у службы ключей: переезжает с ресурсом при переименовании; там же история записей — платежи
// прошлых недель на плане — и платежи, записанные часом: суммы у них нет, счёт того же дня и тарифа их заменяет. Своих записей у плана нет.
// Окна и шаги считаются на каждый запрос из часов сброса, которые называет провайдер, и нигде не хранятся.
// В час шага админам флота уходит уведомление: что купить и у какого аккаунта (слово пользователя 8 дек. 2026) — одно правило часов на ближайший шаг.
import { utcWord, barsOf, CLAUDE, errFields, Refusal, resourceLabel, resourceMail, Tier, type Bill, type PlanAccount, type PlanLane, type PlanStep, type PlanWindow, strategyGet, strategySet, strategyBill } from "@sb/protocol";
import { type Ctx, type Env, type Module, handle } from "../../env.ts";
import { line } from "../analytics/contract.ts";
import { drop, on, set } from "../clock/contract.ts";
import { addPay, paysOn, resources, setPaid, setSub, setTier, subsOn, type Resource, type Sub } from "../keys/contract.ts";
import { sendTo } from "../reach/contract.ts";
import { parse } from "./bill.ts";

const NAME = "strategy";
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** «Оплачено до» по записи подписки: конец дня (UTC), которым кончается её период, — назван день, часа нет; аккаунт открыт, пока подписка может идти.
 *   Срок was, записанный часом платежа внутри того же дня, точнее — остаётся он; срок ровно в полночь — от прежней записи, его запись сдвигает. */
export function billPaid(b: Pick<Bill, "end">, was?: number): number {
  const day = Date.parse(`${b.end}T00:00:00Z`);
  return was !== undefined && was > day && was < day + DAY ? was : day + DAY;
}
export const WEEK = 7 * DAY;
/** За сколько до сброса недели начинают месяц 10x: неделя 10x выжигается за 19–24 часа, когда флот берёт аккаунт первым (замер 1–8 дек. 2026);
 *  в модели цикла 24 и 36 часов дают ту же работу, 48 — хуже. Такой длины первое окно 10x после шага. */
export const BURN = 36 * HOUR;

/** То же число через by месяцев, тот же час (UTC); числа нет — последний день месяца. */
function shift(t: number, by: number): number {
  const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth() + by;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes());
}
/** До какого часа оплачивает один платёж, сделанный в час t. */
export const addMonth = (t: number): number => shift(t, 1);
/** Обратная к addMonth: начало периода, оплаченного до t. */
export const subMonth = (t: number): number => shift(t, -1);
/** Шаг сбросов длинного окна: k-й сброс от названного часа и сколько их прошло к часу t (для месяца — с запасом в один назад). */
type Step = { at(resets: number, k: number): number; past(resets: number, t: number): number };
const WEEKLY: Step = { at: (r, k) => r + k * WEEK, past: (r, t) => Math.floor((t - r) / WEEK) };
/** Месяц подписки (Kimi): то же число следующего месяца. */
const MONTHLY: Step = { at: shift, past: (r, t) => Math.floor((t - r) / (31 * DAY)) - 1 };
/** Первый сброс строго после t и сброс перед ним: сбросы идут от названного часа своим шагом. */
function around(resets: number, t: number, step: Step): [last: number, next: number] {
  let k = step.past(resets, t);
  while (step.at(resets, k + 1) <= t) k++;
  return [step.at(resets, k), step.at(resets, k + 1)];
}
const nextReset = (resets: number, t: number, step: Step = WEEKLY): number => around(resets, t, step)[1];
/** Отрезок, разложенный на окна лимита: границы — сбросы и края отрезка. tier — окна фазы 5x. */
function lay(resets: number, from: number, to: number, tier?: Tier, step?: Step): PlanWindow[] {
  const out: PlanWindow[] = [];
  for (let a = from; a < to; ) {
    const b = Math.min(nextReset(resets, a, step), to);
    out.push({ from: a, to: b, ...(tier ? { tier } : {}) });
    a = b;
  }
  return out;
}

/** Час следующего 10x аккаунта Claude, чей 10x кончился в час end: за BURN до сброса недели, идущей после той, где он кончился, — её счётчик 10x
 *  выжжен, до её сброса повышение вернёт прежние числа. Час прошёл, а записи подписки нет — шаг стоит до своего сброса, потом переходит на неделю. */
export function tenHour(resets: number, end: number, now: number): number {
  let reset = nextReset(resets, end) + WEEK;
  while (reset <= now) reset += WEEK;
  return reset - BURN;
}

/** Фазы цикла оплаты Claude: end — конец 10x, five — конец окон 5x, ten — час следующего 10x. */
type Cycle = { end: number; five: number; ten: number };

/** Недели окна на отрезке: сбросы идут от названного часа resets шагом в неделю — и в прошлое; каждая неделя, что задевает отрезок, — целиком.
 *  Час не назван — окон нет. cut — цикл оплаты Claude: недели 10x до конца 10x (последнюю режет он), от него до конца 5x — окна 5x, от часа 10x
 *  на месяц — прогноз 10x; между концом 5x и часом 10x окон нет. days — длина окна полосы: у Kimi — месяц подписки. Сетка сбросов прежняя, пока провайдер после платежа не назовёт час заново. */
export function weeks(resets: number | undefined, from: number, to: number, cut?: Cycle, days: 7 | 30 = 7): PlanWindow[] {
  if (!resets || to <= from) return [];
  const step = days === 30 ? MONTHLY : WEEKLY, a = around(resets, from, step)[0], b = nextReset(resets, to - 1, step);
  if (!cut) return lay(resets, a, b, undefined, step);
  return [...lay(resets, a, Math.min(cut.end, b)), ...lay(resets, cut.end, cut.five, "5x"), ...lay(resets, cut.ten, addMonth(cut.ten))].filter((w) => w.to > from && w.from < to);
}

/** Час сброса недели аккаунта Claude — сетка его цикла оплаты. */
const leadOf = (a: Resource): number | undefined => a.resets[barsOf(CLAUDE).find((x) => x.five)!.name];

/** Цикл аккаунта Claude — из тарифа ресурса и «оплачено до»; запись подписки не читается. Конец 10x: у аккаунта на 10x — «оплачено до»;
 *  у аккаунта на 5x — начало его оплаченного периода, «оплачено до» минус месяц: 5x покупают сразу после конца 10x, прошлых записей план не хранит.
 *  Из счёта начало выходит концом дня покупки, из часа платежа — её часом: 5x, купленный в день сброса недели после сброса, не ставит шаг
 *  в неделю, где кончился 10x. Сетка — сбросы его полосы недели. Окна 5x идут до часа 10x; у аккаунта на 5x, чей шаг «10x» пропущен, —
 *  до «оплачено до»: после него аккаунт не берут. Тарифа, срока или часа сброса нет — цикла нет. */
function cycleOf(a: Resource, now: number): Cycle | undefined {
  const lead = leadOf(a);
  if (a.kind !== CLAUDE || !a.tier || !a.paid || !lead) return undefined;
  const end = a.tier === "5x" ? subMonth(a.paid) : a.paid;
  const ten = tenHour(lead, end, now);
  return { end, five: a.tier === "5x" ? Math.min(ten, a.paid) : ten, ten };
}

/** Шаги цикла оплаты аккаунта Claude: на 10x — «5x» в конец 10x и «10x» в час следующего 10x; на 5x — один шаг «10x». Цикла нет — шагов нет. */
function stepsOf(a: Resource, cut: Cycle | undefined): PlanStep[] | undefined {
  return cut && [...(a.tier === "5x" ? [] : [{ at: cut.end, tier: "5x" as const }]), { at: cut.ten, tier: "10x" }];
}

/** План ресурса на отрезке. */
function planOf(a: Resource, from: number, to: number, now: number, past: Sub[] = [], hours: PlanStep[] = []): PlanAccount {
  // у Claude срок — в записи ресурса; у остальных видов — день продления из записи подписки
  const paid = a.kind === CLAUDE ? a.paid : a.sub ? billPaid(a.sub) : undefined;
  const cut = cycleOf(a, now);
  const steps = stepsOf(a, cut);
  const lanes = barsOf(a.kind).map((x): PlanLane => ({ name: x.name, windows: weeks(a.resets[x.name], from, to, cut, x.days) }));
  const { at: _at, ...bill } = a.sub ?? ({} as Sub);
  // действующая запись — тоже платёж: положенная до появления истории записей, стоит только в ресурсе
  const own = a.sub && a.sub.start >= day(from) && a.sub.start <= day(to - 1) && !past.some((b) => b.start === a.sub!.start);
  const subs = own ? [...past, a.sub!] : past;
  const pays = hours.filter((h) => !subs.some((b) => b.start === day(h.at) && b.tier === h.tier));
  return { account: a.name, lanes, ...(paid ? { paid } : {}), ...(steps ? { steps } : {}), ...(a.sub ? { bill: { account: a.name, ...bill } } : {}), ...(subs.length ? { bills: subs.map(({ at: _at, ...b }) => ({ account: a.name, ...b })) } : {}), ...(pays.length ? { pays } : {}) };
}

/** Строка о плане — в журнал аккаунтов. Сбой истории записи плана не мешает: причина — в журнале службы. */
const story = (c: Pick<Ctx, "env" | "fetch" | "log">, fleet: string, account: string, text: string, data: Record<string, unknown>): Promise<void> =>
  line(c.env, c.fetch, fleet, { file: NAME, msg: "account.use", account, kind: "plan", text: `${resourceLabel(account)}: ${text}`, data })
    .catch((e: unknown) => c.log.warn("строка истории о плане не записалась", { module: NAME, account, ...errFields(e) }));

/** Запись подписки ресурса — из счёта или руками. Старшинство одно: действует запись с более поздним началом периода, при равном — записанная
 *  позже; запись с началом раньше действующей — отказ. У Claude тариф 5x или 10x идёт в ресурс, а запись, чей период ещё идёт, называет «оплачено до»,
 *  если срока нет или он раньше конца периода: срок двигает следующий платёж или счёт.
 *  Строка в журнал аккаунтов — кто записал. Ответ — запись и срок аккаунта Claude после неё. */
async function record(ctx: Ctx, a: Resource, rec: Omit<Sub, "at" | "by">): Promise<{ bill: Bill; paid?: number }> {
  if (a.sub && rec.start < a.sub.start) throw new Refusal("stale", `у ресурса ${a.name} действует запись с началом периода ${a.sub.start} — позже этой (${rec.start}): запись не принята`);
  const tier = a.kind === CLAUDE ? Tier.safeParse(rec.tier) : undefined;
  if (tier && !tier.success) throw new Refusal("bad_input", `тариф аккаунта Claude — 5x или 10x, назван ${rec.tier}`);
  const w = { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log };
  const sub: Sub = { ...rec, by: ctx.who.addr, at: Date.now() };
  await setSub(ctx.env, ctx.fleet, w, a.name, sub);
  if (tier) await setTier(ctx.env, ctx.fleet, w, a.name, tier.data);
  const end = a.kind === CLAUDE ? billPaid(sub, a.paid) : 0;
  const paid = end > sub.at && (a.paid === undefined || a.paid < end) ? end : undefined;
  if (paid) await setPaid(ctx.env, ctx.fleet, w, a.name, paid);
  const what = rec.invoice ? `счёт ${rec.invoice}` : "границы подписки";
  await story(ctx, ctx.fleet, a.name, `${what} · ${rec.start} — ${rec.end} · ${rec.tier} · ${rec.amount} ${rec.currency} · ${ctx.who.addr}`, { by: ctx.who.addr, ...(rec.invoice ? { invoice: rec.invoice } : {}), start: rec.start, end: rec.end, ...(paid ? { paid } : {}) });
  await remind(ctx.env, ctx.fleet);
  const { at: _at, ...bill } = sub;
  const now = paid ?? a.paid;
  return { bill: { account: a.name, ...bill }, ...(now ? { paid: now } : {}) };
}

/** День часа (UTC), ГГГГ-ММ-ДД. */
const day = (t: number): string => new Date(t).toISOString().slice(0, 10);

/** Напоминание о шаге — одно разовое правило часов на ближайший будущий час шага всех аккаунтов Claude; у шага «10x», чей час прошёл без записи
 *  покупки, это его час через неделю. Час шага лежит и во вводе правила: по нему срабатывание узнаёт, что шаг с тех пор сдвинулся.
 *  Будущих шагов нет — правила нет. Зовётся после каждой записи покупки и первым делом срабатывания. */
async function remind(env: Env, fleet: string): Promise<void> {
  const now = Date.now();
  const hours = (await resources(env, fleet)).flatMap((a) => stepsOf(a, cycleOf(a, now)) ?? []).map((s) => (s.at <= now && s.tier === "10x" ? s.at + WEEK : s.at)).filter((at) => at > now);
  if (hours.length) await set(env, fleet, { id: NAME, kind: NAME, at: Math.min(...hours), input: { at: Math.min(...hours) } });
  else await drop(env, fleet, { id: NAME });
}

// срок напоминания: правило ставится заново до отправки — часы разовое правило уже сняли и упавшую работу не повторяют. Шагам, чей час после
// пересчёта тот же, что во вводе, — уведомление админам флота и строка журнала аккаунтов; шаг сдвинут записью покупки или новым часом сброса —
// уведомления нет, его новый час уже в правиле.
on(NAME, async (env, fleet, input, w) => {
  await remind(env, fleet);
  const at = (input as { at?: number } | undefined)?.at, now = Date.now();
  const due = (await resources(env, fleet)).flatMap((a) => (stepsOf(a, cycleOf(a, now)) ?? []).filter((s) => s.at === at).map((s) => ({ a, s })));
  if (!due.length) return;
  const admins = await w.platform.admins(fleet);
  for (const { a, s } of due) {
    const reset = utcWord(s.tier === "10x" ? s.at + BURN : nextReset(leadOf(a)!, s.at));
    const text = `${s.tier === "5x" ? "купить 5x" : "повысить до 10x"}, кенсел сразу · сброс недели ${reset}`;
    const sent = await Promise.all(admins.map((to) => sendTo({ env, fleet, platform: w.platform, fetch: w.fetch, log: w.log }, { to, title: resourceLabel(a.name), text, kind: "alert", subject: a.name, force: true })));
    await story({ env, fetch: w.fetch, log: w.log }, fleet, a.name, `шаг плана — ${text} · уведомление: ${admins.join(", ")}`, { at: s.at, tier: s.tier, devices: sent.reduce((n, x) => n + x.devices.length, 0) });
  }
});

export const strategy: Module = {
  name: NAME,
  handlers: [
    handle(strategyGet, async (i, ctx) => {
      if (i.to <= i.from) throw new Refusal("bad_input", "отрезок плана: to позже from");
      const now = Date.now();
      // платежи отрезка — записи подписки, чей период начался в его дни, и платежи, записанные часом
      const [bills, pays] = await Promise.all([subsOn(ctx.env, ctx.fleet, day(i.from), day(i.to - 1)), paysOn(ctx.env, ctx.fleet, i.from, i.to)]);
      return { accounts: (await resources(ctx.env, ctx.fleet)).map((a) => planOf(a, i.from, i.to, now, bills.get(a.name), pays.get(a.name))) };
    }),

    /** Две формы, одним вызовом одна. Границы подписки — запись руками, ресурсу любого вида. Час платежа since с тарифом — только аккаунту Claude:
     *  оплачено до того же часа следующего месяца, тариф — в ресурс; цикл «платёж и кенсел» есть только у него. */
    handle(strategySet, async (i, ctx) => {
      const a = (await resources(ctx.env, ctx.fleet)).find((x) => x.name === i.account);
      if (!a) throw new Refusal("not_found", `ресурса ${i.account} у флота нет`);
      const { start, end, tier, amount, currency } = i;
      const borders = [start, end, amount, currency].filter((x) => x !== undefined).length;
      if ((i.since === undefined) === (borders === 0) || (borders && (borders < 4 || tier === undefined))) throw new Refusal("bad_input", "одним вызовом одно: границы подписки — start, end, tier, amount и currency вместе; либо час платежа аккаунта Claude — since и tier");
      if (borders) {
        if (end! < start!) throw new Refusal("bad_input", `конец периода ${end} раньше начала ${start}`);
        await record(ctx, a, { tier: tier!, start: start!, end: end!, amount: amount!, currency: currency! });
        return {};
      }
      if (a.kind !== CLAUDE) throw new Refusal("bad_input", `${i.account} — ресурс вида ${a.kind}: час платежа записывается только аккаунту Claude — цикл «платёж и кенсел» есть только у него`);
      const bought = Tier.safeParse(tier);
      if (!bought.success) throw new Refusal("bad_input", `час платежа аккаунта Claude называет, что куплено, — tier: 5x или 10x${tier === undefined ? "" : `, назван ${tier}`}`);
      const paid = addMonth(i.since!);
      await addPay(ctx.env, ctx.fleet, i.account, { at: i.since!, tier: bought.data });
      await setTier(ctx.env, ctx.fleet, ctx, i.account, bought.data);
      await setPaid(ctx.env, ctx.fleet, ctx, i.account, paid);
      await story(ctx, ctx.fleet, i.account, `${bought.data} · оплачено до ${utcWord(paid)} · ${ctx.who.addr}`, { by: ctx.who.addr, paid, tier: bought.data });
      await remind(ctx.env, ctx.fleet);
      return {};
    }),

    /** Счёт: продавец называет вид, почта — ресурс этого вида; поля — действующей записью подписки ресурса. */
    handle(strategyBill, async (i, ctx) => {
      const { kind, account: mail, ...rec } = parse(i.text);
      const a = (await resources(ctx.env, ctx.fleet)).find((x) => x.kind === kind && resourceMail(x.name).toLowerCase() === mail);
      if (!a) throw new Refusal("not_found", `счёт выписан на ${mail}: ресурса вида ${kind} с такой почтой у флота нет`);
      return record(ctx, a, rec);
    }),
  ],
};

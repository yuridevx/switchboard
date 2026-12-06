// План подписок ресурсов флота: аккаунтов Claude, ChatGPT и Antigravity. Страница называет отрезок — план отдаёт по каждому ресурсу полосы его окон
// (полосы вида — функция договора barsOf), оплату и действующую запись подписки.
// Цикл «платёж и сразу кенсел» — только у Claude: подписка оплачена на месяц и кончается сама; следующий платёж — не в час, когда она кончилась,
// а за 36 часов до сброса недели. Тогда месяц оплаты накрывает шесть недель лимита вместо 4,4: первое окно — 36 часов до сброса, четыре полные
// недели и последнее окно от сброса до конца оплаты (слово пользователя 3 дек. 2026: «кенсел + 6 недель за 31 день»). Апгрейд с 5x счётчик недели
// не обнуляет — фазы 5x у плана нет. У ChatGPT и Antigravity подписка продлевается сама: «оплачено до» — день продления, отметка на плане;
// срок траты и выбор она не меняет, ресурс после неё не закрывается (дизайн «Ресурсы и план», решение совета 6 дек. 2026).
// Запись подписки — из счёта (текст PDF распознаётся целиком, слово пользователя 3 дек. 2026) или границы, записанные руками; у ресурса она одна —
// действующая — и лежит в записи ресурса у службы ключей: переезжает с ресурсом при переименовании. Своих записей у плана нет.
// Окна и час платежа считаются на каждый запрос из часов сброса, которые называет провайдер, и нигде не хранятся.
import { barsOf, CLAUDE, errFields, Refusal, resourceLabel, resourceMail, Tier, type Bill, type PlanAccount, type PlanLane, type PlanWindow, strategyGet, strategySet, strategyBill } from "@sb/protocol";
import { type Ctx, type Module, handle } from "../../env.ts";
import { line } from "../analytics/contract.ts";
import { on } from "../clock/contract.ts";
import { lead, resources, setSub, setTier, type Resource, type Sub } from "../keys/contract.ts";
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
/** За сколько флот выжигает неделю лимита одного аккаунта: пятичасовое окно даёт 12–15 % недели (замер 1 дек. 2026) — 7–8 окон подряд.
 *  Такой длины первое окно после платежа. */
export const BURN = 36 * HOUR;

/** То же число следующего месяца, тот же час (UTC); числа нет — последний день месяца. Столько оплачивает один платёж. */
export function addMonth(t: number): number {
  const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes());
}
/** Первый сброс недели строго после t: сбросы идут от названного часа шагом в неделю. */
const nextReset = (resets: number, t: number): number => resets + (Math.floor((t - resets) / WEEK) + 1) * WEEK;
/** Отрезок, разложенный на недели лимита: границы — сбросы и края отрезка. */
function lay(resets: number, from: number, to: number): PlanWindow[] {
  const out: PlanWindow[] = [];
  for (let a = from; a < to; ) {
    const b = Math.min(nextReset(resets, a), to);
    out.push({ from: a, to: b });
    a = b;
  }
  return out;
}

/** Час следующего платежа аккаунта Claude, оплаченного до paid: за BURN до первого сброса недели, который стоит не ближе BURN после конца оплаты
 *  и ещё не прошёл; час прошёл, а платежа нет — он стоит до своего сброса, потом переходит на неделю. */
export function payHour(resets: number, paid: number, now: number): number {
  let reset = nextReset(resets, paid + BURN - 1);
  while (reset <= now) reset += WEEK;
  return reset - BURN;
}

/** Недели окна на отрезке: сбросы идут от названного часа resets шагом в неделю — и в прошлое; каждая неделя, что задевает отрезок, — целиком.
 *  Час не назван — окон нет. cut — цикл оплаты Claude: недели до paid (последнюю режет paid) и прогноз недель от pay на месяц; между ними окон нет.
 *  Сетка сбросов прежняя, пока провайдер после платежа не назовёт час заново. */
export function weeks(resets: number | undefined, from: number, to: number, cut?: { paid: number; pay: number }): PlanWindow[] {
  if (!resets || to <= from) return [];
  const a = nextReset(resets, from) - WEEK, b = nextReset(resets, to - 1);
  if (!cut) return lay(resets, a, b);
  return [...lay(resets, a, Math.min(cut.paid, b)), ...lay(resets, cut.pay, addMonth(cut.pay))].filter((w) => w.to > from && w.from < to);
}

/** План ресурса на отрезке. Неделя, от сброса которой считается час платежа Claude, — его полоса недели. */
function planOf(a: Resource, from: number, to: number, now: number): PlanAccount {
  const bars = barsOf(a.kind);
  // у Claude срок — в записи аккаунта в плане; у остальных видов — день продления из записи подписки
  const paid = a.kind === CLAUDE ? a.paid : a.sub ? billPaid(a.sub) : undefined;
  const lead = a.kind === CLAUDE ? a.resets[bars.find((x) => x.five)!.name] : undefined;
  const pay = paid && lead ? payHour(lead, paid, now) : undefined;
  const lanes = bars.map((x): PlanLane => ({ name: x.name, windows: weeks(a.resets[x.name], from, to, paid && pay ? { paid, pay } : undefined) }));
  const { at: _at, ...bill } = a.sub ?? ({} as Sub);
  return { account: a.name, kind: a.kind, on: !!a.strategy, lanes, ...(paid ? { paid } : {}), ...(pay ? { pay } : {}), ...(a.sub ? { bill: { account: a.name, ...bill } } : {}) };
}

/** Запись подписки ресурса — из счёта или руками. Старшинство одно: действует запись с более поздним началом периода, при равном — записанная
 *  позже; запись с началом раньше действующей — отказ. У Claude тариф 5x или 10x идёт в ресурс, а аккаунту в плане запись называет «оплачено до».
 *  Строка в журнал аккаунтов — кто записал. Ответ — срок, если запись его назвала. */
async function record(ctx: Ctx, a: Resource, rec: Omit<Sub, "at" | "by">): Promise<{ bill: Bill; paid?: number }> {
  if (a.sub && rec.start < a.sub.start) throw new Refusal("stale", `у ресурса ${a.name} действует запись с началом периода ${a.sub.start} — позже этой (${rec.start}): запись не принята`);
  const tier = a.kind === CLAUDE ? Tier.safeParse(rec.tier) : undefined;
  if (tier && !tier.success) throw new Refusal("bad_input", `тариф аккаунта Claude — 5x или 10x, назван ${rec.tier}`);
  const w = { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log };
  const sub: Sub = { ...rec, by: ctx.who.addr, at: Date.now() };
  await setSub(ctx.env, ctx.fleet, w, a.name, sub);
  if (tier) await setTier(ctx.env, ctx.fleet, w, a.name, tier.data);
  const paid = a.strategy ? billPaid(sub, a.paid) : undefined;
  if (paid) await lead(ctx.env, ctx.fleet, w, a.name, true, paid);
  const what = rec.invoice ? `счёт ${rec.invoice}` : "границы подписки";
  await line(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "account.use", account: a.name, kind: "plan", text: `${resourceLabel(a.name)}: ${what} · ${rec.start} — ${rec.end} · ${rec.tier} · ${rec.amount} ${rec.currency} · ${ctx.who.addr}`, data: { by: ctx.who.addr, ...(rec.invoice ? { invoice: rec.invoice } : {}), start: rec.start, end: rec.end, ...(paid ? { paid } : {}) } })
    .catch((e: unknown) => ctx.log.warn("строка истории о записи подписки не записалась", { module: NAME, account: a.name, ...errFields(e) }));
  const { at: _at, ...bill } = sub;
  return { bill: { account: a.name, ...bill }, ...(paid ? { paid } : {}) };
}

// будильник прежней сборки (она вела сроки окон сама) мог остаться в часах флота: срок придёт один раз, работы у него нет
on(NAME, async () => {});

export const strategy: Module = {
  name: NAME,
  handlers: [
    handle(strategyGet, async (i, ctx) => {
      if (i.to <= i.from) throw new Refusal("bad_input", "отрезок плана: to позже from");
      const now = Date.now();
      return { accounts: (await resources(ctx.env, ctx.fleet)).map((a) => planOf(a, i.from, i.to, now)) };
    }),

    /** Две формы, одним вызовом одна. Границы подписки — запись руками, ресурсу любого вида. Аккаунт Claude в плане или вне его; since — час
     *  платежа: оплачено до того же числа следующего месяца; платежа не записано — срок из действующей записи подписки, если её период ещё идёт.
     *  Режимы каналов план не трогает. */
    handle(strategySet, async (i, ctx) => {
      const a = (await resources(ctx.env, ctx.fleet)).find((x) => x.name === i.account);
      if (!a) throw new Refusal("not_found", `ресурса ${i.account} у флота нет`);
      const { start, end, tier, amount, currency } = i;
      const borders = [start, end, tier, amount, currency].filter((x) => x !== undefined).length;
      if ((i.on === undefined) === (borders === 0) || (borders && borders < 5)) throw new Refusal("bad_input", "одним вызовом одно: границы подписки — start, end, tier, amount и currency вместе; либо аккаунт Claude в плане — on");
      if (borders) {
        if (end! < start!) throw new Refusal("bad_input", `конец периода ${end} раньше начала ${start}`);
        await record(ctx, a, { tier: tier!, start: start!, end: end!, amount: amount!, currency: currency! });
        return {};
      }
      if (a.kind !== CLAUDE) throw new Refusal("not_found", `аккаунта Claude ${i.account} у флота нет: в плане стоит только он`);
      const byBill = i.on && !i.since && !a.paid && a.sub && billPaid(a.sub) > Date.now() ? billPaid(a.sub) : undefined;
      const paid = i.on && i.since ? addMonth(i.since) : byBill;
      await lead(ctx.env, ctx.fleet, { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log }, i.account, i.on!, paid);
      const what = !i.on ? "вне плана" : paid ? `оплачено до ${new Date(paid).toISOString().slice(0, 16).replace("T", " ")} UTC` : "в плане";
      await line(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "account.use", account: i.account, kind: "plan", text: `${resourceLabel(i.account)}: ${what} · ${ctx.who.addr}`, data: { by: ctx.who.addr, on: i.on!, ...(paid ? { paid } : {}) } })
        .catch((e: unknown) => ctx.log.warn("строка истории о плане не записалась", { module: NAME, account: i.account, ...errFields(e) }));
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

// План подписок аккаунтов Claude. Цикл аккаунта в плане — «платёж $200 и сразу кенсел»: подписка оплачена на месяц и кончается сама;
// следующий платёж — не в час, когда она кончилась, а за 36 часов до сброса недели. Тогда месяц оплаты накрывает шесть недель лимита вместо 4,4:
// первое окно — 36 часов до сброса, четыре полные недели и последнее окно от сброса до конца оплаты (слово пользователя 3 дек. 2026:
// «кенсел + 6 недель за 31 день»). Апгрейд с $100 счётчик недели не обнуляет — фазы $100 у плана нет.
// Счёт подписки (PDF Stripe) распознаётся целиком: его поля лежат в записях службы, последний счёт аккаунта виден в плане и называет «оплачено до»
// днём конца своего периода (слово пользователя 3 дек. 2026: «инвойсы должны быть полностью распознаны и заполнены»).
// Служба хранит: стоит ли аккаунт в плане и до какого часа оплачена его подписка; запись лежит у службы ключей, машины читают её в списке ключей:
// аккаунт в плане берут сессии проектов, подключённых к плану; срок траты его последней недели — конец оплаты; после него аккаунт не берут.
// Окна и час платежа для страницы считаются на каждый запрос из часа сброса, который называет Claude, и нигде не хранятся: после платежа Claude
// назовёт час сброса заново — и план уже стоит по нему.
import { errFields, Refusal, resourceMail, type Bill, type PlanAccount, type PlanWindow, strategyGet, strategySet, strategyBill } from "@sb/protocol";
import { type Env, type Module, changed, handle } from "../../env.ts";
import { records } from "../../records.ts";
import { line } from "../analytics/contract.ts";
import { on } from "../clock/contract.ts";
import { claudeAccounts, lead } from "../keys/contract.ts";
import { parse } from "./bill.ts";

const NAME = "strategy";
// счёт — только его поля; since и until — дни периода; at — когда загружен
const SCHEMA = ["CREATE TABLE IF NOT EXISTS bills (invoice TEXT PRIMARY KEY, account TEXT NOT NULL, tier TEXT NOT NULL, since TEXT NOT NULL, until TEXT NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, issued TEXT NOT NULL, at INTEGER NOT NULL)"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);
type BillRow = { invoice: string; account: string; tier: "5x" | "10x"; since: string; until: string; amount: number; currency: string; issued: string; at: number };
const billOf = (b: BillRow): Bill => ({ account: b.account, invoice: b.invoice, tier: b.tier, start: b.since, end: b.until, amount: b.amount, currency: b.currency, issued: b.issued });
/** Последний счёт каждого аккаунта — с самым поздним началом периода; в один день позже тот, что выписан и загружен позже. */
async function lastBills(env: Env, fleet: string): Promise<Map<string, Bill>> {
  return new Map((await db(env, fleet).all<BillRow>("SELECT * FROM bills ORDER BY since, issued, at")).map((b) => [b.account, billOf(b)]));
}
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** «Оплачено до» по счёту: конец дня (UTC), которым кончается его период, — в счёте назван день, часа нет; аккаунт открыт, пока подписка может идти.
 *   Срок was, записанный часом платежа внутри того же дня, точнее — остаётся он; срок ровно в полночь — от прежнего счёта, его счёт сдвигает. */
export function billPaid(b: Pick<Bill, "end">, was?: number): number {
  const day = Date.parse(`${b.end}T00:00:00Z`);
  return was !== undefined && was > day && was < day + DAY ? was : day + DAY;
}
export const WEEK = 7 * DAY;
/** За сколько флот выжигает неделю лимита одного аккаунта: пятичасовое окно даёт 12–15 % недели (замер 1 дек. 2026) — 7–8 окон подряд.
 *  Такой длины первое окно после платежа. */
export const BURN = 36 * HOUR;
/** Сколько недель лимита в плане аккаунта без записанного платежа: прошлая, идущая и пять следующих — календарь страницы показывает пять недель. */
const BEHIND = 1, AHEAD = 5;
/** Насколько вперёд строится план аккаунта с платежом: цикл от платежа до платежа — 35 дней. */
const AHEAD_MS = 40 * DAY;
const short = (name: string) => name.split("@")[0];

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

/** Недели лимита вокруг now: сбросы идут от названного часа resets шагом в неделю. Час не назван — окон нет. */
export function weeks(resets: number | undefined, now: number): PlanWindow[] {
  if (!resets) return [];
  const to = nextReset(resets, now);
  return lay(resets, to - (BEHIND + 1) * WEEK, to + AHEAD * WEEK);
}

/** План аккаунта, у которого записано, до какого часа оплачено. pay — час следующего платежа: за BURN до первого сброса недели, который стоит
 *  не ближе BURN после конца оплаты и ещё не прошёл; час прошёл, а платежа нет — он стоит до своего сброса, потом переходит на неделю.
 *  Окна — недели до paid и прогноз от pay на месяц вперёд: сетка сбросов прежняя, пока Claude после платежа не назовёт час заново. */
export function cycle(resets: number | undefined, paid: number, now: number): { pay?: number; windows: PlanWindow[] } {
  if (!resets) return { windows: [] };
  let reset = nextReset(resets, paid + BURN - 1);
  while (reset <= now) reset += WEEK;
  const pay = reset - BURN, back = nextReset(resets, now) - (BEHIND + 1) * WEEK;
  return { pay, windows: [...(paid > back ? lay(resets, back, paid) : []), ...lay(resets, pay, Math.min(addMonth(pay), now + AHEAD_MS))] };
}

// будильник прежней сборки (она вела сроки окон сама) мог остаться в часах флота: срок придёт один раз, работы у него нет
on(NAME, async () => {});

export const strategy: Module = {
  name: NAME,
  handlers: [
    handle(strategyGet, async (_i, ctx) => {
      const now = Date.now();
      const [accounts, bills] = await Promise.all([claudeAccounts(ctx.env, ctx.fleet), lastBills(ctx.env, ctx.fleet)]);
      return {
        accounts: accounts.map((a): PlanAccount => {
          const paid = a.strategy ? a.paid : undefined, bill = bills.get(a.name);
          return { account: a.name, on: !!a.strategy, ...(paid ? { paid, ...cycle(a.week?.resets, paid, now) } : { windows: weeks(a.week?.resets, now) }), ...(bill ? { bill } : {}) };
        }),
      };
    }),

    /** Аккаунт в плане или вне его; since — час платежа: оплачено до того же числа следующего месяца; платежа не записано — срок из последнего
     *  счёта аккаунта, если его период ещё идёт. Режимы каналов план не трогает. */
    handle(strategySet, async (i, ctx) => {
      const a = (await claudeAccounts(ctx.env, ctx.fleet)).find((x) => x.name === i.account);
      if (!a) throw new Refusal("not_found", `аккаунта Claude ${i.account} у флота нет`);
      const bill = i.on && !i.since && !a.paid ? (await lastBills(ctx.env, ctx.fleet)).get(a.name) : undefined;
      const byBill = bill && billPaid(bill) > Date.now() ? billPaid(bill) : undefined;
      const paid = i.on && i.since ? addMonth(i.since) : byBill;
      await lead(ctx.env, ctx.fleet, { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log }, i.account, i.on, paid);
      const what = !i.on ? "вне плана" : paid ? `оплачено до ${new Date(paid).toISOString().slice(0, 16).replace("T", " ")} UTC` : "в плане";
      await line(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "account.use", account: i.account, kind: "plan", text: `${short(i.account)}: ${what} · ${ctx.who.addr}`, data: { by: ctx.who.addr, on: i.on, ...(paid ? { paid } : {}) } })
        .catch((e: unknown) => ctx.log.warn("строка истории о плане не записалась", { module: NAME, account: i.account, ...errFields(e) }));
      return {};
    }),

    /** Счёт: поля — в записи службы, страницам — кадр «изменилось» (план собран из записей ключей: о нём говорят они); у аккаунта в плане последний счёт называет «оплачено до». Счёт старее уже загруженного срок не меняет. */
    handle(strategyBill, async (i, ctx) => {
      const parsed = parse(i.text);
      const a = (await claudeAccounts(ctx.env, ctx.fleet)).find((x) => resourceMail(x.name).toLowerCase() === parsed.account);
      if (!a) throw new Refusal("not_found", `счёт выписан на ${parsed.account}: такого аккаунта Claude у флота нет`);
      const bill: Bill = { ...parsed, account: a.name };
      await db(ctx.env, ctx.fleet).run(
        "INSERT OR REPLACE INTO bills (invoice, account, tier, since, until, amount, currency, issued, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        bill.invoice, bill.account, bill.tier, bill.start, bill.end, bill.amount, bill.currency, bill.issued, Date.now(),
      );
      await changed(ctx, NAME);
      // срок называет последний счёт аккаунта: загруженный старый счёт его не двигает
      const last = (await lastBills(ctx.env, ctx.fleet)).get(a.name)!;
      const paid = a.strategy && last.invoice === bill.invoice ? billPaid(bill, a.paid) : undefined;
      if (paid) await lead(ctx.env, ctx.fleet, { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log }, a.name, true, paid);
      await line(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "account.use", account: a.name, kind: "plan", text: `${short(a.name)}: счёт ${bill.invoice} · ${bill.start} — ${bill.end} · ${ctx.who.addr}`, data: { by: ctx.who.addr, invoice: bill.invoice, ...(paid ? { paid } : {}) } })
        .catch((e: unknown) => ctx.log.warn("строка истории о счёте не записалась", { module: NAME, account: a.name, ...errFields(e) }));
      return { bill, ...(paid ? { paid } : {}) };
    }),
  ],
};

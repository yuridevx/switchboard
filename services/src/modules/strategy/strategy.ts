// План подписок аккаунтов Claude. Цикл аккаунта в плане — «платёж $200 и сразу кенсел»: подписка оплачена на месяц и кончается сама;
// следующий платёж — не в час, когда она кончилась, а за 36 часов до сброса недели. Тогда месяц оплаты накрывает шесть недель лимита вместо 4,4:
// первое окно — 36 часов до сброса, четыре полные недели и последнее окно от сброса до конца оплаты (слово пользователя 3 дек. 2026:
// «кенсел + 6 недель за 31 день»). Апгрейд с $100 счётчик недели не обнуляет — фазы $100 у плана нет.
// Служба хранит два: стоит ли аккаунт в плане и до какого часа оплачена его подписка; запись лежит у службы ключей, машины читают её в списке ключей:
// аккаунт в плане берут сессии проектов, подключённых к плану; срок траты его последней недели — конец оплаты; после него аккаунт не берут.
// Окна и час платежа для страницы считаются на каждый запрос из часа сброса, который называет Claude, и нигде не хранятся: после платежа Claude
// назовёт час сброса заново — и план уже стоит по нему.
import { errFields, Refusal, type PlanAccount, type PlanWindow } from "@sb/protocol";
import type { Module } from "../../env.ts";
import { line } from "../analytics/contract.ts";
import { on } from "../clock/contract.ts";
import { claudeAccounts, lead } from "../keys/contract.ts";

const NAME = "strategy";
const HOUR = 3_600_000;
export const WEEK = 7 * 24 * HOUR;
/** За сколько флот выжигает неделю лимита одного аккаунта: пятичасовое окно даёт 12–15 % недели (замер 1 дек. 2026) — 7–8 окон подряд.
 *  Такой длины первое окно после платежа. */
export const BURN = 36 * HOUR;
/** Сколько недель лимита в плане аккаунта без записанного платежа: прошлая, идущая и пять следующих — календарь страницы показывает пять недель. */
const BEHIND = 1, AHEAD = 5;
/** Насколько вперёд строится план аккаунта с платежом: цикл от платежа до платежа — 35 дней. */
const AHEAD_MS = 40 * 24 * HOUR;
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
  handlers: {
    async "strategy.get"(_i, ctx) {
      const now = Date.now();
      return {
        accounts: (await claudeAccounts(ctx.env, ctx.fleet)).map((a): PlanAccount => {
          const paid = a.strategy ? a.paid : undefined;
          return { account: a.name, on: !!a.strategy, ...(paid ? { paid, ...cycle(a.week?.resets, paid, now) } : { windows: weeks(a.week?.resets, now) }) };
        }),
      };
    },

    /** Аккаунт в плане или вне его; since — час платежа: оплачено до того же числа следующего месяца. Режимы каналов план не трогает. */
    async "strategy.set"(i: { account: string; on: boolean; since?: number }, ctx) {
      if (!(await claudeAccounts(ctx.env, ctx.fleet)).some((a) => a.name === i.account)) throw new Refusal("not_found", `аккаунта Claude ${i.account} у флота нет`);
      const paid = i.on && i.since ? addMonth(i.since) : undefined;
      await lead(ctx.env, ctx.fleet, { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log }, i.account, i.on, paid);
      const what = !i.on ? "вне плана" : paid ? `оплачено до ${new Date(paid).toISOString().slice(0, 16).replace("T", " ")} UTC` : "в плане";
      await line(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "account.use", account: i.account, kind: "plan", text: `${short(i.account)}: ${what} · ${ctx.who.addr}`, data: { by: ctx.who.addr, on: i.on, ...(paid ? { paid } : {}) } })
        .catch((e: unknown) => ctx.log.warn("строка истории о плане не записалась", { module: NAME, account: i.account, ...errFields(e) }));
      return {};
    },
  },
};

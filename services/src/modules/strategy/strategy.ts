// План подписок аккаунтов Claude. Аккаунт в плане — на $200 весь месяц: шагов в биллинге у плана нет, апгрейд с $100 счётчик недели не обнуляет.
// В плане три вещи: аккаунт на $200, сбросы его недели и ожидание сброса, когда лимит выжжен.
// Служба хранит одно — стоит ли аккаунт в плане; запись лежит у службы ключей, машины читают её в списке ключей: аккаунт в плане берут сессии
// проектов, подключённых к плану; при равном счёте его берут раньше аккаунта вне плана. Срок траты — сброс недели — и ожидание сброса ведёт машина: час сброса
// ей называет Claude в каждом ответе. Окна плана для страницы считаются на каждый запрос из того же часа и нигде не хранятся.
import { errFields, Refusal, type PlanAccount, type PlanWindow } from "@sb/protocol";
import type { Module } from "../../env.ts";
import { line } from "../analytics/contract.ts";
import { on } from "../clock/contract.ts";
import { claudeAccounts, lead } from "../keys/contract.ts";

const NAME = "strategy";
export const WEEK = 7 * 24 * 3_600_000;
/** Сколько недель лимита в плане: прошлая, идущая и три следующие. */
const BEHIND = 1, AHEAD = 3;
const short = (name: string) => name.split("@")[0];

/** Недели лимита вокруг now: сбросы идут от названного часа resets шагом в неделю. Час не назван — окон нет. */
export function weeks(resets: number | undefined, now: number): PlanWindow[] {
  if (!resets) return [];
  const to = resets + (Math.floor((now - resets) / WEEK) + 1) * WEEK;
  return Array.from({ length: BEHIND + 1 + AHEAD }, (_, i) => ({ from: to + (i - BEHIND - 1) * WEEK, to: to + (i - BEHIND) * WEEK }));
}

// будильник прежней сборки (она вела сроки окон сама) мог остаться в часах флота: срок придёт один раз, работы у него нет
on(NAME, async () => {});

export const strategy: Module = {
  name: NAME,
  handlers: {
    async "strategy.get"(_i, ctx) {
      const now = Date.now();
      return { accounts: (await claudeAccounts(ctx.env, ctx.fleet)).map((a): PlanAccount => ({ account: a.name, on: !!a.strategy, windows: weeks(a.week?.resets, now) })) };
    },

    /** Аккаунт в плане или вне его. Режимы каналов план не трогает. */
    async "strategy.set"(i: { account: string; on: boolean }, ctx) {
      if (!(await claudeAccounts(ctx.env, ctx.fleet)).some((a) => a.name === i.account)) throw new Refusal("not_found", `аккаунта Claude ${i.account} у флота нет`);
      await lead(ctx.env, ctx.fleet, { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log }, i.account, i.on);
      await line(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "account.use", account: i.account, kind: "plan", text: `${short(i.account)}: ${i.on ? "в плане" : "вне плана"} · ${ctx.who.addr}`, data: { by: ctx.who.addr, on: i.on } })
        .catch((e: unknown) => ctx.log.warn("строка истории о плане не записалась", { module: NAME, account: i.account, ...errFields(e) }));
      return {};
    },
  },
};

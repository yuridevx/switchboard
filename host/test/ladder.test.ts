// Сверка лестницы службы ключей с выбором машины: на одном наборе окон порядок аккаунтов над лестницей договора (ladderOf — её считает служба ключей)
// равен порядку модуля аккаунтов (limits.ts). Источник: дизайн «Посредник и ключи», шаг «служба: лестница» — правило одно, а не два.
import { describe, expect, it } from "vitest";
import { chooseAccount, ladderOf, ladderRungs, orderAccounts, type Channel, type ProjectRoute } from "@sb/protocol";
import { choose, ladder, type Account } from "../src/modules/accounts/limits.ts";

const HOUR = 3_600_000, T = 1_800_000_000_000;
const win = (used: number, hours: number) => ({ used, resets: hours ? T + hours * HOUR : 0, at: T - 60_000 });
/** Общий вход: нетронутый, недобирающий, идущий по темпу, с выбранными пятью часами, с выбранным потолком Fable, под планом, с оплатой до часа,
 *  с непринятым входом, с выключенным каналом и с режимом «первым». */
const ALL: Record<string, Account> = {
  "ant@x.io": { ok: true, limits: {} },
  "bee@x.io": { ok: true, limits: { seven_day: win(0.1, 30) } },
  "cat@x.io": { ok: true, limits: { seven_day: win(0.8, 100), five_hour: win(0.3, 2) } },
  "doe@x.io": { ok: true, limits: { seven_day: win(0.2, 50), five_hour: win(1, 3) } },
  "eel@x.io": { ok: true, limits: { seven_day: win(0.5, 60), seven_day_overage_included: win(1, 60) } },
  "fox@x.io": { ok: true, strategy: true, limits: { seven_day: win(0.3, 40) } },
  "gnu@x.io": { ok: true, strategy: true, paid: T + 20 * HOUR, limits: { seven_day: win(0.6, 90) } },
  "hen@x.io": { ok: false, why: "вход не принят", limits: { seven_day: win(0.1, 10) } },
  "ibis@x.io": { ok: true, channels: { other: { mode: "off" } }, limits: { seven_day: win(0.4, 70) } },
  "jay@x.io": { ok: true, channels: { fable: { mode: "first" } }, limits: { seven_day: win(0.9, 120) } },
};
const ROUTES: ProjectRoute[] = [{ project: "site", accounts: ["bee@x.io", "cat@x.io", "doe@x.io"] }, { project: "plan", accounts: [], strategy: true }];
const ORDERS: Array<string[] | undefined> = [undefined, ["cat@x.io", "ant@x.io", "fox@x.io"]];

describe("лестница службы и выбор машины — одно правило", () => {
  it("порядок и выбор над лестницей договора равны порядку и выбору limits.ts — по каждому каналу, проекту и ручному порядку", () => {
    let cases = 0;
    for (const order of ORDERS) {
      const service = ladderOf(ALL, order, ROUTES, T);
      for (const channel of ["fable", "other"] as Channel[]) {
        for (const project of [undefined, "site", "plan", "free"]) {
          const route = ROUTES.find((r) => r.project === project);
          const ask = { channel, ...(route ? { route } : {}), ...(order ? { order } : {}) };
          const rungs = ladderRungs(service, channel, project);
          expect(orderAccounts(rungs), `${channel} · ${project} · ${order ? "ручной порядок" : "по счёту"}`).toEqual(ladder(ALL, ask, {}, T));
          const mine = choose(ALL, ask, {}, T), theirs = chooseAccount(rungs);
          expect([theirs.account, theirs.wait]).toEqual([mine.account, mine.wait]);
          cases++;
        }
      }
    }
    expect(cases).toBe(16);
    // вход не пустой: в общем порядке есть и открытые, и закрытые
    expect(ladder(ALL, { channel: "other" }, {}, T)).toHaveLength(10);
    expect(chooseAccount(ladderRungs(ladderOf(ALL, undefined, ROUTES, T), "fable")).account).toBe("jay@x.io");
  });
});

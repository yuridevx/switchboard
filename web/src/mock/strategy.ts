// Мок плана подписок: аккаунты Claude по договору strategy.*. Как у службы: в плане — отметка в записи ключа, окна — недели лимита
// от часа сброса, который у аккаунта называет машина; шагов в биллинге у плана нет.
import { CLAUDE, Refusal, type LogRow, type PlanAccount, type PlanWindow } from "@sb/protocol";
import type { MockCtx } from "./screens.ts";

const WEEK = 7 * 24 * 3_600_000;

export function strategyHandlers(c: MockCtx): Record<string, (f: any) => unknown> {
  const { now, keys, accounts, moves } = c;
  /** в плане с начала: пятнадцать аккаунтов; work, crm, ext, sup и team — вне плана */
  for (const n of ["night", "yuri", "ops", "anya", "lab", "core", "dev", "qa", "docs", "sales", "ml", "data", "edge", "bot", "pay"]) {
    const k = keys.find((x) => x.name === `${n}@example.com`);
    if (k) k.strategy = true;
  }
  /** Час сброса недели аккаунта — самый свежий из названных машинами. */
  const resets = (name: string) => Object.values(accounts).flat().filter((a) => a.name === name).flatMap((a) => a.limits).filter((l) => l.name === "seven_day" && l.resets)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]?.resets;
  const weeks = (name: string): PlanWindow[] => {
    const r = resets(name);
    if (!r) return [];
    const to = r + (Math.floor((now() - r) / WEEK) + 1) * WEEK;
    return Array.from({ length: 5 }, (_, i) => ({ from: to + (i - 2) * WEEK, to: to + (i - 1) * WEEK }));
  };
  const planOf = (name: string): PlanAccount => ({ account: name, on: !!keys.find((k) => k.name === name)?.strategy, windows: weeks(name) });

  return {
    "strategy.get": () => ({ accounts: keys.filter((k) => k.protocol === CLAUDE).map((k) => planOf(k.name)) }),
    "strategy.set": (f) => {
      const who = String(f.account).split("@")[0];
      const k = keys.find((x) => x.name === f.account && x.protocol === CLAUDE);
      if (!k) throw new Refusal("not_found", `аккаунта Claude ${f.account} у флота нет`);
      if (f.on) k.strategy = true; else delete k.strategy;
      moves.push({ at: now(), machine: "", part: "services", level: "info", msg: "account.use", account: f.account, kind: "plan", text: `${who}: ${f.on ? "в плане" : "вне плана"} · ${c.ME}` } as LogRow);
      return {};
    },
  };
}

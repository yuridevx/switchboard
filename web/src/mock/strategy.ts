// Мок плана подписок: аккаунты Claude по договору strategy.*. Как у службы: в плане — отметка в записи ключа и час, до которого оплачена подписка;
// окна — недели лимита от часа сброса, который у аккаунта называет машина; последнюю режет конец оплаты, за ним — дни без подписки и час платежа.
import { CLAUDE, Refusal, type LogRow, type PlanAccount, type PlanWindow } from "@sb/protocol";
import type { MockCtx } from "./screens.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
/** За сколько часов флот выжигает неделю лимита: первое окно после платежа — такой длины. */
const BURN = 36 * HOUR;
/** То же число следующего месяца, тот же час. */
const addMonth = (t: number) => { const d = new Date(t), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).getUTCDate(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes()); };

export function strategyHandlers(c: MockCtx): Record<string, (f: any) => unknown> {
  const { now, keys, accounts, moves } = c;
  /** в плане с начала: пятнадцать аккаунтов; work, crm, ext, sup и team — вне плана */
  const LED = ["night", "yuri", "ops", "anya", "lab", "core", "dev", "qa", "docs", "sales", "ml", "data", "edge", "bot", "pay"];
  for (const n of LED) {
    const k = keys.find((x) => x.name === `${n}@example.com`);
    if (k) k.strategy = true;
  }
  /** Час сброса недели аккаунта — самый свежий из названных машинами. */
  const resets = (name: string) => Object.values(accounts).flat().filter((a) => a.name === name).flatMap((a) => a.limits).filter((l) => l.name === "seven_day" && l.resets)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]?.resets;
  /** до какого часа оплачено — в записи ключа, как у службы: у каждого своя фаза цикла; у lab платёж не записан; у ops подписка кончилась давно */
  LED.forEach((n, i) => {
    const name = `${n}@example.com`, r = resets(name), k = keys.find((x) => x.name === name);
    if (!r || !k || n === "lab") return;
    const next = r + (Math.floor((now() - r) / WEEK) + 1) * WEEK;
    k.paid = n === "ops" ? next - WEEK + BURN - 3 * DAY - WEEK : next + (i % 4) * WEEK - WEEK + BURN;
  });
  const planOf = (name: string): PlanAccount => {
    const k = keys.find((x) => x.name === name), on = !!k?.strategy, r = resets(name), end = on ? k?.paid : undefined, t = now();
    if (!r) return { account: name, on, windows: [], ...(end ? { paid: end } : {}) };
    const next = (at: number) => r + (Math.floor((at - r) / WEEK) + 1) * WEEK;
    const lay = (from: number, to: number) => { const out: PlanWindow[] = []; for (let a = from; a < to; ) { const b = Math.min(next(a), to); out.push({ from: a, to: b }); a = b; } return out; };
    const far = t + 40 * DAY, back = next(t) - 2 * WEEK;
    if (!end) return { account: name, on, windows: lay(back, back + 5 * WEEK) };
    // платёж — за BURN до первого сброса недели после конца оплаты, который ещё не прошёл
    let reset = next(end + BURN - 1);
    while (reset <= t) reset += WEEK;
    const pay = reset - BURN;
    return { account: name, on, paid: end, pay, windows: [...(end > back ? lay(back, end) : []), ...lay(pay, Math.min(addMonth(pay), far))] };
  };

  return {
    "strategy.get": () => ({ accounts: keys.filter((k) => k.protocol === CLAUDE).map((k) => planOf(k.name)) }),
    "strategy.set": (f) => {
      const who = String(f.account).split("@")[0];
      const k = keys.find((x) => x.name === f.account && x.protocol === CLAUDE);
      if (!k) throw new Refusal("not_found", `аккаунта Claude ${f.account} у флота нет`);
      if (f.on) k.strategy = true; else (delete k.strategy, delete k.paid);
      const until = f.on && f.since ? addMonth(f.since) : undefined;
      if (until) k.paid = until;
      moves.push({ at: now(), machine: "", part: "services", level: "info", msg: "account.use", account: f.account, kind: "plan", text: `${who}: ${!f.on ? "вне плана" : until ? `оплачено до ${new Date(until).toLocaleString("ru", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "в плане"} · ${c.ME}` } as LogRow);
      return {};
    },
  };
}

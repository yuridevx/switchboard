// Мок плана подписок: аккаунты Claude по договору strategy.*. Как у службы: в плане — отметка в записи ключа и час, до которого оплачена подписка;
// окна — недели лимита от часа сброса, который у аккаунта называет машина; последнюю режет конец оплаты, за ним — дни без подписки и час платежа.
import { CLAUDE, isAccount, KIND_CHANNELS, WINDOWS, Refusal, type AccountKind, type PlanLane, type Bill, type LogRow, type PlanAccount, type PlanWindow } from "@sb/protocol";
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
  const resets = (name: string, win = "seven_day") => Object.values(accounts).flat().filter((a) => a.name === name).flatMap((a) => a.limits).filter((l) => l.name === win && l.resets)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]?.resets;
  /** до какого часа оплачено — в записи ключа, как у службы: у каждого своя фаза цикла; у lab платёж не записан; у ops подписка кончилась давно */
  LED.forEach((n, i) => {
    const name = `${n}@example.com`, r = resets(name), k = keys.find((x) => x.name === name);
    if (!r || !k || n === "lab") return;
    const next = r + (Math.floor((now() - r) / WEEK) + 1) * WEEK;
    k.paid = n === "ops" ? next - WEEK + BURN - 3 * DAY - WEEK : next + (i % 4) * WEEK - WEEK + BURN;
  });
  /** последний счёт аккаунта: у аккаунтов с записанным сроком счёт есть с начала — период кончается днём срока; у lab и аккаунтов вне плана счёта нет */
  const bills = new Map<string, Bill>();
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  keys.forEach((k, i) => { if (k.paid) bills.set(k.name, { account: k.name, invoice: `MOCK${1000 + i}-0001`, tier: "10x", start: day(k.paid - 31 * DAY), end: day(k.paid), amount: 200, currency: "USD", issued: day(k.paid - 31 * DAY) }); });
  /** Полосы ресурса на отрезке: окна — недели от часа сброса полосы; у аккаунта в плане неделю режет конец оплаты, за ним — дни без подписки до платежа. */
  const planOf = (name: string, kind: AccountKind, from?: number, to?: number): PlanAccount => {
    const base = layout(name, from, to), cut = (ws: PlanWindow[]) => ws;
    const names = kind === CLAUDE ? [WINDOWS.fable.cap!.name, WINDOWS.fable.week] : [...new Set(KIND_CHANNELS[kind].map((ch) => WINDOWS[ch].week))];
    const lanes: PlanLane[] = names.map((n) => ({ name: n, windows: kind === CLAUDE ? cut(base.windows) : grid(resets(name, n), from, to) }));
    return { ...base, kind, lanes, ...(bills.get(name) ? { bill: bills.get(name)! } : {}) };
  };
  const grid = (r: number | undefined, from = now() - WEEK, to = now() + 5 * WEEK): PlanWindow[] => {
    if (!r) return [];
    const out: PlanWindow[] = [];
    for (let a = r + Math.floor((from - r) / WEEK) * WEEK; a < to; a += WEEK) out.push({ from: a, to: a + WEEK });
    return out;
  };
  const layout = (name: string, from?: number, to?: number): PlanAccount => {
    const k = keys.find((x) => x.name === name), on = !!k?.strategy, r = resets(name), end = on ? k?.paid : undefined, t = now();
    if (!r) return { account: name, on, windows: [], ...(end ? { paid: end } : {}) };
    const next = (at: number) => r + (Math.floor((at - r) / WEEK) + 1) * WEEK;
    const lay = (from: number, to: number) => { const out: PlanWindow[] = []; for (let a = from; a < to; ) { const b = Math.min(next(a), to); out.push({ from: a, to: b }); a = b; } return out; };
    const far = Math.max(t + 40 * DAY, to ?? 0), back = Math.min(next(t) - 2 * WEEK, from === undefined ? Infinity : next(from) - WEEK);
    if (!end) return { account: name, on, windows: lay(back, far) };
    // платёж — за BURN до первого сброса недели после конца оплаты, который ещё не прошёл
    let reset = next(end + BURN - 1);
    while (reset <= t) reset += WEEK;
    const pay = reset - BURN;
    return { account: name, on, paid: end, pay, windows: [...(end > back ? lay(back, end) : []), ...lay(pay, Math.min(addMonth(pay), far))] };
  };

  return {
    "strategy.get": (f) => ({ accounts: keys.filter((k) => isAccount(k.protocol)).map((k) => planOf(k.name, k.protocol as AccountKind, f?.from, f?.to)) }),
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
    // счёт: мок берёт из текста номер, почту аккаунта и план; период начинается сегодня — человек только что заплатил
    "strategy.bill": (f) => {
      const text = String(f.text).replace(/\u0000/g, "-");
      const invoice = /Invoice number\s*([A-Z0-9]+-\d+)/.exec(text)?.[1];
      const k = keys.find((x) => x.protocol === CLAUDE && text.toLowerCase().includes(x.name));
      if (!invoice || !k) throw new Refusal("bad_bill", `счёт не распознан — не найдено: ${[!invoice && "номер (Invoice number)", !k && "почта аккаунта"].filter(Boolean).join(", ")}. Нужен весь текст счёта из PDF`);
      const tier = /max plan - 5x|claude max/i.test(text) ? ("5x" as const) : ("10x" as const);
      const end = addMonth(now());
      const bill: Bill = { account: k.name, invoice, tier, start: day(now()), end: day(end), amount: tier === "10x" ? 200 : 100, currency: "USD", issued: day(now()) };
      bills.set(k.name, bill);
      const paid = k.strategy ? Date.parse(`${bill.end}T00:00:00Z`) + DAY : undefined;
      // срок оплаты — запись ключей
      if (paid) (k.paid = paid), c.changed("keys");
      moves.push({ at: now(), machine: "", part: "services", level: "info", msg: "account.use", account: k.name, kind: "plan", text: `${k.name.split("@")[0]}: счёт ${invoice} · ${bill.start} — ${bill.end} · ${c.ME}` } as LogRow);
      return { bill, ...(paid ? { paid } : {}) };
    },
  };
}

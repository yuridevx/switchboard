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
  const mine = keys.filter((k) => isAccount(k.protocol));
  /** Час сброса окна ресурса — самый свежий из названных машинами. */
  const resets = (name: string, win: string) => Object.values(accounts).flat().filter((a) => a.name === name).flatMap((a) => a.limits).filter((l) => l.name === win && l.resets)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]?.resets;
  /** Недели ресурса любого вида; первая — та, от сброса которой считается час платежа. */
  const weeksOf = (kind: AccountKind) => [...new Set(KIND_CHANNELS[kind].map((ch) => WINDOWS[ch].week))];
  const next = (r: number, at: number) => r + (Math.floor((at - r) / WEEK) + 1) * WEEK;
  const lay = (r: number, from: number, to: number) => { const out: PlanWindow[] = []; for (let x = from; x < to; ) { const y = Math.min(next(r, x), to); out.push({ from: x, to: y }); x = y; } return out; };
  // переключателя «в плане» нет: на календаре все ресурсы всегда; «оплачено до» записано не у всех (lab, crm, lab.g), у ops подписка кончилась давно
  mine.forEach((k, i) => {
    const r = resets(k.name, weeksOf(k.protocol as AccountKind)[0]!);
    if (!r || ["lab", "crm", "lab.g"].includes(k.name.split("@")[0]!)) return;
    const n = next(r, now());
    k.paid = k.name.startsWith("ops@") ? n - WEEK + BURN - 3 * DAY - WEEK : n + (i % 4) * WEEK - WEEK + BURN;
  });
  /** последний счёт ресурса: у ресурсов с записанным сроком счёт есть с начала — период кончается днём срока */
  const bills = new Map<string, Bill>();
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  keys.forEach((k, i) => { if (k.paid) bills.set(k.name, { account: k.name, invoice: `MOCK${1000 + i}-0001`, tier: "10x", start: day(k.paid - 31 * DAY), end: day(k.paid), amount: 200, currency: "USD", issued: day(k.paid - 31 * DAY) }); });
  /** План ресурса на отрезке: полосы — недели от часа сброса; у ресурса с записанной оплатой неделю режет конец оплаты, за ним — дни без подписки
   *  до платежа: он стоит за BURN до первого сброса недели после конца оплаты, который ещё не прошёл. */
  const planOf = (name: string, kind: AccountKind, from?: number, to?: number): PlanAccount => {
    const k = keys.find((x) => x.name === name), end = k?.paid, t = now(), weeks = weeksOf(kind), lead = resets(name, weeks[0]!);
    let pay: number | undefined;
    // кенсел — только у Claude: у остальных видов подписка продлевается сама, «оплачено до» — день продления, окна идут без разрыва
    if (end && lead && kind === CLAUDE) { let reset = next(lead, end + BURN - 1); while (reset <= t) reset += WEEK; pay = reset - BURN; }
    const far = Math.max(t + 40 * DAY, to ?? 0);
    const lane = (r?: number): PlanWindow[] => {
      if (!r) return [];
      const back = Math.min(next(r, t) - 2 * WEEK, from === undefined ? Infinity : next(r, from) - WEEK);
      return !end || !pay ? lay(r, back, far) : [...(end > back ? lay(r, back, end) : []), ...lay(r, pay, Math.min(addMonth(pay), far))];
    };
    const names = kind === CLAUDE ? [WINDOWS.fable.cap!.name, WINDOWS.fable.week] : weeks;
    const lanes: PlanLane[] = names.map((n) => ({ name: n, windows: lane(kind === CLAUDE ? lead : resets(name, n)) }));
    return { account: name, kind, on: true, windows: lanes.at(-1)?.windows ?? [], lanes, ...(end ? { paid: end } : {}), ...(pay ? { pay } : {}), ...(bills.get(name) ? { bill: bills.get(name)! } : {}) };
  };

  return {
    "strategy.get": (f) => ({ accounts: keys.filter((k) => isAccount(k.protocol)).map((k) => planOf(k.name, k.protocol as AccountKind, f?.from, f?.to)) }),
    "strategy.set": (f) => {
      const who = String(f.account).split("@")[0];
      const k = keys.find((x) => x.name === f.account && isAccount(x.protocol));
      if (!k) throw new Refusal("not_found", `ресурса ${f.account} у флота нет`);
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
      const k = keys.find((x) => isAccount(x.protocol) && text.toLowerCase().includes(x.name));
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

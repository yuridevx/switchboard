// Мок плана ресурсов по договору strategy.*. Как у службы: по каждому ресурсу любого вида — полосы его окон на названном отрезке (полосы вида —
// функция договора), оплата и действующая запись подписки. Окна — недели от часа сброса, который называет провайдер, целиком каждая, что задевает
// отрезок. Цикл «платёж и кенсел» — только у Claude: недели до конца оплаты, дни без подписки и час платежа; у ChatGPT и Antigravity «оплачено до» —
// день продления из записи подписки, окна идут без разрыва.
import { barsOf, CHATGPT, CLAUDE, GEMINI, isAccount, Refusal, resourceLabel, resourceMail, type AccountKind, type Bill, type LogRow, type PlanAccount, type PlanLane, type PlanWindow } from "@sb/protocol";
import type { MockCtx } from "./screens.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
/** За сколько часов флот выжигает неделю лимита: первое окно после платежа — такой длины. */
const BURN = 36 * HOUR;
/** То же число следующего месяца, тот же час. */
const addMonth = (t: number) => { const d = new Date(t), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).getUTCDate(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes()); };
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
/** «Оплачено до» по записи подписки: конец дня, которым кончается её период. */
const billPaid = (b: Pick<Bill, "end">) => Date.parse(`${b.end}T00:00:00Z`) + DAY;

export function strategyHandlers(c: MockCtx): Record<string, (f: any) => unknown> {
  const { now, keys, accounts, moves } = c;
  const mine = () => keys.filter((k) => isAccount(k.protocol));
  const who = (name: string) => resourceLabel(name);
  /** Час сброса окна ресурса — самый свежий из названных машинами. */
  const resets = (name: string, win: string) => Object.values(accounts).flat().filter((a) => a.name === name).flatMap((a) => a.limits).filter((l) => l.name === win && l.resets)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]?.resets;
  const next = (r: number, at: number) => r + (Math.floor((at - r) / WEEK) + 1) * WEEK;
  const lay = (r: number, from: number, to: number) => { const out: PlanWindow[] = []; for (let a = from; a < to; ) { const b = Math.min(next(r, a), to); out.push({ from: a, to: b }); a = b; } return out; };
  /** до какого часа оплачен аккаунт Claude — в записи ключа, как у службы: у каждого своя фаза цикла; у lab, crm и awesomeprojectnight платёж не записан; у ops подписка
   *  кончилась давно */
  const PHASE = ["night", "yuri", "ops", "anya", "lab", "core", "dev", "qa", "docs", "sales", "ml", "data", "edge", "bot", "pay", "work", "crm", "ext", "sup", "awesomeprojectmain"];
  mine().filter((k) => k.protocol === CLAUDE).forEach((k) => {
    const r = resets(k.name, barsOf(CLAUDE).at(-1)!.name), i = PHASE.indexOf(who(k.name));
    if (!r || i < 0) return;
    if (["lab", "crm"].includes(who(k.name))) return;
    const n = next(r, now());
    k.paid = who(k.name) === "ops" ? n - WEEK + BURN - 3 * DAY - WEEK : n + (i % 4) * WEEK - WEEK + BURN;
  });
  /** действующая запись подписки ресурса: у аккаунтов Claude с записанным сроком счёт есть с начала — период кончается днём срока, тариф и сумма —
   *  по тарифу ресурса; у одного аккаунта ChatGPT — счёт, у одного Antigravity — квитанция Google Play в лирах; у остальных записи нет */
  const bills = new Map<string, Bill>();
  keys.forEach((k, i) => { if (k.paid) bills.set(k.name, { account: k.name, invoice: `MOCK${1000 + i}-0001`, tier: k.tier ?? "10x", start: day(k.paid - 31 * DAY), end: day(k.paid), amount: k.tier === "5x" ? 100 : 200, currency: "USD", issued: day(k.paid - 31 * DAY), by: c.ME }); });
  const seed = (kind: AccountKind, mail: string, tier: string, inDays: number, amount: number, currency: string) => {
    const k = keys.find((x) => x.protocol === kind && resourceMail(x.name) === mail);
    if (k) bills.set(k.name, { account: k.name, invoice: `MOCK-${kind}-0001`, tier, start: day(now() + (inDays - 30) * DAY), end: day(now() + inDays * DAY), amount, currency, issued: day(now() + (inDays - 30) * DAY), by: c.ME });
  };
  seed(CHATGPT, "yuri@example.com", "ChatGPT Pro", 3, 200, "USD");
  seed(GEMINI, "yuri.g@example.com", "Google AI Ultra", 19, 8999.99, "TRY");
  seed(GEMINI, "researchlaboratory.g@example.com", "Google AI Ultra", 12, 8999.99, "TRY");
  /** План ресурса на отрезке: полосы вида; у Claude с записанной оплатой неделю режет её конец, за ним — дни без подписки до платежа: он стоит
   *  за BURN до первого сброса недели после конца оплаты, который ещё не прошёл. */
  const planOf = (name: string, kind: AccountKind, from: number, to: number): PlanAccount => {
    const k = keys.find((x) => x.name === name), bars = barsOf(kind), t = now(), bill = bills.get(name);
    const paid = kind === CLAUDE ? k?.paid : bill ? billPaid(bill) : undefined;
    const lead = kind === CLAUDE ? resets(name, bars.find((b) => b.five)!.name) : undefined;
    let pay: number | undefined;
    if (paid && lead) { let reset = next(lead, paid + BURN - 1); while (reset <= t) reset += WEEK; pay = reset - BURN; }
    const lane = (r?: number): PlanWindow[] => {
      if (!r || to <= from) return [];
      const a = next(r, from) - WEEK, b = next(r, to - 1);
      return (!paid || !pay ? lay(r, a, b) : [...lay(r, a, Math.min(paid, b)), ...lay(r, pay, addMonth(pay))]).filter((w) => w.to > from && w.from < to);
    };
    const lanes: PlanLane[] = bars.map((b) => ({ name: b.name, windows: lane(resets(name, b.name)) }));
    return { account: name, kind, lanes, ...(paid ? { paid } : {}), ...(pay ? { pay } : {}), ...(bill ? { bill } : {}) };
  };
  /** Запись подписки ресурса — из счёта или руками: у Claude тариф 5x или 10x идёт в ресурс; запись, чей период ещё идёт, называет «оплачено до»,
   *  если срока нет или он раньше конца периода. */
  const record = (name: string, rec: Omit<Bill, "account" | "by">) => {
    const k = keys.find((x) => x.name === name)!, was = bills.get(name);
    if (was && rec.start < was.start) throw new Refusal("stale", `у ресурса ${name} действует запись с началом периода ${was.start} — позже этой (${rec.start}): запись не принята`);
    if (k.protocol === CLAUDE && rec.tier !== "5x" && rec.tier !== "10x") throw new Refusal("bad_input", `тариф аккаунта Claude — 5x или 10x, назван ${rec.tier}`);
    const bill: Bill = { account: name, ...rec, by: c.ME };
    bills.set(name, bill);
    if (k.protocol === CLAUDE) k.tier = rec.tier as "5x" | "10x";
    const end = k.protocol === CLAUDE ? billPaid(bill) : 0;
    const paid = end > now() && (k.paid === undefined || k.paid < end) ? end : undefined;
    if (paid) k.paid = paid;
    c.changed("keys");
    moves.push({ at: now(), machine: "", part: "services", level: "info", msg: "account.use", account: name, kind: "plan", text: `${who(name)}: ${rec.invoice ? `счёт ${rec.invoice}` : "границы подписки"} · ${rec.start} — ${rec.end} · ${rec.tier} · ${rec.amount} ${rec.currency} · ${c.ME}` } as LogRow);
    return { bill, ...(k.paid ? { paid: k.paid } : {}) };
  };

  return {
    "strategy.get": (f) => ({ accounts: mine().map((k) => planOf(k.name, k.protocol as AccountKind, f.from, f.to)) }),
    // две формы: границы подписки руками — ресурсу любого вида; час платежа — только аккаунту Claude: оплачено до того же часа следующего месяца
    "strategy.set": (f) => {
      const k = mine().find((x) => x.name === f.account);
      if (!k) throw new Refusal("not_found", `ресурса ${f.account} у флота нет`);
      if (f.start !== undefined) return (record(k.name, { tier: f.tier, start: f.start, end: f.end, amount: f.amount, currency: f.currency }), {});
      if (f.since === undefined) throw new Refusal("bad_input", "одним вызовом одно: границы подписки — start, end, tier, amount и currency вместе; либо час платежа аккаунта Claude — since");
      if (k.protocol !== CLAUDE) throw new Refusal("bad_input", `${f.account} — ресурс вида ${k.protocol}: час платежа записывается только аккаунту Claude — цикл «платёж и кенсел» есть только у него`);
      const until = addMonth(f.since);
      k.paid = until;
      c.changed("keys");
      moves.push({ at: now(), machine: "", part: "services", level: "info", msg: "account.use", account: f.account, kind: "plan", text: `${who(k.name)}: оплачено до ${new Date(until).toLocaleString("ru", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${c.ME}` } as LogRow);
      return {};
    },
    // счёт: продавец в тексте называет вид ресурса, почта — ресурс этого вида; мок берёт номер и тариф, период начинается сегодня — человек только что заплатил
    "strategy.bill": (f) => {
      const text = String(f.text).replace(/\u0000/g, "-");
      const kind: AccountKind = /google play/i.test(text) ? GEMINI : /openai/i.test(text) ? CHATGPT : CLAUDE;
      const invoice = /(?:Invoice|Order) number:?\s*([A-Z0-9.-]+)/.exec(text)?.[1];
      const k = keys.find((x) => x.protocol === kind && text.toLowerCase().includes(resourceMail(x.name).toLowerCase()));
      if (!invoice || !k) throw new Refusal("bad_bill", `счёт не распознан — не найдено: ${[!invoice && "номер (Invoice number)", !k && "почта ресурса"].filter(Boolean).join(", ")}. Нужен весь текст счёта из PDF`);
      const tier = kind === CLAUDE ? (/max plan - 5x|max 5x/i.test(text) ? "5x" : "10x") : kind === CHATGPT ? "ChatGPT Pro" : "Google AI Ultra";
      const amount = Number(/(?:Amount due|Total)\s*[^\d]*([\d.,]+)/.exec(text)?.[1]?.replace(",", "") ?? (tier === "5x" ? 100 : 200));
      return record(k.name, { invoice, tier, start: day(now()), end: day(addMonth(now())), amount, currency: kind === GEMINI ? "TRY" : "USD", issued: day(now()) });
    },
  };
}

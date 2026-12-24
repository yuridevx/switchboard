// Мок плана ресурсов по договору strategy.*. Как у службы: по каждому ресурсу любого вида — полосы его окон на названном отрезке (полосы вида —
// функция договора), оплата и действующая запись подписки. Окна — недели от часа сброса, который называет провайдер, целиком каждая, что задевает
// отрезок. Цикл «платёж и кенсел» — только у Claude: недели 10x до конца 10x, окна 5x до часа следующего 10x и прогноз 10x на месяц; шаги —
// «5x» в конец 10x и «10x» за 36 часов до сброса недели после той, где 10x кончился. У ChatGPT и Antigravity «оплачено до» — день продления
// из записи подписки, окна идут без разрыва.
import { utcWord, barsOf, CHATGPT, CLAUDE, GEMINI, isAccount, Refusal, resourceLabel, resourceMail, type AccountKind, type Bill, type Every, type FleetLine, type PlanAccount, type PlanLane, type PlanStep, type PlanWindow, type Tier } from "@sb/protocol";
import type { MockCtx } from "./screens.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
/** За сколько до сброса недели начинают месяц 10x: первое окно 10x после шага — такой длины. */
const BURN = 36 * HOUR;
/** То же число следующего месяца, тот же час. */
const subMonth = (t: number) => { const d = new Date(t), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)).getUTCDate(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes()); };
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
  const lay = (r: number, from: number, to: number, tier?: Tier) => { const out: PlanWindow[] = []; for (let a = from; a < to; ) { const b = Math.min(next(r, a), to); out.push({ from: a, to: b, ...(tier ? { tier } : {}) }); a = b; } return out; };
  /** до какого часа оплачен аккаунт Claude — в записи ключа, как у службы: у каждого своя фаза цикла; у lab, crm и awesomeprojectnight платёж не записан; у ops подписка
   *  кончилась давно */
  const PHASE = ["night", "yuri", "ops", "anya", "lab", "core", "dev", "qa", "docs", "sales", "ml", "data", "edge", "bot", "pay", "work", "crm", "ext", "sup", "awesomeprojectmain"];
  mine().filter((k) => k.protocol === CLAUDE).forEach((k) => {
    const r = resets(k.name, barsOf(CLAUDE).at(-1)!.name), i = PHASE.indexOf(who(k.name));
    if (!r || i < 0) return;
    if (["lab", "crm"].includes(who(k.name))) return;
    const n = next(r, now());
    // 10x кончается через BURN после сброса недели; аккаунт на 5x купил его в час конца 10x — одну или две недели назад: оплачено на месяц от него
    k.paid = who(k.name) === "ops" ? n - WEEK + BURN - 3 * DAY - WEEK : k.tier === "5x" ? addMonth(n - 2 * WEEK + BURN + (i % 2) * WEEK) : n + (i % 4) * WEEK - WEEK + BURN;
  });
  /** действующая запись подписки ресурса: у аккаунтов Claude с записанным сроком счёт есть с начала — период кончается днём срока, тариф и сумма —
   *  по тарифу ресурса; у одного аккаунта ChatGPT — счёт, у одного Antigravity — квитанция Google Play в лирах; у остальных записи нет */
  const bills = new Map<string, Bill>();
  /** прежние записи подписки: их сменила новая */
  const past: Bill[] = [];
  /** платежи, записанные часом: за день — один */
  const pays = new Map<string, PlanStep>();
  keys.forEach((k, i) => { if (k.paid) bills.set(k.name, { account: k.name, invoice: `MOCK${1000 + i}-0001`, tier: k.tier ?? "10x", start: day(k.paid - 31 * DAY), end: day(k.paid), amount: k.tier === "5x" ? 100 : 200, currency: "USD", by: c.MY_ADDR }); });
  const seed = (kind: AccountKind, mail: string, tier: string, inDays: number, amount: number, currency: string) => {
    const k = keys.find((x) => x.protocol === kind && resourceMail(x.name) === mail);
    if (k) bills.set(k.name, { account: k.name, invoice: `MOCK-${kind}-0001`, tier, start: day(now() + (inDays - 30) * DAY), end: day(now() + inDays * DAY), amount, currency, by: c.MY_ADDR });
  };
  seed(CHATGPT, "yuri@example.com", "ChatGPT Pro", 3, 200, "USD");
  seed(GEMINI, "yuri.g@example.com", "Google AI Ultra", 19, 8999.99, "TRY");
  seed(GEMINI, "researchlaboratory.g@example.com", "Google AI Ultra", 12, 8999.99, "TRY");
  /** План ресурса на отрезке: полосы вида; у Claude неделю 10x режет конец 10x («оплачено до», у аккаунта на 5x — оно же минус месяц),
   *  за ним — окна 5x до часа следующего 10x: за BURN до сброса недели после той, где 10x кончился; час прошёл — после своего сброса на неделю позже. */
  const planOf = (name: string, kind: AccountKind, from: number, to: number): PlanAccount => {
    const k = keys.find((x) => x.name === name), bars = barsOf(kind), t = now(), bill = bills.get(name);
    const paid = kind === CLAUDE ? k?.paid : bill ? billPaid(bill) : undefined;
    const lead = kind === CLAUDE ? resets(name, bars.find((b) => b.five)!.name) : undefined;
    const end = kind !== CLAUDE || !k?.tier || !paid ? undefined : k.tier === "5x" ? subMonth(paid) : paid;
    let ten: number | undefined;
    if (end && lead) { let reset = next(lead, end) + WEEK; while (reset <= t) reset += WEEK; ten = reset - BURN; }
    const steps: PlanStep[] | undefined = end && ten ? [...(k?.tier === "5x" ? [] : [{ at: end, tier: "5x" as const }]), { at: ten, tier: "10x" }] : undefined;
    const lane = (r?: number, every: Every = "week"): PlanWindow[] => {
      if (!r || to <= from) return [];
      if (every === "month") return [{ from: subMonth(r), to: r }, { from: r, to: addMonth(r) }].filter((w) => w.to > from && w.from < to);
      const a = next(r, from) - WEEK, b = next(r, to - 1);
      return (!end || !ten ? lay(r, a, b) : [...lay(r, a, Math.min(end, b)), ...lay(r, end, ten, "5x"), ...lay(r, ten, addMonth(ten))]).filter((w) => w.to > from && w.from < to);
    };
    const lanes: PlanLane[] = bars.map((b) => ({ name: b.name, windows: lane(resets(name, b.name), b.every) }));
    const on = [...past, ...bills.values()].filter((b) => b.account === name && b.start >= day(from) && b.start <= day(to - 1));
    const hours = [...pays].filter(([id, p]) => id === `${name} ${day(p.at)}` && p.at >= from && p.at < to && !on.some((b) => b.start === day(p.at) && b.tier === p.tier)).map(([, p]) => p);
    return { account: name, lanes, ...(paid ? { paid } : {}), ...(steps ? { steps } : {}), ...(bill ? { bill } : {}), ...(on.length ? { bills: on } : {}), ...(hours.length ? { pays: hours } : {}) };
  };
  /** Запись подписки ресурса — из счёта или руками: у Claude тариф 5x или 10x идёт в ресурс; запись, чей период ещё идёт, называет «оплачено до»,
   *  если срока нет или он раньше конца периода. */
  const record = (name: string, rec: Omit<Bill, "account" | "by">) => {
    const k = keys.find((x) => x.name === name)!, was = bills.get(name);
    if (was && rec.start < was.start) throw new Refusal("stale", `у ресурса ${name} действует запись с началом периода ${was.start} — позже этой (${rec.start}): запись не принята`);
    if (k.protocol === CLAUDE && rec.tier !== "5x" && rec.tier !== "10x") throw new Refusal("bad_input", `тариф аккаунта Claude — 5x или 10x, назван ${rec.tier}`);
    const bill: Bill = { account: name, ...rec, by: c.MY_ADDR };
    if (was) past.push(was);
    bills.set(name, bill);
    if (k.protocol === CLAUDE) k.tier = rec.tier as "5x" | "10x";
    const end = k.protocol === CLAUDE ? billPaid(bill) : 0;
    const paid = end > now() && (k.paid === undefined || k.paid < end) ? end : undefined;
    if (paid) k.paid = paid;
    c.changed("keys");
    moves.push({ t: now(), machine: "", part: "services", level: "info", msg: "account.use", account: name, kind: "plan", why: `${who(name)}: ${rec.invoice ? `счёт ${rec.invoice}` : "границы подписки"} · ${rec.start} — ${rec.end} · ${rec.tier} · ${rec.amount} ${rec.currency} · ${c.MY_ADDR}` } as FleetLine);
    return { bill, ...(k.paid ? { paid: k.paid } : {}) };
  };

  return {
    "strategy.get": (f) => ({ accounts: mine().map((k) => planOf(k.name, k.protocol as AccountKind, f.from, f.to)) }),
    // две формы: границы подписки руками — ресурсу любого вида; час платежа — только аккаунту Claude: оплачено до того же часа следующего месяца
    "strategy.set": (f) => {
      const k = mine().find((x) => x.name === f.account);
      if (!k) throw new Refusal("not_found", `ресурса ${f.account} у флота нет`);
      if (f.start !== undefined && f.end < f.start) throw new Refusal("bad_input", `конец периода ${f.end} раньше начала ${f.start}`);
      if (f.start !== undefined) return (record(k.name, { tier: f.tier, start: f.start, end: f.end, amount: f.amount, currency: f.currency }), {});
      if (f.since === undefined) throw new Refusal("bad_input", "одним вызовом одно: границы подписки — start, end, tier, amount и currency вместе; либо час платежа аккаунта Claude — since и tier");
      if (k.protocol !== CLAUDE) throw new Refusal("bad_input", `${f.account} — ресурс вида ${k.protocol}: час платежа записывается только аккаунту Claude — цикл «платёж и кенсел» есть только у него`);
      if (f.tier !== "5x" && f.tier !== "10x") throw new Refusal("bad_input", "час платежа аккаунта Claude называет, что куплено, — tier: 5x или 10x");
      const until = addMonth(f.since);
      k.paid = until;
      k.tier = f.tier;
      pays.set(`${k.name} ${day(f.since)}`, { at: f.since, tier: f.tier });
      c.changed("keys");
      moves.push({ t: now(), machine: "", part: "services", level: "info", msg: "account.use", account: f.account, kind: "plan", why: `${who(k.name)}: ${f.tier} · оплачено до ${utcWord(until)} · ${c.MY_ADDR}` } as FleetLine);
      return {};
    },
    // счёт: продавец в тексте называет вид ресурса, почта — ресурс этого вида; мок берёт номер и тариф, период начинается сегодня — человек только что заплатил
    "strategy.bill": (f) => {
      const text = String(f.text).replace(/\u0000/g, "-");
      const kind: AccountKind = /google play/i.test(text) ? GEMINI : /openai/i.test(text) ? CHATGPT : CLAUDE;
      const invoice = /(?:Invoice|Order) number:?\s*([A-Z0-9.-]+)/.exec(text)?.[1];
      const mail = (text.match(/[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g) ?? []).map((x) => x.toLowerCase()).find((x) => !/@(anthropic|openai)\.com$/.test(x));
      if (!invoice || !mail) throw new Refusal("bad_bill", `счёт не распознан — не найдено: ${[!invoice && "номер (Invoice number)", !mail && "почта аккаунта"].filter(Boolean).join(", ")}. Нужен весь текст счёта из PDF`);
      const k = keys.find((x) => x.protocol === kind && resourceMail(x.name).toLowerCase() === mail);
      if (!k) throw new Refusal("not_found", `счёт выписан на ${mail}: ресурса вида ${kind} с такой почтой у флота нет`);
      const tier = kind === CLAUDE ? (/max plan - 5x|max 5x/i.test(text) ? "5x" : "10x") : kind === CHATGPT ? "ChatGPT Pro" : "Google AI Ultra";
      const amount = Number(/(?:Amount due|Total)\s*[^\d]*([\d.,]+)/.exec(text)?.[1]?.replace(",", "") ?? (tier === "5x" ? 100 : 200));
      return record(k.name, { invoice, tier, start: day(now()), end: day(addMonth(now())), amount, currency: kind === GEMINI ? "TRY" : "USD" });
    },
  };
}

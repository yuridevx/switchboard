// Мок стратегии подписок: план аккаунтов Claude по договору strategy.*. Цикл аккаунта здесь упрощён: апгрейд на 10x за 40 часов до сброса недели,
// четыре полные недели, последнее окно 32 часа, откат в день оплаты, четыре дня на 5x. Настоящая служба считает час апгрейда моделью.
// Аккаунту в плане мок ставит то же, что служба: окно в записи ключа и режим обоих каналов — «выжечь» в коротком окне, иначе «по счёту».
import { CLAUDE, Refusal, type LogRow, type PlanAccount, type PlanStep, type PlanWindow } from "@sb/protocol";
import type { MockCtx } from "./screens.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const MONTH = 31 * DAY, CYCLE = 35 * DAY;

export function strategyHandlers(c: MockCtx): Record<string, (f: any) => unknown> {
  const { T, now, keys, moves } = c;
  const mail = (n: string) => `${n}@example.com`;
  /** up — час апгрейда идущего цикла. night только что поднят (идёт окно 40 часов), у yuri идёт последнее окно перед откатом, ops ждёт на 5x,
   *  anya в середине цикла; остальные — каждый в своей точке. У work, crm, ext, sup счёта нет: в план их не поставить. */
  const cycles: Record<string, number> = {
    [mail("night")]: T - 8 * HOUR, [mail("yuri")]: T + 20 * HOUR - MONTH, [mail("ops")]: T + 3 * DAY + 5 * HOUR, [mail("anya")]: T + 7 * HOUR - 40 * HOUR - 14 * DAY,
  };
  ["lab", "core", "dev", "qa", "docs", "sales", "ml", "data", "edge", "bot", "pay"].forEach((n, k) => { cycles[mail(n)] = T - ((k * 61 + 20) % 700) * HOUR; });
  const on = new Set(Object.keys(cycles));
  /** счёт ops выписан до отката: нужен свежий */
  const stale = new Set([mail("ops")]);
  const notes: Record<string, string> = { [mail("night")]: "после апгрейда сброс недели на месте" };

  const planOf = (name: string): PlanAccount => {
    const up0 = cycles[name];
    if (up0 === undefined) return { account: name, on: false, bill: "missing", windows: [], steps: [] };
    if (!on.has(name)) return { account: name, on: false, bill: stale.has(name) ? "stale" : "ok", windows: [], steps: [] };
    const windows: PlanWindow[] = [], steps: PlanStep[] = [];
    // прошлый, идущий и следующий циклы: календарю хватает двух недель вперёд
    for (let up = up0 - CYCLE; up < now() + 45 * DAY; up += CYCLE) {
      const reset = up + 40 * HOUR, down = up + MONTH;
      windows.push({ from: up - 4 * DAY, to: up, tier: "5x" }, { from: up, to: reset, tier: "10x", burn: true });
      for (let i = 0; i < 4; i++) windows.push({ from: reset + i * 7 * DAY, to: reset + (i + 1) * 7 * DAY, tier: "10x" });
      windows.push({ from: reset + 28 * DAY, to: down, tier: "10x", burn: true });
      steps.push({ at: up, kind: "up" }, { at: down, kind: "down" });
    }
    const t = now();
    return {
      account: name, on: true, bill: stale.has(name) ? "stale" : "ok", windows: windows.filter((w) => w.to > t - 2 * DAY && w.from < t + 45 * DAY),
      steps: steps.filter((s) => s.at > t && s.at < t + 45 * DAY), ...(notes[name] ? { check: notes[name] } : {}),
    };
  };
  /** Ведение: аккаунту в плане — окно и режим каналов; вне плана окно снято, режимы остаются. */
  const lead = (name: string) => {
    const k = keys.find((x) => x.name === name);
    if (!k) return;
    const cur = planOf(name).windows.find((w) => w.from <= now() && w.to > now());
    if (!cur) return void delete k.strategy;
    const mode = cur.burn ? ("burn" as const) : ("auto" as const);
    k.strategy = { from: cur.from, to: cur.to };
    k.channels = { fable: { ...k.channels?.fable, mode }, other: { ...k.channels?.other, mode } };
  };
  for (const name of on) lead(name);

  return {
    "strategy.get": () => ({ accounts: keys.filter((k) => k.protocol === CLAUDE).map((k) => planOf(k.name)) }),
    "strategy.set": (f) => {
      const who = String(f.account).split("@")[0];
      if (!keys.some((k) => k.name === f.account && k.protocol === CLAUDE)) throw new Refusal("not_found", `аккаунта Claude ${f.account} у флота нет`);
      if (f.on && cycles[f.account] === undefined) throw new Refusal("no_bill", `${who}: счёта нет — загрузите счёт подписки, и аккаунт встанет в план`);
      if (f.on) on.add(f.account); else on.delete(f.account);
      lead(f.account);
      moves.push({ at: now(), machine: "", part: "services", level: "info", msg: "account.use", account: f.account, kind: "plan", text: `${who}: ${f.on ? "в плане" : "вне плана"} · ${c.ME}` } as LogRow);
      return {};
    },
    // счёт: мок берёт из текста номер, почту аккаунта и план; период начинает сегодня — аккаунт только что поднят или только что откатился
    "strategy.bill": (f) => {
      const text = String(f.text);
      const invoice = /Invoice number\s*([A-Z0-9]+-\d+)/.exec(text.replace(/\u0000/g, "-"))?.[1];
      const account = keys.find((k) => k.protocol === CLAUDE && text.toLowerCase().includes(k.name))?.name;
      if (!invoice || !account) throw new Refusal("bad_bill", `счёт не распознан — не найдено: ${[!invoice && "номер (Invoice number)", !account && "почта аккаунта"].filter(Boolean).join(", ")}. Нужен весь текст счёта из PDF`);
      const tier = /max plan - 5x|claude max/i.test(text) ? ("5x" as const) : ("10x" as const);
      const day = (t: number) => new Date(t).toISOString().slice(0, 10);
      cycles[account] = tier === "10x" ? now() - HOUR : now() + 4 * DAY;
      stale.delete(account);
      lead(account);
      return { bill: { account, invoice, tier, start: day(now()), end: day(now() + MONTH), amount: tier === "10x" ? 200 : 100, currency: "USD" } };
    },
  };
}

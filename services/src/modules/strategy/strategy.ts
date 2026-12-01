// Стратегия подписок аккаунтов Claude: ведёт аккаунты, поставленные в план. Человек загружает счета и нажимает апгрейд в биллинге Claude — остальное её.
// Вход — три вещи: поля счетов (свои записи), окно недели аккаунта (его называет Claude, хранит служба ключей) и время. План из них считается на каждый
// запрос и нигде не хранится: новый счёт или новый час сброса — и окна уже другие.
// Ведение — одна сверка «что должно стоять сейчас»: аккаунту в плане служба ключей получает его идущее окно и режим обоих каналов («выжечь» в окне,
// обрезанном биллингом, иначе «по счёту»). Сверку зовут смена входа (счёт, «в плане») и один будильник на ближайшую границу окна или шаг человека.
// Перед шагом человека — пуш админам: за час и в час. После апгрейда сверка смотрит, остался ли сброс недели на своей сетке: от этого зависит час
// следующего апгрейда — ветку расписания план выбирает сам.
import { CHANNELS, errFields, Refusal, type Bill, type ChannelMode, type PlanAccount, type StrategyWindow } from "@sb/protocol";
import type { Ctx, Env, Module, Outside } from "../../env.ts";
import { records, type Op } from "../../records.ts";
import { line } from "../analytics/contract.ts";
import { drop, on, set } from "../clock/contract.ts";
import { claudeAccounts, lead, type ClaudeAccount } from "../keys/contract.ts";
import { sendTo } from "../reach/contract.ts";
import { parse } from "./bill.ts";
import { DAY, HOUR, layout, offGrid, type Period } from "./model.ts";

const NAME = "strategy";
const SCHEMA = [
  // счёт — только его поля; since и until — дни периода; at — когда загружен
  "CREATE TABLE IF NOT EXISTS bills (invoice TEXT PRIMARY KEY, account TEXT NOT NULL, tier TEXT NOT NULL, since TEXT NOT NULL, until TEXT NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, issued TEXT NOT NULL, at INTEGER NOT NULL)",
  // аккаунт в плане. anchor — час сброса недели, каким он был на 5x, до апгрейда; checked — счёт апгрейда, после которого сетка уже сверена;
  // note — что сверка показала; told — о каком шаге человека уже был пуш
  "CREATE TABLE IF NOT EXISTS led (account TEXT PRIMARY KEY, anchor INTEGER, checked TEXT, note TEXT, told TEXT)",
  // что о подписке проверено: апгрейд сдвигает сброс недели на свой час
  "CREATE TABLE IF NOT EXISTS facts (id INTEGER PRIMARY KEY CHECK (id = 1), shift INTEGER NOT NULL)",
];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);
/** Имя правила часов и его вид: будильник у стратегии один на флот. */
const TIMER = "strategy";
/** Число недели после апгрейда ещё не свежее счёта — сверка повторяется с этим шагом, пока счёту нет двух часов: машины обходят аккаунты раз в десять минут. */
const RECHECK_MS = 15 * 60_000, RECHECK_FOR_MS = 2 * HOUR;

type BillRow = { invoice: string; account: string; tier: "5x" | "10x"; since: string; until: string; amount: number; currency: string; issued: string; at: number };
type Led = { account: string; anchor: number | null; checked: string | null; note: string | null; told: string | null };
/** Всё, из чего считается план: аккаунты Claude флота, кто в плане, последний счёт каждого и проверенный факт о сбросе недели. */
type Seen = { accounts: ClaudeAccount[]; led: Map<string, Led>; last: Map<string, BillRow>; shift: boolean };

const short = (name: string) => name.split("@")[0];
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** Период счёта для модели. В счёте названы дни, часа нет. Счёт 10x: апгрейд считается с начала своего дня, а откат — концом дня оплаты (UTC):
 *  час апгрейда после отката план не назовёт раньше, чем откат на самом деле сработал. Счёт 5x выписан самим откатом: откат уже был,
 *  дни на 5x идут с начала его дня — у аккаунта есть идущее окно и в день загрузки счёта. */
const periodOf = (b: BillRow): Period => ({ tier: b.tier, start: dayMs(b.since), end: dayMs(b.until) + (b.tier === "10x" ? DAY : 0) });
/** Идёт оплаченный период 10x. */
const on10 = (b: BillRow, now: number) => b.tier === "10x" && periodOf(b).end > now;
const outside = (ctx: Ctx): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });

async function read(env: Env, fleet: string): Promise<Seen> {
  const d = db(env, fleet);
  const [accounts, led, bills, fact] = await Promise.all([
    claudeAccounts(env, fleet), d.all<Led>("SELECT * FROM led"),
    // последний счёт аккаунта — с самым поздним началом периода; в один день позже тот, что выписан и загружен позже
    d.all<BillRow>("SELECT * FROM bills ORDER BY since, issued, at"), d.first<{ shift: number }>("SELECT shift FROM facts WHERE id = 1"),
  ]);
  return { accounts, led: new Map(led.map((r) => [r.account, r])), last: new Map(bills.map((b) => [b.account, b])), shift: !!fact?.shift };
}

/** План аккаунта на этот час. В плане — аккаунт, который туда поставили и у которого есть счёт. */
function planOf(s: Seen, a: ClaudeAccount, now: number): PlanAccount {
  const b = s.last.get(a.name), row = s.led.get(a.name);
  const { windows, steps } = b && row ? layout(periodOf(b), a.week?.resets, s.shift, now) : { windows: [], steps: [] };
  return { account: a.name, on: !!b && !!row, bill: !b ? "missing" : periodOf(b).end > now ? "ok" : "stale", windows, steps, ...(row?.note ? { check: row.note } : {}) };
}

/** Сверка: что должно стоять сейчас. Пишет службе ключей окна и режимы аккаунтов в плане, зовёт человека к его шагу, ставит будильник на ближайшую границу. */
export async function apply(env: Env, fleet: string, w: Outside, now = Date.now()): Promise<void> {
  const d = db(env, fleet), s = await read(env, fleet);
  const ops: Op[] = [], due: number[] = [], calls: string[] = [];
  const changes: Array<{ name: string; window: StrategyWindow | null; mode?: ChannelMode }> = [];

  // после апгрейда: остался ли сброс недели на прежней сетке. Факт один на флот, верно последнее наблюдение
  for (const a of s.accounts) {
    const row = s.led.get(a.name), b = s.last.get(a.name), resets = a.week?.resets;
    if (!row || !b || !resets) continue;
    if (!on10(b, now)) {
      // аккаунт на 5x: запомнить его сетку до апгрейда
      if (row.anchor !== resets) ops.push(["UPDATE led SET anchor = ? WHERE account = ?", resets, a.name]);
      continue;
    }
    if (row.checked === b.invoice || row.anchor === null) continue;
    const moved = offGrid(resets, row.anchor);
    // сетка та же, а число недели снято раньше, чем загружен счёт, — оно могло быть ещё до апгрейда: ждём свежего
    if (!moved && a.week!.at <= b.at) {
      if (now - b.at < RECHECK_FOR_MS) due.push(now + RECHECK_MS);
      continue;
    }
    s.shift = moved;
    row.note = moved ? "апгрейд сдвинул сброс недели на свой час" : "после апгрейда сброс недели на месте";
    ops.push(["UPDATE led SET checked = ?, note = ? WHERE account = ?", b.invoice, row.note, a.name], ["INSERT OR REPLACE INTO facts (id, shift) VALUES (1, ?)", moved ? 1 : 0]);
    w.log.info("стратегия: сверка после апгрейда", { module: NAME, fleet, account: a.name, shift: moved });
  }

  for (const a of s.accounts) {
    const p = planOf(s, a, now);
    const cur = p.on ? p.windows.find((x) => x.from <= now && x.to > now) : undefined;
    if (cur) {
      const mode: ChannelMode = cur.burn ? "burn" : "auto";
      if (a.strategy?.from !== cur.from || a.strategy?.to !== cur.to || CHANNELS.some((ch) => a.channels[ch].mode !== mode)) changes.push({ name: a.name, window: { from: cur.from, to: cur.to }, mode });
      due.push(cur.to);
    } else if (a.strategy) changes.push({ name: a.name, window: null });
    // шаг человека: пуш за час и в час; о каждом счёте — не больше двух
    const up = p.steps.find((x) => x.kind === "up"), b = s.last.get(a.name), row = s.led.get(a.name);
    if (!up || !b || !row) continue;
    due.push(up.at - HOUR, up.at);
    const stage = now >= up.at ? 2 : now >= up.at - HOUR ? 1 : 0;
    if (!stage || row.told === `${b.invoice}/2` || row.told === `${b.invoice}/${stage}`) continue;
    ops.push(["UPDATE led SET told = ? WHERE account = ?", `${b.invoice}/${stage}`, a.name]);
    calls.push(stage === 2 ? `${short(a.name)}: пора нажать апгрейд на 10x, поставить откат на конец цикла и загрузить счёт` : `${short(a.name)}: через час — апгрейд на 10x`);
  }

  if (ops.length) await d.batch(ops);
  await lead(env, fleet, w, changes);
  if (calls.length) {
    const to = await w.platform.admins(fleet);
    await Promise.all(to.flatMap((person) => calls.map((text) => sendTo({ env, fleet, platform: w.platform, fetch: w.fetch, log: w.log }, { to: person, title: "План подписок", text, kind: "alert", subject: NAME, force: true }))))
      .catch((e: unknown) => w.log.warn("стратегия: человек не позван", { module: NAME, fleet, ...errFields(e) }));
  }
  const next = Math.min(...due.filter((t) => t > now));
  if (Number.isFinite(next)) await set(env, fleet, { id: TIMER, kind: TIMER, at: next }, now);
  else await drop(env, fleet, { id: TIMER });
}

on(TIMER, (env, fleet, _input, w) => apply(env, fleet, w, w.now));

export const strategy: Module = {
  name: NAME,
  handlers: {
    async "strategy.get"(_i, ctx) {
      const s = await read(ctx.env, ctx.fleet), now = Date.now();
      return { accounts: s.accounts.map((a) => planOf(s, a, now)) };
    },

    /** Аккаунт в плане или вне его. Из плана режимы каналов остаются как стоят — дальше их ставит человек. */
    async "strategy.set"(i: { account: string; on: boolean }, ctx) {
      const d = db(ctx.env, ctx.fleet);
      if (!(await claudeAccounts(ctx.env, ctx.fleet)).some((a) => a.name === i.account)) throw new Refusal("not_found", `аккаунта Claude ${i.account} у флота нет`);
      if (i.on) {
        if (!(await d.first("SELECT invoice FROM bills WHERE account = ? LIMIT 1", i.account))) throw new Refusal("no_bill", `${short(i.account)}: счёта нет — загрузите счёт подписки, и аккаунт встанет в план`);
        await d.run("INSERT OR IGNORE INTO led (account) VALUES (?)", i.account);
      } else await d.run("DELETE FROM led WHERE account = ?", i.account);
      await apply(ctx.env, ctx.fleet, outside(ctx));
      await line(ctx.env, ctx.fetch, ctx.fleet, { file: NAME, msg: "account.use", account: i.account, kind: "plan", text: `${short(i.account)}: ${i.on ? "в плане" : "вне плана"} · ${ctx.who.addr}`, data: { by: ctx.who.addr, on: i.on } })
        .catch((e: unknown) => ctx.log.warn("строка истории о плане не записалась", { module: NAME, account: i.account, ...errFields(e) }));
      return {};
    },

    /** Счёт из текста PDF: остаются поля; счёт с тем же номером заменяет запись. Даты плана аккаунта пересчитаны к ответу. */
    async "strategy.bill"(i: { text: string }, ctx) {
      const { issued, ...bill } = parse(i.text);
      const account = (await claudeAccounts(ctx.env, ctx.fleet)).find((a) => a.name.toLowerCase() === bill.account)?.name;
      if (!account) throw new Refusal("not_found", `счёт выписан на ${bill.account}: такого аккаунта Claude у флота нет`);
      const b: Bill = { ...bill, account };
      await db(ctx.env, ctx.fleet).run(
        "INSERT OR REPLACE INTO bills (invoice, account, tier, since, until, amount, currency, issued, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        b.invoice, b.account, b.tier, b.start, b.end, b.amount, b.currency, issued, Date.now(),
      );
      await apply(ctx.env, ctx.fleet, outside(ctx));
      return { bill: b };
    },
  },
};

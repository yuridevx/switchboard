// Эталоны напоминания о шаге плана (чьё: слово пользователя 8 дек. 2026): в час шага цикла оплаты аккаунта Claude админу флота уходит уведомление —
// какой аккаунт и что купить. Правило часов одно — на ближайший будущий час шага; ставит его запись покупки и само срабатывание.
// Уведомление видно вызовом бота Telegram: чат админа привязан кодом, текст идёт открытым.
import { afterEach, describe, expect, it, vi } from "vitest";
import { resourceLabel, sha256hex, type PlanAccount, type PlanStep } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { fire, type Stand, stand } from "../../test/stand.ts";
import { list } from "./clock/clock.ts";
import { BURN, WEEK } from "./strategy/strategy.ts";

afterEach(() => void vi.useRealTimers());

const HOUR = 3_600_000, DAY = 24 * HOUR;
const A = "claude/owl@example.com", B = "claude/fox@example.com";
const TOKEN = "1:secret";
/** Полночь UTC часов теста — названный день, а не «через два дня от настоящих часов»: месяц 10x календарный, и в дни, когда
 *  покупка «20 дней назад» ложилась на край месяца (прогон 18 дек.), шаг сдвигался на два дня вместо одного. */
const D0 = Date.UTC(2027, 0, 10);
/** Сброс недели аккаунтов. */
const R = D0 + 3 * DAY + 10 * HOUR;
const now = (t: number) => vi.setSystemTime(t);
const ok = async (r: Promise<{ ok: boolean }>) => expect((await r).ok).toBe(true);
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never });

/** Флот с аккаунтами Claude, у каждого назван сброс недели; чат админа привязан к боту. Часы теста — с этого шага. */
async function fleet(names = [A]) {
  vi.useFakeTimers({ toFake: ["Date"] });
  now(D0);
  const s = stand();
  s.state.net = (url) => Response.json({ ok: true, result: url.endsWith("/getMe") ? { username: "sb_bot" } : { message_id: 1 } });
  await ok(s.ask("reach.bot", { token: TOKEN }));
  const { code } = (await s.ask("reach.telegram", {})).result as { code: string };
  await s.http("/telegram/" + s.fleet, { method: "POST", headers: { "x-telegram-bot-api-secret-token": await sha256hex("webhook|" + TOKEN) }, body: JSON.stringify({ message: { message_id: 1, chat: { id: 500 }, from: { id: 9 }, text: `/start ${code}` } }) });
  for (const n of names) {
    await ok(s.ask("keys.set", { name: n, protocol: "claude", value: `sk-ant-oat01-${n}` }));
    await ok(week(s, R, n));
  }
  s.seen.net.length = 0;
  return s;
}
const week = (s: Stand, resets: number, name = A) => s.ask("keys.limits", { name, limits: [{ name: "seven_day", used: 0.2, resets, at: Date.now() }] }, "klaptop");
const steps = async (s: Stand, name = A): Promise<PlanStep[] | undefined> =>
  ((await s.ask("strategy.get", { from: Date.now(), to: Date.now() + WEEK })).result as { accounts: PlanAccount[] }).accounts.find((a) => a.account === name)!.steps;
/** Правило напоминания в часах флота: его срок; правила нет — undefined. */
const rule = async (s: Stand) => (await list(s.env, s.fleet, "strategy")).map((t) => t.at)[0];
/** Уведомления, ушедшие с прошлого вызова: тексты сообщений бота. */
const told = (s: Stand): string[] => s.seen.net.splice(0).filter((n) => n.url.endsWith("/sendMessage")).map((n) => (JSON.parse(String(n.init!.body)) as { text: string }).text);
/** Часы дошли до at: сроки часов флота отработали. Ответ — сколько правил сработало. */
const tick = (s: Stand, at: number) => (now(at), fire(s.env, s.fleet, outside(s)));

describe("план подписок: напоминание о шаге", () => {
  it("1 (а) · срок пришёл — одно уведомление админу с именем аккаунта и тарифом шага; правило стоит на следующем шаге", async () => {
    const s = await fleet();
    expect(await rule(s)).toBeUndefined();
    await ok(s.ask("strategy.set", { account: A, since: D0 - 20 * DAY, tier: "10x" }));
    const [five, ten] = (await steps(s))!;
    expect([five!.tier, ten!.tier, five!.at > D0, ten!.at > five!.at]).toEqual(["5x", "10x", true, true]);
    expect(await rule(s)).toBe(five!.at);
    told(s);
    // час «купить 5x»
    expect(await tick(s, five!.at)).toBe(1);
    const first = told(s);
    expect(first).toHaveLength(1);
    expect(first[0]).toContain(resourceLabel(A));
    expect(first[0]).toContain("купить 5x, кенсел сразу");
    expect(await rule(s)).toBe(ten!.at);
    // до часа «повысить до 10x» правило молчит
    expect(await tick(s, ten!.at - HOUR)).toBe(0);
    expect(told(s)).toEqual([]);
    expect(await tick(s, ten!.at)).toBe(1);
    const second = told(s);
    expect(second).toHaveLength(1);
    expect(second[0]).toContain(resourceLabel(A));
    expect(second[0]).toContain("повысить до 10x, кенсел сразу");
    expect(second[0]).toContain(new Date(ten!.at + BURN).toISOString().slice(0, 16).replace("T", " "));
  });

  it("2 (б) · запись покупки сдвинула шаг — правило стоит на новом часе, в прежний час уведомления нет; в новый — есть", async () => {
    const s = await fleet();
    await ok(s.ask("strategy.set", { account: A, since: D0 - 20 * DAY, tier: "10x" }));
    const was = (await rule(s))!;
    await ok(s.ask("strategy.set", { account: A, since: D0 - 19 * DAY, tier: "10x" }));
    expect(await rule(s)).toBe(was + DAY);
    told(s);
    expect(await tick(s, was)).toBe(0);
    expect(told(s)).toEqual([]);
    expect(await tick(s, was + DAY)).toBe(1);
    expect(told(s)).toHaveLength(1);
  });

  it("3 · шаг сдвинут новым часом сброса недели — по прежнему сроку уведомления нет, правило стоит на новом часе шага", async () => {
    const s = await fleet();
    // на 5x: один шаг «10x», его час держится за сброс недели
    await ok(s.ask("strategy.set", { account: A, since: D0 - DAY, tier: "5x" }));
    const was = (await steps(s))![0]!.at;
    expect(await rule(s)).toBe(was);
    await ok(week(s, R + 5 * HOUR));
    const moved = (await steps(s))![0]!.at;
    expect(moved).toBe(was + 5 * HOUR);
    told(s);
    expect(await tick(s, was)).toBe(1);
    expect(told(s)).toEqual([]);
    expect(await rule(s)).toBe(moved);
    expect(await tick(s, moved)).toBe(1);
    expect(told(s)).toHaveLength(1);
  });

  it("4 (в) · шаг «10x» пропущен — правило стоит на его часе следующей недели и напоминает снова", async () => {
    const s = await fleet();
    await ok(s.ask("strategy.set", { account: A, since: D0 - DAY, tier: "5x" }));
    const ten = (await rule(s))!;
    expect(await tick(s, ten)).toBe(1);
    expect(told(s)).toHaveLength(1);
    expect(await rule(s)).toBe(ten + WEEK);
    expect(await tick(s, ten + WEEK)).toBe(1);
    expect(told(s).map((t) => t.includes("повысить до 10x"))).toEqual([true]);
    expect(await rule(s)).toBe(ten + 2 * WEEK);
  });

  it("5 · два аккаунта — правило одно, на ближайшем шаге; уведомление — тому аккаунту, чей час пришёл", async () => {
    const s = await fleet([A, B]);
    await ok(s.ask("strategy.set", { account: A, since: D0 - 20 * DAY, tier: "10x" }));
    await ok(s.ask("strategy.set", { account: B, since: D0 - 25 * DAY, tier: "10x" }));
    const a = (await steps(s, A))![0]!.at, b = (await steps(s, B))![0]!.at;
    expect(b).toBeLessThan(a);
    expect(await list(s.env, s.fleet, "strategy")).toHaveLength(1);
    expect(await rule(s)).toBe(b);
    told(s);
    expect(await tick(s, b)).toBe(1);
    const got = told(s);
    expect(got).toHaveLength(1);
    expect(got[0]).toContain(resourceLabel(B));
    expect(await rule(s)).toBe(a);
  });

  it("6 (г) · будущих шагов нет — правила нет: у аккаунта не назван час сброса недели", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    now(D0);
    const s = stand();
    await ok(s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-a" }));
    await ok(s.ask("strategy.set", { account: A, since: D0 - 20 * DAY, tier: "10x" }));
    expect(await steps(s)).toBeUndefined();
    expect(await rule(s)).toBeUndefined();
  });
});

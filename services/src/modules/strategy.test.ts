// Эталоны плана подписок: аккаунт в плане или вне его, недели лимита из часа сброса, который называет Claude.
// Источник: слово пользователя 3 дек. 2026 — апгрейд с $100 на $200 счётчик недели не обнуляет; план — «200 + ресеты + вейт»: фазы $100,
// счетов и шагов в биллинге у плана нет.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KeyRow, PlanAccount } from "@sb/protocol";
import { type Stand, stand } from "../../test/stand.ts";
import { list } from "./clock/clock.ts";
import { WEEK, weeks } from "./strategy/strategy.ts";

afterEach(() => vi.useRealTimers());

const HOUR = 3_600_000, DAY = 24 * HOUR;
const A = "owl@example.com", B = "fox@example.com";
/** Полночь UTC через два дня: часы теста впереди настоящих. */
const D0 = Math.floor(Date.now() / DAY) * DAY + 2 * DAY;
const now = (t: number) => vi.setSystemTime(t);

/** Флот с аккаунтами Claude; часы теста — с этого шага. */
async function fleet(names = [A]) {
  vi.useFakeTimers({ toFake: ["Date"] });
  now(D0);
  const s = stand();
  for (const n of names) expect(await s.ask("keys.set", { name: n, protocol: "claude", value: `sk-ant-oat01-${n}` })).toMatchObject({ ok: true });
  return s;
}
/** Окно недели аккаунта от машины. */
const week = (s: Stand, resets: number, at: number, name = A) => s.ask("keys.limits", { name, limits: [{ name: "seven_day", used: 0.2, resets, at }] }, "klaptop");
const plan = async (s: Stand, name = A) => ((await s.ask("strategy.get")).result as { accounts: PlanAccount[] }).accounts.find((a) => a.account === name)!;
const key = async (s: Stand, name = A) => ((await s.ask("keys.list")).result as { keys: KeyRow[] }).keys.find((k) => k.name === name)!;
const ok = async (r: Promise<{ ok: boolean }>) => expect((await r).ok).toBe(true);

describe("план подписок: недели лимита", () => {
  // чьё: код — сбросы идут от названного часа шагом в неделю
  it("1 · weeks: прошлая, идущая и три следующие недели подряд; идущая покрывает «сейчас»; час сброса в прошлом — та же сетка; час не назван — окон нет", () => {
    const R = D0 + 36 * HOUR;
    const w = weeks(R, D0);
    expect(w).toHaveLength(5);
    expect(w[1]).toEqual({ from: R - WEEK, to: R });
    for (let i = 1; i < w.length; i++) expect(w[i]!.from).toBe(w[i - 1]!.to);
    for (const x of w) expect(x.to - x.from).toBe(WEEK);
    // сам час сброса — уже следующая неделя
    expect(weeks(R, R)[1]).toEqual({ from: R, to: R + WEEK });
    // машина давно не называла час: сетка та же
    expect(weeks(R - 3 * WEEK, D0)).toEqual(w);
    expect(weeks(undefined, D0)).toEqual([]);
  });
});

describe("план подписок: аккаунт в плане", () => {
  // договор — strategy.set только админу флота
  it("2 · чужой аккаунт — not_found; не админу запрос закрыт; в план аккаунт встаёт без счёта", async () => {
    const s = await fleet();
    expect(await s.ask("strategy.set", { account: "nobody@example.com", on: true })).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("strategy.set", { account: A, on: true }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect((await plan(s)).on).toBe(false);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect((await plan(s)).on).toBe(true);
  });

  // слово пользователя 3 дек.: «200 + ресеты + вейт» — в плане только недели лимита, шагов в биллинге нет
  it("3 · strategy.get: у аккаунта — on и недели лимита от часа сброса, и вне плана; час сброса не назван — окон нет; тарифов, шагов и счёта в ответе нет", async () => {
    const s = await fleet([A, B]);
    const R = D0 + 36 * HOUR;
    await ok(week(s, R, D0));
    now(D0 + 20 * HOUR);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(await plan(s)).toEqual({ account: A, on: true, windows: weeks(R, D0 + 20 * HOUR) });
    expect(await plan(s, B)).toEqual({ account: B, on: false, windows: [] });
    // неделя сменилась: идущее окно — следующее
    now(R + HOUR);
    expect((await plan(s)).windows.find((w) => w.from <= R + HOUR && w.to > R + HOUR)).toEqual({ from: R, to: R + WEEK });
    await ok(s.ask("strategy.set", { account: A, on: false }));
    expect(await plan(s)).toEqual({ account: A, on: false, windows: weeks(R, R + HOUR) });
  });

  // слово пользователя 1 дек.: режимы каналов ставит человек — и в плане
  it("4 · аккаунт в плане: в keys.list у него strategy: true, машинам — один кадр на смену; повтор того же кадра не шлёт; из плана — отметки нет, режимы каналов как стояли", async () => {
    const s = await fleet([A, B]);
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    await ok(s.ask("keys.set", { name: A, protocol: "claude", channels: { other: { mode: "first" } } }));
    const base = told();
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(told()).toBe(base + 1);
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(told()).toBe(base + 1);
    expect((await key(s)).strategy).toBe(true);
    expect((await key(s, B)).strategy).toBeUndefined();
    // новый токен отметку не стирает
    await ok(s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-new1" }));
    expect(await key(s)).toMatchObject({ strategy: true, tail: "new1" });
    await ok(s.ask("strategy.set", { account: A, on: false }));
    const k = await key(s);
    expect(k.strategy).toBeUndefined();
    expect(k.channels).toEqual({ fable: { mode: "auto" }, other: { mode: "first" } });
  });

  // чьё: код — сроки окон ведёт машина: своих правил в часах флота у плана нет
  it("5 · план не ставит будильников: аккаунт в плане, неделя названа — правил вида strategy в часах нет", async () => {
    const s = await fleet();
    await ok(week(s, D0 + 36 * HOUR, D0));
    await ok(s.ask("strategy.set", { account: A, on: true }));
    expect(await list(s.env, s.fleet, "strategy")).toEqual([]);
  });
});

// Эталоны часов флота: правила времени лежат в записях, будильник у объекта один, срок приходит без запроса.
// По будильнику объект кладёт пришедшие правила в очередь и ставит следующий срок; работу делает получатель очереди.
// Доставку очереди стенд не делает: будильник кладёт сроки в подменённую очередь объекта, получателя зовёт тест.
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import type { Env, Outside, Tick } from "../env.ts";
import { type Stand, stand, fire } from "../../test/stand.ts";
import { drop, ensure, fire as due, list, on, set, ticks } from "./clock/clock.ts";

/** Что сработало: по флоту — имена правил в порядке вызова. */
const rang = new Map<string, string[]>();
on("test.ring", async (_env, fleet, input, w) => void rang.set(fleet, [...(rang.get(fleet) ?? []), `${w.id}${input === undefined ? "" : ":" + JSON.stringify(input)}`]));
// работа, которая читает свои записи: её счёт строк виден в строке срока
on("test.read", async (env, fleet) => void (await list(env, fleet)));
on("test.fail", async () => {
  throw new Error("работа упала");
});

const errors: string[] = [];
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error: (msg: string) => void errors.push(msg), with() { return this; } } });
const object = (s: Stand) => s.env.RECORDS.get(s.env.RECORDS.idFromName(`${s.fleet}/clock`));
const alarmOf = (s: Stand) => runInDurableObject(object(s), (_o, state) => state.storage.getAlarm());
const timers = (s: Stand, prefix?: string) => list(s.env, s.fleet, prefix);
/** Очередь сроков объекта часов: что будильник в неё положил; took — сколько сообщений в отправке. */
async function queueOf(s: Stand, took: (n: number) => void = () => {}): Promise<Tick[]> {
  const sent: Tick[] = [];
  const CLOCK = { sendBatch: async (all: { body: Tick }[]) => (took(all.length), void sent.push(...all.map((m) => m.body))) };
  await runInDurableObject(object(s), (o) => {
    const held = o as unknown as { env: Env };
    held.env = { ...held.env, CLOCK: CLOCK as unknown as Env["CLOCK"] };
  });
  return sent;
}
/** Получатель очереди сроков берёт всё, что в ней лежит. Ответ — подтверждена ли пачка. */
async function deliver(s: Stand, sent: Tick[]): Promise<boolean> {
  let acked = false;
  await ticks({ queue: "sb2-clock", messages: sent.splice(0).map((body) => ({ body })), ackAll: () => void (acked = true) } as unknown as MessageBatch<Tick>, s.env, s.deps);
  return acked;
}
/** Часы объекта стоят на at, пока идёт work. */
async function at<T>(ms: number, work: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => ms;
  try {
    return await work();
  } finally {
    Date.now = real;
  }
}

describe("часы флота", () => {
  // эталон 8 — чьё: факт (таймеры в разговорах сессий пересоздавали 57 раз в трёх проектах за неделю: они жили, пока жив процесс)
  it("8 · правило стоит в записях и срабатывает по будильнику без запроса; пропущено два срока — срабатывание одно, следующий срок от «сейчас»", async () => {
    const s = stand();
    const t = Date.now();
    await set(s.env, s.fleet, { id: "round", kind: "test.ring", every: 60_000 }, t);
    expect(await alarmOf(s)).toBe(t + 60_000);
    // будильник раньше срока правила не трогает
    expect(await runDurableObjectAlarm(object(s))).toBe(true);
    expect(rang.get(s.fleet)).toBeUndefined();
    // службы молчали две с половиной минуты: два срока прошли без единого срабатывания
    const sent = await queueOf(s);
    expect(await at(t + 150_000, () => runDurableObjectAlarm(object(s)))).toBe(true);
    expect(sent).toHaveLength(1);
    expect(await deliver(s, sent)).toBe(true);
    expect(rang.get(s.fleet)).toEqual(["round"]);
    expect(await timers(s)).toMatchObject([{ id: "round", kind: "test.ring", every: 60_000, at: t + 210_000 }]);
    expect(await alarmOf(s)).toBe(t + 210_000);
    await drop(s.env, s.fleet, { id: "round" });
    expect(await alarmOf(s)).toBeNull();
  });

  it("десять правил на одном будильнике: он стоит на ближайшем сроке; срок пришёл троим — сработали трое, будильник встал на четвёртого", async () => {
    const s = stand();
    const t = Date.now() + 3600_000;
    for (let i = 10; i >= 1; i--) await set(s.env, s.fleet, { id: `r${String(i).padStart(2, "0")}`, kind: "test.ring", at: t + i * 60_000, input: { n: i } });
    expect(await alarmOf(s)).toBe(t + 60_000);
    expect(await fire(s.env, s.fleet, outside(s), t + 3.5 * 60_000)).toBe(3);
    expect(rang.get(s.fleet)).toEqual(['r01:{"n":1}', 'r02:{"n":2}', 'r03:{"n":3}']);
    // разовое правило после срока снято
    expect((await timers(s)).map((x) => x.id)).toEqual(["r04", "r05", "r06", "r07", "r08", "r09", "r10"]);
    expect(await alarmOf(s)).toBe(t + 4 * 60_000);
    // снять по началу имени — будильника нет
    await drop(s.env, s.fleet, { prefix: "r" });
    expect(await timers(s)).toEqual([]);
    expect(await alarmOf(s)).toBeNull();
  });

  /* Эталоны дизайна «Расход Cloudflare и список документов», шаги «Срок не ждёт работу» и «Расход на виду». */

  // эталон 14 — факт: замер прода 1 дек., объект часов в памяти 97 % времени — работа по сроку шла в нём (медиана 10 с, до 60 с)
  it("14 · срок не ждёт работу: будильник кладёт правило в очередь и ставит следующий срок; сработал снова — то же правило в очередь не идёт; работа сделана один раз", async () => {
    const s = stand();
    const t = Date.now();
    await set(s.env, s.fleet, { id: "slow", kind: "test.ring", every: 60_000, input: { n: 1 } }, t);
    const sent = await queueOf(s);
    await at(t + 61_000, async () => {
      expect(await runDurableObjectAlarm(object(s))).toBe(true);
      // работы ещё не было: в очереди — правило с вводом, моментом срабатывания и опозданием; следующий срок уже стоит
      expect(sent).toEqual([{ fleet: s.fleet, id: "slow", kind: "test.ring", input: { n: 1 }, now: t + 61_000, late: 1_000 }]);
      expect(rang.get(s.fleet)).toBeUndefined();
      expect(await timers(s)).toMatchObject([{ id: "slow", at: t + 121_000 }]);
      expect(await alarmOf(s)).toBe(t + 121_000);
      // будильник сработал снова, пока работа не сделана
      expect(await runDurableObjectAlarm(object(s))).toBe(true);
      expect(sent).toHaveLength(1);
    });
    expect(await deliver(s, sent)).toBe(true);
    expect(rang.get(s.fleet)).toEqual(['slow:{"n":1}']);
    await drop(s.env, s.fleet, { id: "slow" });
  });

  // чьё: факт — предел Cloudflare: в одной отправке не больше ста сообщений; одной на все пришедшие сроки 250 правил не ушли бы никогда
  it("сроков разом больше ста: уходят все, отправками не больше ста, каждый один раз", async () => {
    const s = stand(), t = Date.now(), ids = Array.from({ length: 250 }, (_, i) => `many${i}`), sizes: number[] = [];
    await set(s.env, s.fleet, ids.map((id) => ({ id, kind: "test.ring", at: t + 60_000 })));
    const sent = await queueOf(s, (n) => { if (n > 100) throw new Error("Too Many Messages"); sizes.push(n); });
    expect(await at(t + 61_000, () => runDurableObjectAlarm(object(s)))).toBe(true);
    expect([sizes, sent.map((x) => x.id).sort()]).toEqual([[100, 100, 50], [...ids].sort()]);
    expect(await timers(s)).toEqual([]);
  });

  // чьё: замечание совета 1 янв. 2027 — после отказа посреди первая сотня сроков уходила дважды
  it("вторая отправка отказала: будильник повторит только неотправленное", async () => {
    const s = stand(), t = Date.now() + 3600_000, ids = Array.from({ length: 250 }, (_, i) => `part${i}`), sent: Tick[] = [];
    let calls = 0;
    const send = async (some: Tick[]) => { if (++calls === 2) throw new Error("очередь не приняла"); sent.push(...some); };
    await set(s.env, s.fleet, ids.map((id) => ({ id, kind: "test.ring", at: t })));
    await expect(due(s.env, s.fleet, t, send)).rejects.toThrow("очередь не приняла");
    expect([sent.length, (await timers(s)).length]).toEqual([100, 150]);
    expect(await due(s.env, s.fleet, t, send)).toBe(150);
    expect([sent.map((x) => x.id).sort(), await timers(s)]).toEqual([[...ids].sort(), []]);
  });

  // чьё: код — попытка сменить вход ставит себе следующий час первым делом, и получатель очереди бывает быстрее, чем часы отметят прошлый срок
  it("работа поставила своему правилу новый срок раньше, чем часы отметили прошлый: новый срок остаётся", async () => {
    const s = stand(), t = Date.now(), next = { id: "again", kind: "test.ring", at: t + 60_000 };
    await set(s.env, s.fleet, { ...next, at: t });
    expect(await due(s.env, s.fleet, t, () => set(s.env, s.fleet, next))).toBe(1);
    expect(await list(s.env, s.fleet)).toEqual([next]);
    await drop(s.env, s.fleet, { id: "again" });
  });

  // эталон 15 — чьё: код
  it("15 · работа по сроку упала: строка журнала с причиной, сообщение не повторяется, следующий срок на месте; соседней работе сбой не мешает", async () => {
    const s = stand();
    const t = Date.now() + 3600_000;
    await set(s.env, s.fleet, { id: "a-fail", kind: "test.fail", every: 60_000 }, t - 60_000);
    await set(s.env, s.fleet, { id: "b-ring", kind: "test.ring", every: 60_000 }, t - 60_000);
    const sent = await queueOf(s);
    expect(await at(t, () => runDurableObjectAlarm(object(s)))).toBe(true);
    expect(sent.map((x) => x.id)).toEqual(["a-fail", "b-ring"]);
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await deliver(s, sent)).toBe(true);
      expect(said.mock.calls.map(([line]) => JSON.parse(String(line)))).toMatchObject([{ msg: "часы: работа по сроку упала", fleet: s.fleet, id: "a-fail", kind: "test.fail", why: "работа упала" }]);
    } finally {
      said.mockRestore();
    }
    expect(rang.get(s.fleet)).toEqual(["b-ring"]);
    // тот же момент ещё раз — срок обоих уже впереди
    expect(await fire(s.env, s.fleet, outside(s), t)).toBe(0);
    expect((await timers(s)).map((x) => [x.id, x.at])).toEqual([["a-fail", t + 60_000], ["b-ring", t + 60_000]]);
    await drop(s.env, s.fleet, { prefix: "" });
  });

  // эталон 20 — факт: расход базы был виден только в счёте Cloudflare
  it("20 · строка срока несёт счёт строк базы, прочитанных и записанных работой правила", async () => {
    const s = stand();
    const t = Date.now() + 3600_000;
    for (let i = 0; i < 5; i++) await set(s.env, s.fleet, { id: "later" + i, kind: "test.ring", at: t + 3600_000 + i });
    await set(s.env, s.fleet, { id: "reads", kind: "test.read", at: t });
    const sent = await queueOf(s);
    expect(await at(t, () => runDurableObjectAlarm(object(s)))).toBe(true);
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await deliver(s, sent);
      const line = said.mock.calls.map(([l]) => JSON.parse(String(l))).find((l) => l.msg === "часы: срок");
      // работа прочитала пять оставшихся правил и ничего не записала
      expect(line).toMatchObject({ id: "reads", kind: "test.read", read: 5, written: 0 });
    } finally {
      said.mockRestore();
    }
    await drop(s.env, s.fleet, { prefix: "" });
  });

  it("правило вида без хозяина в этой сборке остаётся на месте; о нём строка ошибки", async () => {
    const s = stand();
    const t = Date.now() + 3600_000;
    await set(s.env, s.fleet, { id: "orphan", kind: "test.gone", every: 60_000 }, t - 60_000);
    const before = errors.length;
    expect(await fire(s.env, s.fleet, outside(s), t)).toBe(1);
    expect(errors.slice(before)).toEqual(["часы: у вида правила нет хозяина в этой сборке"]);
    expect((await timers(s)).map((x) => x.id)).toEqual(["orphan"]);
    await drop(s.env, s.fleet, { id: "orphan" });
  });

  it("завести один раз: существующее правило не трогается; поставить — заменяет; срок «каждые 0» — отказ", async () => {
    const s = stand();
    const t = Date.now() + 3600_000;
    await ensure(s.env, s.fleet, { id: "once", kind: "test.ring", every: 60_000 }, t);
    await ensure(s.env, s.fleet, { id: "once", kind: "test.ring", every: 5_000 }, t);
    expect(await timers(s)).toMatchObject([{ id: "once", every: 60_000, at: t + 60_000 }]);
    await set(s.env, s.fleet, { id: "once", kind: "test.ring", every: 5_000 }, t);
    expect(await timers(s)).toMatchObject([{ id: "once", every: 5_000, at: t + 5_000 }]);
    await expect(set(s.env, s.fleet, { id: "zero", kind: "test.ring", every: 0 }, t)).rejects.toMatchObject({ word: "bad_input" });
    // список отбирается по началу имени
    await set(s.env, s.fleet, { id: "other", kind: "test.ring", at: t + 1 }, t);
    expect((await timers(s, "on")).map((x) => x.id)).toEqual(["once"]);
    await drop(s.env, s.fleet, { prefix: "" });
  });
});

// Эталон «подъём многих сессий после смены Host»: запуски идут по одному на оборот цикла событий — подключение к держателю идёт вслед
// за своим запуском, а не после запусков всех сессий. Иначе все подключения, приветствия держателей и ответы служб ждут конца цепочки
// запусков, а пределы судят их по часам стоящего Host.
// чьё: факт — прод, hz-ex44-1, 4 дек., смена Host 71 → 72: 39 запусков за 7 с, все 39 подключений держателей — пачкой после последнего,
// срок приветствия вышел у здоровых держателей.
import { afterEach, describe, expect, it } from "vitest";
import { crashed, FakeHolders, stand, until, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const keep = (st: Stand): Stand => (stands.push(st), st);
const N = 12;

describe("эталон: подъём многих сессий после смены Host", () => {
  it("держатель первой сессии видит подключение раньше, чем запущены все остальные", async () => {
    const holders = new FakeHolders();
    const st = keep(await stand({ holders }));
    for (let i = 0; i < N; i++) await st.open(`s${i}`);
    const ops = holders.ops.length;
    const next = keep(await crashed(st, { start: false }));
    const started = next.kernel.start();
    // сколько сессий Host успел запустить к первому подключению у держателя
    const launched = await until(() => holders.ops.slice(ops).some((o) => o.op === "attach") && next.sdk.queries.length, "первое подключение к держателю");
    expect(launched, "к первому подключению запущены не все сессии").toBeLessThan(N);
    await started;
    expect([...next.kernel.sessions.values()].map((s) => s.state), "все сессии подняты").toEqual(Array(N).fill("idle"));
    expect(holders.ops.slice(ops).filter((o) => o.op === "attach"), "у каждой сессии — одно подключение").toHaveLength(N);
    expect(next.journal().filter((l) => l.msg === "launch" && (l as { start?: string }).start === "attach").every((l) => typeof (l as { ms?: unknown }).ms === "number"), "строка запуска называет, сколько он занял цикл событий").toBe(true);
  });
});

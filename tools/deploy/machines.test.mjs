// Эталоны шага «машины» выкладки — кого она ждёт: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { rollLine, rollWait } from "./machines.mjs";

/** Флот-двойник: картина и каталог по шагам ожидания; последний шаг повторяется. */
const fleet = (steps) => {
  let i = 0;
  const now = () => steps[Math.min(i, steps.length - 1)];
  return {
    call: async (type) => (type === "fleet.list" ? { machines: now().machines } : { stable: now().stable, pins: now().pins ?? {} }),
    wait: async () => void i++,
    steps: () => i,
  };
};
const row = (name, build, on = true) => ({ name, build, online: on, keeper: on });

test("закреплённую на прежней сборке не ждут: оповещены двое, выкладка ждёт одного и завершается", async () => {
  const f = fleet([
    { stable: 8, pins: { b: 7 }, machines: [row("a", 7), row("b", 7)] },
    { stable: 8, pins: { b: 7 }, machines: [row("a", 8), row("b", 7)] },
  ]);
  const r = await rollWait(f.call, 8, ["a", "b"], { wait: f.wait });
  assert.deepEqual(r, { on: ["a"], skipped: [{ name: "b", why: "закреплена на сборке 7" }] });
  assert.equal(f.steps(), 1);
});

test("ушедшую со связи во время ожидания не ждут и называют в итоге", async () => {
  const f = fleet([
    { stable: 8, machines: [row("a", 7), row("b", 7)] },
    { stable: 8, machines: [row("a", 8), row("b", 7, false)] },
  ]);
  const r = await rollWait(f.call, 8, ["a", "b"], { wait: f.wait });
  assert.deepEqual(r, { on: ["a"], skipped: [{ name: "b", why: "не на связи" }] });
  assert.equal(rollLine({ build: 8, back: 7, ...r, was: 3, lost: [], failed: [] }), "машины — сборка 8 (откат 7) на a; не ждали: b — не на связи; сессий до 3, пропало 0, новых сбоев 0");
});

test("служба подменяет себя при живом Host — машину ждут: шаг без службы на связи ожидание не кончает", async () => {
  const f = fleet([
    { stable: 8, machines: [{ ...row("a", 7), keeper: false }] },
    { stable: 8, machines: [row("a", 8)] },
  ]);
  assert.deepEqual(await rollWait(f.call, 8, ["a"], { wait: f.wait }), { on: ["a"], skipped: [] });
  assert.equal(f.steps(), 1);
});

test("назначенная и на связи не встала за предел — ошибка с её именем", async () => {
  const f = fleet([{ stable: 8, machines: [row("a", 7)] }]);
  await assert.rejects(rollWait(f.call, 8, ["a"], { wait: f.wait, limit: -1 }), /не встали на сборку 8.*: a$/);
});

// Эталоны шага «версия устоялась»: node --test tools/deploy/settle.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { named, settleWait } from "./settle.mjs";

/** Часть-двойник: на каждый залп — свой набор ответов по кругу; последний залп повторяется. */
const part = (volleys) => {
  let i = 0, n = 0;
  return { read: async () => { const v = volleys[Math.min(i, volleys.length - 1)]; return v[n++ % v.length]; }, wait: async () => void i++, asked: () => n };
};

test("версия устоялась сразу: три залпа подряд называют новый отпечаток — ожидание кончено", async () => {
  const p = part([["new"]]);
  assert.equal(await settleWait(p.read, "new", { wait: p.wait }), 3);
  assert.equal(p.asked(), 30);
});

test("обе версии вперемежку: один ответ прежней в залпе начинает счёт заново", async () => {
  // два чистых залпа, потом в залпе один ответ прежней версии: счёт с нуля — ещё три чистых
  const p = part([["new"], ["new"], ["new", "new", "old"], ["new"]]);
  assert.equal(await settleWait(p.read, "new", { wait: p.wait }), 6);
});

test("часть не ответила — это ещё не новая версия", async () => {
  const p = part([["new", undefined], ["new"]]);
  assert.equal(await settleWait(p.read, "new", { wait: p.wait }), 4);
});

test("не устоялась за предел — ошибка называет, что отвечала часть", async () => {
  const p = part([["new", "old"]]);
  await assert.rejects(settleWait(p.read, "new", { wait: p.wait, limit: -1 }), /не устоялась.*ждали отпечаток new.*new, old/);
});

// чьё: факт — выкладка прода 10 дек. (прогон 48571398210): «устоялась за 5 залпов» по отпечатку Worker'а, объект флота ещё 5,5 мин шёл прежним кодом
test("Worker платформы уже новый, объект флота отвечает прежним кодом — версия не устоялась, пока новый отпечаток не назовёт и объект", async () => {
  let volley = 0;
  // объект флота первые четыре залпа называет прежний отпечаток, объект машины первые два не отвечает
  const read = async () => named([["/health/platform", "new"], ["/f/prod", volley < 4 ? "old" : "new"], ["/m/prod/laptop", volley < 2 ? undefined : "new"]]);
  assert.equal(await settleWait(read, "new", { wait: async () => void volley++ }), 7);
});

test("объект отстал до предела — отказ называет, кто каким кодом отвечает", async () => {
  const read = async () => named([["/health/platform", "new"], ["/f/prod", "old"], ["/m/prod/laptop", undefined]]);
  await assert.rejects(settleWait(read, "new", { wait: async () => {}, limit: -1 }), /не устоялась.*new — \/health\/platform; old — \/f\/prod; нет ответа — \/m\/prod\/laptop/);
});

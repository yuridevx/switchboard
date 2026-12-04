// Эталоны шага «версия устоялась»: node --test tools/deploy/settle.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { settleWait } from "./settle.mjs";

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

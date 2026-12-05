// Эталоны шага «очереди есть» выкладки: node tools/test/run.mjs tools
// чьё: тикет pmx6r0757-487 — очереди журнала были заведены руками: новый флот падал бы на выкладке платформы
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ensureQueues, queuesOf, wranglerConf } from "./queues.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Аккаунт-двойник: какие очереди есть и какие команды создания пришли. */
const account = (have, refuse = []) => {
  const created = [];
  return { created, has: async (n) => have.includes(n), create: async (n) => (created.push(n), !refuse.includes(n)) };
};

test("очереди части — из её настройки: у платформы очередь журнала своего флота, у служб — часы и журнал, без повторов", () => {
  const platform = wranglerConf(root, "platform"), services = wranglerConf(root, "services");
  assert.deepEqual(queuesOf(platform, false), ["sb2-log"]);
  assert.deepEqual(queuesOf(platform, true), ["sb2-log-prod"]);
  assert.deepEqual(queuesOf(services, false), ["sb2-clock", "sb2-log"]);
  assert.deepEqual(queuesOf(services, true), ["sb2-clock-prod", "sb2-log-prod"]);
  assert.deepEqual(queuesOf({ name: "x" }, true), []);
});

test("флот без очереди — шаг её создаёт; очередь на месте — команд создания нет", async () => {
  const fresh = account([]);
  assert.deepEqual(await ensureQueues(["sb2-log"], fresh), ["sb2-log"]);
  assert.deepEqual(fresh.created, ["sb2-log"]);
  const old = account(["sb2-clock", "sb2-log"]);
  assert.deepEqual(await ensureQueues(["sb2-clock", "sb2-log"], old), []);
  assert.deepEqual(old.created, []);
});

test("создать не вышло — шаг отказывает с именем очереди: выкладка части не начинается", async () => {
  await assert.rejects(ensureQueues(["sb2-log"], account([], ["sb2-log"])), /очередь sb2-log: её нет и создать не вышло/);
});

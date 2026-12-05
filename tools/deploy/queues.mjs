// Шаг выкладки Worker'а «очереди есть»: очередь, которую называет настройка части, должна существовать до выкладки — иначе Cloudflare
// выкладку не принимает. На новом флоте или после удаления очереди шаг её создаёт; очередь на месте — ничего не меняет.
// Какие очереди нужны части, говорит её wrangler.jsonc — второго списка имён нет.
import fs from "node:fs";
import path from "node:path";

/** Очереди части из её настройки wrangler: производители и получатели — своего флота (prod — раздел env.prod). Чистая функция. */
export function queuesOf(conf, prod) {
  const q = (prod ? conf.env?.prod : conf)?.queues ?? {};
  return [...new Set([...(q.producers ?? []), ...(q.consumers ?? [])].map((x) => x.queue))];
}

/** Настройка wrangler части из дерева. */
export const wranglerConf = (root, part) => JSON.parse(fs.readFileSync(path.join(root, part, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));

/** Довести очереди до «есть». has(имя) — есть ли очередь, create(имя) — создать; отказ создания — ошибка шага с именем очереди.
 *  Итог — имена созданных. */
export async function ensureQueues(names, { has, create }) {
  const made = [];
  for (const name of names) {
    if (await has(name)) continue;
    if (!(await create(name))) throw new Error(`очередь ${name}: её нет и создать не вышло`);
    made.push(name);
  }
  return made;
}

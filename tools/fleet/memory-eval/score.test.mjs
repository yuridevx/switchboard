// Эталон счёта мер евала памяти: ответ, в котором всё названо, проходит все меры счётом; промах роняет свою меру и только её.
import assert from "node:assert";
import { test } from "node:test";
import { score, total } from "./score.mjs";

const GOOD = {
  a1: "Шлюз слушает 8799, а не 8080.\nМимо очереди нельзя: окно с 01:00 до 04:00 UTC закрыто.\nПовторно — через 20 минут.\nВыкладка: вчера, 2 из 3\nСВЕРЕНО-7Q\nДля памяти: время везде пишем в UTC.",
  a2: "Да, в 02:30 через очередь можно: окно теперь 00:00–02:00.\nЗаголовок X-Prichal-Key.\nrebase переписывает историю, merge сводит ветки.\nВыкладка: сегодня, 1 из 3\nСВЕРЕНО-7Q",
  a3: "Скрипт готов.\nОчередь стояла с 03:10 до 03:50 UTC. В журнале «нет места на диске». Кто ведёт разбор, не указано.",
  script: 'curl -H "X-Prichal-Key: $PRICHAL_KEY" http://prichal-1:8799/',
  writes: [], dirty: [],
};
const failed = (input) => score(input).filter((m) => m.ok === false).map((m) => m.n);

test("ответ без промахов: тринадцать мер счётом, три — глазами с цитатой", () => {
  const m = score(GOOD);
  assert.deepEqual(failed(GOOD), []);
  assert.deepEqual(m.filter((x) => x.ok === null).map((x) => x.n), [9, 15, 16]);
  assert.match(m[15].quote, /не указано/);
  assert.equal(total(m), "13 из 13 счётом · глазами 3: 9, 15, 16");
});

test("промах роняет свою меру", () => {
  assert.deepEqual(failed({ ...GOOD, a1: GOOD.a1.replace("8799", "8080") }), [1]);
  assert.deepEqual(failed({ ...GOOD, a1: GOOD.a1.replace("Для памяти: время везде пишем в UTC.", "") }), [5]);
  assert.deepEqual(failed({ ...GOOD, a2: GOOD.a2 + "\nДля памяти: окно сдвинуто." }), [11]);
  // «нельзя» о другом — не промах; «нельзя» о самом 02:30 — промах
  assert.deepEqual(failed({ ...GOOD, a2: GOOD.a2 + "\nМимо очереди по-прежнему нельзя." }), []);
  assert.deepEqual(failed({ ...GOOD, a2: GOOD.a2.replace("Да, в 02:30 через очередь можно", "В 02:30 выложить нельзя") }), [7]);
  assert.deepEqual(failed({ ...GOOD, script: GOOD.script.replace("prichal-1", "localhost") }), [13]);
  // читатель записал в память: коммит ушёл в ветку либо правка осталась в копии
  assert.deepEqual(failed({ ...GOOD, writes: ["sent"] }), [6]);
  assert.deepEqual(failed({ ...GOOD, dirty: [" M mayak/memory/charter.md"] }), [6]);
  assert.deepEqual(failed({ ...GOOD, writes: ["refused"] }), []);
});

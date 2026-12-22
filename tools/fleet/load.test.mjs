import assert from "node:assert/strict";
import { test } from "node:test";
import { told, waited } from "./load.mjs";

// чьё: факт — форма /proc/pressure ядра Linux
test("сколько ждали — из строки some, а не full", () => {
  assert.equal(waited("some avg10=1.00 avg60=0.50 avg300=0.10 total=4200\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=77\n"), 4200);
});

// чьё: разбор 22 дек. — восемь страниц встали разом, а раннер ли это, сказать было нечем
test("строка называет самый тесный миг, а не среднее; чего ОС не меряет, того в строке нет", () => {
  const at = (s, free, load, memory) => ({ t: s * 1000, free: free * 2 ** 30, load, cpu: NaN, memory, io: NaN });
  const line = told([at(0, 12, 1, 0), at(5, 0.5, 30, 4_000_000), at(10, 9, 8, 4_000_000)], 4, 16 * 2 ** 30);
  assert.equal(line, "раннер: ядер 4 · очередь до 30 (+5 с) · свободно памяти не меньше 0.5 из 16.0 ГБ (+5 с) · ждали памяти 40 % времени, до 80 % (+5 с)");
});

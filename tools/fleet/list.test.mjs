// Эталоны списка живых проверок: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALONE, BOX, FLEET, HAND, HEAVY, NOISY, PLACES, PROD, QUIET, rows, select, skipped, WAITING } from "./list.mjs";

const SECOND = "вторая-машина";
const list = rows({ fleet: "test", device: "ci", machine: "первая", second: SECOND, pairs: ["box/m1", "box-openai/m2"] });
const words = (r) => r[4].split(" ");
const names = (rs) => rs.map((r) => r[0]);
/** Коробка: нет модели, которая понимает прочитанное, и уведомлений браузера (SB2_WITHOUT коробки). */
const boxLacks = (w) => ["mind", "push"].includes(w);

// чьё: решение развилки 1 дизайна «Тесты без случайности» (принято) — на живом флоте после слияния идут только швы
test("живой флот после слияния: идут только строки со словом «флот» — швы", () => {
  const got = select(list, { place: FLEET });
  assert.ok(got.every((r) => words(r).includes(FLEET)));
  assert.deepEqual(names(got), names(list.filter((r) => words(r).includes(FLEET))));
  assert.deepEqual(names(got).sort(), ["аккаунты и модели", "движок agy: видео", "движок agy: усилие из каталога", "движок codex: усилие из каталога", "запросы", "уведомления", "ошибки на виду", "память проекта", "память проекта: запись", "память проекта: запись на экране и комментарий человека", "связь сессий: правила после сжатия", "смена модели", "страница в браузере", "страница узнаёт об изменении", "файлы сессии", "часы флота"].sort());
});

// чьё: решение развилки 1 дизайна — весь список на флоте остаётся ручным запуском
test("живой флот, весь список (SB2_ALL=1): ещё и «руками»; строки «только коробка» не идут никогда", () => {
  const got = select(list, { place: FLEET, all: true });
  assert.deepEqual(names(got), names(list.filter((r) => words(r).includes(FLEET) || words(r).includes(HAND))));
  const boxOnly = list.filter((r) => r[4] === BOX);
  assert.ok(boxOnly.length > 0);
  for (const r of boxOnly) assert.ok(!names(got).includes(r[0]), `${r[0]} — только коробка, а идёт на флоте`);
});

// чьё: код — флот в коробке гонит весь список до слияния; седьмое поле строки — что ей нужно от места
test("коробка: идёт всё со словом «коробка», кроме того, чему у места чего-то нет", () => {
  const got = select(list, { place: BOX, lacks: boxLacks });
  const want = list.filter((r) => words(r).includes(BOX) && !(r[6] ?? []).some(boxLacks));
  assert.deepEqual(names(got), names(want));
  // нужное, которого нет: строка не идёт, даже со словом «коробка»
  assert.ok(!names(select(list, { place: BOX, lacks: (w) => w === "install" })).includes("установка службы машины"));
});

// чьё: код — проверка прода: свои пробные сессии, чужие не трогает, машины не перезапускает
test("прод: идут только строки со словом «прод»", () => {
  const got = select(list, { place: PROD });
  assert.ok(got.length > 0);
  assert.deepEqual(names(got), names(list.filter((r) => words(r).includes(PROD))));
  for (const r of got) assert.ok([QUIET, WAITING].includes(r[5]), `${r[0]}: на проде только тихие и ждущие`);
});

// чьё: код — поле «где идёт» вместо пометки «годна проду»
test("у каждой строки поле «где идёт» — из известных слов; дорожка — одна из пяти; названия не повторяются", () => {
  for (const r of list) {
    assert.ok(words(r).length > 0 && words(r).every((w) => PLACES.includes(w)), `${r[0]}: «${r[4]}»`);
    for (const lane of typeof r[5] === "string" ? [r[5]] : words(r).map((w) => r[5][w === HAND ? FLEET : w])) assert.ok([QUIET, HEAVY, NOISY, WAITING, ALONE].includes(lane), `${r[0]}: дорожка ${lane}`);
  }
  assert.equal(new Set(names(list)).size, list.length);
});

// чьё: факт 26 дек. 2026 — у дев-флота осталась одна машина (pmx6r0757-w1528)
test("флот из одной машины: полный список идёт на ней, пустого имени машины ни одна проверка не получает", () => {
  const one = select(rows({ fleet: "test", device: "ci", machine: "первая", second: "" }), { place: FLEET, all: true });
  assert.deepEqual(names(one.filter((r) => r[2][2] === "")), []);
});

// чьё: дизайн «Тесты без случайности», шаг 6 — тихие идут разом на первой машине; вторая отдана шумной дорожке
test("тихая строка не называет вторую машину", () => {
  for (const r of list.filter((x) => [QUIET, HEAVY, WAITING].includes(x[5]))) assert.ok(!r[2].includes(SECOND), `${r[0]}: тихая, а называет вторую машину`);
});

// чьё: решение ведущей 4 дек. — в волне тихих сессия agy начинала ход без инструментов флота и индекса документов: 2 красных из 46 запусков main
test("«движок agy: точки хода» идёт по одной, до волны тихих", () => {
  assert.equal(list.find((r) => r[0] === "движок agy: точки хода")[5], ALONE);
});

// чьё: решение хозяйки проверок 22 дек. — по одной они идут из-за тесноты коробки Windows; на флоте держали шесть минут пути списка
test("действия над разговором: в коробке по одной, на флоте — рядом с другими тяжёлыми", () => {
  const lanes = (place) => select(list, { place, all: true }).filter((r) => r[0].endsWith("действия над разговором")).map((r) => r[5]);
  assert.deepEqual(lanes(BOX), [ALONE, ALONE, ALONE]);
  assert.deepEqual(lanes(FLEET), [HEAVY, HEAVY, HEAVY]);
});

// чьё: решение хозяйки проверок и code-dev 22 дек. 2026 — имя бесплатной модели с датой: её называет переменная, а не код
test("чужой провайдер: строка есть, только когда модель названа, и только в полном списке флота; доли остальных она не сдвигает", () => {
  const FOREIGN = "смена модели: чужой провайдер", given = rows({ fleet: "test", device: "ci", machine: "первая", second: SECOND, foreign: "orcarouter/deepseek/x-free" });
  assert.ok(!names(rows({ fleet: "test", device: "ci", machine: "первая", second: SECOND, foreign: "" })).includes(FOREIGN));
  assert.equal(names(given).at(-1), FOREIGN);
  assert.ok(names(select(given, { place: FLEET, all: true })).includes(FOREIGN));
  for (const place of [BOX, FLEET, PROD]) assert.ok(!names(select(given, { place })).includes(FOREIGN), place);
  assert.equal(given.at(-1)[2].at(-1), "orcarouter/deepseek/x-free");
});

// чьё: код — работа CI делит список между коробками (SB2_SHARD)
test("доли: каждая выбранная строка попадает ровно в одну долю", () => {
  for (const [place, all] of [[BOX, false], [FLEET, false], [FLEET, true]]) {
    const whole = names(select(list, { place, all, lacks: boxLacks }));
    for (const shards of [1, 2, 3]) {
      const parts = Array.from({ length: shards }, (_, i) => names(select(list, { place, all, lacks: boxLacks, shard: i + 1, shards })));
      assert.deepEqual(parts.flat().sort(), [...whole].sort(), `${place} на ${shards} долях`);
    }
  }
});

// чьё: решение ведущей 3 дек. — модель проверок движка agy меняется одной настройкой; незаданная переменная CI приходит пустой строкой
test("модель движка agy: из SB2_AGY_MODEL; пустая строка — умолчание, а не имя модели", async () => {
  const { execFileSync } = await import("node:child_process");
  const models = (value) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e",
    `import { rows } from ${JSON.stringify(new URL("./list.mjs", import.meta.url).href)};
     const agy = rows({ fleet: "f", device: "d", machine: "m", second: "s" }).filter((r) => r[3].SB2_HARNESS === "agy" || r[3].SB2_MOVE_MODEL);
     console.log(JSON.stringify([...new Set(agy.map((r) => r[3].SB2_MODEL ?? r[3].SB2_MOVE_MODEL))]));`], { env: { ...process.env, SB2_AGY_MODEL: value }, encoding: "utf8" }));
  assert.deepEqual(models("gemini-4-hydrogen-high"), ["gemini-4-hydrogen-high"]);
  const byDefault = models("");
  assert.equal(byDefault.length, 1);
  assert.ok(byDefault[0].length > 0, "пустая строка стала именем модели");
});

// чьё: условие code-tests, 23 дек. — строка, которой нет места на этом компьютере, не пропадает молча и не выглядит зелёной
test("коробка без контейнеров: строка о месте — непроверенная, с причиной; есть они — она идёт, непроверенных нет", () => {
  const without = (w) => boxLacks(w) || w === "podman", title = "отдельное место: контейнер";
  assert.ok(!names(select(list, { place: BOX, lacks: without })).includes(title));
  const [x, ...rest] = skipped(list, { place: BOX, lacks: without });
  assert.deepEqual([x.title, rest], [title, []]);
  assert.match(x.cause, /^окружение \(podman: .*счёта памяти/);
  assert.ok(names(select(list, { place: BOX, lacks: boxLacks })).includes(title));
  assert.deepEqual(skipped(list, { place: BOX, lacks: boxLacks }), []);
  // чего у места нет по его роду — не «непроверенное»: в коробке нет модели, а на живом флоте — самой строки
  assert.deepEqual(skipped(list, { place: FLEET, lacks: without }), []);
});

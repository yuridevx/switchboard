// Живая проверка «книга: мера числа»: node tools/fleet/live-book.mjs [флот] [устройство] [машина]
// Поток между частями. Определение мастерской называет числа книги метрик; службы снимают меру по расписанию, без модели:
// команда идёт на машину, запрос — в ClickHouse по подключению определения, паролем из ключа флота. Снимок читается инструментом книги.
// Запрос, который пишет, тем же подключением получает отказ базы: у числа «мера не ответила», значения нет. Шаги с базой идут,
// когда у места есть ClickHouse. Определение — в репозитории кусочков коробки; кончив, проверка применяет определение без чисел:
// сроки мер сняты.
import { REPO } from "../box/github.mjs";
import { ANSWER, BY_COMMAND, BY_QUERY, BY_WRITE, FOLDER, FOLDER_OFF, LINES, PROJECT } from "../box/book.mjs";
import { check, Failed } from "./harness.mjs";

await check(async (t) => {
  const since = Date.now();
  const number = async (name) => (await t.must("book.get", { project: PROJECT })).numbers.find((n) => n.name === name);

  await t.step("определение с числами применено; мера-команда на машине даёт снимок", async () => {
    await t.must("workshop.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    t.defer("сроки чисел книги", async (go) => {
      const r = await go("workshop.apply", { project: PROJECT, repo: `${REPO}/${FOLDER_OFF}` });
      return r.ok ? undefined : r;
    });
    let seen;
    const n = await t.wait(`снимок числа ${BY_COMMAND}`, async () => ((seen = await number(BY_COMMAND))?.at >= since ? seen : null), () => JSON.stringify(seen));
    if (n.value !== LINES || n.out) throw new Failed(`снимок не тот: ${JSON.stringify(n)}`);
    return `${BY_COMMAND} = ${n.value} при цели ${n.goal}`;
  });

  if (!t.lacks("clickhouse")) await t.step("мера-запрос к ClickHouse даёт снимок; запись тем же подключением — отказ базы", async () => {
    let seen;
    const read = await t.wait(`снимок числа ${BY_QUERY}`, async () => ((seen = await number(BY_QUERY))?.at >= since ? seen : null), () => JSON.stringify(seen));
    if (read.value !== ANSWER) throw new Failed(`снимок не тот: ${JSON.stringify(read)}`);
    const write = await t.wait(`ответ меры ${BY_WRITE}`, async () => ((seen = await number(BY_WRITE))?.silent?.at >= since ? seen : null), () => JSON.stringify(seen));
    if (write.value !== undefined || !/readonly/i.test(write.silent.why)) throw new Failed(`запись не отказана базой: ${JSON.stringify(write)}`);
    return `${BY_QUERY} = ${read.value} · ${BY_WRITE}: ${write.silent.why.slice(0, 80)}`;
  });

  if (!t.lacks("clickhouse")) await t.step("снимок числа стоит в истории флота: проект и имя числа", async () => {
    let seen = 0;
    const line = await t.wait("строка снимка в истории флота", async () => {
      const { lines } = await t.must("log.query", { msg: "number", since });
      seen = lines.length;
      return lines.find((l) => l.kind === "snapshot" && l.data?.project === PROJECT && l.data?.number === BY_QUERY);
    }, () => `строк о числах: ${seen}`);
    if (line.data.value !== ANSWER || line.data.out) throw new Failed(`строка снимка не та: ${JSON.stringify(line.data)}`);
    return `${BY_QUERY}: ${line.text}`;
  });
});

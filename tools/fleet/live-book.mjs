// Живая проверка «книга: мера числа»: node tools/fleet/live-book.mjs [флот] [устройство] [машина]
// Поток между частями. Определение мастерской называет числа книги метрик; службы снимают меру по расписанию, без модели:
// команда идёт на машину, запрос — в ClickHouse по подключению определения, паролем из сейфа проекта. Снимок читается инструментом книги.
// Запрос, который пишет, тем же подключением получает отказ базы: у числа «мера не ответила», значения нет. Шаги с базой идут,
// когда у места есть ClickHouse. Число — условие побудки роли: срочный свободный тикет на её доске уводит от цели готовую меру «срочные
// без хозяина» (запрос к событиям тикетов в истории флота), и службы будят роль — строка побудки с источником number стоит в истории флота.
// Определение — в репозитории проектов коробки, папку проекта в нём называет запись проекта; кончив, проверка применяет определение
// без чисел из соседней папки: сроки мер сняты. В коробке последним шагом — значения всех готовых мер на известных строках истории.
import { REPO } from "../box/github.mjs";
import { ANSWER, BOARD, BY_COMMAND, BY_QUERY, BY_URGENT, BY_WRITE, FOLDER, FOLDER_OFF, LINES, OWN, PROJECT, ROLE, URGENT_TITLE } from "../box/book.mjs";
import { mismatches } from "../box/measures.mjs";
import { MEASURES } from "../../services/src/modules/workshop/measures.ts";
import { check, Failed } from "./harness.mjs";

await check(async (t) => {
  const since = Date.now();
  const number = async (name) => (await t.must("book.get", { project: PROJECT })).numbers.find((n) => n.name === name);

  await t.step("определение с числами применено; мера-команда на машине даёт снимок", async () => {
    await t.must("workshop.apply", { project: PROJECT });
    // папку проекта называет его запись: уборка переводит её на определение без чисел, применяет и возвращает на место
    t.defer("сроки чисел книги", async (go) => {
      const off = await go("project.set", { project: PROJECT, repo: `${REPO}/${FOLDER_OFF}` });
      const r = off.ok ? await go("workshop.apply", { project: PROJECT }) : off;
      const back = await go("project.set", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
      return !r.ok ? r : back.ok ? undefined : back;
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

  if (!t.lacks("clickhouse")) await t.step("готовые меры мастерской о ней самой отвечают базе: значение или «рано», отказа запроса нет", async () => {
    const got = [];
    for (const name of Object.keys(OWN)) {
      let seen;
      const n = await t.wait(`ответ меры ${name}`, async () => ((seen = await number(name)) && (seen.at >= since || seen.silent?.at >= since) ? seen : null), () => JSON.stringify(seen));
      const early = n.silent && n.silent.at >= (n.at ?? 0);
      if (early && !n.silent.why.includes("рано")) throw new Failed(`мера ${name} не ответила: ${n.silent.why.slice(0, 300)}`);
      got.push(`${name} ${early ? "рано" : n.value}`);
    }
    return got.join(" · ");
  });

  if (!t.lacks("clickhouse")) await t.step("срочный свободный тикет на доске роли будит её условием «срочные без хозяина»", async () => {
    let seen;
    // тикетов нет — число в цели: побудка придёт переходом, а не первым снимком
    const calm = await t.wait(`снимок числа ${BY_URGENT} в цели`, async () => ((seen = await number(BY_URGENT))?.at >= since && !seen.out ? seen : null), () => JSON.stringify(seen));
    const posted = Date.now();
    const id = (await t.must("board.do", { do: "post", project: PROJECT, board: BOARD, title: `Проверка условия побудки ${t.tag}`, urgent: true })).id;
    t.defer(`тикет ${id}`, async (go) => {
      const r = await go("board.do", { do: "close", ticket: id, outcome: "false", line: "проверка кончилась" });
      return r.ok || r.error === "closed" ? undefined : r;
    });
    const out = await t.wait(`число ${BY_URGENT} вне цели`, async () => ((seen = await number(BY_URGENT))?.out ? seen : null), () => JSON.stringify(seen));
    let wakes = 0;
    const woke = await t.wait("строка побудки роли числом в истории флота", async () => {
      const { lines } = await t.must("log.query", { msg: "wake", since: posted });
      wakes = lines.length;
      return lines.find((l) => l.kind === "number" && l.data?.project === PROJECT && l.data?.role === ROLE);
    }, () => `строк о побудках: ${wakes}`);
    if (!woke.text.includes(URGENT_TITLE) || !woke.text.includes(id)) throw new Failed(`сводка побудки не называет число и тикет ${id}: ${woke.text.slice(0, 300)}`);
    return `${BY_URGENT}: ${calm.value} → ${out.value} при цели ${out.goal} · разбужен ${woke.data.worker}`;
  });

  // свои строки проверка кладёт прямо в ClickHouse коробки: у выложенного флота база общая, писать в неё мимо служб нельзя.
  // Таблицы истории к этому шагу завели службы: шаг стоит последним
  if (process.env.SB2_BOX_CH) await t.step("готовые меры на известных строках истории дают известные значения", async () => {
    const bad = await mismatches(new URL(process.env.SB2_BOX_CH), `measures-${t.tag}`, MEASURES);
    if (bad.length) throw new Failed(bad.join("; "));
    return `мер ${Object.keys(MEASURES).length}`;
  });
});

// Эталоны формата записи памяти и текста сообщения памяти: 12 свойств шага «формат записи» дизайна «память проекта — папка в git».
// чьё: дизайн (рабочий текст «Запись — файл .md», «Текст памяти для сессии») и тикет шага; образец поведения — прототип евала.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { fixed, index, memoryChanged, memoryMessage, parse, sectionText, words, type Entry } from "./index.ts";

const FIGURE = `<svg viewBox="0 0 360 200" role="img">
  <g data-tip="Очередь одна; сборка > 3 в сутки ждёт &quot;завтра&quot;.">
    <rect x="20" y="20" width="320" height="56" rx="10"/><text x="180" y="44">очередь выкладки</text>
    <g data-tip="Ночное окно закрыто."><text x="180" y="62"><tspan>с 01:00</tspan><tspan>до 04:00</tspan></text></g>
  </g>
  <path d="M180 76 V 112" data-tip="Из очереди сборка идёт на стенд."/>
</svg>`;

const CHARTER = `---
name: Устав проекта
description: Цель проекта: границы и кто что решает
type: charter
tags: [процесс, код]
---

# Устав

Вступление.

## 🔒 Выкладка — только через очередь {#deploy-queue held=code instead=deploy-old}
нарушена: выкладка рукой 9 дек. — code-2

${FIGURE}

Выкладывает только очередь.

## 🟡 Ночное окно {#night-window}

Окно с 01:00 до 04:00.

## Рабочее

\`\`\`
## не секция
\`\`\`
Роли: ведущий, два кодера.
`;

const record = (name: string, type: string, tags: string, body = "Текст.") => `---\nname: ${name}\ndescription: О чём «${name}»\ntype: ${type}\ntags: [${tags}]\n---\n\n${body}\n`;
const FOLDER: Entry[] = [
  { path: "code/ports.md", text: record("Порты стенда", "reference", "код") },
  { path: "charter.md", text: CHARTER },
  { path: "feedback/no-tables.md", text: record("Без таблиц", "feedback", "код") },
  { path: "ops/backup.md", text: record("Копии", "reference", "ops") },
  { path: "notes/raw.md", text: "Файл без шапки." },
];
const SKILLS: Entry[] = [{ path: "skills/test-report/SKILL.md", text: "---\nname: test-report\ndescription: Отчёт о прогоне тестов\n---\n\n1. Первая строка.\n" }];

test("шапка: name, description, type и tags читаются из шапки файла; файл без шапки — head: null", () => {
  expect(parse(CHARTER).head).toEqual({ name: "Устав проекта", description: "Цель проекта: границы и кто что решает", type: "charter", tags: ["процесс", "код"], whole: false });
  expect(parse(CHARTER).lead.body.startsWith("# Устав")).toBe(true);
  expect(parse("Файл без шапки.")).toMatchObject({ head: null, lead: { body: "Файл без шапки." }, sections: [] });
});

test("три вида секций: 🔒 — закреплена, 🟡 — ждёт слова, без знака — рабочая; заголовок в ограде кода секцию не начинает", () => {
  const rec = parse(CHARTER);
  expect(rec.sections.map((s) => [s.state, s.title, s.name])).toEqual([["fixed", "Выкладка — только через очередь", "deploy-queue"], ["ask", "Ночное окно", "night-window"], ["work", "Рабочее", ""]]);
  expect(rec.lead.body).toBe("# Устав\n\nВступление.");
  expect(rec.sections[2]!.body).toBe("```\n## не секция\n```\nРоли: ведущий, два кодера.");
});

test("свойства секции: held и instead читаются из скобок заголовка; не названы — пусто", () => {
  const [a, b] = parse(CHARTER).sections;
  expect([a!.held, a!.instead]).toEqual(["code", "deploy-old"]);
  expect([b!.held, b!.instead]).toEqual(["", ""]);
});

test("fixed: whole — запись закреплена целиком, одной частью с именем записи", () => {
  const whole = "---\nname: Правило ответа\ndescription: Как отвечать\ntype: rules\ntags: [код]\nfixed: whole\n---\n\nОтвечай коротко.\n\n## Где\n\nВ чате.\n";
  expect(parse(whole).head!.whole).toBe(true);
  expect(fixed(whole).map((s) => [s.title, s.state, sectionText(s)])).toEqual([["Правило ответа", "fixed", "Отвечай коротко.\n\n## Где\n\nВ чате."]]);
  expect(fixed(CHARTER).map((s) => s.name)).toEqual(["deploy-queue"]);
});

test("строка «нарушена» стоит под заголовком и текстом секции не считается; строки происхождения в формате нет — «слово: …» под заголовком остаётся текстом", () => {
  const s = parse(CHARTER).sections[0]!;
  expect(s.broken).toEqual(["выкладка рукой 9 дек. — code-2"]);
  expect(sectionText(s)).not.toMatch(/нарушена:/);
  const clean = parse(CHARTER.replace(/^нарушена:.*\n/gm, "")).sections[0]!;
  expect(words(clean)).toBe(words(s));
  expect(sectionText(parse("## 🔒 Правило {#r}\nслово: «да» — владелец\n\nТекст.").sections[0]!)).toBe("слово: «да» — владелец\n\nТекст.");
});

test("svg → текст: пояснение узла строкой «· …», подписи строками под ним — парой, и у вложенного узла", () => {
  expect(sectionText(parse(CHARTER).sections[0]!).split("\n")).toEqual([
    "· Очередь одна; сборка > 3 в сутки ждёт \"завтра\".",
    "очередь выкладки",
    "  · Ночное окно закрыто.",
    "с 01:00 до 04:00",
    "  · Из очереди сборка идёт на стенд.",
    "",
    "Выкладывает только очередь.",
  ]);
});

test("слова секции равны при перерисованном рисунке и меняются с подписью или пояснением", () => {
  const redrawn = CHARTER.replace(FIGURE, `<svg viewBox="0 0 720 300">
<g class="node" data-tip='Очередь одна; сборка > 3 в сутки ждёт "завтра".' transform="translate(4 4)"><circle r="40"/>
  <text y="10" x="90">очередь   выкладки</text>
      <g data-tip="Ночное окно закрыто."><text><tspan dy="1.2em">с 01:00</tspan> <tspan dy="1.2em">до 04:00</tspan></text></g></g>
<!-- стрелка -->
<path data-tip="Из очереди сборка идёт на стенд." d="M1 1 H 300" stroke="red"></path></svg>`);
  const was = words(parse(CHARTER).sections[0]!);
  expect(redrawn).not.toBe(CHARTER);
  expect(words(parse(redrawn).sections[0]!)).toBe(was);
  expect(words(parse(CHARTER.replace("Ночное окно закрыто.", "Ночное окно открыто.")).sections[0]!)).not.toBe(was);
  expect(words(parse(CHARTER.replace(">очередь выкладки<", ">очередь сборки<")).sections[0]!)).not.toBe(was);
});

test("индекс из шапок: строка на запись, поправки человека первой группой; отбор по тегам читателя, файл без шапки в индекс не идёт", () => {
  expect(index(FOLDER)).toEqual([
    "Поправки человека — действуют на каждый ответ ему, открывать их для этого не нужно:",
    "- feedback/no-tables.md — Без таблиц: О чём «Без таблиц»",
    "Остальные записи:",
    "- charter.md — Устав проекта: Цель проекта: границы и кто что решает",
    "- code/ports.md — Порты стенда: О чём «Порты стенда»",
    "- ops/backup.md — Копии: О чём «Копии»",
  ]);
  expect(index(FOLDER, ["ops"])).toEqual(["- ops/backup.md — Копии: О чём «Копии»"]);
});

const sections = (message: string) => message.split("\n").filter((l) => l.startsWith("## ") || l.startsWith("# ") || l.startsWith("<")).join(" | ");

test("память целиком для читающей модели: писать нельзя, новое — строкой «Для памяти»; закреплённое дословно, индекс, скилы, граница", () => {
  const text = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER, skills: SKILLS });
  expect(sections(text)).toBe(`<fleet kind="memory"> | # Память проекта «Маяк» | ## Как пользоваться | ## Закреплено | ## Индекс | ## Скилы | </fleet>`);
  expect(text).toContain("Память проекта — папка /work/memory:");
  expect(text).toContain("Записывать в неё на твоей модели нельзя");
  expect(text).toContain("закончи ответ строкой «Для памяти: …»");
  expect(text).toContain("### Выкладка — только через очередь (запись charter.md)\nнарушена: выкладка рукой 9 дек. — code-2\n· Очередь одна;");
  expect(text).not.toContain("<svg");
  expect(text).not.toContain("Окно с 01:00 до 04:00.");
  expect(text).toContain("- test-report — Отчёт о прогоне тестов (файл skills/test-report/SKILL.md)");
  expect(text.endsWith("</fleet>\nКонец памяти. Дальше — сообщение, на которое нужно ответить.")).toBe(true);
});

test("память целиком для пишущей модели: что и как сохранять; правила «Для памяти» нет; без списка скилов раздела скилов нет", () => {
  const text = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: true, records: FOLDER, tags: ["ops"] });
  // пишущей модели — правило о цвете рисунка с причиной; читающей оно не нужно
  expect(text).toContain('Цвет в рисунке называй именем цвета страницы, а не числом: fill="var(--go)" — хорошо и «должно», var(--bad) — плохо и «сейчас», var(--blue) — акцент');
  expect(text).toContain("Цвет числом не меняется с тёмной темой");
  expect(memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER })).not.toContain("Цвет в рисунке");
  expect(sections(text)).toBe(`<fleet kind="memory"> | # Память проекта «Маяк» | ## Как пользоваться | ## Закреплено | ## Индекс | </fleet>`);
  expect(text).toContain("Ты её читаешь и пишешь обычными инструментами файлов; коммит делает машина.");
  expect(text).not.toContain("Для памяти");
  expect(text).not.toContain("Записывать в неё на твоей модели нельзя");
  // теги читателя: чужое закреплённое и чужие записи не приходят
  expect(text).not.toContain("Выкладка — только через очередь");
  expect(text).toContain("## Индекс\n- ops/backup.md — Копии: О чём «Копии»\n</fleet>");
});

test("инструкции в памяти целиком: тексты файлов дословно под своим путём, общая папка раньше проекта, между «Как пользоваться» и «Закреплено»; не названы — раздела нет", () => {
  const instructions: Entry[] = [{ path: "../common/CLAUDE.md", text: "# Общее\n\nСимптом — в тему.\n" }, { path: "CLAUDE.md", text: "Проект «Маяк»: отвечай по-русски.\n" }];
  const text = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER, instructions });
  expect(sections(text)).toBe(`<fleet kind="memory"> | # Память проекта «Маяк» | ## Как пользоваться | ## Инструкции | # Общее | ## Закреплено | ## Индекс | </fleet>`);
  expect(text).toContain("\n\n## Инструкции\n### ../common/CLAUDE.md\n# Общее\n\nСимптом — в тему.\n### CLAUDE.md\nПроект «Маяк»: отвечай по-русски.\n\n## Закреплено\n");
  expect(memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER })).not.toContain("## Инструкции");
});

test("«память изменилась»: новое закреплённое, закреплённое с другими словами и новая запись; перерисованный рисунок и чужие теги — не изменение", () => {
  const now: Entry[] = [
    ...FOLDER.filter((r) => r.path !== "charter.md"),
    { path: "charter.md", text: CHARTER.replace("Ночное окно закрыто.", "Ночное окно сдвинуто.").replace("## 🟡 Ночное окно", "## 🔒 Ночное окно") },
    { path: "code/auth.md", text: record("Вход на шлюз", "reference", "код") },
    { path: "ops/alerts.md", text: record("Тревоги", "reference", "ops") },
  ];
  const text = memoryChanged({ was: FOLDER, now, tags: ["код"] });
  expect(text.split("\n").filter((l) => /^[-<К]/.test(l) || l.startsWith("Память"))).toEqual([
    `<fleet kind="memory">`,
    "Память проекта изменилась:",
    "- Закреплённое изменено (запись charter.md): Выкладка — только через очередь",
    "- Теперь действует (запись charter.md): Ночное окно",
    "- Новая запись: code/auth.md — Вход на шлюз: О чём «Вход на шлюз»",
    "</fleet>",
    "Конец памяти. Дальше — сообщение, на которое нужно ответить.",
  ]);
  expect(text).toContain("  · Ночное окно сдвинуто.");
  // описание длиннее меры в заметку и в индекс целиком не идёт (находка теста памяти 12 дек.)
  const long = [...FOLDER, { path: "code/long.md", text: record("Длинная", "reference", "код").replace(/^description: .*$/m, `description: ${"о".repeat(400)}`) }];
  expect(memoryChanged({ was: FOLDER, now: long })).toContain(`- Новая запись: code/long.md — Длинная: ${"о".repeat(200)}…\n`);
  expect(text).toContain("Ночное окно\nОкно с 01:00 до 04:00.");
  const redrawn = FOLDER.map((r) => (r.path === "charter.md" ? { ...r, text: r.text.replaceAll('x="180"', 'x="90"') } : r));
  expect(redrawn).not.toEqual(FOLDER);
  expect(memoryChanged({ was: FOLDER, now: redrawn })).toBe("");
});

test("папка-образец base2: разделы «Закреплено» и «Индекс» совпадают с выводом прототипа евала", () => {
  const sample = path.join(import.meta.dirname, "../sample");
  const dir = path.join(sample, "base2");
  const files = (fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => f.replaceAll(path.sep, "/")).filter((f) => f.endsWith(".md"));
  const entries = files.map((f) => ({ path: f, text: fs.readFileSync(path.join(dir, f), "utf8") }));
  const records = entries.filter((e) => !e.path.startsWith("skills/"));
  expect(records.length).toBe(46);
  const cut = (text: string) => text.slice(text.indexOf("## Закреплено"), text.indexOf("## Скилы"));
  const ours = memoryMessage({ project: "Маяк", dir: "base2", writes: false, records, skills: entries.filter((e) => e.path.endsWith("SKILL.md")) });
  const prototype = fs.readFileSync(path.join(sample, "base2.prototype.txt"), "utf8");
  expect(cut(ours).length).toBeGreaterThan(3000);
  expect(cut(ours)).toBe(cut(prototype));
});

// чьё: дизайн «Лёгкая память сессии» (23 дек.): правила — своим текстом, дизайны — заголовками; пометка «нарушена» меняет действия сессии и не теряется
const RULE = "Выкладывает только очередь: ни человек, ни сессия рукой сборку на флот не несут.";
const LIGHT: Entry[] = [
  { path: "rules.md", text: CHARTER.replace("Выкладывает только очередь.", `${RULE}\n\nДействует: весь проект. Чем держится: код.`) },
  { path: "designs/d-queue.md", text: record("Дизайн: очередь", "design", "код", `## 🔒 1 · Очередь одна {#one}\n\n${FIGURE}\n\n${RULE}\n\n## 🔒 Сборка ждёт окна {#wait}\nнарушена: ночью окно закрыто — code\nнарушена: и днём — code-2\n\nТекст ожидания.\n\n## 🟡 Предложение {#ask}\n\nЖдёт.`) },
  { path: "designs/d-empty.md", text: record("Дизайн: без закреплённого", "design", "код") },
];
const light = (records: Entry[], tags?: string[]) => memoryMessage({ project: "Маяк", dir: "/work/memory", writes: true, records, ...(tags ? { tags } : {}) });

test("закреплённое в памяти целиком: правило — своим текстом без рисунка; дизайн — строкой заголовков, нарушенный — с заметками; своих слов у правила нет — с рисунком", () => {
  const text = light(LIGHT), pinned = text.slice(text.indexOf("## Закреплено"), text.indexOf("\n\n## Индекс")).split("\n");
  expect(pinned.filter((l) => !l.startsWith("Дизайн говорит"))).toEqual([
    "## Закреплено",
    "### Выкладка — только через очередь (запись rules.md)",
    "нарушена: выкладка рукой 9 дек. — code-2",
    RULE,
    "",
    "Действует: весь проект. Чем держится: код.",
    "### Закреплено в дизайнах — только заголовки",
    "- designs/d-queue.md: 1 · Очередь одна · Сборка ждёт окна (нарушена: ночью окно закрыто — code; и днём — code-2)",
  ]);
  expect(text).toContain("сначала открой в записи секцию по её заголовку");
  // у правила из FOLDER своих слов меньше меры: условия на рисунке, и он приходит
  expect(light(FOLDER)).toContain("· Очередь одна;");
  expect(light(FOLDER)).not.toContain("Закреплено в дизайнах");
  expect(light(LIGHT, ["ops"])).not.toContain("d-queue");
});

test("«память изменилась» называет секцию тем же правилом: дизайн — заголовком и записью; у правила перемена на рисунке, которой в его тексте нет, — тоже адресом", () => {
  const edit = (path: string, a: string, b: string) => LIGHT.map((r) => (r.path === path ? { ...r, text: r.text.replace(a, () => b) } : r));
  const said = (now: Entry[], was = LIGHT) => memoryChanged({ was, now }).split("\n").slice(2, -2);
  const D = "designs/d-queue.md", OPEN_IT = `(запись ${D}, текст — в ней)`, AT = "нарушена: ночью окно закрыто — code; и днём — code-2";
  expect(said(edit(D, "Ночное окно закрыто.", "Ночное окно открыто."))).toEqual([`- Закреплённое изменено ${OPEN_IT}: 1 · Очередь одна`]);
  expect(said(edit(D, "Текст ожидания.", "Другой текст."))).toEqual([`- Закреплённое изменено ${OPEN_IT}: Сборка ждёт окна (${AT})`]);
  expect(said(edit(D, "## 🟡 Предложение", "## 🔒 Предложение"))).toEqual([`- Теперь действует ${OPEN_IT}: Предложение`]);
  expect(said(LIGHT, edit(D, "нарушена: и днём — code-2\n", ""))).toEqual([`- Закреплённое названо нарушенным (запись ${D}): Сборка ждёт окна (${AT})`]);
  expect(said(edit(D, "нарушена: ночью окно закрыто — code\nнарушена: и днём — code-2\n", ""))).toEqual([`- Закреплённое снова держится (запись ${D}): Сборка ждёт окна`]);
  expect(said(edit(D, "## 🔒 Сборка", "## Сборка"))).toEqual([`- Закреплённое снято (запись ${D}): Сборка ждёт окна`]);
  expect(said(edit("rules.md", "Ночное окно закрыто.", "Ночное окно открыто."))).toEqual(["- Закреплённое изменено (запись rules.md, текст — в ней): Выкладка — только через очередь", "нарушена: выкладка рукой 9 дек. — code-2"]);
  expect(said(edit("rules.md", "только очередь:", "лишь очередь:"))).toEqual(["- Закреплённое изменено (запись rules.md): Выкладка — только через очередь", "нарушена: выкладка рукой 9 дек. — code-2", RULE.replace("только", "лишь"), "", "Действует: весь проект. Чем держится: код."]);
});

// чьё: код — тесты «закреплённое для сессии несёт исход проверки» службы и «промпт: … нарушенная — с заметкой, державшаяся — без»,
// «на ходу: секция стала нарушенной» машины; что строка идёт в сообщение — решение сессии дизайна 10 дек.
test("нарушенная закреплённая секция в памяти целиком: строки «нарушена» стоят под её заголовком перед текстом; у державшейся их нет", () => {
  const text = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER });
  expect(text).toContain("### Выкладка — только через очередь (запись charter.md)\nнарушена: выкладка рукой 9 дек. — code-2\n· Очередь одна;");
  const held = FOLDER.map((r) => ({ ...r, text: r.text.replace(/^нарушена:.*\n/gm, "") }));
  const clean = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: held });
  expect(clean).not.toContain("нарушена:");
  expect(clean).toContain("### Выкладка — только через очередь (запись charter.md)\n· Очередь одна;");
});

test("«память изменилась»: новая строка «нарушена» у закреплённой секции — «Закреплённое названо нарушенным» с заметкой; строки сняты — «Закреплённое снова держится» (слово code-design-3 10 дек.); без перемен — молчит; чужие теги — молчит", () => {
  const held = FOLDER.map((r) => ({ ...r, text: r.text.replace(/^нарушена:.*\n/gm, "") }));
  const text = memoryChanged({ was: held, now: FOLDER });
  expect(text.split("\n").slice(1, 4)).toEqual(["Память проекта изменилась:", "- Закреплённое названо нарушенным (запись charter.md): Выкладка — только через очередь", "выкладка рукой 9 дек. — code-2"]);
  expect(text).not.toContain("Очередь одна");
  expect(memoryChanged({ was: FOLDER, now: FOLDER })).toBe("");
  expect(memoryChanged({ was: FOLDER, now: held }).split("\n").slice(1, -2)).toEqual(["Память проекта изменилась:", "- Закреплённое снова держится (запись charter.md): Выкладка — только через очередь"]);
  expect(memoryChanged({ was: held, now: FOLDER, tags: ["ops"] })).toBe("");
  const second = FOLDER.map((r) => ({ ...r, text: r.text.replace("нарушена: выкладка рукой", "нарушена: и ночью тоже — code\nнарушена: выкладка рукой") }));
  expect(memoryChanged({ was: FOLDER, now: second })).toContain("Выкладка — только через очередь\nи ночью тоже — code\n</fleet>");
});

// чьё: слово code-design-3 10 дек. (приёмка памяти 4б): кому скилы идут строками, тот узнаёт о новом и изменённом скиле строкой
test("«память изменилась» держит копию читателя свежей: убранная запись, другая строка индекса и снятое закреплённое — строкой; правка текста при прежней строке индекса и чужие теги — молчит (чьё: находка теста памяти 12 дек.; правило «данные флота без слепков»)", () => {
  const body = (now: Entry[], tags?: string[]) => memoryChanged({ was: FOLDER, now, ...(tags ? { tags } : {}) }).split("\n").slice(2, -2);
  const other = FOLDER.find((r) => r.path !== "charter.md")!;
  expect(body(FOLDER.filter((r) => r !== other))).toEqual([`- Запись убрана: ${other.path}`]);
  const renamed = FOLDER.map((r) => (r === other ? { ...r, text: r.text.replace(/^description: .*$/m, "description: Другое описание") } : r));
  expect(body(renamed)).toHaveLength(1);
  expect(body(renamed)[0]).toContain(`- Строка записи в индексе изменена: ${other.path} — `);
  expect(body(renamed)[0]).toContain(": Другое описание");
  expect(body(FOLDER.map((r) => (r === other ? { ...r, text: `${r.text}\nЕщё строка текста.\n` } : r)))).toEqual([]);
  const freed = FOLDER.map((r) => (r.path === "charter.md" ? { ...r, text: r.text.replace("## 🔒 Выкладка", "## Выкладка") } : r));
  expect(body(freed)).toEqual(["- Закреплённое снято (запись charter.md): Выкладка — только через очередь"]);
  expect(body(freed, ["ops"])).toEqual([]);
});

test("память целиком: заголовки внутри записи, закреплённой целиком, уходят глубже разделов сообщения — «## Индекс» остаётся разделом (чьё: находка теста памяти 12 дек.)", () => {
  const rule: Entry = { path: "rule.md", text: "---\nname: Правило ответа\ndescription: Как отвечать\ntype: charter\ntags: [код]\nfixed: whole\n---\n\nОтвечай коротко.\n\n## Секция внутри\n\nИ по делу.\n" };
  const text = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: true, records: [rule] });
  expect(text.split("\n").filter((l) => l.startsWith("## "))).toEqual(["## Как пользоваться", "## Закреплено", "## Индекс"]);
  expect(text).toContain("#### Секция внутри");
});

test("«память изменилась» со списками скилов: новый скил, изменённый и убранный — строкой «имя — когда брать (файл путь)»; прежний — молчит; списков нет — о скилах ни слова", () => {
  const skill = (name: string, about: string, body = "Шаги.") => ({ path: `skills/${name}/SKILL.md`, text: `---\nname: ${name}\ndescription: ${about}\n---\n${body}\n` });
  const was = [skill("deploy", "Когда выкладываешь"), skill("report", "Когда пишешь итог")];
  const now = [skill("deploy", "Когда выкладываешь"), skill("report", "Когда пишешь итог", "Шаги и число."), skill("triage", "Когда пришёл красный эталон")];
  expect(memoryChanged({ was: FOLDER, now: FOLDER, skills: { was, now } }).split("\n").slice(1, -2)).toEqual([
    "Память проекта изменилась:",
    "- Скил изменён: report — Когда пишешь итог (файл skills/report/SKILL.md)",
    "- Новый скил: triage — Когда пришёл красный эталон (файл skills/triage/SKILL.md)",
  ]);
  expect(memoryChanged({ was: FOLDER, now: FOLDER, skills: { was, now: was } })).toBe("");
  // чьё: дизайн скилов 22 дек. — убранный скил читатель иначе брал бы по прежней строке списка
  expect(memoryChanged({ was: FOLDER, now: FOLDER, skills: { was, now: was.slice(1) } }).split("\n").slice(2, -2)).toEqual(["- Скил убран: deploy (файл skills/deploy/SKILL.md)"]);
  expect(memoryChanged({ was: FOLDER, now: FOLDER })).toBe("");
});

// чьё: сверка закреплённого 12 дек. — секции «расхождение идёт к секции» и «адрес документа — ссылка» дизайнов документов:
// сессии на памяти эти указания не были сказаны
test("память целиком говорит, как назвать запись и как сообщить о расхождении: адрес page/имя — каждому; строка «нарушена» — только пишущей", () => {
  const writer = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: true, records: FOLDER });
  const reader = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER });
  for (const text of [writer, reader]) expect(text).toContain("называй адресом её страницы: page/имя файла без «.md» (code/ports.md — page/ports)");
  expect(writer).toContain("впиши сразу под её заголовком строку «нарушена: что и где расходится»: слова человека для этого не нужно");
  expect(reader).not.toContain("впиши сразу под её заголовком");
});

// чьё: тикет pmx6r0757-w878 (23 дек.) — «кто заменил и что было», одна заметка на запись
test("строки читателя заменили другие: строка на запись — при прежней строке индекса и мимо тегов; длинный текст обрезан, у убранных «стало» нет", () => {
  const files = [
    { path: "site/memory/a.md", was: ["порт 1", "  порт 2"], now: ["порт 9"], by: ["b@m", "c@m"] },
    { path: "site/memory/b.md", was: ["о".repeat(300)], now: [], by: ["b@m"] },
  ];
  expect(memoryChanged({ was: FOLDER, now: FOLDER, tags: ["ops"], replaced: { at: "0123456789abcdef", files } }).split("\n").slice(2, -2)).toEqual([
    "- Твои строки заменены (файл site/memory/a.md, b@m, c@m): было «порт 1 / порт 2», стало «порт 9». Прежний текст целиком: git show 01234567:site/memory/a.md",
    `- Твои строки убраны (файл site/memory/b.md, b@m): было «${"о".repeat(200)}…». Прежний текст целиком: git show 01234567:site/memory/b.md`,
  ]);
  expect(memoryChanged({ was: FOLDER, now: FOLDER, replaced: { at: "0123456789abcdef", files: [] } })).toBe("");
});

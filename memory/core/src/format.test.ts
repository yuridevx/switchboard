// Эталоны формата записи памяти и текста сообщения памяти: 12 свойств шага «формат записи» дизайна «память проекта — папка в git».
// чьё: дизайн (рабочий текст «Запись — файл .md», «Текст памяти для сессии») и тикет шага; образец поведения — прототип евала.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { index, memoryChanged, memoryMessage, parse, type Entry } from "./index.ts";
import { linksOf, wordsOf } from "./record.ts";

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

## Выкладка — только через очередь {#deploy-queue held=code}

${FIGURE}

Выкладывает только очередь.

## Ночное окно {#night-window}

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
  expect(parse(CHARTER).head).toEqual({ name: "Устав проекта", description: "Цель проекта: границы и кто что решает", type: "charter", tags: ["процесс", "код"], code: [] });
  expect(parse(CHARTER).lead.body.startsWith("# Устав")).toBe(true);
  expect(parse("Файл без шапки.")).toMatchObject({ head: null, lead: { body: "Файл без шапки." }, sections: [] });
});

test("секции: имя и заголовок — из строки «## », прочее в скобках имени не читается; заголовок в ограде кода секцию не начинает", () => {
  const rec = parse(CHARTER);
  expect(rec.sections.map((s) => [s.title, s.name])).toEqual([["Выкладка — только через очередь", "deploy-queue"], ["Ночное окно", "night-window"], ["Рабочее", ""]]);
  expect(rec.lead.body).toBe("# Устав\n\nВступление.");
  expect(rec.sections[2]!.body).toBe("```\n## не секция\n```\nРоли: ведущий, два кодера.");
});

test("svg → текст: пояснение узла строкой «· …», подписи строками под ним — парой, и у вложенного узла; <title> и <desc> рисунка — для читалок, в слова не идут", () => {
  const body = `${FIGURE.replace("<g data-tip", "<title>Схема</title><desc>для читалок</desc><g data-tip")}\n\nВыкладывает только очередь.`;
  expect(wordsOf(`---\nname: Устав\n---\n${body}`).split("\n")).toEqual([
    "· Очередь одна; сборка > 3 в сутки ждёт \"завтра\".",
    "очередь выкладки",
    "  · Ночное окно закрыто.",
    "с 01:00 до 04:00",
    "  · Из очереди сборка идёт на стенд.",
    "",
    "Выкладывает только очередь.",
  ]);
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

test("память целиком для читающей модели: писать нельзя, новое — строкой «Для памяти»; индекс, скилы, граница", () => {
  const text = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER, skills: SKILLS });
  expect(sections(text)).toBe(`<fleet kind="memory"> | # Память проекта «Маяк» | ## Как пользоваться | ## Индекс | ## Скилы | </fleet>`);
  expect(text).toContain("Память проекта — папка /work/memory:");
  expect(text).toContain("Записывать в неё на твоей модели нельзя");
  expect(text).toContain("закончи ответ строкой «Для памяти: …»");
  expect(text).toContain("- test-report — Отчёт о прогоне тестов (файл skills/test-report/SKILL.md)");
  expect(text.endsWith("</fleet>\nКонец памяти. Дальше — сообщение, на которое нужно ответить.")).toBe(true);
});

test("память целиком для пишущей модели: что и как сохранять; правила «Для памяти» нет; без списка скилов раздела скилов нет", () => {
  const text = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: true, records: FOLDER, tags: ["ops"] });
  // пишущей модели — правило о цвете рисунка с причиной; читающей оно не нужно
  expect(text).toContain('Цвет в рисунке называй именем цвета страницы, а не числом: fill="var(--go)" — хорошо и «должно», var(--bad) — плохо и «сейчас», var(--blue) — акцент');
  expect(text).toContain("Цвет числом не меняется с тёмной темой");
  expect(memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER })).not.toContain("Цвет в рисунке");
  expect(sections(text)).toBe(`<fleet kind="memory"> | # Память проекта «Маяк» | ## Как пользоваться | ## Индекс | </fleet>`);
  expect(text).toContain("Ты её читаешь и пишешь обычными инструментами файлов; коммит делает машина.");
  expect(text).not.toContain("Для памяти");
  expect(text).not.toContain("Записывать в неё на твоей модели нельзя");
  // теги читателя: чужие записи не приходят
  expect(text).toContain("## Индекс\n- ops/backup.md — Копии: О чём «Копии»\n</fleet>");
});

test("инструкции в памяти целиком: тексты файлов дословно под своим путём, общая папка раньше проекта, между «Как пользоваться» и индексом; не названы — раздела нет", () => {
  const instructions: Entry[] = [{ path: "../common/CLAUDE.md", text: "# Общее\n\nСимптом — в тему.\n" }, { path: "CLAUDE.md", text: "Проект «Маяк»: отвечай по-русски.\n" }];
  const text = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER, instructions });
  expect(sections(text)).toBe(`<fleet kind="memory"> | # Память проекта «Маяк» | ## Как пользоваться | ## Инструкции | # Общее | ## Индекс | </fleet>`);
  expect(text).toContain("\n\n## Инструкции\n### ../common/CLAUDE.md\n# Общее\n\nСимптом — в тему.\n### CLAUDE.md\nПроект «Маяк»: отвечай по-русски.\n\n## Индекс\n");
  expect(memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: FOLDER })).not.toContain("## Инструкции");
});

// чьё: слово владельца 24 дек. — «видение или направление… пишутся только по запросу, не директивные и гибкие»; текст строки прошёл пробу на трёх моделях
const LEAD = (body: string): Entry => ({ path: "site/memory/direction.md", text: record("Направление", "charter", "", body) });
const SAYS = "- «Направление» ниже — куда человек ведёт проект", LEADS = `Маяк — система, где сессии работают вместе.\n\n${FIGURE}\n\n## Важно\n\n- **Просто.** Меньше кода.`;
const LEADS_TEXT = "Маяк — система, где сессии работают вместе.\n\n  · Очередь одна; сборка > 3 в сутки ждёт \"завтра\".\nочередь выкладки\n  · Ночное окно закрыто.\nс 01:00 до 04:00\n  · Из очереди сборка идёт на стенд.\n\n### Важно\n\n- **Просто.** Меньше кода.";

test("направление приходит целиком и мимо тегов, перед индексом, со строкой, что это ориентир; в индексе его нет; записи нет — ни раздела, ни строки", () => {
  const all = (records: Entry[]) => memoryMessage({ project: "Маяк", dir: "/work/memory", writes: true, records, tags: ["ops"] });
  const own = LEAD(LEADS), text = all([...FOLDER, { ...own, text: own.text.replace("tags: []", "tags: [код]") }]);
  expect(text).toContain(`\n\n## Направление (запись site/memory/direction.md)\n${LEADS_TEXT}\n\n## Индекс\n- ops/backup.md — Копии: О чём «Копии»\n</fleet>`);
  expect(text).toContain(SAYS);
  expect(all(FOLDER)).not.toMatch(/направлени/i);
  // когда запись правят, говорят пишущей; читающей то же сообщение говорит, что писать она не может
  expect(text).toContain("Запись меняешь, когда человек назвал её сам");
  const reader = memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records: [own] });
  expect([reader.includes(SAYS), reader.includes("Запись меняешь")]).toEqual([true, false]);
});

test("«память изменилась»: слова направления другие — новый текст целиком, мимо тегов; появилось — ещё и строка, что это; убрано — «снято»; те же слова с перерисованным рисунком — молчит", () => {
  const said = (was: Entry[], now: Entry[]) => memoryChanged({ writes: true, was, now, tags: ["ops"] }).split("\n").slice(2, -2).join("\n"), own = LEAD(LEADS), path = "(запись site/memory/direction.md)";
  expect(said([own], [LEAD("Другое.")])).toBe(`- Направление изменено ${path}:\nДругое.`);
  const came = said([], [own]);
  expect(came.startsWith(SAYS)).toBe(true);
  expect(came.endsWith(`\n- Направление появилось ${path}:\n${LEADS_TEXT}`)).toBe(true);
  expect(memoryChanged({ writes: false, was: [], now: [own] })).not.toContain("Запись меняешь");
  expect(said([own], [])).toBe(`- Направление снято ${path}`);
  const redrawn = { ...own, text: own.text.replaceAll('x="180"', 'x="90"').replace('>очередь выкладки<', '>очередь   выкладки<') };
  expect(redrawn).not.toEqual(own);
  expect(said([own], [redrawn])).toBe("");
});

// чьё: слово владельца 24 дек. — «сказал ок теперь это наш вижн и сессии формируют код под него»; место строки и слова прошли пробу на трёх моделях (page/d-aim)
const AIMED = (name: string, to: string, say: string, at = "2026-12-20"): Entry => ({ path: `site/memory/plans/${name}.md`, text: record("Дизайн", "design", "дизайн", "Текст.").replace("\n---\n", `\naim: ${to} ${at} владелец «ок» ${say}\n---\n`) });
const WAYS = "- «→ куда идём» в строке индекса — схема, на которую человек сказал «ок»", FORK: Entry = { path: "site/memory/run/fork.md", text: record("Форк", "feature", "код") };
const ROW = (name: string, to: string) => `- site/memory/plans/${name}.md — Дизайн: О чём «Дизайн» → куда идём ${to}`;

test("запись, чья схема ведёт место, идёт в индекс каждому, мимо тегов, и говорит, куда идём; ведёт последняя по дню; общая папка флота мест не ведёт; схем нет — нет и объяснения", () => {
  const all = (records: Entry[]) => memoryMessage({ project: "Маяк", dir: "/work/memory", writes: false, records, tags: ["ops"] }), shared = AIMED("d-common", "at/run", "Чужое", "2026-12-23");
  const text = all([...FOLDER, FORK, AIMED("d-fork", "page/fork", "Одно нажатие — и копия"), AIMED("d-old", "at/run", "Прежний ход", "2026-12-01"), AIMED("d-run", "at/run", "Ничто не обрывает само"), { ...shared, path: "fleet/memory/d-common.md" }]);
  expect(text).toContain(`\n## Индекс\n- ops/backup.md — Копии: О чём «Копии»\n${ROW("d-fork", "at/run page/fork: Одно нажатие — и копия")}\n${ROW("d-run", "at/run: Ничто не обрывает само")}\n</fleet>`);
  expect(text).toContain(WAYS);
  expect(all([...FOLDER, FORK])).not.toMatch(/куда идём/i);
});

test("«память изменилась»: схему одобрили — строка записи с фразой, первая — с объяснением; сменила другая — у прежней фразы больше нет", () => {
  const said = (was: Entry[], now: Entry[]) => memoryChanged({ writes: true, was, now, tags: ["дизайн"] }).split("\n").slice(2, -2);
  const run = AIMED("d-run", "at/run", "Ничто не обрывает само"), bare = { ...run, text: run.text.replace(/^aim:.*\n/m, "") }, row = (l: string) => `- Строка записи в индексе изменена: ${l.slice(2)}`;
  const first = said([bare], [run]);
  expect([first.length, first[0]!.startsWith(WAYS), first[1]]).toEqual([2, true, row(ROW("d-run", "at/run: Ничто не обрывает само"))]);
  const next = AIMED("d-stop", "at/run", "Обрывает только человек", "2026-12-23");
  expect(said([run], [run, next])).toEqual([row("- site/memory/plans/d-run.md — Дизайн: О чём «Дизайн»"), `- Новая запись: ${ROW("d-stop", "at/run: Обрывает только человек").slice(2)}`]);
});

test("«память изменилась»: инструкции с другими словами — новый текст целиком под путём файла, новые — тоже, убранные — «сняты»; те же — молчит", () => {
  const file = (path: string, text: string): Entry => ({ path, text });
  const said = (was: Entry[], now: Entry[]) => memoryChanged({ writes: true, was: FOLDER, now: FOLDER, instructions: { was, now } }).split("\n").slice(2, -2).join("\n");
  const own = file("site/CLAUDE.md", "Отвечай по-русски.\n");
  expect(said([own], [file("site/CLAUDE.md", "# Правила\n\nОтвечай по-английски.\n")])).toBe("- Инструкции изменены (файл site/CLAUDE.md):\n# Правила\n\nОтвечай по-английски.");
  expect(said([own], [own, file("fleet/CLAUDE.md", "Общее.\n")])).toBe("- Инструкции появились (файл fleet/CLAUDE.md):\nОбщее.");
  expect(said([own], [])).toBe("- Инструкции сняты (файл site/CLAUDE.md)");
  expect(said([own], [file("site/CLAUDE.md", "Отвечай  по-русски.")])).toBe("");
});

test("«память изменилась»: новая запись — строкой индекса; описание длиннее меры обрезано; чужие теги — не изменение", () => {
  const now: Entry[] = [...FOLDER, { path: "code/auth.md", text: record("Вход на шлюз", "reference", "код") }, { path: "ops/alerts.md", text: record("Тревоги", "reference", "ops") }];
  expect(memoryChanged({ writes: true, was: FOLDER, now, tags: ["код"] })).toBe(`<fleet kind="memory">\nПамять проекта изменилась:\n- Новая запись: code/auth.md — Вход на шлюз: О чём «Вход на шлюз»\n</fleet>\nКонец памяти. Дальше — сообщение, на которое нужно ответить.`);
  // описание длиннее меры в заметку и в индекс целиком не идёт (находка теста памяти 12 дек.)
  const long = [...FOLDER, { path: "code/long.md", text: record("Длинная", "reference", "код").replace(/^description: .*$/m, `description: ${"о".repeat(400)}`) }];
  expect(memoryChanged({ writes: true, was: FOLDER, now: long })).toContain(`- Новая запись: code/long.md — Длинная: ${"о".repeat(200)}…\n`);
});

test("папка-образец base2: индекс совпадает с выводом прототипа евала", () => {
  const sample = path.join(import.meta.dirname, "../sample");
  const dir = path.join(sample, "base2");
  const files = (fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => f.replaceAll(path.sep, "/")).filter((f) => f.endsWith(".md"));
  const entries = files.map((f) => ({ path: f, text: fs.readFileSync(path.join(dir, f), "utf8") }));
  const records = entries.filter((e) => !e.path.startsWith("skills/"));
  expect(records.length).toBe(46);
  const cut = (text: string) => text.slice(text.indexOf("## Индекс"), text.indexOf("## Скилы"));
  const ours = memoryMessage({ project: "Маяк", dir: "base2", writes: false, records, skills: entries.filter((e) => e.path.endsWith("SKILL.md")) });
  const prototype = fs.readFileSync(path.join(sample, "base2.prototype.txt"), "utf8");
  expect(cut(ours).length).toBeGreaterThan(3000);
  expect(cut(ours)).toBe(cut(prototype));
});

// чьё: слово code-design-3 10 дек. (приёмка памяти 4б): кому скилы идут строками, тот узнаёт о новом и изменённом скиле строкой
test("«память изменилась» держит копию читателя свежей: убранная запись, другая строка индекса — строкой; правка текста при прежней строке индекса и чужие теги — молчит (чьё: находка теста памяти 12 дек.; правило «данные флота без слепков»)", () => {
  const body = (now: Entry[]) => memoryChanged({ writes: true, was: FOLDER, now }).split("\n").slice(2, -2);
  const other = FOLDER[0]!;
  expect(body(FOLDER.filter((r) => r !== other))).toEqual([`- Запись убрана: ${other.path}`]);
  const renamed = FOLDER.map((r) => (r === other ? { ...r, text: r.text.replace(/^description: .*$/m, "description: Другое описание") } : r));
  expect(body(renamed)).toHaveLength(1);
  expect(body(renamed)[0]).toContain(`- Строка записи в индексе изменена: ${other.path} — `);
  expect(body(renamed)[0]).toContain(": Другое описание");
  expect(body(FOLDER.map((r) => (r === other ? { ...r, text: `${r.text}\nЕщё строка текста.\n` } : r)))).toEqual([]);
});

test("«память изменилась» со списками скилов: новый скил, изменённый и убранный — строкой «имя — когда брать (файл путь)»; прежний — молчит; списков нет — о скилах ни слова", () => {
  const skill = (name: string, about: string, body = "Шаги.") => ({ path: `skills/${name}/SKILL.md`, text: `---\nname: ${name}\ndescription: ${about}\n---\n${body}\n` });
  const was = [skill("deploy", "Когда выкладываешь"), skill("report", "Когда пишешь итог")];
  const now = [skill("deploy", "Когда выкладываешь"), skill("report", "Когда пишешь итог", "Шаги и число."), skill("triage", "Когда пришёл красный эталон")];
  expect(memoryChanged({ writes: true, was: FOLDER, now: FOLDER, skills: { was, now } }).split("\n").slice(1, -2)).toEqual([
    "Память проекта изменилась:",
    "- Скил изменён: report — Когда пишешь итог (файл skills/report/SKILL.md)",
    "- Новый скил: triage — Когда пришёл красный эталон (файл skills/triage/SKILL.md)",
  ]);
  expect(memoryChanged({ writes: true, was: FOLDER, now: FOLDER, skills: { was, now: was } })).toBe("");
  // чьё: дизайн скилов 22 дек. — убранный скил читатель иначе брал бы по прежней строке списка
  expect(memoryChanged({ writes: true, was: FOLDER, now: FOLDER, skills: { was, now: was.slice(1) } }).split("\n").slice(2, -2)).toEqual(["- Скил убран: deploy (файл skills/deploy/SKILL.md)"]);
  expect(memoryChanged({ writes: true, was: FOLDER, now: FOLDER })).toBe("");
});

// чьё: сверка памяти 12 дек. — «адрес документа — ссылка»: сессии на памяти это указание не было сказано
test("память целиком говорит, как назвать запись: адрес page/имя — и пишущей, и читающей", () => {
  for (const writes of [true, false]) expect(memoryMessage({ project: "Маяк", dir: "/work/memory", writes, records: FOLDER })).toContain("называй адресом её страницы: page/имя файла без «.md» (code/ports.md — page/ports)");
});

// чьё: тикет pmx6r0757-w878 (23 дек.) — «кто заменил и что было», одна заметка на запись
test("строки читателя заменили другие: строка на запись — при прежней строке индекса и мимо тегов; длинный текст обрезан, у убранных «стало» нет", () => {
  const files = [
    { path: "site/memory/a.md", was: ["порт 1", "  порт 2"], now: ["порт 9"], by: ["b@m", "c@m"] },
    { path: "site/memory/b.md", was: ["о".repeat(300)], now: [], by: ["b@m"] },
  ];
  expect(memoryChanged({ writes: true, was: FOLDER, now: FOLDER, tags: ["ops"], replaced: { at: "0123456789abcdef", files } }).split("\n").slice(2, -2)).toEqual([
    "- Твои строки заменены (файл site/memory/a.md, b@m, c@m): было «порт 1 / порт 2», стало «порт 9». Прежний текст целиком: git show 01234567:site/memory/a.md",
    `- Твои строки убраны (файл site/memory/b.md, b@m): было «${"о".repeat(200)}…». Прежний текст целиком: git show 01234567:site/memory/b.md`,
  ]);
  expect(memoryChanged({ writes: true, was: FOLDER, now: FOLDER, replaced: { at: "0123456789abcdef", files: [] } })).toBe("");
});

// чьё: дизайн d-atlas, кусок 2 (code-design-atlas), 24 дек. 2026 — связи областей карта пишет словами их же записей
test("ссылки записи — каждая один раз, по порядку; слова — у пункта, начатого ссылкой на место, и только у него", () => {
  const text = [
    "О [правилах](page/rules) и о [ферме](at/farm) внутри фразы — без слов.",
    "- [Работа проекта](at/system/work) — доски и роли",
    "  * [Память](at/system/memory): записи, [скилы](page/skills) и поиск ",
    "- [Правила](page/rules) — у ссылки на запись слов нет",
    "- [Файлы](at/system/files)",
    "- [Выкладка](at/system/release), сборки",
    "- [Пусто](at/system/none) — ",
    "- Стоит за [страницей](at/system/page) — ссылка не в начале",
    "- [Ферма](at/farm) — окна и час",
  ].join("\r\n");
  expect(linksOf(text)).toEqual([
    { to: "page/rules" }, { to: "at/farm", text: "окна и час" }, { to: "at/system/work", text: "доски и роли" }, { to: "at/system/memory", text: "записи, [скилы](page/skills) и поиск" }, { to: "page/skills" },
    { to: "at/system/files" }, { to: "at/system/release" }, { to: "at/system/none" }, { to: "at/system/page" },
  ]);
});

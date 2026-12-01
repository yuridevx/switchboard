// Снимки и жесты дизайна «Скилы из документов»: node docs/designs/docs-skills/shots.mjs [папка=shots] [адрес=http://localhost:4883]
// Настоящий экран «Документы» на моке флота (из web/: npx vite --port 4883 --strictPort): обзор «Сессия» — что документы
// проекта кладут в сессию (системный промпт, скилы, индекс строками), строки промпта и скила открывают свои документы;
// обзоры проекта — значками в шапке структуры; документ-скил стоит в структуре и показывает страницу и текст для агента;
// слово человека говорится только на странице и применяется сразу, комментарий сразу уходит рабочей сессии — окна изменений
// над чатом нет; текст для агента отрисован Markdown, исходник — по кнопке; теги сессии — в ряду значков под полем чата.
// Экран 1280, мышью, светлая и тёмная тема: под телефон экран «Документы» не раскладывался (слово пользователя 29 нояб.). Каждая проверка может упасть.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4883";
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0;
// средняя колонка экрана на окне 1280: вырезка для страницы дизайна
const crop = (page, name, height) => page.screenshot({ path: path.join(out, name), type: "jpeg", quality: 82, clip: { x: 256, y: 32, width: 706, height } });
const check = (name, ok, got) => { total++; if (!ok) { bad++; console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`); } };

for (const theme of ["light", "dark"]) {
  const w = 1280, tag = `${w}-${theme}`;
  const page = await browser.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU" });
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);

  // обзор «Сессия»: что получит сессия с выбранными тегами — три слоя в порядке прихода
  await page.goto(`${base}/?mock&still#/docs/bot/page/session`);
  await page.waitForSelector("[data-session] [data-layer='index'] .mdshow .md");
  await page.evaluate(() => document.fonts.ready);
  const layers = await page.locator("[data-session] [data-layer]").evaluateAll((els) => els.map((e) => e.getAttribute("data-layer")));
  check(`${tag}: слои идут в порядке прихода в сессию`, layers.join() === "prompt,skills,index", layers);
  const chips = await page.locator("[data-session] [data-tag]").evaluateAll((els) => els.map((e) => e.getAttribute("data-tag")));
  check(`${tag}: теги — из словаря устава, ни один не выбран`, chips.includes("бой") && chips.includes("процесс") && (await page.locator("[data-tag][aria-pressed='true']").count()) === 0, chips);
  // текст индекса читается исходником: кнопка у текста переключает вид на весь экран
  const source = page.locator("[data-layer='prompt'] [data-md-source]");
  const indexOf = async () => {
    await source.click();
    await page.waitForSelector("[data-layer='index'] .mdcode");
    const text = (await page.locator("[data-layer='index'] .mdcode").allTextContents()).join("\n");
    await source.click();
    await page.waitForSelector("[data-layer='index'] .mdshow .md");
    return text;
  };
  const fixedOf = async () => (await page.locator("[data-layer='prompt'] [data-prompt]:not([data-prompt='~system']) .sfix").allTextContents()).map((x) => x.trim());
  await page.waitForSelector("[data-layer='prompt'] .sfix .md");
  const fix0 = await fixedOf(), index0 = await indexOf();
  check(`${tag}: индекс отрисован: документ — ссылка с именем, сырой разметки нет`, (await page.locator("[data-layer='index'] .md a[href='page/charter']").count()) === 1 && !(await page.locator("[data-layer='index'] .mdshow").innerText()).includes("](page/"), null);
  check(`${tag}: без тегов в системном промпте — закреплённое корня проекта и описание системы документов`, fix0.includes("Проект — бот, который проходит кампанию игры без человека") && fix0.includes("Работа кончается вердиктом знатока, а не кодера") && (await page.locator("[data-prompt='~system']").count()) === 1, fix0);
  check(`${tag}: закреплённого места «Бой» без тега в промпте нет`, !fix0.includes("Бой не зависит от кампании"), null);
  check(`${tag}: предложенное в системный промпт не идёт`, !fix0.includes("Сдавая работу, назови одно число: что было и что стало"), null);
  const rows0 = index0.split("\n").filter((l) => l.startsWith("- "));
  check(`${tag}: индекс — указатель: каждая строка — имя, адрес и что несёт`, rows0.length > 3 && rows0.every((l) => /^- \[[^\]]+\]\(page\/[^)]+\) — \S/.test(l)), rows0.find((l) => !/^- \[[^\]]+\]\(page\/[^)]+\) — \S/.test(l)));
  check(`${tag}: без тегов в индексе — документы тегов «в индекс по умолчанию»`, index0.includes("page/charter") && index0.includes("page/deps-fight") && !index0.includes("page/design-3)"), rows0.slice(0, 3));
  check(`${tag}: содержимого в индексе нет: ни закреплённого, ни значков, ни счётчиков`, !index0.includes("Бой не зависит от кампании") && !/🔒|🟡/.test(index0) && !/^- [^\[]/m.test(index0), null);
  check(`${tag}: скилы и документы вида «сотнями» в индекс не идут`, !index0.includes("page/triage") && !index0.includes("Эталоны:"), null);
  const skills = await page.locator("[data-skill]").evaluateAll((els) => els.map((e) => e.querySelector(".mono")?.textContent));
  check(`${tag}: скилы получает любая сессия проекта, имя — как у модели`, skills.length === 3 && skills.every((s) => s?.startsWith("docs:")), skills);
  await page.screenshot({ path: path.join(out, `session-${tag}.png`), fullPage: false });
  await crop(page, `crop-session-${tag}.jpg`, 868);

  // тег «бой»: его закреплённое встаёт в системный промпт, его документы — в индекс
  await page.locator("[data-tag='бой']").click();
  await page.waitForFunction(() => [...document.querySelectorAll("[data-layer='prompt'] .sfix")].some((e) => e.textContent.includes("Бой не зависит от кампании")));
  const fix1 = await fixedOf(), index1 = await indexOf();
  check(`${tag}: с тегом «бой» закреплённое его документов стоит в системном промпте дословно`, fix1.length > fix0.length && fix1.includes("Бой не зависит от кампании"), fix1.length);
  check(`${tag}: с тегом «бой» его документы стоят в индексе`, index1.includes("page/design-3)") && index1.length > index0.length, { before: index0.length, after: index1.length });
  check(`${tag}: скилы от тегов не зависят`, (await page.locator("[data-skill]").count()) === 3, null);
  if (theme === "light") console.log(`мок: без тегов — закреплённых в промпте ${fix0.length}, индекс ${index0.length} знаков, строк ${rows0.length}; с тегом «бой» — закреплённых ${fix1.length}, индекс ${index1.length} знаков, строк ${index1.split("\n").filter((l) => l.startsWith("- ")).length}`);
  await page.screenshot({ path: path.join(out, `session-tag-${tag}.png`) });
  await crop(page, `crop-tag-${tag}.jpg`, 620);
  await page.locator("[data-layer='index'] .lwhere").evaluate((e) => e.scrollIntoView({ block: "start" }));
  await crop(page, `crop-index-${tag}.jpg`, 700);
  check(`${tag}: страница не шире окна`, (await page.evaluate(() => document.documentElement.scrollWidth)) <= w, await page.evaluate(() => document.documentElement.scrollWidth));
  await page.locator("[data-tag='бой']").click();
  await page.waitForFunction(() => ![...document.querySelectorAll("[data-layer='prompt'] .sfix")].some((e) => e.textContent.includes("Бой не зависит от кампании")));

  // строка системного промпта открывает документ, в котором это закреплено
  await page.locator("[data-prompt='about'] .sdoc").click();
  await page.waitForSelector("iframe[name='sb-doc']");
  check(`${tag}: строка промпта открывает свой документ`, (await page.locator(".tphead h2").textContent()) === "О проекте", await page.locator(".tphead h2").textContent());
  await page.frameLocator("iframe[name='sb-doc']").locator("[data-part='about-goal']").waitFor();
  await page.goBack();
  await page.waitForSelector("[data-session] [data-skill='triage']");

  // строка скила открывает его документ: страница для человека, текст для агента — текст скила
  await page.locator("[data-skill='triage']").click();
  await page.waitForSelector("iframe[name='sb-doc']");
  const frame = page.frameLocator("iframe[name='sb-doc']");
  await frame.locator("#steps svg [data-part='triage-frame']").waitFor();
  check(`${tag}: у документа-скила страница с шагами`, (await frame.locator("#steps svg g[id^='step-']").count()) === 5, await frame.locator("#steps svg g[id^='step-']").count());
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(out, `skill-${tag}.png`) });
  await crop(page, `crop-skill-${tag}.jpg`, 250);
  await page.locator("[role='tab'][aria-label='Версия для агента']").click();
  await page.waitForSelector("[data-agent='triage'][data-view='shown'] .md h1");
  const shown = await page.locator("[data-agent='triage']").innerText();
  check(`${tag}: текст скила отрисован: заголовок «Шаги» — заголовком, знаков разметки нет; закреплённое и предложенное на месте`, shown.includes("🔒") && shown.includes("🟡") && !shown.includes("## ") && (await page.locator("[data-agent='triage'] .md :is(h1,h2,h3)", { hasText: "Шаги" }).count()) === 1, shown.slice(0, 200));
  await page.screenshot({ path: path.join(out, `skill-agent-${tag}.png`) });
  await crop(page, `crop-agent-${tag}.jpg`, 640);
  // исходник, как в редакторе: по кнопке у текста — те же строки с номерами
  await page.locator(".tagent [data-md-source]").click();
  await page.waitForSelector("[data-agent='triage'][data-view='source']");
  const md = await page.locator("[data-agent='triage']").textContent(), lines = await page.locator("[data-agent='triage'] .mdline").count();
  check(`${tag}: исходник — текст документа для агента строками: закреплённое, предложенное и шаги`, md.startsWith("# ") && md.includes("🔒") && md.includes("🟡") && md.includes("## Шаги") && lines === md.trimEnd().split("\n").length, { lines, head: md.slice(0, 80) });
  await crop(page, `crop-source-${tag}.jpg`, 640);
  await page.locator(".tagent [data-md-source]").click();
  await page.waitForSelector("[data-agent='triage'][data-view='shown'] .md");

  // адрес документа в тексте — ссылка: открывает его в пульте
  await page.goto(`${base}/?mock&still#/docs/bot/page/deps-fight`);
  await page.locator("[role='tab'][aria-label='Версия для агента']").click();
  await page.locator("[data-agent='deps-fight'] .md a[href='page/flow-bug']").click();
  await page.waitForFunction(() => location.hash.endsWith("/docs/bot/page/flow-bug"));
  check(`${tag}: ссылка в тексте открыла документ в пульте, новой вкладки нет`, page.context().pages().length === 1, page.context().pages().length);

  // скил стоит в структуре проекта рядом с остальными документами
  await page.goto(`${base}/?mock&still#/docs/bot`);
  await page.waitForSelector("[data-view='triage']");
  check(`${tag}: документ-скил стоит в корне проекта среди документов`, (await page.locator("[data-view='triage']").count()) === 1, null);
  // обзоры проекта — значками в шапке структуры; в самой структуре — только места и документы; обзор места — в списке документов места
  const spec = await page.locator(".tviews [data-page]").evaluateAll((els) => els.map((e) => e.getAttribute("data-page")));
  check(`${tag}: обзоры проекта стоят значками в шапке структуры`, spec.join() === "wait,log,map,session", spec);
  check(`${tag}: в структуре обзоров нет, документы на месте`, (await page.locator(".ttree [data-page='wait'], .ttree [data-page='log'], .ttree [data-page='map'], .ttree [data-page='session'], .ttree [data-page^='review-']").count()) === 0 && (await page.locator(".ttree [data-page='charter']").count()) === 1, null);
  check(`${tag}: у значка «Ждёт слова» метка, пока что-то ждёт слова`, (await page.locator(".tviews [data-page='wait'] .tmark.ask").count()) === 1, null);
  const names = await page.locator(".tviews [data-page]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  check(`${tag}: у каждого значка обзора есть имя`, names.join() === "Ждёт слова,Журнал,Карта проекта,Сессия", names);
  await page.locator(".tviews [data-page='session']").click();
  await page.waitForSelector("[data-session]");
  check(`${tag}: значок открывает обзор и остаётся нажатым`, (await page.locator(".tviews [data-page='session'][aria-pressed='true']").count()) === 1 && (await page.locator(".tviews [aria-pressed='true']").count()) === 1, null);
  // обзор места лежит в списке документов своего места
  await page.goto(`${base}/?mock&still#/docs/bot/at/fight`);
  await page.waitForSelector("[data-at='fight'] [data-view]");
  check(`${tag}: обзор места — в списке документов своего места`, (await page.locator("[data-at='fight'] [data-view^='review-']").count()) === 1, await page.locator("[data-at='fight'] [data-view]").evaluateAll((els) => els.map((e) => e.getAttribute("data-view"))));
  await page.goto(`${base}/?mock&still#/docs/bot/page/session`);
  await page.waitForSelector("[data-session]");
  await page.screenshot({ path: path.join(out, `tree-${tag}.png`) });
  await page.screenshot({ path: path.join(out, `crop-tree-${tag}.jpg`), type: "jpeg", quality: 82, clip: { x: 48, y: 32, width: 208, height: 868 } });
  // слово говорится только на странице, у секции: в списках пульта кнопок слова нет, слова «нет» нет нигде; списка недавно
  // изменённых документов над полем чата нет; длинной секции, что ждёт слова, — замечание «длинно»
  await page.goto(`${base}/?mock&still#/docs/bot/page/wait`);
  await page.waitForSelector("[data-list] .lrow[data-part='about-number']");
  check(`${tag}: в списке «Ждёт слова» кнопок слова нет`, (await page.locator("[data-list] .lrow button, [data-all]").count()) === 0 && (await page.locator("[data-list] .lrow").count()) > 3, await page.locator("[data-list] .lrow button, [data-all]").count());
  const tall = await page.locator("[data-list] .lrow").evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().height)));
  check(`${tag}: строка списка — одна строка, какой бы длинной ни была секция`, tall < 48, tall);
  await crop(page, `crop-wait-${tag}.jpg`, 560);
  await page.locator("[data-list] .lrow[data-part='about-number']").click();
  const doc = page.frameLocator("iframe[name='sb-doc']");
  await doc.locator(".sb-pop [data-word='yes']").waitFor();
  check(`${tag}: строка списка открывает страницу на своей секции; у предложенной — только «Да»`, (await doc.locator(".sb-pop [data-word]").count()) === 1 && (await doc.locator(".sb-pop [data-word='no']").count()) === 0, await doc.locator(".sb-pop [data-word]").evaluateAll((els) => els.map((e) => e.dataset.word)));
  const long = (await page.locator("[data-notes]").getAttribute("title")) ?? "";
  check(`${tag}: длинной секции, что ждёт слова, — замечание «длинно»`, /секция ждёт слова текстом в \d+ знаков/.test(long), long);
  // «Да» применяется сразу: окна изменений над чатом нет, секция уходит из «Ждёт слова», рабочей сессии — весть в чат
  await doc.locator(".sb-pop [data-word='yes']").click();
  await page.locator(".tchat").getByText("[Закреплено]").first().waitFor();
  await page.goto(`${base}/?mock&still#/docs/bot/page/wait`);
  await page.waitForSelector("[data-list] .lrow");
  check(`${tag}: «Да» на странице применено сразу: секция больше не ждёт слова`, (await page.locator("[data-list] .lrow[data-part='about-number']").count()) === 0 && (await page.locator("[data-list] .lrow[data-part='about-tools']").count()) === 1, null);
  check(`${tag}: над полем чата окна изменений нет — справа только чат`, (await page.locator(".tray, .tword, .tnotes").count()) === 0 && (await page.locator(".tchat").getByText("Сдавая работу, назови одно число").count()) > 0, null);
  // комментарий к элементу страницы сразу уходит рабочей сессии
  await page.goto(`${base}/?mock&still#/docs/bot/page/about`);
  const noted = page.frameLocator("iframe[name='sb-doc']");
  await noted.locator("[data-part='about-goal']").waitFor();
  await page.locator(".tphead h2").click();
  await page.keyboard.press("KeyC");
  await noted.locator("[data-part='about-goal']").click();
  await noted.locator(".sb-pop textarea").fill(`поправь формулировку ${tag}`);
  await noted.locator(".sb-pop textarea").press("Enter");
  await page.locator(".tchat").getByText(`поправь формулировку ${tag}`).first().waitFor();
  check(`${tag}: комментарий ушёл рабочей сессии сообщением о своём документе`, (await page.locator(".tchat").getByText("page/about").count()) > 0, null);
  // слова, с которых секция началась, — данные: в выноске секции и в журнале их нет
  await page.goto(`${base}/?mock&still#/docs/bot/page/about`);
  const about = page.frameLocator("iframe[name='sb-doc']");
  await about.locator("[data-part='about-goal']").waitFor();
  await about.locator("[data-part='about-goal']").click();
  await about.locator(".sb-pop [data-word='drop']").waitFor();
  const popLines = (await about.locator(".sb-pop").innerText()).split("\n").map((x) => x.trim()).filter(Boolean);
  check(`${tag}: выноска закреплённой части — её имя и «Снять», больше ничего: ни состояния словом, ни автора с датой, ни цитаты`, popLines.length === 2 && popLines[0] === "Проект — бот, который проходит кампанию игры без человека" && popLines[1] === "Снять", popLines);
  // у нарушенной части выноска называет, что видит проверка
  await page.goto(`${base}/?mock&still#/docs/bot/at/fight`);
  await page.locator(".gist [data-part='move-no-fight']").click();
  const broken = page.frameLocator("iframe[name='sb-doc']");
  await broken.locator(".sb-pop [data-word='drop']").waitFor();
  const badLines = (await broken.locator(".sb-pop").innerText()).split("\n").map((x) => x.trim()).filter(Boolean);
  check(`${tag}: выноска нарушенной части — имя, «нарушено» с фактом проверки и «Снять»`, badLines.length === 3 && badLines[1] === "нарушено: move/map → fight/threat: импорт с 26 ноя." && badLines[2] === "Снять", badLines);
  await page.screenshot({ path: path.join(out, `crop-pop-${tag}.jpg`), type: "jpeg", quality: 84, clip: { x: 256, y: 32, width: 706, height: 420 } });
  await page.goto(`${base}/?mock&still#/docs/bot/page/log`);
  await page.waitForSelector("[data-journal] .jrow");
  check(`${tag}: в строках журнала цитат нет`, (await page.locator("[data-journal] .jrow q").count()) === 0, await page.locator("[data-journal] .jrow q").count());
  // теги рабочей сессии — в ряду значков под полем чата, рядом с кусочками: выбор из словаря устава её проекта
  await page.goto(`${base}/?mock&still#/docs/bot`);
  await page.locator(".tchat [aria-label='Теги']").click();
  await page.locator("input[data-tag='бой']").click();
  await page.waitForSelector(".tchat [aria-label='Теги'][data-tags='бой']", { state: "attached" });
  check(`${tag}: тег, выбранный под полем чата, встал в документ рабочей сессии`, (await page.locator(".tchat [aria-label='Теги']").getAttribute("title")) === "Теги: Бой", await page.locator(".tchat [aria-label='Теги']").getAttribute("title"));
  check(`${tag}: страница без ошибок`, errors.length === 0, errors);
  await page.close();
}
await browser.close();
console.log(`жесты: ${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

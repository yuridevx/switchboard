// Снимки и жесты дизайна «Разбор карточками»: node docs/designs/doc-review/shots.mjs [папка=shots] [адрес=http://localhost:4891]
// Настоящий экран «Документы» на моке флота (из web/: npx vite --port 4891 --strictPort): обзор «Ждёт слова» — разбор: одна
// секция страницы на карточке, слово человека клавишей или кнопкой под ней, полоса плиток — весь разбор в его порядке.
// «Да» закрепляет; «Перерисовать», «Не закреплять» и свои слова — комментарий к секции рабочей сессии: секция уходит к агенту
// и возвращается с новой версией документа. Экран 1280, мышью и клавишами, светлая и тёмная тема: под телефон экран
// «Документы» не раскладывался (слово пользователя 29 нояб.). Каждая проверка может упасть.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4891";
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0;
const check = (name, ok, got) => { total++; if (!ok) { bad++; console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`); } };

for (const theme of ["light", "dark"]) {
  const w = 1280, tag = `${w}-${theme}`;
  const page = await browser.newPage({ viewport: { width: w, height: 660 }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU" });
  // ход мок-сессии идёт настоящими шагами: ждём его сигнал — новую версию документа
  page.setDefaultTimeout(40_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const main = page.locator(".tmain");
  const shot = (name) => main.screenshot({ path: path.join(out, `${name}-${tag}.jpg`), type: "jpeg", quality: 84 });
  const card = page.frameLocator(".dkcard iframe[name='sb-doc']");
  /** Карточка на виду: какая секция и что страница в рамке показала только её. */
  const cur = () => page.locator("[data-deck]").getAttribute("data-deck");
  const tiles = (cls) => page.locator(`.dkstrip .etile${cls}`).count();
  const tileOf = (id) => page.locator(`.dkstrip [data-tile='${id}']`);
  /** Открыть карточку секции плиткой и дождаться её страницы. */
  const open = async (id) => {
    await tileOf(id).click();
    await page.waitForSelector(`[data-deck='${id}']`);
    await card.locator("html.sb-only.sb-at, html:not(.sb-only)").first().waitFor({ state: "attached" });
  };
  const moved = (from) => page.waitForFunction((id) => document.querySelector("[data-deck]")?.getAttribute("data-deck") !== id, from);

  // «Ждёт слова» — разбор: одна карточка, полоса плиток, ряд слов
  await page.goto(`${base}/?mock#/docs/bot/page/wait`);
  await page.waitForSelector("[data-deck]:not([data-deck=''])");
  await page.evaluate(() => document.fonts.ready);
  const all = await tiles("");
  check(`${tag}: плиток столько, сколько секций ждёт слова, и все жёлтые`, all >= 10 && (await tiles(".ask")) === all, { all, ask: await tiles(".ask") });
  check(`${tag}: на виду одна карточка, текущая плитка обведена`, (await page.locator(".dkcard").count()) === 1 && (await tiles(".cur")) === 1, null);
  check(`${tag}: списка строк в обзоре больше нет`, (await page.locator("[data-list] .lrow").count()) === 0, null);
  const order1 = await page.locator(".dkstrip .etile").evaluateAll((els) => els.map((e) => e.getAttribute("data-tile")));
  check(`${tag}: порядок разбора — не порядок мест`, order1.join() !== [...order1].sort().join(), order1.slice(0, 4));

  // секция-текст: страница в рамке показывает только её, высота рамки — по секции
  await open("about-number");
  await card.locator("[data-part='about-number']").waitFor();
  const only = await card.locator("body").evaluate((b) => ({
    parts: [...b.querySelectorAll("[data-part]")].filter((e) => e.offsetParent !== null).map((e) => e.getAttribute("data-part")),
    pins: b.querySelectorAll(".sb-st").length, h: Math.ceil(b.getBoundingClientRect().height),
  }));
  check(`${tag}: в карточке видна одна секция документа из двух, выносок нет`, only.parts.join() === "about-number" && only.pins === 0, only);
  const frameH = await page.locator(".dkframe").evaluate((e) => e.getBoundingClientRect().height);
  check(`${tag}: высота карточки — по секции, без прокрутки внутри`, Math.abs(frameH - only.h) <= 1 && only.h < 400, { frameH, h: only.h });
  check(`${tag}: слова человека — один ряд под карточкой: Да, Перерисовать, Не закреплять, поле, листать`, (await page.locator(".dkbar > button").count()) === 3 && (await page.locator(".dkbar .dkfield").count()) === 1, null);
  await shot("card-text");

  // R — перерисовать: комментарий к секции уходит рабочей сессии, секция — у агента, разбор идёт дальше
  await page.keyboard.press("KeyR");
  await moved("about-number");
  await page.locator(".tchat").getByText("перерисуй визуально").first().waitFor();
  check(`${tag}: «Перерисовать» — одна клавиша: сессии ушло сообщение о секции её документа`, (await page.locator(".tchat").getByText("page/about").count()) > 0 && (await page.locator(".tchat").getByText("«Сдавая работу, назови одно число").count()) > 0, null);
  check(`${tag}: весть о закреплённом экран в чат не шлёт`, (await page.locator(".tchat").getByText("[Закреплено]").count()) === 0, null);
  // сессия перерисовала и положила новую версию — секция вернулась в разбор жёлтой, уже рисунком
  await page.waitForFunction(() => document.querySelector(".dkstrip [data-tile='about-number']")?.classList.contains("ask"));
  await open("about-number");
  await card.locator("[data-part='about-number'] .ppic").waitFor();
  check(`${tag}: после новой версии документа секция снова ждёт слова — рисунком`, (await card.locator("[data-part='about-number'] .ppic div").count()) === 2, null);
  await shot("card-drawn");

  // Enter — «Да»: секция закреплена, карточка сменилась
  const before = await tiles(".ask");
  await page.keyboard.press("Enter");
  await moved("about-number");
  await page.waitForFunction(() => !document.querySelector(".dkstrip [data-tile='about-number']")?.classList.contains("ask"));
  check(`${tag}: «Да» — одна клавиша: ждёт слова на одну секцию меньше`, (await tiles(".ask")) === before - 1, { before, after: await tiles(".ask") });
  // ← — назад: закреплённая карточка показывает «Снять», «Да» у неё нет
  await open("about-number");
  check(`${tag}: у закреплённой карточки вместо «Да» — «Снять»`, (await page.locator(".dkbar [data-word='drop']").count()) === 1 && (await page.locator(".dkbar [data-word='yes']").count()) === 0, null);

  // «Не закреплять» кнопкой: секция уходит к агенту, он делает её рабочей — плитки больше нет
  await open("flask-out");
  await page.locator(".dkbar [data-say='free']").click();
  await moved("flask-out");
  check(`${tag}: «Не закреплять» — секция у агента: плитка синяя`, (await tileOf("flask-out").getAttribute("class"))?.includes("work"), await tileOf("flask-out").getAttribute("class"));
  await tileOf("flask-out").waitFor({ state: "detached" });
  check(`${tag}: сессия сделала секцию рабочей — из разбора она ушла`, (await tileOf("flask-out").count()) === 0, null);

  // свои слова — в поле ряда: Enter отправляет и ведёт дальше
  await open("about-tools");
  check(`${tag}: у длинной секции — замечание службы «длинно»`, (await page.locator(".dkhead .schip.bad").getByText("длинно").count()) === 1, null);
  await page.keyboard.press("Slash");
  await page.keyboard.type(`слишком общо ${tag}`);
  await shot("card-comment");
  await page.keyboard.press("Enter");
  await moved("about-tools");
  await page.locator(".tchat").getByText(`слишком общо ${tag}`).first().waitFor();
  check(`${tag}: свои слова ушли сессии, поле пустое и без фокуса — клавиши снова о карточке`, (await page.locator(".dkfield").inputValue()) === "" && !(await page.locator(".dkfield").evaluate((e) => e === document.activeElement)), null);

  // клавиша, нажатая внутри карточки, доходит до пульта: → — дальше без слова
  const here1 = await cur();
  await card.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ArrowRight");
  await moved(here1);
  check(`${tag}: «дальше» слова не говорит: секция осталась ждать`, (await tileOf(here1).getAttribute("class"))?.includes("ask"), null);

  // документ целиком (запись-образец): карточка — вся его страница
  const whole = await page.locator(".dkstrip .etile.ask[data-tile^='et-']").first().getAttribute("data-tile");
  await open(whole);
  await card.locator("body").waitFor();
  check(`${tag}: документ, который ждёт слова целиком, стоит карточкой во всю страницу`, (await page.locator(".dkcard.whole").count()) === 1 && !(await page.locator(".dkframe").getAttribute("src")).includes("part="), null);
  await shot("card-whole");
  await page.keyboard.press("Enter");
  await moved(whole);
  await page.waitForFunction((id) => !document.querySelector(`.dkstrip [data-tile='${id}']`)?.classList.contains("ask"), whole);
  check(`${tag}: «Да» документу целиком закрепляет его`, !(await tileOf(whole).getAttribute("class")).includes("ask"), null);

  // имя документа в шапке карточки открывает его целиком — с выносками, как раньше
  await open("flask-55");
  await shot("card-pic");
  await page.locator(".dkhead [data-open-doc]").click();
  await page.waitForFunction(() => /\/page\/design-\d+$/.test(location.hash));
  const doc = page.frameLocator("iframe.siteframe[name='sb-doc']");
  await doc.locator(".sb-st").first().waitFor();
  check(`${tag}: документ целиком открыт страницей с выносками, а не одной секцией`, (await doc.locator(".sb-st").count()) >= 1 && (await doc.locator("html.sb-only").count()) === 0, await doc.locator(".sb-st").count());

  check(`${tag}: страница не шире окна`, (await page.evaluate(() => document.documentElement.scrollWidth)) <= w, null);
  check(`${tag}: страница без ошибок`, errors.length === 0, errors);
  await page.close();
}
await browser.close();
console.log(`жесты: ${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

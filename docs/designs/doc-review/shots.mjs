// Снимки и жесты дизайна «Разбор карточками»: node docs/designs/doc-review/shots.mjs [папка=shots] [адрес=http://localhost:4891]
// Настоящий экран «Документы» на моке флота (из web/: npx vite --port 4891 --strictPort): обзор «Ждёт слова» — разбор: одна
// секция страницы на карточке, слово человека клавишей или кнопкой под ней, полоса плиток — весь разбор в его порядке.
// «Да» закрепляет; «Перерисовать», «Не закреплять» и свои слова у элемента секции (клавиша C или долгое нажатие пальцем) —
// комментарий рабочей сессии: секция уходит к агенту и возвращается с новой версией документа.
// Телефон 390 — главное место разбора: пальцем, в светлой и тёмной теме; экран 1280 — мышью и клавишами. Левое меню — пять
// разделов, остальные — из «Настроек». Мок живой: ход его сессии идёт шагами, сценарий ждёт их сигнал. Каждая проверка может упасть.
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

/** Общее для обоих экранов: карточка на виду и её страница в рамке. */
const deckOf = (page) => {
  const card = page.frameLocator(".dkcard iframe[name='sb-doc']");
  const tileOf = (id) => page.locator(`.dkstrip [data-tile='${id}']`);
  return {
    card, tileOf,
    cur: () => page.locator("[data-deck]").getAttribute("data-deck"),
    tiles: (cls) => page.locator(`.dkstrip .etile${cls}`).count(),
    moved: (from) => page.waitForFunction((id) => document.querySelector("[data-deck]")?.getAttribute("data-deck") !== id, from),
    /** Секция стала такой в полосе плиток: ask — ждёт слова, work — у агента. */
    tileIs: (id, cls, on = true) => page.waitForFunction(([i, c, want]) => !!document.querySelector(`.dkstrip [data-tile='${i}']`)?.classList.contains(c) === want, [id, cls, on]),
    ready: async (id) => {
      await page.waitForSelector(`[data-deck='${id}']`);
      await card.locator("html.sb-only.sb-at, html:not(.sb-only)").first().waitFor({ state: "attached" });
    },
  };
};

for (const theme of ["light", "dark"]) {
  /* ===== телефон 390: пальцем ===== */
  {
    const tag = `390-${theme}`;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU" });
    ctx.setDefaultTimeout(40_000);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
    await page.addInitScript((t) => { localStorage.setItem("mantine-color-scheme-value", t); localStorage.setItem("sb2.ui.docs.project", '"bot"'); }, theme);
    const d = deckOf(page), cdp = await ctx.newCDPSession(page);
    const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${tag}.jpg`), type: "jpeg", quality: 84 });
    const open = async (id) => { await d.tileOf(id).tap(); await d.ready(id); };
    /** Долгое нажатие пальцем: палец стоит, пока страница не откроет пузырь, — сигнал, а не время. */
    const hold = async (loc) => {
      const b = await loc.boundingBox(), pt = { x: Math.round(b.x + Math.min(b.width / 2, 120)), y: Math.round(b.y + Math.min(b.height / 2, 16)) };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
      await d.card.locator(".sb-pop textarea").waitFor();
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };

    // раздел «Документы» на телефоне открывается сразу разбором
    await page.goto(`${base}/?mock#/docs`);
    await page.waitForFunction(() => location.hash.endsWith("/docs/bot/page/wait"));
    await page.waitForSelector("[data-deck]:not([data-deck=''])");
    await page.evaluate(() => document.fonts.ready);
    check(`${tag}: «Документы» на телефоне открываются разбором «Ждёт слова»`, (await page.evaluate(() => location.hash)).endsWith("/docs/bot/page/wait"), null);
    check(`${tag}: одна колонка: структуры и рабочей сессии на экране нет`, (await page.locator(".pane.list").count()) === 0 && !(await page.locator(".tchat").isVisible()), null);
    check(`${tag}: в нижней панели телефона — «Документы»`, (await page.locator(".tabbar a").allInnerTexts()).map((x) => x.trim()).join() === "Работа,Документы,Ещё", await page.locator(".tabbar a").allInnerTexts());
    check(`${tag}: кому идут слова, видно в шапке разбора`, await page.locator(".tphead .tsess").isVisible(), null);
    const box = async (sel) => page.locator(sel).boundingBox();
    const yes = await box(".dkbar [data-word='yes']"), redraw = await box(".dkbar [data-say='redraw']"), next = await box(".dkbar [data-go='next']");
    check(`${tag}: «Да» — во всю ширину под большим пальцем, над ним готовые слова и листание`, yes.width >= 340 && yes.height >= 48 && yes.y > redraw.y && redraw.height >= 44 && next.height >= 44, { yes, redraw });
    check(`${tag}: поля комментария внизу нет`, (await page.locator(".dkfield, .dkbar input, .dkbar textarea").count()) === 0, null);
    const strip = await page.locator(".dkstrip").evaluate((e) => ({ h: e.getBoundingClientRect().height, wide: e.scrollWidth > e.clientWidth }));
    check(`${tag}: полоса плиток — одной строкой`, strip.h <= 44, strip);

    // карточка: секция во всю ширину телефона; короткое касание комментария не открывает
    await open("about-tools");
    await d.card.locator("[data-part='about-tools']").waitFor();
    const frame = await box(".dkframe");
    check(`${tag}: карточка — во всю ширину телефона`, frame.width >= 360, frame.width);
    await d.card.locator("[data-part='about-tools'] h3").tap();
    check(`${tag}: короткое касание секции пузыря не открывает`, (await d.card.locator(".sb-pop").count()) === 0, null);
    await shot("phone-card");

    // долгое нажатие на элемент секции — комментарий у него: пузырь под секцией, карточка выросла на него
    await hold(d.card.locator("[data-part='about-tools'] h3"));
    const pop = await d.card.locator(".sb-pop").evaluate((e) => ({ bottom: Math.ceil(e.getBoundingClientRect().bottom), vh: innerHeight, focus: document.activeElement?.tagName }));
    check(`${tag}: пузырь комментария целиком в карточке, курсор в поле`, pop.bottom <= pop.vh && pop.focus === "TEXTAREA", pop);
    await page.keyboard.type(`слишком общо ${tag}`);
    await shot("phone-comment");
    await d.card.locator(".sb-pop .sb-send").tap();
    await d.moved("about-tools");
    await d.tileIs("about-tools", "work");
    check(`${tag}: комментарий отправлен — секция у агента, на виду следующая карточка`, (await d.cur()) !== "about-tools", await d.cur());
    // сессия поправила и положила новую версию — секция снова ждёт слова
    await d.tileIs("about-tools", "ask");
    check(`${tag}: после новой версии документа секция снова ждёт слова`, (await d.tileOf("about-tools").getAttribute("class")).includes("ask"), null);

    // «Перерисовать» касанием: секция возвращается рисунком; «Да» закрепляет
    await open("about-number");
    await page.locator(".dkbar [data-say='redraw']").tap();
    await d.moved("about-number");
    await d.tileIs("about-number", "work");
    await d.tileIs("about-number", "ask");
    await open("about-number");
    await d.card.locator("[data-part='about-number'] .ppic").waitFor();
    const pic = await d.card.locator("[data-part='about-number'] .ppic div").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    check(`${tag}: рисунок секции на телефоне стоит столбцом`, pic.length === 2 && pic[1] > pic[0], pic);
    await shot("phone-drawn");
    const before = await d.tiles(".ask");
    await page.locator(".dkbar [data-word='yes']").tap();
    await d.moved("about-number");
    await d.tileIs("about-number", "ask", false);
    check(`${tag}: «Да» касанием: ждёт слова на одну секцию меньше`, (await d.tiles(".ask")) === before - 1, { before, after: await d.tiles(".ask") });

    // рисунок под колонку пульта (730) на телефоне сжимается целиком: мера для развилки о ширине рисунков
    await open("boss-api");
    await d.card.locator("svg").first().waitFor();
    const fit = await d.card.locator("svg").first().evaluate((e) => ({ px: Math.round(e.getBoundingClientRect().width), box: e.viewBox.baseVal.width, font: parseFloat(getComputedStyle(e.querySelector("text")).fontSize) }));
    if (theme === "light") console.log(`рисунок на телефоне: ${fit.px} px из ${fit.box}, подпись ${fit.font} px видна как ${(fit.font * fit.px / fit.box).toFixed(1)} px`);
    await shot("phone-svg");

    // структура проекта — по кнопке, на весь экран; выбор закрывает её
    await page.locator(".ttoggle.out").tap();
    await page.locator(".pane.list .ttree").waitFor();
    check(`${tag}: структура встаёт на весь экран, разбор под ней скрыт`, !(await page.locator(".tmain").isVisible()) && (await box(".pane.list")).width >= 380, null);
    await shot("phone-menu");
    await page.locator(".pane.list [data-page='log']").tap();
    await page.waitForFunction(() => location.hash.endsWith("/page/log"));
    await page.locator("[data-journal]").waitFor();
    check(`${tag}: выбор в структуре открывает страницу и убирает структуру`, (await page.locator(".pane.list").count()) === 0 && (await page.locator(".tmain").isVisible()), null);

    check(`${tag}: страница не шире телефона`, (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390, await page.evaluate(() => document.documentElement.scrollWidth));
    check(`${tag}: страница без ошибок`, errors.length === 0, errors);
    await ctx.close();
  }

  /* ===== экран 1280: мышью и клавишами ===== */
  const w = 1280, tag = `${w}-${theme}`;
  const page = await browser.newPage({ viewport: { width: w, height: 660 }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU" });
  page.setDefaultTimeout(40_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const main = page.locator(".tmain");
  const shot = (name) => main.screenshot({ path: path.join(out, `${name}-${tag}.jpg`), type: "jpeg", quality: 84 });
  const d = deckOf(page), { card, tileOf, tiles, moved, cur } = d;
  const open = async (id) => { await tileOf(id).click(); await d.ready(id); };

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
  check(`${tag}: слова человека — один ряд под карточкой: Да, Перерисовать, Не закреплять и листание; поля комментария нет`, (await page.locator(".dkbar > button").count()) === 3 && (await page.locator(".dkfield, .dkbar input").count()) === 0, null);
  await shot("card-text");

  // R — перерисовать: комментарий к секции уходит рабочей сессии, секция — у агента, разбор идёт дальше
  await page.keyboard.press("KeyR");
  await moved("about-number");
  await page.locator(".tchat").getByText("перерисуй визуально").first().waitFor();
  check(`${tag}: «Перерисовать» — одна клавиша: сессии ушло сообщение о секции её документа`, (await page.locator(".tchat").getByText("page/about").count()) > 0 && (await page.locator(".tchat").getByText("«Сдавая работу, назови одно число").count()) > 0, null);
  check(`${tag}: весть о закреплённом экран в чат не шлёт`, (await page.locator(".tchat").getByText("[Закреплено]").count()) === 0, null);
  // сессия перерисовала и положила новую версию — секция вернулась в разбор жёлтой, уже рисунком
  await d.tileIs("about-number", "ask");
  await open("about-number");
  await card.locator("[data-part='about-number'] .ppic").waitFor();
  check(`${tag}: после новой версии документа секция снова ждёт слова — рисунком`, (await card.locator("[data-part='about-number'] .ppic div").count()) === 2, null);
  await shot("card-drawn");

  // Enter — «Да»: секция закреплена, карточка сменилась
  const before = await tiles(".ask");
  await page.keyboard.press("Enter");
  await moved("about-number");
  await d.tileIs("about-number", "ask", false);
  check(`${tag}: «Да» — одна клавиша: ждёт слова на одну секцию меньше`, (await tiles(".ask")) === before - 1, { before, after: await tiles(".ask") });
  await open("about-number");
  check(`${tag}: у закреплённой карточки вместо «Да» — «Снять»`, (await page.locator(".dkbar [data-word='drop']").count()) === 1 && (await page.locator(".dkbar [data-word='yes']").count()) === 0, null);

  // «Не закреплять» кнопкой: секция уходит к агенту, он делает её рабочей — плитки больше нет
  await open("flask-out");
  await page.locator(".dkbar [data-say='free']").click();
  await moved("flask-out");
  check(`${tag}: «Не закреплять» — секция у агента: плитка синяя`, (await tileOf("flask-out").getAttribute("class"))?.includes("work"), await tileOf("flask-out").getAttribute("class"));
  await tileOf("flask-out").waitFor({ state: "detached" });
  check(`${tag}: сессия сделала секцию рабочей — из разбора она ушла`, (await tileOf("flask-out").count()) === 0, null);

  // свои слова — у элемента секции: клавиша C, нажатие на элемент, текст, Enter
  await open("about-tools");
  check(`${tag}: у длинной секции — замечание службы «длинно»`, (await page.locator(".dkhead .schip.bad").getByText("длинно").count()) === 1, null);
  await page.keyboard.press("KeyC");
  await card.locator("[data-part='about-tools'] h3").click();
  await card.locator(".sb-pop textarea").waitFor();
  const pop = await card.locator(".sb-pop").evaluate((e) => ({ bottom: Math.ceil(e.getBoundingClientRect().bottom), vh: innerHeight }));
  check(`${tag}: пузырь комментария стоит под секцией и целиком виден в карточке`, pop.bottom <= pop.vh, pop);
  await page.keyboard.type(`слишком общо ${tag}`);
  await shot("card-comment");
  await page.keyboard.press("Enter");
  await moved("about-tools");
  await page.locator(".tchat").getByText(`слишком общо ${tag}`).first().waitFor();
  check(`${tag}: свои слова ушли рабочей сессии, разбор пошёл дальше`, (await cur()) !== "about-tools", await cur());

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
  await d.tileIs(whole, "ask", false);
  check(`${tag}: «Да» документу целиком закрепляет его`, !(await tileOf(whole).getAttribute("class")).includes("ask"), null);

  // имя документа в шапке карточки открывает его целиком — с выносками, как раньше
  await open("flask-55");
  await shot("card-pic");
  await page.locator(".dkhead [data-open-doc]").click();
  await page.waitForFunction(() => /\/page\/design-\d+$/.test(location.hash));
  const doc = page.frameLocator("iframe.siteframe[name='sb-doc']");
  await doc.locator(".sb-st").first().waitFor();
  check(`${tag}: документ целиком открыт страницей с выносками, а не одной секцией`, (await doc.locator(".sb-st").count()) >= 1 && (await doc.locator("html.sb-only").count()) === 0, await doc.locator(".sb-st").count());

  // левое меню: пять разделов по порядку; остальные — из «Настроек»
  const rail = await page.locator(".rail a[aria-label]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  check(`${tag}: в левом меню — Работа, Документы, Флот, Фабрика, Настройки`, rail.join() === "Работа,Документы,Флот,Фабрика,Настройки", rail);
  await page.locator(".rail a[aria-label='Настройки']").click();
  await page.locator(".pagelinks a").first().waitFor();
  const rest = (await page.locator(".pagelinks a").allInnerTexts()).map((x) => x.trim());
  check(`${tag}: остальные разделы — на странице «Настройки»`, rest.join() === "Архив,Расход,Наблюдение", rest);
  await page.screenshot({ path: path.join(out, `settings-${tag}.jpg`), type: "jpeg", quality: 84, clip: { x: 0, y: 0, width: w, height: 300 } });
  await page.locator(".pagelinks a", { hasText: "Архив" }).click();
  await page.waitForFunction(() => location.hash.includes("/archive"));
  check(`${tag}: в «Архиве» в левом меню подсвечены «Настройки»`, (await page.locator(".rail a.active").getAttribute("aria-label")) === "Настройки", await page.locator(".rail a.active").getAttribute("aria-label"));

  check(`${tag}: страница не шире окна`, (await page.evaluate(() => document.documentElement.scrollWidth)) <= w, null);
  check(`${tag}: страница без ошибок`, errors.length === 0, errors);
  await page.close();
}
await browser.close();
console.log(`жесты: ${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

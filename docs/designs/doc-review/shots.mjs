// Снимки и жесты дизайна «Разбор карточками»: node docs/designs/doc-review/shots.mjs [папка=shots] [адрес=http://localhost:4891]
// Настоящий экран «Документы» на моке флота (из web/: npx vite --port 4891 --strictPort): обзор «Ждёт слова» — разбор: одна
// секция страницы на карточке, слово человека клавишей или кнопкой под ней, полоса плиток — весь разбор в его порядке.
// На телефоне разбор — колода: карточку ведут пальцем вбок (вправо «Да», влево «Не закреплять»), под ней круглые кнопки.
// «Да» закрепляет; «Перерисовать», «Не закреплять» и свои слова у элемента секции (клавиша C или долгое нажатие пальцем) —
// комментарий рабочей сессии: секция уходит к агенту и возвращается с новой версией документа.
// Телефон 390 — главное место разбора: пальцем, в светлой и тёмной теме; экран 1280 — мышью и клавишами под левой рукой (A S D F G). Левое меню — пять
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
  const card = page.frameLocator(".dkcard iframe[name='sb-card']");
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
    const row = [await box(".dkbar [data-go='prev']"), await box(".dkbar [data-say='free']"), await box(".dkbar [data-say='redraw']"), await box(".dkbar [data-word='yes']"), await box(".dkbar [data-go='next']")];
    check(`${tag}: под карточкой — пять круглых кнопок в ряд: назад, не закреплять, перерисовать, да, дальше`, row.every((b, i) => b.height >= 44 && Math.abs(b.width - b.height) <= 1 && (i === 0 || b.x > row[i - 1].x)) && row[1].width >= 60 && row[3].width >= 60, row.map((b) => [Math.round(b.x), Math.round(b.width), Math.round(b.height)]));
    const cardBox = await box(".dkcard"), stage = await box(".dkbody");
    check(`${tag}: карточка занимает весь экран разбора, за ней виден край следующей`, cardBox.height >= stage.height - 24 && cardBox.height >= 420 && (await page.locator(".dknext").isVisible()), { card: cardBox.height, stage: stage.height });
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

    /* колода: карточку ведут пальцем вбок */
    /** Палец ведёт от точки вбок на dx; end = false — палец остаётся на экране. */
    const drag = async (pt, dx, end = true) => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
      for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: Math.round(pt.x + (dx * i) / 6), y: pt.y + 1 }] });
      if (end) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    /** Карточка встала так, как ждём: сигнал — её сдвиг (страница говорит пульту о жесте сообщением). */
    const leans = (how) => page.waitForFunction((h) => { const t = document.querySelector(".dkcard")?.style.transform ?? "", x = +(/translateX\((-?[\d.]+)px/.exec(t)?.[1] ?? 0); return h === "none" ? t === "" : h === "right" ? x >= 140 : x <= -140; }, how);
    const leanOf = () => page.locator(".dkcard").evaluate((e) => ({ t: e.style.transform, yes: +getComputedStyle(e.querySelector(".dkstamp.yes")).opacity, free: +getComputedStyle(e.querySelector(".dkstamp.free")).opacity }));
    // палец стоит на странице секции (внутри рамки): короткий увод слова не говорит, карточка возвращается
    await open("flask-55");
    const sec = await d.card.locator("[data-part='flask-55']").boundingBox(), inside = { x: Math.round(sec.x + sec.width / 2), y: Math.round(sec.y + 24) };
    const asks0 = await d.tiles(".ask");
    await drag(inside, 50);
    await leans("none");
    const back = await leanOf();
    check(`${tag}: короткий увод вбок слова не говорит: карточка на месте, секция ждёт`, back.t === "" && (await d.cur()) === "flask-55" && (await d.tiles(".ask")) === asks0 && (await d.card.locator(".sb-pop").count()) === 0, back);
    // ведём вправо и держим: карточка едет под пальцем, проступает печать «Да»
    await drag(inside, 150, false);
    await leans("right");
    const held = await leanOf();
    check(`${tag}: карточку ведут вправо со страницы секции — она едет под пальцем, проступает «Да»`, held.yes === 1 && held.free === 0, held);
    await shot("phone-swipe");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await d.moved("flask-55");
    await d.tileIs("flask-55", "ask", false);
    check(`${tag}: отпустил вправо — «Да»: секция закреплена, на виду следующая карточка`, (await d.tiles(".ask")) === asks0 - 1 && (await d.cur()) !== "flask-55", { before: asks0, after: await d.tiles(".ask") });
    // влево — палец на самой карточке, ниже страницы секции: «Не закреплять»
    await open("stuck-back");
    const pg = await box(".dkpage");
    await drag({ x: Math.round(pg.x + pg.width / 2), y: Math.round(pg.y + pg.height - 40) }, -150, false);
    await leans("left");
    const left = await leanOf();
    check(`${tag}: карточку ведут влево — проступает «Не закреплять»`, left.free === 1 && left.yes === 0, left);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await d.moved("stuck-back");
    await d.tileOf("stuck-back").waitFor({ state: "detached" });
    check(`${tag}: отпустил влево — «Не закреплять»: сессия сделала секцию рабочей, из разбора она ушла`, (await d.tileOf("stuck-back").count()) === 0, null);
    // палец ведёт вверх-вниз — это прокрутка, не слово
    await open("about-tools");
    const tools = await d.card.locator("[data-part='about-tools']").boundingBox(), pt = { x: Math.round(tools.x + 60), y: Math.round(tools.y + 20) };
    // палец ведёт медленно и останавливается перед тем, как уйти с экрана: время шагов названо — иначе браузер счёл бы жест
    // броском прокрутки и съел следующее касание как её остановку
    const t0 = Date.now() / 1000;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt], timestamp: t0 });
    for (const [i, dy] of [30, 70, 120, 120].entries()) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: pt.x + 4, y: pt.y + dy }], timestamp: t0 + 0.2 * (i + 1) + (i === 3 ? 1 : 0) });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: t0 + 2 });
    await leans("none");
    check(`${tag}: палец вверх-вниз карточку вбок не ведёт`, (await leanOf()).t === "" && (await d.cur()) === "about-tools", await leanOf());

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
  const keys = await page.locator(".dkbar > button").evaluateAll((els) => els.map((e) => `${e.getAttribute("aria-label")}:${e.querySelector("kbd")?.textContent ?? ""}`));
  check(`${tag}: под карточкой — пять круглых кнопок, у каждой клавиша под левой рукой: A S D F G`, keys.join() === "Назад:A,Не закреплять:S,Перерисовать:D,Да:F,Дальше:G" && (await page.locator(".dkfield, .dkbar input").count()) === 0, keys);
  const round = await page.locator(".dkbar > button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), getComputedStyle(e).borderRadius]; }));
  check(`${tag}: кнопки круглые, «да» и «не закреплять» — крупнее`, round.every(([w, h, r]) => w === h && r === "50%") && round[1][0] >= 60 && round[3][0] >= 60, round);
  await shot("card-text");

  // D — перерисовать: комментарий к секции уходит рабочей сессии, секция — у агента, разбор идёт дальше
  await page.keyboard.press("KeyD");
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

  // F — «Да»: секция закреплена, карточка сменилась
  const before = await tiles(".ask");
  await page.keyboard.press("KeyF");
  await moved("about-number");
  await d.tileIs("about-number", "ask", false);
  check(`${tag}: «Да» — одна клавиша: ждёт слова на одну секцию меньше`, (await tiles(".ask")) === before - 1, { before, after: await tiles(".ask") });
  // A — назад: к карточке, о которой только что сказано
  const after = await cur();
  await page.keyboard.press("KeyA");
  await moved(after);
  check(`${tag}: A — назад, G — дальше: одна клавиша, слова нет`, (await tiles(".ask")) === before - 1, await cur());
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

  // у оболочки G начинает переход по разделам (G, потом F — «Флот»): в разборе G и F — «дальше» и «да», с экрана они не уводят
  const stay = await cur();
  await page.keyboard.press("KeyG");
  await moved(stay);
  const asksG = await tiles(".ask"), onG = await cur();
  await page.keyboard.press("KeyF");
  await moved(onG);
  await d.tileIs(onG, "ask", false);
  check(`${tag}: «дальше», затем «да» подряд — слово сказано, экран тот же`, (await page.evaluate(() => location.hash)).includes("/docs/bot/page/wait") && (await tiles(".ask")) === asksG - 1, await page.evaluate(() => location.hash));
  // клавиша, нажатая внутри карточки, доходит до пульта: G — дальше без слова
  const here1 = await cur();
  await card.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("KeyG");
  await moved(here1);
  check(`${tag}: «дальше» слова не говорит: секция осталась ждать`, (await tileOf(here1).getAttribute("class"))?.includes("ask"), null);

  // документ целиком (запись-образец): карточка — вся его страница
  const whole = await page.locator(".dkstrip .etile.ask[data-tile^='et-']").first().getAttribute("data-tile");
  await open(whole);
  await card.locator("body").waitFor();
  check(`${tag}: документ, который ждёт слова целиком, стоит карточкой во всю страницу`, (await page.locator(".dkcard.whole").count()) === 1 && !(await page.locator(".dkframe").getAttribute("src")).includes("part="), null);
  await shot("card-whole");
  await page.keyboard.press("KeyF");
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

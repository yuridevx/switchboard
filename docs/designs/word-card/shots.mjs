// Снимки и жесты дизайна «Карточка на слово человека»: node docs/designs/word-card/shots.mjs [папка=shots] [адрес=http://localhost:4897]
// Настоящий экран «Документы» на моке флота (из web/: npx vite --port 4897 --strictPort): обзор «Ждёт слова» — разбор, где
// карточка — документ с его ждущими секциями. Экран 1280 — мышью и клавишами, телефон 390 — пальцем; светлая и тёмная тема.
// Жесты и клавиши разбора — здесь же: сценарий дизайна «Разбор карточками» заменён этим (карточка теперь — документ).
// Каждая проверка может упасть: ждёт сигнал экрана, а не время.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4897";
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0;
const check = (name, ok, got) => { total++; if (!ok) { bad++; console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`); } };

for (const theme of ["light", "dark"]) for (const phone of [false, true]) {
  const tag = `${phone ? 390 : 1280}-${theme}`;
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1, colorScheme: theme, locale: "ru-RU" });
  ctx.setDefaultTimeout(40_000);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => { localStorage.setItem("mantine-color-scheme-value", t); localStorage.setItem("sb2.ui.docs.project", '"bot"'); }, theme);
  const card = page.frameLocator(".dkcard iframe[name='sb-card']");
  const cur = () => page.locator("[data-deck]").getAttribute("data-deck");
  const moved = (from) => page.waitForFunction((id) => { const d = document.querySelector("[data-deck]")?.getAttribute("data-deck"); return d && d !== id; }, from);
  const press = (loc) => (phone ? loc.tap() : loc.click());
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${tag}.jpg`), type: "jpeg", quality: 84 });

  await page.goto(`${base}/?mock#/docs/bot/page/wait`);
  await page.waitForSelector("[data-deck]:not([data-deck=''])");
  await page.evaluate(() => document.fonts.ready);

  // колода: плитка на документ; первой открыта карточка с секциями, что ждут слова
  const tiles = await page.locator(".dkstrip .etile").evaluateAll((xs) => xs.map((x) => x.dataset.tile));
  check(`${tag}: плитки колоды — документы, каждый по разу`, tiles.length > 1 && new Set(tiles).size === tiles.length, tiles);
  // карточка документа с несколькими ждущими секциями: её плитку называет подпись «секций: N»
  const many = page.locator(".dkstrip .etile[aria-label*='секций:']").first();
  check(`${tag}: в колоде есть документ с несколькими ждущими секциями`, (await many.count()) === 1, tiles);
  await press(many);
  const id = await many.getAttribute("data-tile");
  await page.waitForSelector(`.dkcard[data-card='${id}']`);
  const names = (await page.locator(".dkcard").getAttribute("data-parts")).split(" ");
  // страница карточки показывает все названные секции и только их
  for (const n of names) await card.locator(`[data-part='${n}']`).first().waitFor({ state: "visible" });
  const seen = await card.locator("[data-part]").evaluateAll((xs) => [...new Set(xs.filter((x) => !x.closest("#sb-kit") && x.getClientRects().length > 0).map((x) => x.dataset.part))]);
  check(`${tag}: на карточке видны все ждущие секции документа и только они`, names.length > 1 && names.every((n) => seen.includes(n)) && seen.every((n) => names.includes(n)), { names, seen });
  check(`${tag}: сверху карточки — о чём документ`, ((await page.locator(".dkcard [data-about]").innerText()).trim().length) > 10, null);
  const bar = await page.locator(".dkbar button").evaluateAll((xs) => xs.map((x) => x.getAttribute("aria-label")));
  check(`${tag}: под карточкой шесть слов: назад, не закреплять, перерисовать, сказать своё, да, дальше`, bar.join() === "Назад,Не закреплять,Перерисовать,Сказать своё,Да,Дальше", bar);
  check(`${tag}: у «Да» — число секций, которые оно закрепит`, (await page.locator(".dkbar [data-word='yes'] .dkcount").innerText()).trim() === String(names.length), names.length);
  if (phone) {
    const boxes = await page.locator(".dkbar button").evaluateAll((xs) => xs.map((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.height)]; }));
    check(`${tag}: шесть кнопок входят в экран 390, каждая не ниже 44`, boxes.every(([l, r, h]) => l >= 0 && r <= 390 && h >= 44), boxes);
  }
  await shot("card");

  // «Сказать своё», затем нажатие на секцию: окно комментария у неё; комментарий уводит к агенту её одну — карточка остаётся
  await press(page.locator(".dkbar [data-say='own']"));
  const target = card.locator(`[data-part='${names[1]}'] h2, [data-part='${names[1]}'] h3`).first();
  await press(target);
  await card.locator(".sb-pop textarea").waitFor();
  await shot("own");
  await card.locator(".sb-pop textarea").fill("1 из вариантов");
  if (phone) await card.locator(".sb-pop .sb-send").tap(); else await card.locator(".sb-pop textarea").press("Enter");
  await page.waitForFunction((n) => !document.querySelector(".dkbar [data-word='yes'] .dkcount") || document.querySelector(".dkbar [data-word='yes'] .dkcount").textContent.trim() === String(n), names.length - 1);
  check(`${tag}: слово о секции уводит к агенту её одну: карточка та же, «Да» — об остальных`, (await cur()) === id, await cur());

  // «Да»: кнопкой или клавишей на экране, жестом вправо на телефоне — карточка уходит, на виду следующая
  if (phone) {
    const b = await page.locator(".dkhead").boundingBox(), cdp = await ctx.newCDPSession(page), y = Math.round(b.y + b.height / 2);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 80, y }] });
    for (const x of [120, 180, 260]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else await page.keyboard.press("KeyF");
  await moved(id);
  check(`${tag}: «Да» ${phone ? "жестом вправо" : "клавишей F"} — на виду другая карточка`, (await cur()) !== id, await cur());
  await page.waitForFunction((x) => !document.querySelector(`.dkstrip [data-tile='${x}'].ask`), id);
  check(`${tag}: плитка документа больше не ждёт слова`, (await page.locator(`.dkstrip [data-tile='${id}'].ask`).count()) === 0, null);
  await shot("next");

  // дальше — жесты и клавиши разбора на карточке, что на виду (перенесены из сценария «Разбор карточками»: карточка теперь — документ)
  const waitsNow = () => page.locator(".dkstrip .etile.ask").count();
  const gone = (card0) => page.waitForFunction((x) => !document.querySelector(`.dkstrip [data-tile='${x}'].ask`), card0);
  if (phone) {
    const cdp = await ctx.newCDPSession(page);
    /** Палец ведёт от точки вбок на dx; end = false — палец остаётся на экране. */
    const drag = async (pt, dx, end = true) => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
      for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: Math.round(pt.x + (dx * i) / 6), y: pt.y + 1 }] });
      if (end) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    /** Карточка встала так, как ждём: сигнал — её сдвиг. */
    const leans = (how) => page.waitForFunction((h) => { const t = document.querySelector(".dkcard")?.style.transform ?? "", x = +(/translateX\((-?[\d.]+)px/.exec(t)?.[1] ?? 0); return h === "none" ? t === "" : h === "right" ? x >= 140 : x <= -140; }, how);
    const stamps = () => page.locator(".dkcard").evaluate((e) => ({ t: e.style.transform, yes: +getComputedStyle(e.querySelector(".dkstamp.yes")).opacity, free: +getComputedStyle(e.querySelector(".dkstamp.free")).opacity }));
    const head = async () => { const b = await page.locator(".dkhead").boundingBox(); return { x: Math.round(b.x + 60), y: Math.round(b.y + b.height / 2) }; };
    // короткий увод слова не говорит
    let at = await cur(), asks = await waitsNow();
    await drag(await head(), 50);
    await leans("none");
    check(`${tag}: короткий увод вбок слова не говорит: карточка на месте, ничего не закреплено`, (await cur()) === at && (await waitsNow()) === asks, await stamps());
    // ведут вправо и держат: проступает «Да»; отпустили — карточка ушла
    await drag(await head(), 160, false);
    await leans("right");
    const right = await stamps();
    check(`${tag}: карточку ведут вправо — проступает печать «Да»`, right.yes === 1 && right.free === 0, right);
    await shot("swipe");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await moved(at);
    await gone(at);
    check(`${tag}: отпустил вправо — «Да»: документ больше не ждёт, на виду следующая карточка`, (await waitsNow()) === asks - 1 && (await cur()) !== at, { asks, now: await waitsNow() });
    // влево: проступает «Не закреплять»; отпустили — секции ушли автору
    at = await cur();
    await drag(await head(), -160, false);
    await leans("left");
    const left = await stamps();
    check(`${tag}: карточку ведут влево — проступает печать «Не закреплять»`, left.free === 1 && left.yes === 0, left);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await moved(at);
    await gone(at);
    check(`${tag}: отпустил влево — «Не закреплять»: секции карточки ушли автору, на виду следующая`, (await cur()) !== at, await cur());
    // палец ведёт вверх-вниз — это прокрутка, не слово
    at = await cur();
    const pg = await page.locator(".dkpage").boundingBox(), pt = { x: Math.round(pg.x + 60), y: Math.round(pg.y + 40) }, t0 = Date.now() / 1000;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt], timestamp: t0 });
    for (const [i, dy] of [30, 70, 120, 120].entries()) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: pt.x + 4, y: pt.y + dy }], timestamp: t0 + 0.2 * (i + 1) + (i === 3 ? 1 : 0) });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: t0 + 2 });
    await leans("none");
    check(`${tag}: палец вверх-вниз карточку вбок не ведёт`, (await stamps()).t === "" && (await cur()) === at, await stamps());
    check(`${tag}: страница не шире телефона`, (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390, null);
  } else {
    // клавиши под левой рукой: G — дальше, A — назад, без слова; D — готовый комментарий, секции карточки уходят автору
    const keys = await page.locator(".dkbar > button").evaluateAll((xs) => xs.map((x) => x.querySelector("kbd")?.textContent ?? ""));
    check(`${tag}: у кнопок — клавиши A S D C F G`, keys.join("") === "ASDCFG", keys);
    const at = await cur(), asks = await waitsNow(), order = await page.locator(".dkstrip .etile").evaluateAll((xs) => xs.map((x) => x.dataset.tile)), i = order.indexOf(at);
    await page.keyboard.press("KeyG");
    await moved(at);
    check(`${tag}: G — к следующей карточке колоды, слова нет`, (await cur()) === order[i + 1] && (await waitsNow()) === asks, await cur());
    await page.keyboard.press("KeyA");
    await page.waitForFunction((x) => document.querySelector("[data-deck]")?.getAttribute("data-deck") === x, at);
    check(`${tag}: A — назад, слова нет`, (await cur()) === at && (await waitsNow()) === asks, await cur());
    await page.keyboard.press("KeyD");
    await gone(at);
    check(`${tag}: D — «перерисовать»: секции карточки у автора, документ не ждёт`, (await page.locator(`.dkstrip [data-tile='${at}'].ask`).count()) === 0, null);
  }
  check(`${tag}: ошибок страницы нет`, errors.length === 0, errors);
  await ctx.close();
}
await browser.close();
console.log(`${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

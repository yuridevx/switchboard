// Экран «Документы» с записью памяти проекта из git — на настоящем коде и моке флота: 4 снимка (1280 и 390, светлая и тёмная тема)
// и сценарий жестов мышью и пальцем. Мышь, 1280: открыть запись в структуре, нажать узел рисунка — пояснение над ним, «Да» секции
// в её выноске — секция закреплена без ручного обновления. Палец, 390: открыть запись, коснуться узла — пояснение над ним; разбор:
// «Да» под карточкой закрепляет все ждущие секции записи. node shots/docs-record.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(web, "..", "docs", "ux", "shots");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4823);
const dist = process.env.SHOTS_DIST ?? "dist";
await build({ root: web, logLevel: "error", build: { outDir: dist } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const base = `http://localhost:${port}/?still`;
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const problems = [], gestures = { mouse: 0, touch: 0 };
let shots = 0;
const check = (ok, what) => { if (!ok) problems.push(what); };

/** Страница записи в рамке экрана и состояние выноски её секции. */
const doc = (p) => p.frameLocator('iframe[name="sb-doc"]');
const stateOf = (f, part) => f.locator(`section[data-part="${part}"]`).getAttribute("data-part-state");
/** Пояснение стоит над узлом: его низ не ниже верха узла. */
const tipAbove = async (f, node) => {
  const tip = f.locator(".sb-pop.sb-tip");
  await tip.waitFor({ timeout: 3000 });
  const [a, b] = [await tip.boundingBox(), await node.boundingBox()];
  return !!a && !!b && a.y + a.height <= b.y + 2;
};

for (const [w, h, size] of [[1280, 800, "wide"], [390, 844, "narrow"]]) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", ...(size === "narrow" ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    const page = await ctx.newPage();
    const tag = `${w} ${scheme}`;
    page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|fonts\.g/.test(m.text()) && problems.push(`${tag}: console: ${m.text().slice(0, 200)}`));
    try {
      if (size === "wide") {
        await page.goto(`${base}#/docs/sb/at`);
        // мышь 1: запись из git стоит в структуре рядом с документами — открыть её
        await page.locator('nav.ttree [data-page="d-memory"]').click(); gestures.mouse++;
        const f = doc(page);
        await f.locator('section[data-part="word-is-commit"]').waitFor();
        check((await stateOf(f, "word-is-commit")) === "ask", `${tag}: секция записи не ждёт слова`);
        await page.waitForTimeout(600);
        await page.screenshot({ path: path.join(out, `docs-record.${w}.${scheme}.png`) }); shots++;
        if (scheme === "light") {
          // мышь 2: узел рисунка — пояснение над ним
          const node = f.locator('section[data-part="word-is-commit"] [data-tip]').nth(1);
          await node.click(); gestures.mouse++;
          check(await tipAbove(f, node), `${tag}: пояснение не над узлом`);
          await page.keyboard.press("Escape");
          // мышь 3 и 4: выноска секции и «Да» в её пузыре — секция закреплена, страница перечитана сама
          await f.locator('.sb-st[data-for="word-is-commit"]').click(); gestures.mouse++;
          await f.locator('.sb-pop button[data-word="yes"]').click(); gestures.mouse++;
          await f.locator('section[data-part="word-is-commit"][data-part-state="ok"]').waitFor({ timeout: 5000 }).catch(() => problems.push(`${tag}: после «Да» секция на странице не стала закреплённой`));
          // мышь 5: «Да на все» в шапке нет (ждёт одна секция) — замок записи виден в структуре; журнал называет человека
          await page.getByRole("tab", { name: "Связи и журнал" }).click(); gestures.mouse++;
          await page.locator('.jrow[data-what="yes"] .jwho', { hasText: "~yuri@example.com" }).first().waitFor({ timeout: 3000 }).catch(() => problems.push(`${tag}: в журнале записи нет слова человека`));
        }
      } else {
        await page.goto(`${base}#/docs/sb/page/d-memory`);
        const f = doc(page);
        await f.locator('section[data-part="word-is-commit"]').waitFor();
        await page.waitForTimeout(600);
        await page.screenshot({ path: path.join(out, `docs-record.${w}.${scheme}.png`) }); shots++;
        if (scheme === "light") {
          // палец 1: узел рисунка — пояснение над ним
          const node = f.locator('section[data-part="word-is-commit"] [data-tip]').nth(1);
          await node.scrollIntoViewIfNeeded();
          await node.tap(); gestures.touch++;
          check(await tipAbove(f, node), `${tag}: пояснение не над узлом`);
          // палец 2: значок «Ждёт слова» в структуре — разбор карточками
          await page.goto(`${base}#/docs/sb/page/wait`);
          const tile = page.locator('.dkstrip [data-tile="d-memory"]');
          await tile.waitFor();
          await tile.tap(); gestures.touch++;
          const card = page.frameLocator('iframe[name="sb-card"]');
          await card.locator('section[data-part="word-is-commit"]').waitFor();
          check((await page.locator(".dkcount").textContent()) === "2", `${tag}: на карточке записи не две ждущие секции`);
          // палец 3: узел рисунка на карточке — пояснение над ним
          const cnode = card.locator('section[data-part="word-is-commit"] [data-tip]').first();
          await cnode.tap(); gestures.touch++;
          check(await tipAbove(card, cnode), `${tag}: карточка: пояснение не над узлом`);
          // палец 4: «Да» под карточкой — все ждущие секции записи закреплены, карточка ушла из разбора
          await page.locator('.dkbar [data-word="yes"]').tap(); gestures.touch++;
          await tile.waitFor({ state: "detached", timeout: 5000 }).catch(() => problems.push(`${tag}: после «Да» карточка записи осталась в разборе`));
          const left = await page.evaluate(async () => (await window.__mock.transport.call({ id: "g1", type: "memory.project.book", project: "sb" })).result.parts.filter((p) => p.doc === "d-memory" && p.state === "ask").length);
          check(left === 0, `${tag}: после «Да» карточки у записи ждут слова ${left} секций`);
        }
      }
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 0) problems.push(`${tag}: горизонтальная прокрутка ${over}px`);
    } catch (e) {
      problems.push(`${tag}: ${String(e.message).split("\n")[0]}`);
    }
    await ctx.close();
  }
}
// реестр памяти отказал (нет машины на связи): документы службы открыты как прежде, отказ — вверху структуры словами и с «Повторить»
for (const [w, h, size] of [[1280, 800, "wide"], [390, 844, "narrow"]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: "light", locale: "ru-RU", ...(size === "narrow" ? { hasTouch: true, isMobile: true } : {}) });
  await ctx.addInitScript(() => localStorage.setItem("mantine-color-scheme-value", "light"));
  const page = await ctx.newPage();
  const tag = `${w} отказ памяти`;
  page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
  try {
    await page.goto(`http://localhost:${port}/?still&nomemory#/docs/sb/page/charter`);
    await page.locator('iframe[name="sb-doc"]').waitFor();
    if (size === "narrow") await page.getByRole("button", { name: "Показать структуру" }).tap();
    const failed = page.locator("[data-memory-failed]");
    await failed.waitFor({ timeout: 5000 });
    check((await failed.textContent()).includes("нет машины на связи"), `${tag}: отказ не назван словами`);
    check(await failed.getByRole("button", { name: "Повторить" }).isVisible(), `${tag}: нет «Повторить»`);
    check(await page.locator('nav.ttree [data-page="charter"]').isVisible(), `${tag}: документы не видны`);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `docs-memory-refused.${w}.light.png`) }); shots++;
  } catch (e) {
    problems.push(`${tag}: ${String(e.message).split("\n")[0]}`);
  }
  await ctx.close();
}
await browser.close();
await new Promise((r) => server.httpServer.close(r));
console.log(JSON.stringify({ shots, gestures, problems }, null, 1));
process.exit(problems.length ? 1 : 0);

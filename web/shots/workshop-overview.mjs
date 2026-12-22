// Вкладка «Обзор» мастерской — на настоящем коде и моке флота: 4 снимка (1280 и 390, светлая и тёмная) и жесты мышью и пальцем:
// стена называет, чего ждёт её тикет и кто его ведёт; нажатие на стену открывает тикет, на стопку — «Доски». node shots/workshop-overview.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(web, "..", "docs", "ux", "shots");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4827);
const dist = process.env.SHOTS_DIST ?? "dist";
await build({ root: web, logLevel: "error", build: { outDir: dist } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const base = `http://localhost:${port}/?still`;
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const problems = [], gestures = { mouse: 0, touch: 0 };
let shots = 0;
const check = (ok, what) => { if (!ok) problems.push(what); };

for (const [w, h, size] of [[1280, 800, "wide"], [390, 844, "narrow"]]) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", ...(size === "narrow" ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    const page = await ctx.newPage();
    const tag = `${w} ${scheme}`;
    page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|fonts\.g/.test(m.text()) && problems.push(`${tag}: console: ${m.text().slice(0, 200)}`));
    try {
      await page.goto(`${base}#/workshop/arena`);
      const over = page.locator(".wover");
      await over.locator('[data-wall="crowd-deaths"]').waitFor();
      check((await page.locator('[role="tab"][aria-selected="true"]').textContent()) === "Обзор", `${tag}: вкладка по умолчанию — не «Обзор»`);
      const blocks = await over.locator("[data-over]").evaluateAll((xs) => xs.map((x) => x.getAttribute("data-over")).join(" "));
      check(blocks === "human main walls piles", `${tag}: блоки обзора — ${blocks}`);
      const wall = over.locator('[data-wall="crowd-deaths"]');
      check(/^ждёт меру «смертей в час после правки»/.test(await wall.locator("[data-pile]").textContent()), `${tag}: стена не называет, чего ждёт`);
      check((await wall.locator("[data-round]").textContent()) === "круг 2", `${tag}: стена не называет круг`);
      check(/^crowd-owner: /.test(await wall.locator("[data-says]").textContent()), `${tag}: стена не называет держателя и его фразу`);
      const counts = await over.locator(".wpiles a[data-pile]").evaluateAll((xs) => xs.map((x) => x.textContent).join(" · "));
      check(counts === "2можно брать · 1в работе · 3ждёт", `${tag}: стопки обзора — ${counts}`);
      // строки стен не вылезают за свой блок, страница не прокручивается вбок
      check(await over.locator("[data-wall]").evaluateAll((xs) => xs.every((x) => x.scrollWidth <= x.clientWidth + 1)), `${tag}: строка стены шире своего места`);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${tag}: страница прокручивается вбок`);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(out, `workshop-overview.${w}.${scheme}.png`), fullPage: true }); shots++;
      // нажатие на стену открывает её тикет; назад — обзор на месте; нажатие на стопку открывает «Доски»
      if (size === "wide") { await wall.click(); gestures.mouse++; } else { await wall.tap(); gestures.touch++; }
      await page.locator(".wticket").waitFor({ timeout: 4000 });
      check(page.url().endsWith("/workshop/arena/t/arena-w60"), `${tag}: нажатие на стену не открыло её тикет`);
      await page.goBack();
      const pile = over.locator(".wpiles a[data-pile=\"wait\"]");
      await pile.waitFor({ timeout: 4000 });
      if (size === "wide") { await pile.click(); gestures.mouse++; } else { await pile.tap(); gestures.touch++; }
      await page.locator('[data-board="problems"]').waitFor({ timeout: 4000 });
      check(page.url().endsWith("/workshop/arena/boards"), `${tag}: нажатие на стопку не открыло «Доски»`);
    } catch (e) {
      problems.push(`${tag}: ${e.message.split("\n")[0]}`);
    }
    await ctx.close();
  }
}
await browser.close();
await new Promise((r) => server.httpServer.close(r));
console.log(`снимков ${shots} · жестов мышью ${gestures.mouse} · пальцем ${gestures.touch} · замечаний ${problems.length}`);
for (const p of problems) console.log("  " + p);
process.exit(problems.length ? 1 : 0);

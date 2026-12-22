// Вкладка «Книга» мастерской с главным числом проекта — на настоящем коде и моке флота: 4 снимка (1280 и 390, светлая и тёмная)
// и жесты мышью и пальцем: на вкладку — нажатием, главное число стоит первой строкой. node shots/workshop-book.mjs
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
      const tab = page.getByRole("tab", { name: "Книга", exact: true });
      await tab.waitFor();
      if (size === "wide") { await tab.click(); gestures.mouse++; } else { await tab.tap(); gestures.touch++; }
      await page.locator('.wlist [data-number]').first().waitFor();
      const rows = await page.locator('.wlist [data-number]').evaluateAll((rs) => rs.map((r) => [r.getAttribute("data-number"), r.hasAttribute("data-main")]));
      check(rows[0][0] === "idle-share" && rows[0][1], `${tag}: главное число не первой строкой — ${rows[0][0]}`);
      check(rows.filter((r) => r[1]).length === 1, `${tag}: главных чисел не одно`);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${tag}: страница прокручивается вбок`);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(out, `workshop-book-main.${w}.${scheme}.png`) }); shots++;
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

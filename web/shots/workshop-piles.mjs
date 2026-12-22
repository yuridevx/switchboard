// Экран досок мастерской с тремя стопками — на настоящем коде и моке флота: 4 снимка (1280 и 390, светлая и тёмная)
// и жесты мышью и пальцем: ждущий свободный тикет называет, чего ждёт, нажатие открывает его страницу. node shots/workshop-piles.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(web, "..", "docs", "ux", "shots");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4826);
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
      await page.goto(`${base}#/workshop/arena/boards`);
      const board = page.locator('[data-board="problems"]');
      await board.locator('[data-pile="wait"] [data-ticket]').first().waitFor();
      const piles = await board.locator(".wtiles").evaluateAll((gs) => gs.map((g) => `${g.getAttribute("aria-label")} ${g.querySelectorAll("[data-ticket]").length}`));
      check(piles.join(" · ") === "можно брать 1 · в работе 1 · ждёт 2", `${tag}: стопки доски — ${piles.join(" · ")}`);
      check((await board.locator("[data-piles]").textContent()) === piles.join(" · "), `${tag}: счёт в шапке доски расходится со стопками`);
      const free = board.locator('[data-ticket="arena-w59"]');
      check(/^ждёт: arena-w57 и ещё 1 · /.test(await free.locator("[data-waits]").textContent()), `${tag}: свободный ждущий не называет ожидание`);
      // строка ожидания не вылезает за плашку
      check(await free.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${tag}: плашка ждущего шире своего места`);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${tag}: страница прокручивается вбок`);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(out, `workshop-piles.${w}.${scheme}.png`) }); shots++;
      // нажатие на ждущий тикет открывает его страницу; назад — доски на месте
      if (size === "wide") { await free.click(); gestures.mouse++; } else { await free.tap(); gestures.touch++; }
      await page.locator(".wticket").waitFor({ timeout: 4000 });
      check(page.url().endsWith("/workshop/arena/t/arena-w59"), `${tag}: нажатие не открыло страницу тикета`);
      await page.goBack();
      await board.locator('.wtiles[data-pile="wait"]').waitFor({ timeout: 4000 });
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

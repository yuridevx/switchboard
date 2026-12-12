// Модель и усилие субагента в ленте и в блоке «идут» — на настоящем коде и моке флота: 4 снимка (1280 и 390, светлая и тёмная)
// и жесты мышью и пальцем: раскрыть идущего субагента в блоке «идут». Усилие стоит ступеньками только у вызова, где сессия его
// назвала; у третьего субагента его нет. node shots/agent-model.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(web, "..", "docs", "ux", "shots");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4828);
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
      await page.goto(`${base}#/work/audit@server`);
      const runs = page.locator(".run-row");
      await runs.first().waitFor();
      // блок «идут»: модель у ответивших субагентов, усилие — у двух из трёх, где сессия его назвала
      const agents = page.locator('.run-row:has(.toolchip:not(:text-is("команда")))');
      // третий субагент ещё не ответил: модели у него нет — её называет только ответ
      check((await agents.locator(".modelmark").count()) === 2, `${tag}: модель в блоке «идут» не у двух ответивших субагентов`);
      check((await page.locator(".run-row .effortmark").count()) === 2, `${tag}: усилие в блоке «идут» не у двух субагентов`);
      check((await page.locator('.run-row[data-run="t-ag1"] .effortmark rect.on').count()) === 3, `${tag}: у первого субагента усилие не «высокое» (3 ступеньки)`);
      check((await page.locator('.run-row[data-run="t-ag3"] .effortmark').count()) === 0, `${tag}: у субагента без названного усилия стоят ступеньки`);
      // строка субагента в ленте несёт то же
      check((await page.locator(".feed .tool .effortmark").count()) === 2, `${tag}: усилие в ленте не у двух вызовов`);
      // значки помещаются: ни один не выходит за правый край строки
      const fits = await page.locator(".run-row .effortmark").evaluateAll((els) => els.every((e) => e.getBoundingClientRect().right <= e.closest(".run-row").getBoundingClientRect().right && e.getBoundingClientRect().width > 0));
      check(fits, `${tag}: ступеньки усилия не помещаются в строку`);
      // описание работы видно: на телефоне модель и усилие стоят второй строкой и его не вытесняют
      const desc = await page.locator('.run-row[data-run="t-ag1"] .run-main > .trunc').first().evaluate((e) => e.getBoundingClientRect().width);
      check(desc >= 100, `${tag}: описанию работы осталось ${Math.round(desc)} точек`);
      // жест: раскрыть идущего субагента — его шаги под строкой
      const first = page.locator('.run-row[data-run="t-ag1"] .run-main');
      if (size === "wide") { await first.click(); gestures.mouse++; } else { await first.tap(); gestures.touch++; }
      await page.locator(".run-steps").first().waitFor({ timeout: 4000 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(out, `agent-model.${w}.${scheme}.png`) }); shots++;
    } catch (e) {
      problems.push(`${tag}: ${e.message.split("\n")[0]}`);
    }
    await ctx.close();
  }
}
await browser.close();
await new Promise((r) => server.httpServer.close(r));
console.log(`снимков ${shots} · жестов мышью ${gestures.mouse} · пальцем ${gestures.touch} · замечаний ${problems.length}`);
for (const p of problems) console.log("  ✗ " + p);
process.exit(problems.length ? 1 : 0);

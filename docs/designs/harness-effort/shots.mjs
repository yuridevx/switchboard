// «Усилие у каждого харнеса» — на настоящем коде страницы и моке флота: 1280 мышью и 390 пальцем, светлая и тёмная тема.
// Уровни «Усилия» — из каталога модели: Claude 5, Codex 6, линия Antigravity 4. Два жеста в каждом виде — 8 из 8:
// выбор уровня линии Antigravity меняет модель сессии; выбор другой линии в списке моделей держит тот же уровень. Линия — одна строка списка.
// node docs/designs/harness-effort/shots.mjs; SHOTS_DIST — свой каталог сборки, SHOTS_PORT — свой порт.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..", "..", "..", "web");
const out = path.join(here, "shots");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4831);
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
    page.setDefaultTimeout(9000);
    const tag = `${w} ${scheme}`;
    const press = async (l) => { if (size === "wide") { await l.click(); gestures.mouse++; } else { await l.tap(); gestures.touch++; } };
    const open = (l) => (size === "wide" ? l.click() : l.tap());
    page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|fonts\.g|iframe/i.test(m.text()) && problems.push(`${tag}: console: ${m.text().slice(0, 200)}`));
    const effort = () => page.locator('button.docval[aria-label="Усилие"]');
    const items = page.locator(".mantine-Menu-dropdown [role=menuitem]");
    const levels = async (c) => {
      await page.goto(`${base}#/work/${c}`);
      await open(effort());
      await items.first().waitFor();
      await page.waitForTimeout(250);
      return items.allTextContents();
    };
    try {
      // уровни — из каталога модели сессии: у Claude и Codex свои
      for (const [c, want] of [["lead@laptop", 5], ["coders-3@server", 6]]) {
        const got = await levels(c);
        check(got.length === want, `${tag}: у ${c} уровней ${got.length}, ждали ${want}`);
        await page.keyboard.press("Escape");
      }
      // линия Antigravity: уровни — модели линии; выбор уровня меняет модель
      const got = await levels("shots-diff@laptop");
      check(got.join(",") === "низкое,среднее,высокое,очень высокое", `${tag}: уровни линии: ${got.join(", ")}`);
      await page.screenshot({ path: path.join(out, `effort.${w}.${scheme}.png`) }); shots++;
      await press(items.filter({ hasText: /^низкое$/ }));
      await page.waitForFunction(() => document.querySelector('button.docval[aria-label="Усилие"]')?.title === "Усилие: низкое", null, { timeout: 5000 }).catch(() => {});
      check((await effort().getAttribute("title")) === "Усилие: низкое", `${tag}: уровень линии не сменился`);
      // список моделей: линия — одна строка; другая линия держит уровень
      await open(page.locator('button.docval[aria-label="Модель"]'));
      const list = page.getByRole("listbox", { name: "Модели" });
      await list.waitFor();
      await page.getByLabel("Найти модель").fill("gemini");
      await page.waitForTimeout(300);
      check((await list.locator(".mp-row", { hasText: "Gemini 4 Neon" }).count()) === 1, `${tag}: Gemini 4 Neon не одной строкой`);
      await page.screenshot({ path: path.join(out, `picker.${w}.${scheme}.png`) }); shots++;
      await press(list.locator(".mp-row", { hasText: "Gemini 4 Hydrogen" }).locator(".mp-pick"));
      await page.waitForFunction(() => /Hydrogen/.test(document.querySelector('button.docval[aria-label="Модель"]')?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
      check(/Hydrogen/.test(await page.locator('button.docval[aria-label="Модель"]').innerText()), `${tag}: линия не сменилась`);
      check((await effort().getAttribute("title")) === "Усилие: низкое", `${tag}: смена линии не удержала уровень: ${await effort().getAttribute("title")}`);
    } catch (e) { problems.push(`${tag}: ${e.message.split("\n")[0]}`); }
    await ctx.close();
  }
}
await browser.close();
await new Promise((done) => server.httpServer.close(done));
const all = gestures.mouse + gestures.touch;
console.log(`снимков ${shots} из 8; жестов ${all} из 8 (мышью ${gestures.mouse}, пальцем ${gestures.touch})`);
for (const p of problems) console.log(`✗ ${p}`);
process.exit(problems.length || shots !== 8 || all !== 8 ? 1 : 0);

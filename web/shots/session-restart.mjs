// Кнопка «Перезапустить» на экране сессии — на настоящем коде и моке флота: 4 снимка (1280 и 390, светлая и тёмная) и жесты:
// мышью на 1280 и пальцем на 390 нажать кнопку у сессии посреди хода — у кнопки встаёт знак ожидания, сессия работает дальше:
// это просьба, а не остановка и запуск. node shots/session-restart.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(web, "..", "docs", "ux", "shots");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4825);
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
      await page.goto(`${base}#/work/site@laptop`);
      const button = page.getByRole("button", { name: "Перезапустить сессию" }).first();
      await button.waitFor();
      check((await button.locator(".after-turn").count()) === 0, `${tag}: знак стоит до просьбы`);
      // просьба о перезапуске посреди хода: сессия работает дальше, у кнопки знак ожидания
      if (size === "wide") { await button.click(); gestures.mouse++; } else { await button.tap(); gestures.touch++; }
      await button.locator(".after-turn").waitFor({ timeout: 4000 });
      check((await page.getByRole("button", { name: "Остановить сессию" }).count()) > 0, `${tag}: сессия после просьбы не работает`);
      // сообщение «Перезапуск попросили» ушло: на узком экране оно закрывает ряд кнопок
      await page.locator(".mantine-Notification-root").first().waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(out, `session-restart.${w}.${scheme}.png`) }); shots++;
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

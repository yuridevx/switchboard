// Экран сессии со знаком «с новым процессом» — на настоящем коде и моке флота: 4 снимка (1280 и 390, светлая и тёмная)
// и сценарий жестов мышью и пальцем на обоих размерах: открыть инспектор, сменить папку сессии — знак встаёт у поля
// «Папка» из строки сессии, в «Обзоре» и у кнопки перезапуска, сессия остаётся свободной: перезапуска нет. node shots/session-waits.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(here, "out");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4824);
const dist = process.env.SHOTS_DIST ?? "dist";
await build({ root: web, logLevel: "error", build: { outDir: dist } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const base = `http://localhost:${port}/?still`;
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const problems = [], gestures = { mouse: 0, touch: 0 };
let shots = 0;
const check = (ok, what) => { if (!ok) problems.push(what); };
const SIGN = "с новым процессом";

for (const [w, h, size] of [[1280, 800, "wide"], [390, 844, "narrow"]]) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", ...(size === "narrow" ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    const page = await ctx.newPage();
    const tag = `${w} ${scheme}`;
    page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|fonts\.g/.test(m.text()) && problems.push(`${tag}: console: ${m.text().slice(0, 200)}`));
    try {
      await page.goto(`${base}#/work/docs@laptop`);
      const insp = page.getByRole("button", { name: "Инспектор" }).first();
      await insp.waitFor();
      if (size === "wide") { await insp.click(); gestures.mouse++; } else { await insp.tap(); gestures.touch++; }
      const dir = page.getByRole("textbox", { name: /^Папка/ });
      await dir.waitFor();
      check((await page.getByText(SIGN, { exact: true }).count()) === 0, `${tag}: знак стоит до правки`);
      // правка папки: поле, новое значение, Enter — знак встаёт у поля, сессия работает дальше
      if (size === "wide") { await dir.click(); gestures.mouse++; } else { await dir.tap(); gestures.touch++; }
      await dir.fill("~/projects/docs-next");
      await dir.press("Enter");
      await page.getByText(SIGN, { exact: true }).first().waitFor({ timeout: 4000 });
      check((await page.getByText(SIGN, { exact: true }).count()) === 1, `${tag}: знак не один`);
      // «Обзор» называет, что встанет с новым процессом
      check((await page.locator("dt", { hasText: "С новым процессом" }).locator("+ dd").textContent()) === "папка", `${tag}: в «Обзоре» не названо, что встанет`);
      check((await page.getByRole("textbox", { name: /^Папка/ }).inputValue()) === "~/projects/docs-next", `${tag}: папка в поле не новая`);
      // сессия не перезапущена: в шапке она по-прежнему свободна
      check((await page.getByText("docs@laptop · свободна").count()) > 0, `${tag}: сессия не «свободна» после правки`);
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(out, `session-waits.${w}.${scheme}.png`) }); shots++;
      // на телефоне «Обзор» закрывает разговор: кнопка — под ним
      if (size === "narrow") { await page.getByRole("button", { name: "Назад" }).last().tap(); gestures.touch++; }
      const again = page.getByRole("button", { name: "Перезапустить сессию" });
      await again.waitFor();
      check((await again.locator(".after-turn").count()) === 1, `${tag}: у кнопки перезапуска знака нет`);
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

// Меню «/» — на настоящем коде и моке флота: снимки 1280 и 390, светлая и тёмная, у сессии Claude и у сессии GPT; жесты — выбрать скил мышью и
// пальцем у обеих: в поле встаёт «/имя » и меню закрыто. Меню не выходит за экран, отказов чтения нет. node shots/session-slash.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(here, "out");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4834);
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
    const touch = size === "narrow";
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    for (const [who, callsign] of [["claude", "docs@laptop"], ["gpt", "coders-3@server"]]) {
      const page = await ctx.newPage(), tag = `${w} ${scheme} ${who}`;
      page.setDefaultTimeout(8000);
      page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
      try {
        await page.goto(`${base}#/work/${callsign}`);
        const box = page.getByLabel("Сообщение сессии"), menu = page.getByRole("listbox", { name: "Меню «/»" });
        await box.fill("/");
        await menu.getByText("/acceptance").waitFor();
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(out, `slash-${who}.${w}.${scheme}.png`) }); shots++;
        const at = await menu.boundingBox();
        check(at.y >= 0 && at.x >= 0 && at.x + at.width <= w, `${tag}: меню вышло за экран: ${JSON.stringify(at)}`);
        check((await page.locator(".banner.bad", { hasText: "session.call" }).count()) === 0, `${tag}: отказ чтения команд на экране`);
        // стрелка вниз за край окна списка: выбранная строка видна
        for (let i = 0; i < 12; i++) await box.press("ArrowDown");
        const sel = await menu.locator('[aria-selected="true"]').boundingBox();
        check(sel.y >= at.y && sel.y + sel.height <= at.y + at.height + 1, `${tag}: выбранная строка не видна`);
        await box.fill("/own");
        const pick = menu.getByRole("option", { name: /^\/owner-word/ });
        if (touch) { await pick.tap(); gestures.touch++; } else { await pick.click(); gestures.mouse++; }
        check((await box.inputValue()) === "/owner-word ", `${tag}: в поле ${await box.inputValue()}`);
        check((await menu.count()) === 0, `${tag}: меню не закрылось`);
      } catch (e) {
        problems.push(`${tag}: ${e.message.split("\n")[0]}`);
      }
      await page.close();
    }
    await ctx.close();
  }
}
await browser.close();
await new Promise((r) => server.httpServer.close(r));
console.log(`снимков ${shots} · жестов мышью ${gestures.mouse} · пальцем ${gestures.touch} · замечаний ${problems.length}`);
for (const p of problems) console.log("  ✗ " + p);
process.exit(problems.length ? 1 : 0);

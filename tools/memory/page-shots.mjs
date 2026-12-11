// Снимки страницы записи памяти: запись-образец (memory/core/sample/page) рисуется функцией ядра «запись → страница» и снимается
// в браузере — в светлой и тёмной теме, 1280 и 390. node tools/memory/page-shots.mjs [запись] [ширина,ширина]
// Проверяет то, что видно только в браузере: рисунок берёт цвета страницы по имени, и они меняются с темой.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { page as recordPage } from "@memory/core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const name = process.argv[2] ?? "d-colors", widths = (process.argv[3] ?? "1280,390").split(",").map(Number);
const html = recordPage(fs.readFileSync(path.join(root, "memory/core/sample/page", `${name}.md`), "utf8"), name).html;
const out = path.join(root, "docs/ux/shots");
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const seen = {};
for (const w of widths) for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, deviceScaleFactor: 1, colorScheme: scheme });
  const p = await ctx.newPage();
  await p.setContent(html);
  await p.locator("details.work").evaluateAll(() => {});
  // цвета, которые рисунок назвал по имени, — какими их нарисовал браузер
  seen[`${w} ${scheme}`] = await p.evaluate(() => [...document.querySelectorAll('svg [stroke^="var("], svg [fill^="var("]')].map((e) => `${e.getAttribute("stroke") ?? e.getAttribute("fill")}=${getComputedStyle(e)[e.hasAttribute("stroke") ? "stroke" : "fill"]}`).filter((x, i, a) => a.indexOf(x) === i));
  await p.screenshot({ path: path.join(out, `memory-page-${name}.${w}.${scheme}.png`), fullPage: true });
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(seen, null, 1));

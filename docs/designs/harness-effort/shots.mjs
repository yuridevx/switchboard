// Снимки прототипа «Усилие у каждого харнеса»: node docs/designs/harness-effort/shots.mjs [адрес=http://localhost:5391]
// Мок флота, 1280 мышью и 390 пальцем: меню «Усилие» у сессии Claude, Codex и Antigravity и список моделей с линией Gemini одной строкой.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("playwright-core");
const base = process.argv[2] ?? "http://localhost:5391";
const out = path.join(here, "shots");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
let bad = 0;
for (const [w, h] of [[1280, 800], [390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, hasTouch: w < 500, locale: "ru-RU" });
  page.setDefaultTimeout(9000);
  const tap = (l) => (w < 500 ? l.tap() : l.click());
  for (const [c, n, want] of [["lead@laptop", "claude", 5], ["coders-3@server", "codex", 6], ["shots-diff@laptop", "gemini", 4]]) {
    try {
      await page.goto(`${base}/?mock&still#/work/${c}`);
      await tap(page.getByLabel("Усилие").first());
      const items = page.locator(".mantine-Menu-dropdown [role=menuitem]");
      await items.first().waitFor();
      await page.waitForTimeout(350);
      const got = await items.allTextContents();
      if (got.length !== want) throw new Error(`уровней ${got.length}, ждали ${want}`);
      await page.screenshot({ path: path.join(out, `${n}-${w}.png`), ...(w > 500 ? { clip: { x: 410, y: 470, width: 560, height: 330 } } : { clip: { x: 0, y: 560, width: 390, height: 284 } }) });
      console.log(`✓ ${w} ${n}: ${got.join(", ")}`);
      await page.keyboard.press("Escape");
    } catch (e) { bad++; console.log(`✗ ${w} ${n}: ${e.message.split("\n")[0]}`); }
  }
  try {
    await page.goto(`${base}/?mock&still#/work/shots-diff@laptop`);
    await tap(page.locator('button.docval[aria-label="Модель"]'));
    await page.getByRole("listbox", { name: "Модели" }).waitFor();
    const neon = await page.locator(".mp-row", { hasText: "Gemini 4 Neon" }).count();
    if (neon !== 1) throw new Error(`строк Gemini 4 Neon ${neon}, ждали 1`);
    await page.getByLabel("Найти модель").fill("gemini");
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(out, `picker-${w}.png`), ...(w > 500 ? { clip: { x: 410, y: 410, width: 560, height: 390 } } : {}) });
    console.log(`✓ ${w} список моделей: линия одной строкой`);
  } catch (e) { bad++; console.log(`✗ ${w} picker: ${e.message.split("\n")[0]}`); }
}
await browser.close();
process.exit(bad ? 1 : 0);

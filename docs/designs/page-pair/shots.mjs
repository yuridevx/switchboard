// Экраны дизайна «Страница без расхождений» на живом флоте: node docs/designs/page-pair/shots.mjs <адрес страницы> [папка снимков]
// Страница — сайт или документ с узлом id="good", у которого есть пояснение (data-tip). Четыре жеста: нажатие мышью на пульте
// (1280) и пальцем на телефоне (390) на странице целиком и на карточке одной секции (?part=имя, если оно названо третьим словом).
// Каждый жест падает, когда плашка пояснения не встала над узлом, у секции есть полоса или заливка, или блок помечен без просьбы.
import { chromium } from "playwright-core";

const [url, out = ".", part] = process.argv.slice(2);
if (!url) throw new Error("нужно: <адрес страницы> [папка снимков] [имя секции]");
const browser = await chromium.launch();
let gestures = 0;
for (const [width, height, name, touch, query] of [[1280, 800, "pult", false, ""], [390, 844, "phone", true, ""], ...(part ? [[1280, 800, "pult-card", false, "?part=" + part], [390, 844, "phone-card", true, "?part=" + part]] : [])]) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  const page = await ctx.newPage();
  await page.goto(url + query);
  await page.waitForFunction(() => !!window.sb);
  const look = await page.evaluate(() => ({
    marked: document.querySelectorAll("[data-block].sb-new").length, marks: window.sbSite.marks,
    sections: [...document.querySelectorAll("[data-block][data-part]")].map((e) => { const c = getComputedStyle(e); return [c.boxShadow, c.backgroundColor]; }),
  }));
  if (!look.marks && look.marked) throw new Error(`${name}: блоков с меткой без просьбы — ${look.marked}`);
  for (const [shadow, bg] of look.sections) if (shadow !== "none" || !/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) throw new Error(`${name}: у секции полоса или заливка: ${shadow} ${bg}`);
  const node = page.locator("#good");
  if (touch) await node.tap(); else await node.click();
  const tip = page.locator(".sb-pop.sb-tip");
  const [t, n] = [await tip.boundingBox(), await node.boundingBox()];
  if (!t || t.y + t.height > n.y + 1) throw new Error(`${name}: плашка не над узлом: ${JSON.stringify({ t, n })}`);
  await page.screenshot({ path: `${out}/${name}.png` });
  gestures++;
  await ctx.close();
}
await browser.close();
console.log(`жестов: ${gestures}`);

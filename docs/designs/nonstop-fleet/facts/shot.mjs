// Снимки страницы дизайна в рамке 800 и 700 px, светлая и тёмная: node shot.mjs → facts/out/shot-*.png; печатает, есть ли прокрутка вбок
import { createRequire } from "node:module";
import path from "node:path";
const root = path.join(import.meta.dirname, "../../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("playwright-core");
const b = await chromium.launch({ channel: "chrome" });
for (const [w, scheme] of [[800, "light"], [700, "light"], [800, "dark"]]) {
  const p = await b.newPage({ viewport: { width: w, height: 900 }, colorScheme: scheme });
  await p.goto("file://" + path.join(import.meta.dirname, "../index.html"));
  const over = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  // подписи, вылезшие за свой рисунок
  const out = await p.evaluate(() => [...document.querySelectorAll("svg")].flatMap((svg) => { const vb = svg.viewBox.baseVal; return [...svg.querySelectorAll("text")].filter((t) => { const bb = t.getBBox(); return bb.x < -1 || bb.x + bb.width > vb.width + 1; }).map((t) => t.textContent.slice(0, 50) + " → " + Math.round(t.getBBox().x + t.getBBox().width)); }));
  console.log(w, scheme, "прокрутка вбок:", over, "подписей за краем:", out.length, out.join(" | "));
  await p.screenshot({ path: path.join(import.meta.dirname, "out", `shot-${w}-${scheme}.png`), fullPage: true });
  await p.close();
}
await b.close();

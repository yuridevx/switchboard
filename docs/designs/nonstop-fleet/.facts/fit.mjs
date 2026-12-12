// Подписи, вылезшие из своего узла: node fit.mjs — у каждой группы с прямоугольником текст сверяется с самым большим её прямоугольником
import { createRequire } from "node:module";
import path from "node:path";
const root = path.join(import.meta.dirname, "../../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("playwright-core");
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({ viewport: { width: 800, height: 900 } });
await p.goto("file://" + (process.argv[2] ? path.resolve(process.argv[2]) : path.join(import.meta.dirname, "../index.html")));
const out = await p.evaluate(() => [...document.querySelectorAll("svg g")].flatMap((g) => {
  const rects = [...g.querySelectorAll(":scope > rect")].map((r) => r.getBBox()).sort((a, b) => b.width * b.height - a.width * a.height);
  const vb = g.ownerSVGElement.viewBox.baseVal;
  const box = rects[0] && rects[0].width > 60 ? rects[0] : { x: 0, y: 0, width: vb.width, height: vb.height };
  return [...g.querySelectorAll(":scope > text")].flatMap((t) => { const bb = t.getBBox(); const over = Math.round(Math.max(box.x + 6 - bb.x, bb.x + bb.width - (box.x + box.width - 6))); return over > 0 ? [`${over}px: ${t.textContent}`] : []; });
}));
const loose = await p.evaluate(() => [...document.querySelectorAll("svg > text")].flatMap((t) => { const vb = t.ownerSVGElement.viewBox.baseVal; const bb = t.getBBox(); const over = Math.round(bb.x + bb.width - vb.width); return over > 0 ? [`${over}px за край: ${t.textContent}`] : []; }));
console.log([...out, ...loose].join("\n") || "всё в узлах");
await b.close();

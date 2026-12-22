// Снимки прототипа для страницы дизайна: OUT — папка, BASE — адрес страницы
import { chromium } from "playwright-core";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome" }), out = process.env.OUT;
const page = async (w, h, u) => { const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 }); await p.goto(process.env.BASE + "?mock&still#" + u); await p.waitForTimeout(2500); return p; };
{ const p = await page(1100, 760, "/work/shop-deploy@server"); const c = await p.locator(".conv").boundingBox(); await p.screenshot({ path: `${out}/dock.png`, clip: { x: c.x, y: c.y + c.height - 330, width: c.width, height: 330 } }); }
{ const p = await page(390, 700, "/work/shop-deploy@server"); const c = await p.locator(".conv").boundingBox(); await p.screenshot({ path: `${out}/phone.png`, clip: { x: 0, y: c.y, width: 390, height: c.height } }); }
{ const p = await page(1180, 900, "/work"); const r = p.locator(".row", { hasText: "Выкладка магазина" }).first(); await r.scrollIntoViewIfNeeded(); const c = await r.boundingBox(); await p.screenshot({ path: `${out}/row.png`, clip: { x: c.x, y: c.y - 58, width: c.width, height: c.height + 116 } }); }
await b.close();

// Снимки прототипа для страницы дизайна: OUT — папка, BASE — адрес страницы
import { chromium } from "playwright-core";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome" }), out = process.env.OUT;
const page = async (w, h, u) => { const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 }); p.on("pageerror", (e) => console.log("ошибка", String(e))); await p.goto(process.env.BASE + "?mock&still#" + u); await p.locator(".conv, .row").first().waitFor({ timeout: 90000 }); await p.waitForTimeout(2500); return p; };
const dock = async (p, name, h) => { const c = await p.locator(".conv").boundingBox(); await p.screenshot({ path: `${out}/${name}.png`, clip: { x: c.x, y: c.y + c.height - h, width: c.width, height: h } }); };
{ const p = await page(1100, 760, "/work/shop-deploy@server"); await dock(p, "dock", 250); }
{ const p = await page(1100, 900, "/work/bench@server"); await p.getByRole("button", { name: "Показать сводку" }).click(); await p.waitForTimeout(800); await dock(p, "sheet", 620); }
{ const p = await page(1100, 760, "/work/shop-deploy@server"); await p.getByRole("button", { name: "Непрерывно" }).click(); await p.waitForTimeout(500); await dock(p, "term", 330); }
await b.close();

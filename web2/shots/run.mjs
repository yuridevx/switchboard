// Снимки второй страницы на моке: node web2/shots/run.mjs [папка] [адрес]. Пульт 1440 и телефон 390, обе темы; ошибка страницы или прокрутка вбок — выход с кодом 1.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const [dir = "/tmp/web2-shots", base = "http://localhost:4840/"] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const SCREENS = { today: "", room: "#/room/shop", talk: "#/session/shop-lead%40hz-1", busy: "#/session/shop-code%40hz-1", ask: "#/session/shop-pay%40hz-1", ticket: "#/ticket/shop-w40", fleet: "#/fleet", new: "#/new/shop", rooms: "#/rooms", big: "#/room/stock", role: "#/role/stock-job?in=stock", chain: "#/ticket/stock-w65?in=stock", files: "#/session/shop-design%40hz-1" };
const only = process.env.ONLY?.split(",");
const browser = await chromium.launch({ channel: "chrome" });
const bad = [];
for (const [name, width, height] of [["pult", 1440, 900], ["phone", 390, 844]]) for (const colorScheme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme, hasTouch: name === "phone", isMobile: name === "phone" });
  page.on("pageerror", (e) => bad.push(`${name}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && bad.push(`${name}: ${m.text()}`));
  for (const [screen, hash] of Object.entries(SCREENS)) {
    if (only && !only.includes(screen)) continue;
    await page.goto(base + hash);
    await page.locator(".desk").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.locator({ talk: ".turn", busy: ".turn", files: ".turn .prose img", ask: ".ask", ticket: ".lines", fleet: ".resource", new: ".new", rooms: ".room" }[screen] ?? ".row").first().waitFor({ state: "attached" });
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) bad.push(`${name} ${screen}: прокрутка вбок`);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${dir}/${screen}.${name}.${colorScheme}.png` });
  }
  await page.close();
}
await browser.close();
for (const b of new Set(bad)) console.log("✗ " + b);
process.exit(bad.length ? 1 : 0);

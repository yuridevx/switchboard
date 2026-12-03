// Снимки дизайна «Кенсел: шесть недель за месяц»: node docs/designs/plan-cancel/shots.mjs [адрес=http://127.0.0.1:4911]
// Настоящий экран «Флот → План» на моке флота (из web/: npx vite --port 4911 --strictPort): календарь на пять недель,
// у аккаунта в плане — «оплачено до», кенсел, дни без подписки и платёж. Снимки ложатся рядом со страницей дизайна.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.argv[2] ?? "http://127.0.0.1:4911";
const browser = await launchBrowser();
for (const [w, h] of [[1280, 1100], [390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: "light", locale: "ru-RU", hasTouch: w < 860 });
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => console.log("ошибка страницы:", String(e.message).split("\n")[0]));
  await page.goto(`${base}/?mock&still#/fleet/plan`);
  const plan = page.locator('[data-card="plan"]');
  await plan.locator(".cal-row[data-account]").first().waitFor();
  const tall = Math.ceil(await plan.evaluate((e) => e.getBoundingClientRect().height)) + 300;
  if (tall > h) await page.setViewportSize({ width: w, height: tall });
  await plan.screenshot({ path: path.join(here, `plan-${w}.png`) });
  const pay = plan.locator('[data-mark="pay"]').first();
  await (w < 860 ? pay.tap() : pay.click());
  await plan.locator('[data-act="paid-now"]').waitFor();
  await plan.locator('[data-card="info"]').screenshot({ path: path.join(here, `pay-${w}.png`) });
  const paid = plan.locator("[data-paid]").first();
  await (w < 860 ? paid.tap() : paid.click());
  await plan.locator('[data-act="paid-set"]').waitFor();
  await plan.locator('[data-card="info"]').screenshot({ path: path.join(here, `paid-${w}.png`) });
  await page.close();
}
await browser.close();

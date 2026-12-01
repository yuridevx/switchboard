// Снимки и жесты экрана «Документы» после перехода на реестр отдельным запросом и один опрос журнала:
// node docs/designs/docs-list/shots.mjs [папка=shots] [адрес=http://localhost:4873]
// Настоящий экран на моке флота. Страница: в web/ — npx vite --port <порт> --strictPort. Браузер — без окна.
// Каждый жест — проверка, которая падает: мышью на 1280, пальцем на 390.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const { chromium } = createRequire(path.join(root, "web", "package.json"))("playwright-core");
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4873";
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const results = [];
const check = (name, ok, got) => (results.push([name, !!ok]), ok || console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`));

// мышью: структура из реестра, оглавление места текстом, журнал документа
for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: scheme, deviceScaleFactor: 2 });
  ctx.setDefaultTimeout(20_000);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => check(`${scheme} · страница без ошибок`, false, e.message));
  await p.goto(`${base}/?mock&still#/docs/bot`);
  await p.waitForSelector(".ttree .tfile");
  await p.evaluate(() => document.fonts.ready);
  const files = await p.locator(".ttree .tfile").evaluateAll((els) => els.map((e) => e.getAttribute("data-page")));
  check(`${scheme} · структура собрана из реестра: документы на месте`, files.includes("charter") && files.length > 5, files);
  await p.screenshot({ path: path.join(out, `tree-1280-${scheme}.png`) });

  // место: вид «для агента» — оглавление текстом
  await p.goto(`${base}/?mock&still#/docs/bot/at/fight`);
  await p.locator('[role="tablist"][aria-label="Вид"] [aria-label="Версия для агента"]').first().click();
  await p.waitForFunction(() => (document.querySelector("pre[data-agent^=\"at:\"]")?.textContent ?? "").length > 0);
  const text = await p.locator("pre[data-agent^=\"at:\"]").innerText();
  check(`${scheme} · оглавление места — текст с закреплённым`, text.includes("#") && text.includes("🔒"), text.slice(0, 200));
  await p.screenshot({ path: path.join(out, `place-1280-${scheme}.png`) });

  // документ: связи и журнал
  await p.locator(".ttree .tfile[data-page='charter']").click();
  await p.locator('[role="tablist"][aria-label="Вид"] [aria-label="Связи и журнал"]').first().click();
  await p.waitForSelector(".lrow, .tlinks, [data-list]");
  check(`${scheme} · журнал документа открыт`, (await p.locator("main, .pane").count()) > 0 && !(await p.locator(".banner.bad").allInnerTexts()).some((x) => x.includes("doc.")), await p.locator(".banner.bad").allInnerTexts());
  await p.screenshot({ path: path.join(out, `journal-1280-${scheme}.png`) });
  await ctx.close();
}

// пальцем: телефон — документ открывается касанием строки
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  ctx.setDefaultTimeout(20_000);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => check("телефон · страница без ошибок", false, e.message));
  await p.goto(`${base}/?mock&still#/docs/bot`);
  const row = p.locator("[data-page='charter'], [data-view='charter'], [data-doc='charter']").first();
  await row.waitFor();
  await row.tap();
  await p.waitForFunction(() => location.hash.includes("/page/charter"));
  check("телефон · касание строки открывает документ", (await p.evaluate(() => location.hash)).includes("/docs/bot/page/charter"));
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check("телефон · вбок не едет", over <= 0, over);
  await p.screenshot({ path: path.join(out, "doc-390-light.png") });
  await ctx.close();
}
await browser.close();
const bad = results.filter(([, ok]) => !ok).length;
console.log(`жесты: ${results.length - bad} из ${results.length}`);
process.exit(bad ? 1 : 0);

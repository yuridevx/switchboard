// Снимки и жесты строки поиска экрана «Документы»: node docs/designs/docs-search/shots.mjs [папка=shots] [адрес=http://localhost:4873]
// Настоящий экран на моке флота. Страница: в web/ — npx vite --port 4873 --strictPort. Браузер — без окна.
// Каждый жест — проверка, которая падает.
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

for (const [width, height, scheme] of [[1280, 800, "light"], [1280, 800, "dark"]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 2 });
  ctx.setDefaultTimeout(20_000);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => check(`${scheme} · страница без ошибок`, false, e.message));
  await p.goto(`${base}/?mock&still#/docs/bot`);
  await p.waitForSelector(".ttree .tfile");
  await p.evaluate(() => document.fonts.ready);
  const found = () => p.locator(".ttree .tfile").evaluateAll((els) => els.map((e) => e.getAttribute("data-page")));

  await p.locator(".tfind input").fill("луж");
  await p.waitForSelector(".ttree[data-found]");
  const pool = await found();
  check(`${scheme} · слово находит документы по имени и закреплённому, устав не найден`, pool.includes("note-pool") && pool.includes("design-14") && !pool.includes("charter"), pool);
  await p.screenshot({ path: path.join(out, `search-${width}-${scheme}.png`) });

  // слово человека уходит буквально: скобка — знак, а не шаблон
  await p.locator('.tfind [aria-label="Сбросить поиск"]').click();
  await p.waitForSelector('.ttree[aria-label="Структура"]');
  await p.locator(".tfind input").fill("(");
  await p.waitForSelector(".ttree[data-found]");
  check(`${scheme} · слово «(» — ответ без отказа`, (await p.locator(".ttree[data-found]").count()) === 1 && !(await p.locator(".banner.bad").allInnerTexts()).some((x) => x.includes("doc.")), await p.locator(".banner.bad").allInnerTexts());

  await p.locator('.tfind [aria-label="Сбросить поиск"]').click();
  await p.waitForSelector('.ttree[aria-label="Структура"]');
  check(`${scheme} · сброс возвращает структуру`, (await p.locator('.ttree[aria-label="Структура"]').count()) === 1);
  await ctx.close();
}
await browser.close();
const bad = results.filter(([, ok]) => !ok).length;
console.log(`жесты: ${results.length - bad} из ${results.length}`);
process.exit(bad ? 1 : 0);

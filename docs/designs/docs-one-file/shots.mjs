// Снимки и жесты дизайна «Документ — один файл»: node docs/designs/docs-one-file/shots.mjs [папка=shots] [адрес=http://localhost:4879]
// Настоящий экран «Документы» на моке флота (из web/: npx vite --port 4879 --strictPort): обзор «Ждёт слова» —
// кнопка «Да на все» ставит слово «да» каждой части, которая ждёт слова; слова копятся и применяются разом, как прежде.
// Экран 1280, мышью, светлая и тёмная тема: под телефон экран «Документы» не раскладывался (слово пользователя 29 нояб.). Каждая проверка может упасть.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4879";
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0;
const check = (name, ok, got) => { total++; if (!ok) { bad++; console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`); } };

for (const [w, h] of [[1280, 900]]) for (const theme of ["light", "dark"]) {
  const wide = w > 860, tag = `${w}-${theme}`;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU", hasTouch: !wide });
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  await page.goto(`${base}/?mock&still#/docs/bot/page/wait`);
  await page.waitForSelector("[data-list] .lrow");
  await page.evaluate(() => document.fonts.ready);
  const rows = page.locator("[data-list] .lrow"), all = page.locator("[data-all]");
  const waiting = await rows.evaluateAll((els) => els.filter((e) => !e.getAttribute("data-pend")).length);
  check(`${tag}: кнопка называет число частей, которые ждут слова`, (await all.textContent()) === `Да на все: ${waiting}` && waiting > 1, { text: await all.textContent(), waiting });
  const box = await all.boundingBox();
  check(`${tag}: кнопка целиком в окне`, box && box.x >= 0 && box.x + box.width <= w, box);
  await page.screenshot({ path: path.join(out, `wait-${tag}.png`) });
  await page.screenshot({ path: path.join(out, `head-wait-${tag}.jpg`), type: "jpeg", quality: 80, clip: { x: 256, y: 32, width: 706, height: 250 } });
  if (wide) await all.click(); else await all.tap();
  await page.waitForFunction(() => !document.querySelector("[data-all]"));
  const pend = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-pend")));
  check(`${tag}: после нажатия у каждой части стоит слово «да»`, pend.length === waiting && pend.every((x) => x === "yes"), pend.filter((x) => x !== "yes").length);
  check(`${tag}: страница не шире окна`, (await page.evaluate(() => document.documentElement.scrollWidth)) <= w, await page.evaluate(() => document.documentElement.scrollWidth));
  await page.screenshot({ path: path.join(out, `said-${tag}.png`) });
  await page.screenshot({ path: path.join(out, `head-said-${tag}.jpg`), type: "jpeg", quality: 80, clip: { x: 256, y: 32, width: 1024, height: 250 } });
  check(`${tag}: страница без ошибок`, errors.length === 0, errors);
  await page.close();
}
await browser.close();
console.log(`жесты: ${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

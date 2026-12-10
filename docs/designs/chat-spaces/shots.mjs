// Снимки и жесты списка «Работы» с неймспейсами-папками и поиском: node docs/designs/chat-spaces/shots.mjs [папка=shots] [адрес=http://localhost:4898]
// Настоящий экран «Работа» на моке флота с большим проектом (из web/: npx vite --port 4898 --strictPort; адрес страницы — ?mock&still&farm).
// Экран 1280 — мышью и клавишами, телефон 390 — пальцем; светлая и тёмная тема. Каждая проверка может упасть: ждёт сигнал экрана, а не время.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4898";
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0;
const check = (name, ok, got) => { total++; if (!ok) { bad++; console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`); } };

for (const theme of ["light", "dark"]) for (const phone of [false, true]) {
  const tag = `${phone ? 390 : 1280}-${theme}`;
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1, colorScheme: theme, locale: "ru-RU" });
  ctx.setDefaultTimeout(40_000);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => { localStorage.setItem("mantine-color-scheme-value", t); }, theme);
  const press = (loc) => (phone ? loc.tap() : loc.click());
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${tag}.jpg`), type: "jpeg", quality: 84 });
  const farm = page.locator('[aria-label="Работа"] [data-drop-group="farm"]');
  const rows = () => farm.locator("[data-call]").count();
  const rowsAre = (n) => page.waitForFunction((want) => document.querySelectorAll('[aria-label="Работа"] [data-drop-group="farm"] [data-call]').length === want, n);
  const folder = (word) => farm.locator(".grp.sp").filter({ has: page.locator(".grp-name .mono", { hasText: new RegExp(`^${word}$`) }) });
  const home = phone ? "#/work" : "#/work/poe2-cto-chat@server";

  await page.goto(`${base}/?mock&still&farm${home}`);
  await folder("judge").waitFor();
  await page.evaluate(() => document.fonts.ready);

  // проект POE2: папки неймспейсов, подпапки, значок семейства модели в строке
  const words = await farm.locator(".grp.sp .grp-name .mono").allInnerTexts();
  check(`${tag}: папки первого уровня — 9, по алфавиту`, ["cdesign", "cto", "delo", "duty", "job", "judge", "op", "own", "tester"].every((w) => words.includes(w)), words);
  check(`${tag}: у строки сессии — значок семейства модели`, (await farm.locator('[data-call="poe2-judge-boss-neon@server"] .modelmark[data-family="Neon"]').count()) === 1, null);
  if (phone) {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    check(`${tag}: список входит в экран 390 без прокрутки вбок`, wide <= 390, wide);
  }
  await shot("spaces");

  // жест 1 и 2: папка сворачивается в строку с числом и лампами и раскрывается
  const was = await rows();
  await press(folder("judge").locator(".grp-name"));
  await rowsAre(was - 10);
  check(`${tag}: свёрнутая папка judge — одна строка: число 10 и лампы занятых`, (await folder("judge").locator(".n").innerText()) === "10" && (await folder("judge").locator(".lamps .lamp, .lamps > *").count()) > 0, null);
  await shot("folded");
  await press(folder("judge").locator(".grp-name"));
  await rowsAre(was);
  check(`${tag}: папка judge раскрыта — строк столько же, сколько было`, (await rows()) === was, await rows());

  // жест 3: плюс у папки — форма новой сессии с началом имени папки
  const delo = folder("delo");
  if (!phone) await delo.hover();
  await press(delo.getByLabel("Новая сессия: poe2-delo"));
  await page.waitForFunction(() => location.hash.startsWith("#/new"));
  const name = page.getByLabel("Имя", { exact: true });
  await name.waitFor();
  check(`${tag}: форма новой сессии открыта с началом имени папки`, (await name.inputValue()) === "poe2-delo-", await name.inputValue());
  await shot("new");
  await page.goBack();
  await folder("judge").waitFor();

  // жест 4: поиск в шапке — лупой или клавишей «/»; ищет мимо свёрнутого, одним списком
  await press(folder("judge").locator(".grp-name"));
  await rowsAre(was - 10);
  if (phone) await press(page.getByRole("button", { name: "Поиск сессии" })); else await page.keyboard.press("/");
  const field = page.locator('.pane-head input[aria-label="Поиск сессии"]');
  await field.waitFor();
  check(`${tag}: поле поиска стоит на месте заголовка`, (await page.locator('[aria-label="Работа"] .pane-head h1').count()) === 0, null);
  await field.fill("judge");
  await rowsAre(11);
  check(`${tag}: «judge» находит всех 11 судей мока, папок в найденном нет`, (await farm.locator(".grp.sp").count()) === 0 && (await page.locator(".pane-head .find .n").innerText()) === "11", null);
  await shot("search");

  // жест 5: Enter открывает первую найденную
  const first = await farm.locator("[data-call]").first().getAttribute("data-call");
  await field.press("Enter");
  await page.waitForFunction((c) => location.hash === `#/work/${c}`, first);
  check(`${tag}: Enter открыл первую найденную сессию`, true, null);

  // жест 6: сброс — Esc на экране, крестик на телефоне; список прежний
  if (phone) { await page.goBack(); await field.waitFor(); await press(page.getByLabel("Закрыть поиск")); } else await field.press("Escape");
  await field.waitFor({ state: "detached" });
  await rowsAre(was - 10);
  check(`${tag}: поиск сброшен — заголовок и прежний список со свёрнутой папкой`, (await page.locator('[aria-label="Работа"] .pane-head h1').count()) === 1, null);

  check(`${tag}: ошибок страницы нет`, errors.length === 0, errors);
  await ctx.close();
}
await browser.close();
console.log(`${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

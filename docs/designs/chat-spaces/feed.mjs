// Снимки и жесты ленты: карточка сессии, открытой ходом, позывной-ссылка, модель субагента: node docs/designs/chat-spaces/feed.mjs [папка=shots] [адрес=http://localhost:4898]
// Настоящий экран «Работа» на моке флота с большим проектом (из web/: npx vite --port 4898 --strictPort; адрес страницы — ?mock&still&farm).
// Экран 1280 — мышью, телефон 390 — пальцем; светлая и тёмная тема. Каждая проверка может упасть: ждёт сигнал экрана, а не время.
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
const CTO = "poe2-cto-chat@server";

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
  const at = (c) => page.waitForFunction((want) => location.hash === `#/work/${want}`, c);
  const cards = page.locator(".feed .opened");

  await page.goto(`${base}/?mock&still&farm#/work/${CTO}`);
  await cards.first().waitFor();
  await page.evaluate(() => document.fonts.ready);

  // карточки сессий, открытых ходом: две ведут в свои сессии, третья говорит, что сессии уже нет
  const subs = await cards.locator(".sub").allInnerTexts();
  check(`${tag}: три карточки — две живые с состоянием, третья «сессии уже нет»`, subs.length === 3 && /^poe2-judge-build-opus@server · /.test(subs[0]) && /^poe2-chat-chewbacca@server · /.test(subs[1]) && subs[2] === "poe2-probe@server · сессии уже нет", subs);
  check(`${tag}: живые карточки — ссылки, убранная — нет`, (await page.locator(".feed a.opened").count()) === 2 && (await page.locator(".feed div.opened.gone").count()) === 1, null);
  await page.locator(".feed a.addr").first().waitFor();
  const links = await page.locator(".feed a.addr").evaluateAll((xs) => xs.map((x) => x.dataset.addr));
  check(`${tag}: позывные живых сессий в ответе — ссылки; убранной — текст`, JSON.stringify(links) === JSON.stringify(["poe2-own-boss@server", "poe2-judge-path-opus@server", "poe2-delo-gems@server"]), links);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  check(`${tag}: лента с карточками входит в экран без прокрутки вбок`, wide <= (phone ? 390 : 1280), wide);
  await shot("feed");

  // жест 1: нажатие карточки открывает разговор той сессии; «Назад» возвращает в прежнюю
  await press(cards.first());
  await at("poe2-judge-build-opus@server");
  check(`${tag}: карточка открыла разговор своей сессии`, true, null);
  await page.goBack();
  await at(CTO);
  await cards.first().waitFor();

  // жест 2 и 3: нажатие позывного-ссылки открывает ту сессию; «Назад» возвращает на то же место ленты
  const link = page.locator('.feed a.addr[data-addr="poe2-own-boss@server"]');
  const place = () => page.evaluate(() => { const a = document.querySelector('.feed a.addr[data-addr="poe2-own-boss@server"]'), f = document.querySelector(".feed"); return Math.round(a.getBoundingClientRect().top - f.getBoundingClientRect().top); });
  await page.evaluate(() => { const f = document.querySelector(".feed"); f.scrollTop = Math.max(0, f.scrollTop - 60); });
  const was = await place();
  await press(link);
  await at("poe2-own-boss@server");
  check(`${tag}: позывной-ссылка открыла разговор той сессии`, true, null);
  if (!phone) check(`${tag}: строка той сессии выделена в списке`, await page.locator('[aria-label="Работа"] [data-call="poe2-own-boss@server"].sel').waitFor().then(() => true, () => false), null);
  await page.goBack();
  await at(CTO);
  await link.waitFor();
  await page.waitForFunction((want) => { const a = document.querySelector('.feed a.addr[data-addr="poe2-own-boss@server"]'), f = document.querySelector(".feed"); return a && Math.abs(Math.round(a.getBoundingClientRect().top - f.getBoundingClientRect().top) - want) <= 2; }, was).catch(() => {});
  check(`${tag}: «Назад» вернул ленту на то же место`, Math.abs((await place()) - was) <= 2, [was, await place()]);

  // модель субагента — значком и словом в строке вызова
  await page.goto(`${base}/?mock&still&farm#/work/lead@laptop`);
  const mark = page.locator(".feed .tool .modelmark").first();
  await mark.waitFor();
  check(`${tag}: строка субагента называет модель значком и словом`, (await mark.getAttribute("data-family")) === "Opus" && (await mark.innerText()).trim() === "Opus 5.5", await mark.innerText());
  await mark.scrollIntoViewIfNeeded();
  await shot("agent");

  check(`${tag}: ошибок страницы нет`, errors.length === 0, errors);
  await ctx.close();
}
await browser.close();
console.log(`${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

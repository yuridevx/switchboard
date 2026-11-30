// Снимки и жесты экранов «Флот → Claude», «Провайдеры», «История»: node docs/designs/account-scope/shots.mjs [папка=shots] [адрес=http://localhost:4893]
// Настоящие экраны на моке флота в двадцать аккаунтов (из web/: npx vite --port 4893 --strictPort): строка на аккаунт в порядке траты,
// рычаги двух каналов, «все сюда», порядок «Авто / Ручной», подключение проектов к аккаунтам. На 1280 — мышью, на 390 — пальцем; светлая и тёмная тема.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4893";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0;
for (const [w, h] of [[1280, 1500], [390, 844]]) for (const theme of ["light", "dark"]) {
  const wide = w > 860;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU", hasTouch: !wide });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const claude = page.locator('[data-card="claude"]');
  const acc = (name) => claude.locator(`.cp-row[data-account="${name}@example.com"]`);
  const chan = (name, ch) => claude.locator(`[data-channel="${name}/${ch}"]`);
  const press = (loc) => (wide ? loc.click() : loc.tap());
  const go = (hash) => page.evaluate((x) => (location.hash = x), hash);
  const order = () => claude.locator(".cp-row").evaluateAll((els) => els.map((e) => e.getAttribute("data-account").split("@")[0]));
  const n = async (name, ch) => Number((await chan(name, ch).locator(".chan-n").textContent()) || 0);
  const shot = async (card, name) => {
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))));
    await page.mouse.move(0, 0);
    await page.locator(".mantine-Tooltip-tooltip").waitFor({ state: "detached" });
    await card.screenshot({ path: path.join(out, `${name}-${w}-${theme}.png`) });
  };
  const step = async (label, fn) => {
    total++;
    try {
      await fn();
      if (errors.length) throw new Error("ошибка страницы: " + errors.splice(0).join(" | "));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 0) throw new Error(`горизонтальная прокрутка ${over}px`);
      console.log(`✓ ${w} ${theme} · ${label}`);
    } catch (e) {
      bad++;
      errors.length = 0;
      await page.screenshot({ path: path.join(out, `fail-${w}-${theme}.png`) });
      console.log(`✗ ${w} ${theme} · ${label} · ${String(e.message).split("\n")[0]}`);
    }
  };

  await step("Claude: двадцать аккаунтов строками, у каждого два рычага из четырёх режимов; «выжечь» сверху; отстающий — с красным штрихом до черты темпа; 5 ч — не у всех; на широком экране всё на одном экране", async () => {
    await page.goto(`${base}/?mock&still#/fleet/claude`);
    await page.reload();
    await chan("work", "fable").waitFor();
    const names = await order();
    if (names.length !== 20) throw new Error(`строк ${names.length}`);
    if (names[0] !== "night") throw new Error(`сверху ${names[0]}, а «выжечь» стоит у night`);
    if ((await acc("work").getByRole("radiogroup").count()) !== 2 || (await chan("work", "fable").getByRole("radio").count()) !== 4) throw new Error("у work не два рычага по четыре режима");
    if ((await claude.locator(".lamp").count()) || (await page.locator('[data-card="history"], [data-card="providers"]').count())) throw new Error("на экране Claude лишнее");
    if ((await acc("yuri").locator("[data-five]").getAttribute("data-five")) !== "full" || (await acc("lab").locator("[data-five]").getAttribute("data-five")) !== "none") throw new Error("пятичасовое окно: у yuri должно быть выбрано, у lab его нет");
    if (!(await claude.locator(".wbar[data-behind] .lag").count()) || !(await claude.locator(".wbar:not([data-behind]) .pace").count())) throw new Error("нет ни отстающего аккаунта со штрихом, ни идущего по темпу");
    if (await claude.getByText("%/ч").count()) throw new Error("на экране оценочное число");
    if (wide) { const box = await claude.boundingBox(); if (box.height > 1100) throw new Error(`экран на 20 аккаунтов высотой ${Math.round(box.height)}px — не на одном экране`); }
    await shot(claude, "claude");
  });

  await step("«Выключен» у work · Fable — сессии Fable ушли с аккаунта, обычные остались; «Все сюда» у work · обычные — их стало больше", async () => {
    const o = await n("work", "other");
    await press(chan("work", "fable").getByRole("radio", { name: "Выключен" }));
    await claude.locator('[data-channel="work/fable"][data-mode="off"]').waitFor();
    if (await n("work", "fable")) throw new Error("на выключенном канале остались сессии");
    if ((await n("work", "other")) !== o) throw new Error("обычные сессии сдвинулись");
    await press(chan("work", "other").getByRole("button", { name: /все сюда/ }));
    await chan("work", "other").locator(".chan-n").filter({ hasNotText: new RegExp(`^${o}$`) }).waitFor();
    if ((await n("work", "other")) <= o) throw new Error("«все сюда» не добавило сессий");
  });

  await step("«Выжечь» у ops · обычные — режим горит, строка ops поднялась к верхним", async () => {
    const was = (await order()).indexOf("ops");
    await press(chan("ops", "other").getByRole("radio", { name: "Выжечь" }));
    await claude.locator('[data-channel="ops/other"][data-mode="burn"]').waitFor();
    if ((await order()).indexOf("ops") > Math.min(was, 1)) throw new Error(`ops на месте ${(await order()).indexOf("ops") + 1}`);
  });

  await step("«выше» у третьей строки — порядок ручной, у строк номера; «Авто» возвращает порядок машины", async () => {
    const was = await order();
    await press(acc(was[2]).getByRole("button", { name: `${was[2]}: выше` }));
    await claude.getByRole("radio", { name: "Ручной", checked: true }).waitFor();
    const now = await order();
    if (now[1] !== was[2] || now[2] !== was[1]) throw new Error(`порядок ${now.slice(0, 4).join(" ")}`);
    if ((await claude.locator(".cp-row .up b").first().textContent()) !== "1") throw new Error("у первой строки нет номера 1");
    await shot(claude, "claude-manual");
    await press(claude.getByRole("radio", { name: "Авто" }));
    await claude.getByRole("radio", { name: "Авто", checked: true }).waitFor();
    if (JSON.stringify(await order()) !== JSON.stringify(was)) throw new Error("порядок «Авто» не вернулся");
  });

  await step("проекты: «Исследования» подключён к work; «Сайт» — ни к одному; подключили «Сайт» к crm и sup, сняли crm — остался sup; сняли sup — снова ни к одному", async () => {
    const cell = (project, name) => claude.getByRole("switch", { name: `${project} · ${name}`, exact: true });
    if ((await cell("Исследования", "work").getAttribute("aria-checked")) !== "true") throw new Error("«Исследования» не подключён к work");
    if (await claude.locator('[data-card="routes"]').getByRole("switch", { name: /^Сайт · /, checked: true }).count()) throw new Error("«Сайт» уже к чему-то подключён");
    await press(cell("Сайт", "crm"));
    await claude.getByRole("switch", { name: "Сайт · crm", checked: true }).waitFor();
    await press(cell("Сайт", "sup"));
    await claude.getByRole("switch", { name: "Сайт · sup", checked: true }).waitFor();
    await press(cell("Сайт", "crm"));
    await claude.getByRole("switch", { name: "Сайт · crm", checked: false }).waitFor();
    if ((await cell("Сайт", "sup").getAttribute("aria-checked")) !== "true") throw new Error("sup снялся вместе с crm");
    await shot(claude, "claude-routes");
    await press(cell("Сайт", "sup"));
    await claude.getByRole("switch", { name: "Сайт · sup", checked: false }).waitFor();
  });

  await step("История и провайдеры — на своих экранах: в истории — режимы и «все сюда» с именем того, кто нажал", async () => {
    await go("#/fleet/history");
    const history = page.locator('[data-card="history"]');
    await history.getByText("все сюда").first().waitFor();
    await history.getByText("work · Fable: выключен").waitFor();
    await go("#/fleet/providers");
    await page.locator('[data-card="providers"]').waitFor();
    if (await page.locator('[data-card="claude"]').count()) throw new Error("на экране провайдеров есть экран Claude");
  });

  await page.close();
}
await browser.close();
console.log(`\n${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

// «Форк отсюда» в ленте сессии — на настоящем коде и моке флота: 8 снимков (1280 и 390, светлая и тёмная; лента с кнопками и новая
// сессия после нажатия) и жесты: мышью на 1280 и пальцем на 390 нажать «Форк отсюда» у сообщения — открыта новая сессия, текст сообщения
// стоит в её поле ввода. У сообщения и у ответа кнопка проявляется по наведению, на телефоне видна всегда. node shots/session-fork.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(here, "out");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4827);
const dist = process.env.SHOTS_DIST ?? "dist";
await build({ root: web, logLevel: "error", build: { outDir: dist } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const base = `http://localhost:${port}/?still`;
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const problems = [], gestures = { mouse: 0, touch: 0 };
let shots = 0;
const check = (ok, what) => { if (!ok) problems.push(what); };

for (const [w, h, size] of [[1280, 800, "wide"], [390, 844, "narrow"]]) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", ...(size === "narrow" ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    const page = await ctx.newPage();
    const tag = `${w} ${scheme}`;
    page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|fonts\.g/.test(m.text()) && problems.push(`${tag}: console: ${m.text().slice(0, 200)}`));
    try {
      await page.goto(`${base}#/work/docs@laptop`);
      // последнее полученное сообщение ленты: у него «Форк отсюда» рядом с «Откатить сюда»
      const mine = page.locator(".me").filter({ has: page.getByRole("button", { name: "Форк отсюда" }) }).last();
      const button = mine.getByRole("button", { name: "Форк отсюда" });
      await button.waitFor();
      const text = await mine.innerText();
      // у готового ответа: по наведению на большом экране, на телефоне видна всегда
      const reply = page.locator(".reply").filter({ has: page.getByRole("button", { name: "Форк отсюда" }) }).last();
      const atReply = reply.getByRole("button", { name: "Форк отсюда" });
      const seen = async () => Number(await atReply.evaluate((el) => getComputedStyle(el).opacity));
      if (size === "wide") { check((await seen()) === 0, `${tag}: кнопка у ответа видна без наведения`); await reply.hover(); await page.waitForTimeout(150); }
      check((await seen()) === 1, `${tag}: кнопка у ответа не видна`);
      // у сообщения — по тому же правилу
      const atMine = async () => Number(await button.evaluate((el) => getComputedStyle(el).opacity));
      await button.scrollIntoViewIfNeeded();
      if (size === "wide") { await page.mouse.move(0, 0); check((await atMine()) === 0, `${tag}: кнопка у сообщения видна без наведения`); await mine.hover(); }
      check((await atMine()) === 1, `${tag}: кнопка у сообщения не видна`);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(out, `session-fork.${w}.${scheme}.png`) }); shots++;
      // одно нажатие: открыта новая сессия, текст сообщения стоит в её поле ввода неотправленным
      if (size === "wide") { await button.click(); gestures.mouse++; } else { await button.tap(); gestures.touch++; }
      await page.waitForURL(/#\/work\/docs-\d+(@|%40)laptop/, { timeout: 5000 });
      const box = page.getByLabel("Сообщение сессии");
      // поле новой сессии встаёт на место поля исходной: ждём его текст, а не само поле
      await page.waitForFunction(() => document.querySelector('textarea[aria-label="Сообщение сессии"]')?.value, null, { timeout: 5000 }).catch(() => {});
      const got = await box.inputValue();
      check(got.length > 0 && text.includes(got), `${tag}: в поле ввода новой сессии не текст сообщения: «${got.slice(0, 60)}»`);
      // в ленте новой сессии выше отметки копии — разговор исходной до места; действий «с этого места» у прошлого нет
      await page.locator(".feed .reply").first().waitFor({ timeout: 5000 }).catch(() => {});
      check((await page.locator(".feed .reply").count()) > 0, `${tag}: в ленте форка нет разговора исходной`);
      check((await page.locator(".feed").getByRole("button", { name: "Откатить сюда" }).count()) === 0, `${tag}: у прошлого стоит «Откатить сюда»`);
      // прошлое догрузилось выше — лента стоит у своего конца: отметка копии и поле ввода на виду
      await page.waitForTimeout(1500);
      const gap = await page.locator(".feed").evaluate((b) => b.scrollHeight - b.scrollTop - b.clientHeight);
      check(gap < 80, `${tag}: лента форка стоит не у низа: до конца ${Math.round(gap)} px`);
      await page.screenshot({ path: path.join(out, `session-fork-new.${w}.${scheme}.png`) }); shots++;
      // «Назад» возвращает в исходную
      await page.goBack();
      await page.waitForURL(/#\/work\/docs(@|%40)laptop/, { timeout: 5000 });
    } catch (e) {
      problems.push(`${tag}: ${e.message.split("\n")[0]}`);
    }
    await ctx.close();
  }
}
await browser.close();
await new Promise((r) => server.httpServer.close(r));
console.log(`снимков ${shots} · жестов мышью ${gestures.mouse} · пальцем ${gestures.touch} · замечаний ${problems.length}`);
for (const p of problems) console.log("  ✗ " + p);
process.exit(problems.length ? 1 : 0);

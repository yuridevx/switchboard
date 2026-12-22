// Непрерывный режим на странице — на настоящем коде и моке флота (?persist): снимки 1280 и 390, светлая и тёмная, и жесты мышью и пальцем:
// раскрыть сводку, включить ∞ со сроком у обычной сессии и выключить. На телефоне меряется ряд под вводом: имя модели целиком и на 360, касание
// не уже 28 точек, вбок не едет. node shots/session-persist.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(here, "out");
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4833);
const dist = process.env.SHOTS_DIST ?? "dist";
await build({ root: web, logLevel: "error", build: { outDir: dist } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const base = `http://localhost:${port}/?still&persist`;
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const problems = [], gestures = { mouse: 0, touch: 0 };
let shots = 0;
const check = (ok, what) => { if (!ok) problems.push(what); };
/** Самое длинное имя модели каталогов на 22 дек. и самое ходовое. */
const NAMES = ["Gemini Hydrogen", "GPT-6.3-Astra"];

for (const [w, h, size] of [[1280, 800, "wide"], [390, 844, "narrow"], [360, 780, "narrow"]]) {
  for (const scheme of w === 360 ? ["light"] : ["light", "dark"]) {
    const touch = size === "narrow";
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const tag = `${w} ${scheme}`, press = async (l) => { if (touch) { await l.tap(); gestures.touch++; } else { await l.click(); gestures.mouse++; } };
    const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(out, `persist-${name}.${w}.${scheme}.png`) }); shots++; };
    page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|fonts\.g/.test(m.text()) && problems.push(`${tag}: console: ${m.text().slice(0, 200)}`));
    const bar = page.getByRole("group", { name: "Непрерывный режим" }), sign = page.getByRole("button", { name: "Непрерывно" });
    try {
      await page.goto(`${base}#/work/shop-deploy@server`);
      await bar.getByText(/^отдыхает до/).waitFor();
      await page.locator(".feed .sysline", { hasText: "отдых 1 ч · держится ли правка" }).waitFor();
      await shot("rest");
      for (const name of touch ? NAMES : []) {
        const row = await page.evaluate((n) => {
          const word = document.querySelector(".docval .mp-word"), marks = [...document.querySelectorAll(".composer-opts :is(.docval, .ctxring, .cacheclock), .docacts button")].map((e) => e.getBoundingClientRect().width).filter(Boolean);
          word.textContent = n;
          return { whole: word.scrollWidth <= word.clientWidth, least: Math.min(...marks), over: document.documentElement.scrollWidth - innerWidth };
        }, name);
        check(row.whole && row.least >= 28 && row.over === 0, `${tag}: ряд под вводом с ${name}: ${JSON.stringify(row)}`);
      }
      // сводка: раскрыть и свернуть
      await page.goto(`${base}#/work/bench@server`);
      await bar.getByText(/^круг 12/).waitFor();
      await press(bar.getByRole("button"));
      await bar.getByText("Приёмы").waitFor();
      await shot("sheet");
      await press(bar.getByRole("button"));
      await bar.getByText("Приёмы").waitFor({ state: "detached" });
      await page.goto(`${base}#/work/crawl@server`);
      await bar.getByText("прервана · ждёт сообщения").waitFor();
      // обычная сессия: ∞ со сроком и обратно
      await page.goto(`${base}#/work/docs@laptop`);
      await sign.waitFor();
      check((await bar.count()) === 0, `${tag}: строка режима у обычной сессии`);
      await press(sign);
      await page.getByRole("menuitem", { name: "трое суток" }).waitFor();
      await shot("menu");
      await press(page.getByRole("menuitem", { name: "8 часов" }));
      await bar.getByText(/^отдыхает до/).waitFor();
      await press(sign);
      await press(page.getByRole("menuitem", { name: /^Выключить/ }));
      await bar.waitFor({ state: "detached" });
    } catch (e) {
      problems.push(`${tag}: ${e.message.split("\n")[0]}`);
      await page.screenshot({ path: path.join(out, `persist-fail.${w}.${scheme}.png`) });
    }
    await ctx.close();
  }
}
await browser.close();
await server.close();
console.log(JSON.stringify({ shots, gestures, problems }, null, 1));
process.exit(problems.length ? 1 : 0);

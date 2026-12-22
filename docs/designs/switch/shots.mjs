// Смена модели на другой харнес — на настоящем коде страницы и моке флота: 1280 мышью и 390 пальцем, светлая и тёмная тема.
// Шесть жестов в каждом виде: выбрать модель другого харнеса у занятой сессии; «отменить»; выбрать снова; вернуть прежнюю модель списком —
// ждущая снята; выбрать и «сейчас»; раскрыть суть в ленте.
// node docs/designs/switch/shots.mjs; SHOTS_DIST — свой каталог сборки, SHOTS_PORT — свой порт.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..", "..", "..", "web");
const out = path.join(here, "shots");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const port = Number(process.env.SHOTS_PORT ?? 4833);
const dist = process.env.SHOTS_DIST ?? "dist";
await build({ root: web, logLevel: "error", build: { outDir: dist } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const problems = [];
let done = 0, shots = 0;

for (const [w, h, touch] of [[1280, 800, false], [390, 844, true]]) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    const page = await ctx.newPage(), tag = `${w} ${scheme}`;
    page.setDefaultTimeout(9000);
    page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
    const press = (l) => (touch ? l.tap() : l.click());
    const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(out, `${name}.${w}.${scheme}.png`) }); shots++; };
    const row = page.getByRole("group", { name: "Ждёт смены модели" }), model = page.locator('button.docval[aria-label="Модель"]');
    const pick = async (offer) => { await press(model); await press(page.locator(`[data-offer="${offer}"] .mp-pick`).first()); };
    const step = async (what, act, seen) => {
      try { await act(); await seen(); done++; } catch (e) { problems.push(`${tag}: ${what} — ${String(e.message).split("\n")[0]}`); await shot(`fail-${what.replace(/\W+/gu, "-")}`); }
    };
    await page.goto(`http://localhost:${port}/?still#/work/site@laptop`);
    await model.waitFor();
    const was = `claude/${await page.evaluate(() => window.__mock.state.sessions["site@laptop"].spec.model)}`, other = "chatgpt/gpt-6.3-astra";
    await step("выбрать модель другого харнеса", () => pick(other), () => row.waitFor());
    await shot("waits");
    await step("отменить", () => press(row.getByRole("button", { name: "отменить" })), () => row.waitFor({ state: "detached" }));
    await step("выбрать снова", () => pick(other), () => row.waitFor());
    await step("вернуть прежнюю списком", () => pick(was), () => row.waitFor({ state: "detached" }));
    const gist = page.getByRole("button", { name: "Claude → ChatGPT · суть разговора" });
    await step("сейчас", async () => { await pick(other); await press(row.getByRole("button", { name: "сейчас" })); }, async () => { await gist.waitFor(); await row.waitFor({ state: "detached" }); });
    await step("раскрыть суть", () => press(gist), () => page.getByText("новых зависимостей не добавлять").waitFor());
    await gist.scrollIntoViewIfNeeded().catch(() => {});
    await shot("gist");
    // имя модели режется последним: пока виден провайдер, оно стоит целиком
    const [cut, on] = await model.evaluate((b) => { const w = b.querySelector(".mp-word"); return [w.scrollWidth - w.clientWidth, b.querySelector(".mp-on")?.clientWidth ?? 0]; });
    if (cut > 1 && on > 0) problems.push(`${tag}: имя модели обрезано на ${cut}, а провайдер ещё виден`);
    if (await page.locator(".after-turn").count()) problems.push(`${tag}: после смены что-то ещё ждёт нового процесса`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 0) problems.push(`${tag}: страница шире экрана на ${wide}`);
    await ctx.close();
  }
}
await browser.close();
await server.close();
console.log(`снимков ${shots} · жестов ${done} из 24 · ошибок ${problems.length}`);
for (const p of problems) console.log("  " + p);
process.exit(problems.length || done !== 24 ? 1 : 0);

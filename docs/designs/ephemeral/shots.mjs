// Заказанные компьютеры — на настоящем коде страницы и моке флота (?hired): 1280 мышью и 390 пальцем, светлая и тёмная тема.
// Семь жестов в каждом виде: место из списка машин — в его разговор; «Новая сессия» у спящей — форма с ней; выбрать отдельное место; выбрать
// размер; проект — без него причина у поля; открыть — «поднимается», потом разговор; не встал — причина и возврат в форму с набранным.
// node docs/designs/ephemeral/shots.mjs; SHOTS_DIST — свой каталог сборки, SHOTS_PORT — свой порт.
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
const port = Number(process.env.SHOTS_PORT ?? 4835);
const dist = process.env.SHOTS_DIST ?? "dist";
await build({ root: web, logLevel: "error", build: { outDir: dist } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const problems = [];
let done = 0, shots = 0;

for (const [w, h, touch] of [[1280, 900, false], [390, 844, true]]) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    const page = await ctx.newPage(), tag = `${w} ${scheme}`;
    page.setDefaultTimeout(9000);
    page.on("pageerror", (e) => problems.push(`${tag}: ${e.message}`));
    const press = (l) => (touch ? l.tap() : l.click());
    const wide = async (at) => { const n = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (n > 0) problems.push(`${tag}: ${at} шире экрана на ${n}`); };
    const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(out, `${name}.${w}.${scheme}.png`) }); shots++; await wide(name); };
    const go = async (to) => { await page.evaluate((x) => void (location.hash = x), to); await page.waitForTimeout(200); };
    const step = async (what, act) => { try { await act(); done++; } catch (e) { problems.push(`${tag}: ${what} — ${String(e.message).split("\n")[0]}`); await shot(`fail-${what.replace(/\W+/gu, "-")}`); } };
    const chip = (name) => page.locator("label", { hasText: name }).first(), field = page.getByLabel("Сообщение сессии"), task = page.getByLabel("Первое сообщение"), order = (n) => page.locator(`[data-order="${n}"]`);
    const project = async (name) => { await press(page.getByRole("combobox", { name: "Проект" })); await press(page.getByRole("option", { name, exact: true })); };
    const open = () => press(page.getByRole("button", { name: /^Открыть/ }));

    await page.goto(`http://localhost:${port}/?still&hired#/fleet/machines`);
    await order("night").waitFor();
    await order("build-32").evaluate((e) => e.scrollIntoView({ block: "start" }));
    await shot("machines");
    await step("место — в его разговор", async () => { await press(order("p-7k2p").getByText("Импорт: разбор прайса")); await field.waitFor(); if (!/price-import@p-7k2p/.test(page.url())) throw new Error(page.url()); });
    await go("#/fleet/machines");
    await step("новая сессия на спящей", async () => { await press(order("night").getByRole("button", { name: "Новая сессия" })); await task.waitFor(); if (!(await page.getByRole("radio", { name: /^night · спит/ }).isChecked())) throw new Error("night не выбрана"); });
    await step("отдельное место", async () => { await press(chip("aws ·")); await page.getByLabel("Репозиторий").first().waitFor(); });
    await step("размер", async () => { await press(page.locator("input[value^=\"small ·\"]")); await press(page.getByRole("option", { name: /^large/ })); });
    await page.getByLabel("Репозиторий").first().fill("acme/site");
    await page.keyboard.press("Escape");
    await task.fill("Разбери прайс");
    await page.getByLabel("Имя", { exact: true }).fill("price");
    // модель по подписке без проекта: причина у поля, открыть нельзя
    await step("проект", async () => { /* подставлен по машине; то же имя ещё раз — снят */ await project(await page.getByRole("combobox", { name: "Проект" }).inputValue()); await page.getByText("Аккаунты даны только проектам").waitFor(); if (await page.getByRole("button", { name: /^Открыть/ }).isEnabled()) throw new Error("открыть можно"); await page.getByText("Аккаунты даны только проектам").scrollIntoViewIfNeeded(); await shot("no-project"); await project("Сайт"); await page.getByText("Аккаунты даны только проектам").waitFor({ state: "detached" }); });
    await shot("form");
    await step("открыть — поднимается — разговор", async () => { await open(); await page.getByText("Компьютер поднимается").waitFor(); await shot("rising"); await page.getByText("Сессия открывается").waitFor(); await field.waitFor(); await page.locator(".feed .me").getByText("Код: https://github.com/acme/site").waitFor(); await shot("talk"); });
    await go("#/new?project=site");
    await press(chip("aws ·"));
    await task.fill("Долгая задача");
    await page.getByLabel("Имя", { exact: true }).fill("stuck");
    await step("не встал — назад в форму", async () => { await open(); await page.getByText("Сессия не открылась").waitFor(); await shot("not-up"); if (touch && !(await page.getByRole("button", { name: "Назад" }).isVisible())) throw new Error("уйти некуда"); await press(page.getByRole("button", { name: "Вернуться к форме" })); await task.waitFor(); if ((await task.inputValue()) !== "Долгая задача") throw new Error("набранное потеряно"); });
    await ctx.close();
  }
}
await browser.close();
await server.close();
console.log(`снимков ${shots} · жестов ${done} из 28 · ошибок ${problems.length}`);
for (const p of problems) console.log("  " + p);
process.exit(problems.length || done !== 28 ? 1 : 0);

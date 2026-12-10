// Жесты и снимки страниц «Мастерской»: node docs/designs/workshop/shots.mjs [адрес=http://localhost:5397]
// Настоящий Chrome на моке флота, 1280 мышью и 390 пальцем, светлая и тёмная тема. Три жеста: открыть тикет с доски и вернуться,
// развернуть часть для машин, сменить проект — фабрика и обратно. Жест падает, когда экран ведёт себя не так.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("playwright-core");
const base = process.argv[2] ?? "http://localhost:5397";
const out = path.join(here, "shots");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const BOARDS = "/factory/arena", TICKET = "arena-w52";
const browser = await chromium.launch({ channel: "chrome" });
let bad = 0, done = 0, shots = 0;
for (const [w, h] of [[1280, 800], [390, 844]]) for (const theme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w < 500, colorScheme: theme, locale: "ru-RU" });
  page.setDefaultTimeout(9000);
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const phone = w < 500;
  const tap = (loc) => (phone ? loc.tap() : loc.click());
  const shot = async (name) => { await page.screenshot({ path: path.join(out, `${name}-${w}-${theme}.png`) }); if (name !== "fail") shots++; };
  const at = (p) => page.waitForFunction((x) => location.hash.slice(1) === x, p);
  const expect = (ok, what) => { if (!ok) throw new Error(what); };
  const step = async (label, fn) => { try { await fn(); done++; console.log(`✓ ${w} ${theme} · ${label}`); } catch (e) { bad++; await shot("fail"); console.log(`✗ ${w} ${theme} · ${label}: ${String(e.message).split("\n")[0]}`); } };
  const title = () => page.locator(".fhead h1").textContent();
  const pick = async (name) => { await tap(page.locator(".fhead").getByLabel("Проект").first()); await tap(page.getByRole("option", { name, exact: true })); };

  await page.goto(`${base}/?mock&still#${BOARDS}`);
  await step("открыть тикет с доски и вернуться", async () => {
    const tile = page.locator(`.wboards [data-ticket="${TICKET}"]`);
    await tile.waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "доски едут вбок");
    await shot("boards");
    await tap(tile);
    await at(`${BOARDS}/t/${TICKET}`);
    await page.locator(".wticket .wlines li.sys").first().waitFor();
    await tap(page.getByRole("button", { name: "Назад" }));
    await at(BOARDS);
    await tile.waitFor();
  });
  await step("развернуть часть для машин", async () => {
    await tap(page.locator(`.wboards [data-ticket="${TICKET}"]`));
    const machine = page.locator(".wticket details.wmachine");
    await machine.waitFor();
    expect(!(await machine.evaluate((el) => el.open)), "часть для машин открыта сразу");
    await shot("ticket");
    await tap(machine.locator("summary"));
    await machine.locator("pre").waitFor({ state: "visible" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "тикет едет вбок");
    await tap(page.getByRole("button", { name: "Назад" }));
    await at(BOARDS);
  });
  await step("сменить проект: фабрика и обратно в мастерскую", async () => {
    await pick("Инфра");
    await at("/factory/infra");
    await page.locator(".fhead h1", { hasText: "Фабрика" }).waitFor();
    await pick("Арена");
    await at(BOARDS);
    await page.locator(".wboards [data-board]").first().waitFor();
    expect(await title() === "Мастерская", "после возврата не мастерская");
  });
  await page.close();
}
await browser.close();
console.log(`жестов: ${done} из ${done + bad} · снимков: ${shots}`);
process.exit(bad ? 1 : 0);

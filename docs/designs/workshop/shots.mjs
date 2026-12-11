// Жесты и снимки страниц «Мастерской»: node docs/designs/workshop/shots.mjs [адрес=http://localhost:5397]
// Настоящий Chrome на моке флота, 1280 мышью и 390 пальцем, светлая и тёмная тема. Жесты: открыть тикет с доски и вернуться,
// развернуть часть для машин, сменить проект — фабрика и обратно; на вкладке «Панель» — открыть тикет из строки работника и вернуться,
// перейти в разговор сессии по позывному; открыть тикет о числе из книги и вернуться; пройти четыре вкладки подряд; заголовок тикета
// в 80 знаков стоит в шапке целиком. Жест падает, когда экран ведёт себя не так.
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

const BOARDS = "/factory/arena", TICKET = "arena-w52", PANEL = "/factory/arena/panel", WORKER = "move-owner@server", LONG = "arena-w41", BOOK = "/factory/arena/book", SETUP = "/factory/arena/setup", NUMBER = "crowd-deaths", ABOUT = "arena-w60";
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
  await step("панель: открыть тикет из строки работника и вернуться", async () => {
    await tap(page.getByRole("tab", { name: "Панель" }));
    await at(PANEL);
    const row = page.locator(`.wlist [data-worker="${WORKER}"]`);
    await row.waitFor();
    await page.locator('.wlist [data-worker="build"] [data-none]').waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "панель едет вбок");
    expect(await page.locator(".wlist button, .wlist input").count() === 0, "на панели есть кнопки");
    await shot("panel");
    await tap(row.locator(`[data-ticket="${TICKET}"]`));
    await at(`${BOARDS}/t/${TICKET}`);
    await page.locator(".wticket .wstate").waitFor();
    await tap(page.getByRole("button", { name: "Назад" }));
    await at(PANEL);
    await row.waitFor();
  });
  await step("панель: перейти в разговор сессии по позывному", async () => {
    await tap(page.locator(`.wlist [data-worker="${WORKER}"] a[data-holder]`));
    await at(`/work/${WORKER}`);
    await page.goBack();
    await at(PANEL);
    await page.locator(`.wlist [data-worker="${WORKER}"]`).waitFor();
  });
  await step("книга: открыть тикет о числе и вернуться", async () => {
    await tap(page.getByRole("tab", { name: "Книга" }));
    await at(BOOK);
    const row = page.locator(`.wlist [data-number="${NUMBER}"]`);
    await row.waitFor();
    await page.locator('.wlist [data-number="route-xp"] [data-late]').waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "книга едет вбок");
    expect(await page.locator(".wlist button, .wlist input").count() === 0, "в книге есть кнопки");
    await shot("book");
    await tap(row.locator(`[data-ticket="${ABOUT}"]`));
    await at(`${BOARDS}/t/${ABOUT}`);
    await page.locator(".wticket .wstate").waitFor();
    await tap(page.getByRole("button", { name: "Назад" }));
    await at(BOOK);
    await row.waitFor();
  });
  await step("пройти четыре вкладки подряд", async () => {
    const tab = (name) => tap(page.getByRole("tab", { name }));
    await tab("Доски");
    await at(BOARDS);
    await page.locator(".wboards [data-board]").first().waitFor();
    await tab("Панель");
    await at(PANEL);
    await page.locator(".wlist [data-worker]").first().waitFor();
    await tab("Книга");
    await at(BOOK);
    await page.locator(".wlist [data-number]").first().waitFor();
    await tab("Устройство");
    await at(SETUP);
    await page.locator('.wsetup [data-base="stats"] [data-silent]').waitFor();
    await page.locator(".wsetup [data-role]").first().waitFor();
    expect(await page.getByRole("tab", { name: "Устройство" }).getAttribute("aria-selected") === "true", "вкладка «Устройство» не выбрана");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "устройство едет вбок");
    expect(await page.locator(".wsetup button, .wsetup input, .wsetup select, .wsetup textarea").count() === 0, "на устройстве есть поля или кнопки");
    await shot("setup");
  });
  await step("заголовок тикета в 80 знаков стоит в шапке целиком", async () => {
    await page.goto(`${base}/?mock&still#${BOARDS}/t/${LONG}`);
    await page.locator(".wticket .wstate").waitFor();
    const h1 = page.locator(".steppage .pane-head h1");
    const text = await h1.textContent();
    expect([...text.slice(text.indexOf(" · ") + 3)].length === 80, `заголовок не в 80 знаков: ${text}`);
    // целиком — значит, ни по ширине, ни по высоте текст не выходит за свой блок, а блок — за экран
    expect(await h1.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight && el.getBoundingClientRect().right <= window.innerWidth && getComputedStyle(el).textOverflow !== "ellipsis"), "заголовок обрезан");
    if (phone) await shot("title");
  });
  await page.close();
}
await browser.close();
console.log(`жестов: ${done} из ${done + bad} · снимков: ${shots}`);
process.exit(bad ? 1 : 0);

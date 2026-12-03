// Снимки и жесты дизайна «Кенсел: шесть недель лимита за месяц»: node docs/designs/plan-cancel/shots.mjs [папка=shots] [адрес=http://127.0.0.1:4911]
// Настоящий экран «Флот → План» на моке флота (из web/: npx vite --port 4911 --strictPort): календарь на пять недель,
// у аккаунта в плане — «оплачено до», кенсел, дни без подписки и платёж. На 1280 — мышью, на 390 — пальцем; светлая и тёмная тема.
// Жест падает, когда экран ведёт себя не так. Снимки светлой темы ложатся ещё и рядом со страницей дизайна.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://127.0.0.1:4911";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0;
for (const [w, h] of [[1280, 1100], [390, 844]]) for (const theme of ["light", "dark"]) {
  const wide = w > 860;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU", hasTouch: !wide });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const plan = page.locator('[data-card="plan"]'), info = plan.locator('[data-card="info"]');
  const cal = (name) => plan.locator(`.cal-row[data-account="${name}@example.com"]`);
  const press = (loc) => (wide ? loc.click() : loc.tap());
  const save = async (loc, name, copy) => {
    await page.mouse.move(0, 0);
    const file = path.join(out, `${name}-${w}-${theme}.png`);
    await loc.screenshot({ path: file });
    if (copy && theme === "light") fs.copyFileSync(file, path.join(here, `${name}-${w}.png`));
  };
  const gesture = async (name, run) => {
    total++;
    try { await run(); console.log(`✓ ${w} ${theme} · ${name}`); }
    catch (e) { bad++; console.log(`✗ ${w} ${theme} · ${name}: ${String(e.message).split("\n")[0]}`); }
  };

  await page.goto(`${base}/?mock&still#/fleet/plan`);
  await plan.locator(".cal-row[data-account]").first().waitFor();
  const tall = Math.ceil(await plan.evaluate((e) => e.getBoundingClientRect().height)) + 300;
  if (tall > h) await page.setViewportSize({ width: w, height: tall });
  await save(plan, "plan", true);

  await gesture("нажатие на $ — пояснение платежа; «Оплатил и отменил» — у имени новое число", async () => {
    const row = cal("anya"), was = await row.locator("[data-paid]").textContent();
    await press(row.locator('[data-mark="pay"]'));
    await info.locator('[data-act="paid-now"]').waitFor();
    if (!(await info.textContent()).includes("anya · платёж $200")) throw new Error("пояснение не о платеже anya");
    await save(info, "pay", true);
    await press(info.locator('[data-act="paid-now"]'));
    await page.waitForFunction(([sel, old]) => document.querySelector(sel)?.textContent !== old, [`.cal-row[data-account="anya@example.com"] [data-paid]`, was]);
    if (!/^до \d/.test(await row.locator("[data-paid]").textContent())) throw new Error("у имени нет «до»");
  });

  await gesture("нажатие на «нужен срок» — поле «платёж был»; записанный час даёт срок и отметку кенсела", async () => {
    const row = cal("lab");
    if ((await row.locator("[data-paid]").textContent()) !== "нужен срок") throw new Error("у lab срок уже есть");
    await press(row.locator("[data-paid]"));
    const field = info.locator('input[type="datetime-local"]');
    await field.waitFor();
    await save(info, "paid", true);
    const d = new Date(Date.now() - 20 * 24 * 3_600_000);
    await field.fill(new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
    await press(info.locator('[data-act="paid-set"]'));
    await row.locator('[data-mark="cancel"]').waitFor();
    if (!/^до \d/.test(await row.locator("[data-paid]").textContent())) throw new Error("у имени нет «до»");
  });

  await save(plan, "plan-after", false);
  if (errors.length) { bad++; console.log(`✗ ${w} ${theme} · ошибки страницы: ${errors.join("; ")}`); }
  await page.close();
}
await browser.close();
console.log(`жестов ${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

// Жесты и снимки «Страница узнаёт об изменении», шаг форм: node docs/designs/page-feed/shots.mjs [адрес=http://localhost:5392]
// Настоящий Chrome на моке флота, 1280 мышью и 390 пальцем, светлая и тёмная тема. Три жеста на форме цен и три на правилах
// прокси: правка поверх чужой записи, «взять новое», «записать своё». Чужую запись делает запрос мимо формы — как вторая
// форма на другом устройстве. Жест падает, когда экран ведёт себя не так. Снимки: настройки, наблюдение, документ.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("playwright-core");
const base = process.argv[2] ?? "http://localhost:5392";
const out = path.join(here, "shots");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const MOVED = "Настройка изменилась на флоте";
const browser = await chromium.launch({ channel: "chrome" });
let bad = 0, done = 0;
for (const [w, h] of [[1280, 800], [390, 780]]) for (const theme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w < 500 });
  page.setDefaultTimeout(9000);
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const phone = w < 500;
  const tap = (loc) => (phone ? loc.tap() : loc.click());
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${w}-${theme}.png`) });
  const expect = (ok, what) => { if (!ok) throw new Error(what); };
  const step = async (label, fn) => { try { await fn(); done++; console.log(`✓ ${w} ${theme} · ${label}`); } catch (e) { bad++; await shot("fail"); console.log(`✗ ${w} ${theme} · ${label}: ${String(e.message).split("\n")[0]}`); } };
  const to = async (hash) => { await page.goto(`${base}/?mock&still#${hash}`); };
  /** Запрос мимо формы: тот же флот, другое устройство. */
  const call = (name, input) => page.evaluate(async ([n, i]) => (await import("/src/api.ts")).api.call({ name: n }, i), [name, input]);
  const moved = page.getByText(MOVED);
  const write = (field, value) => (phone ? field.tap() : field.click()).then(() => field.fill(value));

  // форма цен
  await to("/settings/fleet");
  const price = (model) => page.getByLabel(`Ввод: ${model}`, { exact: true });
  const otherPrice = async (model, input) => { const { prices } = await call("prices.get", {}); await call("prices.set", { prices: { ...prices, [model]: { ...prices[model], input } } }); };
  await price("glm").waitFor();
  await shot("1-fleet");
  await step("цены · правка поверх чужой записи: строка выбора, «Сохранить» у цен нет", async () => {
    await write(price("claude-sonnet"), "5");
    await otherPrice("glm", 77);
    await moved.waitFor();
    expect(await price("claude-sonnet").inputValue() === "5" && await price("glm").inputValue() !== "77", "черновик человека не на месте");
    expect(await page.getByRole("button", { name: "Сохранить" }).count() === 1, "кнопка «Сохранить» у цен осталась");
    await moved.scrollIntoViewIfNeeded();
    await shot("2-fleet-moved");
  });
  await step("цены · «взять новое»: цены флота, запись не ушла", async () => {
    await tap(page.getByRole("button", { name: "Взять новое" }));
    await moved.waitFor({ state: "detached" });
    expect(await price("glm").inputValue() === "77" && await price("claude-sonnet").inputValue() !== "5", "форма не взяла цены флота");
    expect((await call("prices.get", {})).prices["claude-sonnet"].input !== 5, "черновик записан без выбора");
  });
  await step("цены · «записать своё»: на флоте черновик человека", async () => {
    await write(price("claude-sonnet"), "6");
    await otherPrice("glm", 88);
    await moved.waitFor();
    await tap(page.getByRole("button", { name: "Записать своё" }));
    await moved.waitFor({ state: "detached" });
    const { prices } = await call("prices.get", {});
    expect(prices["claude-sonnet"].input === 6 && prices.glm.input === 77, `на флоте не черновик: ${JSON.stringify(prices)}`);
    await shot("3-fleet-kept");
  });

  // правила прокси
  await to("/settings/proxy");
  const rule = (name) => page.getByLabel(`Правило «${name}» включено`, { exact: true });
  const otherRules = async (change) => { const { rules } = await call("rewrite.get", {}); await call("rewrite.set", { rules: rules.map(change) }); };
  // выключатель Mantine — поле под дорожкой: нажимают дорожку
  const flip = (name) => tap(rule(name).locator("xpath=ancestor::*[contains(@class,'mantine-Switch-root')][1]").locator(".mantine-Switch-track"));
  await rule("Номера карт").waitFor();
  await shot("4-proxy");
  await step("правила · правка поверх чужой записи: строка выбора, «Сохранить» нет", async () => {
    await flip("Номера карт");
    await page.getByText("Есть несохранённые правки").waitFor();
    await otherRules((r) => (r.name === "Номера карт" ? r : { ...r, on: r.on === false }));
    await moved.waitFor();
    expect(await page.getByRole("button", { name: "Сохранить" }).count() === 0, "кнопка «Сохранить» осталась");
    expect(await rule("Номера карт").isChecked(), "черновик человека не на месте");
    await moved.scrollIntoViewIfNeeded();
    await shot("5-proxy-moved");
  });
  await step("правила · «взять новое»: список флота, запись не ушла", async () => {
    await tap(page.getByRole("button", { name: "Взять новое" }));
    await moved.waitFor({ state: "detached" });
    expect(!(await rule("Номера карт").isChecked()), "форма не взяла правила флота");
    expect((await call("rewrite.get", {})).rules.find((r) => r.name === "Номера карт").on === false, "черновик записан без выбора");
  });
  await step("правила · «записать своё»: на флоте черновик человека", async () => {
    await flip("Номера карт");
    await otherRules((r) => (r.name === "Номера карт" ? { ...r, pattern: r.pattern + "x" } : r));
    await moved.waitFor();
    const mine = await call("rewrite.get", {}).then((x) => x.rules.find((r) => r.name === "Номера карт").pattern.slice(0, -1));
    await tap(page.getByRole("button", { name: "Записать своё" }));
    await moved.waitFor({ state: "detached" });
    const now = (await call("rewrite.get", {})).rules.find((r) => r.name === "Номера карт");
    expect(now.on === true && now.pattern === mine, `на флоте не черновик: ${JSON.stringify(now)}`);
    await shot("6-proxy-kept");
  });

  // наблюдение: ряды с окном на момент запроса; документ: рамка страницы
  await to("/observe/series");
  await page.locator(".recharts-surface").first().waitFor();
  await shot("7-observe");
  await to("/docs/bot/page/flow-bug");
  await page.locator("iframe.siteframe").waitFor();
  await page.frameLocator("iframe.siteframe").locator("body *").first().waitFor();
  await shot("8-doc");
  await page.close();
}
await browser.close();
console.log(`жестов: ${done} из ${done + bad}`);
process.exit(bad ? 1 : 0);

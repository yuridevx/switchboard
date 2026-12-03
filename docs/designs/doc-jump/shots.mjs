// Жесты и снимки «Из работы в документ и обратно»: node docs/designs/doc-jump/shots.mjs [адрес=http://localhost:5391]
// Настоящий Chrome на моке флота, 1280 мышью и 390 пальцем, светлая и тёмная тема. Три жеста: нажатие адреса документа
// в ленте, возврат кнопкой, возврат «Назад» браузера. Жест падает, когда экран ведёт себя не так.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("playwright-core");
const base = process.argv[2] ?? "http://localhost:5391";
const out = path.join(here, "shots");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const SESSION = "show@server", ADDR = "page/flow-bug", DOC = "/docs/bot/page/flow-bug", WORK = `/work/${SESSION}`;
const browser = await chromium.launch({ channel: "chrome" });
let bad = 0, done = 0;
// лента ниже своего содержимого: место, с которого человек уходит, — не конец ленты
for (const [w, h] of [[1280, 430], [390, 480]]) for (const theme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w < 500 });
  page.setDefaultTimeout(9000);
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const phone = w < 500;
  const tap = (loc) => (phone ? loc.tap() : loc.click());
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${w}-${theme}.png`) });
  const hash = () => page.evaluate(() => location.hash.slice(1));
  const feed = page.locator(phone ? ".feed" : ".pane.detail .feed, .conv .feed").first();
  const link = feed.locator(`a.addr[data-addr="${ADDR}"]`);
  const top = () => feed.evaluate((el) => el.scrollTop);
  const expect = (ok, what) => { if (!ok) throw new Error(what); };
  const step = async (label, fn) => { try { await fn(); done++; console.log(`✓ ${w} ${theme} · ${label}`); } catch (e) { bad++; await shot("fail"); console.log(`✗ ${w} ${theme} · ${label}: ${String(e.message).split("\n")[0]}`); } };
  /** Лента встаёт на место посередине: адрес виден, до конца ленты далеко. */
  const place = async () => {
    await link.waitFor();
    const at = await feed.evaluate((el) => { el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 140); return { top: el.scrollTop, room: el.scrollHeight - el.clientHeight }; });
    expect(at.room - at.top > 80 && at.top > 0, `лента не прокручивается: место ${at.top} из ${at.room}`);
    await link.scrollIntoViewIfNeeded();
    return top();
  };
  const toDoc = async () => {
    await tap(link);
    await page.waitForFunction((d) => location.hash.slice(1) === d, DOC);
    if (phone) await page.locator(`.tphead [data-back="${SESSION}"]`).waitFor();
    else await page.locator(".tchat .mono", { hasText: SESSION }).waitFor();
  };
  const backAt = async (was) => {
    await page.waitForFunction((p) => location.hash.slice(1) === p, WORK);
    await link.waitFor();
    await page.waitForFunction(([sel, t]) => { const el = document.querySelector(sel); return !!el && Math.abs(el.scrollTop - t) <= 2; }, [".feed", was]);
  };
  await page.goto(`${base}/?mock&still#${WORK}`);
  let was = 0;
  await step("нажатие адреса: документ открыт, эта сессия — рабочая", async () => {
    was = await place();
    await shot("1-feed");
    await toDoc();
    expect(await hash() === DOC, "адрес экрана не документ");
    await shot("2-doc");
  });
  await step("возврат кнопкой: та же сессия, то же место ленты", async () => {
    await tap(phone ? page.locator(".tphead [data-back]") : page.locator(".tchat a.tfull"));
    await backAt(was);
    await shot("3-back");
  });
  await step("возврат «Назад» браузера: та же сессия, то же место ленты", async () => {
    was = await place();
    await toDoc();
    await page.goBack();
    await backAt(was);
  });
  await page.close();
}
await browser.close();
console.log(`жестов: ${done} из ${done + bad}`);
process.exit(bad ? 1 : 0);

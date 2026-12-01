// Телефон не листается вбок: node docs/designs/doc-review/sideways.mjs [адрес=http://localhost:4891]
// Настоящая страница на моке флота, телефон 390 × 844, палец. По каждому экрану: страница не шире окна, и ни одна область
// экрана не едет вбок — ни своей прокруткой, ни под пальцем (жест пальцем влево по середине экрана ничего не сдвигает).
// Вбок листается только то, что для этого сделано: полоса плиток разбора, таблица и блок кода в своей рамке.
// Каждая проверка может упасть.
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const base = process.argv[2] ?? "http://localhost:4891";
/** Что листается вбок намеренно. */
const ALLOWED = ".dkstrip, .table-wrap, .md pre, .md table, pre, .mantine-ScrollArea-viewport, .mantine-Tabs-list, textarea";
const SCREENS = [
  ["работа", "#/work"], ["разговор", "#/work/show@server"], ["новая сессия", "#/new"], ["документы: разбор", "#/docs/bot/page/wait"],
  ["документы: место", "#/docs/bot/at"], ["документы: документ", "#/docs/bot/page/charter"], ["документы: журнал", "#/docs/bot/page/log"],
  ["документы: сессия", "#/docs/bot/page/session"], ["фабрика", "#/factory"], ["флот", "#/fleet"], ["настройки", "#/settings"],
  ["архив", "#/archive"], ["расход", "#/spend"], ["наблюдение", "#/observe"], ["ещё", "#/more"], ["найти", "#/find"],
];

const browser = await launchBrowser();
let bad = 0, total = 0;
const check = (name, ok, got) => { total++; if (!ok) { bad++; console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`); } };

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: "ru-RU" });
ctx.setDefaultTimeout(30_000);
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await page.addInitScript(() => localStorage.setItem("sb2.ui.docs.project", '"bot"'));

/** Области, что едут вбок: у которых есть куда и прокрутка не закрыта. В рамках страниц сайта — то же. */
const wide = (allowed) => {
  const out = [];
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).slice(0, 3).join(".") : ""}`;
  for (const e of document.querySelectorAll("*")) {
    if (e.scrollWidth <= e.clientWidth + 1 || e.clientWidth === 0) continue;
    const o = getComputedStyle(e).overflowX;
    const scrolls = e === document.documentElement || e === document.body ? o !== "hidden" && o !== "clip" : o === "auto" || o === "scroll";
    // область прокрутки экрана, у которой содержимое шире, — тоже находка: закрытая вбок прокрутка его обрезает
    const cut = o === "hidden" && e.matches(".scroll, .pane, .main, .page");
    if ((scrolls || cut) && !e.closest(allowed)) {
      const right = e.getBoundingClientRect().right, over = [...e.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > right + 1 && x.clientWidth > 0 && !x.closest(allowed)).slice(0, 3).map(name);
      out.push(`${name(e)} ${e.scrollWidth}>${e.clientWidth} ← ${over.join(", ")}`);
    }
  }
  return out;
};
/** Палец ведёт влево по середине экрана: что сдвинулось вбок. */
const swipe = async () => {
  const at = async () => page.evaluate(() => [scrollX, visualViewport?.offsetLeft ?? 0, ...[...document.querySelectorAll("*")].filter((e) => e.scrollLeft > 0 && !e.closest(".dkstrip, .table-wrap, pre, textarea")).map((e) => e.className || e.tagName)]);
  const y = 420;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 330, y }] });
  for (const x of [280, 220, 160, 100, 60]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  return (await at()).filter((v) => v !== 0);
};

for (const [word, hash] of SCREENS) {
  await page.goto(`${base}/?mock&still${hash}`);
  await page.waitForFunction(() => document.querySelector(".main")?.textContent?.trim().length > 0 && !document.querySelector(".main .mantine-Loader-root"));
  await page.evaluate(() => document.fonts.ready);
  const doc = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(`${word}: страница не шире телефона`, doc <= 0, doc);
  const own = await page.evaluate(wide, ALLOWED);
  check(`${word}: ни одна область не едет вбок`, own.length === 0, own.slice(0, 6));
  for (const f of page.frames().filter((x) => x !== page.mainFrame() && x.url().includes("/mock-site/") && !x.url().includes("thumb=1"))) {
    const inner = await f.evaluate(wide, ALLOWED).catch(() => []);
    check(`${word}: страница документа в рамке не едет вбок`, inner.length === 0, inner.slice(0, 4));
  }
  const moved = await swipe();
  check(`${word}: палец влево ничего не сдвигает`, moved.length === 0, moved);
}
const view = await page.evaluate(() => document.querySelector("meta[name=viewport]")?.content ?? "");
check("окно страницы не увеличивается само при вводе: maximum-scale=1", /maximum-scale=1(\D|$)/.test(view), view);

await browser.close();
console.log(`вбок: ${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

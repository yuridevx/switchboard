// Снимки и жесты шага «Страница» дизайна «Gemini во флоте»: node docs/designs/v2-gemini/shots.mjs
// Настоящая страница на моке флота (сборка, preview, адрес ?still): экран «Флот → Аккаунты» — аккаунты Claude и Antigravity одним языком строк.
// Снимки — рядом со страницей дизайна: accounts-<ширина>-<тема>.png, 1280 и 390, светлая и тёмная тема.
// Жесты — мышью на 1280 и пальцем на 390, по пять на ширину; каждый ждёт сигнал страницы и падает, когда экран ведёт себя не так:
// режим канала Gemini, «все сюда» канала «Claude и GPT», режим канала Fable у аккаунта Claude, проект к аккаунту Antigravity и обратно,
// модель Gemini в списке моделей новой сессии. В конце — число прошедших жестов; упал хоть один или экран едет вбок — код выхода 1.
// Порт и папка сборки — из окружения (SHOTS_PORT, SHOTS_DIST): два прогона рядом не мешают друг другу.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..", "..", "..", "web");
const port = Number(process.env.SHOTS_PORT ?? 4827);
const dist = process.env.SHOTS_DIST ?? fs.mkdtempSync(path.join(os.tmpdir(), "sb-gemini-shots-"));

await build({ root: web, logLevel: "error", build: { outDir: dist, emptyOutDir: true } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const base = `http://localhost:${port}/?still`;

const G = "yuri.g", LAB = "lab.g";
// браузер — только через обвязку: на Windows установленный Chrome запирает вход пользователя в систему
const browser = await launchBrowser();
const problems = [];
let passed = 0, total = 0, shots = 0;

for (const [w, h] of [[1280, 900], [390, 844]]) for (const theme of ["light", "dark"]) {
  const wide = w > 860, hand = wide ? "мышь" : "палец";
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU", hasTouch: !wide });
  await ctx.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));

  const card = page.locator('[data-card="accounts"]');
  const chan = (short, ch) => card.locator(`[data-channel="${short}/${ch}"]`);
  const radio = (short, ch, word) => chan(short, ch).getByRole("radio", { name: word });
  const chip = (project, short) => card.locator(`[role="switch"][aria-label="${project} · ${short}"]`);
  const press = (loc) => (wide ? loc.click() : loc.tap());
  /** Ждёт элемент страницы; не дождался — красный жест называет, чего ждал. */
  const need = (loc, word) => loc.waitFor().catch(() => { throw new Error(`не дождался: ${word}`); });
  /** Экран с нуля: мок флота живёт в памяти страницы — перезагрузка возвращает его к началу, жесты не зависят друг от друга. */
  const open = async (hash, ready) => {
    await page.goto(`${base}#${hash}`);
    await page.reload();
    if (!(await page.evaluate(() => !!window.__mock))) throw new Error("страница собрана не на моке флота");
    await need(ready, `экран ${hash}`);
  };
  /** Аккаунты открыты: числа машины пришли — строка негодного входа Antigravity на месте. */
  const accounts = () => open("/fleet/accounts", card.locator('.cp-row.bad[data-account="ops.g@example.com"]'));
  /** Что сейчас показывает рычаг канала: режим, число сессий, доступна ли «все сюда», заштрихован ли его отрезок полосы. */
  const lever = (short, ch) => chan(short, ch).evaluate((el) => ({
    mode: el.dataset.mode, checked: [...el.querySelectorAll('[role="radio"][aria-checked="true"]')].map((r) => r.getAttribute("aria-label")).join(),
    n: el.querySelector(".chan-n").textContent, pull: !el.querySelector(".pull").disabled, hatched: !!el.closest(".cp-row").querySelector(`.seg.off[data-ch="${el.dataset.ch}"]`),
  }));
  /** Ждёт, пока рычаг покажет нужное; не дождался — красный жест со словами «ждал» и «видел». */
  const expectLever = async (short, ch, want) => {
    const sel = `[data-card="accounts"] [data-channel="${short}/${ch}"]`;
    await page.waitForFunction(([s, x]) => {
      const el = document.querySelector(s);
      if (!el) return false;
      const now = { mode: el.dataset.mode, n: el.querySelector(".chan-n").textContent, pull: !el.querySelector(".pull").disabled };
      return Object.entries(x).every(([k, v]) => now[k] === v);
    }, [sel, want]).catch(async () => { throw new Error(`${short}/${ch}: ждал ${JSON.stringify(want)}, видел ${JSON.stringify(await lever(short, ch).catch(() => "рычага нет"))}`); });
    return lever(short, ch);
  };
  const expectChip = (project, short, on) => chip(project, short).and(card.locator(`[aria-checked="${on}"]`)).waitFor().catch(async () => { throw new Error(`плашка «${project} · ${short}»: ждал ${on}, видел ${await chip(project, short).getAttribute("aria-checked").catch(() => "плашки нет")}`); });
  /** Ничего не едет вбок: ни страница, ни блок внутри неё. */
  const sideways = () => page.evaluate(() => {
    const over = document.documentElement.scrollWidth - window.innerWidth;
    const inner = [...document.querySelectorAll("body *")].filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && /(auto|scroll)/.test(getComputedStyle(el).overflowX) && !el.closest("[aria-hidden=true]")).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 2).join(".")} ${el.scrollWidth}>${el.clientWidth}`);
    return [...(over > 0 ? [`страница шире окна на ${over}px`] : []), ...inner.slice(0, 4)];
  });
  const gesture = async (label, fn) => {
    total++;
    try {
      await fn();
      if (errors.length) throw new Error("ошибка страницы: " + errors.splice(0).join(" | "));
      const side = await sideways();
      if (side.length) throw new Error("едет вбок: " + side.join("; "));
      passed++;
      console.log(`✓ ${w} ${hand} · ${label}`);
    } catch (e) {
      errors.length = 0;
      console.log(`✗ ${w} ${hand} · ${label} · ${String(e.message).split("\n")[0]}`);
    }
  };

  /* ===== Снимок: секция «Gemini» в окне, рядом — секция Claude и проекты ===== */
  try {
    await accounts();
    const side = await sideways();
    for (const s of side) problems.push(`снимок ${w} ${theme}: едет вбок ${s}`);
    // строки не разъехались: у аккаунта Antigravity две строки одна под другой, полосы недель начинаются на одной вертикали
    const [top, sub] = await Promise.all([chan(G, "gemini"), chan(G, "3p")].map((l) => l.evaluate((el) => { const r = el.closest(".cp-row"), b = r.querySelector(".wbar").getBoundingClientRect(); return { y: r.getBoundingClientRect().top, bar: Math.round(b.left), width: Math.round(b.width) }; })));
    if (!(sub.y > top.y) || sub.bar !== top.bar || sub.width !== top.width) problems.push(`снимок ${w} ${theme}: строки каналов ${G} разъехались — ${JSON.stringify({ top, sub })}`);
    await card.locator('[data-section="accounts"][data-kind="gemini"]').evaluate((el, block) => el.scrollIntoView({ block }), wide ? "center" : "start");
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))));
    await page.screenshot({ path: path.join(here, `accounts-${w}-${theme}.png`) });
    shots++;
    if (errors.length) problems.push(`снимок ${w} ${theme}: ошибка страницы: ${errors.splice(0).join(" | ")}`);
  } catch (e) {
    problems.push(`снимок ${w} ${theme}: ${String(e.message).split("\n")[0]}`);
  }

  /* ===== Жесты: один раз на ширину ===== */
  if (theme === "light") {
    await gesture("режим канала Gemini: «Выключен» у yuri.g — рычаг встал, отрезок полосы заштрихован, «все сюда» недоступна, две сессии канала — на lab.g; канал «Claude и GPT» не тронут", async () => {
      await accounts();
      await expectLever(G, "gemini", { mode: "first", n: "2", pull: true });
      await expectLever(LAB, "gemini", { mode: "auto", n: "" });
      await press(radio(G, "gemini", "Выключен"));
      const now = await expectLever(G, "gemini", { mode: "off", n: "", pull: false });
      if (now.checked !== "Выключен" || !now.hatched) throw new Error(`рычаг выключенного канала: ${JSON.stringify(now)}`);
      await expectLever(LAB, "gemini", { mode: "auto", n: "2" });
      await expectLever(G, "3p", { mode: "auto", n: "", pull: true });
      await expectLever(LAB, "3p", { mode: "auto", n: "1" });
    });

    await gesture("«все сюда» канала «Claude и GPT» у yuri.g — сессия канала перешла с lab.g; сессии канала Gemini и режимы на месте", async () => {
      await accounts();
      await expectLever(LAB, "3p", { mode: "auto", n: "1" });
      await expectLever(G, "3p", { mode: "auto", n: "", pull: true });
      await press(card.getByRole("button", { name: `${G} · Claude и GPT: все сюда` }));
      await expectLever(G, "3p", { mode: "auto", n: "1" });
      await expectLever(LAB, "3p", { mode: "auto", n: "" });
      await expectLever(G, "gemini", { mode: "first", n: "2" });
    });

    await gesture("режим канала Fable у аккаунта Claude: «Первым» у work — рычаг Fable встал, рычаг обычных моделей в той же строке не тронут", async () => {
      await accounts();
      await expectLever("work", "fable", { mode: "auto" });
      const other = await lever("work", "other");
      await press(radio("work", "fable", "Первым"));
      const now = await expectLever("work", "fable", { mode: "first" });
      if (now.checked !== "Первым") throw new Error(`отмечен режим «${now.checked}»`);
      await expectLever("work", "other", { mode: other.mode, n: other.n });
      // у аккаунта Claude оба рычага — в одной строке окна
      if (!(await chan("work", "fable").evaluate((el) => el.closest(".cp-row") === document.querySelector('[data-channel="work/other"]').closest(".cp-row")))) throw new Error("рычаги work стоят в разных строках");
    });

    await gesture("проект «Сайт» подключён к аккаунту Antigravity lab.g плашкой и снят той же плашкой; плашки соседей не тронуты", async () => {
      await accounts();
      await expectChip("Сайт", LAB, false);
      await press(chip("Сайт", LAB));
      await expectChip("Сайт", LAB, true);
      await expectChip("Сайт", G, false);
      await expectChip("Сайт", "crm", false);
      await expectChip("Инфра", LAB, false);
      await press(chip("Сайт", LAB));
      await expectChip("Сайт", LAB, false);
    });

    await gesture("новая сессия: модель Gemini из каталога Antigravity в списке моделей — стоит в поле, сессия на laptop открыта на провайдере gemini и аккаунте Antigravity", async () => {
      const field = page.getByLabel("Модель", { exact: true });
      await open("/new", field);
      // машину новой сессии выбирает человек: папка встаёт сама — последняя на этой машине
      await press(page.locator("label").filter({ hasText: /^laptop$/ }));
      await press(field);
      const list = page.locator('[role="listbox"][aria-label="Модели"]');
      await need(list.locator('[data-offer^="gemini/"]').first(), "модели каталога Antigravity в списке моделей");
      const offers = await list.locator('[data-offer^="gemini/"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-offer")));
      if (!offers.includes("gemini/gemini-4-neon-high") || !offers.includes("gemini/claude-sonnet-5-5-high")) throw new Error(`каталог Antigravity в списке: ${offers.join(", ") || "пусто"}`);
      await press(list.locator('[data-offer="gemini/gemini-4-neon-high"] .mp-pick'));
      await field.filter({ hasText: "Gemini 4 Neon (High)" }).waitFor().catch(async () => { throw new Error(`в поле модели: «${await field.textContent()}»`); });
      const start = page.getByRole("button", { name: "Открыть сессию" });
      await need(start.and(page.locator(":enabled")), "кнопка «Открыть сессию» доступна");
      await press(start);
      await page.waitForFunction(() => location.hash.startsWith("#/work/")).catch(() => { throw new Error("не дождался: адрес новой сессии"); });
      const row = await page.evaluate(() => { const s = window.__mock.state.sessions[decodeURIComponent(location.hash.slice("#/work/".length))]; return s && { key: s.spec.key, model: s.spec.model, account: s.account }; });
      if (row?.key !== "gemini" || row.model !== "gemini-4-neon-high" || row.account !== "yuri.g@example.com") throw new Error(`сессия открыта как ${JSON.stringify(row)}`);
    });
  }
  await ctx.close();
}

await browser.close();
await new Promise((done) => server.httpServer.close(done));
if (!process.env.SHOTS_DIST) fs.rmSync(dist, { recursive: true, force: true });
for (const p of problems) console.log(`✗ ${p}`);
console.log(`жесты: ${passed} из ${total} · снимки: ${shots} из 4`);
process.exit(passed === total && !problems.length && shots === 4 ? 0 : 1);

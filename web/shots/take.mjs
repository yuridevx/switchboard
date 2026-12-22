// Снимки экранов сборки страницы на моке флота: 1280 мышью и 390 пальцем, светлая и тёмная тема.
// Два снимка одного кода одинаковы до точки: часы страницы стоят, случайные числа — от одного зерна, движения нет, у каждого снимка своё
// чистое окно, а снимок делается, когда экран затих, — не через время.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { SCREENS } from "./screens.mjs";

const SIZES = [[1280, 800, "wide"], [390, 844, "narrow"]], SCHEMES = ["light", "dark"];
const AT = Date.parse("2026-12-22T12:00:00+03:00");
const QUIET_MS = 15_000; // предел: экран, который не затих, — замечание, а не вечное ожидание
const SHORT_MS = 3_000; // таймер длиннее — не ожидание экрана, а его жизнь: опрос, срок сообщения
/** Окон разом: снимок — это процессор, а машина бывает занята. */
const PAGES = Number(process.env.SHOTS_PAGES) || Math.max(2, Math.min(8, Math.floor(os.availableParallelism() / 2)));

/** Рисовать без видеокарты и целиком: частичная перерисовка и сглаживание по-своему дают разные точки на скруглениях. */
const STEADY = ["--disable-gpu", "--disable-partial-raster", "--disable-skia-runtime-opts", "--disable-lcd-text", "--force-color-profile=srgb", "--font-render-hinting=none"];

/** Начертания, которые зовёт index.html. */
const FACES = [...[400, 500, 600, 700].map((w) => `${w} 16px Onest`), ...[400, 600].map((w) => `${w} 16px "JetBrains Mono"`)];

/** В странице до её кода: тема, постоянные случайные числа и короткие таймеры по одному. Мок отвечает таймерами, и на занятой машине два ответа
 *  приходили то до отрисовки соседа, то после — лента вставала по-разному. Здесь следующий таймер срабатывает в порядке срока и только когда
 *  страница дорисовала предыдущий; самого срока никто не ждёт. */
function before({ scheme, short, at: today }) {
  localStorage.setItem("mantine-color-scheme-value", scheme);
  // часы стоят
  window.Date = class extends Date {
    constructor(...a) { super(...(a.length ? a : [today])); }
    static now() { return today; }
  };
  let seed = 7;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  Crypto.prototype.getRandomValues = (a) => (new Uint8Array(a.buffer, a.byteOffset, a.byteLength).forEach((_, i, b) => (b[i] = Math.random() * 256)), a);
  crypto.randomUUID = () => "00000000-0000-4000-8000-" + Math.floor(Math.random() * 2 ** 40).toString(16).padStart(12, "0");

  // правки экрана и части страницы, которые ещё грузятся
  let changes = 0;
  const loading = new Set();
  new MutationObserver((all) => {
    changes += all.length;
    for (const m of all) for (const n of m.addedNodes) if (n.nodeName === "LINK" && /modulepreload|stylesheet/.test(n.rel) && !n.sheet) loading.add(n);
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  // до окна загрузка части не всплывает: слушает документ
  for (const end of ["load", "error"]) document.addEventListener(end, (e) => loading.delete(e.target), true);

  const set = window.setTimeout.bind(window), clear = window.clearTimeout.bind(window);
  const queue = [];
  // номера — далеко от настоящих и не отрицательные: «таймера нет» библиотеки пишут как −1 и гасят его, не глядя
  let now = 0, last = 1e9, calm = 0;
  window.setTimeout = (fn, ms = 0, ...a) => {
    if (ms > short || typeof fn !== "function") return set(fn, ms, ...a);
    const t = { id: ++last, due: now + Math.max(0, ms || 0), run: () => fn(...a) };
    queue.push(t);
    queue.sort((x, y) => x.due - y.due || x.id - y.id);
    return t.id;
  };
  window.clearTimeout = (id) => {
    const at = queue.findIndex((t) => t.id === id);
    if (at >= 0) queue.splice(at, 1);
    else clear(id);
  };
  // часы стоят, и показать отсчёту нечего: его тик только перерисовал бы экран посреди чужого ответа
  window.setInterval = () => ++last;
  /** Страница поднялась: код пришёл, экран снял свой знак «занят», связь есть. Запись в рамке — документ загружен. */
  const ready = () => window !== top ? document.readyState === "complete" : !!document.querySelector("#root")?.childElementCount && !document.querySelector('[aria-busy="true"], [aria-label="подключаюсь"]');
  /** Кадр за кадром: экран два кадра не менялся и ничего не грузит — срабатывает следующий таймер. */
  const frame = (was) => requestAnimationFrame(() => requestIdleCallback(() => {
    const still = was === changes && !loading.size && document.fonts.status === "loaded" && [...document.images].every((i) => i.complete);
    calm = still ? calm + 1 : 0;
    const at = changes;
    if (calm >= 2 && queue.length) {
      const t = queue.shift();
      now = Math.max(now, t.due);
      calm = 0;
      // ошибка таймера — странице, как у настоящего; кадры идут дальше
      try { t.run(); } catch (e) { reportError(e); }
    }
    frame(at);
    // без предела неподвижная страница свободного времени не объявляет: кадров нет — нет и его
  }, { timeout: 100 }));
  frame(-1);
  /** Затих: страница поднялась, таймеров нет, и экран не меняется. Счёт кадров — с вопроса: покой до него не в счёт. */
  window.__ask = () => void (calm = 0);
  window.__calm = () => (queue.length || !ready() ? 0 : calm);
  /** Что держит экран — словами замечания. */
  window.__holds = () => [ready() ? "страница поднялась" : "страница не поднялась", `таймеров ${queue.length}`, `грузится ${loading.size}`, `шрифты ${document.fonts.status}`, `картинок без ответа ${[...document.images].filter((i) => !i.complete).length}`, `правок ${changes}`].join(", ");
}
const STILL = "*, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; caret-color: transparent !important }";

/** Свободный порт — один на команду: он часть адреса, который страница показывает, и у обеих сборок сравнения обязан совпасть. SHOTS_PORT — назвать свой. */
let free;
const freePort = () => process.env.SHOTS_PORT ? Promise.resolve(Number(process.env.SHOTS_PORT)) : new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });

/** Шрифты с сайта Google — один раз на команду, у обеих сборок сравнения одни и те же. На один и тот же адрес он изредка (1 ответ из 40, 22 дек.)
 *  отдаёт другой набор файлов: края букв у них свои, и половина сравнения, снятая на нём, отличалась на каждом экране. Не пришёл шрифт —
 *  снимать нечего: системный вместо него показал бы не ту страницу. */
const fonts = new Map();
const font = async (route) => {
  const url = route.request().url();
  if (!fonts.has(url)) fonts.set(url, route.fetch().then(async (r) => {
    if (!r.ok()) throw new Error(`ответ ${r.status()}`);
    return { status: r.status(), headers: r.headers(), body: await r.body() };
  }));
  try {
    await route.fulfill(await fonts.get(url));
  } catch (e) {
    lost.add(`шрифт не пришёл: ${new URL(url).host} — ${String(e.message).split("\n")[0]}`);
    await route.abort().catch(() => {});
  }
};
const lost = new Set();

/** Действие начинается с тихого экрана, прокрученного к своему месту: нажатие посреди отрисовки ставило ленту то так, то этак. Правило одно на
 *  все действия списка, поэтому стоит у самих нажатий Playwright, а не в каждой строке. */
const calm = new WeakMap();
function steady(locator) {
  const proto = Object.getPrototypeOf(locator);
  if (proto.steady) return;
  proto.steady = true;
  for (const name of ["click", "hover", "fill", "check", "press"]) {
    const act = proto[name];
    proto[name] = async function (...a) {
      const quiet = calm.get(this.page());
      await quiet?.();
      await this.scrollIntoViewIfNeeded();
      await quiet?.();
      return act.apply(this, a);
    };
  }
}

/** Снять экраны сборки dist в папку out. only — часть имени, несколько — через запятую. Ответ: снимки по именам «экран.ширина.тема», замечания и версия Chrome. */
export async function take({ dist, out, only = "" }) {
  const port = await (free ??= freePort());
  const server = await preview({ configFile: false, root: path.dirname(dist), preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
  const base = `http://localhost:${port}`;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  // на Windows системный Chrome на свежем профиле делает неудачный вход в систему: там — оболочка Chromium без окна, как в живых проверках
  const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome", args: STEADY });
  const problems = [], names = [];
  /** части, которые код страницы догружает сам: он называет их списком */
  const assets = path.join(dist, "assets"), entry = fs.readdirSync(assets).find((f) => /^index-.+\.js$/.test(f));
  const lazy = [...new Set(fs.readFileSync(path.join(assets, entry), "utf8").match(/assets\/[\w.-]+\.js/g))].filter((f) => !f.endsWith(entry)).map((f) => "/" + f);

  async function shot([name, route, act], [width, height, size], scheme) {
    const at = `${name}.${width}.${scheme}`, say = (what) => problems.push(`${at}: ${what}`);
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU", timezoneId: "Europe/Moscow", reducedMotion: "reduce", ...(size === "narrow" ? { hasTouch: true, isMobile: true } : {}) });
    try {
      await ctx.addInitScript(before, { scheme, short: SHORT_MS, at: AT });
      await ctx.route(/fonts\.(googleapis|gstatic)\.com/, font);
      const page = await ctx.newPage();
      // код страницы идёт, когда на месте шрифты и части, которые он догрузит сам: пришедшее позже первой раскладки сдвигает ленту, и встаёт она
      // каждый раз по-своему
      await page.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
        try {
          await page.waitForFunction(() => document.fonts.size > 0);
          await page.evaluate(([faces, urls]) => Promise.all([
            ...faces.map((f) => document.fonts.load(f, "Aя1")),
            ...urls.map((href) => new Promise((done) => document.head.append(Object.assign(document.createElement("link"), { rel: "modulepreload", href, onload: done, onerror: done })))),
          ]), [FACES, lazy]);
          await route.continue();
        } catch (e) {
          // шрифт не пришёл — прогон уже кончается отказом, и он назовёт причину сам
          if (!lost.size) throw e;
        }
      });
      page.setDefaultTimeout(8_000);
      const asked = new Set();
      page.on("request", (r) => asked.add(r));
      for (const end of ["requestfinished", "requestfailed"]) page.on(end, (r) => asked.delete(r));
      page.on("pageerror", (e) => say(e.message));
      page.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && say(`console: ${m.text().slice(0, 200)}`));
      /** Экран затих: таймеров нет, четыре кадра подряд на нём ничего не менялось, и сеть молчит. Запись в рамке — тоже экран. */
      const quiet = async () => {
        const till = Date.now() + QUIET_MS;
        do {
          // рамку с записью страница меняет целиком: ушедшая посреди вопроса — не ошибка, спрашивают новую
          for (const f of page.frames()) {
            await f.evaluate(() => window.__ask()).catch(() => {});
            await f.waitForFunction(() => window.__calm() >= 4, undefined, { timeout: Math.max(1, till - Date.now()) }).catch(() => {});
          }
        } while (asked.size && Date.now() < till);
        if (Date.now() >= till) say(`не затих за ${QUIET_MS / 1000} с: ${await page.evaluate(() => window.__holds())}, запросы: ${[...asked].map((r) => r.url().slice(0, 80)).join(" ") || "нет"}`);
      };
      calm.set(page, quiet);
      steady(page.locator("body"));
      // экран открывается, когда картина флота уже пришла: настоящая страница до неё экранов не показывает, а мок показывает
      const own = route.startsWith("path:");
      await page.goto(own ? base + route.slice(5) : `${base}/?still#/keys`);
      await page.addStyleTag({ content: STILL });
      await quiet();
      if (!own) {
        await page.evaluate((to) => void (location.hash = to), route);
        await quiet();
        // такого адреса у страницы больше нет — она уводит на «Работу», и снимок был бы не тот, что назван
        const at = decodeURIComponent(new URL(page.url()).hash);
        if (!at.startsWith("#" + route)) say(`страница ушла с ${route} на ${at.slice(1)}`);
      }
      const stays = await act?.(page, quiet).catch((e) => say(`действие: ${String(e.message).split("\n")[0]}`));
      // указатель — прочь: подсветка строки под ним зависит от того, успел ли экран сдвинуться. Действие просит оставить словом «hover»
      if (stays !== "hover") await page.mouse.move(0, 0);
      await quiet();
      for (const x of await page.evaluate(faults, size === "narrow")) say(x);
      await page.screenshot({ path: path.join(out, `${at}.png`), animations: "disabled", caret: "hide" });
      names.push(at);
    } catch (e) {
      say(String(e.message).split("\n")[0]);
    } finally {
      await ctx.close();
    }
  }

  const todo = SIZES.flatMap((s) => SCHEMES.flatMap((scheme) => SCREENS.filter(([name, , , size]) => only.split(",").some((x) => name.includes(x)) && (!size || size === s[2])).map((x) => [x, s, scheme])));
  await Promise.all(Array.from({ length: PAGES }, async () => { for (let t; !lost.size && (t = todo.shift()); ) await shot(...t); }));
  const chrome = browser.version();
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  if (lost.size) throw new Error([...lost].join("; "));
  return { names: names.sort(), problems: problems.sort(), chrome };
}

/** Что видно и без эталона: страница или блок едут вбок, срок у имени ресурса на «Плане» срезан. */
function faults(phone) {
  const over = document.documentElement.scrollWidth - window.innerWidth;
  const inner = phone ? [...document.querySelectorAll("body *")].filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && /(auto|scroll)/.test(getComputedStyle(el).overflowX) && !el.closest("[aria-hidden=true]")).map((el) => `.${String(el.className).split(" ").slice(0, 2).join(".")} ${el.scrollWidth}>${el.clientWidth}`) : [];
  const cut = [...document.querySelectorAll(".cal-paid")].filter((el) => el.getBoundingClientRect().width === 0 || el.scrollWidth > el.clientWidth).map((el) => el.textContent);
  return [...(over > 0 ? [`горизонтальная прокрутка ${over}px`] : []), ...inner.map((x) => `едет вбок ${x}`), ...(cut.length ? [`срок режется: ${cut.slice(0, 3).join(", ")}`] : [])];
}

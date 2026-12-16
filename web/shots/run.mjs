// Снимки экранов страницы на моке флота: 1440 и 390, светлая и тёмная тема. node shots/run.mjs [часть имени]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "..");
const out = path.join(web, "..", "docs", "ux", "shots");
const only = process.argv[2] ?? "";
fs.mkdirSync(out, { recursive: true });

// порт и папка сборки — из окружения: два прогона рядом не мешают друг другу (SHOTS_PORT, SHOTS_DIST)
const port = Number(process.env.SHOTS_PORT ?? 4821);
const dist = process.env.SHOTS_DIST ?? "dist";
await build({ root: web, logLevel: "error", build: { outDir: dist } });
const server = await preview({ root: web, preview: { port, strictPort: true }, build: { outDir: dist }, logLevel: "error" });
const base = `http://localhost:${port}/?still`;

const click = (text) => async (p) => void (await p.getByText(text, { exact: true }).first().click());
/** Вкладка панели сессии: панель после загрузки закрыта — её открывает кнопка ряда под полем ввода. */
const tab = (text) => async (p) => { await p.getByRole("button", { name: "Инспектор" }).first().click(); await p.getByText(text, { exact: true }).first().click(); };
const key = (k) => async (p) => void (await p.keyboard.press(k));

/** Разговор site@laptop в архиве после запросов флоту: на широком экране раскрыта его последняя точка. */
const archiveAfter = (frames) => async (p) => {
  await p.evaluate(async (fs) => { for (const [i, f] of fs.entries()) await window.__mock.transport.call({ id: "shot" + i, ...f }); }, frames);
  await p.evaluate(() => void (location.hash = "#/archive/talk-site@laptop"));
  await p.locator(".pane-head").getByText("site@laptop").first().waitFor();
  await p.locator(".insp .timeline .pt").first().click({ timeout: 1500 }).catch(() => {});
};

/** имя, путь, действия после загрузки, только широкий или только узкий */
const SHOTS = [
  ["inbox", "/inbox"],
  ["inbox-question", "/inbox/site-tests@laptop"],
  ["inbox-done", "/inbox/docs@laptop"],
  ["work", "/work"],
  ["work-session", "/work/site@laptop"],
  ["work-board", "/work", async (p) => { await p.getByLabel("Вид списка").first().click(); await p.getByText("Доска", { exact: true }).click(); await p.keyboard.press("Escape"); }, "wide"],
  ["work-view", "/work", async (p) => { await p.getByLabel("Вид списка").first().click(); await p.getByText("Список", { exact: true }).click({ timeout: 1500 }).catch(() => {}); await p.getByText("По машинам", { exact: true }).click(); }],
  ["work-tree", "/work", async (p) => { await p.getByLabel("Вид списка").first().click(); await p.getByText("По проектам", { exact: true }).click(); await p.keyboard.press("Escape"); await p.getByLabel("Фильтр списка").click(); await p.getByRole("menuitem", { name: "Все" }).click(); }],
  ["work-search", "/work", async (p) => { await p.getByRole("button", { name: "Поиск сессии" }).first().click(); await p.getByLabel("Поиск сессии").first().fill("e"); }],
  ["work-board-search", "/work", async (p) => { await p.getByLabel("Вид списка").first().click(); await p.getByText("Доска", { exact: true }).click(); await p.keyboard.press("Escape"); await p.getByRole("button", { name: "Поиск сессии" }).first().click(); await p.getByLabel("Поиск сессии").first().fill("e"); }, "wide"],
  ["session-permission", "/work/deploy@server"],
  ["session-plan", "/work/api@server"],
  ["session-form", "/work/forms@anya-pc"],
  ["session-failed", "/work/hotfix@laptop"],
  ["session-tool-open", "/work/docs@laptop", async (p) => void (await p.locator("button.tool").first().click().catch(() => {}))],
  ["session-pair-info", "/work/lead@laptop", async (p) => void (await p.getByRole("radiogroup", { name: "Кого показать" }).getByText("ведущий", { exact: true }).click()), "wide"],
  ["session-pair-log", "/work/lead@laptop", click("Журнал"), "wide"],
  ["session-pair", "/work/lead@laptop", async (p) => void (await p.getByRole("radiogroup", { name: "Кого показать" }).getByText("обе", { exact: true }).click()), "wide"],
  ["session-pair-phone", "/work/lead@laptop", async (p) => void (await p.getByRole("radiogroup", { name: "Кого показать" }).getByText("▸ ведомый", { exact: true }).click()), "narrow"],
  ["session-head-parts", "/work/site@laptop", async (p) => { await p.getByLabel("Ещё").first().click(); await p.getByText("Шапка", { exact: true }).hover(); await p.getByRole("menuitem", { name: "Машина" }).click(); }, "wide"],
  ["session-name", "/work/site@laptop", async (p) => void (await p.getByTitle("Назвать сессию").first().click()), "wide"],
  ["session-inspector-context", "/work/site@laptop", tab("Контекст"), "wide"],
  ["session-inspector-points", "/work/site@laptop", tab("Точки"), "wide"],
  ["session-model-menu", "/work/site@laptop", async (p) => void (await p.getByLabel("Модель").first().click()), "wide"],
  ["session-sheet", "/work/site@laptop", async (p) => void (await p.getByLabel("Инспектор").first().click()), "narrow"],
  ["session-offline", "/work/crawler@base2"],
  ["session-queued", "/work/site@laptop", async (p) => { const box = p.getByLabel("Сообщение сессии"); await box.fill("И подвал тоже проверь на 390"); await box.press("Enter"); }],
  ["session-focus", "/work/site@laptop", async (p) => { await p.getByLabel("Ещё").first().click(); await p.getByText("Фокус: только итоги ходов").click(); }, "wide"],
  ["session-background", "/work/ingest@server", async (p) => void (await p.getByText("Вывод", { exact: true }).first().click())],
  ["session-unable", "/work/coders-3@server", tab("Контекст"), "wide"],
  ["session-inspector-files", "/work/site@laptop", tab("Файлы"), "wide"],
  ["session-inspector-log", "/work/hotfix@laptop", click("Почему"), "wide"],
  ["session-deny", "/work/deploy@server", async (p) => void (await p.locator(".askcard:not(.inline)").getByText("Отклонить", { exact: true }).click())],
  ["session-denied", "/work/deploy@server", async (p) => { const card = p.locator(".askcard:not(.inline)"); await card.getByText("Отклонить", { exact: true }).click(); await card.getByPlaceholder("Почему нельзя").fill("не трогай dist"); await card.getByText("Отклонить", { exact: true }).click(); await p.locator("button.tool").last().click(); await p.getByText("Отклонено: не трогай dist").first().waitFor({ timeout: 20_000 }); }],
  ["session-commands", "/work/docs@laptop", async (p) => void (await p.getByLabel("Сообщение сессии").fill("/"))],
  ["inbox-answered", "/inbox/site-tests@laptop", async (p) => void (await p.locator(".askcard:not(.inline)").getByText("release/2.4", { exact: true }).click())],
  ["machine-offline", "/machine/base2"],
  ["machine-online", "/machine/server"],
  ["fleet-releases-confirm", "/fleet/releases", async (p) => { await p.getByText("Сборки", { exact: true }).click(); await p.getByText("Откатить флот сюда").first().click(); }],
  ["fleet-releases-builds", "/fleet/releases", async (p) => void (await p.getByText("Сборки", { exact: true }).click())],
  ["fleet-releases-picked", "/fleet/releases", async (p) => { await p.getByText("По машинам", { exact: true }).click(); await p.getByRole("checkbox", { name: "Выбрать laptop" }).check(); await p.getByRole("checkbox", { name: "Выбрать server" }).check(); await p.getByRole("button", { name: "Закрепить выбранные…" }).click(); }],
  ["archive-branch", "/archive/talk-site@laptop", async (p) => { await p.waitForTimeout(900); }],
  ["fleet-releases-rollout", "/fleet/releases", async (p) => { await p.getByText("Сборки", { exact: true }).click(); await p.getByText("Откатить флот сюда").first().click(); await p.getByRole("button", { name: "Откатить флот", exact: true }).click(); await p.waitForTimeout(1800); }],
  ["settings-passes-confirm", "/settings/passes", async (p) => void (await p.getByRole("button", { name: "Отозвать" }).nth(1).click())],
  ["archive-live", "/work", archiveAfter([])],
  ["new-session", "/work", key("n")],
  ["palette", "/inbox", async (p) => { await p.keyboard.press("Control+k"); await p.keyboard.type("site"); }, "wide"],
  ["keys", "/inbox", key("Shift+?"), "wide"],
  // сессия остановлена, но стоит на машине: «идёт» нет, путь в разговор и откат остались
  ["archive-stopped", "/work", archiveAfter([{ type: "session.stop", to: "site@laptop" }])],
  // сессия убрана, позывной заняла другая: запись архива не её — действий живой сессии нет
  ["archive-taken", "/work", archiveAfter([{ type: "session.remove", to: "site@laptop" }, { type: "session.open", to: "@laptop", spec: { name: "site", cwd: "~/projects/other", key: "claude", model: "claude-fable-5-2" } }])],
  ["archive", "/archive"],
  ["archive-search", "/archive", async (p) => { await p.getByLabel("Поиск по архиву").fill("шапка"); await p.waitForTimeout(500); }],
  ["archive-hit", "/archive", async (p) => { await p.getByLabel("Поиск по архиву").fill("шапка"); await p.waitForTimeout(600); await p.locator(".pane.list .row").first().click({ force: true }); await p.waitForTimeout(1200); }],
  ["archive-session", "/archive", async (p) => { await p.getByLabel("Поиск по архиву").fill("шапка"); await p.waitForTimeout(500); await p.locator(".pane.list .row").first().click(); }],
  ["spend", "/spend"],
  ["spend-down", "/spend", async (p) => { await p.evaluate(() => window.__mock.setAnalyticsDown(true)); await p.getByText("30 дней").click(); }],
  ["fleet-machines", "/fleet/machines"],
  ["fleet-add-machine", "/fleet/machines", click("Добавить машину"), "wide"],
  ["fleet-accounts", "/fleet/accounts"],
  ["fleet-accounts-all", "/fleet/accounts", async (p) => void (await p.getByRole("radio", { name: "Все ресурсы" }).click())],
  ["fleet-plan", "/fleet/plan"],
  ["fleet-plan-month", "/fleet/plan", async (p) => void (await p.getByRole("radio", { name: "5 недель" }).click())],
  ["fleet-plan-step", "/fleet/plan", async (p) => { await p.getByRole("radio", { name: "5 недель" }).click(); await p.locator('[data-mark="5x"]').first().click(); }],
  ["fleet-login", "/fleet/accounts", async (p) => { await p.getByRole("button", { name: "Войти", exact: true }).first().click(); await p.getByText("Получить ссылку входа").click(); }, "wide"],
  ["fleet-profiles", "/fleet/profiles"],
  ["fleet-releases", "/fleet/releases", async (p) => void (await p.getByText("По машинам", { exact: true }).click())],
  ["factory", "/factory/infra"],
  ["factory-lines", "/factory/sb"],
  ["factory-line", "/factory/sb/line/host/core"],
  ["factory-sparse", "/factory/research"],
  ["factory-backlog", "/factory/infra/backlog"],
  ["factory-inputs", "/factory/infra/inputs"],
  ["factory-map", "/factory/infra/map"],
  ["factory-map-stage", "/factory/infra/map", async (p) => void (await p.locator('[data-node="stage:code/build"]').click())],
  ["factory-ticket", "/factory/infra/t/infra-41"],
  ["factory-ticket-stop", "/factory/infra/t/infra-39"],
  ["factory-new", "/factory/infra/new"],
  ["observe", "/observe/refused"],
  ["observe-failed", "/observe/refused", async (p) => { await p.locator("tbody tr").first().click({ force: true }); }],
  ["observe-series", "/observe/series", async (p) => { await p.waitForTimeout(900); }],
  ["observe-series-week", "/observe/series", async (p) => { await p.getByText("7 дней", { exact: true }).click(); await p.waitForTimeout(1200); }],
  ["observe-ledger", "/observe/ledger"],
  ["observe-machine", "/observe/machine"],
  ["settings-people", "/settings/people"],
  ["settings-passes", "/settings/passes"],
  ["settings-alerts", "/settings/alerts"],
  ["settings-proxy", "/settings/proxy"],
  ["settings-github", "/settings/github"],
  ["more", "/inbox", click("Ещё"), "narrow"],
  // экраны второй волны: фильтры и проекты «Работы», аккаунты и ключи, профили, архив, настройки, согласие
  ["work-filters", "/work", async (p) => { await p.getByLabel("Фильтр списка").click(); await p.getByText("Свои фильтры…").click(); await p.getByText("Новый фильтр").click(); }],
  ["work-project-menu", "/work", async (p) => { await p.getByLabel("Вид списка").first().click(); await p.getByText("Список", { exact: true }).click(); await p.keyboard.press("Escape"); await p.getByLabel("Действия с проектом Сайт").click({ force: true }); }, "wide"],
  ["fleet-key-form", "/fleet/accounts", async (p) => { await p.getByLabel("Действия: ключ orca-glm").click(); await p.getByText("Изменить", { exact: true }).click(); }],
  ["fleet-key-remove", "/fleet/accounts", async (p) => { await p.getByLabel("Действия: ключ meta-muse").click(); await p.getByText("Удалить…").click(); }, "wide"],
  ["fleet-profiles-settings", "/fleet/profiles", async (p) => { await p.getByText("Веб", { exact: true }).click(); await p.getByText("Эксплуатация", { exact: true }).click(); await p.getByRole("button", { name: "Что в наборе" }).click({ timeout: 1500 }).catch(() => {}); await p.getByRole("tab", { name: "Настройки" }).click(); }],
  ["fleet-profiles-files", "/fleet/profiles", async (p) => void (await p.getByRole("tab", { name: "Файлы" }).click()), "wide"],
  ["fleet-profiles-repos", "/fleet/profiles", click("Репозитории")],
  ["fleet-machine-invite", "/fleet/machines", async (p) => { await p.getByText("Добавить машину").click(); await p.getByLabel("Имя машины").fill("tower"); await p.getByText("Выдать приглашение").click(); }, "wide"],
  ["fleet-machine-invite-scripts", "/fleet/machines", async (p) => { await p.getByText("Добавить машину").click(); await p.getByLabel("Имя машины").fill("mac-mini"); await p.getByText("Для скриптов", { exact: true }).click(); await p.getByText("macOS", { exact: true }).click(); await p.getByText("Выдать приглашение").click(); }, "wide"],
  ["machine-fire", "/machine/base2", click("Поднять её сессии на другой машине")],
  ["archive-point", "/archive/talk-site@laptop", async (p) => void (await p.locator(".insp .timeline .pt").nth(2).click()), "wide"],
  ["archive-raise", "/archive/talk-billing@laptop", async (p) => { await p.getByRole("button", { name: "Поднять…" }).click(); await p.getByText("Проверить папку").click(); }],
  ["archive-move", "/archive/talk-site@laptop", async (p) => { await p.getByLabel("Действия с разговором").click(); await p.getByText("Перенести на машину…").click(); }, "wide"],
  ["archive-calls", "/archive/talk-site@laptop", async (p) => { await p.getByLabel("Действия с разговором").click(); await p.getByText("Вызовы модели").click(); }],
  ["archive-delete", "/archive/talk-billing@laptop", async (p) => { await p.getByLabel("Действия с разговором").click(); await p.getByText("Удалить из архива…").click(); }, "wide"],
  ["archive-points-phone", "/archive/talk-site@laptop", click("Точки"), "narrow"],
  ["settings-people-menu", "/settings/people", async (p) => void (await p.getByLabel("Действия: Аня").click()), "wide"],
  ["settings-invite-qr", "/settings/passes", click("Выдать приглашение")],
  ["settings-telegram", "/settings/alerts", click("Привязать свой чат"), "wide"],
  ["settings-proxy-edit", "/settings/proxy", async (p) => { await p.getByText("Изменить", { exact: true }).nth(1).click(); await p.getByText("Проверить", { exact: true }).click(); }],
  ["settings-fleet", "/settings/fleet"],
  ["settings-device", "/settings/device"],
  ["consent", "path:/consent?still&client_id=https://claude.ai/oauth/client.json&redirect_uri=https://claude.ai/api/mcp/auth_callback&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&state=s1"],
  ["consent-refused", "path:/consent?still&client_id=https://claude.ai/oauth/client.json&redirect_uri=javascript:alert(document.domain)&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&state=s1"],
].filter(([name]) => name.includes(only));

// на Windows системный Chrome на свежем профиле делает неудачный вход в систему: там — оболочка Chromium без окна, как в живых проверках
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
const problems = [];
let n = 0;
for (const [w, h, size] of [[1440, 900, "wide"], [390, 844, "narrow"]]) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, locale: "ru-RU" });
    await ctx.addInitScript((s) => localStorage.setItem("mantine-color-scheme-value", s), scheme);
    for (const [name, route, act, onlySize] of SHOTS) {
      if (onlySize && onlySize !== size) continue;
      const page = await ctx.newPage();
      page.on("pageerror", (e) => problems.push(`${name} ${w} ${scheme}: ${e.message}`));
      page.on("console", (m) => m.type() === "error" && !/favicon|fonts\.g/.test(m.text()) && problems.push(`${name} ${w} ${scheme}: console: ${m.text().slice(0, 200)}`));
      await page.goto(route.startsWith("path:") ? `http://localhost:${port}${route.slice(5)}` : `${base}#${route}`);
      await page.waitForTimeout(900);
      try {
        if (act) await act(page);
      } catch (e) {
        problems.push(`${name} ${w} ${scheme}: действие: ${String(e.message).split("\n")[0]}`);
      }
      await page.waitForTimeout(500);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 0) problems.push(`${name} ${w} ${scheme}: горизонтальная прокрутка ${over}px`);
      // на телефоне вбок не должно ехать ничего: ни страница, ни отдельный блок внутри неё
      if (size === "narrow" && scheme === "light") {
        const inner = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && /(auto|scroll)/.test(getComputedStyle(el).overflowX) && !el.closest("[aria-hidden=true]")).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 2).join(".")} ${el.scrollWidth}>${el.clientWidth}`).slice(0, 4));
        for (const x of inner) problems.push(`${name} ${w}: едет вбок ${x}`);
      }
      // срок у имени ресурса на «Плане» не режется при любом имени: место уступает имя
      const cut = await page.evaluate(() => [...document.querySelectorAll(".cal-paid")].filter((el) => el.getBoundingClientRect().width === 0 || el.scrollWidth > el.clientWidth).map((el) => el.textContent));
      if (cut.length) problems.push(`${name} ${w} ${scheme}: срок режется: ${cut.slice(0, 3).join(", ")}`);
      await page.screenshot({ path: path.join(out, `${name}.${w}.${scheme}.png`) });
      n++;
      await page.close();
    }
    await ctx.close();
  }
}
await browser.close();
await new Promise((r) => server.httpServer.close(r));
console.log(JSON.stringify({ shots: n, problems }, null, 1));
process.exit(0);

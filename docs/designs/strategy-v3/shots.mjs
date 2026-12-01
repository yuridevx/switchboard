// Снимки и жесты дизайна «Давление вместо „выжечь“»: node docs/designs/strategy-v3/shots.mjs [папка=shots] [адрес=http://localhost:4897]
// Настоящие экраны раздела «Флот» на моке флота (из web/: npx vite --port 4897 --strictPort):
// «Claude» — рычаг канала из трёх режимов, открыт и у аккаунта в плане; строки в порядке давления;
// «План» — календарь: окна без «выжечь», у идущего окна аккаунта в плане черта темпа и номер очереди траты; выключатель «в плане» оставляет строку на месте со всеми окнами.
// На 1280 — мышью, на 390 — пальцем; светлая и тёмная тема. Снимки 1280 в светлой теме ложатся ещё и рядом со страницей дизайна.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4897";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0;
for (const [w, h] of [[1280, 1500], [390, 844]]) for (const theme of ["light", "dark"]) {
  const wide = w > 860;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU", hasTouch: !wide });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const claude = page.locator('[data-card="claude"]'), plan = page.locator('[data-card="plan"]');
  const chan = (name, ch) => claude.locator(`[data-channel="${name}/${ch}"]`);
  const cal = (name) => plan.locator(`.cal-row[data-account="${name}@example.com"]`);
  const info = plan.locator('[data-card="info"]');
  const press = (loc) => (wide ? loc.click() : loc.tap());
  const go = (hash) => page.evaluate((x) => (location.hash = x), hash);
  const order = () => plan.locator(".cal-row[data-account]").evaluateAll((els) => els.map((e) => e.getAttribute("data-account").split("@")[0]));
  const shot = async (card, name) => {
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))));
    await page.mouse.move(0, 0);
    await page.locator(".mantine-Tooltip-tooltip").waitFor({ state: "detached" });
    const file = path.join(out, `${name}-${w}-${theme}.png`);
    // на телефоне карточка выше окна, а прокручивает её своя область страницы: на время снимка окно вытягивается под карточку
    const tall = Math.ceil(await card.evaluate((e) => e.getBoundingClientRect().height)) + 300;
    if (tall > h) await page.setViewportSize({ width: w, height: tall });
    await card.screenshot({ path: file });
    if (tall > h) await page.setViewportSize({ width: w, height: h });
    if (w === 1280 && theme === "light") fs.copyFileSync(file, path.join(here, `${name}-1280-light.png`));
  };
  const step = async (label, fn) => {
    total++;
    try {
      await fn();
      if (errors.length) throw new Error("ошибка страницы: " + errors.splice(0).join(" | "));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 0) throw new Error(`горизонтальная прокрутка ${over}px`);
      console.log(`✓ ${w} ${theme} · ${label}`);
    } catch (e) {
      bad++;
      errors.length = 0;
      await page.screenshot({ path: path.join(out, `fail-${w}-${theme}-${total}.png`) });
      console.log(`✗ ${w} ${theme} · ${label} · ${String(e.message).split("\n")[0]}`);
    }
  };

  await step("Claude: у канала три режима, «Выжечь» нет; у аккаунта в плане рычаг открыт и стоит «По счёту»; есть и недобор со штрихом, и аккаунт по темпу", async () => {
    await page.goto(`${base}/?mock&still#/fleet/claude`);
    await page.reload();
    await chan("work", "fable").waitFor();
    if ((await chan("work", "other").getByRole("radio").count()) !== 3) throw new Error("у work · обычные не три режима");
    if (await claude.getByRole("radio", { name: "Выжечь" }).count()) throw new Error("на экране остался режим «Выжечь»");
    const night = chan("night", "other");
    if ((await night.getByRole("radio", { disabled: false }).count()) !== 3) throw new Error("у night в плане рычаг заперт");
    if ((await night.getByRole("radio", { checked: true }).getAttribute("aria-label")) !== "По счёту") throw new Error("у night в плане отмечен не «По счёту»");
    if (!(await claude.locator(".wbar[data-behind] .lag").count()) || !(await claude.locator(".wbar:not([data-behind]) .pace").count())) throw new Error("нет ни аккаунта с недобором, ни идущего по темпу");
    await shot(claude, "claude");
  });

  await step("Claude: «Первым» у night · обычные — аккаунт в плане принял режим и встал первым в своей секции; вернули «По счёту»", async () => {
    await press(chan("night", "other").getByRole("radio", { name: "Первым" }));
    await claude.locator('[data-channel="night/other"][data-mode="first"]').waitFor();
    await claude.locator('[data-section="plan"] .cp-row').first().and(claude.locator('.cp-row[data-account="night@example.com"]')).waitFor();
    await press(chan("night", "other").getByRole("radio", { name: "По счёту" }));
    await claude.locator('[data-channel="night/other"][data-mode="auto"]').waitFor();
  });

  await step("Claude: «Первым» у work · обычные — режим стоит, work первый в секции «Вне плана»", async () => {
    await press(chan("work", "other").getByRole("radio", { name: "Первым" }));
    await claude.locator('[data-channel="work/other"][data-mode="first"]').waitFor();
    await claude.locator('[data-section="accounts"] .cp-row').first().and(claude.locator('.cp-row[data-account="work@example.com"]')).waitFor();
    await press(chan("work", "other").getByRole("radio", { name: "По счёту" }));
    await claude.locator('[data-channel="work/other"][data-mode="auto"]').waitFor();
  });

  await step("План: строка на каждый аккаунт Claude; блоков «выжечь» нет; у идущего окна night — заливка, черта темпа и недобор", async () => {
    await go("#/fleet/plan");
    await cal("night").waitFor();
    if (await plan.locator('[data-card="off"]').count()) throw new Error("остался блок «Без плана»");
    if (await plan.locator('.gl-win.burn, .gl-win[data-span="burn"]').count()) throw new Error("остался блок «выжечь»");
    if (await plan.getByText("выжечь").count()) throw new Error("на экране слово «выжечь»");
    const live = cal("night").locator(".gl-win.live");
    // темп и место в очереди приходят от машины следом за планом: шаг ждёт их появления
    await live.locator(".gl-pace").waitFor();
    await live.locator(".gl-fill").waitFor();
    await live.locator(".gl-rank").waitFor();
    if (!(await plan.locator('.gl-rank[data-rank="1"]').count())) throw new Error("ни у одного идущего окна нет первого места в очереди траты");
    // аккаунт без счёта — строка с загрузкой счёта и запертым выключателем
    if (!(await cal("work").locator(".needbill").count()) || !(await cal("work").getByRole("switch").isDisabled())) throw new Error("у work без счёта нет загрузки счёта или выключатель доступен");
    await shot(plan, "plan");
  });

  await step("План: выключатель у anya — строка остаётся на своём месте со всеми окнами и флажками, приглушена; на «Claude» anya ушла в «Вне плана»; включили — вернулась", async () => {
    const was = await order(), wins = await cal("anya").locator(".gl-win").count(), flags = await cal("anya").locator(".cal-point").count();
    if (!wins) throw new Error("у anya нет окон");
    await press(cal("anya").locator(".mantine-Switch-track"));
    await plan.locator('.cal-row[data-account="anya@example.com"][data-plan="off"]').waitFor();
    const now = await order();
    if (now.join() !== was.join()) throw new Error(`строки переставились: ${was.indexOf("anya")} → ${now.indexOf("anya")}`);
    if ((await cal("anya").locator(".gl-win").count()) !== wins || (await cal("anya").locator(".cal-point").count()) !== flags) throw new Error("у anya вне плана пропали окна или флажки");
    if (await cal("anya").locator(".gl-pace").count()) throw new Error("у аккаунта вне плана осталась черта темпа плана");
    await shot(plan, "plan-off");
    await go("#/fleet/claude");
    await claude.locator('.cp-row[data-account="anya@example.com"][data-pool="own"]').waitFor();
    if ((await chan("anya", "other").getByRole("radio", { disabled: false }).count()) !== 3) throw new Error("у anya вне плана рычаг заперт");
    await go("#/fleet/plan");
    await press(cal("anya").locator(".mantine-Switch-track"));
    await plan.locator('.cal-row[data-account="anya@example.com"][data-plan="on"]').waitFor();
    await go("#/fleet/claude");
    await claude.locator('.cp-row[data-account="anya@example.com"][data-pool="plan"]').waitFor();
    await go("#/fleet/plan");
    await cal("anya").waitFor();
  });

  await step("План: нажатие на идущее окно night — пояснение называет аккаунт, окно и срок; наведение мышью — подпись у указателя", async () => {
    const live = cal("night").locator(".gl-win.live");
    await press(live);
    await info.locator("b").filter({ hasText: "night · окно 10x" }).waitFor();
    if (wide) {
      const box = await live.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.locator("[data-cross]").filter({ hasText: "night · окно 10x" }).waitFor();
    }
    await shot(plan, "plan-info");
  });

  await page.close();
}
await browser.close();
console.log(`${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

// Снимки и жесты дизайна «Ресурсы и план»: node docs/designs/resources-plan/shots.mjs [папка=shots] [адрес=http://localhost:4893]
// Настоящие экраны раздела «Флот» на моке флота (из web/: npx vite --port 4893 --strictPort):
// «Ресурсы» — виды «По пулам» и «Все ресурсы», отметка пула у проекта, добавление и удаление ресурса пула, новый пул, «беречь Fable»;
// «План» — неделя с листанием, масштаб «5 недель», наведение на блок и нажатие на него.
// На 1280 — мышью, на 390 — пальцем; светлая и тёмная тема. В итоге — число шагов и число жестов.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4893";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
let bad = 0, total = 0, gestures = 0;
for (const [w, h] of [[1280, 1500], [390, 844]]) for (const theme of ["light", "dark"]) {
  const wide = w > 860;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, locale: "ru-RU", hasTouch: !wide });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0]));
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const res = page.locator('[data-card="resources"]'), plan = page.locator('[data-card="plan"]'), info = plan.locator('[data-card="info"]');
  const pool = (name) => res.locator(`[data-section="pool"][data-pool="${name}"]`);
  const row = (name, within = res) => within.locator(`.rs-res[data-account="${name}@example.com"]`);
  const cal = (name) => plan.locator(`.cal-row[data-account="${name}@example.com"]`);
  /** жест: мышью на широком экране, пальцем на телефоне */
  const press = async (loc) => { gestures++; await (wide ? loc.click() : loc.tap()); };
  const go = (hash) => page.evaluate((x) => (location.hash = x), hash);
  const shot = async (card, name) => {
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))));
    if (wide) await page.mouse.move(0, 0);
    await page.locator(".mantine-Tooltip-tooltip").waitFor({ state: "detached" });
    // на телефоне карточка выше окна, а прокручивает её своя область страницы: на время снимка окно вытягивается под карточку
    const tall = Math.ceil(await card.evaluate((e) => e.getBoundingClientRect().height)) + 300;
    if (tall > h) await page.setViewportSize({ width: w, height: tall });
    await card.screenshot({ path: path.join(out, `${name}-${w}-${theme}.png`) });
    if (tall > h) await page.setViewportSize({ width: w, height: h });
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

  /* ===== Ресурсы ===== */

  await step("Ресурсы: открыт вид «По пулам» — проекты с отметками, три пула с общим остатком, «Вне пулов»; меню с троеточием и ручного порядка нет", async () => {
    await page.goto(`${base}/?mock&still#/fleet/accounts`);
    await page.reload();
    await res.locator(".rs-res.bad").first().waitFor();
    if ((await res.getAttribute("data-view")) !== "pools") throw new Error("первым открыт не вид «По пулам»");
    const sections = await res.locator(":scope > .card").evaluateAll((els) => els.map((e) => e.dataset.section));
    if (sections.join(" ") !== "projects pool pool pool free") throw new Error(`секции: ${sections.join(" ")}`);
    if ((await pool("основной").locator('[data-card="pool-left"] .rs-sum-one').count()) !== 5) throw new Error("у «основного» остаток не по пяти полосам");
    if (!(await pool("ночной").locator("[data-blind]").count())) throw new Error("ресурс без тарифа в остатке «ночного» не помечен");
    if (await page.locator('[aria-label^="Действия:"], button.up').count()) throw new Error("на экране меню с троеточием или стрелки порядка");
    if (await page.getByRole("radio", { name: /Авто|Ручной/ }).count()) throw new Error("на экране переключатель «Авто / Ручной»");
    if (!(await res.locator(".mt[data-behind] .mt-lag").count()) || !(await res.locator(".mt .mt-reserve").count()) || !(await res.locator("[data-hot]").count())) throw new Error("нет недобора, запаса Fable или пометки горячего аккаунта");
    await shot(res, "resources-pools");
  });

  await step("Ресурсы: вид «Все ресурсы» — секции Claude, ChatGPT и Gemini, у Claude две полосы; обратно «По пулам»", async () => {
    await press(page.getByRole("radio", { name: "Все ресурсы" }));
    await res.locator('[data-section="resources"][data-kind="chatgpt"]').waitFor();
    const kinds = await res.locator('[data-section="resources"]').evaluateAll((els) => els.map((e) => e.dataset.kind));
    if (kinds.join(" ") !== "claude chatgpt gemini") throw new Error(`секции видов: ${kinds.join(" ")}`);
    if ((await row("work").locator(".rs-bar").count()) !== 2 || (await row("yuri.g").locator(".rs-bar").count()) !== 2 || (await res.locator('.rs-res[data-account="chatgpt/yuri@example.com"] .rs-bar').count()) !== 1) throw new Error("полосы вида не те");
    if (await res.locator('[data-section="pool"]').count()) throw new Error("в виде «Все ресурсы» остались пулы");
    await shot(res, "resources-all");
    await press(page.getByRole("radio", { name: "По пулам" }));
    await pool("основной").waitFor();
  });

  await step("Ресурсы, проекты: «Бот» получает пул «ночной»; «Все» снимает пул; «Все» ещё раз — у проекта ничего", async () => {
    const chip = (what) => res.getByRole("switch", { name: `Бот · ${what}`, exact: true });
    await press(chip("пул ночной"));
    await res.getByRole("switch", { name: "Бот · пул ночной", checked: true }).waitFor();
    await press(chip("все ресурсы"));
    await res.getByRole("switch", { name: "Бот · все ресурсы", checked: true }).waitFor();
    if ((await chip("пул ночной").getAttribute("aria-checked")) !== "false") throw new Error("пул не снят отметкой «Все»");
    await press(chip("все ресурсы"));
    await res.getByRole("switch", { name: "Бот · все ресурсы", checked: false }).waitFor();
  });

  await step("Ресурсы, пул: «плюс» добавляет lab в «ночной» — строка в пуле, из «Вне пулов» ушла; кнопка строки убирает его обратно", async () => {
    const n = Number(await pool("ночной").locator(".rs-count").textContent());
    await press(res.getByRole("button", { name: "Добавить ресурс в пул ночной" }));
    await press(page.getByRole("menuitem", { name: "lab", exact: true }));
    await row("lab", pool("ночной")).waitFor();
    if (Number(await pool("ночной").locator(".rs-count").textContent()) !== n + 1) throw new Error("число ресурсов пула не выросло");
    if (await row("lab", res.locator('[data-section="free"]')).count()) throw new Error("lab остался вне пулов");
    await shot(pool("ночной"), "resources-pool");
    await press(pool("ночной").getByRole("button", { name: "Claude lab: убрать из пула ночной" }));
    await row("lab", pool("ночной")).waitFor({ state: "detached" });
    await row("lab", res.locator('[data-section="free"]')).waitFor();
  });

  await step("Ресурсы: новый пул «запас» заведён и удалён", async () => {
    await res.getByLabel("Имя нового пула").fill("запас");
    await press(res.getByRole("button", { name: "Создать пул" }));
    await pool("запас").waitFor();
    await press(res.getByRole("button", { name: "Удалить пул запас" }));
    await pool("запас").waitFor({ state: "detached" });
  });

  await step("Ресурсы: «беречь» у night — метка стоит, на неделе появилась зона запаса Fable; снята — зоны нет", async () => {
    const night = row("night", pool("ночной")), keep = night.getByRole("switch", { name: "Claude night: беречь Fable" });
    if (await night.locator(".mt-reserve").count()) throw new Error("запас есть до метки");
    await press(keep);
    await night.locator(".mt-reserve").waitFor();
    if ((await keep.getAttribute("aria-checked")) !== "true") throw new Error("метка не стоит");
    await shot(night, "resources-keep");
    await press(keep);
    await night.locator(".mt-reserve").waitFor({ state: "detached" });
  });

  /* ===== План ===== */

  await step("План: открыт на неделе — семь дней, сегодня вторым столбцом; все ресурсы одним списком; у Claude кенсел и платёж, у ChatGPT знак продления", async () => {
    await go("#/fleet/plan");
    await cal("work").waitFor();
    await plan.locator('[data-card="calendar"] [data-mark="renew"]').first().waitFor();
    if ((await plan.locator(".cal-row.head .cal-day").count()) !== 7) throw new Error("дней на экране не семь");
    if (!(await plan.locator(".cal-row.head .cal-day").nth(1).evaluate((e) => e.classList.contains("today")))) throw new Error("сегодня — не второй столбец");
    const kinds = new Set(await plan.locator(".cal-row[data-account]").evaluateAll((els) => els.map((e) => e.dataset.kind)));
    if (kinds.size !== 3) throw new Error("на плане не три вида ресурсов");
    if (await plan.locator('input[type="checkbox"], .cal-group').count()) throw new Error("на плане переключатель или группы");
    if (!(await plan.locator('[data-mark="cancel"]').count()) || !(await plan.locator('[data-mark="pay"]').count()) || !(await plan.locator('.cal-row[data-kind="chatgpt"] [data-mark="renew"]').count())) throw new Error("нет кенсела, платежа или знака продления");
    await shot(plan, "plan-week");
  });

  await step("План: «Позже» листает на неделю вперёд, «Раньше» дважды — на неделю назад, «Сегодня» возвращает", async () => {
    const word = () => plan.locator("[data-span-word]").textContent();
    const was = await word();
    await press(plan.getByRole("button", { name: "Позже" }));
    await plan.locator(".cal-nowword").waitFor({ state: "detached" });
    const next = await word();
    if (next === was) throw new Error("отрезок не сдвинулся");
    await press(plan.getByRole("button", { name: "Раньше" }));
    await press(plan.getByRole("button", { name: "Раньше" }));
    await plan.locator(".cal-nowword").waitFor({ state: "detached" });
    if ([was, next].includes(await word())) throw new Error("отрезок не ушёл назад");
    await cal("work").locator(".gl-win").first().waitFor();
    await shot(plan, "plan-past");
    await press(plan.getByRole("button", { name: "Сегодня" }));
    await plan.locator(".cal-nowword").waitFor();
    if ((await word()) !== was) throw new Error("«Сегодня» не вернуло отрезок");
  });

  await step("План: масштаб «5 недель» — 35 дней; обратно «Неделя»", async () => {
    await press(plan.getByRole("radio", { name: "5 недель" }));
    await plan.locator('[data-card="calendar"][data-scale="month"]').waitFor();
    if ((await plan.locator(".cal-row.head .cal-day").count()) !== 35) throw new Error("дней на экране не 35");
    await cal("work").locator(".gl-win.live").first().waitFor();
    await shot(plan, "plan-month");
    await press(plan.getByRole("radio", { name: "Неделя" }));
    await plan.locator('[data-card="calendar"][data-scale="week"]').waitFor();
  });

  const block = cal("work").locator(`.gl-win.live[data-span="seven_day"]`);
  if (wide) await step("План, мышью: наведение на блок недели work — что это, начало и конец с датой и часом, длина интервала", async () => {
    gestures++;
    await block.hover();
    const tip = page.locator("[data-cross]");
    await tip.waitFor();
    const lines = (await tip.textContent()).split("\n");
    if (lines.length !== 3 || lines[0] !== "work · Неделя" || !/ — /.test(lines[1]) || !/\d\d:\d\d/.test(lines[1]) || lines[2] !== "7д 0ч") throw new Error(`подпись наведения: ${lines.join(" | ")}`);
    await page.screenshot({ path: path.join(out, `plan-hover-${w}-${theme}.png`) });
  });

  await step(`План, ${wide ? "мышью" : "пальцем"}: нажатие на блок недели work — пояснение под календарём называет ресурс, полосу, начало, конец и длину`, async () => {
    await press(block);
    await info.getByText("work · Неделя", { exact: true }).waitFor();
    const when = await info.locator(".cal-info-when").textContent();
    if (!/ — .* · 7д 0ч · сброс через /.test(when)) throw new Error(`пояснение: ${when}`);
    if (!wide && (await page.locator("[data-cross]").count())) throw new Error("на телефоне осталась подпись наведения");
    await shot(plan, "plan-picked");
    // нажатие на знак платежа — пояснение с суммой из счёта
    await press(plan.locator('[data-mark="pay"]').first());
    await info.getByText(/ · платёж \$\d+$/).waitFor();
  });

  await page.close();
}
await browser.close();
console.log(`\n${total - bad} из ${total} шагов, жестов ${gestures}`);
process.exit(bad ? 1 : 0);

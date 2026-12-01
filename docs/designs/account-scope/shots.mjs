// Снимки и жесты дизайна «План ведёт аккаунты»: node docs/designs/account-scope/shots.mjs [папка=shots] [адрес=http://localhost:4893]
// Настоящие экраны раздела «Флот» на моке флота в двадцать аккаунтов (из web/: npx vite --port 4893 --strictPort):
// «Claude» — секции «В плане» и «Вне плана» плотными строками, запертый рычаг аккаунта в плане, подключение проектов к плану или к аккаунтам;
// «План» — календарь на две недели: ленты окон, флажки шагов, наведение, пояснение, выключатель «в плане», загрузка счёта настоящим PDF;
// «История» и «Провайдеры» — отдельно. На 1280 — мышью, на 390 — пальцем; светлая и тёмная тема.
// Снимки claude и plan на 1280 в светлой теме ложатся ещё и рядом со страницей дизайна.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../../../tools/fleet/harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4893";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

/** Счёт подписки — настоящий PDF в одну страницу со шрифтом Helvetica: текст из него вынимает pdf.js в браузере. */
function billPdf(lines) {
  const text = "BT /F1 12 Tf 72 720 Td 18 TL " + lines.map((l) => `(${l.replace(/[\\()]/g, "\\$&")}) Tj T*`).join(" ") + " ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(text, "latin1")} >>\nstream\n${text}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const at = objs.map((o, i) => { const x = Buffer.byteLength(pdf, "latin1"); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return x; });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map((x) => `${String(x).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
const BILL = billPdf(["Invoice number ABCD1234-0001", "Date of issue December 1, 2026", "crm@example.com", "Claude Ultra", "Dec 1 - Jan 1, 2027", "Amount due $200.00 USD"]);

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
  const acc = (name) => claude.locator(`.cp-row[data-account="${name}@example.com"]`);
  const chan = (name, ch) => claude.locator(`[data-channel="${name}/${ch}"]`);
  const cal = (name) => plan.locator(`.cal-row[data-account="${name}@example.com"]`);
  const off = (name) => plan.locator(`.cal-off-item[data-account="${name}@example.com"]`);
  const info = plan.locator('[data-card="info"]');
  const press = (loc) => (wide ? loc.click() : loc.tap());
  const go = (hash) => page.evaluate((x) => (location.hash = x), hash);
  const pool = (p) => claude.locator(`.cp-row[data-pool="${p}"]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-account").split("@")[0]));
  const n = async (name, ch) => Number((await chan(name, ch).locator(".chan-n").textContent()) || 0);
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
    // снимки страницы дизайна
    if (w === 1280 && theme === "light" && (name === "claude" || name === "plan")) fs.copyFileSync(file, path.join(here, `${name}-1280-light.png`));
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

  /* ===== Claude ===== */

  await step("Claude: секции «В плане» (15) и «Вне плана» (5); у аккаунта в плане рычаг заперт и показывает режим, «выше» нет; вне плана — рычаги; 5 ч не у всех; на широком экране всё на одном экране", async () => {
    await page.goto(`${base}/?mock&still#/fleet/claude`);
    await page.reload();
    await chan("work", "fable").waitFor();
    await claude.locator(".cp-row.bad").waitFor();
    const led = await pool("plan"), own = await pool("own");
    if (led.length !== 15 || own.length !== 5) throw new Error(`в плане ${led.length}, вне плана ${own.length}; нужно 15 и 5`);
    if ((await claude.locator('[data-section="plan"] .cp-head b').textContent()) !== "В плане" || (await claude.locator('[data-section="accounts"] .cp-head b').textContent()) !== "Вне плана") throw new Error("заголовки секций не «В плане» и «Вне плана»");
    const planRows = claude.locator('[data-section="plan"] .cp-row');
    if ((await planRows.count()) !== 15 || (await claude.locator('[data-section="accounts"] .cp-row').count()) !== 5) throw new Error("строки стоят не в своих секциях");
    // рычаг аккаунта в плане: режимы недоступны, стоящий режим отмечен; «все сюда» работает; «выше» нет
    const night = chan("night", "other");
    if ((await night.getByRole("radio", { disabled: true }).count()) !== 4) throw new Error("у night в плане режимы доступны");
    if ((await night.getByRole("radio", { checked: true }).getAttribute("aria-label")) !== "Выжечь") throw new Error("у night не отмечен режим «выжечь»");
    if (await night.getByRole("button", { name: /все сюда/ }).isDisabled()) throw new Error("у night «все сюда» недоступна");
    if (await planRows.locator("button.up").count()) throw new Error("у аккаунтов в плане есть «выше»");
    // первая строка плана — та, что выжигает: порядок от машины
    if ((await planRows.first().locator('[data-channel$="/other"]').getAttribute("data-mode")) !== "burn") throw new Error("сверху секции «В плане» не аккаунт в «выжечь»");
    if ((await acc("work").getByRole("radiogroup").count()) !== 2 || (await chan("work", "fable").getByRole("radio", { disabled: false }).count()) !== 4) throw new Error("у work не два рычага по четыре доступных режима");
    if ((await claude.locator(".lamp").count()) || (await page.locator('[data-card="history"], [data-card="providers"], [data-card="plan"]').count())) throw new Error("на экране Claude лишнее");
    if ((await acc("yuri").locator("[data-five]").getAttribute("data-five")) !== "full" || (await acc("lab").locator("[data-five]").getAttribute("data-five")) !== "none") throw new Error("пятичасовое окно: у yuri должно быть выбрано, у lab его нет");
    if (!(await claude.locator(".wbar[data-behind] .lag").count()) || !(await claude.locator(".wbar:not([data-behind]) .pace").count())) throw new Error("нет ни отстающего аккаунта со штрихом, ни идущего по темпу");
    if (await claude.getByText("%/ч").count()) throw new Error("на экране оценочное число");
    if (wide) { const box = await claude.locator('[data-section="plan"], [data-section="accounts"]').evaluateAll((els) => els.reduce((s, e) => s + e.getBoundingClientRect().height, 0)); if (box > 1100) throw new Error(`секции 20 аккаунтов высотой ${Math.round(box)}px — не на одном экране`); }
    await shot(claude, "claude");
  });

  await step("Claude, вне плана: «Выключен» у work · Fable — сессии Fable ушли с аккаунта, обычные остались; «Все сюда» у work · обычные — их стало больше", async () => {
    const o = await n("work", "other");
    await press(chan("work", "fable").getByRole("radio", { name: "Выключен" }));
    await claude.locator('[data-channel="work/fable"][data-mode="off"]').waitFor();
    if (await n("work", "fable")) throw new Error("на выключенном канале остались сессии");
    if ((await n("work", "other")) !== o) throw new Error("обычные сессии сдвинулись");
    await press(chan("work", "other").getByRole("button", { name: /все сюда/ }));
    await chan("work", "other").locator(".chan-n").filter({ hasNotText: new RegExp(`^${o}$`) }).waitFor();
    if ((await n("work", "other")) <= o) throw new Error("«все сюда» не добавило сессий");
  });

  await step("Claude, вне плана: «Выжечь» у sup · обычные — режим горит, sup встал первым в секции «Вне плана»", async () => {
    await press(chan("sup", "other").getByRole("radio", { name: "Выжечь" }));
    await claude.locator('[data-channel="sup/other"][data-mode="burn"]').waitFor();
    await claude.locator('[data-section="accounts"] .cp-row').first().and(acc("sup")).waitFor();
  });

  await step("Claude, вне плана: «выше» у третьей строки — порядок ручной, у строк секции номера; «Авто» возвращает порядок машины", async () => {
    const was = await pool("own");
    await press(acc(was[2]).getByRole("button", { name: `${was[2]}: выше` }));
    await claude.getByRole("radio", { name: "Ручной", checked: true }).waitFor();
    const now = await pool("own");
    if (now[1] !== was[2] || now[2] !== was[1]) throw new Error(`порядок ${now.slice(0, 4).join(" ")}`);
    if ((await claude.locator('[data-section="accounts"] .cp-row .up b').first().textContent()) !== "1") throw new Error("у первой строки нет номера 1");
    await shot(claude, "claude-manual");
    await press(claude.getByRole("radio", { name: "Авто" }));
    await claude.getByRole("radio", { name: "Авто", checked: true }).waitFor();
    if (JSON.stringify(await pool("own")) !== JSON.stringify(was)) throw new Error("порядок «Авто» не вернулся");
  });

  await step("Claude, проекты: «План» — первая плашка; «Сайт» к плану — плашки аккаунтов сняты; crm — план снят; «План» снова — crm снят; ещё раз — ни к чему; «Исследования» к work и sup", async () => {
    const cell = (project, name) => claude.getByRole("switch", { name: `${project} · ${name}`, exact: true });
    const lit = (project) => claude.locator(`[data-card="routes"] [role="switch"][aria-checked="true"][aria-label^="${project} · "]`).allTextContents();
    if ((await claude.locator('[data-project="site"] [role="switch"]').first().textContent()) !== "План") throw new Error("первая плашка проекта — не «План»");
    if (await cell("Сайт", "yuri").count()) throw new Error("у проекта плашка аккаунта в плане");
    if ((await cell("Исследования", "work").getAttribute("aria-checked")) !== "true" || (await lit("Сайт")).length) throw new Error("начальные подключения не те");
    await press(cell("Сайт", "план"));
    await claude.getByRole("switch", { name: "Сайт · план", checked: true }).waitFor();
    if (JSON.stringify(await lit("Сайт")) !== '["План"]') throw new Error(`у «Сайт» отмечены ${await lit("Сайт")}`);
    await press(cell("Сайт", "crm"));
    await claude.getByRole("switch", { name: "Сайт · crm", checked: true }).waitFor();
    if ((await cell("Сайт", "план").getAttribute("aria-checked")) !== "false") throw new Error("план не снят");
    await press(cell("Сайт", "план"));
    await claude.getByRole("switch", { name: "Сайт · план", checked: true }).waitFor();
    if ((await cell("Сайт", "crm").getAttribute("aria-checked")) !== "false") throw new Error("crm не снят");
    await press(cell("Исследования", "sup"));
    await claude.getByRole("switch", { name: "Исследования · sup", checked: true }).waitFor();
    if ((await cell("Исследования", "work").getAttribute("aria-checked")) !== "true") throw new Error("work снялся вместе с sup");
    await shot(claude, "claude-routes");
    await press(cell("Сайт", "план"));
    await claude.getByRole("switch", { name: "Сайт · план", checked: false }).waitFor();
    if ((await lit("Сайт")).length) throw new Error("«Сайт» к чему-то подключён");
  });

  /* ===== План ===== */

  await step("План: календарь на 14 дней, 15 строк; лента каждого аккаунта без дыр; флажок — в столбце своего дня; подписи не накрывают друг друга и не выходят за край; пометки счёта у ops и у аккаунтов без счёта", async () => {
    await go("#/fleet/plan");
    await cal("night").waitFor();
    if ((await plan.locator(".cal-day").count()) !== 14) throw new Error("в календаре не 14 дней");
    if ((await plan.locator(".cal-row[data-account]").count()) !== 15) throw new Error("в календаре не 15 аккаунтов");
    if (!(await cal("night").locator('[data-span="burn"].live').count()) || !(await cal("ops").locator('[data-span="5x"].live').count())) throw new Error("идущие окна: у night — не «выжечь», у ops — не 5x");
    if (!(await cal("yuri").locator('.cal-point[data-point="down"]').count()) || !(await plan.locator('.cal-point[data-point="up"]').count())) throw new Error("нет флажков отката у yuri или апгрейдов");
    // лента без дыр: блоки покрывают весь календарь
    const holes = await plan.evaluate((root) => [...root.querySelectorAll(".cal-row[data-account]")].filter((row) => {
      const lane = row.querySelector(".cal-lane").getBoundingClientRect();
      const r = [...row.querySelectorAll(".gl-win")].map((e) => e.getBoundingClientRect()).sort((p, q) => p.left - q.left);
      let at = lane.left;
      for (const x of r) { if (x.left > at + 2) return true; at = Math.max(at, x.right); }
      return at < lane.right - 2;
    }).map((row) => row.getAttribute("data-account").split("@")[0]));
    if (holes.length) throw new Error(`лента с дырами: ${holes.join(", ")}`);
    // флажок в столбце своего дня: место древка флажка на дорожке — в столбце дня из его подписи
    const days = await plan.locator(".cal-row.head .cal-day b").allTextContents();
    const misplaced = await plan.evaluate((root, days) => [...root.querySelectorAll(".cal-row[data-account] .cal-point")].flatMap((p) => {
      const lane = p.closest(".cal-lane").getBoundingClientRect(), b = p.getBoundingClientRect();
      const x = p.classList.contains("flip") ? b.right - 1 : b.left + 1;
      const col = Math.floor(((x - lane.left) / lane.width) * 14), day = /, (\d+) /.exec(p.getAttribute("aria-label"))?.[1];
      return days[col] === day ? [] : [`${p.getAttribute("aria-label")} в столбце ${days[col]}`];
    }), days);
    if (misplaced.length) throw new Error(`флажок не в своём дне: ${misplaced.slice(0, 3).join("; ")}`);
    const clash = await plan.evaluate((root) => [...root.querySelectorAll(".cal-row[data-account]")].filter((row) => {
      const r = [...row.querySelectorAll(".cal-point")].map((e) => e.getBoundingClientRect());
      return r.some((p, i) => r.some((q, j) => i < j && p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom));
    }).map((row) => row.getAttribute("data-account").split("@")[0]));
    if (clash.length) throw new Error(`подписи накрывают друг друга: ${clash.join(", ")}`);
    const edge = await plan.evaluate((root) => { const lane = root.querySelector(".cal-row.head .cal-lane").getBoundingClientRect(); return [...root.querySelectorAll(".cal-point")].filter((e) => { const r = e.getBoundingClientRect(); return r.left < lane.left - 1 || r.right > lane.right + 1; }).map((e) => e.getAttribute("aria-label")); });
    if (edge.length) throw new Error(`подписи за краем календаря: ${edge.join("; ")}`);
    if ((await cal("ops").locator("[data-needbill]").getAttribute("data-needbill")) !== "stale") throw new Error("у ops нет пометки устаревшего счёта");
    for (const s of ["work", "crm", "ext", "sup"]) if ((await off(s).locator("[data-needbill]").getAttribute("data-needbill")) !== "missing") throw new Error(`у ${s} в «Без плана» нет пометки «счёт»`);
    await shot(plan, "plan");
  });

  await step("План, наведение и шапка: линия через все строки, подпись у указателя со временем; на флажке — событие; низкое окно и прокрутка — подпись у указателя; шапка дней у верха прокрутки", async () => {
    if (wide) {
      const box = await cal("pay").locator(".cal-lane").boundingBox();
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
      await page.locator("[data-cross]").waitFor();
      if ((await plan.locator(".cal-cross").count()) !== 15) throw new Error("линия наведения идёт не через все строки");
      if (!/\d\d:\d\d/.test(await page.locator("[data-cross]").textContent())) throw new Error("у подписи наведения нет времени");
      const flag = plan.locator(".cal-row[data-account] .cal-point").first();
      const said = await flag.getAttribute("aria-label");
      await flag.hover();
      await page.locator("[data-cross]", { hasText: said }).waitFor();
      // низкое окно, прокрутка вниз: подпись рядом с указателем и на экране
      await page.setViewportSize({ width: 1280, height: 620 });
      await plan.locator(".cal-row[data-account]").last().scrollIntoViewIfNeeded();
      const low = await plan.locator(".cal-row[data-account]").last().locator(".cal-lane").boundingBox();
      const y = low.y + low.height / 2;
      await page.mouse.move(low.x + low.width * 0.6, y);
      await page.locator("[data-cross]").waitFor();
      const tip = await page.locator("[data-cross]").boundingBox();
      if (!tip || tip.y < 0 || tip.y + tip.height > 620 || Math.abs(tip.y - y) > 60) throw new Error("подпись наведения не рядом с указателем: " + JSON.stringify(tip));
    } else {
      await plan.locator(".cal-row[data-account]").last().scrollIntoViewIfNeeded();
    }
    // шапка дней прилипает: после прокрутки к последней строке она у верха области прокрутки
    const stuck = await plan.evaluate((root) => { const box = root.closest(".scroll"), head = root.querySelector(".cal-row.head").getBoundingClientRect(); return { top: head.top, boxTop: box.getBoundingClientRect().top, scrolled: box.scrollTop }; });
    if (!stuck.scrolled) throw new Error("календарь не прокрутился — проверка шапки не сработала");
    if (Math.abs(stuck.top - stuck.boxTop) > 2) throw new Error(`после прокрутки шапка дней в ${Math.round(stuck.top - stuck.boxTop)}px от верха`);
    if (wide) await page.setViewportSize({ width: 1280, height: 1500 });
    await plan.evaluate((root) => (root.closest(".scroll").scrollTop = 0));
  });

  await step("План, нажатие: откат yuri — пояснение «yuri · откат»; блок «выжечь» у night — «night · выжечь»; мимо — легенда", async () => {
    await press(cal("yuri").locator('.cal-point[data-point="down"]').first());
    await info.getByText("yuri · откат").waitFor();
    await info.getByText("День оплаты").waitFor();
    await shot(plan, "plan-pick");
    await press(cal("night").locator('.gl-win[data-span="burn"]').first());
    await info.getByText("night · выжечь").waitFor();
    await press(plan.locator(".cal-row.head .cal-day").nth(10));
    await info.locator(".cal-legend").waitFor();
  });

  await step("План: yuri из плана выключателем — строка ушла в «Без плана»; обратно — вернулась; у work без счёта выключатель недоступен", async () => {
    await press(cal("yuri").locator(".mantine-Switch-track"));
    await off("yuri").waitFor();
    if (await cal("yuri").count()) throw new Error("yuri остался в календаре");
    await press(off("yuri").locator(".mantine-Switch-track"));
    await cal("yuri").waitFor();
    if (await off("yuri").count()) throw new Error("yuri остался в «Без плана»");
    if (!(await off("work").getByRole("switch").isDisabled())) throw new Error("у work без счёта выключатель доступен");
  });

  await step("План: счёт crm настоящим PDF кнопкой «Загрузить счёт» — уведомление с номером, пометка «счёт» у crm пропала, crm встаёт в план", async () => {
    await plan.locator('.cp-head input[type="file"]').setInputFiles({ name: "Invoice-ABCD1234-0001.pdf", mimeType: "application/pdf", buffer: BILL });
    await page.getByText(/Счёт ABCD1234-0001: crm/).waitFor();
    await off("crm").locator("[data-needbill]").waitFor({ state: "detached" });
    await press(off("crm").locator(".mantine-Switch-track"));
    await cal("crm").waitFor();
    await shot(plan, "plan-bill");
  });

  await step("История и провайдеры — на своих экранах: в истории — режимы, «все сюда» и «в плане / вне плана» с именем того, кто нажал", async () => {
    await go("#/fleet/history");
    const history = page.locator('[data-card="history"]');
    await history.getByText("все сюда").first().waitFor();
    await history.getByText("work · Fable: выключен").waitFor();
    await history.getByText("yuri: вне плана").waitFor();
    await go("#/fleet/providers");
    await page.locator('[data-card="providers"]').waitFor();
    if (await page.locator('[data-card="claude"], [data-card="plan"]').count()) throw new Error("на экране провайдеров есть Claude или план");
  });

  await page.close();
}
await browser.close();
console.log(`\n${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

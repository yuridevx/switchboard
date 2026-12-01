// Снимки «Разговора голосом»: node docs/designs/voice-live/shots.mjs [папка=shots] [адрес=http://localhost:4871]
// Настоящая страница разговора на моке флота. Речь идёт по сценарию (window.__speech): слова человека и рот с часами вместо звука.
// На 1280 жесты — мышью, на 390 — пальцем.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const { chromium } = createRequire(path.join(root, "web", "package.json"))("playwright-core");
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4871";
fs.mkdirSync(out, { recursive: true });

// на Windows настоящий Chrome на свежем профиле запирает вход в систему: только встроенный браузер без окна
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });
let bad = 0, total = 0;
for (const [w, h] of [[1280, 900], [390, 844]]) for (const theme of ["light", "dark"]) {
  const wide = w > 860;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: !wide });
  page.setDefaultTimeout(12000);
  await page.addInitScript((t) => localStorage.setItem("mantine-color-scheme-value", t), theme);
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${w}-${theme}.png`) });
  const press = (loc) => (wide ? loc.click() : loc.tap());
  const step = async (label, fn) => {
    total++;
    try { await fn(); console.log(`✓ ${w} ${theme} · ${label}`); }
    catch (e) { bad++; await page.screenshot({ path: path.join(out, `fail-${w}-${theme}.png`) }); console.log(`✗ ${w} ${theme} · ${label} · ${String(e.message).split("\n")[0]}`); }
  };
  const mic = () => page.getByRole("button", { name: "Разговор голосом" }).first();
  const voice = (state) => page.locator(`.mic[data-voice="${state}"]`).first().waitFor();
  const field = () => page.getByLabel("Сообщение сессии").first();
  /** Низ разговора: текст во всю ширину рамки, под ним кнопки одной строкой, ряд значений под рамкой — тоже одной. */
  const oneLine = async () => {
    const r = await page.evaluate(() => {
      const box = document.querySelector(".composer-box"), row = box.querySelector(".mantine-Group-root");
      const btns = [...row.querySelectorAll(":scope > button")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect());
      const area = row.querySelector("textarea").getBoundingClientRect(), frame = box.getBoundingClientRect();
      const optEls = [...document.querySelectorAll(".composer-opts .docvals > *, .composer-opts .docacts > *")].filter((e) => e.getClientRects().length);
      const opts = optEls.map((e) => e.getBoundingClientRect());
      // имя модели сжимается многоточием — это вид, а не обрезка; остальное обязано быть целым
      const clipped = optEls.filter((e) => !e.querySelector(".mp-word") && e.scrollWidth > e.clientWidth + 1).length;
      const model = Math.round(document.querySelector('.composer-opts [aria-label="Модель"]')?.getBoundingClientRect().width ?? 0);
      const optsRow = document.querySelector(".composer-opts").getBoundingClientRect();
      const cut = opts.filter((b) => b.left < optsRow.left - 1 || b.right > optsRow.right + 1).length;
      let over = 0;
      for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++) if (opts[i].left < opts[j].right - 1 && opts[j].left < opts[i].right - 1) over++;
      const acts = [...document.querySelectorAll(".composer-opts .docacts > *")].map((e) => e.getAttribute("aria-label"));
      const rows = (list) => new Set(list.map((b) => Math.round((b.top + b.bottom) / 2 / 6))).size;
      return { buttons: btns.length, lines: rows(btns), under: btns.every((b) => b.top >= area.bottom - 1), wide: Math.round(frame.width - area.width), opts: rows(opts), cut: cut + clipped, over, model, acts, out: btns.filter((b) => b.right > frame.right + 1 || b.left < frame.left - 1).length };
    });
    console.log("    низ:", JSON.stringify(r));
    if (r.lines === undefined) throw new Error("низ не измерен");
    if (r.lines !== 1 || !r.under || r.wide > 24 || r.opts !== 1 || r.out || r.cut || r.over) throw new Error("низ не в одну строку: " + JSON.stringify(r));
    return r;
  };
  const speech = (fn, arg) => page.evaluate(([f, a]) => window.__speech[f](a), [fn, arg]);

  await step("микрофон в поле ввода; нажатие — «Слушаю»", async () => {
    await page.goto(`${base}/?mock#/work/docs@laptop`);
    await page.reload();
    await field().waitFor();
    // лента — у последнего сообщения: схемы в ней дорисовываются после загрузки и сдвигают её
    await page.waitForTimeout(900);
    const last = page.getByRole("button", { name: "К последнему" });
    if (await last.count()) await press(last);
    await voice("off");
    const r = await oneLine();
    // кнопки сессии на большом разговоре — те же, что в колонке экрана документов
    for (const name of ["Остановить сессию", "Перезапустить сессию", "Очистить"]) if (!r.acts.includes(name)) throw new Error("в ряду нет кнопки: " + name);
    // имени модели в ряду остаётся место: не меньше, чем до новых кнопок
    if (r.model < 60) throw new Error("имя модели сжато до " + r.model + " px");
    await shot("off");
    await press(mic());
    if (wide) await page.mouse.move(700, 300);
    await voice("listening");
    if ((await field().getAttribute("placeholder")) !== "Слушаю") throw new Error("поле не говорит «Слушаю»");
    await shot("listening");
  });
  await step("слова человека встают в поле, пока он говорит", async () => {
    await speech("words", "Добавь в раздел выкладки");
    await voice("hearing");
    if ((await field().inputValue()) !== "Добавь в раздел выкладки") throw new Error("слов в поле нет");
    await shot("hearing");
  });
  await step("договорил — сообщение ушло само, в ленте с микрофоном; ответ звучит", async () => {
    await speech("turn", "Добавь в раздел выкладки шаг про откат");
    await page.locator(".me", { hasText: "шаг про откат" }).getByLabel("Сказано голосом").waitFor();
    if (await field().inputValue()) throw new Error("поле не очистилось");
    await voice("speaking");
    await page.waitForFunction(() => window.__speech.speaking);
    // идёт ход и звучит ответ: кнопок больше всего — скрепка, микрофон, прервать, сейчас, отправить
    await oneLine();
    await shot("speaking");
  });
  await step("перебил речь: рот молчит сразу, ход прерван, сессия знает, на чём её перебили", async () => {
    await page.waitForFunction(() => window.__speech.said.length >= 1);
    await speech("words", "Стоп, сначала");
    await voice("hearing");
    if (await page.evaluate(() => window.__speech.speaking)) throw new Error("рот не замолчал");
    const said = await page.evaluate(() => window.__speech.said.length);
    await speech("turn", "Стоп, сначала покажи, что там сейчас");
    const mine = page.locator(".me", { hasText: "покажи, что там сейчас" });
    await mine.getByText(/перебил на «…/).waitFor();
    // ход прерван: сообщение взято сразу, а не встало в очередь
    await mine.getByText("доставлено").waitFor();
    // остаток прерванного ответа не звучит: после перебивания рот начал с нового ответа
    await page.waitForFunction((n) => window.__speech.said.length > n, said);
    const next = await page.evaluate((n) => window.__speech.said[n], said);
    if (!/^Берусь/.test(next)) throw new Error("после перебивания прозвучало старое: " + next);
    await shot("barge");
  });
  await step("сказал, пока сессия молча работает: сообщение встаёт в очередь, ход не прерван", async () => {
    await page.waitForFunction(() => !window.__speech.speaking && document.querySelector('.mic[data-voice="listening"]') && document.querySelector('[aria-label="Прервать ход"]'));
    await speech("words", "И ссылки");
    await speech("turn", "И ссылки в разделе проверь");
    await page.locator(".me", { hasText: "ссылки в разделе проверь" }).getByText("в очереди").waitFor();
    if (!(await page.getByRole("button", { name: "Прервать ход" }).count())) throw new Error("тихую работу прервали");
    await shot("queued");
  });
  await step("код и разметка не звучат", async () => {
    await page.waitForFunction(() => window.__speech.said.some((s) => /Готово/.test(s)), null, { timeout: 30000 });
    const said = await page.evaluate(() => window.__speech.said.join(" "));
    if (/[`*#|]/.test(said)) throw new Error("прозвучала разметка: " + said);
  });
  await step("микрофон выключен — тишина", async () => {
    await press(mic());
    await voice("off");
    if (await page.evaluate(() => window.__speech.speaking)) throw new Error("рот говорит после выключения");
  });
  await step("экран документов: низ рабочей сессии тот же, с микрофоном", async () => {
    await page.goto(`${base}/?mock&still#/docs/bot`);
    await page.reload();
    await page.locator(".tchat .composer-box").waitFor();
    await page.waitForTimeout(900);
    await mic().waitFor();
    await oneLine();
    await shot("docs");
  });
  await page.close();
}
await browser.close();
console.log(`${total - bad} из ${total}`);
process.exit(bad ? 1 : 0);

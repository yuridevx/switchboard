// Живая проверка страницы на настоящем флоте: node tools/fleet/live-page.mjs <флот> <устройство с пропуском> <машина>
// Принимает приглашение в браузере, открывает сессию, пишет ей и ждёт ответа, видит отказ запросу в «Наблюдении».
// Снимки шагов — dist/live/page. Ошибка страницы или строка error её консоли — красный.
import path from "node:path";
import { check, Failed } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

await check(async (t) => {
  // своя сессия на ключе флота: ответ модели не зависит от чужой сессии и её ключа
  const s = await t.session({ name: "live" });
  const word = "live" + t.tag;
  let page;
  const shot = (name) => page.screenshot({ path: path.join(t.shots(), name + ".png") });

  await t.step("приглашение принято, картина пришла", async () => {
    page = await t.page({ console: true });
    await t.wait("раздел «Работа» на странице", () => page.getByText("Работа", { exact: true }).first().isVisible());
    await shot("1-home");
  });
  await t.step("сессия открыта из «Работы»", async () => {
    await page.goto(t.base + "/#/work/" + s.callsign);
    await t.wait("поле сообщения сессии", () => page.getByPlaceholder(/Сообщение/).isVisible());
    await shot("2-session");
  });
  await t.step("сообщение отправлено и ответ модели пришёл в ленту", async () => {
    const box = page.getByPlaceholder(/Сообщение/);
    await box.fill(turn(say(word)));
    await box.press("Enter");
    await t.wait("своё сообщение в ленте", () => page.getByText("Ответь текстом: " + word).first().isVisible());
    // ход за этим сообщением принят и кончен — по записи конца хода
    await s.after("Ответь текстом: " + word);
    // ответ модели — блок ответа ленты с меткой проверки, без учёта регистра и окружающих слов. Метка — t.tag, а не слово целиком:
    // слово «live<метка>» модель отдаёт и именем своей сессии «live-<метка>»
    await t.wait("ответ модели в ленте", () => page.locator(".reply").filter({ hasText: t.tag }).first().isVisible());
    await shot("3-answered");
  });
  await t.step("экран «Наблюдение» показывает отказ запросу", async () => {
    // отказ делает сама проверка — сообщением сессии, которой нет: строка наблюдения есть только у отказа
    const to = `nobody${t.tag}@${t.machine}`;
    const r = await t.call("message", { to, text: "?" });
    if (r.ok) throw new Failed(`сообщение несуществующей сессии ${to} принято`);
    await page.goto(t.base + "/#/observe");
    await t.wait("отказ запросу на экране «Наблюдение»", () => page.getByText(to).first().isVisible());
    await shot("6-observe");
  });
});

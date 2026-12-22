// Живая проверка страницы на настоящем флоте: node tools/fleet/live-page.mjs <флот> <устройство с пропуском> <машина>
// Принимает приглашение в браузере, открывает сессию, пишет ей и ждёт ответа, сворачивает её дочернюю в списке, снимает с дочерней родителя.
// Снимки шагов — dist/live/page. Ошибка страницы или строка error её консоли — красный.
import path from "node:path";
import { check, Failed } from "./harness.mjs";
import { say, turn } from "./turn.mjs";

await check(async (t) => {
  // своя сессия на ключе флота: ответ модели не зависит от чужой сессии и её ключа
  const s = await t.session({ name: "live" });
  // дочерняя сессия той же — в списке она стоит под родителем, пока занята: свободную список убирает под складку «Свободны»,
  // как только в проекте занят кто-то ещё, а чужих сессий проекта проверка не знает
  const kid = await t.session({ name: "livek", cwd: s.cwd, parent: s.callsign });
  const word = "live" + t.tag;
  let page, busy;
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
  await t.step("родитель сворачивает дочернюю в свою строку; после перезагрузки страницы она свёрнута", async () => {
    busy = await kid.hold();
    const list = page.locator('section[aria-label="Работа"]');
    const row = list.locator(`.row[data-call="${kid.callsign}"]`);
    await t.wait("строка дочерней в списке", () => row.isVisible());
    await list.getByRole("button", { name: "Свернуть дочерние: " + s.callsign }).click();
    await t.wait("строка дочерней свёрнута", async () => !(await row.count()));
    await page.reload();
    // кнопка «Показать» стоит только у родителя со свёрнутой дочерней: дочерняя известна странице и в список не раскрыта
    await t.wait("кнопка «Показать дочерние» после перезагрузки", () => list.getByRole("button", { name: "Показать дочерние: " + s.callsign }).isVisible());
    if (await row.count()) throw new Failed("после перезагрузки дочерняя раскрыта");
    await shot("4-folded");
  });
  await t.step("дочерняя сняла родителя инструментом session_update — в списке она встала в корень, у бывшего родителя сворачивать нечего", async () => {
    const r = await t.mcp("tools/call", { name: "session_update", arguments: { to: kid.callsign, patch: { parent: null } } });
    if (r.isError) throw new Failed("session_update отказал: " + JSON.stringify(r).slice(0, 300));
    const list = page.locator('section[aria-label="Работа"]');
    // свёрнутая дочерняя вышла из-под родителя: её строка снова в списке, а кнопки «Показать дочерние» у родителя больше нет
    await t.wait("строка бывшей дочерней в корне списка", () => list.locator(`.row[data-call="${kid.callsign}"]`).isVisible());
    await t.wait("кнопки «Показать дочерние» у бывшего родителя нет", async () => !(await list.getByRole("button", { name: "Показать дочерние: " + s.callsign }).count()));
    await shot("5-root");
    await busy.release();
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

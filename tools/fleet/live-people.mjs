// Живая проверка «галочка проекта в „Людях“»: node tools/fleet/live-people.mjs <флот> <устройство>
// Смена состава проекта рвёт соединения всех страниц человека: страница открывает новое сама, и полосы «нет связи» человек не видит.
// Шов с платформой: закрывает соединения она. Идёт одна — страницы соседних проверок рвутся вместе с этой.
import { check, Failed } from "./harness.mjs";

await check(async (t) => {
  await t.step("галочка проекта в «Людях» — без полосы «нет связи»", async () => {
    // проект свой: состав чужого проверка не трогает; уходит с уборкой
    const project = "flow" + t.tag;
    await t.must("project.set", { project, name: project });
    t.defer(`проект ${project}`, (go) => go("project.remove", { project }));
    const { person } = await t.must("whoami", {});
    const name = (await t.must("people.list", {})).people.find((p) => p.person === person)?.name ?? person;
    const page = await t.page({ width: 1440, height: 900 });
    await page.goto(`${t.base}/#/settings/people`);
    const box = page.getByRole("checkbox", { name: `${name} в проекте ${project}`, exact: true });
    await t.wait("галочка своего проекта на экране", () => box.isVisible());
    await t.wait("экран прочитан", () => page.locator('.screen[aria-busy="false"]').count());
    // полоса «нет связи» за всё время шага: страница сама отмечает, показывалась ли она
    await page.evaluate(() => {
      const seen = () => [...document.querySelectorAll(".main > .banner")].some((b) => b.textContent.includes("Нет связи с флотом"));
      window.__offline = seen();
      new MutationObserver(() => (window.__offline ||= seen())).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    for (const want of [true, false]) {
      // барьер — страница открыла новое соединение картины и получила его первый кадр
      const fresh = { done: false };
      const met = (ws) => {
        if (!new URL(ws.url()).pathname.startsWith("/f/")) return;
        page.off("websocket", met);
        ws.once("framereceived", () => (fresh.done = true));
      };
      page.on("websocket", met);
      await box.click();
      await t.wait("страница снова на связи с новой картиной", () => fresh.done);
      await t.wait(`галочка ${want ? "стоит" : "снята"}`, async () => (await box.isChecked()) === want);
    }
    if (await page.evaluate(() => window.__offline)) throw new Failed("полоса «нет связи» показалась");
  });
});

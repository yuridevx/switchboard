// Живая проверка комментариев к странице: node tools/fleet/live-comments.mjs <флот> <устройство>
// В браузере: Ctrl+C, клик по элементу, текст, «Передать Claude»; пачка — событием comments журнала флота, которое читает сторож comments.ts.
import { check, Failed } from "./harness.mjs";

await check(async (t) => {
  const word = "проверка-" + t.tag;
  let page, before;

  await t.step("режим комментариев включается по Ctrl+C", async () => {
    page = await t.page({ width: 1440, height: 900 });
    // экран с постоянным адресом: «Работа» сама переходит к свежей сессии, а рядом идут другие проверки и открывают свои
    await page.goto(`${t.base}/#/settings`);
    await t.wait("заголовок «Настройки»", () => page.getByRole("heading", { name: "Настройки" }).first().isVisible());
    await t.wait("экран настроек прочитан", () => page.locator('.screen[aria-busy="false"]').count());
    // комментарии подключаются отдельным куском сборки: Ctrl+C слушают, когда их панель встала в страницу
    await t.wait("панель комментариев встала в страницу", () => page.locator(".pc-bar").count());
    await page.keyboard.press("Control+KeyC");
    await t.wait("режим комментариев включён", () => page.locator("body.pc-on").count());
  });
  await t.step("клик в режиме комментариев не доходит до страницы", async () => {
    before = page.url();
    await page.locator("nav a").first().click();
    // клик забрали комментарии: открылось их поле, а переход не случился
    await t.wait("поле комментария открыто", () => page.locator(".pc-pop textarea").isVisible());
    if (page.url() !== before) throw new Failed(`клик в режиме комментариев дошёл до страницы: ${page.url()}`);
  });
  await t.step("пачка ушла со страницы", async () => {
    await page.fill(".pc-pop textarea", word);
    await page.click('.pc-pop [data-a="ok"]');
    await page.click('.pc-bar [data-pc="send"]');
    // ушла — кнопки «Передать Claude» больше нет; не ушла — список с причиной
    await t.wait("пачка ушла: кнопки «Передать» нет или страница назвала отказ", () => page.locator('.pc-bar:not(:has([data-pc="send"])), .pc-list small').first().count());
    const failed = await page.locator(".pc-list small").allInnerTexts();
    if (failed.length) throw new Failed(failed.join(" | "));
  });
  await t.step("комментарий со страницы дошёл сторожу пачкой", async () => {
    // сторож читает события comments журнала флота: свою пачку проверка находит по своему слову
    const note = await t.wait(`пачка со словом ${word} в журнале флота`, async () => {
      const { events } = await t.must("ledger.read", { what: "comments", limit: 50 });
      return events.flatMap((e) => e.data?.comments ?? []).find((n) => n.text === word);
    });
    if (!note.where?.element) throw new Failed(`у комментария нет элемента: ${JSON.stringify(note.where).slice(0, 200)}`);
    return `элемент «${note.where.element.slice(0, 40)}» · экран ${note.where.hash || "#"}`;
  });
});

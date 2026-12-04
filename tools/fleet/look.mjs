// Посмотреть на страницу флота глазами: node tools/fleet/look.mjs <флот> <устройство> [машина]
// Открывает страницу в настоящем Chrome своим устройством по приглашению и кладёт два снимка — пульт (1280) и телефон (390) —
// в dist/live/look; сессия разработки читает их как картинки. SB2_AT — куда перейти после входа, например "#/work/site@dev-lin".
// Проверкой списка не является: ничего не утверждает о странице, кроме того, что она открылась.
import path from "node:path";
import { check } from "./harness.mjs";

const at = process.env.SB2_AT ?? "";
await check(async (t) => {
  let page;
  for (const [name, width, height] of [["pult", 1280, 800], ["phone", 390, 844]]) {
    await t.step(`снимок: ${name} ${width}`, async () => {
      page ??= await t.page({ width, height });
      await page.setViewportSize({ width, height });
      if (at) await page.goto(t.base + "/" + at);
      await t.wait("экран прочитан", () => page.locator(".screen[aria-busy='false']").first().isVisible());
      const file = path.join(t.shots(), `${name}.png`);
      await page.screenshot({ path: file });
      return file;
    });
  }
});

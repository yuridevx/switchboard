// Живой обход разделов выложенной страницы: node tools/fleet/live-bar.mjs <флот> <устройство> <машина> [вторая машина]
// Называет отказы чтения на каждом разделе: строки полосы («Не загрузилось: …») и блоки «Повторить» на самом экране — отказ, показанный блоком, полоса не
// повторяет. Чтение, которое не проходит на исправном флоте, видно сразу.
// Раздел читается, когда его чтения ответили: знак aria-busy="false" у области экрана. Шаг на раздел; первый красный останавливает обход.
// Базу истории делят с соседними проектами, и под их нагрузкой она отвечает дольше предела служб: раздел, который назвал только это, — «не проверен»,
// обход идёт дальше. Любой другой отказ — красный.
import { check, Failed, slowHistory, Unproven } from "./harness.mjs";

await check(async (t) => {
  // свой разговор: раздел сессии читает её строку и историю — чужая сессия может уйти посреди обхода
  const s = await t.session({ name: "bar" });
  // «Архив», «Расход» и «История» аккаунтов читают историю флота — она в ClickHouse
  const history = t.lacks("clickhouse") ? [] : ["/archive", "/spend", "/fleet/history"];
  const routes = ["/work", "/work/" + s.callsign, ...history, "/fleet", "/fleet/accounts", "/fleet/providers", "/fleet/releases", "/workshop", "/observe", "/observe/journal", "/observe/analytics", "/settings", "/settings/alerts", "/settings/people", "/settings/passes", "/settings/proxy", "/new", "/find", "/more", "/keys", ...[t.machine, t.second].filter(Boolean).map((m) => "/machine/" + m)];
  let page;
  for (const r of routes) await t.step(r, async () => {
    page ??= await t.page({ width: 1280, height: 900 });
    // каждый раздел — с загрузки страницы по его адресу: область экрана новая, её знак не остался от прежнего раздела
    await page.goto(`${t.base}/#${r}`);
    await page.reload();
    await t.wait(`экран ${r} прочитан`, () => page.locator('.screen[aria-busy="false"]').count());
    // с адреса раздела, которого у неё нет, страница уводит на другой
    const at = decodeURIComponent(await page.evaluate(() => location.hash.slice(1)));
    if (at !== r && !at.startsWith(r + "/")) throw new Failed(`раздела нет: страница увела на ${at}`);
    // где базы истории нет вовсе (коробка Windows), разрез так и говорит: это её устройство, а не отказ
    const unplugged = (s) => t.lacks("clickhouse") && /Аналитика недоступна: аналитика не подключена/.test(s);
    const bad = [...(await page.locator(".banner.bad").allInnerTexts()), ...(await page.locator(".hole", { has: page.getByRole("button", { name: "Повторить" }) }).allInnerTexts())].filter((s) => !unplugged(s));
    if (!bad.length) return "отказов чтения 0";
    const words = `отказов чтения ${bad.length} · ${bad.join(" | ").replace(/\s+/g, " ").slice(0, 400)}`;
    throw slowHistory(bad) ? new Unproven(words, "история: ClickHouse не ответил за предел") : new Failed(words);
  });
});

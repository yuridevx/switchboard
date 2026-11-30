// Снимки и жесты прототипа «Документы»: node docs/designs/docs/shots.mjs [папка=shots] [адрес=http://localhost:4872]
// Настоящие экраны на моке флота в настоящем размере: «Бот» (13 систем, группы до третьего уровня, устав, правила, 26 дизайнов,
// 144 эталона, 189 случаев) и Switchboard (7 частей, 1081 эталон, 114 запросов договора). Экран — три колонки: структура,
// документ, рабочая сессия. Единица — документ: визуальная страница для человека и версия текстом для агента. Документ живёт
// по правилам дизайн-документа: правка агента жёлтая, клавиша A — «прочитал», «да» закрепляет, «нет» убирает.
// Путь человека целиком: попросил в чате срез → сказал к элементу, как должно быть → сессия перерисовала жёлтым → у жёлтых
// элементов сказал «да» и «нет» → «Закрепить изменения».
// Широкий экран, светлая тема; каждый жест — проверка, которая падает.
// Страница: в web/ — npx vite --port 4872 --strictPort. Браузер — без окна.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const { chromium } = createRequire(path.join(root, "web", "package.json"))("playwright-core");
const out = path.join(here, process.argv[2] ?? "shots");
const base = process.argv[3] ?? "http://localhost:4872";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const results = [];
const check = (name, ok, got) => (results.push([name, !!ok, got]), ok || console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`));
async function page(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: "light", deviceScaleFactor: 2 });
  ctx.setDefaultTimeout(20_000);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => check("страница без ошибок", false, e.message));
  return p;
}
/** still — мок без своих часов: снимок не меняется от прогона к прогону; живой мок нужен там, где отвечает сессия. */
const open = async (p, route, wait, still = true) => {
  await p.goto(`${base}/?mock${still ? "&still" : ""}#${route}`);
  await p.waitForSelector(wait);
  await p.evaluate(() => document.fonts.ready);
};
const shot = (p, name) => p.screenshot({ path: path.join(out, `${name}.png`) });
/** Страница сайта фабрики в центре: готова, когда панель расставила выноски. */
const frame = async (p, ready = ".sb-st") => {
  const f = p.frameLocator("iframe.siteframe");
  await f.locator(ready).first().waitFor();
  return f;
};
const thumbs = async (p) => {
  // миниатюра готова, когда на ней стоит её главное: картинка, слова источника или карточки частей
  for (let i = 0; i < (await p.locator("iframe.vframe").count()); i++) await p.frameLocator("iframe.vframe").nth(i).locator("svg, blockquote, .pcard").first().waitFor();
};
const place = (p, at) => p.locator(`.ttree .tnode[data-place="${at}"]`);
const file = (p, id) => p.locator(`.ttree .tnode.tfile[data-page="${id}"]`);
/** Открыть документ из структуры и дождаться его страницы: в центре — именно она, выноски расставлены. */
const openDoc = async (p, id, ready = ".sb-st") => {
  await file(p, id).click();
  await p.waitForSelector(`.ttree .tfile.sel[data-page="${id}"]`);
  await p.waitForFunction((id) => new URL(document.querySelector("iframe.siteframe")?.src ?? "http://x").searchParams.get("page") === id, id);
  return frame(p, ready);
};
/** Открыть из структуры документ-данные: его рисует пульт. */
const openData = async (p, id, wait) => { await file(p, id).click(); await p.waitForSelector(`.ttree .tfile.sel[data-page="${id}"]`); await p.waitForSelector(wait); };
/** Выноска части на странице документа. */
const pin = (f, id) => f.locator(`.sb-st[data-for="${id}"]`);
/** Слово человека о части — у её элемента: открыть пузырь и нажать кнопку. */
const word = async (f, id, w) => { await pin(f, id).click(); await f.locator(`.sb-pop[data-part="${id}"] button[data-word="${w}"]`).click(); await f.locator(".sb-pop").waitFor({ state: "detached" }); };
const count = (l) => l.count();
const texts = (l) => l.allTextContents();
const say = async (p, text) => { const box = p.locator(".tchat textarea"); await box.fill(text); await box.press("Enter"); };
/** Жест: упал — проверка красная, остальные идут дальше. */
const gesture = async (name, run) => { try { await run(); } catch (e) { check(name, false, String(e.message).split("\n")[0]); } };

/* ===== Снимки: каждый вид экрана ===== */
{
  const p = await page(1440, 900);
  for (const [name, route, wait, more] of [
    ["home", "/docs/bot", ".tdocs .vcard", thumbs],
    ["place", "/docs/bot/at/fight", ".thub .tkids", thumbs],
    ["slice", "/docs/bot/page/flow-bug", "iframe.siteframe", frame],
    ["deps", "/docs/bot/page/deps-fight", "iframe.siteframe", frame],
    ["charter", "/docs/bot/page/charter", "iframe.siteframe", frame],
    ["rules", "/docs/bot/page/rules", "iframe.siteframe", frame],
    ["design", "/docs/bot/page/design-15", "iframe.siteframe", frame],
    ["note", "/docs/bot/page/note-pool", "iframe.siteframe", frame],
    ["source", "/docs/bot/page/words-bug", "iframe.siteframe", (p) => frame(p, "#said")],
    ["journal", "/docs/bot/page/log", ".jlog .jrow"],
    ["tag", "/docs/bot/tag/" + encodeURIComponent("босс"), ".tlistp .drow"],
    ["wait", "/docs/bot/page/wait", ".lrow"],
    ["review", "/docs/bot/page/review-etalon-fight", ".lcard", thumbs],
    ["map", "/docs/bot/page/map", ".mnode"],
    ["contract", "/docs/sb/page/api", "iframe.siteframe"],
    ["second", "/docs/sb", ".tdocs .vcard", thumbs],
  ]) {
    await open(p, route, wait);
    await more?.(p);
    await p.waitForSelector(".tchat .feed-in");
    await shot(p, name);
  }
  await p.context().close();
}

/* ===== Жесты: структура, место, документ ===== */
{
  const p = await page(1440, 900);
  await open(p, "/docs/bot", ".ttree .tfile");
  await gesture("структура", async () => {
    check("структура: документы лежат в дереве на своих местах — устав, правила, срезы", (await count(file(p, "charter"))) === 1 && (await count(file(p, "rules"))) === 1 && (await count(file(p, "wait"))) === 1 && (await count(file(p, "map"))) === 1 && (await count(file(p, "flow-bug"))) === 1, await texts(p.locator(".ttree .tfile .trunc")));
    check("структура: у документа с предложением — знак «ждёт слова», с закреплённым — замок; свободный документ без замка", (await count(file(p, "charter").locator(".tmark.ask"))) === 1 && (await count(file(p, "charter").locator(".tlock"))) === 1 && (await count(file(p, "flow-bug").locator(".tlock"))) === 1 && (await count(file(p, "wait").locator(".tlock"))) === 0);
    check("структура: у места с закреплённым — замок, с нарушением — красный знак", (await count(place(p, "fight").locator(".tlock"))) === 1 && (await count(place(p, "fight").locator(".tmark.bad"))) === 1);
    // шеврон раскрывает место, не открывая его
    await place(p, "fight").locator(".tchev").click();
    await file(p, "deps-fight").waitFor();
    check("структура: шеврон раскрывает место — видны его документы и группы, центр не меняется", (await count(file(p, "review-etalon-fight"))) === 1 && (await count(file(p, "design-3"))) === 1 && (await count(place(p, "fight/dodge"))) === 1 && (await p.locator(".thub").getAttribute("data-at")) === "~");
    check("структура: документы, которых сотни, по одному в ней не стоят", (await count(p.locator('.ttree .tfile[data-page^="etalon-"], .ttree .tfile[data-page^="case-"]'))) === 0);
    await place(p, "fight").locator(".tchev").click();
    await file(p, "deps-fight").waitFor({ state: "detached" });
    check("структура: шеврон сворачивает место", (await count(place(p, "fight/dodge"))) === 0);
    // имя места открывает его и раскрывает путь
    await place(p, "fight").locator(".tname").click();
    await p.waitForSelector('.thub[data-at="fight"]');
    check("структура: имя открывает место — оно выбрано и раскрыто", /sel/.test(await place(p, "fight").getAttribute("class")) && (await count(place(p, "fight/dodge"))) === 1);
    await p.locator(".ttop .ttoggle").click();
    await p.waitForSelector(".tspace.notree");
    check("структура: её можно убрать — документу достаётся её ширина", (await count(p.locator(".ttree"))) === 0);
    await p.locator(".ttoggle.out").click();
    await p.waitForSelector(".ttree");
  });

  await gesture("место", async () => {
    await thumbs(p);
    const here = p.locator(".gist.here");
    check("место: закреплённое его документов — строками: предложение с «Да» и «Нет», нарушенное красным", (await here.locator(".gline.ask .sact").textContent()) === "ДаНет" && (await count(here.locator(".gline.bad"))) === 2 && (await count(here.locator(".gline.ok .tlock"))) === 1, await texts(here.locator(".gline .gtext")));
    check("место: у каждой строки подписан её документ", (await texts(here.locator(".gline .gwhere"))).join("|") === "Кто зависит от боя|Кто зависит от боя|Бой|Кто зависит от боя", await texts(here.locator(".gline .gwhere")));
    check("место: документы строками — у каждого превью страницы, у списка — что в нём стоит; замок у документа с закреплённым", (await count(p.locator(".tdocs .vcard"))) === 3 && (await count(p.locator('.tdocs .vcard[data-view="deps-fight"] iframe'))) === 1 && (await count(p.locator('.tdocs .vcard[data-view="design-3"] iframe'))) === 1 && (await count(p.locator('.tdocs .vcard[data-view="deps-fight"] .drow-b b .tlock'))) === 1 && (await count(p.locator('.tdocs .vcard[data-view="review-etalon-fight"] .vtext p'))) === 5 && (await texts(p.locator(".tdocs .vkind"))).join("|") === "дизайн|срез|обзор", await texts(p.locator(".tdocs .vkind")));
    check("место: что закреплено выше — строкой со знаками", /^Сверху действует/.test(await p.locator(".tups .tnone").textContent()) && (await count(p.locator(".tups [data-up]"))) === 1 && /уклонение/.test(await p.locator(".tdesc").textContent()));
    check("место: внутри — группы с плиткой состояний", (await count(p.locator(".tkids .egroup"))) === 6 && (await count(p.locator(".tkids .etile"))) === 77, await count(p.locator(".tkids .etile")));
    await here.locator('.gline[data-part="fight-90"]').click();
    await p.waitForSelector('.ttree .tfile.sel[data-page="design-3"]');
    const f = await frame(p);
    await f.locator('.sb-pop[data-part="fight-90"]').waitFor();
    check("место: строка закреплённого открывает свой документ и показывает часть на его странице", (await p.locator(".tphead h2").textContent()) === "Бой" && (await p.locator(".tkindw").textContent()) === "дизайн" && /нарушено/.test(await f.locator(".sb-pop .sb-state").textContent()));
    await place(p, "fight").locator(".tname").click();
    await p.waitForSelector('.thub[data-at="fight"]');
  });

  await gesture("малое место", async () => {
    await place(p, "session").locator(".tname").click();
    await p.waitForSelector('.thub[data-at="session"] .tdocs .vcard');
    await thumbs(p);
    check("малое место: один документ — одной карточкой; вкладок и списков нет", (await count(p.locator(".tdocs .vcard"))) === 1 && (await count(p.locator(".thub .ctypes"))) === 0 && (await count(p.locator(".thub .drow[data-entity]"))) === 0 && (await count(p.locator(".thub .tkind"))) === 0);
    check("малое место: здесь ничего не закреплено — сказано словами, рядом закреплённое выше", /^Здесь ничего не закреплено. Сверху действует$/.test(await p.locator(".tups .tnone").textContent()) && (await count(p.locator(".gist.here .gline"))) === 0 && (await count(p.locator(".gist.here input"))) === 0, await p.locator(".tups .tnone").textContent());
    await shot(p, "place-small");
    await place(p, "fight").locator(".tname").click();
    await p.waitForSelector('.thub[data-at="fight"]');
  });

  await gesture("строки с превью", async () => {
    await open(p, "/docs/bot/at/fight", ".thub .tkids");
    await thumbs(p);
    // документ в любом списке — строкой: превью его страницы, имя и «что это», справа — вид и дата
    const row = p.locator('.tdocs .drow[data-view="deps-fight"]'), box = await row.boundingBox(), th = await row.locator(".vthumb").boundingBox(), name = await row.locator(".drow-b b").boundingBox(), list = await p.locator(".tdocs").boundingBox();
    check("документы места — строками с превью: превью слева, имя и описание рядом, строка во всю ширину списка", box.width > list.width - 20 && th.x < name.x && th.width <= 130 && Math.abs(th.y + th.height / 2 - (box.y + box.height / 2)) < 6 && (await count(row.locator("iframe.vframe"))) === 1 && /^От кого зависит бой/.test(await row.locator(".vabout").textContent()), { row: Math.round(box.width), list: Math.round(list.width) });
    // плитка мест читается без наведения: сколько в ряду и сколько не в порядке — словом состояния из устава
    const tiles = await p.locator(".tkids .egroup").evaluateAll((els) => els.map((e) => ({ text: e.querySelector(".ecount").textContent, all: e.querySelectorAll(".etile").length, bad: e.querySelectorAll(".etile.bad").length })));
    check("плитка мест: у ряда число документов и число не в порядке — словом устава", tiles.length > 3 && tiles.some((x) => x.bad) && tiles.every((x) => x.text === (x.all ? `${x.all}${x.bad ? ` · ${x.bad} не держит` : ""}` : "")), tiles.map((x) => x.text));
    await shot(p, "place-rows");
    await open(p, "/docs/bot/at/fight/target", ".drows .drow[data-entity]");
    const ents = p.locator(".drows .drow[data-entity]"), first = ents.first();
    await p.frameLocator(".drows .drow[data-entity] iframe.vframe").first().locator("svg").first().waitFor();
    check("документы вида «сотнями» в своём месте — такими же строками с превью: знак состояния, имя, пометка, слово состояния", (await count(ents)) === 10 && (await count(p.locator(".drows .drow[data-entity] iframe.vframe"))) === 10 && (await count(first.locator(".drow-b b .etile"))) === 1 && (await first.locator(".vmeta .vkind").textContent()) === "не держит" && (await count(p.locator(".thub .erow"))) === 0, await count(ents));
    await shot(p, "entity-rows");
    await first.click();
    await p.waitForSelector(".tphead .tpager");
    check("строка открывает документ; соседей по списку листают", /^1 из 10$/.test(await p.locator(".tpager span").textContent()));
  });

  await gesture("список", async () => {
    await file(p, "wait").click();
    await p.waitForSelector(".tlistp .lrow");
    const rows = await count(p.locator(".tlistp .lrow"));
    check("«Ждёт слова»: всё, что ждёт слова в документах проекта, одним списком по местам", rows === 10 && (await count(p.locator(".tlistp .lgroup"))) === 6, rows);
    check("«Ждёт слова»: у строки подписан документ, в котором стоит предложение", (await p.locator('.lrow[data-part="boss-api"] .lrow-by').textContent()) === "Кто зависит от боя" && (await p.locator('.lrow[data-part="bug-place"] .lrow-by').textContent()) === "Устав фабрики");
    await p.locator('.lrow[data-part="boss-api"] .sgo').click();
    await p.waitForSelector('.tray .tword[data-for="boss-api"]');
    check("«Ждёт слова»: «Да» в строке кладёт слово в изменения — документ ещё не тронут", (await p.locator('.tray .tword[data-for="boss-api"]').getAttribute("data-word")) === "yes" && (await p.locator('.tray .tword[data-for="boss-api"] small').textContent()) === "Кто зависит от боя" && (await count(p.locator('.lrow[data-part="boss-api"] .sact[data-pend="yes"]'))) === 1);
    await p.locator('.lrow[data-part="boss-api"] .squiet').click();
    await p.locator('.tray .tword[data-for="boss-api"]').waitFor({ state: "detached" });
    check("«Ждёт слова»: «Вернуть» убирает слово из изменений", (await count(p.locator('.lrow[data-part="boss-api"] .sgo'))) === 1);
    await p.locator('.lrow[data-part="boss-api"] .lrow-t').click();
    const f = await frame(p);
    await f.locator('.sb-pop[data-part="boss-api"]').waitFor();
    check("«Ждёт слова»: строка открывает документ — у жёлтого элемента страницы открыт пузырь с «Да» и «Нет»", (await p.locator(".tphead h2").textContent()) === "Кто зависит от боя" && (await texts(f.locator(".sb-pop .sb-acts button"))).join("|") === "Да|Нет", await texts(f.locator(".sb-pop .sb-acts button")));
  });

  await gesture("ревью", async () => {
    await place(p, "fight").locator(".tname").click();
    await file(p, "review-etalon-fight").click();
    await p.waitForSelector(".lcards .lcard");
    await thumbs(p);
    check("ревью: эталоны, что ждут слова, — картинками записей", (await count(p.locator(".lcards .lcard iframe"))) === 5);
    await shot(p, "review-board");
    await p.locator(".lcards .lcard .vthumb").first().click();
    const f = await frame(p);
    await f.locator('.sb-pop .sb-acts button[data-word="yes"]').waitFor();
    const st = await f.locator(".sb-pop").getAttribute("data-part");
    check("ревью: эталон открыт из списка — его листают; у жёлтого элемента сразу открыт пузырь со словом", (await p.locator(".tpager span").textContent()) === "1 из 5" && (await p.locator(".tkindw").textContent()) === "эталон" && /^et-/.test(st ?? ""), st);
    await f.locator('.sb-pop .sb-acts button[data-word="yes"]').click();
    await f.locator(".sb-st[data-pend='yes']").waitFor();
    check("ревью: «Да» у элемента — на выноске знак решения, слово в изменениях", (await count(p.locator('.tray .tword[data-for^="doc:etalon-"][data-word="yes"]'))) === 1 && (await p.locator('.tray .tword[data-word="yes"] .tword-t').textContent()).startsWith("Документ целиком"));
    await shot(p, "review-one");
    await p.locator('.tpager button[aria-label="Следующий"]').click();
    await p.waitForFunction(() => document.querySelector(".tpager span")?.textContent === "2 из 5");
    const g = await frame(p);
    await g.locator('.sb-st[data-part-state="ask"]').click();
    await g.locator('.sb-pop .sb-acts button[data-word="no"]').click();
    await p.waitForSelector('.tray .tword[data-word="no"]');
    check("ревью: «Следующий» открывает следующий эталон; слова по разным эталонам копятся в одних изменениях", (await count(p.locator(".tray .tword"))) === 2 && (await p.locator('.tray .tword[data-word="no"]').getAttribute("data-for")) !== (await p.locator('.tray .tword[data-word="yes"]').getAttribute("data-for")));
    for (let i = 0; i < 2; i++) await p.locator(".tray .tword button").first().click();
  });

  await gesture("карта", async () => {
    await file(p, "map").click();
    await p.waitForSelector('.tmap .mnode[data-map="fight/dodge"]');
    // проект, 13 систем и 21 группа под ними
    check("карта: проект, его системы и их группы — два уровня разом", (await count(p.locator(".tmap .mnode"))) === 35, await count(p.locator(".tmap .mnode")));
    await p.locator('.tmap .mnode[data-map="fight"]').click();
    await p.waitForSelector('.tmap[data-map-at="fight"] .mnode[data-map="fight/dodge/pool"]');
    check("карта: нажатие на место погружает — оно становится корнем, видны его группы и их группы", (await count(p.locator(".tmap .mnode"))) === 10, await count(p.locator(".tmap .mnode")));
    await shot(p, "map-dive");
    await p.locator(".tmap .tcrumbs button").first().click();
    await p.waitForSelector('.tmap[data-map-at="~"]');
    await p.locator('.tmap .mnode[data-map="fight"]').click();
    await p.locator('.tmap .mnode[data-map="fight/dodge/pool"]').click();
    await p.waitForSelector('.thub[data-at="fight/dodge/pool"]');
    check("карта: последнее место открывается своей страницей", (await count(file(p, "note-pool"))) === 1);
  });

  await gesture("разбор", async () => {
    const f = await openDoc(p, "note-pool");
    check("разбор — визуальный документ: картинка по записям, а не текст; закреплённого в нём нет — замка в шапке нет", (await count(f.locator("#pic svg #row-3"))) === 1 && (await count(f.locator("#own .own > div"))) === 3 && (await count(p.locator(".tphead .tlock"))) === 0);
    await pin(f, "pool-1s").click();
    await f.locator('.sb-pop[data-part="pool-1s"]').waitFor();
    check("часть из другого документа: в пузыре — её слова, состояние, что видит проверка и чей это документ", /Бот не стоит в луже дольше секунды/.test(await f.locator(".sb-pop .sb-b").textContent()) && /нарушено · эталон/.test(await f.locator(".sb-pop .sb-state").textContent()) && (await f.locator(".sb-pop > .sb-link").textContent()) === "Бой: уклонение");
    await shot(p, "note-part");
    await f.locator(".sb-pop > .sb-link").click();
    await p.waitForSelector('.ttree .tfile.sel[data-page="design-14"]');
    check("часть из другого документа: имя документа в пузыре открывает его", (await p.locator(".tphead h2").textContent()) === "Бой: уклонение");
    const g = await openDoc(p, "note-pool");
    await g.locator("#to-deps").click();
    await p.waitForSelector('.ttree .tfile.sel[data-page="deps-fight"]');
    check("ссылки: ссылка на странице открывает другой документ в пульте", (await p.locator(".tphead h2").textContent()) === "Кто зависит от боя");
    await openDoc(p, "note-pool");
    check("документ: видно, из чего и кем он построен", /эталоны луж/.test(await p.locator("[data-made]").textContent()));
  });

  await gesture("устав", async () => {
    const f = await openDoc(p, "charter", '.sb-st[data-for="verdict"]');
    check("устав — визуальный документ: роли и передачи; закреплённое и предложенное стоят на них выносками", (await count(f.locator("#pic svg #n-expert"))) === 1 && (await count(f.locator(".sb-st"))) === 4 && (await count(f.locator('.sb-st[data-part-state="ask"]'))) === 1 && (await p.locator(".tkindw").textContent()) === "устав" && (await count(p.locator(".tphead .tlock"))) === 1);
    // слово — у элемента страницы
    await pin(f, "bug-place").click();
    await f.locator('.sb-pop[data-part="bug-place"]').waitFor();
    check("слово у элемента: у предложенного — «Да» и «Нет», своего документа пузырь не подписывает", (await texts(f.locator(".sb-pop .sb-acts button"))).join("|") === "Да|Нет" && (await count(f.locator(".sb-pop > .sb-link"))) === 0 && /ждёт слова · фабрика · show@server/.test(await f.locator(".sb-pop .sb-state").textContent()), await f.locator(".sb-pop .sb-state").textContent());
    await shot(p, "charter-word");
    await f.locator('.sb-pop .sb-acts button[data-word="yes"]').click();
    await p.waitForSelector('.tray .tword[data-for="bug-place"]');
    await pin(f, "bug-place").and(f.locator('[data-pend="yes"]')).waitFor();
    check("слово у элемента: «Да» встало в изменения с именем документа, на выноске — знак решения", (await p.locator('.tray .tword[data-for="bug-place"] small').textContent()) === "Устав фабрики" && (await p.locator('.tray .tword[data-for="bug-place"] i').textContent()) === "+");
    await pin(f, "bug-place").click();
    await f.locator('.sb-pop .sb-acts button[data-word="back"]').waitFor();
    check("слово у элемента: сказанное видно в пузыре и возвращается", /^закрепится/.test(await f.locator(".sb-pop .sb-acts").textContent()));
    await f.locator('.sb-pop .sb-acts button[data-word="back"]').click();
    await p.locator('.tray .tword[data-for="bug-place"]').waitFor({ state: "detached" });
    await pin(f, "verdict").click();
    await f.locator('.sb-pop[data-part="verdict"]').waitFor();
    check("слово у элемента: у закреплённого — «Снять»; видно, чем оно держится", (await texts(f.locator(".sb-pop .sb-acts button"))).join("|") === "Снять" && /держится · фабрика/.test(await f.locator(".sb-pop .sb-state").textContent()));
    await p.keyboard.press("Escape");
    // второй вид документа — версия для агента
    await p.locator('.tforms [aria-label="Версия для агента"]').click();
    await p.waitForSelector('.tagent pre[data-agent="charter"]:not(:empty)');
    const md = await p.locator(".tagent pre").textContent();
    check("версия для агента: Markdown — закреплённое с замком и тем, чем держится, предложенное, свободная часть", /^# Устав фабрики/.test(md) && (md.match(/^🔒 \*\*/gm) ?? []).length === 3 && /🔒 \*\*Работа кончается вердиктом знатока, а не кодера\*\* — держится, фабрика/.test(md) && /🟡 \*\*Баг без места в коде к кодерам не идёт\*\* — предложено: show@server/.test(md) && /Груминг идёт раз в сутки/.test(md), md.slice(0, 200));
    check("версия для агента: страница на это время убрана, слова в ней не говорят", !(await p.locator("iframe.siteframe").isVisible()) && (await count(p.locator(".tagent button"))) === 0);
    await shot(p, "charter-agent");
    await p.locator('.tforms [aria-label="Страница"]').click();
    await pin(f, "verdict").waitFor();
    check("версия для агента: возврат к странице — она на месте", (await p.locator("iframe.siteframe").isVisible()) && (await count(f.locator(".sb-st"))) === 4);
  });

  await gesture("правила", async () => {
    const f = await openDoc(p, "rules", 'svg [data-part="down-only"][data-part-state]');
    check("правила — визуальный документ: слои проекта, закреплённое стоит на стрелке", (await count(f.locator("#pic svg #layer-2"))) === 1 && (await count(f.locator('svg [data-part="down-only"][data-part-state="ok"]'))) === 1 && (await p.locator(".tkindw").textContent()) === "правила");
  });

  await gesture("срез", async () => {
    const f = await openDoc(p, "flow-bug", '.sb-st[data-for="verdict"]');
    check("срез: части стоят на странице выносками — своя и три из устава", (await count(f.locator(".sb-st"))) === 4 && (await count(p.locator(".tphead .tlock"))) === 1, await texts(f.locator(".sb-st")));
    await pin(f, "inbox-6h").click();
    await f.locator('.sb-pop[data-part="inbox-6h"]').waitFor();
    check("срез: у своей части пузырь без имени документа — сводят, что видит проверка", (await count(f.locator(".sb-pop > .sb-link"))) === 0 && /сводят · фабрика/.test(await f.locator(".sb-pop .sb-state").textContent()) && /сейчас до 9 ч/.test(await f.locator(".sb-pop").textContent()));
    await pin(f, "verdict").click();
    await f.locator('.sb-pop[data-part="verdict"]').waitFor();
    check("срез: у части из устава в пузыре — имя устава", (await f.locator(".sb-pop > .sb-link").textContent()) === "Устав фабрики");
    await p.keyboard.press("Escape");
    const d = await openDoc(p, "deps-fight");
    await d.locator("#s-move").click();
    await p.waitForSelector('.thub[data-at="move"]');
    check("срез: сосед на картинке ведёт вглубь — открыто его место", true);
  });

  await gesture("оглавление", async () => {
    await open(p, "/docs/bot/at/fight", ".thub .tkids");
    check("описание: у каждого документа — одна строка, что это; она стоит на его карточке", /^От кого зависит бой/.test(await p.locator('.tdocs .vcard[data-view="deps-fight"] .vabout').textContent()) && (await count(p.locator(".tdocs .vcard .vabout"))) === 3);
    await p.locator('.thead [aria-label="Версия для агента"]').click();
    await p.waitForSelector('.tagent pre[data-agent="at:fight"]:not(:empty)');
    const md = await p.locator(".tagent pre").textContent();
    check("оглавление места для агента складывается само: что действует здесь и сверху, что ждёт слова, документы по строке, что внутри",
      /^# Бой/.test(md) && /## Действует здесь[\s\S]*🔒 Бой не зависит от кампании — держится; документ «Кто зависит от боя» \(page\/deps-fight\)/.test(md) && /🔒 Работа кончается вердиктом знатока, а не кодера[^\n]*сверху: Бот/.test(md)
      && /## Ждёт слова\s*🟡 Боссы ходят в бой только через его API/.test(md) && /- \*\*Кто зависит от боя\*\* \(page\/deps-fight\) — срез: От кого зависит бой/.test(md) && /- Эталоны: 77/.test(md) && /## Внутри[\s\S]*- Уклонение \(at\/fight\/dodge\)/.test(md), md.slice(0, 300));
    // отбор: одноразовый срез без закреплённого в оглавление не идёт — он назван числом; закреплённое мест внутри — дословно
    // разбор «Почему лужи красные» — одноразовый срез без своего закреплённого: в оглавление своего места не идёт, назван числом
    await open(p, "/docs/bot/at/fight/dodge/pool", ".thub");
    await p.locator('.thead [aria-label="Версия для агента"]').click();
    await p.waitForSelector('.tagent pre[data-agent="at:fight/dodge/pool"]:not(:empty)');
    const leaf = await p.locator(".tagent pre").textContent();
    check("оглавление: одноразовый срез без закреплённого в него не идёт и назван числом; обзоров пульта в оглавлении нет", !/note-pool/.test(leaf) && /- вне оглавления: 1 — одноразовые без закреплённого; найти: doc_list \{place: "fight\/dodge\/pool"\}/.test(leaf) && !/вне оглавления|review-/.test(md), leaf.slice(-300));
    check("оглавление: закреплённое мест внутри — дословно, под своим местом; документы вида «сотнями» — числом",
      /- Уклонение \(at\/fight\/dodge\)\n\s+🔒 Бот не стоит в луже дольше секунды — нарушено; документ «Бой: уклонение» \(page\/design-14\)/.test(md) && /- Эталоны: 77, не держит — \d+/.test(md), md.slice(-500));
    await open(p, "/docs/bot", ".thub");
    await p.locator('.thead [aria-label="Версия для агента"]').click();
    await p.waitForSelector('.tagent pre[data-agent="at:"]:not(:empty)');
    const all = await p.locator(".tagent pre").textContent(), size = { lines: all.split("\n").length, bytes: new TextEncoder().encode(all).length, fixed: (all.match(/🔒/g) ?? []).length };
    // мера — предел индекса памяти Claude Code: 200 строк или 25 КБ
    check("оглавление проекта — всё закреплённое проекта дословно — входит в меру индекса памяти: 200 строк и 25 КБ", size.fixed >= 15 && size.lines <= 200 && size.bytes <= 25_000 && /- \*\*Устав фабрики\*\* \(page\/charter\)/.test(all) && !/page\/wait\b|page\/log\b|page\/map\b/.test(all), size);
    await shot(p, "place-index");
    await p.locator('.thead [aria-label="Страница"]').click();
    await p.waitForSelector(".thub .tkids");
  });

  await gesture("откуда и где показана", async () => {
    await open(p, "/docs/bot/page/charter", "iframe.siteframe");
    const f = await frame(p, '.sb-st[data-for="verdict"]');
    await pin(f, "verdict").click();
    await f.locator('.sb-pop[data-part="verdict"]').waitFor();
    check("закреплённое и есть источник: в пузыре — чьё слово, какими словами и когда; ссылка ведёт в разговор", /«работу закрывает знаток, а не тот, кто писал» — вы, /.test(await f.locator(".sb-pop .sb-src").textContent()) && (await f.locator(".sb-pop .sb-src .sb-link").textContent()) === "в разговоре");
    check("обратные ссылки: в пузыре видно, где часть ещё показана", /^показана в:/.test(await f.locator(".sb-pop .sb-seen").textContent()) && (await texts(f.locator(".sb-pop .sb-seen .sb-link"))).join("|") === "Как баг идёт от входа до ревью");
    await shot(p, "part-source");
    // разговор, в котором сказано: колонка сессии открывает его
    await f.locator(".sb-pop .sb-src .sb-link").click();
    await p.waitForSelector('.tchat [data-conv="cto@server"]');
    check("откуда: ссылка открывает разговор той сессии, где сказано слово", (await p.locator(".tsess").textContent()) === "СТО");
    await pin(f, "verdict").click();
    await f.locator(".sb-pop .sb-seen .sb-link").click();
    await p.waitForSelector('.ttree .tfile.sel[data-page="flow-bug"]');
    check("обратные ссылки: имя документа открывает его", (await p.locator(".tphead h2").textContent()) === "Как баг идёт от входа до ревью");
    await p.locator(".tsess").click();
    await p.locator('[data-session="show@server"]').click();
    await p.waitForSelector('.tchat [data-conv="show@server"]');
  });

  await gesture("связи и журнал", async () => {
    await openDoc(p, "flow-bug", '.sb-st[data-for="verdict"]');
    await p.locator('.tforms [aria-label="Связи и журнал"]').click();
    await p.waitForSelector(".tinfo .jrow");
    const info = p.locator(".tinfo");
    check("связи документа — сведениями: что его страница показывает из других документов и кто на него ссылается", (await texts(info.locator('[data-links="shows"] .tlink .muted'))).join("|") === "Устав фабрики|Устав фабрики|Устав фабрики" && (await texts(info.locator('[data-links="back"] .tlink-t'))).join("|") === "Кто зависит от боя|Как должен идти баг: слова 26 ноя.", await texts(info.locator(".tlink-t")));
    check("журнал документа: версии, предложения и слова человека — со словами, с которых это началось, и разговором", (await count(info.locator('.jrow[data-what="drew"] [data-rev="1"]'))) === 1 && /закрепил\s*Тикет лежит в инбоксе не дольше шести часов\s*тикет не должен лежать в инбоксе дольше шести часов/.test(await info.locator('.jrow[data-what="yes"] .jbody').textContent()) && (await count(info.locator('.jrow[data-what="yes"] [data-talk="show@server"]'))) === 1, await info.locator('.jrow[data-what="yes"] .jbody').textContent());
    await shot(p, "doc-info");
    await info.locator('[data-links="shows"] .tlink').first().click();
    await p.waitForSelector('.ttree .tfile.sel[data-page="charter"]');
    const f = await frame(p, ".sb-pop");
    check("связи: строка открывает документ части и показывает её на странице", (await f.locator(".sb-pop").getAttribute("data-part")) === "verdict");
    // в уставе: его части показаны в срезе
    await p.locator('.tforms [aria-label="Связи и журнал"]').click();
    await p.waitForSelector('.tinfo [data-links="shown"]');
    check("обратные ссылки документа: где показаны его части", (await count(p.locator('.tinfo [data-links="shown"] .tlink'))) === 3 && (await p.locator('.tinfo [data-links="shown"] .tlink-t').first().textContent()) === "Как баг идёт от входа до ревью" && (await count(p.locator('.tinfo .tschema [data-must="flow"].ok'))) === 1);
  });

  await gesture("журнал проекта", async () => {
    await openData(p, "log", ".jlog .jrow");
    const rows = await count(p.locator(".jlog .jrow"));
    check("журнал проекта — журналы его документов подряд, по дням, новое сверху", rows > 40 && (await count(p.locator(".jlog .lgroup"))) > 5 && (await p.locator(".jlog .jrow").first().getAttribute("data-what")) === "offer", rows);
    check("журнал: у строки — документ, а где есть — версия и разговор", (await p.locator('.jrow[data-what="offer"][data-doc="charter"] [data-to-doc]').textContent()) === "Устав фабрики" && (await count(p.locator('.jrow[data-what="offer"][data-doc="charter"] [data-talk]'))) === 1 && (await count(p.locator('.jrow[data-doc="flow-bug"] [data-rev="1"]'))) === 1);
    await p.locator('.jrow[data-what="offer"][data-doc="charter"] [data-to-doc]').click();
    await p.waitForSelector('.ttree .tfile.sel[data-page="charter"]');
    const f = await frame(p, ".sb-pop");
    check("журнал: строка ведёт в документ — к той части, о которой она", (await f.locator(".sb-pop").getAttribute("data-part")) === "bug-place");
  });

  await gesture("источник", async () => {
    await openDoc(p, "words-bug", "#said");
    check("документ-источник закреплён целиком: замок в шапке нажат, слова «целиком» рядом нет; в структуре — замок", (await count(p.locator(".tphead .twhole-w"))) === 0 && (await p.locator(".tphead .twhole").getAttribute("aria-pressed")) === "true" && (await count(file(p, "words-bug").locator(".tlock"))) === 1 && (await p.locator(".tkindw").textContent()) === "источник");
    await p.locator('.tforms [aria-label="Версия для агента"]').click();
    await p.waitForSelector('.tagent pre[data-agent="words-bug"]:not(:empty)');
    const md = await p.locator(".tagent pre").textContent();
    check("источник в версии для агента: менять нельзя, только уточнять; откуда — ваши слова; схема вида", /🔒 \*\*Документ закреплён целиком\*\* — закреплён целиком: уточнять можно, менять нельзя\s*откуда: «это мои слова — менять нельзя, только уточнять» — вы/.test(md) && /## Вид «источник»\s*обязательные блоки страницы: Слова/.test(md) && /на него ссылается|ссылается на: page\/flow-bug/.test(md), md);
    await p.locator('.tforms [aria-label="Страница"]').click();
    // снять замок — тоже слово: копится в изменениях
    await p.locator(".tphead .twhole").click();
    await p.waitForSelector('.tray .tword[data-for="doc:words-bug"]');
    check("источник: «снять замок» — слово в изменениях, пока не применено — документ закреплён", (await p.locator('.tray .tword[data-for="doc:words-bug"] i').textContent()) === "−" && (await p.locator('.tray .tword[data-for="doc:words-bug"] .tword-t').textContent()) === "Документ целикомКак должен идти баг: слова 26 ноя." && (await p.locator(".tphead .twhole").getAttribute("aria-pressed")) === "true");
    await p.locator(".tphead .twhole").click();
    await p.locator('.tray .tword[data-for="doc:words-bug"]').waitFor({ state: "detached" });
  });

  await gesture("теги", async () => {
    await openDoc(p, "note-pool");
    await p.locator('.tphead .ttag[data-tag="регрессия"]').click();
    await p.waitForSelector('.tlistp[data-tag="регрессия"] .drow');
    const docs = await p.locator(".tlistp .drow").evaluateAll((els) => els.map((e) => e.getAttribute("data-doc")));
    check("теги через весь проект: по тегу — документы всех мест и видов разом", docs.includes("note-pool") && docs.some((d) => d.startsWith("etalon-")) && docs.some((d) => d.startsWith("case-")) && (await count(p.locator(".tlistp .lgroup"))) > 3 && (await p.locator(".tphead h2").textContent()) === "Тег «регрессия»", docs.length);
    await p.locator(".tlistp .drow").first().click();
    await p.waitForSelector(".tphead .tpager");
    check("теги: документ открыт из списка по тегу — его листают", /^1 из \d+$/.test(await p.locator(".tpager span").textContent()));
  });

  await gesture("схема вида", async () => {
    await open(p, "/docs/bot/at/endgame", ".tdocs .vcard");
    check("схема вида: документ, у которого нет обязательного блока, отмечен на карточке", (await p.locator(".tdocs .vcard .schip.bad").textContent()) === "не по схеме вида");
    await p.locator(".tdocs .vcard").click();
    await p.waitForSelector(".tphead [data-lacks]");
    await p.locator('.tforms [aria-label="Связи и журнал"]').click();
    await p.waitForSelector(".tinfo .tschema");
    check("схема вида: устав фабрики называет обязательные блоки вида; видно, каких нет", (await p.locator(".tphead [data-lacks]").textContent()) === "нет: Как надо и как есть" && (await count(p.locator('.tschema [data-must="scene"].ok'))) === 1 && (await p.locator('.tschema [data-must="words"].bad').textContent()) === "нет: Как надо и как есть");
  });

  await gesture("шапка структуры", async () => {
    await open(p, "/docs/bot", ".ttree .tfile");
    const top = await p.locator(".ttop").boundingBox();
    check("шапка структуры: надписи раздела нет — строка сама поиск, высотой с шапку документа", (await count(p.locator(".pane.list h1"))) === 0 && top.height <= 42 && (await p.locator(".ttop .tfind input").getAttribute("placeholder")) === "Найти" && (await count(p.locator(".pane.list .mantine-Select-root"))) === 0, Math.round(top.height));
    // проект — корень структуры: имя видно целиком, сменить его можно у имени
    const rootRow = place(p, "~");
    check("проект — корень структуры: имя целиком, рядом — смена проекта", (await rootRow.locator(".tname .trunc").textContent()) === "Бот" && (await rootRow.locator(".tname .trunc").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)) && (await count(rootRow.locator(".tswitch"))) === 1);
    await rootRow.locator(".tswitch").click();
    await p.locator('[data-project="sb"]').click();
    await p.waitForFunction(() => document.querySelector('.ttree .tnode[data-place="~"] .tname .trunc')?.textContent === "Switchboard");
    await file(p, "flow-request").waitFor();
    check("смена проекта у корня: открыт другой проект — его структура и его корень", /#\/docs\/sb$/.test(p.url()) && (await count(file(p, "charter"))) === 1 && (await count(place(p, "fight"))) === 0, p.url());
    await place(p, "~").locator(".tswitch").click();
    await p.locator('[data-project="bot"]').click();
    await p.waitForFunction(() => document.querySelector('.ttree .tnode[data-place="~"] .tname .trunc')?.textContent === "Бот");
  });

  await gesture("поиск", async () => {
    await open(p, "/docs/bot", ".ttree .tfile");
    await p.locator(".tfind input").fill("луж");
    await p.waitForSelector(".ttree[data-found]");
    const found = await p.locator(".ttree .tfile").evaluateAll((els) => els.map((e) => e.getAttribute("data-page")));
    check("поиск по документам проекта: по именам, описаниям и закреплённым частям — и там, где место свёрнуто", found.includes("note-pool") && found.includes("design-14") && !found.includes("charter") && (await file(p, "design-14").locator(".tpath").textContent()) === "Уклонение", found);
    await file(p, "design-14").click();
    await p.waitForSelector(".tphead h2:text-is('Бой: уклонение')");
    await p.locator('.tfind [aria-label="Сбросить поиск"]').click();
    await p.waitForSelector('.ttree[aria-label="Структура"]');
    check("поиск: сброс возвращает структуру", (await count(place(p, "fight"))) === 1);
  });

  await gesture("дизайн", async () => {
    await open(p, "/docs/bot/page/design-15", "iframe.siteframe");
    const f = await frame(p);
    check("дизайн ждёт слова: предложенные части жёлтые на его странице, в шапке — «да» на все", (await count(f.locator('#parts .pcard[data-part-state="ask"]'))) === 2 && /^Да на все: 2$/.test(await p.locator(".tphead .tall").textContent()) && /ждёт слова/.test(await p.locator(".tphead .tstate").textContent()));
    await p.locator(".tphead .tall").click();
    await p.waitForFunction(() => document.querySelectorAll(".tray .tword").length === 2);
    await f.locator('.sb-st[data-pend="yes"] >> nth=1').waitFor();
    check("«Да на все»: оба предложения в изменениях, на выносках — знак решения", (await count(f.locator('.sb-st[data-pend="yes"]'))) === 2 && (await count(p.locator(".tphead .tall"))) === 0);
    for (let i = 0; i < 2; i++) await p.locator(".tray .tword button").first().click();
  });

  await gesture("API", async () => {
    await open(p, "/docs/sb/page/api", "iframe.siteframe");
    const f = await frame(p);
    // API — обычный документ: его страницу рисует агент из договора в коде, особого рисовальщика в пульте нет
    check("API — обычный документ со страницей: команды из настоящих схем, по хозяевам; в пульте своего рисовальщика нет", (await count(f.locator("details.req"))) === 114 && (await count(f.locator('main > section[id^="o-"]'))) === 26 && (await count(p.locator(".api, .api-list"))) === 0 && (await p.locator(".tphead h2").textContent()) === "API" && (await count(p.locator(".tphead .twhole"))) === 1, await count(f.locator("details.req")));
    await pin(f, "say-human").click();
    await f.locator(".sb-pop").waitFor();
    check("API: на команде стоит закреплённая часть другого документа — в пузыре её слова и имя её документа", (await f.locator("#r-doc\\.say .chip[data-part]").textContent()) === "только человек" && /Закрепляет только человек/.test(await f.locator(".sb-pop").textContent()) && (await f.locator(".sb-pop > .sb-link").textContent()) === "Правила: Договор", await f.locator(".sb-pop").textContent());
    await p.keyboard.press("Escape");
    await f.locator("#r-ticket\\.new > summary b").click();
    await f.locator("#r-ticket\\.new[open]").waitFor();
    const fields = await f.locator('#r-ticket\\.new [data-io="Ввод"] .fld span:first-child').allTextContents();
    check("API: нажатие на команду раскрывает её поля ввода и ответа с типами и пример", fields.includes("title") && fields.includes("place") && (await count(f.locator("#r-ticket\\.new pre.ex"))) === 1, fields);
    check("API: страница входит в колонку — вбок ничего не прокручивается", await f.locator("body").evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth && ![...document.querySelectorAll("main *")].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible")));
    check("вторая фабрика: своя рабочая сессия", /show@laptop/.test(await p.locator(".tchat .conv-head").textContent()));
    await open(p, "/docs/sb/page/charter", "iframe.siteframe");
    const g = await frame(p);
    check("вторая фабрика: её устав — тоже страница; части без своего элемента стоят на ней карточками", (await count(g.locator("#pic svg #n-ci"))) === 1 && (await count(g.locator("#parts .pcard"))) === 3 && (await count(g.locator('#parts .pcard[data-part-state="ask"]'))) === 1 && (await count(g.locator(".sb-st"))) === 6, await count(g.locator(".sb-st")));
  });
  await p.context().close();
}

/* ===== Жесты: работа через рабочую сессию — мок живой ===== */
/** Комментарий у элемента страницы: клавиша C в пульте, элемент, слова в поле у самого элемента. keep: false — поле остаётся открытым. */
const note = async (p, f, el, text, o = {}) => {
  await p.locator(".tphead h2").click();
  await p.keyboard.press("KeyC");
  await f.locator("body.sb-c").waitFor();
  await f.locator(el).click(o.at ? { position: o.at } : undefined);
  await f.locator(".sb-pop textarea").fill(text);
  if (o.keep !== false) await f.locator(".sb-pop textarea").press("Enter");
};
/** Где на экране страницы стоит её элемент: края и размер окна страницы. */
const rectIn = (l) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight }; });
const inside = (r) => r.top >= 0 && r.left >= 0 && r.bottom <= r.vh && r.right <= r.vw;
{
  const p = await page(1440, 900);
  await open(p, "/docs/bot/at/move", ".thub", false);
  await p.waitForSelector(".tchat .feed-in .me");
  await gesture("оболочка", async () => {
    const rail = await p.locator(".rail").boundingBox();
    check("панель разделов: одни значки, узкая; слово раздела — имя ссылки", rail.width <= 50 && (await count(p.locator('.rail a[aria-label="Документы"].active'))) === 1 && (await p.locator(".rail a").first().textContent()) === "", Math.round(rail.width));
    // граница колонки сессии тянется; при смене окна доля колонки сохраняется
    const edge = p.locator('.tspace > .pane-edge[data-edge="docs.w.chat"]'), was = (await p.locator(".tchat").boundingBox()).width, e = await edge.boundingBox();
    await p.mouse.move(e.x + e.width / 2, e.y + 200);
    await p.mouse.down();
    await p.mouse.move(e.x + e.width / 2 - 120, e.y + 200, { steps: 4 });
    await p.mouse.up();
    const now = (await p.locator(".tchat").boundingBox()).width, share = now / (await p.locator(".tspace").boundingBox()).width;
    check("границы панелей: колонку сессии можно растянуть", Math.abs(now - was - 120) <= 3, { was: Math.round(was), now: Math.round(now) });
    await p.setViewportSize({ width: 1700, height: 900 });
    await p.waitForFunction((s) => { const c = document.querySelector(".tchat").getBoundingClientRect().width, t = document.querySelector(".tspace").getBoundingClientRect().width; return Math.abs(c / t - s) < 0.01; }, share);
    check("границы панелей: при смене окна доля колонки сохраняется", true);
    await p.setViewportSize({ width: 1440, height: 900 });
    await edge.dblclick();
    await p.waitForFunction((w) => Math.abs(document.querySelector(".tchat").getBoundingClientRect().width - w) <= 3, was);
    check("границы панелей: двойное нажатие возвращает ширину по умолчанию", true);
  });

  await gesture("чат: срез", async () => {
    const box = p.locator(".tchat .composer-box");
    const area = await box.locator("textarea").boundingBox();
    check("низ сессии: в поле — о чём сообщение, текст в две строки, скрепка и отправка", (await count(box.locator(".tabout"))) === 1 && area.height >= 48 && area.height <= 56 && (await count(box.locator('button[aria-label="Приложить файл"]'))) === 1 && (await count(box.locator('button[aria-label="Отправить"]'))) === 1, Math.round(area.height));
    // готовые просьбы — над полем, целиком
    const asks = p.locator(".tchat .qasks .qask");
    check("готовые просьбы: над полем, каждая целиком", (await count(asks)) === 2 && (await asks.locator(".qask-t").evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1))) && (await asks.first().boundingBox()).y < (await box.boundingBox()).y);
    await p.locator('.qask[data-ask="Кто от этого зависит"] .qask-t').click();
    check("готовая просьба: нажатие вставляет её в поле", (await box.locator("textarea").inputValue()) === "Кто от этого зависит");
    await box.locator("textarea").fill("");
    const opts = await p.locator(".tchat .composer-opts").boundingBox(), vals = await p.locator(".tchat .docvals").boundingBox(), acts = await p.locator(".tchat .docacts").boundingBox();
    check("низ сессии: значения документа и действия над сессией — одной строкой", opts.height <= 32 && Math.abs(vals.y - acts.y) < 3 && acts.x + acts.width <= opts.x + opts.width + 1, { opts: Math.round(opts.height) });
    check("низ сессии: действий три — остановить, перезапустить, очистить", (await p.locator(".tchat .docacts button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")).join("|"))) === "Остановить сессию|Перезапустить сессию|Очистить");
    check("сессия: лента показывает итоги ходов — шаги свёрнуты", (await count(p.locator(".tchat .feed-in .tool"))) === 0 && (await count(p.locator(".tchat .feed-in .me"))) === 1);
    check("сессия: о чём разговор — открытое место, стоит в самом поле", (await p.locator(".tabout-at").textContent()) === "Движение" && (await p.locator(".tabout").getAttribute("data-about")) === "at/move");
    check("изменения: что сессия нарисовала сама, видно без слова человека", (await count(p.locator('.tray .tdid[data-did="flow-bug"]'))) === 1 && (await count(p.locator(".tray .tgo"))) === 0);
    await say(p, "Покажи, кто зависит от движения");
    await p.waitForSelector('.ttree .tfile.sel:has-text("Кто зависит от движения")');
    const f = p.frameLocator("iframe.siteframe");
    await f.locator("#s-move").waitFor();
    await p.waitForSelector(".tchat .feed-in :text('он одноразовый')");
    check("сессия: просьба в чате — срез нарисован, лежит на своём месте и открыт", (await p.locator(".tphead h2").textContent()) === "Кто зависит от движения" && (await count(place(p, "move"))) === 1);
    check("сессия: сообщение человека несёт, о чём оно", /^\[Движение · at\/move\]\s*Покажи, кто зависит от движения/.test((await texts(p.locator(".tchat .me"))).at(-1)), (await texts(p.locator(".tchat .me"))).at(-1));
    const head = await p.locator(".tphead").boundingBox();
    check("шапка документа: одна плоская строка — путь, имя, вид, из чего построен", head.height <= 42 && (await p.locator(".tphead .tcrumbs").boundingBox()).y - head.y < 20 && (await p.locator(".tkindw").textContent()) === "срез" && /show@server/.test(await p.locator("[data-made]").textContent()), Math.round(head.height));
    // новый срез одноразовый: в нём ничего не закреплено
    await p.locator('.tforms [aria-label="Версия для агента"]').click();
    await p.waitForSelector(".tagent pre:not(:empty)");
    const md = await p.locator(".tagent pre").textContent();
    check("новый срез одноразовый: замка нет ни в шапке, ни в структуре; в версии для агента — только свободный текст сессии", (await count(p.locator(".tphead .tlock"))) === 0 && (await count(p.locator(".ttree .tfile.sel .tlock"))) === 0 && !/🔒|🟡/.test(md) && /Показывает: кто зависит от движения/.test(md) && /одноразовый/.test((await texts(p.locator(".tchat .feed-in"))).join(" ")), md);
    await p.locator('.tforms [aria-label="Страница"]').click();
    await shot(p, "chat-drawn");
  });

  await gesture("срез остаётся", async () => {
    // человек говорит словами — сессия рисует это на странице жёлтым; «да» у жёлтого элемента закрепляет: срез остаётся
    const f = p.frameLocator("iframe.siteframe");
    await say(p, "закрепи: движение не знает о бое");
    await f.locator('#parts .pcard[data-part-state="ask"]').waitFor();
    await p.waitForSelector(".tchat .feed-in :text('Нарисовал в документе')");
    const id = await f.locator("#parts .pcard").getAttribute("data-part");
    check("правка агента жёлтая: предложение нарисовано на странице, его блок жёлтый, пока не прочитан", /Движение не знает о бое/.test(await f.locator("#parts .pcard").textContent()) && (await count(f.locator("#parts.sb-new"))) === 1 && (await count(p.locator(".ttree .tfile.sel .tmark.ask"))) === 1);
    // клавиша A в пульте: блок под курсором прочитан — жёлтое с блока уходит, предложение остаётся ждать слова
    await p.locator(".tphead h2").click();
    await f.locator("#parts").hover();
    await p.keyboard.press("KeyA");
    await f.locator("#parts:not(.sb-new)").waitFor();
    check("клавиша A — «прочитал», а не «принял»: блок больше не жёлтый, предложение всё ещё ждёт слова", (await count(f.locator('#parts .pcard[data-part-state="ask"]'))) === 1 && (await count(p.locator(".tray .tword"))) === 0);
    await word(f, id, "yes");
    await p.waitForSelector(`.tray .tword[data-for="${id}"]`);
    check("«да» у элемента: слово в изменениях с именем документа", (await p.locator(".tray .tword small").textContent()) === "Кто зависит от движения");
    await p.locator(".tray .tgo").click();
    await f.locator('#parts .pcard[data-part-state="none"]').waitFor();
    await p.waitForSelector(".ttree .tfile.sel .tlock");
    await pin(f, id).click();
    await f.locator(`.sb-pop[data-part="${id}"]`).waitFor();
    check("срез остаётся: часть закреплена в нём — на слове, проверку напишет фабрика; у среза замок в шапке и в структуре", (await count(p.locator(".tphead .tlock"))) === 1 && /^на слове$/.test(await f.locator(".sb-pop .sb-state").textContent()) && /проверку напишет фабрика/.test(await f.locator(".sb-pop").textContent()) && (await texts(f.locator(".sb-pop .sb-acts button"))).join("|") === "Снять");
    await p.waitForFunction(() => /^\[Закреплено\]\s*\+ Движение не знает о бое/.test([...document.querySelectorAll(".tchat .me")].at(-1)?.textContent ?? ""));
    await p.waitForSelector(".tchat .conv-head .lamp.idle");
    await shot(p, "slice-kept");
    // весь документ — одним словом: срез закреплён целиком, сессия сможет его только уточнять
    await p.locator(".tphead .twhole").click();
    await p.waitForSelector('.tray .tword[data-for^="doc:"]');
    check("документ целиком: слово о нём копится, как о части, — с именем документа", (await p.locator('.tray .tword[data-for^="doc:"] .tword-t').textContent()) === "Документ целикомКто зависит от движения" && (await p.locator(".tphead .twhole").getAttribute("data-pend")) === "yes");
    await p.locator(".tray .tgo").click();
    await p.waitForSelector('.tphead .twhole[aria-pressed="true"]');
    await p.waitForFunction(() => /^\[Закреплено\]\s*\+ Кто зависит от движения — целиком/.test([...document.querySelectorAll(".tchat .me")].at(-1)?.textContent ?? ""));
    check("документ целиком: закреплён — замок в шапке нажат; сессия узнала сообщением", (await p.locator(".tphead .twhole").getAttribute("aria-pressed")) === "true" && (await count(p.locator(".tray .tword"))) === 0);
    await p.waitForSelector(".tchat .conv-head .lamp.idle");
  });

  await gesture("комментарии: края", async () => {
    await file(p, "flow-bug").click();
    const f = await frame(p);
    check("страница в пульте: своей панели у неё нет — комментарий включает клавиша C", (await count(f.locator("#sb-kit .sb-bar"))) === 0);
    // элемент у правого нижнего края страницы: поле комментария целиком в окне
    await note(p, f, "#stage-Знаток", "почему знаток держит пять часов", { keep: false });
    check("комментарий у правого нижнего края: поле целиком в окне страницы", inside(await rectIn(f.locator(".sb-pop"))), await rectIn(f.locator(".sb-pop")));
    await f.locator(".sb-pop textarea").press("Enter");
    await f.locator(".sb-pin").first().waitFor();
    // второй комментарий к тому же элементу — длинный
    await note(p, f, "#stage-Знаток", "длинный комментарий ".repeat(60));
    await f.locator(".sb-pin >> nth=1").waitFor();
    const pins = await f.locator(".sb-pin").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    check("два комментария к одному элементу: метки стоят рядом, а не друг на друге", Math.abs(pins[0] - pins[1]) >= 20, pins);
    await f.locator(".sb-pin >> nth=1").click();
    check("длинный комментарий: его пузырь целиком в окне и прокручивается внутри", inside(await rectIn(f.locator(".sb-pop"))) && (await f.locator(".sb-pop").evaluate((e) => e.scrollHeight > e.clientHeight)));
    await p.keyboard.press("Escape");
    // комментарий к блоку у верхнего края страницы
    await note(p, f, "#flow", "весь блок перерисовать крупнее", { at: { x: 6, y: 6 } });
    await f.locator(".sb-pin >> nth=2").waitFor();
    check("комментарий к блоку у верхнего края: метка целиком на странице", inside(await rectIn(f.locator(".sb-pin >> nth=2"))), await rectIn(f.locator(".sb-pin >> nth=2")));
    await p.waitForSelector('.tnotes[data-notes="3"]');
    check("комментарий к блоку назван по рисунку, а не склейкой его подписей", true);
    await shot(p, "notes-edges");
  });

  await gesture("комментарии: много и на разных страницах", async () => {
    // вторая страница — по ссылке с третьей: между страницами ходят ссылками
    await place(p, "fight").locator(".tchev").click();
    await file(p, "deps-fight").click();
    const d = await frame(p);
    await note(p, d, "#s-bosses", "боссов показать отдельно");
    await p.waitForSelector('.tnotes[data-notes="4"]');
    await d.locator("#to-flow").click();
    await p.waitForSelector('.ttree .tfile.sel[data-page="flow-bug"]');
    check("ссылки: обычная ссылка страницы открывает другую страницу в пульте", (await p.locator(".tphead h2").textContent()) === "Как баг идёт от входа до ревью");
    const g = await frame(p);
    await g.locator(".sb-pin >> nth=2").waitFor();
    check("комментарии: переживают уход со страницы — метки на месте", (await count(g.locator(".sb-pin"))) === 3);
    const strip = await p.locator(".tnotes").boundingBox();
    check("комментарии: в колонке сессии — одна строка, сколько бы их ни было", strip.height <= 40 && /^Комментарии: 4, страниц 2$/.test((await p.locator(".tnotes-open").textContent()).trim()), await p.locator(".tnotes-open").textContent());
    check("комментарии: в структуре знак стоит у страниц, где они есть, и у их мест", (await count(file(p, "flow-bug").locator(".tnoted"))) === 1 && (await count(file(p, "deps-fight").locator(".tnoted"))) === 1 && (await count(place(p, "fight").locator(".tnoted"))) === 1 && (await count(place(p, "move").locator(".tnoted"))) === 0);
    // чат идёт сам по себе: сообщение комментариев не отправляет
    await say(p, "закрепи: тикет без владельца не живёт дольше суток");
    await g.locator('#parts .pcard[data-part-state="ask"]').waitFor();
    check("«закрепи: …» в чате: сессия нарисовала предложение жёлтым на странице открытого документа", /Тикет без владельца/.test(await g.locator("#parts .pcard").textContent()) && /Нарисовал в документе «Как баг идёт от входа до ревью»/.test((await texts(p.locator(".tchat .feed-in"))).join(" ")));
    const last = (await texts(p.locator(".tchat .me"))).at(-1);
    check("чат без комментариев: сообщение ушло, комментарии остались ждать", !/Знаток|боссов/.test(last) && (await p.locator(".tnotes").getAttribute("data-notes")) === "4", last);
    // список — страницей: по страницам, каждый убирается
    await p.locator(".tnotes-open").click();
    await p.waitForSelector("[data-notes-list] .nrow");
    check("список комментариев: по страницам, у каждого — элемент и слова", (await count(p.locator("[data-notes-list] .lgroup"))) === 2 && (await texts(p.locator('[data-notes-of="flow-bug"] .nrow b'))).join("|") === "5 ч|5 ч|Как баг идёт от входа до ревью" && (await texts(p.locator('[data-notes-of="deps-fight"] .nrow b'))).join("|") === "Боссы", await texts(p.locator("[data-notes-list] .nrow b")));
    await shot(p, "notes-list");
    await p.locator('[data-notes-of="flow-bug"] .nrow >> nth=1').locator(".ndel").click();
    await p.waitForSelector('.tnotes[data-notes="3"]');
    check("список комментариев: лишний убирается и отсюда", (await count(p.locator('[data-notes-of="flow-bug"] .nrow'))) === 2);
    await p.locator('[data-notes-of="deps-fight"] .nrow').click();
    await p.waitForSelector('.ttree .tfile.sel[data-page="deps-fight"]');
    check("список комментариев: строка ведёт на свою страницу", (await count((await frame(p)).locator(".sb-pin"))) === 1);
    // отправка — отдельное действие: всё разом, по сообщению на страницу
    check("комментарии: кнопка отправки называет сессию", /show@server$/.test(await p.locator(".tray [data-send]").getAttribute("aria-label")));
    await p.locator(".tray [data-send]").click();
    await p.locator(".tnotes").waitFor({ state: "detached" });
    await p.waitForFunction(() => [...document.querySelectorAll(".tchat .me")].filter((e) => /«Боссы»: боссов|«5 ч»: почему/.test(e.textContent)).length === 2);
    // сообщения с комментариями: за строкой «о чём» сразу идёт «элемент»: слова
    const sent = (await texts(p.locator(".tchat .me"))).filter((t) => /page\/(flow-bug|deps-fight)\]\s*«/.test(t));
    check("комментарии: ушли сессии разом — по сообщению на страницу, страница первой строкой", sent.length === 2 && sent.some((t) => /page\/flow-bug\]\s*«5 ч»: почему[\s\S]*«Как баг идёт от входа до ревью»: весь блок/.test(t)), sent);
    await file(p, "flow-bug").click();
    await p.waitForSelector(".tchat .feed-in :text('Перерисовал')");
    const h = await frame(p);
    await h.locator("#n-dedupe").waitFor();
    await pin(h, "dedupe-before").waitFor();
    check("сессия: срез перерисован по комментариям — блок с правкой жёлтый, предложения жёлтые на картинке, в шапке «да» на все", (await count(h.locator("#flow.sb-new"))) === 1 && (await count(h.locator('.sb-st[data-part-state="ask"]'))) === 4 && /^Да на все: 4$/.test(await p.locator(".tphead .tall").textContent()), await count(h.locator('.sb-st[data-part-state="ask"]')));
    await shot(p, "chat-redrawn");
  });

  await gesture("чат: закрепить", async () => {
    const h = await frame(p);
    await word(h, "dedupe-first", "yes");
    await word(h, "dedupe-before", "yes");
    await word(h, "bug-place", "no");
    await word(h, "inbox-6h", "drop");
    await p.waitForSelector('.tray .tword[data-for="inbox-6h"]');
    const signs = await texts(p.locator(".tray .tword i"));
    check("изменения: слова стоят знаками — да, да, нет, снять", signs.join("") === "++×−", signs);
    check("изменения: у каждого слова подписан документ его части", (await texts(p.locator(".tray .tword small"))).join("|") === "Как баг идёт от входа до ревью|Как баг идёт от входа до ревью|Устав фабрики|Как баг идёт от входа до ревью", await texts(p.locator(".tray .tword small")));
    check("изменения: пока не применено, документ прежний — на выносках только знаки решений", (await pin(h, "dedupe-first").getAttribute("data-part-state")) === "ask" && (await count(h.locator(".sb-st[data-pend]"))) === 4);
    await shot(p, "chat-pending");
    await p.locator('.tray .tword[data-for="inbox-6h"] button').click();
    await p.locator('.tray .tword[data-for="inbox-6h"]').waitFor({ state: "detached" });
    await p.locator(".tray .tgo").click();
    await h.locator('.sb-st[data-for="dedupe-first"][data-part-state="work"]').waitFor();
    await p.waitForFunction(() => [...document.querySelectorAll(".tchat .me")].some((e, i, all) => i > all.length - 3 && /^\[Закреплено\]\s*\+ Повтор/.test(e.textContent ?? "")));
    await p.waitForSelector(".tchat .conv-head .lamp.idle");
    check("«Закрепить изменения»: всё применено разом — закреплённое на странице сводят и на слове; отклонённое с неё ушло", (await pin(h, "dedupe-before").getAttribute("data-part-state")) === "none" && (await count(pin(h, "bug-place"))) === 0 && (await count(p.locator(".tray .tword"))) === 0);
    await file(p, "charter").locator(".tmark.ask").waitFor({ state: "detached" });
    check("«Закрепить изменения»: предложение ушло из устава — знака «ждёт слова» у него больше нет", (await count(file(p, "charter").locator(".tmark.ask"))) === 0 && (await count(file(p, "charter").locator(".tlock"))) === 1);
    const log = (await texts(p.locator(".tchat .me"))).at(-1);
    check("«Закрепить изменения»: разговор сессии — журнал закреплённого", /^\[Закреплено\]/.test(log ?? "") && (log.match(/^\+ /gm) ?? []).length === 2 && /^× /m.test(log), log);
    check("«Закрепить изменения»: фабрике ушёл один тикет на всё, что надо свести", /bot-\d+/.test((await texts(p.locator(".tchat .feed-in"))).join(" ")));
    await shot(p, "chat-fixed");
  });

  await gesture("версии и журнал", async () => {
    // срез только что перерисован и закреплён: в его журнале — версия, предложения и слова человека
    await p.locator('.tforms [aria-label="Связи и журнал"]').click();
    await p.waitForSelector('.tinfo .jrow [data-rev="3"]');
    const info = p.locator(".tinfo"), redrawn = info.locator('.jrow:has([data-rev="3"])');
    check("версии: каждая публикация документа — версия; в журнале видно, что перерисовано и по каким словам", /перерисовал\s*между инбоксом и грумингом встал шаг «Дедуп»/.test(await redrawn.locator(".jbody").textContent()) && /почему знаток держит пять часов/.test(await redrawn.locator(".jbody q").textContent()) && (await count(info.locator('[data-rev="1"]'))) === 1 && /перерисовал\s*на странице — новое предложение/.test(await info.locator('.jrow:has([data-rev="2"]) .jbody').textContent()), await redrawn.locator(".jbody").textContent());
    check("журнал: слова человека встали строками — что закрепил и что снял не трогал", (await texts(info.locator('.jrow[data-what="yes"] .jbody b'))).includes("К кодерам баг идёт только после дедупа") && (await count(info.locator('.jrow[data-what="offer"]'))) >= 3, await texts(info.locator(".jrow .jwhat")));
    // ссылка «в разговоре» ведёт к сообщению, с которого началась правка
    await redrawn.locator("[data-talk]").click();
    await p.waitForFunction(() => [...document.querySelectorAll(".tchat .me")].some((e) => /почему знаток держит пять часов/.test(e.textContent ?? "")));
    check("журнал → разговор: колонка сессии открыла разговор, в котором положили документ", /show@server/.test(await p.locator(".tchat .conv-head").textContent()));
    await shot(p, "log-to-talk");
    // прежняя версия открывается текстом: страницу прежней версии сайт не хранит
    await info.locator('[data-rev="1"]').click();
    await p.waitForSelector('.tver[data-rev="1"]');
    await p.waitForSelector(".tagent pre:not(:empty)");
    const old = await p.locator(".tagent pre").textContent();
    check("версии: прежняя версия — её текстом для агента: предложения про «Дедуп» в ней ещё нет; страницы и переключателя видов нет", !/Дедуп/.test(old) && /^# Как баг идёт от входа до ревью/.test(old) && /^Версия 1 из 3/.test(await p.locator(".tver").textContent()) && (await count(p.locator(".tphead .tforms"))) === 0 && !(await p.locator("iframe.siteframe").isVisible()), old.slice(0, 200));
    await shot(p, "doc-version");
    await p.locator(".tver .gwhere").click();
    await p.locator(".tver").waitFor({ state: "detached" });
    const cur = await frame(p, "#n-dedupe");
    check("версии: «К текущей» возвращает нынешнюю", (await count(cur.locator("#n-dedupe"))) === 1);
  });

  await gesture("правила места", async () => {
    // место без единого документа с закреплённым: человек говорит словами — сессия рисует документ «Правила» этого места
    await place(p, "session").locator(".tname").click();
    await p.waitForSelector('.thub[data-at="session"]');
    check("место без правил: документа «Правила» у него ещё нет", (await count(file(p, "rules-session"))) === 0 && (await count(p.locator(".gist.here .gline"))) === 0);
    await say(p, "закрепи: клиент перезапускается не чаще раза в минуту");
    await file(p, "rules-session").waitFor();
    await p.waitForSelector(".gist.here .gline.ask");
    await p.frameLocator('.tdocs .vcard[data-view="rules-session"] iframe').locator(".pcard").waitFor();
    check("правила места: сессия нарисовала документ «Правила: Сессия» — страница миниатюрой, предложение ждёт слова в закреплённом места", (await p.locator(".gist.here .gline.ask .gwhere").textContent()) === "Правила: Сессия" && /^Клиент перезапускается/.test(await p.locator(".gist.here .gline.ask .gtext").textContent()) && (await count(p.locator('.tdocs .vcard[data-view="rules-session"] iframe'))) === 1 && (await count(file(p, "rules-session").locator(".tmark.ask"))) === 1);
    await p.waitForSelector(".tchat .conv-head .lamp.idle");
    await p.locator(".gist.here .gline.ask .sgo").click();
    await p.locator(".tray .tgo").click();
    await p.waitForSelector(".gist.here .gline.none");
    check("правила места: «да» в строке места закрепило — на слове, у документа замок", /на слове/.test(await p.locator(".gist.here .gline.none .gmeta").textContent()) && (await count(file(p, "rules-session").locator(".tlock"))) === 1 && (await count(file(p, "rules-session").locator(".tmark.ask"))) === 0);
    await shot(p, "place-rules");
    await p.waitForFunction(() => /^\[Закреплено\]\s*\+ Клиент/.test([...document.querySelectorAll(".tchat .me")].at(-1)?.textContent ?? ""));
    await p.waitForSelector(".tchat .conv-head .lamp.idle");
  });

  await gesture("выбор сессии", async () => {
    await place(p, "fight").locator(".tname").click();
    await p.waitForSelector('.thub[data-at="fight"]');
    await p.waitForSelector(".tchat .conv-head .lamp.idle");
    check("сессия: в шапке колонки — какая сессия работает и ссылка на весь её разговор", (await p.locator(".tsess").textContent()) === "Срезы и страницы" && /\/work\/show@server$/.test(await p.locator(".tchat .conv-head a.tfull").getAttribute("href")));
    await p.locator(".tsess").click();
    await p.waitForSelector('[data-session="cto@server"]');
    const offered = await p.locator("[data-session]").evaluateAll((els) => els.map((e) => e.getAttribute("data-session")));
    check("выбор сессии: сначала сессии этого проекта, за ними остальные", offered.slice(0, 2).join() === "cto@server,show@server" && offered.length > 10, offered.slice(0, 4));
    await p.locator('[data-session="cto@server"]').click();
    await p.waitForSelector('.tchat [data-conv="cto@server"]');
    check("выбор сессии: колонка показывает разговор выбранной", (await p.locator(".tsess").textContent()) === "СТО" && /cto@server/.test(await p.locator(".tchat .conv-head").textContent()));
    await p.locator('.qask[data-ask="Как сюда приходит работа"] .qask-go').click();
    await p.waitForSelector('.ttree .tfile.sel:has-text("Как сюда приходит работа")');
    await p.waitForSelector(".tchat .feed-in :text('Нарисовал срез')");
    const mine = (await texts(p.locator(".tchat .me"))).at(-1);
    check("готовая просьба: стрелка отправляет её сразу — о том же месте и выбранной сессии", /^\[Бой · at\/fight\]\s*Как сюда приходит работа/.test(mine ?? ""), mine);
    check("выбор сессии: срез нарисовала выбранная сессия", /cto@server/.test(await p.locator("[data-made]").textContent()), await p.locator("[data-made]").textContent());
    const f = await frame(p, "svg");
    await note(p, f, "#n-coders", "кодеров должно быть видно по одному");
    await p.waitForSelector('.tnotes[data-notes="1"]');
    check("выбор сессии: комментарии уйдут выбранной", /cto@server$/.test(await p.locator(".tray [data-send]").getAttribute("aria-label")));
    await shot(p, "session-picked");
    await p.locator(".tray [data-send]").click();
    await p.waitForFunction(() => [...document.querySelectorAll(".tchat .me")].some((e) => e.textContent.includes("кодеров должно быть")));
    check("выбор сессии: комментарий пришёл в её разговор", true);
  });

  await gesture("старт и стоп", async () => {
    await p.waitForSelector(".tchat .conv-head .lamp.idle");
    await p.locator('.tchat .docacts [aria-label="Остановить сессию"]').click();
    await p.waitForSelector('.tchat .docacts [aria-label="Запустить сессию"]');
    check("стоп: сессия остановлена — писать ей нельзя, в ряду — «Запустить», второй кнопки запуска в шапке нет",
      (await p.locator(".tchat textarea").isDisabled()) && (await count(p.locator(".tchat .conv-head button:has-text('Запустить')"))) === 0 && (await p.locator('.tchat .docacts [aria-label="Перезапустить сессию"]').isDisabled()));
    await p.locator('.tchat .docacts [aria-label="Запустить сессию"]').click();
    await p.waitForSelector('.tchat .docacts [aria-label="Остановить сессию"]');
    check("старт: сессия снова работает", await p.locator(".tchat textarea").isEnabled());
    await p.locator('.tchat .docacts [aria-label="Перезапустить сессию"]').click();
    await p.waitForSelector("text=Сессия перезапущена");
    check("перезапуск: остановка и запуск одним нажатием — сессия работает", (await count(p.locator('.tchat .docacts [aria-label="Остановить сессию"]'))) === 1 && (await p.locator(".tchat textarea").isEnabled()));
  });
  await p.context().close();
}

/* ===== Самая узкая колонка сессии и страница в своей колонке: окно 1280 ===== */
{
  const p = await page(1280, 800);
  await open(p, "/docs/bot/page/flow-bug", "iframe.siteframe", false);
  await p.waitForSelector(".tchat .composer-opts .docacts");
  await gesture("узкая колонка", async () => {
    const dock = await p.locator(".tchat .dock-in").boundingBox(), opts = await p.locator(".tchat .composer-opts").boundingBox(), vals = await p.locator(".tchat .docvals").boundingBox(), acts = await p.locator(".tchat .docacts").boundingBox();
    check("узкая колонка (окно 1280): ряд значков — одна строка, ничего не выходит за край", opts.height <= 32 && Math.abs(vals.y - acts.y) < 3 && acts.x + acts.width <= dock.x + dock.width + 1 && vals.x >= dock.x - 1, { dock: Math.round(dock.width), opts: Math.round(opts.height) });
    check("узкая колонка: имя модели читается", (await p.locator('.tchat .docvals [aria-label="Модель"] .mp-word').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)));
    await p.locator(".tchat .dock").screenshot({ path: path.join(out, "dock-1280.png") });
  });
  // страницы спроектированы под колонку 760 px: на окне 1280 (рамка документа — 703 px) каждая входит, сжатая целиком
  await gesture("колонка страницы", async () => {
    const fits = async (proj, id) => {
      await open(p, `/docs/${proj}/page/${id}`, "iframe.siteframe");
      await p.waitForFunction((id) => new URL(document.querySelector("iframe.siteframe")?.src ?? "http://x").searchParams.get("page") === id, id);
      const f = p.frameLocator("iframe.siteframe");
      await f.locator("main svg").first().waitFor();
      return f.locator("body").evaluate(() => {
        const svg = document.querySelector("main svg"), vb = svg.viewBox.baseVal, out = [];
        for (const e of document.querySelectorAll("body *")) if (!e.closest("#sb-kit") && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible") out.push(`вбок: ${e.tagName.toLowerCase()}#${e.id}`);
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push("вбок: страница");
        for (const t of svg.querySelectorAll("text")) { const b = t.getBBox(); if (b.x < -0.5 || b.x + b.width > vb.width + 0.5) out.push(`за краем: ${t.textContent}`); }
        for (const g of svg.querySelectorAll("g")) { const r = g.querySelector(":scope > rect.box"); if (r) for (const t of g.querySelectorAll(":scope > text")) if (t.getBBox().width > r.width.baseVal.value - 8) out.push(`тесно в узле: ${t.textContent}`); }
        return { col: Math.round(document.querySelector("main").getBoundingClientRect().width), scale: Math.round((svg.getBoundingClientRect().width / vb.width) * 100) / 100, out };
      });
    };
    const got = [];
    for (const [proj, id] of [["bot", "charter"], ["bot", "flow-bug"], ["bot", "deps-fight"], ["bot", "rules"], ["bot", "note-pool"], ["bot", "design-14"], ["bot", "etalon-1"], ["sb", "charter"], ["sb", "flow-request"]]) got.push([id, await fits(proj, id)]);
    check("страница документа на окне 1280 входит целиком: вбок ничего не прокручивается, подписи не вылезают из узлов и за край; колонка сжата целиком", got.every(([, m]) => m.col < 760 && !m.out.length && m.scale > 0.85 && m.scale < 0.92), got.filter(([, m]) => m.out.length).concat(got.map(([id, m]) => `${id} ${m.col} ${m.scale}`)));
    await shot(p, "column-1280");
    await p.setViewportSize({ width: 1440, height: 800 });
    const wide = [];
    for (const [proj, id] of [["bot", "charter"], ["bot", "deps-fight"], ["bot", "etalon-1"], ["sb", "flow-request"]]) wide.push([id, await fits(proj, id)]);
    check("страница спроектирована под колонку 760 px: на окне 1440 колонка в свою ширину, подписи настоящего размера — масштаб 1", wide.every(([, m]) => m.col === 760 && !m.out.length && m.scale >= 0.98 && m.scale <= 1.03), wide.map(([id, m]) => `${id} ${m.col} ${m.scale}`));
    await p.setViewportSize({ width: 1280, height: 800 });
    // шапка документа в узкой рамке: имя целиком; чему не хватило места, ушло целиком
    const head = async (id) => {
      await open(p, `/docs/bot/page/${id}`, ".tphead h2");
      return p.locator(".tphead").evaluate((h) => {
        const seen = (e) => { const b = e.getBoundingClientRect(), c = e.closest(".tclip").getBoundingClientRect(); return b.top < c.bottom - 2 && b.right <= c.right + 1; };
        // имя целиком — по точной ширине текста: многоточие встаёт уже от сотых пикселя, целые пиксели этого не видят
        const h2 = h.querySelector("h2"), made = h.querySelector(".tmade"), text = document.createRange();
        text.selectNodeContents(h2);
        return { whole: text.getBoundingClientRect().width <= h2.getBoundingClientRect().width, made: made ? seen(made) : null, tags: [...h.querySelectorAll(".ttag")].map(seen), crumbs: h.querySelectorAll(".tcrumbs button").length, fits: h.scrollWidth <= h.clientWidth + 1 };
      });
    };
    const deep = await head("note-pool"), long = await head("words-bug");
    check("шапка документа на окне 1280: имя целиком и у глубокого документа, и у длинного; от пути — ближайшее место", deep.whole && long.whole && deep.crumbs === 1 && deep.fits && long.fits, { deep, long });
    check("шапка документа: чему не хватило места — ушло целиком («из чего построен»), теги остались", deep.made === false && deep.tags.every(Boolean) && deep.tags.length === 1, deep);
    await p.locator(".tphead").screenshot({ path: path.join(out, "head-1280.png") });
  });
  await p.context().close();
}

await browser.close();
const bad = results.filter(([, ok]) => !ok);
console.log(`жесты: ${results.length - bad.length} из ${results.length}`);
for (const [name] of results.filter(([, ok]) => ok)) console.log(`  ✓ ${name}`);
process.exit(bad.length ? 1 : 0);

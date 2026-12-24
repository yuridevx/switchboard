// Живая проверка «карта проекта»: node tools/fleet/live-map.mjs [флот] [устройство] [машина]
// Поток между четырьмя частями. Определение с картой, запись фичи с нарисованной страницей, «Направление» и дизайн с одобренной схемой лежат в папке проекта в git;
// машина проекта отдаёт из них реестр памяти — пути кода, новость, час страницы, куда идут проект и область; службы применяют определение и вынимают имена из части тикета для машин;
// страница складывает из этого карту, а слово со страницы возвращается к сессии тикетом. Тест каждой части видит только свою половину: здесь — что имена и поля у всех одни.
// Проект у проверки свой: запись проекта и папка уходят с ней. Нарисованную страницу в рамке открывает только живой флот: в коробке поддоменов нет.
import fs from "node:fs";
import path from "node:path";
import { check, Failed } from "./harness.mjs";
import { commit } from "./memory-repo.mjs";

await check(async (t) => {
  const P = `map-${t.tag}`, lead = `map-lead-${t.tag}`, cs = `${lead}@${t.machine}`, today = new Date().toISOString().slice(0, 10), words = `нарисовано ${t.tag}`, way = "Ничто не обрывает разговор";
  const [repo] = (await t.must("repos.get")).repos, cwd = `${await t.tmp()}/${lead}`;
  const def = {
    project: P, map: "system",
    roles: { [lead]: { title: "Ведущая пробы", duties: "Ничего не делает: пробе нужна корневая сессия", boards: ["code"], at: `@${t.machine}`, cwd, key: process.env.SB2_KEY, model: process.env.SB2_MODEL } },
    boards: { code: { title: "Код", about: "Куски пробы", owner: lead } },
    kinds: [{ name: "feature", title: "Фичи", one: "фича", about: "Что умеет проект" }, { name: "rules", title: "Правила", one: "правила", about: "Порядок проекта" }],
    places: [{ path: "system", title: "Система", about: "Что есть" }, { path: "system/talks", title: "Разговоры", about: "Говорить с сессией" }, { path: "system/files", title: "Файлы", about: "Файлы сессий" }],
    tags: [{ name: "ядро", title: "Ядро", about: "То, на чём стоит остальное" }],
  };
  const record = (name, about, more = "") => `---\nname: "${name}"\ndescription: "${about}"\ntype: feature\ntags: [ядро]\n${more}---\n\n${about}.\n`;
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Форк сессии</title><link rel="stylesheet" href="/_sb/page.css"></head><body><header><h1>Форк сессии</h1><p>Копия разговора одним нажатием</p></header><section data-block id="how"><h2>Как это выглядит</h2><div class="way" data-pic><div class="win" data-tip="Здесь нажали."><span class="me">${words}</span></div></div></section><section data-block id="sheet"><svg data-sheet="" data-name="${words}" viewBox="0 0 600 400"><rect x="60" y="60" width="480" height="280" rx="20" fill="none" stroke="currentColor" stroke-width="4"/></svg></section></body></html>\n`;
  const files = {
    [`${P}/workshop.json`]: JSON.stringify(def, null, 2) + "\n",
    [`${P}/memory/direction.md`]: `---\nname: "Направление"\ndescription: "Куда идёт проба"\ntype: rules\ntags: []\n---\n\nПроба карты ${t.tag}.\n`,
    [`${P}/memory/d-talks.md`]: `---\nname: "Дизайн: разговоры"\ndescription: "Как разговор переживает обновление"\ntype: rules\ntags: [ядро]\naim: at/system/talks ${today} проба «ок» ${way}\n---\n\n<svg viewBox="0 0 200 40"><g data-tip="Разговор стоит."><rect x="4" y="4" width="192" height="32"/><text x="100" y="25" text-anchor="middle">схема ${t.tag}</text></g></svg>\n\n${words}.\n`,
    [`${P}/memory/system/talks/fork.md`]: `${record("Форк сессии", "Копия разговора с выбранного места", `news: ${today} копия открывается одним нажатием\ncode: [web/src/probe-fork.ts]\n`)}\n## Как это выходит\n\n1. Нажали у сообщения. Проба.\n2. Открылась копия ${t.tag}.\n`,
    [`${P}/memory/system/talks/fork.html`]: html,
    [`${P}/memory/system/talks/system-talks.md`]: record("Разговоры", "Говорить с сессией"),
    [`${P}/memory/system/talks/system-talks.html`]: `<!doctype html><title>Разговоры</title><svg data-sheet="" viewBox="0 0 1200 900"><g data-to="page/fork" data-tip="Проба" aria-label="Форк сессии"><circle cx="600" cy="450" r="200"/></g></svg>`,
    [`${P}/memory/system/system.md`]: record("Система", "Что есть"),
    [`${P}/memory/system/system.html`]: `<!doctype html><title>Система</title><h1>Система</h1><svg data-sheet="" viewBox="0 0 1200 800" font-size="60"><g data-to="at/system/talks" data-tip="Говорить с сессией" aria-label="Разговоры"><rect x="300" y="200" width="600" height="380" rx="40" fill="none" stroke="currentColor" stroke-width="6"/><text x="360" y="330">Разговоры</text><text x="360" y="440" data-live="wait">ждёт <tspan data-value=""></tspan></text><text x="360" y="530" data-live="goal" data-value=""></text></g></svg>`,
    [`${P}/memory/system/files/share.md`]: record("Показать файл", "Файл прямо в ленте"),
  };
  // проект уходит раньше своей корневой: пока она корневая, флот её не уберёт
  t.defer(`проект ${P} и его папка`, async (go) => { const r = await go("project.remove", { project: P }); await go("session.remove", { to: cs }); await commit(t, repo, { [P]: null }, `уборка ${t.tag}`); return r; });

  let page;
  await t.step("определение с картой принято; реестр памяти называет код, новость, час страницы и куда идёт область", async () => {
    await t.node(t.machine, `fs.mkdirSync(${JSON.stringify(cwd)}, { recursive: true });`);
    await commit(t, repo, files, `проба карты ${t.tag}`);
    await t.must("project.set", { project: P, name: `Проба карты ${t.tag}`, members: [], repo: `${repo}/${P}` });
    await t.must("keys.route", { project: P, all: true });
    await t.must("workshop.apply", { project: P });
    const { def: got } = await t.must("workshop.get", { project: P, full: true });
    if (got.map !== "system" || !got.places.some((x) => x.path === "system/talks")) throw new Failed(`в применённом определении карты нет: ${JSON.stringify({ map: got.map, places: got.places })}`);
    let seen;
    const book = await t.wait("запись фичи в реестре памяти", async () => { const r = await t.call("memory.book", { project: P }); seen = r; return r.ok && r.result.docs.some((d) => d.id === "fork" && d.drawn) ? r.result : null; }, () => JSON.stringify(seen).slice(0, 400));
    const fork = book.docs.find((d) => d.id === "fork"), share = book.docs.find((d) => d.id === "share");
    if (fork.news?.text !== "копия открывается одним нажатием" || !fork.code?.includes("web/src/probe-fork.ts") || share.drawn || share.news) throw new Failed(`реестр назвал не то: ${JSON.stringify({ fork, share })}`);
    const [aim] = book.aims;
    if (book.vision !== `Проба карты ${t.tag}.` || aim?.doc !== "d-talks" || aim.place !== "system/talks" || aim.say !== way) throw new Failed(`куда идём прочитано не так: ${JSON.stringify({ vision: book.vision, aims: book.aims })}`);
    return `${got.places.length} места · фича держит ${fork.code.length} файл · «${aim.say}»`;
  });

  // лист отдаёт сайт со своим адресом: в коробке его нет
  await t.step("страница: карта первым экраном — лист корня с живыми числами: тикет, который назвал файл фичи в части для машин, и куда идёт область; вглубь — до листа записи, перезагрузка на нём, и назад", async () => {
    await t.must("board.do", { do: "post", project: P, board: "code", title: `Копия теряет вложения ${t.tag}`, gist: "Проба карты.", ready: "Проба прошла.", machine: "смотреть web/src/probe-fork.ts" });
    page = await t.page({ width: 1280, height: 800, console: !t.lacks("sites") });
    await page.goto(`${t.base}/#/workshop/${P}`);
    await t.wait("карта", () => page.locator(".mv-top h2").isVisible());
    if (t.lacks("sites")) return "лист не показан: у сайтов нет своих адресов";
    const sheet = page.frameLocator('iframe[name="sb-map"]'), name = (word) => t.wait(`лист «${word}»`, async () => (await page.locator(".mv-top h2").textContent()) === word && (await sheet.locator("html[data-still]").count()) === 1);
    await name("Система");
    await t.wait("тикет и цель области на листе", async () => (await sheet.locator('[data-live="wait"]').textContent()) === "ждёт 1" && (await sheet.locator('[data-live="goal"]').textContent()) === way);
    await page.screenshot({ path: path.join(t.shots(), "1-map.png") });
    const into = async (word, next) => { await sheet.getByRole("button", { name: word }).click(); await sheet.getByText("Открыть", { exact: true }).click(); await name(next); };
    await into("Разговоры", "Разговоры");
    await into("Форк сессии", words);
    await page.reload();
    await name(words);
    await page.screenshot({ path: path.join(t.shots(), "2-sheet.png") });
    for (const up of ["Разговоры", "Система"]) { await page.getByRole("link", { name: "Выше" }).click(); await name(up); }
    return `Система › Разговоры › ${words}`;
  });

  // браузер — только у флота в облаке
  if (!t.lacks("sites")) await t.step("глаза: та же страница картинкой — на компьютере, на телефоне и с выбранной областью", async () => {
    const sizes = [];
    for (const [name, view, size] of [["wide", {}, "1280×800"], ["phone", { path: "?at=system/talks", phone: true, dark: true }, "780×1688"], ["pick", { press: "Разговоры" }, "1280×800"]]) {
      const { files: [{ base64 }] } = await t.must("page.look", { project: P, ...view }), png = Buffer.from(base64, "base64"), got = `${png.readUInt32BE(16)}×${png.readUInt32BE(20)}`;
      fs.writeFileSync(path.join(t.shots(), `look-${name}.png`), png);
      if (got !== size || png.length < 20_000) throw new Failed(`снимок ${name}: ${got}, ${png.length} байт`);
      sizes.push(`${name} ${Math.round(png.length / 1024)} КБ`);
    }
    return sizes.join(" · ");
  });

  await t.step("«Дела»: новое за неделю; слово, сказанное проекту, — сразу в «Вы просили» и ход у хозяйки доски", async () => {
    await page.goto(`${t.base}/#/workshop/${P}/deeds`);
    await t.wait("новость фичи", () => page.locator('.nw [data-page="fork"]', { hasText: "копия открывается одним нажатием" }).isVisible());
    const said = `проба ${t.tag}: ничего не меняй, ответь одним словом`, field = page.getByRole("textbox", { name: "Сказать проекту" });
    await field.fill(said);
    await field.press("Enter");
    await t.wait("просьба на странице", () => page.locator(".asks .deed", { hasText: said }).isVisible());
    await t.wait("побудка с этими словами", async () => (await t.handle(cs, cwd).records()).some((r) => r.kind === "in" && String(r.text).includes(said)));
    return cs;
  });

  // рамке грузиться неоткуда, где у сайтов нет своих адресов
  if (!t.lacks("sites")) await t.step("рядом с текстом — нарисованная страница: в рамке стоит она, а не текст; от дизайна у области — одна его схема", async () => {
    await page.goto(`${t.base}/#/docs/${P}/page/fork`);
    const frame = page.frameLocator('iframe[name="sb-doc"]');
    await t.wait("слова нарисованной страницы в рамке", () => frame.locator('section[data-block][id="how"]', { hasText: words }).isVisible());
    await page.screenshot({ path: path.join(t.shots(), "3-drawn.png") });
    await page.goto(`${t.base}/#/docs/${P}/at/system`);
    const scheme = page.frameLocator('.scheme[data-aim="d-talks"] iframe');
    await t.wait("схема дизайна в рамке", () => scheme.getByText(`схема ${t.tag}`).isVisible());
    if (await scheme.getByText(words).count()) throw new Failed("в рамке схемы стоит и текст дизайна");
    await page.screenshot({ path: path.join(t.shots(), "4-aim.png") });
    return words;
  });
});

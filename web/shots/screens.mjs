// Экраны страницы для снимков: что открыть и что нажать. Снимает take.mjs; зовут run.mjs и compare.mjs.

const click = (text) => async (p) => void (await p.getByText(text, { exact: true }).first().click());
/** Вкладка панели сессии: панель после загрузки закрыта — её открывает кнопка ряда под полем ввода. */
const tab = (text) => async (p) => { await p.getByRole("button", { name: "Инспектор" }).first().click(); await p.getByText(text, { exact: true }).first().click(); };
const key = (k) => async (p) => void (await p.keyboard.press(k));

/** Разговор site@laptop в архиве после запросов флоту. */
const archiveAfter = (frames) => async (p) => {
  await p.evaluate(async (fs) => { for (const [i, f] of fs.entries()) await window.__mock.transport.call({ id: "shot" + i, ...f }); }, frames);
  await p.evaluate(() => void (location.hash = "#/archive/talk-site@laptop"));
  await p.locator(".pane-head").getByText("site@laptop").first().waitFor();
};

/** Запись памяти в своей рамке показала секции. */
const inRecord = (frame) => async (p) => void (await p.frameLocator(`iframe[name="${frame}"]`).locator("section[data-block]:visible").first().waitFor());

/** У «Арены» есть корневая сессия: ей уходит слово о записи. */
/** Лист карты в рамке. */
const sheet = (p) => p.frameLocator('iframe[name="sb-map"]');
/** Слова целей на открытом листе карты. */
const marked = (p) => sheet(p).locator(".sb-leaf:not(.sb-gone) g[data-mk]");
const led = (p) => p.evaluate(() => { const m = window.__mock, docs = m.state.sessions["docs@laptop"], c = "arena@server"; m.setRow(c, { ...structuredClone(docs), callsign: c, serial: "s-33333333-3333-4333-8333-333333333333", title: "Арена", state: "idle", spec: { ...docs.spec, name: "arena", project: "arena" } }); void m.transport.call({ type: "project.set", id: "led", project: "arena", root: c }); });

/** Процесс сессии умирает с вопросом человеку. */
const dies = (c) => async (p) => { await p.locator("[data-ask]").first().waitFor(); await p.evaluate((x) => window.__mock.die(x), c); await p.getByText("ответьте сообщением").waitFor(); };

/** Строка сессии «Склада» в списке. */
const row = (p, name) => p.locator(`[aria-label="Работа"] [data-call="stock-${name}@server"]`).first();
/** Раскрыть ветку и дождаться, что она раскрыта: снимок сразу после нажатия ловил прежнюю строку. */
const unfold = async (p, name) => { await row(p, name).locator(".chev").click(); await row(p, name).locator('.chev[aria-expanded="true"]').waitFor(); };
/** «Склад» в обеих раскладках: на широком список стоит рядом с разговором, на телефоне он — весь экран. */
const both = (name, act) => [[name, "path:/?still&stock#/work/stock-critic@server", act, "wide"], [name, "path:/?still&stock#/work", act, "narrow"]];
/** Сменить состояние всем сессиям «Склада» сразу: каждой — своё, на каждом шаге — следующее. Идёт в странице, кадром картины, как от машины. */
const turn = (i) => {
  const m = window.__mock, me = Object.values(m.state.sessions)[0].by.replace(/^[^~]*/, ""), T = Date.now(), ask = (to) => ({ id: `q${i}`, kind: "question", text: "Закрыть третьи ворота?", at: T, to, seen: [] });
  const none = { ask: undefined, error: undefined, unread: undefined, wait: undefined, rest: undefined, background: undefined, compacting: undefined, doing: undefined, result: undefined, now: undefined };
  const kinds = [{ state: "waiting", ask: ask(me) }, { state: "failed", error: "второй сбой" }, { state: "idle", unread: [me], result: "Готово: сверено 90 полок" }, { state: "busy", now: { text: "сверяю метки за ночь", at: T } }, { state: "idle", background: true, doing: "ждёт прогон" }, { state: "busy", compacting: true },
    { state: "starting" }, { state: "waiting", ask: ask("~anya@example.com") }, { state: "busy", wait: T + 95 * 60_000 }, { state: "busy", wait: T + 3 * 86_400_000 }, { state: "idle", rest: { until: T + 190 * 60_000, text: "проверю прогон" } }, { state: "stopping" }, { state: "stopped" }, { state: "idle" }];
  Object.keys(m.state.sessions).filter((c) => c.startsWith("stock-")).forEach((c, k) => m.setRow(c, { ...none, ...kinds[(i + k) % kinds.length], last: T - (1 + ((i + k) % 7)) * 60_000 }));
};
/** Где стоит и какой величины каждая строка, её имя-и-слова, знаки и правый край. */
const measure = () => [...document.querySelectorAll('[aria-label="Работа"].pane [data-call]')].map((x) => {
  // место — по середине высоты: пустая клетка ниже полной, а стоит там же
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.width, r.top + r.height / 2].map((n) => Math.round(n)).join(" "); };
  return { call: x.dataset.call, row: `${box(x)} ${x.offsetHeight}`, text: box(x.querySelector(".nm")), end: [...x.querySelector(".end").children].map(box), marks: [...x.querySelectorAll(".st, .ic svg")].map((e) => { const r = e.getBoundingClientRect(); return `${r.width}×${r.height}`; }) };
});
// чьё: слова владельца — «убрать дрыгание», «все статусы и иконки строго одного размера, чтоб не мигало». Меряется только настоящим браузером.
// Заголовок проекта — его корневая: она меняется вместе со всеми. Проверку гоняет CI: node shots/run.mjs work-steady
async function steady(p, quiet) {
  await p.evaluate(() => window.__mock.transport.call({ id: "root", type: "project.set", project: "stock", root: "stock-critic@server" }));
  await p.locator('.proj > .grp[data-call="stock-critic@server"]').waitFor();
  await unfold(p, "lead");
  const spots = (all) => JSON.stringify(all.map(({ marks: _, ...x }) => x)), was = await p.evaluate(measure);
  if (was.length < 10) throw new Error(`строк ${was.length}: мерить нечего`);
  for (let i = 1; i <= 60; i++) {
    await p.evaluate(turn, i);
    await quiet();
    const now = await p.evaluate(measure), sizes = [...new Set(now.flatMap((x) => x.marks))];
    if (sizes.length !== 1) throw new Error(`смена ${i}: знаки разной величины — ${sizes.join(", ")}`);
    if (spots(now) !== spots(was)) { const k = now.findIndex((x, j) => spots([x]) !== spots([was[j] ?? x])); throw new Error(`смена ${i}: сдвинулась ${now[k]?.call ?? "строка"} — было ${JSON.stringify(was[k])}, стало ${JSON.stringify(now[k])}`); }
  }
}

/** Непрерывный режим: поставить срок у знака ∞ и дождаться, что знак его назвал. */
const term = (word) => async (p) => {
  const mark = p.getByRole("button", { name: "Непрерывно" });
  await mark.click();
  await p.getByRole("menuitem", { name: word, exact: true }).click();
  await mark.locator(".persist-mark.on").waitFor();
};
/** Ряд значений в худшем случае: длинное имя модели, правка ждёт нового процесса, усилие, срок, контекст и теги — всё в одной строке и друг друга не
 *  режет. Срок — оба длинных: дата и завтрашний час. Ответила другая модель — сжимается только имя выбранной. */
async function tight(p, quiet) {
  for (const [days, answers] of [[7], [1, "claude-opus-5-5"], [1]]) {
    await p.evaluate(([days, answers]) => {
      const m = window.__mock, c = "docs@laptop", s = m.state.sessions[c];
      m.setRow(c, { state: "busy", answers, later: ["model", "effort"], cache: { ...s.cache, size: 190_000 }, spec: { ...s.spec, key: "gemini", model: "gemini-4-hydrogen-high", mode: "ask", persist: Date.now() + days * 86_400_000, project: "bot", tags: ["бой"] } });
    }, [days, answers]);
    await quiet();
    const bad = await p.evaluate((shrinks) => {
      const row = document.querySelector(".docvals"), all = [...row.children].map((x) => ({ x, r: x.getBoundingClientRect(), name: x.getAttribute("aria-label"), word: x.querySelector(".mp-word") })), edge = row.parentElement.getBoundingClientRect().right;
      if (all.length < 7) return `значений ${all.length}: мерить нечего`;
      return all.flatMap(({ x, r, name, word }, i) => [
        Math.abs(r.top + r.height / 2 - (all[0].r.top + all[0].r.height / 2)) > 2 && `${name}: на второй строке`,
        i && r.left < all[i - 1].r.right - 0.5 && `${name}: на соседе`,
        r.right > edge + 0.5 && `${name}: за краем на ${Math.round(r.right - edge)}`,
        x.scrollWidth > x.clientWidth + 1 && `${name}: обрезано, ${x.scrollWidth} в ${x.clientWidth}`,
        word && !shrinks && word.scrollWidth > word.clientWidth && `имя модели обрезано, ${word.scrollWidth} в ${word.clientWidth}`,
      ].filter(Boolean)).join("; ");
    }, !!answers);
    if (bad) throw new Error(`срок через ${days} дн${answers ? ", ответила другая модель" : ""}: ${bad}`);
  }
}
const TERM = "path:/?still&persist#/work/docs@laptop";


/** имя, путь, действия после загрузки, только широкий (wide) или только узкий (narrow). Действие получает страницу и quiet — дождаться, пока
 *  экран затихнет (take.mjs): времени здесь не ждут; ответ «hover» — указатель остаётся, где стоит. Не вышло — ошибка: она встанет в замечания снимка. */
export const SCREENS = [
  ["work", "/work"],
  ["work-session", "/work/site@laptop"],
  ["work-view", "/work", async (p) => void (await p.getByLabel("Вид списка").first().click())],
  ["work-tree", "/work", async (p) => { await p.getByLabel("Фильтр списка").click(); await p.getByRole("menuitem", { name: "Все" }).click(); }],
  ["session-now", "path:/?still&stock#/work/stock-arch-plan@server"],
  // большой проект: дерево как есть; раскрытая ветка с выключенными клетками; карточка строки; меню; свёрнутый проект
  ...both("work-stock"),
  ...both("work-stock-open", async (p) => void (await unfold(p, "lead"))),
  ...both("work-stock-less", async (p) => { await unfold(p, "lead"); await p.getByLabel("Вид списка").first().click(); for (const x of ["Тикет", "Модель", "Время"]) await p.locator(".viewbar").getByText(x, { exact: true }).click(); await p.getByLabel("Вид списка").first().click(); }),
  ["work-stock-peek", "path:/?still&stock#/work/stock-critic@server", async (p) => { await row(p, "duty").hover(); await p.locator(".peek").waitFor(); return "hover"; }, "wide"],
  ["work-stock-menu", "path:/?still&stock#/work/stock-critic@server", async (p) => { await row(p, "duty").hover(); await row(p, "duty").locator(".handle").click(); await p.getByRole("menuitem").first().waitFor(); }, "wide"],
  ...both("work-stock-shut", async (p) => void (await p.locator('[data-drop-group="stock"] .grp button.chev').first().click())),
  // все состояния разом: у строк подряд — по одному; и поток смен, в котором ничего не сдвинулось
  ...both("work-states", async (p) => { await unfold(p, "lead"); await p.evaluate(turn, 0); }),
  ...both("work-steady", steady),
  ["session-term-today", TERM, term("8 часов")],
  ["session-term-tomorrow", TERM, term("сутки")],
  ["session-term-week", TERM, term("неделя")],
  ["session-term-menu", TERM, async (p) => { await term("неделя")(p); await p.getByRole("button", { name: "Непрерывно" }).click(); await p.getByText(/^Непрерывно · до /).waitFor(); }],
  ["session-term-tight", TERM, tight],
  ["work-search", "/work", async (p) => { await p.getByLabel("Поиск сессии").first().fill("e"); }],
  ["session-question", "/work/site-tests@laptop"],
  ["session-answered", "/work/site-tests@laptop", async (p) => void (await p.locator(".askcard").getByText("release/2.4", { exact: true }).first().click())],
  ["session-focus", "/work/site@laptop", async (p) => void (await p.getByRole("button", { name: "Фокус" }).click()), "wide"],
  ["session-background", "/work/ingest@server", async (p) => void (await p.locator(".run-row .run-main").first().click())],
  ["session-inspector-journal", "/work/site@laptop", tab("Журнал"), "wide"],
  ["session-permission", "/work/deploy@server"],
  ["session-plan", "/work/api@server"],
  ["session-form", "/work/forms@anya-pc"],
  // процесс умер, пока ждал ответа: вопрос остаётся в ленте и в списке, нажимать нечего
  ["session-gone", "/work/site-tests@laptop", dies("site-tests@laptop")],
  ["session-gone-many", "/work/survey@laptop", dies("survey@laptop")],
  ["session-gone-permission", "/work/deploy@server", dies("deploy@server")],
  ["session-gone-focus", "/work/site-tests@laptop", async (p) => { await dies("site-tests@laptop")(p); await p.getByRole("button", { name: "Фокус" }).click(); }, "wide"],
  ["work-gone", "/work", async (p) => { await p.evaluate(() => window.__mock.die("site-tests@laptop")); await p.locator('[data-call="site-tests@laptop"]').first().scrollIntoViewIfNeeded(); }],
  ["session-failed", "/work/hotfix@laptop"],
  ["session-tool-open", "/work/docs@laptop", async (p) => void (await p.locator(".toolrow .tool").first().click())],
  ["session-name", "/work/site@laptop", async (p) => void (await p.getByTitle("Назвать сессию").first().click()), "wide"],
  ["session-inspector-context", "/work/site@laptop", tab("Контекст"), "wide"],
  ["session-inspector-doc", "/work/ingest@server", async (p) => { await p.getByRole("button", { name: "Инспектор" }).first().click(); await p.getByLabel("Предел памяти, ГБ").waitFor(); }],
  ["session-model-menu", "/work/site@laptop", async (p) => void (await p.getByRole("button", { name: "Модель", exact: true }).click()), "wide"],
  ["session-sheet", "/work/site@laptop", async (p) => void (await p.getByLabel("Инспектор").first().click())],
  ["session-offline", "/work/crawler@base2"],
  ["session-queued", "/work/site@laptop", async (p) => { const box = p.getByLabel("Сообщение сессии"); await box.fill("И подвал тоже проверь на 390"); await box.press("Enter"); }],
  ["session-unable", "/work/coders-3@server", tab("Контекст"), "wide"],
  ["session-inspector-log", "/work/hotfix@laptop", click("Почему"), "wide"],
  ["session-deny", "/work/deploy@server", async (p) => void (await p.locator(".askcard:not(.inline)").getByText("Отклонить", { exact: true }).click())],
  ["session-denied", "/work/deploy@server", async (p) => { const card = p.locator(".askcard:not(.inline)"); await card.getByText("Отклонить", { exact: true }).click(); await card.getByPlaceholder("Почему нельзя").fill("не трогай dist"); await card.getByText("Отклонить", { exact: true }).click(); await p.locator(".toolrow .tool").last().click(); await p.getByText("Отклонено: не трогай dist").first().waitFor({ timeout: 20_000 }); }],
  ["session-aside", "/work/docs@laptop", async (p) => { const box = p.getByLabel("Сообщение сессии"); await box.fill("/btw а ссылки проверены?"); await box.press("Enter"); }],
  ["session-commands", "/work/docs@laptop", async (p) => void (await p.getByLabel("Сообщение сессии").fill("/"))],
  // модель и усилие субагентов: в ленте и в блоке «идут»; раскрыт идущий субагент — его шаги под строкой
  ["session-agents", "/work/audit@server", async (p) => { await p.locator('.run-row[data-run="t-ag1"] .run-main').click(); await p.locator(".run-steps").first().waitFor(); }],
  // «Форк отсюда»: кнопка у ответа проявлена наведением, на телефоне видна всегда
  ["session-fork", "/work/docs@laptop", async (p) => { const fork = p.getByRole("button", { name: "Форк отсюда" }); await p.locator(".reply").filter({ has: fork }).last().hover(); await p.locator(".me").filter({ has: fork }).last().getByRole("button", { name: "Форк отсюда" }).scrollIntoViewIfNeeded(); return "hover"; }],
  // новая сессия после нажатия: прошлое выше отметки копии, лента у низа, текст сообщения в поле ввода
  ["session-fork-new", "/work/docs@laptop", async (p) => { const fork = p.getByRole("button", { name: "Форк отсюда" }); await p.locator(".me").filter({ has: fork }).last().getByRole("button", { name: "Форк отсюда" }).click(); await p.waitForURL(/#\/work\/docs-\d+(@|%40)laptop/); await p.locator(".feed .reply").first().waitFor(); }],
  // перезапуск попросили посреди хода: у кнопки знак ожидания, сессия работает дальше
  ["session-restart", "/work/site@laptop", async (p) => { const b = p.getByRole("button", { name: "Перезапустить сессию" }).first(); await b.click(); await b.locator(".after-turn").waitFor(); }],
  // папку сменили посреди хода: полоса над вводом называет, куда сессия перейдёт
  ["session-waits", "/work/site@laptop", async (p) => {
    await p.getByRole("button", { name: "Инспектор" }).first().click();
    const dir = p.getByRole("textbox", { name: /^Папка/ });
    await dir.fill("~/projects/site-next");
    await dir.press("Enter");
    // инспектор на телефоне — страницей поверх разговора
    if (p.viewportSize().width === 390) await p.locator(".steppage").getByLabel("Назад").click();
    const next = p.getByRole("group", { name: "Ждёт перехода в папку" });
    for (const word of ["~/projects/site-next", "сейчас", "отменить"]) await next.getByText(word, { exact: true }).waitFor();
  }],
  ["machine-offline", "/machine/base2"],
  ["machine-online", "/machine/server"],
  ["fleet-releases-builds", "/fleet/releases", async (p) => void (await p.getByText("Сборки", { exact: true }).click())],
  ["settings-passes-confirm", "/settings/passes", async (p) => void (await p.getByRole("button", { name: "Отозвать" }).nth(1).click())],
  ["archive-live", "/work", archiveAfter([])],
  ["new-session", "/work", key("n")],
  ["new-session-name", "/new?machine=laptop&cwd=~/projects/site&project=site", async (p) => { await p.getByLabel("Имя").first().fill("мой сайт"); await p.getByText(/^Латинские буквы/).waitFor(); }],
  ["new-session-refused", "/new?machine=laptop&cwd=~/projects/site&project=site", async (p) => {
    await p.evaluate(() => { const t = window.__mock.transport, call = t.call.bind(t); t.call = (f, ...a) => f.type === "session.open" ? Promise.resolve({ type: "reply", id: f.id, ok: false, error: "open_failed", why: "phoenix@laptop: процесс вышел до initialize — держатель вышел с кодом 1: fork/exec claude: input/output error" }) : call(f, ...a); });
    await p.getByLabel("Имя").first().fill("phoenix"); await p.getByLabel("Первое сообщение").fill("Собери сборку и прогони тесты"); await p.getByLabel("Имя").first().press("Enter"); await p.getByText(/^Сессия не открылась/).waitFor();
  }],
  ["palette", "/work", async (p, quiet) => { await p.keyboard.press("Control+k"); await quiet(); await p.keyboard.type("site"); }, "wide"],
  ["keys", "/work", key("Shift+?"), "wide"],
  // почему остановлено: строка и карточка остановленной сессии, прерванный ход — кто и почему
  ["halt-stopped", "/work/migrate@server"],
  ["halt-stopped-list", "/work", async (p) => { await p.evaluate(() => window.__mock.transport.call({ id: "shot", type: "session.stop", to: "cto@server" })); await p.locator('[data-call="cto@server"]').first().getByText("просьба остановить").waitFor(); }],
  ["halt-cut", "/work/site@laptop", async (p) => { await p.evaluate(() => window.__mock.transport.call({ id: "shot", type: "session.call", to: "site@laptop", method: "interrupt" })); await p.getByText("прервано").first().waitFor(); }],
  // сессия остановлена, но стоит на машине: «идёт» нет, путь в разговор и откат остались
  ["archive-stopped", "/work", archiveAfter([{ type: "session.stop", to: "site@laptop" }])],
  // сессия убрана, позывной заняла другая: запись архива не её — действий живой сессии нет
  ["archive-taken", "/work", archiveAfter([{ type: "session.remove", to: "site@laptop" }, { type: "session.open", to: "@laptop", spec: { name: "site", cwd: "~/projects/other", key: "claude", model: "claude-fable-5-2" } }])],
  ["archive", "/archive"],
  ["archive-search", "/archive", async (p, quiet) => { await p.getByLabel("Поиск по архиву").fill("шапка"); await quiet(); }],
  ["archive-hit", "/archive", async (p, quiet) => { await p.getByLabel("Поиск по архиву").fill("шапка"); await quiet(); await p.locator(".pane.list .row").first().click({ force: true }); await quiet(); }],
  ["archive-session", "/archive", async (p, quiet) => { await p.getByLabel("Поиск по архиву").fill("шапка"); await quiet(); await p.locator(".pane.list .row").first().click(); }],
  ["spend", "/spend"],
  ["spend-down", "/spend", async (p) => { await p.evaluate(() => window.__mock.setAnalyticsDown(true)); await p.getByText("30 дней").click(); }],
  ["fleet-machines", "/fleet/machines"],
  // заказанные компьютеры: спит, не встал, место — у каждого своя лампа
  ["fleet-machines-hired", "path:/?still&hired#/fleet/machines", async (p) => void (await p.locator('[data-order="night"]').scrollIntoViewIfNeeded())],
  ["fleet-add-machine", "/fleet/machines", click("Добавить машину"), "wide"],
  ["fleet-accounts", "/fleet/accounts"],
  ["fleet-accounts-all", "/fleet/accounts", async (p) => void (await p.getByRole("radio", { name: "Все ресурсы" }).click())],
  ["fleet-account-new", "/fleet/accounts", async (p) => void (await p.getByRole("button", { name: "Добавить аккаунт" }).click())],
  ["fleet-providers", "/fleet/providers"],
  ["fleet-provider-form", "/fleet/providers", async (p) => { await p.getByLabel("Действия: провайдер orca").click(); await p.getByText("Изменить", { exact: true }).click(); }],
  ["fleet-provider-remove", "/fleet/providers", async (p) => { await p.getByLabel("Действия: провайдер xai", { exact: true }).click(); await p.getByText("Удалить…").click(); }, "wide"],
  ["fleet-history", "/fleet/history"],
  ["fleet-plan", "/fleet/plan"],
  ["fleet-plan-month", "/fleet/plan", async (p) => void (await p.getByRole("radio", { name: "5 недель" }).click())],
  ["fleet-plan-step", "/fleet/plan", async (p) => { await p.getByRole("radio", { name: "5 недель" }).click(); await p.locator('[data-mark="5x"]').first().click(); }],
  ["fleet-releases", "/fleet/releases", async (p) => void (await p.getByText("По машинам", { exact: true }).click())],
  // «Мастерская»: карта, дела, доски, одна доска, поиск по закрытым, сессии, числа, устройство
  ["workshop", "/workshop/arena", async (p) => { await led(p); await p.locator(".mv-none").waitFor(); }],
  ["workshop-area", "/workshop/arena?at=fight", async (p) => { await led(p); await sheet(p).locator("html[data-still]").waitFor({ state: "attached" }); }],
  ["workshop-picked", "/workshop/arena?at=fight", async (p) => { await led(p); await sheet(p).locator("#shield").click(); await sheet(p).getByText("Открыть", { exact: true }).waitFor(); }],
  ["workshop-deep", "/workshop/arena?at=fight~side~wall", async (p) => { await led(p); await sheet(p).locator("html[data-still]").waitFor({ state: "attached" }); }],
  ["workshop-deeds", "/workshop/arena/deeds"],
  ["workshop-stock", "path:/?still&stock#/workshop/stock"],
  ["workshop-boards", "/workshop/arena/boards"],
  ["workshop-board", "/workshop/arena/boards?b=problems"],
  ["workshop-find", "/workshop/arena/boards", async (p) => { await p.getByLabel("Найти").fill("кувырок"); await p.locator(".tr.done").waitFor(); }],
  ["workshop-people", "/workshop/arena/people"],
  ["workshop-numbers", "/workshop/arena/numbers"],
  ["workshop-setup", "/workshop/arena/setup"],
  // «Сейф»: просьбы и список, раскрытый секрет; те же просьбы — на доске вопросов и в ленте просившей
  ["safe", "path:/?still&safe#/workshop/arena/setup", async (p) => void (await p.locator(".safe-list").waitFor())],
  ["safe-open", "path:/?still&safe#/workshop/arena/setup", async (p) => { const one = p.locator('[data-secret="cloudflare"]'); await one.locator(".safe-row").click(); await one.getByRole("button", { name: "Сменить" }).click(); await one.locator(".sec-seal").scrollIntoViewIfNeeded(); }],
  ["safe-given", "path:/?still&safe#/workshop/infra/setup", async (p) => { const one = p.locator('.safe-one[data-secret="mail"]'); await one.locator(".safe-row").click(); await one.locator(".safe-given").waitFor(); }],
  ["safe-asks", "path:/?still&safe#/workshop/arena/boards?b=human", async (p) => void (await p.locator(".sec-ask").first().waitFor())],
  ["safe-feed", "path:/?still&safe#/work/coder@server", async (p) => void (await p.locator(".sec-ask").waitFor())],
  ["workshop-projects", "/workshop/arena", async (p) => { await p.locator(".sh-proj").click(); await p.locator(".sh-pick").first().waitFor(); }],
  // ключ в первом сообщении сейф не принял: сессия открыта, слова ждут в поле ввода
  ["new-first-refused", "/new?project=site&machine=laptop", async (p, quiet) => {
    await p.evaluate(() => { const t = window.__mock.transport, call = t.call.bind(t); t.call = async (f, ...a) => { if (f.type !== "session.open") return call(f, ...a); const r = await call({ ...f, prompt: undefined }, ...a); return { ...r, result: { ...r.result, failed: "задача не доставлена: в сообщении ключ, а сейф его не принял — phoenix@laptop вне проекта: сейф есть только у проекта. Сообщение не отправлено: поставьте сессию в проект или уберите ключ" } }; }; });
    await p.getByLabel("Имя").first().fill("phoenix"); await p.getByLabel("Первое сообщение").fill("Проверь отчёт, ключ sk-ant-0123456789abcdef"); await quiet();
    await p.getByRole("button", { name: /^Открыть/ }).click(); await p.locator('.me[data-state="lost"]').waitFor();
  }],
  ["workshop-ticket", "/workshop/arena/t/arena-w52"],
  ["workshop-ticket-nowhere", "/workshop/utf8/t/utf8-w3"],
  // стоящий тикет говорит, почему: ждёт запроса; чего ждёт, не записано
  ["workshop-ticket-stands", "path:/?still&stock#/workshop/stock/t/stock-w43"],
  ["workshop-ticket-silent", "path:/?still&stock#/workshop/stock/t/stock-w41"],
  // цепочка ожиданий: чем держится; вопрос человеку — «идём так» и час
  ["workshop-chain", "/workshop/arena/t/arena-w64"],
  ["workshop-question", "/workshop/arena/t/arena-w41"],
  // поручение: кто кому, у кого оно сейчас
  ["workshop-errand", "/workshop/arena/t/arena-w65"],
  ["workshop-bare", "/workshop/sb"],
  // Верфь: карта со словами целей, выбранная цель, место, что держит других, лист области; цели, одна цель с открытым делом, одинаковые, «Устройство»
  ["yard-map", "path:/?still&yard#/workshop/lavka", async (p) => void (await marked(p).first().waitFor())],
  ["yard-by", "path:/?still&yard#/workshop/lavka?by=search", async (p) => void (await sheet(p).locator("[data-dim]").first().waitFor({ state: "attached" }))],
  ["yard-holds", "path:/?still&yard#/workshop/lavka?by=speed", async (p) => void (await sheet(p).locator("[data-dim]").first().waitFor({ state: "attached" }))],
  ["yard-area", "path:/?still&yard#/workshop/lavka?at=lavka/delivery", async (p) => void (await marked(p).first().waitFor())],
  ["yard-goals", "path:/?still&yard#/workshop/lavka/goals"],
  ["yard-goal", "path:/?still&yard#/workshop/lavka/goals?g=delivery"],
  ["yard-deed", "path:/?still&yard#/workshop/lavka/goals?d=lavka-y14", async (p) => void (await p.locator(".gl-more li").first().waitFor())],
  ["yard-many", "path:/?still&yard#/workshop/lavka/goals?g=cities"],
  ["yard-setup", "path:/?still&yard#/workshop/lavka/setup"],
  // поручение вернулось поручившей — карточкой в ленте
  ["errand-back", "/work/lead@laptop", async (p) => { await p.getByRole("group", { name: /^Поручение вернулось/ }).scrollIntoViewIfNeeded(); }],
  ["observe", "/observe/refused"],
  ["observe-failed", "/observe/refused", async (p) => { await p.locator("tbody tr").first().click({ force: true }); }],
  ["observe-week", "/observe/refused", async (p, quiet) => { await p.getByText("7 дней", { exact: true }).click(); await quiet(); }],
  ["observe-ledger", "/observe/ledger"],
  ["observe-machine", "/observe/machine"],
  ["settings-people", "/settings/people"],
  ["settings-passes", "/settings/passes"],
  ["settings-alerts", "/settings/alerts"],
  ["settings-proxy", "/settings/proxy"],
  ["settings-github", "/settings/github"],
  ["find", "/find", undefined, "narrow"],
  ["find-ticket", "/find", async (p) => { await p.getByRole("textbox", { name: "Найти" }).fill("стен"); await p.getByRole("option").filter({ hasText: "Тикет w" }).first().waitFor(); }],
  ["more", "/work", click("Ещё"), "narrow"],
  // экраны второй волны: фильтры и проекты «Работы», аккаунты и ключи, профили, архив, настройки, согласие
  ["work-filters", "/work", async (p) => { await p.getByLabel("Фильтр списка").click(); await p.getByText("Свои фильтры…").click(); await p.getByText("Новый фильтр").click(); }],
  ["work-project-menu", "/work", async (p) => { await p.getByLabel("Действия с проектом Сайт").click({ force: true }); }, "wide"],
  ["fleet-machine-invite", "/fleet/machines", async (p) => { await p.getByText("Добавить машину").click(); await p.getByLabel("Имя машины").fill("tower"); await p.getByText("Выдать приглашение").click(); }, "wide"],
  ["fleet-machine-invite-scripts", "/fleet/machines", async (p) => { await p.getByText("Добавить машину").click(); await p.getByLabel("Имя машины").fill("mac-mini"); await p.getByText("Для скриптов", { exact: true }).click(); await p.getByLabel("Система машины").getByText("macOS", { exact: true }).click(); await p.getByText("Выдать приглашение").click(); }, "wide"],
  ["machine-again", "/machine/base2", click("Поставить заново")],
  ["machine-again-invite", "/machine/base2", async (p) => { await p.getByText("Поставить заново").click(); await p.getByText("Выдать приглашение").click(); await p.getByText("Скопировать команду").waitFor(); }],
  // работника роли мастерская откроет снова: окно говорит это и предлагает остановить
  ["remove-worker", "/work", async (p) => { await p.evaluate(() => { const m = window.__mock, docs = m.state.sessions["docs@laptop"], c = "coder-2@server"; m.setRow(c, { ...structuredClone(docs), callsign: c, serial: "s-44444444-4444-4444-8444-444444444444", title: "Кодер", spec: { ...docs.spec, name: "coder-2", project: "arena" } }); location.hash = "#/work/" + c; }); await p.getByLabel("Ещё", { exact: true }).last().click(); await p.getByText("Убрать сессию").click(); await p.getByRole("button", { name: "Остановить", exact: true }).waitFor(); }],
  ["archive-raise-refused", "/archive/talk-billing@laptop", async (p) => { await p.getByRole("button", { name: "Поднять…" }).click(); await p.evaluate(() => { const t = window.__mock.transport, was = t.call.bind(t); t.call = (f, ...a) => (f.type === "session.open" ? Promise.resolve({ type: "reply", id: f.id, ok: false, error: "name_taken", why: "имя billing занято: сессия billing@server открыта — назовите другое" }) : was(f, ...a)); }); await p.getByRole("button", { name: "Поднять", exact: true }).click(); await p.getByText("имя billing занято").waitFor(); }],
  ["archive-raise", "/archive/talk-billing@laptop", async (p) => { await p.getByRole("button", { name: "Поднять…" }).click(); }],
  ["archive-move", "/archive/talk-site@laptop", async (p) => { await p.getByLabel("Действия с разговором").click(); await p.getByText("Перенести на машину…").click(); }, "wide"],
  ["archive-gone", "/archive/talk-billing@laptop"],
  ["archive-menu", "/archive/talk-billing@laptop", async (p) => void (await p.getByLabel("Действия с разговором").click())],
  ["archive-calls", "/archive/talk-site@laptop", async (p) => { await p.getByLabel("Действия с разговором").click(); await p.getByText("Вызовы модели").click(); }],
  ["settings-people-menu", "/settings/people", async (p) => void (await p.getByLabel("Действия: Аня").click()), "wide"],
  ["settings-invite-qr", "/settings/passes", click("Выдать приглашение")],
  ["settings-telegram", "/settings/alerts", click("Привязать свой чат"), "wide"],
  ["settings-proxy-edit", "/settings/proxy", async (p) => { await p.getByText("Изменить", { exact: true }).nth(1).click(); await p.getByText("Проверить", { exact: true }).click(); }],
  // «Документы»: структура, запись памяти с ждущей секцией, разбор ждущих, отказ памяти словами
  ["docs", "/docs/sb/at"],
  ["docs-record", "/docs/sb/page/d-memory", inRecord("sb-doc")],
  ["docs-behind", "/docs/sb/page/move-plan", async (p) => { await inRecord("sb-doc")(p); await p.getByRole("note").waitFor(); }],
  // комментарий к строке секции: режим включает клавиша C в пульте, место выбирают на странице записи
  ["docs-comment", "/docs/sb/page/d-memory", async (p) => { await inRecord("sb-doc")(p); await p.keyboard.press("c"); const rec = p.frameLocator('iframe[name="sb-doc"]'); await rec.locator("section li").first().click(); await rec.locator(".sb-pop textarea").fill("короче, одной строкой"); }],
  ["docs-log", "/docs/sb/page/log", async (p) => void (await p.locator(".jrow").first().waitFor())],
  ["docs-place", "/docs/sb/at/services"],
  // проект под мастерской: шапка с «идёт», «Задачей» и паузой — над документами
  ["docs-shop", "/docs/arena"],
  // запись карты: справа «О ней»; разговор — второй вкладкой
  ["docs-about", "/docs/arena/page/rewind", async (p) => { await led(p); await p.locator(".ab-part .tr").first().waitFor(); }],
  ["docs-about-talk", "/docs/arena/page/rewind", async (p) => { await led(p); await p.getByRole("tab", { name: "Разговор" }).click(); }, "wide"],
  // телефон: раздел открывается записями
  ["docs-phone", "/docs", async (p) => void (await p.locator(".fc").first().waitFor()), "narrow"],
  ["docs-use", "/docs/sb/page/use", async (p) => void (await p.locator("[data-sign]").first().waitFor())],
  ["docs-use-record", "/docs/sb/page/rewind", async (p) => void (await p.locator("[data-use-line]").waitFor())],
  ["docs-refused", "path:/?still&nomemory#/docs/sb/page/charter", async (p) => void (await p.locator(".tmain .hole").getByRole("button", { name: "Повторить" }).waitFor())],
  ["settings-fleet", "/settings/fleet"],
  ["settings-device", "/settings/device"],
  ["consent", "path:/consent?still&client_id=https://claude.ai/oauth/client.json&redirect_uri=https://claude.ai/api/mcp/auth_callback&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&state=s1"],
  ["consent-refused", "path:/consent?still&client_id=https://claude.ai/oauth/client.json&redirect_uri=javascript:alert(document.domain)&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&state=s1"],
];

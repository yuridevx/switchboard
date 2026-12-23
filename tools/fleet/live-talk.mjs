// Живая проверка разговора на выложенной странице: node tools/fleet/live-talk.mjs [флот] [устройство] [машина]
// То, что видно только в настоящем браузере и с настоящим Claude Code: сообщение в очередь и молнией посреди хода, откат с файлами на диске
// машины, карточка разрешения со словами Claude, граница списка мышью и пальцем. Остальное о разговоре держат тесты страницы
// (web/src/session). Снимки шагов — dist/live/talk.
import path from "node:path";
import { check, Failed } from "./harness.mjs";
import { say as answer, tool, turn } from "./turn.mjs";

await check(async (t) => {
  const s = await t.session({ name: "talk" });
  const cs = s.callsign;
  const page = await t.page();
  const shot = (name) => page.screenshot({ path: path.join(t.shots(), name + ".png") });
  const box = page.getByRole("textbox", { name: "Сообщение сессии" });
  /** Последняя строка сценария: по ней история узнаёт сообщение, которое отправила страница. */
  const last = (text) => text.split("\n").at(-1);
  /** Ход со страницы: текст в поле, Enter — и итог именно этого хода. */
  const enter = async (text) => {
    await box.fill(text);
    await box.press("Enter");
    return s.after(last(text));
  };
  /** Ждать, пока read даст число около want: страница перерисовывает ширину вслед за жестом. */
  const near = (what, read, want, slack) => {
    let got;
    return t.wait(what, async () => ((got = await read()), Math.abs(got - want) <= slack && got), () => `${got}, ждали ${want} ± ${slack}`);
  };

  await page.goto(`${t.base}/#/work/${cs}`);
  await t.wait("поле сообщения сессии", () => box.isVisible());
  // страница подписана на ленту сессии: записи её действий приходят ей кадрами. Запись, сделанную до подписки, страница берёт только
  // из истории флота — там, где истории нет (коробка без ClickHouse), действие раньше подписки прошло бы мимо ленты
  await t.wait("страница подписана на ленту сессии", async () => (await t.must("machine.journal", { to: "@" + t.machine, session: cs, limit: 200 })).lines.some((l) => l.type === "session.watch" && String(l.from).includes(t.tag)));

  await t.step("Enter во время хода ставит сообщение в очередь: пометка «в очереди» и «Отменить», слов «после хода» нет", async () => {
    // ход стоит на шаге сценария, пока его не отпустят: «во время хода» — вход проверки, а не гонка с моделью. Отпускать его не придётся:
    // следующий шаг прерывает ход молнией
    await s.hold();
    for (const name of ["Отправить следующим", "Отправить сейчас", "Прервать ход"]) await t.wait(`кнопка «${name}» во время хода`, () => page.getByRole("button", { name, exact: true }).isVisible());
    if (await page.getByLabel("Когда взять сообщение").count()) throw new Failed("меню срочности осталось");
    await box.fill(turn(answer("очередь")));
    await box.press("Enter");
    const note = page.locator(".me-note").filter({ hasText: "в очереди" }).last();
    await t.wait("пометка «в очереди» у сообщения", () => note.isVisible());
    await t.wait("кнопка «Отменить» в пометке очереди", () => note.getByRole("button", { name: "Отменить" }).isVisible());
    if (/после хода/.test(await note.innerText())) throw new Failed("в пометке осталось «после хода»");
    await shot("queued");
  });

  await t.step("молния прерывает ход: в ленте «прервано», сообщение взято сразу", async () => {
    const now = turn(answer("стоп"));
    await box.fill(now);
    await page.getByRole("button", { name: "Отправить сейчас", exact: true }).click();
    await t.wait("строка «прервано» в ленте", () => page.getByText(/^прервано/).last().isVisible());
    await shot("now");
    // после прерывания сессия берёт оба сообщения по очереди: очередь на странице пустеет, у каждого сообщения в истории — итог его хода
    await t.wait("очередь на странице пуста", async () => !(await page.locator(".me-note").filter({ hasText: "в очереди" }).first().count()));
    await s.after(last(now));
    await s.after(last(turn(answer("очередь"))));
  });

  await t.step("ход со страницы записал файл, следующий ход его переписал", async () => {
    await enter(turn(tool("Write", { file_path: `${s.cwd}/page.txt`, content: "первый\n" }), answer("записан первый")));
    // правку второго хода следующий шаг откатывает: она идёт после снимка файлов
    await s.edit(tool("Write", { file_path: `${s.cwd}/page.txt`, content: "второй\n" }), answer("записан второй"));
    await t.wait("второе сообщение в ленте", () => page.locator(".feed-in .me").getByText("записан второй").first().isVisible());
    let text = "";
    await t.wait("второй ход записал файл на диск машины", async () => /второй/.test((text = (await s.file("page.txt")).trim())), () => "файл: " + JSON.stringify(text));
    return "файл: " + text;
  });

  await t.step("откат «разговор и файлы» в том же окне: адрес тот же, лента обрезана, след отката, текст в поле ввода, файл вернулся", async () => {
    const url = page.url();
    await page.getByRole("button", { name: "Откатить сюда" }).last().click();
    const stepPage = page.locator('[data-step="rewind"]');
    await t.wait("страница шага отката: сколько ходов уйдёт", () => stepPage.getByText(/Из разговора уйдёт ходов/).isVisible());
    await page.getByText("Разговор и файлы", { exact: true }).click();
    await t.wait("файл page.txt в списке возвращаемых", () => stepPage.locator(".line").getByText("page.txt").first().isVisible());
    await shot("rewind-step");
    await page.getByRole("button", { name: "Откатить", exact: true }).click();
    await t.wait("страница шага отката закрыта", () => page.evaluate(() => !document.querySelector("[data-step]")));
    await t.wait("след отката в ленте: файлы возвращены", () => page.getByText(/Откат к «.+» · файлы возвращены: 1/).first().isVisible());
    // шаг из адреса страница убирает вслед за закрытием страницы шага, не в том же такте
    await t.wait("адрес экрана без шага отката", () => page.url() === url, () => "адрес: " + page.url());
    // текст откаченного сообщения страница возвращает в поле ввода вслед за откатом
    let typed = "";
    await t.wait("текст откаченного сообщения в поле ввода", async () => /второй/.test((typed = await box.inputValue())), () => "в поле ввода: " + JSON.stringify(typed.slice(0, 60)));
    // после отката страница перечитывает разговор: ушедшее сообщение уходит из ленты, когда перечитка легла
    await t.wait("откаченное сообщение ушло из ленты", async () => !(await page.locator(".feed-in .me").getByText("записан второй").first().count()));
    await s.idle();
    let file = "";
    await t.wait("файл на диске машины вернулся к первому", async () => ((file = (await s.file("page.txt")).trim()), /первый/.test(file) && !/второй/.test(file)), () => "файл на диске: " + JSON.stringify(file));
    await box.fill("");
    await shot("rewound");
    return "файл: " + file;
  });

  // граница списка: ширину списка называет сама граница (aria-valuenow), пока её тянут — у раскладки класс pulling
  const edge = page.getByRole("separator", { name: "Ширина списка" });
  const width = async () => Math.round((await page.locator(".pane.list").boundingBox()).width);
  const pulled = async () => Number(await edge.getAttribute("aria-valuenow"));
  const pulling = page.locator(".panes.pulling");

  await t.step("граница списка тянется мышью; ширину помнит устройство", async () => {
    const w0 = await width(), v0 = await pulled();
    const b = await edge.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + 200);
    await page.mouse.down();
    await t.wait("раскладка тянется за мышью", () => pulling.isVisible());
    await page.mouse.move(b.x + b.width / 2 + 90, b.y + 200, { steps: 6 });
    // страница нарисовала сдвиг — отпускание запоминает нарисованное
    await near("граница пошла за мышью на 90", pulled, v0 + 90, 12);
    await page.mouse.up();
    const w1 = await near("список шире на 90 после жеста мышью", width, w0 + 90, 12);
    await page.reload();
    await t.wait("своя строка списка после перезагрузки", () => page.locator(`.pane.list [data-call="${cs}"]`).isVisible());
    const w2 = await near("после перезагрузки ширина списка прежняя", width, w1, 2);
    await edge.dblclick();
    await near("двойное нажатие вернуло ширину списка", width, w0, 2);
    return `${w0} → ${w1}, после перезагрузки ${w2}`;
  });

  await t.step("карточка разрешения: причина вопроса и строка правила «Разрешать всегда»; «Разрешить» продолжает ход", async () => {
    await page.goto(`${t.base}/#/work/${cs}`);
    await t.wait("поле сообщения сессии", () => box.isVisible());
    /** Режим в документе сессии встал, сессия свободна. */
    const mode = async (want) => {
      await t.must("session.update", { to: cs, patch: { mode: want } });
      let row;
      await t.wait(`режим «${want}» в строке сессии`, async () => ((row = await s.row()), row?.spec?.mode === want && row.state === "idle"), () => `режим ${row?.spec?.mode ?? "не назван"}, сессия ${row?.state ?? "нет"}`);
    };
    await mode("ask");
    // файл вне папки сессии: Claude называет причину вопроса и правило с этой папкой (отдельного поля пути SDK для Write не даёт — факт прогона 10 нояб.)
    const asked = turn(tool("Write", { file_path: `${s.cwd}-out.txt`, content: "ok" }), answer("записан"));
    await box.fill(asked);
    await box.press("Enter");
    const card = page.locator(".feed-in .askcard[data-open]");
    await t.wait("карточка разрешения в ленте", () => card.first().isVisible());
    await t.wait("строка правила «Разрешать всегда» в карточке", () => card.getByText(/«Разрешать всегда» запомнит/).first().isVisible());
    await t.wait("причина вопроса в карточке", () => card.getByText(/outside allowed working directories/).first().isVisible());
    await shot("permission");
    await card.getByRole("button", { name: "Разрешить", exact: true }).click();
    await s.after(last(asked));
    await t.wait("файл создан после разрешения", async () => (await s.file(`../${path.posix.basename(s.cwd)}-out.txt`)) === "ok");
    // следующие шаги идут в прежнем режиме; файл лежит в своей папке проверки — её убирает обвязка
    await mode("all");
  });

  await t.step("граница списка тянется пальцем", async () => {
    await s.idle();
    const w0 = await width(), v0 = await pulled();
    const b = await edge.boundingBox();
    // настоящее касание через протокол браузера: события указателя вида touch рождает сам Chrome
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const x0 = Math.round(b.x + b.width / 2), y = Math.round(b.y + 200);
    const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    try {
      await touch("touchStart", x0);
      await t.wait("раскладка тянется за пальцем", () => pulling.isVisible());
      for (const dx of [20, 40, 60]) await touch("touchMove", x0 + dx);
      // страница нарисовала сдвиг — отпускание запоминает нарисованное
      await near("граница пошла за пальцем на 60", pulled, v0 + 60, 12);
      await touch("touchEnd", x0 + 60);
    } finally {
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
    const w1 = await near("список шире на 60 после жеста пальцем", width, w0 + 60, 12);
    await edge.dblclick();
    await near("двойное нажатие вернуло ширину списка", width, w0, 2);
    return `${w0} → ${w1}`;
  });
});

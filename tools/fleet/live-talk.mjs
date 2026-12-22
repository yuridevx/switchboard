// Живая проверка разговора на выложенной странице: node tools/fleet/live-talk.mjs [флот] [устройство] [машина]
// Страница в браузере и своя сессия на ключе флота: откат в том же окне (разговор и файлы), очистка, кольцо контекста, вопрос и ответ карточками ленты,
// «Идут сейчас» со временем от начала работы после перезагрузки, перетаскивание границы списка, разговоры папки в «Новой сессии».
// Части (SB2_PART): turn — ходы сессии со страницы (очередь, молния, файл, откат); live — живое в ленте (вопрос, фоновая команда, кольцо контекста,
// ряд значков); screen — экран (очистка, границы, разрешение, пара, списки). Снимки шагов — dist/live/talk.
import path from "node:path";
import { check, Failed } from "./harness.mjs";
import { say as answer, tool, turn } from "./turn.mjs";

await check(async (t) => {
  const s = await t.session({ name: "talk" });
  const cs = s.callsign;
  const page = await t.page();
  const stepTurn = t.only("turn"), stepLive = t.only("live"), stepScreen = t.only("screen");
  const shot = (name) => page.screenshot({ path: path.join(t.shots(), name + ".png") });
  const box = page.getByRole("textbox", { name: "Сообщение сессии" });
  const opts = page.locator(".composer-opts");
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

  await stepTurn("панель сессии после загрузки закрыта: кнопка открывает её и закрывает", async () => {
    const panel = page.locator('aside.insp[aria-label="Инспектор"]');
    if (await panel.count()) throw new Failed("панель справа открыта сама");
    const button = opts.getByRole("button", { name: "Инспектор", exact: true });
    await button.click();
    await t.wait("панель сессии открыта", () => panel.isVisible());
    await button.click();
    await t.wait("панель сессии закрыта", async () => !(await panel.count()));
  });

  await stepTurn("Enter во время хода ставит сообщение в очередь: пометка «в очереди» и «Отменить», слов «после хода» нет", async () => {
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

  await stepTurn("молния прерывает ход: в ленте «прервано», сообщение взято сразу", async () => {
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

  await stepTurn("ход со страницы записал файл, следующий ход его переписал", async () => {
    await enter(turn(tool("Write", { file_path: `${s.cwd}/page.txt`, content: "первый\n" }), answer("записан первый")));
    // правку второго хода следующий шаг откатывает: она идёт после снимка файлов
    await s.edit(tool("Write", { file_path: `${s.cwd}/page.txt`, content: "второй\n" }), answer("записан второй"));
    await t.wait("второе сообщение в ленте", () => page.locator(".feed-in .me").getByText("записан второй").first().isVisible());
    let text = "";
    await t.wait("второй ход записал файл на диск машины", async () => /второй/.test((text = (await s.file("page.txt")).trim())), () => "файл: " + JSON.stringify(text));
    return "файл: " + text;
  });

  await stepTurn("откат «разговор и файлы» в том же окне: адрес тот же, лента обрезана, след отката, текст в поле ввода, файл вернулся", async () => {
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

  // открытая заново страница читает прошлое из истории флота: без ClickHouse читать нечего
  if (!t.lacks("clickhouse")) await stepTurn("перезагрузка страницы: лента та же обрезанная, след отката на месте", async () => {
    await page.reload();
    await t.wait("поле сообщения после перезагрузки", () => box.isVisible());
    // след отката — запись того же разговора: он на месте — значит, разговор прочитан, и откаченного сообщения в нём нет
    await t.wait("след отката в ленте после перезагрузки", () => page.getByText(/Откат к «.+»/).first().isVisible());
    await t.wait("откаченного сообщения нет в ленте после перезагрузки", async () => !(await page.locator(".feed-in .me").getByText("записан второй").first().count()));
  });

  await stepLive("вопрос сессии — карточкой ленты; ответ остаётся карточкой с выбранным вариантом", async () => {
    const asked = turn(tool("AskUserQuestion", { questions: [{ question: "Какой цвет?", header: "Цвет", multiSelect: false, options: [{ label: "Красный", description: "красный цвет" }, { label: "Синий", description: "синий цвет" }] }] }), answer("выбрано"));
    await box.fill(asked);
    await box.press("Enter");
    const card = page.locator(".feed-in .askcard[data-open]");
    await t.wait("карточка вопроса в ленте", () => card.first().isVisible());
    if (await page.locator(".dock .askcard").count()) throw new Failed("вопрос стоит над полем ввода");
    await shot("ask");
    // у одного вопроса с одним выбором ответ уходит нажатием варианта: кнопки «Ответить» у такой карточки нет
    await card.getByRole("button", { name: "Синий", exact: true }).click();
    const done = page.locator(".feed-in .askcard.answered");
    await t.wait("карточка вопроса с ответом", () => done.first().isVisible());
    await t.wait("выбранный вариант «Синий» в карточке", () => done.locator('.asked-opt[aria-current="true"]').getByText("Синий").first().isVisible());
    await t.wait("подпись «ответил» в карточке", () => done.getByText(/ответил/).first().isVisible());
    await s.after(last(asked));
    await shot("answered");
  });

  await stepLive("«Идут сейчас»: фоновая команда строкой; время — от начала работы и после перезагрузки страницы", async () => {
    // фоновая команда идёт, пока на машине нет её файла: сколько строке стоять, решает проверка, а не срок сна. Файл не появляется:
    // команда уходит вместе с сессией
    await enter(turn(tool("Bash", { command: `until [ -f '${s.cwd}/run-gate' ]; do sleep 0.2; done`, run_in_background: true }), answer("запущено")));
    const time = page.getByRole("group", { name: "Идут сейчас" }).locator(".run-row .time").first();
    await t.wait("строка фоновой команды в «Идут сейчас»", () => time.isVisible());
    /** Время строки в секундах и возраст страницы в секундах — одним чтением. */
    const read = () => time.evaluate((el) => {
      const m = /(?:(\d+)\s*мин)?\s*(?:(\d+)\s*с)?/.exec(el.textContent ?? "");
      return { secs: Number(m?.[1] ?? 0) * 60 + Number(m?.[2] ?? 0), age: performance.now() / 1000 };
    });
    // время идёт: показанное число растёт
    const first = await read();
    let now = first;
    const before = await t.wait("время строки растёт", async () => ((now = await read()), now.secs > first.secs && now.secs >= 2 && now), () => `${now.secs} с, сначала было ${first.secs} с`);
    await page.reload();
    await t.wait("строка фоновой команды после перезагрузки", () => time.isVisible());
    // после перезагрузки время — от начала работы на машине, а не от загрузки страницы: оно больше возраста страницы на всё, что работа шла до перезагрузки
    const after = await t.wait("время строки — от начала работы", async () => ((now = await read()), now.secs - now.age >= before.secs - 1 && now), () => `${now.secs} с при возрасте страницы ${Math.round(now.age)} с; до перезагрузки было ${before.secs} с`);
    await shot("runs");
    return `${before.secs} с → после перезагрузки ${after.secs} с`;
  });

  await stepLive("кольцо контекста: процент виден, нажатие сжимает", async () => {
    await s.idle();
    const ring = opts.getByRole("button", { name: /^Контекст \d+% · сжать$/ });
    await t.wait("кольцо контекста с процентом", () => ring.isVisible());
    const word = await ring.getAttribute("aria-label");
    await ring.click();
    // сжатие прошло — в ленте встала его строка; отказ пришёл бы уведомлением, и строки бы не было
    await t.wait("строка «контекст сжат» в ленте", () => page.locator(".feed-in").getByText(/контекст сжат/).first().isVisible());
    await s.idle();
    return word;
  });

  await stepLive("ряд под полем: значки действий на месте, «/ команды» нет; шапка без кнопок действий", async () => {
    for (const name of ["Фокус", "Инспектор", "Ещё", "Очистить"]) await t.wait(`значок «${name}» под полем ввода`, () => opts.getByRole("button", { name, exact: true }).isVisible());
    if (await opts.getByText("/ команды").count()) throw new Failed("кнопка «/ команды» осталась");
    if (await page.locator(".conv-head").getByRole("button", { name: /Ещё|Инспектор/ }).count()) throw new Failed("кнопки действий остались в шапке");
  });

  await stepScreen("очистка страницей подтверждения: в ленте «Разговор очищен», адрес тот же", async () => {
    const url = page.url();
    await opts.getByRole("button", { name: "Очистить" }).click();
    // подтверждает кнопка страницы шага: у значка под полем то же имя, и до появления страницы шага нажатие досталось бы ему
    await page.locator("[data-step]").getByRole("button", { name: "Очистить", exact: true }).click();
    await t.wait("строка «Разговор очищен» в ленте", () => page.getByText("Разговор очищен").first().isVisible());
    await t.wait("адрес экрана без шага очистки", () => page.url() === url, () => "адрес: " + page.url());
    await shot("cleared");
  });

  // граница списка: ширину списка называет сама граница (aria-valuenow), пока её тянут — у раскладки класс pulling
  const edge = page.getByRole("separator", { name: "Ширина списка" });
  const width = async () => Math.round((await page.locator(".pane.list").boundingBox()).width);
  const pulled = async () => Number(await edge.getAttribute("aria-valuenow"));
  const pulling = page.locator(".panes.pulling");

  await stepScreen("граница списка тянется мышью; ширину помнит устройство", async () => {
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
    await t.wait("строки списка после перезагрузки", () => page.locator(".pane.list .row").first().isVisible());
    const w2 = await near("после перезагрузки ширина списка прежняя", width, w1, 2);
    await edge.dblclick();
    await near("двойное нажатие вернуло ширину списка", width, w0, 2);
    return `${w0} → ${w1}, после перезагрузки ${w2}`;
  });

  await stepScreen("карточка разрешения: причина вопроса и строка правила «Разрешать всегда»; «Разрешить» продолжает ход", async () => {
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
    await t.wait("строка правила «Разрешать всегда» в карточке", () => card.getByText(/запишет правило/).first().isVisible());
    await t.wait("причина вопроса в карточке", () => card.getByText(/outside allowed working directories/).first().isVisible());
    await shot("permission");
    await card.getByRole("button", { name: "Разрешить", exact: true }).click();
    await s.after(last(asked));
    await t.wait("файл создан после разрешения", async () => (await s.file(`../${path.posix.basename(s.cwd)}-out.txt`)) === "ok");
    // следующие шаги идут в прежнем режиме; файл лежит в своей папке проверки — её убирает обвязка
    await mode("all");
  });

  await stepScreen("граница списка тянется пальцем", async () => {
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

  await stepScreen("пара: шапка с двумя участниками, выбор стороны, «обе» и инспектор у стороны ведомого", async () => {
    // ведомого заводит сама сессия — он тоже свой: уборка — обвязки
    const wing = t.own((await t.must("session.update", { to: cs, patch: {}, pair: true })).wing, s.cwd);
    await wing.idle();
    await page.goto(`${t.base}/#/work/${cs}`);
    const bar = page.getByRole("group", { name: "Пара" });
    await t.wait("два участника в шапке пары", () => bar.locator(".pm-who").nth(1).isVisible());
    if ((await bar.locator(".pm-who").count()) !== 2) throw new Failed("в шапке пары не два участника");
    const who = bar.locator(`.pm-who[aria-label$="${wing.callsign}"]`);
    // выбрать ведомого: показана его сторона, адрес — его
    await who.click();
    await t.wait("адрес страницы — ведомого", () => page.evaluate((w) => location.hash.includes(w), wing.callsign));
    await t.wait("сторона ведомого выбрана в шапке", () => bar.locator(`.pm-who[aria-pressed="true"][aria-label$="${wing.callsign}"]`).isVisible());
    await t.wait("вторая сторона в шапке не выбрана", () => bar.locator('.pm-who[aria-pressed="false"]').isVisible());
    // повторное нажатие на показанную сторону — обе рядом
    await who.click();
    await t.wait("второй разговор при «обе»", () => page.locator(".talk.pair .conv").nth(1).isVisible());
    if ((await page.locator(".talk.pair .conv").count()) !== 2) throw new Failed("при «обе» не два разговора");
    // инспектор стороны ведомого: его разговор и инспектор, ведущая остаётся участником шапки
    await page.locator(".talk.pair .conv").nth(1).locator(".composer-opts").getByRole("button", { name: "Инспектор" }).click();
    await t.wait("инспектор стороны ведомого", () => page.locator('aside.insp[aria-label="Инспектор"]').isVisible());
    await t.wait("разговор с инспектором", () => page.locator(".talk.with-insp").isVisible());
    if ((await page.locator(".talk .conv").count()) !== 1) throw new Failed("с инспектором показаны оба разговора");
    if ((await bar.locator(".pm-who").count()) !== 2) throw new Failed("вторая сторона пропала из шапки");
    await shot("pair-inspector");
    // закрытие инспектора возвращает обе стороны
    await page.locator(".composer-opts").getByRole("button", { name: "Инспектор" }).first().click();
    await t.wait("обе стороны после закрытия инспектора", () => page.locator(".talk.pair").isVisible());
    // следующие шаги идут без пары
    await t.must("session.update", { to: cs, patch: { wing: null } });
  });

  await stepScreen("«Работа» открывает последнюю сессию; раздела «Вам» нет", async () => {
    // последняя — та, что человек открывал последней
    await page.goto(`${t.base}/#/work/${cs}`);
    await t.wait("поле сообщения сессии", () => box.first().isVisible());
    await page.goto(`${t.base}/#/fleet/machines`);
    await t.wait("адрес страницы — раздел флота", () => page.evaluate(() => location.hash.startsWith("#/fleet")));
    await page.goto(`${t.base}/#/work`);
    await t.wait("«Работа» открыла последнюю сессию", () => page.evaluate((c) => location.hash.includes(c), cs));
    if (await page.locator("nav.rail").getByText("Вам", { exact: true }).count()) throw new Failed("пункт «Вам» остался");
  });

});

// Живая проверка второй страницы (web2) на флоте в коробке: node tools/fleet/live-web2.mjs <флот> <устройство> <машина>
// SB2_WEB2 — адрес Worker'а второй страницы перед службами этого флота. Вход, картина, разговор, обрыв, доска — со страницы настоящего Chrome.
// Части (SB2_PART): enter, picture, talk, cut, board. SB2_CUT — команда, которая перезапускает службы коробки (часть cut).
import { execSync } from "node:child_process";
import path from "node:path";
import { BOARD, PROJECT } from "../box/workshop.mjs";
import { check, Failed, LIVE_PROJECT } from "./harness.mjs";
import { say, tool, turn } from "./turn.mjs";

await check(async (t) => {
  const enter = t.only("enter"), picture = t.only("picture"), talk = t.only("talk"), cut = t.only("cut"), board = t.only("board");
  const last = (text) => text.split("\n").at(-1);
  const page = await t.page();
  const shot = (name, p = page) => p.screenshot({ path: path.join(t.shots(), name + ".png") });
  const box = page.locator(".composer textarea");
  const button = (name) => page.locator("main").getByRole("button", { name, exact: true });
  const inviteOf = async (n) => t.must("invite", { addr: `w2${n}${t.tag}~owner@fleet.test` });
  const field = (p) => p.getByLabel("Приглашение");
  const gone = (what, loc) => t.wait(what, async () => !(await loc.count()));
  /** страница не перезагружалась: метка живёт в её окне */
  const stay = () => page.evaluate(() => void (window.kept = true));
  const stayed = async () => { if (!(await page.evaluate(() => window.kept))) throw new Failed("страница перезагрузилась"); };

  /* ===== Вход ===== */
  await enter("вход по приглашению: пропуск сохранён, картина на месте; повторное открытие — без приглашения", async () => {
    await t.wait("табло", () => page.locator(".board").isVisible());
    await page.goto(t.base + "/");
    await page.reload();
    await t.wait("табло после повторного открытия", () => page.locator(".board").isVisible());
    if (await field(page).count()) throw new Failed("страница снова просит приглашение");
  });
  await enter("негодное приглашение — отказ словами, поле на месте; годное после него — вход", async () => {
    const ctx = await page.context().browser().newContext({ viewport: { width: 390, height: 844 } }), p = await ctx.newPage();
    await p.goto(`${t.base}/#invite=${encodeURIComponent("box:nope:secret")}`);
    await t.wait("слова отказа", () => p.locator(".enter [data-bad]").isVisible());
    const word = await p.locator(".enter [data-bad]").innerText();
    await shot("bad-invite", p);
    const inv = await inviteOf("g");
    await field(p).fill(inv.invite);
    await p.getByRole("button", { name: "Войти" }).click();
    await t.wait("вход после отказа", () => p.locator(".desk").isVisible());
    await t.must("revoke", { kid: inv.kid });
    await t.wait("отозванный пропуск: поле приглашения", () => field(p).isVisible());
    const why = await p.locator(".enter [data-bad]").innerText();
    await shot("revoked", p);
    await p.reload();
    await t.wait("отозванный пропуск после повторного открытия: слова и поле", async () => (await field(p).isVisible()) && (await p.locator(".enter [data-bad]").isVisible()));
    const again = await p.locator(".enter [data-bad]").innerText();
    const next = await inviteOf("h");
    t.defer("пропуск", (go) => go("revoke", { kid: next.kid }));
    await field(p).fill(next.invite);
    await p.getByRole("button", { name: "Войти" }).click();
    await t.wait("вход новым приглашением после отзыва", () => p.locator(".desk").isVisible());
    await ctx.close();
    return `«${word}» · «${why}» · «${again}»`;
  });

  /* ===== Картина ===== */
  const s = await t.session({ name: "web2" });
  const go = (cs) => page.goto(`${t.base}/#/session/${encodeURIComponent(cs)}`);
  const open = async (cs) => (await go(cs), await t.wait(`поле ввода ${cs}`, () => box.isVisible()));
  await picture("сессия, открытая рядом, пришла кадром: лампа и строка", async () => {
    await page.goto(`${t.base}/#/room/${LIVE_PROJECT}`);
    await stay();
    await t.wait("строка сессии", () => page.locator(".list .row").filter({ hasText: s.callsign.split("@")[0] }).first().isVisible());
    await shot("room");
  });
  await picture("новая сессия со страницы: задача ушла первым ходом, ответ в ленте, строка в списке — без перезагрузки", async () => {
    await page.goto(`${t.base}/#/new/${LIVE_PROJECT}`);
    await stay();
    await page.getByLabel("Что сделать").fill(turn(say("open" + t.tag)));
    await page.getByLabel("Имя").fill("kid-" + t.tag);
    await t.wait("кнопка «Открыть» годна", () => button("Открыть").isEnabled());
    await shot("new");
    await button("Открыть").click();
    await t.wait("разговор новой сессии", () => page.url().includes("/session/"));
    const cs = decodeURIComponent(/session\/([^?]+)/.exec(page.url())[1]);
    const kid = t.own(cs);
    await kid.ended();
    await t.wait("ответ в ленте", () => page.locator(".turn .prose").filter({ hasText: "open" + t.tag }).first().isVisible());
    await t.wait("строка в списке", () => page.locator(".list .row").filter({ hasText: "open" + t.tag }).first().isVisible());
    await stayed();
    await shot("opened");
    return cs;
  });

  await picture("первая сессия проекта, в котором сессий нет", async () => {
    await page.goto(`${t.base}/#/new/box`);
    await t.wait("проект «Коробка» выбран", async () => (await page.getByLabel("Проект").locator("option:checked").innerText()) === "Коробка");
    await page.getByLabel("Имя").fill("first-" + t.tag);
    await page.getByLabel("Папка").fill(s.cwd);
    if (await button("Открыть").isEnabled()) throw new Failed("модель не выбрана, а «Открыть» годна");
    await page.getByLabel("Модель").selectOption({ index: 1 });
    await button("Открыть").click();
    await t.wait("разговор новой сессии", () => page.url().includes("/session/first-"));
    const cs = decodeURIComponent(/session\/([^?]+)/.exec(page.url())[1]);
    await t.own(cs).idle();
    const row = await t.own(cs).row();
    if (row.spec.project !== "box") throw new Failed("проект сессии — " + row.spec.project);
    await t.wait("проект встал на табло", () => page.locator(".board .room").filter({ hasText: "Коробка" }).isVisible());
    return `${cs} · ${row.spec.key}/${row.spec.model}`;
  });

  /* ===== Разговор ===== */
  const write = async (text) => (await box.fill(text), await box.press("Enter"));
  const words = page.locator(".word[data-mine]"), turns = page.locator(".turn");
  await talk("отправка — ход — ответ: своё слово одно, работа свёрнута строкой, ответ текстом", async () => {
    await open(s.callsign);
    const text = turn(tool("Bash", { command: "echo раз", description: "Первая команда" }), say("one" + t.tag));
    await write(text);
    await s.after(last(text));
    await t.wait("ответ в ленте", () => turns.last().locator(":scope > .prose").filter({ hasText: "one" + t.tag }).isVisible());
    if ((await words.count()) !== 1) throw new Failed(`своих слов ${await words.count()}`);
    await turns.last().locator(".work").click();
    await t.wait("шаг работы раскрыт", () => page.locator(".steps li").filter({ hasText: "Первая команда" }).first().isVisible());
    await shot("answered");
  });
  await talk("занятая сессия: сообщение ждёт в очереди, затем взято; строка одна", async () => {
    const h = await s.hold();
    await t.wait("ход идёт на странице", () => page.locator(".work").filter({ hasText: "Работает" }).isVisible());
    const text = turn(say("two" + t.tag));
    await write(text);
    const own = words.filter({ hasText: "two" + t.tag });
    await t.wait("строка ждёт", () => own.filter({ hasText: "ждёт конца хода" }).isVisible());
    await shot("queued");
    await h.release();
    await s.after(last(text));
    await s.idle();
    await t.wait("строка взята", async () => (await own.count()) === 1 && !(await own.filter({ hasText: "ждёт конца хода" }).count()));
    // сообщение взято посреди хода: ответ — того же хода, что ответит модель — её дело
    await t.wait("ответ под ней", () => turns.last().locator(":scope > .prose").isVisible());
    if (await page.locator(".work").filter({ hasText: "Работает" }).count()) throw new Failed("у свободной сессии ход «Работает»");
  });
  await talk("«Прервать»: ход кончен словом «прервано»", async () => {
    await s.hold();
    await t.wait("кнопка «Прервать»", () => button("Прервать").isVisible());
    await button("Прервать").click();
    await t.wait("слово «прервано»", () => turns.last().getByText("прервано").isVisible());
    await s.idle();
    await gone("кнопка «Прервать» ушла", button("Прервать"));
    await shot("cut-turn");
  });
  await talk("«Прервать и отправить»: сообщение взято сразу", async () => {
    await s.hold();
    const text = turn(say("now" + t.tag));
    await t.wait("ход идёт", () => button("Прервать").isVisible());
    await box.fill(text);
    await button("Прервать и отправить").click();
    await s.after(last(text));
    await t.wait("ответ на него", () => turns.last().locator(":scope > .prose").filter({ hasText: "now" + t.tag }).isVisible());
  });
  const ask = (q, more = {}) => ({ question: q, header: "Цвет", multiSelect: false, options: [{ label: "Красный", description: "красный цвет" }, { label: "Синий", description: "синий цвет" }], ...more });
  /** Что модель получила ответом на вопрос — из записи результата. */
  const heard = async (text) => (await s.after(last(text))).records.filter((r) => r.kind === "tool").at(-1)?.text ?? "";
  await talk("вопрос с вариантами: ответ нажатием варианта дошёл до модели", async () => {
    const text = turn(tool("AskUserQuestion", { questions: [ask("Какой цвет?")] }), say("выбрано"));
    await write(text);
    await t.wait("вопрос в ленте", () => page.locator(".ask .option").first().isVisible());
    await shot("ask");
    await page.locator(".ask .option").filter({ hasText: "Синий" }).click();
    const got = await heard(text);
    if (!got.includes("Синий")) throw new Failed("модель получила: " + got.slice(0, 200));
    await t.wait("вопрос и ответ в ленте", () => page.locator(".said").filter({ hasText: "Какой цвет?" }).filter({ hasText: "Синий" }).isVisible());
    await gone("вопрос закрыт", page.locator(".ask"));
    await shot("said");
  });
  await talk("два вопроса, один со многими вариантами и своим ответом: модель получила оба", async () => {
    const text = turn(tool("AskUserQuestion", { questions: [ask("Какой верх?"), ask("Какой низ?", { multiSelect: true })] }), say("выбрано"));
    await write(text);
    const set = page.locator(".ask fieldset");
    await t.wait("оба вопроса", async () => (await set.count()) === 2);
    await set.nth(0).locator("textarea").fill("Зелёный");
    for (const o of ["Красный", "Синий"]) await set.nth(1).locator(".option").filter({ hasText: o }).click();
    await shot("ask-two");
    await button("Ответить").click();
    const got = await heard(text);
    if (!["Зелёный", "Красный", "Синий"].every((w) => got.includes(w))) throw new Failed("модель получила: " + got.slice(0, 300));
    await t.wait("ответ в ленте", () => page.locator(".said").filter({ hasText: "Зелёный" }).isVisible());
    return (await page.locator(".said").last().innerText()).replace(/\s+/g, " ");
  });
  await talk("ответ с карточки «Ждёт вас»", async () => {
    const text = turn(tool("AskUserQuestion", { questions: [ask("Какой фон?")] }), say("выбрано"));
    await s.idle();
    await t.must("message", { to: s.callsign, text });
    await page.goto(`${t.base}/#/`);
    const card = page.locator(".card").filter({ hasText: "Какой фон?" });
    await t.wait("карточка", () => card.isVisible());
    await shot("card");
    await card.getByRole("button", { name: "Красный" }).click();
    const got = await heard(text);
    if (!got.includes("Красный")) throw new Failed("модель получила: " + got.slice(0, 200));
    await gone("карточки больше нет", card);
    await open(s.callsign);
  });
  await talk("разрешение: «Разрешить» продолжает ход, «Отклонить» с причиной доходит до модели", async () => {
    const mode = async (want) => (await t.must("session.update", { to: s.callsign, patch: { mode: want } }), await t.wait("режим " + want, async () => { const r = await s.row(); return r?.spec?.mode === want && r.state === "idle"; }));
    await mode("ask");
    const put = (n) => turn(tool("Write", { file_path: `${s.cwd}-${n}.txt`, content: "ok" }), say("кончено"));
    await write(put("yes"));
    await t.wait("карточка разрешения", () => page.locator(".ask").getByRole("button", { name: "Разрешить", exact: true }).isVisible());
    await shot("permission");
    await button("Разрешить").click();
    await s.after(last(put("yes")));
    await t.wait("файл записан", async () => (await s.file(`../${path.posix.basename(s.cwd)}-yes.txt`)) === "ok");
    await s.idle();
    await write(put("no"));
    await t.wait("карточка второго разрешения", () => page.locator(".ask").getByRole("button", { name: "Отклонить", exact: true }).isVisible());
    await page.locator(".ask textarea").fill("не сюда");
    await button("Отклонить").click();
    let got = "";
    await t.wait("отказ записан результатом", async () => ((got = (await s.records()).filter((r) => r.kind === "tool").at(-1)), got?.error && /не сюда/.test(got.text + (got.why ?? ""))), () => JSON.stringify(got)?.slice(0, 300));
    await s.idle();
    await mode("all");
  });
  await talk("откат к сообщению: оно и всё после него ушло, текст — в поле ввода", async () => {
    const one = turn(say("keep" + t.tag)), two = turn(say("drop" + t.tag));
    for (const text of [one, two]) (await write(text), await s.after(last(text)));
    const own = words.filter({ hasText: "drop" + t.tag });
    await t.wait("второе слово взято", async () => (await own.count()) === 1 && !!(await own.getByRole("button", { name: "Откатить сюда" }).count()));
    await own.hover();
    await own.getByRole("button", { name: "Откатить сюда" }).click();
    await gone("второе слово ушло", own);
    await t.wait("первое на месте", () => words.filter({ hasText: "keep" + t.tag }).isVisible());
    await t.wait("текст в поле", async () => (await box.inputValue()).includes("drop" + t.tag));
    if ((await s.records()).some((r) => r.kind === "in" && r.text.includes("drop" + t.tag))) throw new Failed("у машины слово осталось");
    await shot("rewound");
  });
  await talk("форк от сообщения: новая сессия с разговором до него, слово — в поле ввода; исходная цела", async () => {
    await s.idle();
    await box.fill("");
    const text = turn(say("fork" + t.tag));
    await write(text);
    await s.after(last(text));
    const own = words.filter({ hasText: "fork" + t.tag }), before = (await s.records()).length;
    await t.wait("слово взято", async () => !!(await own.getByRole("button", { name: "Форк отсюда" }).count()));
    await own.hover();
    await own.getByRole("button", { name: "Форк отсюда" }).click();
    await t.wait("разговор новой сессии", () => page.url().includes("/session/") && !page.url().includes(encodeURIComponent(s.callsign)));
    const cs = decodeURIComponent(/session\/([^?]+)/.exec(page.url())[1]), kid = t.own(cs);
    await kid.idle();
    await t.wait("прежний разговор в ленте копии", () => words.filter({ hasText: "keep" + t.tag }).isVisible());
    if (await own.count()) throw new Failed("в копии осталось слово, от которого форк");
    await t.wait("слово в поле ввода", async () => (await box.inputValue()).includes("fork" + t.tag));
    await box.press("Enter");
    await kid.after(last(text));
    await t.wait("ответ копии", () => turns.last().locator(":scope > .prose").filter({ hasText: "fork" + t.tag }).isVisible());
    if ((await s.records()).length !== before) throw new Failed("исходная сессия тронута");
    await shot("fork");
    return cs;
  });
  await talk("перезагрузка: лента та же — из истории флота", async () => {
    await open(s.callsign);
    const seen = async () => (await page.locator(".page > *").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").slice(0, 80));
    let was, now;
    await t.wait("лента показана", async () => (was = await seen()).length > 3);
    await s.history((await s.records()).at(-1).seq);
    await page.reload();
    await t.wait("та же лента", async () => ((now = await seen()), now.length === was.length), () => `было ${was.length}, стало ${now?.length}`);
    return `строк ${was.length}`;
  });

  /* ===== Обрыв ===== */
  await cut("службы перезапущены посреди хода: «Нет связи», затем лента сама — без дыр и повторов", async () => {
    await open(s.callsign);
    // ход идёт на машине и без служб: его середина и конец приходятся на обрыв, кадров о них страница не получает
    await s.idle();
    await write(turn(tool("Bash", { command: "sleep 6", description: "Пока связь есть" }), tool("Bash", { command: "echo два", description: "Во время обрыва" }), say("cut" + t.tag)));
    await t.wait("первый шаг на странице", () => page.locator(".steps li").filter({ hasText: "Пока связь есть" }).isVisible());
    await stay();
    const t0 = Date.now(), at = [];
    const lap = (what) => at.push(`${what} ${((Date.now() - t0) / 1000).toFixed(0)} с`);
    execSync(process.env.SB2_CUT + " stop", { stdio: "inherit" });
    await t.wait("слова об обрыве", () => page.getByText("Нет связи").first().isVisible());
    lap("«Нет связи»");
    await shot("offline");
    execSync("sleep 9");
    execSync(process.env.SB2_CUT + " start", { stdio: "inherit" });
    lap("службы подняты");
    await gone("слова об обрыве ушли", page.locator(".offline"));
    lap("картина вернулась");
    await t.wait("ответ хода в ленте", () => turns.last().locator(":scope > .prose").filter({ hasText: "cut" + t.tag }).isVisible());
    lap("лента вернулась");
    if ((await page.locator(".prose").filter({ hasText: "cut" + t.tag }).count()) !== 1) throw new Failed("ответ в ленте не один");
    await turns.last().locator(".work").click();
    const steps = (await page.locator(".steps li .what").allInnerTexts()).length;
    if (steps !== 2) throw new Failed(`шагов хода ${steps}, ждали 2`);
    await stayed();
    await shot("back");
    return at.join(" · ");
  });

  /* ===== Доска ===== */
  await board("доска проекта-мастерской и строка в тикет", async () => {
    await t.must("workshop.apply", { project: PROJECT });
    const id = (await t.must("board.do", { do: "post", project: PROJECT, board: BOARD, title: `Проверка второй страницы ${t.tag}`, gist: "суть", ready: "готово" })).id;
    t.defer(`тикет ${id}`, async (f) => { const r = await f("board.do", { do: "close", ticket: id, outcome: "false", line: "проверка кончилась" }); return r.ok || r.error === "closed" ? undefined : r; });
    await page.goto(`${t.base}/#/room/${PROJECT}`);
    await page.reload();
    const row = page.locator(".piles .ticket").filter({ hasText: t.tag });
    await t.wait("тикет на доске", () => row.isVisible());
    await shot("board");
    await row.click();
    await t.wait("страница тикета", () => page.locator(".ready").isVisible());
    await page.getByLabel("Ответить").fill("строка " + t.tag);
    await button("Ответить").click();
    await t.wait("строка на странице", () => page.locator(".lines li").filter({ hasText: "строка " + t.tag }).isVisible());
    const got = (await t.must("board.get", { ticket: id })).ticket;
    if (!got.lines.some((l) => l.text === "строка " + t.tag)) throw new Failed("в тикете строки нет");
    await shot("ticket");
    await button("Снять").click();
    await t.wait("тикет закрыт", async () => (await t.must("board.get", { ticket: id })).ticket.outcome === "dropped");
    await gone("полей закрытого тикета нет", page.locator(".composer"));
    return got.lines.find((l) => l.text === "строка " + t.tag).by;
  });
}, { base: process.env.SB2_WEB2 });

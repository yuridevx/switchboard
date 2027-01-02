// Живая проверка «Верфь»: node tools/fleet/live-yard.mjs [флот] [устройство] [машина]
// Поток между четырьмя частями: определение в git, службы (проход от часов), машина (открыла работника с задачей, конец хода, уборка) и страница. Проект начинает на мастерской и
// переезжает: свободный тикет становится делом, его берёт пришедший работник, сдаёт и уходит; потом красное число само становится делом, работник чинит, проверка и свежий снимок
// отвечают «да»; ждущую ответа дольше тишины Верфь останавливает, а ответ её поднимает. Сроки у пробы — секунды: те же, что в бою часы. Работник исполняет сценарий: он лежит в части тикета для машин и в строке «готово» цели.
// Проект у проверки свой: его запись и папка уходят с ней.
import { check, Failed, TOOLS } from "./harness.mjs";
import { commit } from "./memory-repo.mjs";
import { say, turn as script } from "./turn.mjs";

await check(async (t) => {
  const P = `yard-${t.tag}`, lead = `yard-lead-${t.tag}`, cs = `${lead}@${t.machine}`, at = `@${t.machine}`;
  const [repo] = (await t.must("repos.get")).repos, home = await t.tmp(), cwd = `${home}/${lead}`, file = (name) => `${home}/${name}`;
  const seat = { key: process.env.SB2_KEY, model: process.env.SB2_MODEL }, done = (line) => TOOLS.fleet("yard_do", { do: "done", ticket: "{поручение}", line, links: [] });
  // число — сколько строк в файле бед; проверка — лежит ли файл починки
  const count = `node -e "console.log(require('fs').readFileSync('${file("bad")}','utf8').trim().split(/\\s+/).filter(Boolean).length)"`, fixed = `node -e "process.exit(require('fs').existsSync('${file("fixed")}')?0:1)"`;
  const mend = script(TOOLS.command(`node -e "require('fs').writeFileSync('${file("bad")}','');require('fs').writeFileSync('${file("fixed")}','да')"`), done("беды убраны"), say("готово"));
  const shop = { project: P, roles: { [lead]: { title: "Ведущая пробы", duties: "Ничего не делает: пробе нужна корневая сессия", boards: ["code"], at, cwd, ...seat } }, boards: { code: { title: "Код", about: "Куски пробы", owner: lead } } };
  const yard = {
    project: P, worker: { at, cwd: `${home}/work`, ...seat }, pace: { quiet: "4s", beat: "2s", early: "1m", watch: 0 }, places: [{ path: "probe", title: "Проба", about: "Место пробы" }],
    tags: [{ name: "bad", title: "Беды", place: "probe", ready: [{ text: `починка на месте\n${mend}\n`, ask: "check:fixed" }] }],
    checks: { fixed: { title: "починка на месте", at, run: fixed, for: "20s" } }, numbers: { bad: { title: "Бед в файле", goal: "= 0", every: "5s", tag: "bad", check: { at, run: count, for: "20s" } } },
  };
  t.defer(`проект ${P} и его папка`, async (go) => { const r = await go("project.remove", { project: P }); await go("session.remove", { to: `${P}-hands${at}` }); await go("session.remove", { to: cs }); await commit(t, repo, { [P]: null }, `уборка ${t.tag}`); return r; });
  const deed = async (ticket) => (await t.must("yard.get", { project: P, ticket })).case, all = async () => (await t.must("yard.get", { project: P, page: true })).page;
  /** Работник пришёл на дело, дело кончено — и его больше нет. ticket — номер дела или прежнего тикета; работник зовётся номером дела. */
  const over = async (ticket) => {
    const { id } = await deed(ticket), here = async () => (await t.must("fleet.list", { q: id })).sessions.some((s) => s.callsign === `${id}@${t.machine}`);
    let seen;
    await t.wait(`работник ${id} пришёл`, here);
    await t.wait(`дело ${id} кончено`, async () => (seen = await deed(id)).state === "over", () => `${seen.state} · ${seen.step} · ${JSON.stringify(seen.tasks).slice(0, 200)}`);
    if (seen.end !== "done") throw new Failed(`дело кончилось не «сделано»: ${JSON.stringify(seen).slice(0, 400)}`);
    await t.wait(`работник ${id} ушёл`, async () => !(await here()));
    return seen;
  };

  let free;
  await t.step("мастерская; план переезда ничего не пишет; переехал — тикет стал делом, доска отказывает с его новым номером", async () => {
    await t.node(t.machine, `fs.mkdirSync(${JSON.stringify(cwd)}, { recursive: true }); fs.writeFileSync(${JSON.stringify(file("bad"))}, "одна\\nдве\\n");`);
    await commit(t, repo, { [`${P}/workshop.json`]: JSON.stringify(shop, null, 2), [`${P}/yard.json`]: JSON.stringify(yard, null, 2) }, `проба Верфи ${t.tag}`);
    await t.must("project.set", { project: P, name: `Проба Верфи ${t.tag}`, members: [], repo: `${repo}/${P}` });
    await t.must("keys.route", { project: P, all: true });
    await t.must("workshop.apply", { project: P });
    free = (await t.must("board.do", { do: "post", project: P, board: "code", title: `Кусок пробы ${t.tag}`, gist: "Его возьмёт пришедший работник.", machine: script(done("кусок сделан"), say("готово")) })).id;
    const { plan } = await t.must("yard.apply", { project: P, boards: { code: "project" } });
    if (plan?.cases !== 1 || (await t.must("board.get", { project: P, ticket: free })).ticket.state !== "free") throw new Failed(`план не тот или тронул доску: ${JSON.stringify(plan)}`);
    const { moved } = await t.must("yard.apply", { project: P, boards: { code: "project" }, move: true }), no = await t.call("board.do", { do: "take", project: P, ticket: free });
    const { id, was } = await deed(free);
    if (was !== free || no.ok || no.error !== "other_model" || !no.why.includes(id)) throw new Failed(`переезд не тот: ${JSON.stringify({ moved, id, was, no })}`);
    return `${free} → ${id}`;
  });

  await t.step("дело берёт пришедший работник: прежний номер у дела, сдал — готово, и его сессии больше нет", async () => {
    const { id, tasks } = await over(free);
    if (!tasks.some((x) => x.kind === "do" && x.line === "кусок сделан")) throw new Failed(`сдача не та: ${JSON.stringify(tasks)}`);
    return id;
  });

  await t.step("красное число само стало делом: работник починил, проверка и свежий снимок сказали «да»; второго дела о нём нет", async () => {
    let page;
    const { id } = await t.wait("дело о числе", async () => (page = await all()).cases.find((c) => c.tag === "bad"), () => JSON.stringify(page?.goals.map((g) => [g.tag, g.state])));
    const { ready } = await over(id);
    if (ready.some((r) => r.word !== "yes")) throw new Failed(`не все строки — «да»: ${JSON.stringify(ready.map((r) => [r.ask, r.word, r.note]))}`);
    page = await all();
    const cell = page.cells.find((c) => c.number === "bad"), open = page.cases.filter((c) => c.tag === "bad").length;
    if (cell?.value !== 0 || cell.out || open !== 1) throw new Failed(`число или счёт дел не те: ${JSON.stringify({ cell, open })}`);
    return `${id} · ${ready.map((r) => r.ask).join(", ")}`;
  });

  await t.step("ждёт ответа дольше тишины — Верфь её остановила; ответ человека её поднял и дошёл, и дело она сдала", async () => {
    const title = `Вопрос пробы ${t.tag}`, ask = TOOLS.fleet("yard_do", { do: "task", to: "human", title, in: "1h", or: "не делаю" });
    const { id } = await t.must("yard.do", { project: P, do: "case", title: `Дело с вопросом ${t.tag}`, machine: script(ask, say("жду")) });
    let row;
    await t.wait(`работница ${id} остановлена`, async () => (row = (await t.must("fleet.list", { q: id, full: true })).sessions.find((s) => s.callsign === `${id}@${t.machine}`))?.state === "stopped", () => JSON.stringify(row ?? "ещё не пришла").slice(0, 200));
    const question = (await all()).asks.find((a) => a.title === title);
    // руки верхней цели держит папка под корневой: процесса у неё нет
    const [hands] = (await t.must("fleet.list", { q: `${P}-hands`, full: true })).sessions;
    if (!hands?.fresh || hands.state !== "stopped" || row.spec.under !== hands.serial || !row.spec.title.startsWith("работник: Дело с вопросом")) throw new Failed(`работница не в папке или имя не то: ${JSON.stringify({ hands: hands && { state: hands.state, fresh: hands.fresh, serial: hands.serial }, spec: row.spec })}`);
    if (row.halt?.by !== ".yard" || !question) throw new Failed(`остановила не Верфь или вопроса нет: ${JSON.stringify({ halt: row.halt, question })}`);
    await t.must("yard.do", { project: P, do: "done", ticket: question.id, question: question.question, line: "делай", machine: script(TOOLS.fleet("yard_do", { do: "done", ticket: id, line: "ответ получен", links: [] }), say("готово")) });
    const { tasks } = await over(id);
    if (!tasks.some((x) => x.line === "ответ получен")) throw new Failed(`сдача не та: ${JSON.stringify(tasks)}`);
    return id;
  });

  await t.step("страница: цели проекта; законченное дело открывается по адресу", async () => {
    const page = await t.page({ width: 1280, height: 800 });
    await page.goto(`${t.base}/#/workshop/${P}`);
    // главного числа у цели нет: она свёрнута строкой «Без числа», а законченное за сутки стоит под целями
    await t.wait("цель и дело на экране", async () => (await page.locator(".gl-fold", { hasText: "Беды" }).isVisible()) && page.getByText(`Кусок пробы ${t.tag}`).isVisible());
    await page.goto(`${t.base}/#/workshop/${P}?d=${(await deed(free)).id}`);
    await t.wait("дело открыто", () => page.locator(".gl-more", { hasText: "кусок сделан" }).isVisible());
  });
});

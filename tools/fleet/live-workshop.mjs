// Живая проверка «мастерская: тикет на доске»: node tools/fleet/live-workshop.mjs [флот] [устройство] [машина]
// Поток между частями. Человек кладёт тикет на доску проекта-мастерской; две сессии проекта берут его инструментом флота: первая
// становится держателем, второй — отказ словом с её именем. Действие с тикетом служба пишет строкой в историю флота: событие «взял»
// с номером тикета, доской и держателем читается оттуда — этот шаг идёт, когда у места есть ClickHouse.
// Сессия проекта вне ролей держит тикет, который ждёт другой: тот закрывают — служба будит её строкой её тикета; побудка читается записью
// её разговора, а не словами модели.
// Стук роли будит её работника — сессию, которую открыло применение определения: свободному побудка приходит новым ходом, занятому —
// после его хода, ход она не прерывает.
// Пауза мастерской: стук роли принят, но работника не будит — его следующий ход кончается без записи побудки; снятие паузы говорит
// накопленное побудкой вида wake.
// Запись документа проекта будит роль, назвавшую это событие в будильниках (wake.work): тикета нет, побудка — запись её разговора.
// Панель работы называет держателя и его тикет. Сессию держателя убирают — тикет снова свободен, в хронологии строка службы «держатель ушёл»:
// мастерская узнаёт об этом из картины флота при чтении, срока нет.
// Сессия вне ролей с делом убирает себя сама — отказ называет дело; отдала его со строкой — уходит после хода, дело свободно.
// Определение мастерской — в репозитории кусочков коробки; папку проекта в нём называет запись проекта.
import { BOARD, KIND, PROJECT, ROLE } from "../box/workshop.mjs";
import { answerOf, check, Failed } from "./harness.mjs";
import { mark, say, tool, turn as script } from "./turn.mjs";

await check(async (t) => {
  const { tag } = t;
  const since = Date.now();
  let id, first, second, worker, own;

  await t.step("определение мастерской применено; человек кладёт тикет на доску — он свободен", async () => {
    await t.must("workshop.apply", { project: PROJECT });
    id = (await t.must("board.do", { do: "post", project: PROJECT, board: BOARD, title: `Проверка мастерской ${tag}` })).id;
    t.defer(`тикет ${id}`, async (go) => {
      const r = await go("board.do", { do: "close", ticket: id, outcome: "false", line: "проверка кончилась" });
      return r.ok || r.error === "closed" ? undefined : r;
    });
    const row = (await t.must("board.get", { project: PROJECT, board: BOARD })).boards[0].tickets.find((x) => x.id === id);
    if (row?.state !== "free") throw new Failed(`тикета нет на доске свободным: ${JSON.stringify(row)}`);
    return `${id} на доске ${BOARD}`;
  });

  await t.step("две сессии берут один тикет: первая — держатель, второй — отказ с её именем", async () => {
    [first, second] = await Promise.all([t.session({ name: "shop-a", project: PROJECT }), t.session({ name: "shop-b", project: PROJECT })]);
    const take = tool("mcp__fleet__board_do", { do: "take", ticket: id });
    const took = answerOf((await first.turn(script(take, say("взято")))).records, "board_do");
    if (took.refused) throw new Failed(`первая сессия тикет не взяла: ${took.text.slice(0, 300)}`);
    const refused = await second.refusal(take);
    if (!refused.includes("taken") || !refused.includes(first.callsign)) throw new Failed(`отказ второй сессии не называет держателя ${first.callsign}: ${refused.slice(0, 300)}`);
    const got = (await t.must("board.get", { ticket: id })).ticket;
    if (got.state !== "taken" || got.holder !== first.callsign) throw new Failed(`держатель не первая сессия: ${JSON.stringify({ state: got.state, holder: got.holder })}`);
    const row = (await t.must("panel.get", { project: PROJECT })).workers.find((x) => x.callsign === first.callsign);
    if (!row?.state || !row.tickets.some((x) => x.id === id)) throw new Failed(`панель не называет держателя ${first.callsign} с тикетом ${id}: ${JSON.stringify(row)}`);
    return `держит ${first.callsign} · отказ taken у ${second.callsign} · на панели — с тикетом`;
  });

  await t.step("сессия вне ролей держит тикет, который ждёт другой; тот закрыли — в её разговоре запись побудки со строкой об исходе", async () => {
    const post = async (title) => {
      const n = (await t.must("board.do", { do: "post", project: PROJECT, board: BOARD, title })).id;
      t.defer(`тикет ${n}`, async (go) => {
        const r = await go("board.do", { do: "close", ticket: n, outcome: "false", line: "проверка кончилась" });
        return r.ok || r.error === "closed" ? undefined : r;
      });
      return n;
    };
    const awaited = await post(`Кусок ${tag}`);
    own = await post(`Ждёт кусок ${tag}`);
    const took = answerOf((await second.turn(script(tool("mcp__fleet__board_do", { do: "take", ticket: own, links: [awaited] }), say("взято")))).records, "board_do");
    if (took.refused) throw new Failed(`сессия вне ролей тикет не взяла: ${took.text.slice(0, 300)}`);
    await t.must("board.do", { do: "close", ticket: awaited, outcome: "false", line: "кусок снят" });
    let seen = 0;
    const woke = await t.wait(`запись побудки в разговоре ${second.callsign}`, async () => {
      const all = await second.records();
      seen = all.length;
      return all.find((r) => r.kind === "in" && r.tag?.kind === "wake" && r.text.includes(awaited));
    }, () => `записей в разговоре: ${seen}`);
    if (!woke.text.includes(own)) throw new Failed(`побудка не называет тикет держателя ${own}: ${woke.text.slice(0, 300)}`);
    return `${second.callsign} вне ролей: ${own} ждал ${awaited} · побудка записью вида wake`;
  });

  await t.step("стук роли будит её свободного работника; занятого не прерывает: побудка приходит после его хода", async () => {
    const at = (await t.must("workshop.get", { project: PROJECT })).def.roles[ROLE].at;
    // работника открыло применение определения; файл ворот хода встаёт в свою папку проверки
    const dir = await t.tmp(at.slice(1));
    await t.node(at.slice(1), `fs.mkdirSync(${JSON.stringify(dir)}, { recursive: true })`);
    worker = t.own(`${ROLE}${at}`, dir);
    await worker.idle();
    const knock = async (word) => {
      const r = await t.must("role.knock", { project: PROJECT, role: ROLE, text: script(say(word)) });
      if (r.to !== worker.callsign) throw new Failed(`стук роли ${ROLE} ушёл не её работнику: ${JSON.stringify(r)}`);
    };
    const one = mark(`wake-a-${tag}`), two = mark(`wake-b-${tag}`);
    await knock(one);
    if (!(await worker.after(one)).has(one)) throw new Failed("свободный работник побудку не исполнил: метки в ответе нет");
    // работник занят: ход стоит на воротах, стук приходит посреди него
    const held = await worker.hold();
    // ход начала проверка — устройство человека: работник встал «с человеком», и стук роли ждал бы его слова. Человек «отпускает» его:
    // отметка снята — работник просто занят ходом
    await t.wait(`${worker.callsign} с человеком`, async () => !!(await worker.row())?.spec?.human);
    await t.must("session.update", { to: worker.callsign, patch: { human: null } });
    await knock(two);
    await held.release();
    if (!(await worker.after(two)).has(two)) throw new Failed("работник побудку после хода не исполнил: метки в ответе нет");
    const all = await worker.records();
    const woke = all.findLastIndex((r) => r.kind === "in" && r.text.includes(two)), start = all.findIndex((r) => r.kind === "in" && r.id === held.uuid);
    const end = all.findIndex((r, i) => i > start && r.kind === "end");
    if (all[woke]?.tag?.kind !== "wake") throw new Failed(`побудка пришла не тегом вида wake: ${JSON.stringify(all[woke]?.tag)}`);
    if (!(start >= 0 && end > start && woke > end)) throw new Failed(`побудка вклинилась в идущий ход: ход ${start}…${end}, побудка на месте ${woke}`);
    return `${worker.callsign}: свободный разбужен · занятому побудка после хода (ход ${start}…${end}, побудка ${woke})`;
  });

  await t.step("пауза мастерской: стук принят, побудки нет до конца следующего хода работника; снятие паузы говорит накопленное", async () => {
    t.defer("пауза мастерской", async (go) => {
      const r = await go("workshop.pause", { project: PROJECT, on: false });
      return r.ok ? undefined : r;
    });
    await t.must("workshop.pause", { project: PROJECT, on: true });
    if (!(await t.must("workshop.get", { project: PROJECT })).paused) throw new Failed("чтение определения паузу не называет");
    const word = mark(`wake-p-${tag}`), own = mark(`turn-p-${tag}`);
    await t.must("role.knock", { project: PROJECT, role: ROLE, text: script(say(word)) });
    // сигнал «побудки не было» — ход самого работника после стука: он кончился, а записи со словом стука в разговоре нет
    await worker.turn(script(say(own)));
    if ((await worker.records()).some((r) => r.kind === "in" && r.text.includes(word))) throw new Failed("стук на паузе дошёл до работника");
    // ход начала проверка — работник встал «с человеком»: отметку снимаем, как человек словами «дальше сама»
    await t.must("session.update", { to: worker.callsign, patch: { human: null } });
    await t.must("workshop.pause", { project: PROJECT, on: false });
    if (!(await worker.after(word)).has(word)) throw new Failed("после снятия паузы работник накопленный стук не исполнил");
    const woke = (await worker.records()).findLast((r) => r.kind === "in" && r.text.includes(word));
    if (woke?.tag?.kind !== "wake") throw new Failed(`накопленное пришло не тегом вида wake: ${JSON.stringify(woke?.tag)}`);
    return `${worker.callsign}: на паузе стук ждал · после снятия пришёл побудкой вида wake`;
  });

  await t.step("сессия вне роли кладёт документ — работнику роли, назвавшей запись документа в будильниках, приходит побудка вида wake; тикетов на доске не прибавилось", async () => {
    const doc = `note-${tag}`, file = `docs/${doc}.html`;
    const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Заметка ${tag}</title><meta name="description" content="Заметка проверки мастерской"><meta name="doc-place" content=""><meta name="doc-kind" content="${KIND}"></head><body><main><p>Заметка ${tag}.</p></main></body></html>`;
    t.defer(`документ ${doc}`, async (go) => {
      const r = await go("doc.remove", { project: PROJECT, doc });
      return r.ok || r.error === "no_doc" ? undefined : r;
    });
    const open = async () => (await t.must("board.get", { project: PROJECT, board: BOARD })).boards[0].tickets.length;
    const before = await open();
    await t.node(second.machine, `fs.mkdirSync(${JSON.stringify(`${second.cwd}/docs`)}, { recursive: true });fs.writeFileSync(${JSON.stringify(`${second.cwd}/${file}`)}, ${JSON.stringify(html)})`);
    const put = answerOf((await second.turn(script(tool("mcp__fleet__doc_put", { to: second.callsign, path: file, why: "первая версия" }), say("положено")))).records, "doc_put");
    if (put.refused) throw new Failed(`документ не положен: ${put.text.slice(0, 300)}`);
    let seen = 0;
    const woke = await t.wait(`запись побудки о документе в разговоре ${worker.callsign}`, async () => {
      const all = await worker.records();
      seen = all.length;
      return all.find((r) => r.kind === "in" && r.tag?.kind === "wake" && r.text.includes(`Документ ${doc}`));
    }, () => `записей в разговоре: ${seen}`);
    if (!woke.text.includes(second.callsign)) throw new Failed(`побудка не называет автора ${second.callsign}: ${woke.text.slice(0, 300)}`);
    const after = await open();
    if (after !== before) throw new Failed(`запись документа изменила доску: тикетов было ${before}, стало ${after}`);
    return `${doc} от ${second.callsign} · побудка ${worker.callsign} записью вида wake · тикетов на доске ${after}`;
  });

  await t.step("сессию держателя убрали — тикет снова свободен, в хронологии строка службы «держатель ушёл»; на панели её строки нет", async () => {
    await t.must("session.remove", { to: first.callsign });
    await t.wait(`сессия ${first.callsign} убрана`, async () => !(await first.row()));
    const got = (await t.must("board.get", { ticket: id })).ticket;
    if (got.state !== "free" || got.holder) throw new Failed(`тикет ушедшего держателя не свободен: ${JSON.stringify({ state: got.state, holder: got.holder })}`);
    const line = got.lines.filter((l) => l.sys && l.text.startsWith("держатель ушёл"));
    if (line.length !== 1) throw new Failed(`строк «держатель ушёл» в хронологии — ${line.length}: ${JSON.stringify(got.lines.map((l) => l.text))}`);
    const seen = (await t.must("panel.get", { project: PROJECT })).workers.filter((x) => x.callsign === first.callsign || x.tickets.some((y) => y.id === id));
    if (seen.length) throw new Failed(`панель ещё показывает ушедшую сессию или её тикет: ${JSON.stringify(seen)}`);
    return `${id} свободен · «${line[0].text}»`;
  });

  await t.step("сессия вне ролей убирает себя: с человеком — отказ; отметка снята, но держит дело — отказ называет его; отдала со строкой — ушла после хода, дело свободно", async () => {
    const leave = tool("mcp__fleet__session_remove", { to: second.callsign, after_turn: true });
    // ход начал человек — сессия с ним: себя она не убирает, пока не снимет отметку по его слову
    const held = await second.refusal(leave);
    if (!held.includes("работает человек")) throw new Failed(`отказ не называет человека: ${held.slice(0, 300)}`);
    const free = tool("mcp__fleet__session_update", { to: second.callsign, patch: { human: null } });
    const kept = answerOf((await second.turn(script(free, leave, say("отказано")))).records, "session_remove");
    if (!kept.refused || !kept.text.includes("за тобой") || !kept.text.includes(own)) throw new Failed(`отказ не называет дело ${own}: ${kept.text.slice(0, 300)}`);
    if (!(await second.row())) throw new Failed(`сессия ${second.callsign} убрана вопреки отказу`);
    const line = `сдаю ${tag}`;
    // конца хода проверка не ждёт: после него сессии уже нет
    await second.send(script(free, tool("mcp__fleet__board_do", { do: "give", ticket: own, line }), leave, say("ухожу")));
    await t.wait(`сессия ${second.callsign} убрана`, async () => !(await second.row()));
    const got = (await t.must("board.get", { ticket: own })).ticket;
    if (got.state !== "free" || got.holder) throw new Failed(`отданное дело не свободно: ${JSON.stringify({ state: got.state, holder: got.holder })}`);
    if (!got.lines.some((l) => l.text.includes(line))) throw new Failed(`строки сессии в хронологии нет: ${JSON.stringify(got.lines.map((l) => l.text))}`);
    return `отказ «с человеком» · отказ с делом ${own} · отдала и ушла · дело свободно`;
  });

  if (!t.lacks("clickhouse")) await t.step("событие «взял» стоит в истории флота: номер тикета, проект, доска и держатель", async () => {
    let seen = 0;
    const line = await t.wait("строка «взял» в истории флота", async () => {
      const { lines } = await t.must("log.query", { msg: "ticket", session: first.callsign, since });
      seen = lines.length;
      return lines.find((l) => l.kind === "take" && l.data?.ticket === id);
    }, () => `строк о тикетах у ${first.callsign}: ${seen}`);
    if (line.data.project !== PROJECT || line.data.board !== BOARD || !line.data.holder) throw new Failed(`строка «взял» без проекта, доски или держателя: ${JSON.stringify(line.data)}`);
    return `${id}: взял · доска ${line.data.board} · держатель ${line.data.holder}`;
  });
});

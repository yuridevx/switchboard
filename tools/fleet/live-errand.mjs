// Живая проверка поручений: node tools/fleet/live-errand.mjs [флот] [устройство] [машина]
// Поручение — тикет, который одна сессия даёт другой и сама принимает (договор «Поручение»). Проверка сверяет факты: у кого тикет, что в его
// хронологии, каким видом пришёл ввод, — а не слова модели: настоящая модель их пересказывает. Харнес — SB2_HARNESS, ключ и модель — SB2_KEY и SB2_MODEL.
// Части (SB2_PART): child — дочь с задачей: ответ, второй круг, ожидание фоновой работы, отказ; three — три дочери разом;
// gone — кто ушёл: дочь упала, поручившей нет; pass — десятая передача (только в коробке: на настоящих моделях это двадцать пустых ходов).
import { PROJECT } from "../box/docs.mjs";
import { answerOf, check, Failed, TOOLS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

const do_ = (fields) => TOOLS.fleet("board_do", fields);
/** Доска проекта проверок — человека: свободный тикет сессия кладёт на неё со сроком. */
const ASKED = { in: "1h", or: "сниму сама" };
/** Вернуть поручение, которым пришла просьба. */
const back = (line, more = {}) => do_({ do: "give", ticket: "{поручение}", line, ...more });

await check(async (t) => {
  const { tag } = t, child = t.only("child"), three = t.only("three"), gone = t.only("gone"), pass = t.only("pass");
  const ticketOf = async (id) => (await t.must("board.get", { ticket: id })).ticket;
  /** Тикет, для которого fits верно; что видели последним — в причине отказа. */
  const ticket = (id, what, fits) => {
    let seen = "";
    return t.wait(`${id}: ${what}`, async () => {
      const x = await ticketOf(id);
      seen = `${x.state} у ${x.holder ?? "никого"}, последняя строка «${x.lines.at(-1)?.text}»`;
      return fits(x) && x;
    }, () => seen);
  };
  const said = (x, line) => x.lines.some((l) => l.text.includes(line));
  /** Поручение id пришло сессии вводом этого вида n раз. */
  const came = (s, id, kind, n = 1) => t.wait(`${id} у ${s.callsign} видом ${kind}, раз: ${n}`, async () => (await s.records()).filter((r) => r.kind === "in" && r.tag?.ticket === id && r.tag.kind === kind).length >= n);
  /** Ответы инструмента tool в ходе; отказ — красный. */
  const answers = (records, tool, n = 1) => {
    const got = [];
    for (let k = 0; k < n; k++) got.push(answerOf(records, tool, (i) => !got.some((g) => JSON.stringify(g.call.input) === JSON.stringify(i))));
    for (const g of got) if (g.refused) throw new Failed(`${tool}: ${g.text.slice(0, 300)}`);
    return got.map((g) => JSON.parse(g.text));
  };
  const lead = (name) => t.session({ name, project: PROJECT });
  /** Просьба сессии to — сообщением сессии from. Ход самой проверки — слово человека: сессия с человеком поручений не берёт, и ход ей не возвращают. */
  const ask = (from, to, step) => from.turn(script(TOOLS.fleet("message", { to: to.callsign, text: script(step, say("сделала")) }), say("попросила")));
  /** Открыть дочь с задачей — как это делает сама сессия: ответ называет номер поручения. Заголовок назван: без него им стала бы первая строка
   *  сценария, и ответ дочери выглядел бы у поручившей новой просьбой. */
  const opening = async (parent, name, task) => {
    const { key, model } = (await parent.row()).spec;
    return TOOLS.fleet("session_open", { to: `@${t.machine}`, spec: { name: `${name}-${tag}`, title: `Проба поручения ${name}`, cwd: `${parent.cwd}/${name}`, key, model }, mkdir: true, prompt: task });
  };
  const daughter = async (parent, name, task) => {
    const { records } = await parent.turn(script(await opening(parent, name, task), say("открыта")));
    const [r] = answers(records, "session_open");
    const kid = t.own(r.callsign, `${parent.cwd}/${name}`);
    if (!r.ticket) throw new Failed(`session_open не назвал поручения: ${JSON.stringify(r)}`);
    return { kid, id: r.ticket };
  };
  const close = async (s, ...ids) => {
    const { records } = await s.turn(script(...ids.map((ticket) => do_({ do: "close", ticket, outcome: "done", line: `accepted-${tag}` })), say("принято")));
    answers(records, "board_do", ids.length);
    for (const id of ids) await ticket(id, "закрыт поручившей", (x) => x.state === "closed" && x.outcome === "done");
  };

  /* ===== дочь ===== */
  let parent, kid, id;
  await child("дочь получила задачу поручением, вернула с ответом — ответ пришёл поручившей", async () => {
    parent = await lead("er-lead");
    ({ kid, id } = await daughter(parent, "er-kid", script(back(`answer-${tag}`, { machine: `notes-${tag}` }), say("вернула"))));
    await came(kid, id, "task");
    await ticket(id, "вернулось поручившей", (x) => x.holder === parent.callsign && x.passes >= 2 && said(x, `answer-${tag}`));
    await came(parent, id, "result");
    return `${id}: ${kid.callsign} → ${parent.callsign}`;
  });

  await child("не готово — назад той же дочери; она вернула снова, поручившая закрыла", async () => {
    // тикет приходит целиком: просьба в нём та же, и дочь исполняет её снова
    const { records } = await parent.turn(script(do_({ do: "give", ticket: id, to: kid.callsign, line: `redo-${tag}` }), say("вернула на доработку")));
    answers(records, "board_do");
    await came(kid, id, "task", 2);
    await ticket(id, "вернулось второй раз", (x) => x.holder === parent.callsign && x.passes >= 4 && said(x, `redo-${tag}`));
    await came(parent, id, "result", 2);
    await close(parent, id);
    const { fact = "факта нет", lines } = await ticketOf(id);
    if (!fact.includes(`принял поручивший ${parent.callsign}`) || !fact.includes(`accepted-${tag}`)) throw new Failed(`закрыт не словом поручившей: ${fact}`);
    return `строк ${lines.length} · ${fact}`;
  });

  await child("дочь ждёт фоновой работы: назвала срок — ход кончен, поручение у неё; работа кончилась, разбудили раньше часа — вернула", async () => {
    // команда стоит на воротах: ход кончается, пока она идёт. У харнеса без фоновых команд дочь просто ждёт
    const g = t.gate(t.machine, `${parent.cwd}/er-wait`), bg = TOOLS.background ? [TOOLS.background(g.command())] : [];
    const next = await daughter(parent, "er-wait", script(...bg, do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну как есть" }), say("жду")));
    await ticket(next.id, "срок назван", (x) => x.holder === next.kid.callsign && !!x.term);
    await next.kid.idle();
    if (bg.length) await g.open();
    await ask(parent, next.kid, do_({ do: "give", ticket: next.id, line: `waited-${tag}` }));
    await ticket(next.id, "вернулось до срока", (x) => x.holder === parent.callsign && !x.term && said(x, `waited-${tag}`));
    await close(parent, next.id);
    return `${next.id}: час не настал${bg.length ? ", фоновая команда кончилась" : ""}`;
  });

  // чьё: договор, раздел «Дочь» — задачу дала сессия: человека дочь не зовёт, вопрос возвращается словами. Что инструмент ответил модели, дословно
  // называет только двойник: итог вопроса Antigravity в запись разговора не кладёт. У настоящей модели сверяется, что вопрос вернулся
  if (TOOLS.question) await child("вопрос дочери: на встроенный модель получила отказ, который называет, кого и как спросить; вопрос вернулся поручением", async () => {
    const next = await daughter(parent, "er-ask", script(TOOLS.question("Какой цвет", ["синий", "белый"]), back(`question-${tag}`), say("{итог 1}")));
    await ticket(next.id, "вернулось с вопросом", (x) => x.holder === parent.callsign && said(x, `question-${tag}`));
    const end = await t.wait("дочь кончила ход", async () => (await next.kid.records()).findLast((r) => r.kind === "end"));
    if (t.lacks("mind") && !String(end.text).includes(`спроси ${parent.callsign} сам`)) throw new Failed(`модель слов отказа не получила: «${String(end.text).slice(0, 300)}»`);
    await close(parent, next.id);
    return t.lacks("mind") ? String(end.text).slice(0, 160) : "вопрос вернулся";
  });

  await child("дочь отказалась — слова у поручившей; та отдала на доску — обычный свободный тикет", async () => {
    const next = await daughter(parent, "er-no", script(back(`refused-${tag}`), say("отказалась")));
    await ticket(next.id, "вернулось с отказом", (x) => x.holder === parent.callsign && said(x, `refused-${tag}`));
    const { records } = await parent.turn(script(do_({ do: "give", ticket: next.id, line: `board-${tag}`, ...ASKED }), say("отдала")));
    answers(records, "board_do");
    const x = await ticket(next.id, "свободен", (x) => x.state === "free");
    if (x.asker) throw new Failed(`на доске тикет ещё поручение: ${x.asker}`);
    await t.must("board.do", { do: "close", ticket: next.id, outcome: "dropped", line: "проба кончена" });
    return `${next.id}: свободен, поручения нет`;
  });

  /* ===== три дочери ===== */
  await three("три дочери одним ходом: три поручения, три ответа, закрыты одним ходом", async () => {
    parent = await lead("er-three");
    const names = ["er-a", "er-b", "er-c"], opens = await Promise.all(names.map((n) => opening(parent, n, script(back(`voice-${n}-${tag}`), say("вернула")))));
    const { records } = await parent.turn(script(...opens, say("открыты")));
    const got = answers(records, "session_open", 3), ids = got.map((r) => r.ticket);
    got.forEach((r, k) => t.own(r.callsign, `${parent.cwd}/${names[k]}`));
    if (new Set(ids).size !== 3 || ids.some((x) => !x)) throw new Failed(`поручений не три: ${ids}`);
    for (const x of ids) await ticket(x, "вернулось", (y) => y.holder === parent.callsign && said(y, tag)), await came(parent, x, "result");
    await parent.idle();
    await close(parent, ...ids);
    return ids.join(", ");
  });

  /* ===== кто ушёл ===== */
  await gone("дочь упала — поручение вернулось с причиной; остановлена и убрана — тоже", async () => {
    parent = await lead("er-gone");
    const seen = [];
    for (const [name, words, leave] of [
      // папки нет — процесс не встаёт: сессия упала, а не остановлена
      ["er-fall", "упала", async (k) => (await t.node(t.machine, `fs.rmSync(${JSON.stringify(k.cwd)}, { recursive: true, force: true })`), await t.call("session.call", { to: k.callsign, method: "restart" }))],
      ["er-stop", "остановлена", (k) => t.must("session.stop", { to: k.callsign })],
      ["er-away", "убрана", (k) => t.must("session.remove", { to: k.callsign })],
    ]) {
      const next = await daughter(parent, name, script(do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну как есть" }), say("жду")));
      await ticket(next.id, "срок назван", (x) => x.holder === next.kid.callsign && !!x.term);
      await next.kid.idle();
      await leave(next.kid);
      const x = await ticket(next.id, `вернулось: ${words}`, (x) => x.holder === parent.callsign && said(x, words));
      seen.push(x.lines.find((l) => l.text.includes(words)).text);
      await came(parent, next.id, "result");
      await parent.idle();
      await close(parent, next.id);
    }
    return seen.join(" ‖ ").slice(0, 300);
  });

  await gone("поручившей уже нет — у держателя обычный тикет; вернула — он на доске", async () => {
    const asker = await lead("er-asker"), holder = await lead("er-holder");
    const { records } = await asker.turn(script(do_({ do: "post", to: holder.callsign, title: `Поручившей нет ${tag}`, gist: "Проба", ready: "ответ на задачу", machine: script(do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну" }), say("жду")) }), say("поручено")));
    const [{ id: own }] = answers(records, "board_do");
    await ticket(own, "срок назван", (x) => x.holder === holder.callsign && !!x.term);
    await holder.idle();
    await t.must("session.remove", { to: asker.callsign });
    await ticket(own, "обычный тикет у держателя", (x) => x.holder === holder.callsign && !x.asker);
    const freed = await holder.turn(script(do_({ do: "give", ticket: own, line: `nobody-${tag}`, ...ASKED }), say("отдала")));
    answers(freed.records, "board_do");
    await ticket(own, "на доске", (x) => x.state === "free");
    await t.must("board.do", { do: "close", ticket: own, outcome: "dropped", line: "проба кончена" });
    return `${own}: на доске`;
  });

  /* ===== перекидывают ===== */
  if (t.lacks("mind")) await pass("десятая передача: предела нет, она прошла; держит последняя", async () => {
    const asker = await lead("er-ask"), a = await lead("er-one"), b = await lead("er-two");
    const wait = script(do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну" }), say("жду"));
    const { records } = await asker.turn(script(do_({ do: "post", to: a.callsign, title: `Перекидывают ${tag}`, gist: "Проба", ready: "ответ на задачу", machine: wait }), say("поручено")));
    const [{ id: own }] = answers(records, "board_do");
    for (let n = 2; n <= 10; n++) {
      const [from, to] = n % 2 ? [b, a] : [a, b];
      await ticket(own, `передача ${n - 1} взята`, (x) => x.holder === from.callsign && !!x.term);
      await from.idle();
      await ask(asker, from, do_({ do: "give", ticket: own, to: to.callsign, line: `pass-${n}`, machine: wait }));
    }
    const x = await ticket(own, "десятая у держателя", (x) => x.passes === 10 && x.holder === b.callsign && !!x.term);
    await t.must("board.do", { do: "close", ticket: own, outcome: "dropped", line: "проба кончена" });
    return `${own}: передач ${x.passes}`;
  });
});

// Живая проверка поручений: node tools/fleet/live-errand.mjs [флот] [устройство] [машина]
// Поручение — тикет, который одна сессия даёт другой и сама принимает (договор «Поручение»). Проверка сверяет факты: у кого тикет, что в его
// хронологии, каким видом пришёл ввод, — а не слова модели: настоящая модель их пересказывает. Харнес — SB2_HARNESS, ключ и модель — SB2_KEY и SB2_MODEL.
// Части (SB2_PART): child — дочь с задачей: ответ, второй круг, ожидание фоновой работы, отказ; three — три дочери разом;
// gone — кто ушёл: дочь упала, поручившей нет; bare — проект без мастерской; pass — десятая передача (только в коробке: на настоящих моделях это двадцать пустых ходов).
import { PROJECT } from "../box/docs.mjs";
import { answerOf, check, Failed, LIVE_PROJECT, TOOLS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

const do_ = (fields) => TOOLS.fleet("board_do", fields);
/** Доска проекта проверок — человека: свободный тикет сессия кладёт на неё со сроком. */
const ASKED = { in: "1h", or: "сниму сама" };
/** Вернуть поручение, которым пришла просьба. */
const back = (line, more = {}) => do_({ do: "give", ticket: "{поручение}", line, ...more });

await check(async (t) => {
  const { tag } = t, child = t.only("child"), three = t.only("three"), gone = t.only("gone"), bare = t.only("bare"), pass = t.only("pass");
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
  const lead = (name, project = PROJECT) => t.session({ name, project });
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
  /** Уронить сессию: папки нет — новый процесс не встаёт. Windows папку живого процесса убрать не даёт: скрипт машины убирает её, как только
   *  процесс вышел по просьбе о перезапуске. Успел встать раньше — просьба повторяется. */
  const fall = async (k) => {
    const rm = t.node(t.machine, `const dir = ${JSON.stringify(k.cwd)}; for (const end = Date.now() + 60_000; Date.now() < end && fs.existsSync(dir); ) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} await new Promise((r) => setTimeout(r, 5)); } process.stdout.write(String(fs.existsSync(dir)))`);
    const state = () => t.wait(`${k.callsign} поднялась или упала`, async () => { const x = (await t.must("fleet.list", { machine: t.machine, q: k.callsign })).sessions.find((y) => y.callsign === k.callsign); return (x?.state === "idle" || x?.state === "failed") && x.state; });
    for (let n = 0; n < 5 && (await state()) !== "failed"; n++) await t.call("session.call", { to: k.callsign, method: "restart" });
    if ((await rm) === "true") throw new Failed(`папка ${k.cwd} не убрана`);
    if ((await state()) !== "failed") throw new Failed(`${k.callsign} не упала: ${await state()}`);
  };
  /** Поручение вернулось поручившей со словами line. Настоящая модель вправе принять ответ сразу, не дожидаясь просьбы проверки. */
  const returned = (id, s, line) => ticket(id, `вернулось со словами «${line}»`, (x) => (x.holder === s.callsign || x.state === "closed") && said(x, line));
  /** Поручившая отдаёт вернувшееся поручение просьбой проверки. Настоящая модель вправе принять ответ сама — раньше просьбы или тем же временем:
   *  отдавать тогда нечего, ответ — «не проверено» с фактом приёмки, а случай держит коробка. Закрыт чем-то другим — красный. */
  const handOver = async (s, id, fields) => {
    const took = async () => {
      const { state, fact } = await ticketOf(id);
      return !t.lacks("mind") && state === "closed" && String(fact).startsWith(`принял поручивший ${s.callsign}`) && `не проверено: поручившая приняла ответ сама — «${fact.slice(0, 80)}»`;
    };
    await s.idle();
    const before = await took();
    if (before) return before;
    const { records } = await s.turn(script(do_({ do: "give", ticket: id, ...fields }), say("отдала")));
    try { answers(records, "board_do"); } catch (e) { const meanwhile = await took(); if (meanwhile) return meanwhile; throw e; }
  };
  /** Поручившая принимает поручения — те, что ещё не приняла сама. */
  const close = async (s, ...all) => {
    const open = await Promise.all(all.map(async (id) => ((await ticketOf(id)).state === "closed" ? [] : [id]))), ids = open.flat();
    if (!ids.length) return;
    const { records } = await s.turn(script(...ids.map((ticket) => do_({ do: "close", ticket, outcome: "done", line: `accepted-${tag}` })), say("принято")));
    // настоящая модель могла принять их сама тем же временем: тогда просьба получит отказ «закрыт», а судит всё равно тикет
    if (t.lacks("mind")) answers(records, "board_do", ids.length);
    for (const id of ids) await ticket(id, "закрыт поручившей", (x) => x.state === "closed" && x.outcome === "done");
  };

  /* ===== дочь ===== */
  let parent, kid, id;
  await child("дочь получила задачу поручением, вернула с ответом — ответ пришёл поручившей", async () => {
    parent = await lead("er-lead");
    ({ kid, id } = await daughter(parent, "er-kid", script(back(`answer-${tag}`, { machine: `notes-${tag}` }), say("вернула"))));
    await came(kid, id, "task");
    await returned(id, parent, `answer-${tag}`);
    await came(parent, id, "result");
    return `${id}: ${kid.callsign} → ${parent.callsign}`;
  });

  await child("не готово — назад той же дочери; она вернула снова, поручившая закрыла", async () => {
    // тикет приходит целиком: просьба в нём та же, и дочь исполняет её снова
    const taken = await handOver(parent, id, { to: kid.callsign, line: `redo-${tag}` });
    if (taken) return taken;
    await came(kid, id, "task", 2);
    await ticket(id, "вернулось второй раз", (x) => ((x.holder === parent.callsign && x.passes >= 4) || (!t.lacks("mind") && x.state === "closed")) && said(x, `redo-${tag}`));
    await came(parent, id, "result", 2);
    await close(parent, id);
    const { fact = "факта нет", lines } = await ticketOf(id);
    if (!fact.includes(`принял поручивший ${parent.callsign}`) || (t.lacks("mind") && !fact.includes(`accepted-${tag}`))) throw new Failed(`закрыт не словом поручившей: ${fact}`);
    return `строк ${lines.length} · ${fact}`;
  });

  await child("дочь ждёт фоновой работы: назвала срок — ход кончен, поручение у неё; работа кончилась, разбудили раньше часа — вернула", async () => {
    // команда стоит на воротах: ход кончается, пока она идёт. У харнеса без фоновых команд дочь просто ждёт
    const g = t.gate(t.machine, `${parent.cwd}/er-wait`), bg = TOOLS.background ? [TOOLS.background(g.command())] : [];
    const next = await daughter(parent, "er-wait", script(...bg, do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну как есть" }), say("жду")));
    // настоящая модель может вернуть поручение, не дожидаясь: это её поступок, а не свойство флота — случай держит коробка
    const early = (x) => !t.lacks("mind") && x.lines.some((l) => l.by === next.kid.callsign && l.text.startsWith("вернул ") && !l.text.includes(`waited-${tag}`));
    const skipped = async (x) => (await close(parent, next.id), `не проверено: модель вернула поручение сама — «${x.lines.at(-1).text.slice(0, 80)}»`);
    const named = await ticket(next.id, "срок назван", (x) => early(x) || (x.holder === next.kid.callsign && !!x.term));
    if (early(named)) return skipped(named);
    await next.kid.idle();
    if (bg.length) await g.open();
    await ask(parent, next.kid, do_({ do: "give", ticket: next.id, line: `waited-${tag}` }));
    const end = await ticket(next.id, "вернулось до срока", (x) => early(x) || ((x.holder === parent.callsign || x.state === "closed") && !x.term && said(x, `waited-${tag}`)));
    if (early(end)) return skipped(end);
    await close(parent, next.id);
    return `${next.id}: час не настал${bg.length ? ", фоновая команда кончилась" : ""}`;
  });

  // чьё: договор, раздел «Дочь» — задачу дала сессия: человека дочь не зовёт, вопрос возвращается словами. Что инструмент ответил модели, дословно
  // называет только двойник: итог вопроса Antigravity в запись разговора не кладёт. У настоящей модели сверяется, что вопрос вернулся
  if (TOOLS.question) await child("вопрос дочери: на встроенный модель получила отказ, который называет, кого и как спросить; вопрос вернулся поручением", async () => {
    const next = await daughter(parent, "er-ask", script(TOOLS.question("Какой цвет", ["синий", "белый"]), back(`question-${tag}`), say("{итог 1}")));
    await returned(next.id, parent, `question-${tag}`);
    const end = await t.wait("дочь кончила ход", async () => (await next.kid.records()).findLast((r) => r.kind === "end"));
    if (t.lacks("mind") && !String(end.text).includes(`спроси ${parent.callsign} сам`)) throw new Failed(`модель слов отказа не получила: «${String(end.text).slice(0, 300)}»`);
    await close(parent, next.id);
    return t.lacks("mind") ? String(end.text).slice(0, 160) : "вопрос вернулся";
  });

  await child("дочь отказалась — слова у поручившей; та отдала на доску — обычный свободный тикет", async () => {
    const next = await daughter(parent, "er-no", script(back(`refused-${tag}`), say("отказалась")));
    await returned(next.id, parent, `refused-${tag}`);
    const taken = await handOver(parent, next.id, { line: `board-${tag}`, ...ASKED });
    if (taken) return taken;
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
    // порядок ответов — не порядок имён: чья дочь, говорит её позывной
    const got = answers(records, "session_open", 3).map((r) => ({ ...r, name: names.find((n) => r.callsign.startsWith(`${n}-`)) })), ids = got.map((r) => r.ticket);
    for (const r of got) t.own(r.callsign, `${parent.cwd}/${r.name}`);
    if (new Set(ids).size !== 3 || ids.some((x) => !x)) throw new Failed(`поручений не три: ${ids}`);
    for (const r of got) await returned(r.ticket, parent, `voice-${r.name}-${tag}`), await came(parent, r.ticket, "result");
    await parent.idle();
    await close(parent, ...ids);
    return ids.join(", ");
  });

  /* ===== кто ушёл ===== */
  await gone("дочь упала — поручение вернулось с причиной; остановлена и убрана — тоже", async () => {
    parent = await lead("er-gone");
    const seen = [];
    for (const [name, words, leave] of [
      ["er-fall", "упала", fall],
      ["er-stop", "остановлена", (k) => t.must("session.stop", { to: k.callsign })],
      ["er-away", "убрана", (k) => t.must("session.remove", { to: k.callsign })],
    ]) {
      const next = await daughter(parent, name, script(do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну как есть" }), say("жду")));
      await ticket(next.id, "срок назван", (x) => x.holder === next.kid.callsign && !!x.term);
      await next.kid.idle();
      await leave(next.kid);
      const x = await returned(next.id, parent, words);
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

  /* ===== проект без мастерской ===== */
  await bare("у проекта определения нет: дочь ответила поручением, поручившая закрыла; отданное на доску лежит на доске проекта", async () => {
    parent = await lead("er-bare", LIVE_PROJECT);
    const next = await daughter(parent, "er-plain", script(back(`answer-${tag}`), say("вернула")));
    await returned(next.id, parent, `answer-${tag}`);
    await came(parent, next.id, "result");
    await parent.idle();
    await close(parent, next.id);
    const other = await daughter(parent, "er-left", script(back(`refused-${tag}`), say("отказалась")));
    await returned(other.id, parent, `refused-${tag}`);
    const taken = await handOver(parent, other.id, { line: `board-${tag}`, ...ASKED });
    if (taken) return `${next.id} закрыт · ${taken}`;
    await ticket(other.id, "свободен", (x) => x.state === "free" && !x.asker);
    const board = (await t.must("board.get", { project: LIVE_PROJECT })).boards.find((b) => b.tickets.some((x) => x.id === other.id));
    if (!board) throw new Failed(`на досках проекта ${LIVE_PROJECT} тикета ${other.id} нет`);
    await t.must("board.do", { do: "close", ticket: other.id, outcome: "dropped", line: "проба кончена" });
    return `${next.id} закрыт · ${other.id} на доске «${board.title}»`;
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

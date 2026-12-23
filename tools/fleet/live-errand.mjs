// Живая проверка поручений: node tools/fleet/live-errand.mjs [флот] [устройство] [машина]
// Поручение — тикет, который одна сессия даёт другой и сама принимает (договор «Поручение»). Проверка сверяет факты: у кого тикет, что ответил
// инструмент, каким видом пришёл ввод, — а не слова модели: настоящая модель их пересказывает, и метку в тексте ищет только коробка, у двойника.
// Настоящая модель вправе и поступить иначе: не позвать инструмент, вернуть раньше просьбы, назвать срок вместо ответа. Это её поступок, а не свойство
// флота: шаг говорит «не проверено» и называет поступок (Strayed), случай держит коробка — там он красный. Харнес — SB2_HARNESS, ключ и модель —
// SB2_KEY и SB2_MODEL.
// Части (SB2_PART): child — дочь с задачей: ответ, второй круг, отказ; wait — дочь ждёт фоновой работы и спрашивает; three — три дочери разом;
// gone — кто ушёл: дочь упала, поручившей нет; bare — проект без мастерской; pass — десятая передача (только в коробке: на настоящих моделях это двадцать пустых ходов).
import { PROJECT } from "../box/docs.mjs";
import { answerOf, callsOf, check, Failed, LIVE_PROJECT, resultOf, Strayed, TOOLS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

const do_ = (fields) => TOOLS.fleet("board_do", fields);
/** Доска проекта проверок — человека: свободный тикет сессия кладёт на неё со сроком. */
const ASKED = { in: "1h", or: "сниму сама" };
/** Вернуть поручение, которым пришла просьба. */
const back = (line, more = {}) => do_({ do: "give", ticket: "{поручение}", line, ...more });

/** Чем вызов отвечает просьбе: действие, тикет, адресат, исход, срок и имя новой сессии. Тексты полей модель вправе пересказать. */
const gist = (i) => JSON.stringify([i.do, i.ticket, i.to, i.outcome, i.in, !!i.or, i.spec?.name]);

await check(async (t) => {
  const { tag } = t, scripted = t.lacks("mind");
  /** Тикет шагу больше не нужен: закрывает его человек. Оставленный у поручившей, он возвращал бы ей каждый следующий ход. */
  const drop = (id, go = t.call) => go("board.do", { do: "close", ticket: id, outcome: "dropped", line: "проба кончена" });
  const projects = new Set(); // где стоят поручившие: на досках этих проектов лежат тикеты проверки
  /** Закрыть всё, что проверка оставила открытым: свои тикеты — с меткой в заголовке. */
  const sweep = async (go) => {
    for (const project of projects) for (let n = 1; ; n++) {
      const r = await go("board.get", { project });
      if (!r.ok) return r;
      const left = r.result.boards.flatMap((b) => b.tickets).filter((x) => x.title.includes(tag));
      if (!left.length) break;
      const done = await Promise.all(left.map((x) => drop(x.id, go)));
      // тикет изменился тем же временем — его сессия уходит: перечитать
      const no = done.find((x) => !x.ok && !["changed", "closed"].includes(x.error)) ?? (n === 3 && done.find((x) => !x.ok));
      if (no) return no;
    }
  };
  t.defer("тикеты проверки", sweep);
  /** Шаги части: после поступка модели тикеты шага закрыты — следующему они бы мешали. */
  const part = (name) => {
    const step = t.only(name);
    return (label, fn) => step(label, async () => {
      try { return await fn(); } catch (e) {
        // бюджет мог выйти — остальное уберёт уборка
        if (e instanceof Strayed && !scripted) await sweep(t.call).catch(() => {});
        throw e;
      }
    });
  };
  const child = part("child"), wait = part("wait"), three = part("three"), gone = part("gone"), bare = part("bare"), pass = part("pass");
  const ticketOf = async (id) => (await t.must("board.get", { ticket: id })).ticket;
  /** Тикет, для которого fits верно; что видели последним — в причине отказа. strayed — поступок модели, после которого ждать нечего: словами. */
  const ticket = (id, what, fits, strayed = () => undefined) => {
    let seen = "";
    return t.wait(`${id}: ${what}`, async () => {
      const x = await ticketOf(id);
      seen = `${x.state} у ${x.holder ?? "никого"}, последняя строка «${x.lines.at(-1)?.text}»`;
      if (fits(x)) return x;
      const why = await strayed(x);
      if (why) throw new Strayed(`${id}: ${why} — «${String(x.lines.at(-1)?.text).slice(0, 80)}»`);
    }, () => seen);
  };
  const said = (x, line) => x.lines.some((l) => l.text.includes(line));
  /** Метка, которую в строку тикета пишет модель: слово в слово её пишет только двойник. */
  const marked = (x, line) => !scripted || said(x, line);
  /** Поручение дома: у поручившей s либо она его уже приняла. */
  const home = (x, s) => x.holder === s.callsign || x.state === "closed";
  /** Поручение id пришло сессии вводом этого вида n раз. */
  const came = (s, id, kind, n = 1) => t.wait(`${id} у ${s.callsign} видом ${kind}, раз: ${n}`, async () => {
    if ((await s.records()).filter((r) => r.kind === "in" && r.tag?.ticket === id && r.tag.kind === kind).length >= n) return true;
    // закрытое не ходит: поручившая приняла его, не дождавшись этого круга
    if (!scripted && (await ticketOf(id)).state === "closed") throw new Strayed(`${id}: поручение закрыто раньше`);
  });
  /** Ответы инструментов на просьбы steps в записях хода. Отказ — красный; вызова с такими полями нет — модель просьбы не исполнила. */
  const answers = (records, ...steps) => steps.map((step) => {
    const { tool, fields } = step.as ?? step;
    let got;
    try { got = answerOf(records, tool.replace(/^mcp_+fleet_+/, ""), (i) => gist(i) === gist(fields)); } catch (e) { throw new Strayed(`${e.message} (с полями просьбы)`); }
    if (got.refused) throw new Failed(`${tool}: ${got.text.slice(0, 300)}`);
    return JSON.parse(got.text);
  });
  const lead = (name, project = PROJECT) => (projects.add(project), t.session({ name, project }));
  /** Просьба сессии to — сообщением сессии from. Ход самой проверки — слово человека: сессия с человеком поручений не берёт, и ход ей не возвращают. */
  const ask = async (from, to, step) => {
    const request = TOOLS.fleet("message", { to: to.callsign, text: script(step, say("сделала")) });
    answers((await from.turn(script(request, say("попросила")))).records, request);
  };
  /** Открыть дочь с задачей — как это делает сама сессия: ответ называет номер поручения. Заголовок назван: без него им стала бы первая строка
   *  сценария, и ответ дочери выглядел бы у поручившей новой просьбой. */
  const opening = async (parent, name, task) => {
    const { key, model } = (await parent.row()).spec;
    // своя — до просьбы: модель могла открыть дочь и не так, как просили, а убрать её всё равно проверке
    const kid = t.own(`${name}-${tag}@${t.machine}`, `${parent.cwd}/${name}`);
    const open = TOOLS.fleet("session_open", { to: `@${t.machine}`, spec: { name: `${name}-${tag}`, title: `Проба поручения ${name} ${tag}`, cwd: `${parent.cwd}/${name}`, key, model }, mkdir: true, prompt: task });
    return { kid, open };
  };
  const daughter = async (parent, name, task) => {
    const { kid, open } = await opening(parent, name, task);
    const [r] = answers((await parent.turn(script(open, say("открыта")))).records, open);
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
  /** Поручение вернула служба, а не дочь: та дважды кончила ход без решения, и ответа от неё не будет. Последний отказ инструмента у неё — причина:
   *  agy, который под нагрузкой открыл разговор без инструментов флота, получает unknown tool. */
  const quit = async (x, s) => {
    if (!x.lines.at(-1)?.text.includes("ход дважды кончился без решения")) return undefined;
    const kid = (JSON.stringify(x.lines).match(new RegExp(`[\\w-]+-${tag}@[\\w-]+`, "g")) ?? []).find((c) => c !== s.callsign);
    const no = kid && (await t.handle(kid).records()).findLast((r) => r.kind === "tool" && r.error);
    return `${kid ?? "дочь"} не ответила${no ? `, отказ инструмента: ${String(no.text).split("\n")[0].slice(0, 120)}` : ""}`;
  };
  /** Поручение вернулось поручившей; line — метка в ответе дочери. Настоящая модель вправе принять ответ сразу, не дожидаясь просьбы проверки. */
  const returned = (id, s, line) => ticket(id, `вернулось${scripted ? ` со словами «${line}»` : ""}`, (x) => home(x, s) && marked(x, line) && !x.lines.at(-1)?.text.includes("ход дважды кончился без решения"), (x) => (x.term ? "вместо ответа назван срок" : quit(x, s)));
  /** Держатель s назвал срок и ждёт с поручением; from — поручившая. */
  const waits = (id, s, from) => ticket(id, "срок назван", (x) => x.holder === s.callsign && !!x.term, (x) => home(x, from) && "вернулось раньше, чем назван срок");
  /** Дочь вернула поручение, пока поручившая занята: её ход стоит на воротах, и следующий его шаг — handing(дочь, поручение) — отдаёт
   *  поручение дальше. Свободная настоящая модель принимает готовый ответ раньше любой просьбы (Gemini, дев-флот 23 дек. 2026).
   *  Отпустить её — handed(). */
  const answered = async (parent, name, line, handing, more) => {
    const g = t.gate(t.machine, `${parent.cwd}/${name}`);
    const next = await daughter(parent, name, script(TOOLS.command(g.command()), back(line, more), say("вернула")));
    await came(next.kid, next.id, "task");
    const step = do_({ do: "give", ticket: next.id, ...handing(next.kid) }), h = await parent.hold(step, say("отдала"));
    await g.open();
    await returned(next.id, parent, line);
    const handed = async () => {
      const { records } = await h.release();
      try { answers(records, step); } catch (e) {
        const { state, fact } = await ticketOf(next.id);
        throw state === "closed" && String(fact).startsWith(`принял поручивший ${parent.callsign}`) ? new Strayed(`поручившая приняла ответ сама — «${fact.slice(0, 80)}»`) : e;
      }
      await came(parent, next.id, "result");
    };
    return { ...next, handed };
  };
  /** Поручившая принимает поручения — те, что ещё не приняла сама. */
  const close = async (s, ...all) => {
    const closed = async (id) => (await ticketOf(id)).state === "closed", ids = [];
    for (const id of all) if (!(await closed(id))) ids.push(id);
    if (ids.length) {
      const steps = ids.map((ticket) => do_({ do: "close", ticket, outcome: "done", line: `accepted-${tag}` })), { records } = await s.turn(script(...steps, say("принято")));
      // настоящая модель могла принять их сама тем же временем: просьба тогда получила отказ «закрыт», а судит тикет
      for (const [n, id] of ids.entries()) if (scripted || !(await closed(id))) answers(records, steps[n]);
    }
    for (const id of all) await ticket(id, "принят поручившей", (x) => x.state === "closed" && x.outcome === "done", (x) => x.state === "closed" && "поручившая закрыла не словом «сделано»");
  };

  /* ===== дочь ===== */
  let parent, first;
  await child("дочь получила задачу поручением и вернула его с ответом", async () => {
    parent = await lead("er-lead");
    first = await answered(parent, "er-kid", `answer-${tag}`, (kid) => ({ to: kid.callsign, line: `redo-${tag}` }), { machine: `notes-${tag}` });
    return `${first.id}: ${first.kid.callsign} → ${parent.callsign}`;
  });

  await child("ответ пришёл поручившей; не готово — назад той же дочери; она вернула снова, поручившая закрыла", async () => {
    if (!first) throw new Strayed("поручения нет: первый шаг его не дал");
    const { kid, id } = first;
    await first.handed();
    // тикет приходит целиком: просьба в нём та же, и дочь исполняет её снова
    await came(kid, id, "task", 2);
    await ticket(id, "вернулось второй раз", (x) => home(x, parent) && marked(x, `redo-${tag}`) && (!scripted || x.passes >= 4), (x) => x.term && "вместо ответа назван срок");
    await came(parent, id, "result", 2);
    await close(parent, id);
    const { fact = "факта нет", lines } = await ticketOf(id);
    if (!fact.includes(`принял поручивший ${parent.callsign}`) || (scripted && !fact.includes(`accepted-${tag}`))) throw new Failed(`закрыт не словом поручившей: ${fact}`);
    return `строк ${lines.length} · ${fact}`;
  });

  await child("дочь отказалась — слова у поручившей; та отдала на доску — обычный свободный тикет", async () => {
    const next = await answered(parent, "er-no", `refused-${tag}`, () => ({ line: `board-${tag}`, ...ASKED }));
    await next.handed();
    const x = await ticket(next.id, "свободен", (x) => x.state === "free");
    if (x.asker) throw new Failed(`на доске тикет ещё поручение: ${x.asker}`);
    return `${next.id}: свободен, поручения нет`;
  });

  /* ===== дочь ждёт и спрашивает ===== */
  await wait("дочь ждёт фоновой работы: назвала срок — ход кончен, поручение у неё; работа кончилась, разбудили раньше часа — вернула", async () => {
    parent = await lead("er-boss");
    // команда стоит на воротах: ход кончается, пока она идёт. У харнеса без фоновых команд дочь просто ждёт
    const g = t.gate(t.machine, `${parent.cwd}/er-wait`), bg = TOOLS.background ? [TOOLS.background(g.command())] : [];
    const next = await daughter(parent, "er-wait", script(...bg, do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну как есть" }), say("жду")));
    await waits(next.id, next.kid, parent);
    await next.kid.idle();
    if (bg.length) await g.open();
    await ask(parent, next.kid, do_({ do: "give", ticket: next.id, line: `waited-${tag}` }));
    /** Дочь кончила ход, в котором прочла просьбу. */
    const heard = async () => { const all = await next.kid.records(), at = all.findIndex((r) => r.kind === "in" && r.tag?.kind === "message"); return at >= 0 && all.slice(at).some((r) => r.kind === "end"); };
    await ticket(next.id, "вернулось до срока", (x) => home(x, parent) && !x.term && marked(x, `waited-${tag}`),
      async () => (await heard()) && (await ticketOf(next.id)).holder === next.kid.callsign && "дочь прочла просьбу и поручения не вернула");
    await drop(next.id);
    return `${next.id}: час не настал${bg.length ? ", фоновая команда кончилась" : ""}`;
  });

  // чьё: договор, раздел «Дочь» — задачу дала сессия: человека дочь не зовёт, вопрос возвращается словами. Ушедший человеку вопрос держал бы ход
  // дочери и оставил бы в разговоре отметку ответа. Слова отказа — в итоге вопроса; Antigravity его в запись не кладёт, там их называет только двойник
  if (TOOLS.question) await wait("вопрос дочери: на встроенный модель получила отказ, который называет, кого и как спросить; вопрос вернулся поручением", async () => {
    const question = TOOLS.question("Какой цвет", ["синий", "белый"]);
    const next = await daughter(parent, "er-ask", script(question, back(`question-${tag}`), say("{итог 1}")));
    await returned(next.id, parent, `question-${tag}`);
    const all = await t.wait("дочь кончила ход", async () => { const r = await next.kid.records(); return r.some((x) => x.kind === "end") && r; });
    const call = callsOf(all, question.tool).at(-1), no = scripted ? all.findLast((r) => r.kind === "end") : call && resultOf(all, call.id);
    if (!call && !scripted) throw new Strayed("модель вопроса не задала");
    if (all.some((r) => r.kind === "mark" && r.what === "answer")) throw new Failed("вопрос дочери ушёл человеку");
    if (!no?.text) return (await drop(next.id), "человека не звала, вопрос вернулся; слов отказа харнес в запись не кладёт");
    if (!String(no.text).includes(`спроси ${parent.callsign} сам`)) throw new Failed(`отказ не называет, кого спросить: «${String(no.text).slice(0, 300)}»`);
    await drop(next.id);
    return String(no.text).slice(0, 160);
  });

  /* ===== три дочери ===== */
  await three("три дочери одним ходом: три поручения, три ответа, закрыты одним ходом", async () => {
    parent = await lead("er-three");
    const names = ["er-a", "er-b", "er-c"], opens = await Promise.all(names.map((n) => opening(parent, n, script(back(`voice-${n}-${tag}`), say("вернула")))));
    const { records } = await parent.turn(script(...opens.map((x) => x.open), say("открыты")));
    const ids = answers(records, ...opens.map((x) => x.open)).map((r) => r.ticket);
    if (new Set(ids).size !== 3 || ids.some((x) => !x)) throw new Failed(`поручений не три: ${ids}`);
    for (const [n, id] of ids.entries()) await returned(id, parent, `voice-${names[n]}-${tag}`), await came(parent, id, "result");
    await parent.idle();
    await close(parent, ...ids);
    return ids.join(", ");
  });

  /* ===== кто ушёл ===== */
  let boss;
  for (const [name, words, leave] of [
    ["er-fall", "упала", fall],
    ["er-stop", "остановлена", (k) => t.must("session.stop", { to: k.callsign })],
    ["er-away", "убрана", (k) => t.must("session.remove", { to: k.callsign })],
  ]) await gone(`дочь ${words} — поручение вернулось с причиной`, async () => {
    boss ??= await lead("er-gone");
    const next = await daughter(boss, name, script(do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну как есть" }), say("жду")));
    await waits(next.id, next.kid, boss);
    await next.kid.idle();
    await leave(next.kid);
    // причину пишет флот, а не модель: её слово ищется и за настоящей моделью
    const x = await ticket(next.id, `вернулось с причиной «${words}»`, (x) => home(x, boss) && said(x, words));
    await came(boss, next.id, "result");
    await drop(next.id);
    await boss.idle();
    return x.lines.find((l) => l.text.includes(words)).text;
  });

  await gone("поручившей уже нет — у держателя обычный тикет; вернула — он на доске", async () => {
    const asker = await lead("er-asker"), holder = await lead("er-holder");
    const post = do_({ do: "post", to: holder.callsign, title: `Поручившей нет ${tag}`, gist: "Проба", ready: "ответ на задачу", machine: script(do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну" }), say("жду")) });
    const [{ id: own }] = answers((await asker.turn(script(post, say("поручено")))).records, post);
    await waits(own, holder, asker);
    await holder.idle();
    await t.must("session.remove", { to: asker.callsign });
    await ticket(own, "обычный тикет у держателя", (x) => x.holder === holder.callsign && !x.asker);
    const give = do_({ do: "give", ticket: own, line: `nobody-${tag}`, ...ASKED });
    answers((await holder.turn(script(give, say("отдала")))).records, give);
    await ticket(own, "на доске", (x) => x.state === "free");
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
    const other = await answered(parent, "er-left", `refused-${tag}`, () => ({ line: `board-${tag}`, ...ASKED }));
    await other.handed();
    await ticket(other.id, "свободен", (x) => x.state === "free" && !x.asker);
    const board = (await t.must("board.get", { project: LIVE_PROJECT })).boards.find((b) => b.tickets.some((x) => x.id === other.id));
    if (!board) throw new Failed(`на досках проекта ${LIVE_PROJECT} тикета ${other.id} нет`);
    return `${next.id} закрыт · ${other.id} на доске «${board.title}»`;
  });

  /* ===== перекидывают ===== */
  if (scripted) await pass("десятая передача: предела нет, она прошла; держит последняя", async () => {
    const asker = await lead("er-ask"), a = await lead("er-one"), b = await lead("er-two");
    const wait = script(do_({ do: "add", ticket: "{поручение}", in: "1h", or: "верну" }), say("жду"));
    const post = do_({ do: "post", to: a.callsign, title: `Перекидывают ${tag}`, gist: "Проба", ready: "ответ на задачу", machine: wait });
    const [{ id: own }] = answers((await asker.turn(script(post, say("поручено")))).records, post);
    for (let n = 2; n <= 10; n++) {
      const [from, to] = n % 2 ? [b, a] : [a, b];
      await ticket(own, `передача ${n - 1} взята`, (x) => x.holder === from.callsign && !!x.term);
      await from.idle();
      await ask(asker, from, do_({ do: "give", ticket: own, to: to.callsign, line: `pass-${n}`, machine: wait }));
    }
    const x = await ticket(own, "десятая у держателя", (x) => x.passes === 10 && x.holder === b.callsign && !!x.term);
    return `${own}: передач ${x.passes}`;
  });
});

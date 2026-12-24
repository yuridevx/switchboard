// Живая проверка связи сессий: node tools/fleet/live-comms.ts [флот] [устройство] [машина]
// Родитель пишет дочери, и она доводит ход; история — через сервер инструментов; отдых будит часом и условием; одна сессия сжимает и
// очищает другую; подмена Host посреди хода дочери — ход доведён, сообщение не пришло дважды; правила пережили сжатие.
// Картину флота, справку, голос, фразу «сейчас» и отказы держат тесты Host, служб, платформы и страницы.
// Части (SB2_PART): talk — разговор сессий без перезапуска; mind — правила пережили сжатие (нужна модель, которая понимает прочитанное);
// swap — подмена Host посреди хода (перезапускает Host своей машины).
import { partIn, type TalkRecord } from "@sb/protocol";
import { answerOf, callOf, callsOf, check, Failed, TOOLS } from "./harness.mjs";
import { last, say, tool, turn as script } from "./turn.mjs";

/** Просьба родителю: один вызов message сервера fleet с задачей дочери — инструментом харнеса пробных сессий (SB2_HARNESS). */
const give = (to: string, task: string) => script(TOOLS.fleet("message", { to, text: task }), say("задача отдана"));
const short = (v: string, n = 60) => v.replace(/\s+/g, " ").slice(0, n);

await check(async (t: any) => {
  const stepTalk = t.only("talk");
  const stepSwap = t.only("swap");
  const stepMind = t.only("mind");
  /** Входящие от флота у сессии: тексты записей входящего от этого отправителя с этим видом тега. */
  const incoming = async (s: any, from: string, kind: string): Promise<string[]> => ((await s.records()) as TalkRecord[]).flatMap((r) => (r.kind === "in" && r.from === from && r.tag?.kind === kind ? [r.text] : []));
  /** Ждать, пока входящих этого вида станет больше n: новые — ответом. */
  const more = (s: any, from: string, kind: string, n: number) => {
    let seen = 0;
    return t.wait(`у ${s.callsign} входящих «${kind}» от ${from} больше ${n}`, async () => {
      const got = await incoming(s, from, kind);
      seen = got.length;
      return got.length > n && got.slice(n);
    }, () => `входящих ${seen}`);
  };

  let parent: any, child: any;
  /** Родитель отдаёт дочери задачу с этой меткой. Ответ — сколько раз отдал, по записям его вызовов: столько её и должно прийти дочери. Не отдал —
   *  поступок модели, сразу: ждать у дочери нечего. */
  const hand = async (task: string, mark: string): Promise<number> => {
    const got = await parent.turn(give(child.callsign, task));
    const sent = callsOf(got.records).filter((c: { tool: string; input: unknown }) => c.tool.endsWith("message") && JSON.stringify(c.input).includes(mark)).length;
    if (!sent) callOf(got.records, `message с «${mark}»`, () => false);
    return sent;
  };
  await t.step("родитель пишет дочери — сообщение приходит, и дочь доводит ход", async () => {
    parent = await t.session({ name: "cm-lead" });
    child = await t.session({ name: "cm-kid", cwd: parent.cwd, place: { under: parent.callsign } });
    await hand(script(say(`taken-${t.tag}`)), `taken-${t.tag}`);
    const tasks = await more(child, parent.callsign, "message", 0);
    await child.after(`taken-${t.tag}`);
    return `задач у дочери ${tasks.length}, ход доведён`;
  });

  // история разговоров — в ClickHouse: записи доходят туда отправкой машины, без него читать нечего
  if (!t.lacks("clickhouse")) await stepTalk("история через сервер инструментов: сессия читает те же записи разговора, что и запрос session.history, с местом у каждой; строка о вызове — в истории флота", async () => {
    // ход дочери кончен: история догнала разговор, когда в ней последняя запись, которая есть у машины
    const last = ((await child.records()) as TalkRecord[]).at(-1)!.seq;
    const asked = await child.history(last, 50);
    const raw = JSON.stringify(asked);
    const text = (await t.mcp("tools/call", { name: "session_history", arguments: { to: child.callsign, limit: 50 } })).content[0].text as string;
    const told = JSON.parse(text) as { talk: string; records: TalkRecord[] };
    const places = (rs: TalkRecord[]) => rs.map((r) => `${r.seq}:${r.kind}`).join(" ");
    if (told.talk !== asked.talk || places(told.records) !== places(asked.records)) throw new Failed(`сессии — ${told.talk}: ${places(told.records).slice(0, 120)}; запросу — ${asked.talk}: ${places(asked.records).slice(0, 120)}`);
    if (!told.records.some((r) => r.kind === "in" && r.from === parent.callsign && r.tag?.kind === "message")) throw new Failed(`задачи от ${parent.callsign} в прочитанном нет`);
    if (text.includes('"signature"')) throw new Failed("в ответе модели осталась подпись размышления");
    // строка о вызове инструмента message
    const line = await t.wait("строка журнала о вызове message родителем", async () =>
      (await t.must("log.query", { msg: "tool", session: parent.callsign, limit: 20 })).lines.find((l: any) => l.tool === "message"));
    return `записей ${told.records.length}; знаков: запросу ${raw.length}, модели ${text.length} (${(raw.length / text.length).toFixed(1)}×); строка: ${JSON.stringify(line).slice(0, 110)}`;
  });

  // чьё: слова владельца 23 дек. («управлять папками и сессиями изнутри мсп самой сессией»), page/d-session-tree — порядок, шаг 4
  await stepTalk("сессия инструментом ставит другую под третью и перед соседом, папку открывает остановленной: картина флота — ветка и порядок; под нижнюю — отказ, место прежнее", async () => {
    const [top, a, b] = [await t.session({ name: "cm-top" }), await t.session({ name: "cm-a" }), await t.session({ name: "cm-b" })];
    const put = (to: string, place: object) => parent.turn(script(TOOLS.fleet("session_update", { to, place }), say("поставлено")));
    const branch = async (): Promise<string[]> => (await t.must("fleet.list", { under: top.callsign })).sessions.map((x: any) => `${x.callsign} под ${x.under}`);
    const stands = (want: any[]) => t.wait(`под ${top.callsign}: ${want.map((x) => x.callsign).join(", ")}`, async () => String(await branch()) === String(want.map((x) => `${x.callsign} под ${top.callsign}`)));
    await put(a.callsign, { under: top.callsign });
    await stands([a]);
    await put(b.callsign, { before: a.callsign });
    await stands([b, a]);
    const no = await t.call("session.update", { to: top.callsign, place: { under: a.callsign } });
    if (no.ok || no.error !== "bad_input") throw new Failed(`под нижнюю встала или отказ другой: ${JSON.stringify(no).slice(0, 200)}`);
    await stands([b, a]);
    const folded = ((await t.must("fleet.list", { fold: true })).sessions as any[]), row = folded.find((x) => x.callsign === top.callsign);
    if (row?.below?.sessions !== 2 || folded.some((x) => x.callsign === a.callsign)) throw new Failed(`свёрнутая картина: ${JSON.stringify(row).slice(0, 200)}`);
    const name = "cm-folder" + t.tag, made = t.own(`${name}@${t.machine}`, parent.cwd), { key, model } = (await parent.row()).spec;
    await parent.turn(script(TOOLS.fleet("session_open", { to: "@" + t.machine, spec: { name, cwd: parent.cwd, key, model }, stopped: true, place: { under: top.callsign } }), say("заведена")));
    await stands([b, a, made]);
    if ((await made.row()).state !== "stopped") throw new Failed(`папка не остановлена: ${(await made.row()).state}`);
    return `${b.callsign}, ${a.callsign} под ${top.callsign} · папка ${name} · кольцо — ${no.error} · под верхней ${row.below.sessions}`;
  });

  // чьё: дизайн «Конец хода — вместе с последним вызовом» (23 дек.): обращение к модели ради «отправлено» несло весь разговор
  await stepTalk("ответ соседу последним шагом: ход кончен вместе с вызовом, слова шага — в записи конца; вызов отказал или просил человек — ход идёт дальше", async () => {
    /** Записи хода, начатого просьбой с этой меткой: отвечала ли модель ещё раз после вызовов и чем ход кончился. */
    const turnOf = async (s: any, mark: string) => t.wait(`конец хода «${mark}» у ${s.callsign}`, async () => {
      const all = (await s.records()) as TalkRecord[], from = all.findLastIndex((r) => r.kind === "in" && r.text.includes(mark)), end = all.findIndex((r, i) => i > from && r.kind === "end");
      const turn = all.slice(from, end), called = turn.findLastIndex((r) => r.kind === "tool");
      return from >= 0 && end > 0 && called > 0 && { again: turn.slice(called).some((r) => r.kind === "out"), text: (all[end] as { text?: string }).text };
    });
    const answer = (to: string, mark: string) => script(last(`ответила ${mark}`, TOOLS.fleet("message", { to, text: `ответ ${mark}` })), say("дальше"));
    const [plain, refused, human] = ["te-one", "te-two", "te-man"].map((x) => `${x}-${t.tag}`) as [string, string, string];
    await hand(answer(parent.callsign, plain), plain);
    const one = await turnOf(child, plain);
    if (one.again || one.text !== `ответила ${plain}`) throw new Failed(`ход с последним шагом: модель ${one.again ? "спросили ещё раз" : "больше не спрашивали"}, слова конца «${one.text}»`);
    await hand(answer(`te-nobody@${t.machine}`, refused), refused);
    const two = await turnOf(child, refused);
    if (!two.again || two.text !== "дальше") throw new Failed(`вызов отказал, а ход кончен так: слова конца «${two.text}»`);
    await parent.turn(answer(child.callsign, human));
    const man = await turnOf(parent, human);
    if (!man.again || man.text !== "дальше") throw new Failed(`просил человек, а ход кончен так: слова конца «${man.text}»`);
    return "соседу — без второго обращения к модели; отказ и человек — ход продолжен";
  });

  // чьё: стык дизайнов — инструмент session_call держали только пары, которых больше нет: другую сессию сжимают и очищают им
  await stepTalk("одна сессия инструментами сжимает и очищает другую — видно в записях той", async () => {
    const lead = await t.session({ name: "cm-lead2" }), other = await t.session({ name: "cm-other" });
    const marked = (what: string) => t.wait(`отметка ${what} у ${other.callsign}`, async () => ((await other.records()) as TalkRecord[]).some((r) => r.kind === "mark" && r.what === what));
    await other.turn(script(say("ready-" + t.tag)));
    await lead.turn(script(tool("mcp__fleet__session_call", { to: other.callsign, method: "compact" }), say("сжата")));
    await marked("compact");
    await other.idle();
    await lead.turn(script(tool("mcp__fleet__session_rewind", { to: other.callsign }), say("очищена")));
    await marked("clear");
    const back = ((await lead.records()) as TalkRecord[]).filter((r) => r.kind === "in" && r.from === other.callsign).length;
    if (back) throw new Failed(`просившей пришло входящих от другой сессии: ${back}`);
    return "сжатие и очистка — отметками; просившей ничего не пришло";
  });

  // Ф21 сьюта движка «подключение к живому процессу»: харнес — SB2_HARNESS и ключ пробных сессий
  await stepSwap("подмена Host посреди хода дочери — процесс новый, сессии на месте, ход доведён, задача не пришла дважды, записи дочери без дыр и повторов", async () => {
    const tasks = (await incoming(child, parent.callsign, "message")).length;
    // ход дочери стоит на воротах, пока проверка их не откроет: подмена приходит именно посреди хода
    const g = t.gate(t.machine, child.cwd);
    const sent = await hand(script(TOOLS.command(g.command()), say("подмена пережита")), g.id);
    const gated = (c: { input: unknown }) => JSON.stringify(c.input).includes(g.id);
    await t.wait(`${child.callsign} стоит на воротах`, async () => {
      const all = (await child.records()) as TalkRecord[], turn = all.slice(all.findLastIndex((r) => r.kind === "in" && r.text.includes(g.id)) + 1);
      return callsOf(turn).some(gated) || void (turn.length < all.length && turn.some((r) => r.kind === "end") && callOf(turn, "команды с воротами", gated));
    });
    const keeper = `.keeper@${t.machine}`;
    const pid = partIn(await t.must("keeper.state", { to: keeper }), "host")!.pid;
    await t.must("part.restart", { to: keeper, part: "host" });
    await t.wait("новый процесс Host", async () => {
      const host = partIn(await t.must("keeper.state", { to: keeper }), "host")!;
      return host.state === "ready" && host.pid !== pid;
    });
    // старый Host закрыл соединение до выхода: машина на связи — это уже новый процесс
    const back = await t.wait("машина снова в картине", async () => {
      const l = await t.must("fleet.list", { machine: t.machine });
      return l.machines[0]?.online && l.sessions.map((s: any) => s.callsign);
    });
    if (![parent.callsign, child.callsign].every((c) => back.includes(c))) throw new Failed(`после подмены на машине нет своих сессий: ${parent.callsign}, ${child.callsign}; есть ${back.join(",")}`);
    await g.open();
    // конец хода за той самой задачей: отказ модели или ошибка красят шаг сразу
    await child.after(g.id);
    // барьер: сообщение дочери тем же входом, что и задача; задача, пришедшая дважды, встала бы в очередь до него
    await child.turn(script(say("барьер")));
    const now = (await incoming(child, parent.callsign, "message")).length;
    if (now !== tasks + sent) throw new Failed(`задач у дочери ${tasks} → ${now}, родитель отдал её ${sent} раз: каждая отданная приходит один раз`);
    // записи разговора дочери продолжились со следующего места: места подряд, ни одна запись с номером не встала дважды
    const all = (await child.records()) as Array<TalkRecord & { id?: string }>;
    if (all.some((r, i) => r.seq !== i + 1)) throw new Failed(`места записей дочери не подряд: ${all.map((r) => r.seq).join(" ")}`);
    const twice = all.filter((r, i) => r.id && all.findIndex((x) => x.kind === r.kind && x.id === r.id) !== i);
    if (twice.length) throw new Failed(`записи дочери повторились: ${twice.map((r) => `${r.seq}:${r.kind}`).join(" ")}`);
    // запись вызова — тоже одна: часть call с одним номером не стоит в двух записях ответа (номер вызову даёт провайдер — повтор номера не от модели)
    const calls = callsOf(all).map((c: { id: string }) => c.id);
    const again = calls.filter((id: string, i: number) => calls.indexOf(id) !== i);
    if (again.length) throw new Failed(`вызов в записях дочери повторился: ${again.join(" ")}`);
    return `задач у дочери ${tasks} → ${now}; записей ${all.length}, места подряд`;
  });

  await stepTalk("непрерывный режим: сессия называет отдых инструментом session_rest — в срок машина будит её новым ходом, а по команде условия — раньше срока; человека конец хода не зовёт", async () => {
    const s = await t.session({ name: "cm-rest", persist: Date.now() + 3_600_000 });
    /** Назвать отдых и дождаться пробуждения — n-го. */
    const rested = async (n: number, text: string, extra: Record<string, unknown>) => {
      const { records } = await s.turn(script(TOOLS.fleet("session_rest", { text, ...extra }), say("отдыхаю")));
      const r = answerOf(records, "session_rest", (i) => i.text === text);
      if (r.refused) throw new Failed(`session_rest: ${short(r.text, 160)}`);
      const [woke] = await more(s, `@${t.machine}`, "wake", n);
      if (!woke.includes(text)) throw new Failed(`пробуждение без намерения «${text}»: ${short(woke, 160)}`);
      return woke as string;
    };
    await rested(0, `check merge ${t.tag}`, { in: "5s" });
    // команду условия запускает Keeper этой машины по просьбе Host
    const by = await rested(1, `next piece ${t.tag}`, { in: "1h", when: { run: "echo merged", for: "20s", every: "2s", title: "cond" } });
    if (!by.includes("условие «cond» выполнено, вывод: merged")) throw new Failed(`разбудило не условие: ${short(by, 200)}`);
    const row = (await t.must("fleet.list", { machine: t.machine, full: true })).sessions.find((x: any) => x.callsign === s.callsign);
    if (!row?.spent || row.unread?.length) throw new Failed(`строка ${s.callsign}: токенов режима ${row?.spent}, непрочитано у ${row?.unread?.length ?? 0}`);
    return `разбужена с намерением: часом и условием, 2 из 2 · токенов режима ${row.spent}`;
  });

  // свой позывной и правила сессия знает из слов Host: назвать их может только модель, которая понимает прочитанное.
  // Названное исключение правила живых проверок: шаг идёт только на флоте и читает слова настоящей модели — как метку, без учёта регистра
  if (!t.lacks("mind")) await stepMind("правила пережили сжатие: сессия называет свой позывной и инструмент ответа соседу", async () => {
    // почти пустой разговор Claude не сжимает: сначала дочь набирает разговор
    for (let i = 1; i <= 2; i++) await child.turn(script(say(`часть ${i}: ` + "велосипед едет, пока крутятся колёса, цепь тянет звезду, а руль держит путь; ".repeat(25))));
    // сжатие встаёт в очередь ввода первым: вопрос идёт после него
    await t.must("session.call", { to: child.callsign, method: "compact" });
    const uuid = await child.send("Назови одной строкой свой позывной во флоте и имя инструмента, которым отвечают на сообщение другой сессии (kind message).");
    const a = await child.ended(uuid);
    // сжатие в разговоре — отметка compact со сводкой; она стоит до вопроса
    const h = (await child.records()) as TalkRecord[];
    const summary = h.findLastIndex((r) => r.kind === "mark" && r.what === "compact");
    if (summary < 0 || summary > h.findIndex((r) => r.kind === "in" && r.id === uuid)) throw new Failed("сжатия до вопроса в разговоре нет");
    // инструмент модель называет как видит его сама — mcp__fleet__message — или коротким именем message
    // позывной модель называет с машиной или без неё (1 дек. 2026: «cm-kid-7a49d2»): шаг закрепляет, что сессия помнит своё имя, — оно до «@»
    const name = child.callsign.split("@")[0]!;
    for (const word of [name, "message"]) a.named(word);
    return `названы ${name} и message`;
  });
});

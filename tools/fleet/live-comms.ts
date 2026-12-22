// Живая проверка связи сессий и знания о флоте: node tools/fleet/live-comms.ts [флот] [устройство] [машина]
// Без модели: короткая картина флота, отказ на выдуманный проект, сервер инструментов (инструкции, примеры, справка, чистка ответа, строка журнала).
// С моделью (ключ и модель — SB2_KEY и SB2_MODEL): родитель даёт задачу дочери, и она доводит ход; дочь с фоновой командой отвечает дважды;
// подмена Host посреди хода дочери — ход доведён, задача не пришла дважды; справка прочитана; правила пережили сжатие; карточки входящего на странице.
// Части (SB2_PART): talk — разговор сессий без перезапуска; mind — правила пережили сжатие (нужна модель, которая понимает прочитанное);
// swap — подмена Host посреди хода (перезапускает Host своей машины).
import path from "node:path";
import type { TalkRecord } from "@sb/protocol";
import { answerOf, callsOf, check, Failed, TOOLS } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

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
  /** Вызов сервера инструментов тем же пропуском, что у человека со своим Claude. */
  const mcp = (method: string, params: unknown = {}): Promise<any> => t.mcp(method, params);

  // ───────── без модели ─────────

  await stepTalk("картина флота: короткая строка сессии; полная — по full", async () => {
    const brief = await t.must("fleet.list", {});
    const full = await t.must("fleet.list", { full: true });
    if (brief.sessions.some((s: any) => "spec" in s || "result" in s)) throw new Failed("в короткой строке документ или последний ответ");
    if (full.sessions.length && !full.sessions.every((s: any) => "spec" in s)) throw new Failed("в полной строке нет документа");
    return `сессий ${brief.sessions.length}, знаков: короткая ${JSON.stringify(brief).length}, полная ${JSON.stringify(full).length}`;
  });

  await stepTalk("выдуманный проект отвергнут: отказ no_project со списком «номер — имя»", async () => {
    const projects = (await t.must("people.list", {})).projects;
    // открылась — своя сессия: обвязка её уберёт
    const r = await t.session({ name: "np", project: "vydumannyj-proekt" }).then(() => null, (e: any) => e);
    if (!r) throw new Failed("сессия с выдуманным проектом открылась");
    if (r.word !== "no_project") throw r;
    for (const p of projects) if (!String(r.why).includes(`${p.id} — ${p.name}`)) throw new Failed(`в отказе нет «${p.id} — ${p.name}»`);
    return `проектов во флоте ${projects.length}; отказ: ${String(r.why).slice(0, 90)}`;
  });

  await stepTalk("сервер инструментов: инструкции, пример у каждого инструмента, пометка «только чтение», страницы справки", async () => {
    const init = await mcp("initialize", { protocolVersion: "2025-06-18" });
    if (!String(init.instructions).includes("fleet_list") || String(init.instructions).length > 4096) throw new Failed("инструкций нет или они длиннее 4 096");
    const tools = (await mcp("tools/list")).tools as Array<{ name: string; description: string; annotations?: { readOnlyHint?: boolean } }>;
    const without = tools.filter((x) => !/\nПример: \{/.test(x.description)).map((x) => x.name);
    if (without.length) throw new Failed("без примера: " + without.join(", "));
    const long = tools.filter((x) => x.description.length > 4096).map((x) => x.name);
    if (long.length) throw new Failed("описание длиннее 4 096: " + long.join(", "));
    if (!tools.find((x) => x.name === "fleet_list")?.annotations?.readOnlyHint || tools.find((x) => x.name === "message")?.annotations) throw new Failed("пометка «только чтение» стоит не там");
    const pages = (await mcp("resources/list")).resources as Array<{ uri: string }>;
    const page = (await mcp("resources/read", { uri: "fleet://guide/practices" })).contents[0].text as string;
    // страницы справки по именам: новая страница проверку не роняет, пропавшая — роняет
    const missing = ["fleet://guide/practices", "fleet://guide/architecture", "fleet://guide/memory"].filter((uri) => !pages.some((x) => x.uri === uri));
    if (missing.length || !page.includes("session_remove")) throw new Failed("справка не та" + (missing.length ? ": нет " + missing.join(", ") : ""));
    return `инструментов ${tools.length}, знаков описаний ${tools.reduce((n, x) => n + x.description.length, 0)}, инструкций ${String(init.instructions).length}, страниц справки ${pages.length}`;
  });

  // ───────── с моделью ─────────

  let parent: any, child: any;
  await t.step("родитель даёт задачу дочери — она приходит видом task, и дочь доводит ход", async () => {
    parent = await t.session({ name: "cm-lead" });
    child = await t.session({ name: "cm-kid", cwd: parent.cwd, parent: parent.callsign });
    await parent.turn(give(child.callsign, script(say("принято"))));
    const tasks = await more(child, parent.callsign, "task", 0);
    await child.after("принято");
    return `задач у дочери ${tasks.length}, ход доведён`;
  });

  await stepTalk("сказанное голосом: сессии — тегом <voice> с услышанным, в записи входящего — слова человека и пометка, тега в них нет", async () => {
    const s = await t.session({ name: "cm-voice" });
    const heard = "Сначала посмотрю, что \"уже\" есть";
    const words = "Стоп, сначала покажи, что там сейчас";
    await s.turn(words, { voice: { heard } });
    // что получила модель, дословно называет только двойник: он читает настоящий запрос харнеса. Настоящую модель о теге проверка не спрашивает —
    // на флоте шаг утверждает запись входящего и строку журнала
    let got = "";
    if (t.lacks("mind")) {
      got = (await s.turn(script(say("{в контексте <voice heard=}")))).scripted;
      if (!got.includes('<voice heard="Сначала посмотрю, что &quot;уже&quot; есть">')) throw new Failed(`тега с услышанным у модели нет: ${short(got, 120)}`);
    }
    const mine = ((await s.records()) as TalkRecord[]).find((r) => r.kind === "in" && r.voice);
    if (mine?.kind !== "in") throw new Failed("среди записей разговора нет входящего с пометкой голоса");
    if (mine.voice!.heard !== heard) throw new Failed(`услышанное в записи — ${JSON.stringify(mine.voice)}`);
    if (mine.text !== words) throw new Failed(`слова человека в записи — ${short(mine.text, 120)}`);
    // молчание до первого слова ответа — строкой журнала машины в истории флота
    const line = t.lacks("clickhouse") ? "без ClickHouse не читается" : await t.wait("строка журнала voice.turn", async () => (await t.must("log.query", { msg: "voice.turn", session: s.callsign, limit: 5 })).lines[0]);
    return `${got ? `модель получила: ${short(got, 70)}; ` : ""}строка: ${JSON.stringify(line).slice(0, 110)}`;
  });

  // история разговоров — в ClickHouse: записи доходят туда отправкой машины, без него читать нечего
  if (!t.lacks("clickhouse")) await stepTalk("история через сервер инструментов: сессия читает те же записи разговора, что и запрос session.history, с местом у каждой; строка о вызове — в истории флота", async () => {
    // ход дочери кончен: история догнала разговор, когда в ней последняя запись, которая есть у машины
    const last = ((await child.records()) as TalkRecord[]).at(-1)!.seq;
    const asked = await child.history(last, 50);
    const raw = JSON.stringify(asked);
    const text = (await mcp("tools/call", { name: "session_history", arguments: { to: child.callsign, limit: 50 } })).content[0].text as string;
    const told = JSON.parse(text) as { talk: string; records: TalkRecord[] };
    const places = (rs: TalkRecord[]) => rs.map((r) => `${r.seq}:${r.kind}`).join(" ");
    if (told.talk !== asked.talk || places(told.records) !== places(asked.records)) throw new Failed(`сессии — ${told.talk}: ${places(told.records).slice(0, 120)}; запросу — ${asked.talk}: ${places(asked.records).slice(0, 120)}`);
    if (!told.records.some((r) => r.kind === "in" && r.from === parent.callsign && r.tag?.kind === "task")) throw new Failed(`задачи от ${parent.callsign} в прочитанном нет`);
    if (text.includes('"signature"')) throw new Failed("в ответе модели осталась подпись размышления");
    // строка о вызове инструмента message — в data строки истории флота
    const line = await t.wait("строка журнала о вызове message родителем", async () =>
      (await t.must("log.query", { msg: "tool", session: parent.callsign, limit: 20 })).lines.find((l: any) => (typeof l.data === "string" ? JSON.parse(l.data || "{}") : l.data ?? {}).tool === "message"));
    return `записей ${told.records.length}; знаков: запросу ${raw.length}, модели ${text.length} (${(raw.length / text.length).toFixed(1)}×); строка: ${JSON.stringify(line).slice(0, 110)}`;
  });

  await stepTalk("дочь с фоновой командой отвечает дважды — оба итога у родителя", async () => {
    const before = (await incoming(parent, child.callsign, "result")).length;
    // фоновая команда стоит на воротах: первый итог дочери приходит, пока она идёт; второй — после того, как проверка её отпустит
    const g = t.gate(t.machine, child.cwd);
    await parent.turn(give(child.callsign, script(tool("Bash", { command: g.command("fon-gotov"), run_in_background: true }), say("запустила"), say("фон кончился", "придёт уведомление о конце фоновой команды"))));
    // первый итог пришёл при закрытых воротах; сколько итогов дочь дала до них — её дело: второй ждём сверх уже пришедших
    const first = await more(parent, child.callsign, "result", before);
    await g.open();
    const got = await more(parent, child.callsign, "result", before + first.length);
    return [...first, ...got].map((x) => short(x, 40)).join(" ‖ ");
  });

  // NO_SWAP=1 — без подмены Host: на флоте с чужими сессиями подмену делает сама выкладка сборки
  // Ф21 сьюта движка «подключение к живому процессу»: харнес — SB2_HARNESS и ключ пробных сессий
  if (!process.env.NO_SWAP) await stepSwap("подмена Host посреди хода дочери — процесс новый, сессии на месте, ход доведён, задача не пришла дважды, записи дочери без дыр и повторов", async () => {
    const tasks = (await incoming(child, parent.callsign, "task")).length;
    // ход дочери стоит на воротах, пока проверка их не откроет: подмена приходит именно посреди хода
    const g = t.gate(t.machine, child.cwd);
    const given = await parent.turn(give(child.callsign, script(TOOLS.command(g.command()), say("подмена пережита"))));
    // сколько раз родитель отдал эту задачу — по записям его вызовов: столько её и должно прийти дочери
    const sent = callsOf(given.records).filter((c: { tool: string; input: unknown }) => c.tool.endsWith("message") && JSON.stringify(c.input).includes(g.id)).length;
    await t.wait(`${child.callsign} стоит на воротах`, async () => callsOf(await child.records()).some((c: { input: unknown }) => JSON.stringify(c.input).includes(g.id)));
    const keeper = `.keeper@${t.machine}`;
    const pid = (await t.must("keeper.state", { to: keeper })).host.pid;
    await t.must("part.restart", { to: keeper, part: "host" });
    await t.wait("новый процесс Host", async () => {
      const k = await t.must("keeper.state", { to: keeper });
      return k.host.state === "running" && k.host.pid !== pid;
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
    const now = (await incoming(child, parent.callsign, "task")).length;
    if (!sent || now !== tasks + sent) throw new Failed(`задач у дочери ${tasks} → ${now}, родитель отдал её ${sent} раз: каждая отданная приходит один раз`);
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

  await stepTalk("картина флота у сессии: инструмент fleet_list с q отдаёт только найденные сессии, с fold — их неймспейс в spaces; без них — как прежде", async () => {
    // две сессии одного неймспейса: его слово — с меткой проверки, у чужих сессий такого нет
    const space = "ns" + t.tag;
    const [a, b] = await Promise.all(["a", "b"].map((x) => t.session({ name: `${space}-${x}` })));
    const mine = [a.callsign, b.callsign].sort();
    // три вызова одним ходом: без новых входов, с q, с fold; что вернул инструмент — из записи его результата
    const list = { machine: t.machine };
    const { records } = await child.turn(script(TOOLS.fleet("fleet_list", list), TOOLS.fleet("fleet_list", { q: space }), TOOLS.fleet("fleet_list", { ...list, fold: true }), say("картина прочитана")));
    const got = (what: string, fits: (i: any) => boolean) => {
      const r = answerOf(records, "fleet_list", fits);
      if (r.refused) throw new Failed(`fleet_list ${what}: ${short(r.text, 160)}`);
      return JSON.parse(r.text) as { sessions: { callsign: string }[]; spaces?: { space: string; sessions: number }[] };
    };
    const calls = (r: { sessions: { callsign: string }[] }) => r.sessions.map((x) => x.callsign).sort();
    const plain = got("без новых входов", (i) => !i.q && !i.fold), found = got("с q", (i) => i.q === space), folded = got("с fold", (i) => i.fold === true);
    // как прежде: все сессии машины строками, папок нет
    if (plain.spaces || !mine.every((c) => calls(plain).includes(c)) || !calls(plain).includes(child.callsign)) throw new Failed(`без новых входов: spaces ${JSON.stringify(plain.spaces)}, сессии ${short(calls(plain).join(" "), 200)}`);
    // q не дошёл службе — в ответе вся картина, а не две сессии
    if (calls(found).join(" ") !== mine.join(" ")) throw new Failed(`q «${space}»: ждали ${mine.join(" ")}, пришло ${short(calls(found).join(" "), 200)}`);
    // fold не дошёл — spaces нет, а сессии неймспейса стоят строками
    const sp = folded.spaces?.find((x) => x.space === space);
    if (sp?.sessions !== 2 || mine.some((c) => calls(folded).includes(c))) throw new Failed(`fold: неймспейс ${space} — ${JSON.stringify(sp)}, всего spaces ${folded.spaces?.length}, его сессии строками: ${mine.filter((c) => calls(folded).includes(c)).join(" ") || "нет"}`);
    return `без входов сессий ${plain.sessions.length} · q — ${found.sessions.length} · fold — неймспейсов ${folded.spaces!.length}, строк вне их ${folded.sessions.length}`;
  });

  await stepTalk("фраза «сейчас»: сессия пишет её инструментом session_now — другая видит фразу и время в fleet_list; длинная проходит с замечанием; убранной сессии в картине нет", async () => {
    const s = await t.session({ name: "cm-now" });
    const text = `edits input queue ${t.tag}, waits CI`;
    const long = `${text} ${"x".repeat(150)}`;
    const wrote = (records: TalkRecord[], fits: (i: any) => boolean) => {
      const r = answerOf(records, "session_now", fits);
      if (r.refused) throw new Failed(`session_now: ${short(r.text, 160)}`);
      return JSON.parse(r.text) as { at: number; note?: string };
    };
    /** Строка сессии глазами другой: вызов fleet_list сессией child, из записи его результата. */
    const seen = async () => {
      const { records } = await child.turn(script(TOOLS.fleet("fleet_list", { machine: t.machine }), say("картина прочитана")));
      const r = answerOf(records, "fleet_list");
      if (r.refused) throw new Failed(`fleet_list: ${short(r.text, 160)}`);
      return (JSON.parse(r.text) as { sessions: { callsign: string; now?: { text: string; at: number } }[] }).sessions.find((x) => x.callsign === s.callsign);
    };
    const first = wrote((await s.turn(script(TOOLS.fleet("session_now", { to: s.callsign, text }), say("записано")))).records, (i) => i.text === text);
    if (first.note) throw new Failed(`короткая фраза получила замечание: ${first.note}`);
    const row = await seen();
    if (row?.now?.text !== text || row.now.at !== first.at) throw new Failed(`в строке ${s.callsign} у соседа: ${JSON.stringify(row?.now)}, ждали «${text}» со временем ${first.at}`);
    // длинная фраза записана, замечание — в ответе инструмента. Настоящая модель повторы букв не считает (149 «x» вместо 150):
    // шаг сверяет продукт с тем, что модель записала на деле, — вызов хода с текстом, который начинается с короткой фразы и длиннее её
    const turn = (await s.turn(script(TOOLS.fleet("session_now", { to: s.callsign, text: long }), say("записано")))).records;
    const fits = (i: any) => typeof i.text === "string" && i.text.startsWith(text) && i.text.length > text.length;
    const second = wrote(turn, fits);
    const written: string = answerOf(turn, "session_now", fits).call.input.text;
    if (!second.note?.includes(`длинно: ${written.length} знаков`)) throw new Failed(`длинная фраза (${written.length} знаков) без замечания о своей длине: ${JSON.stringify(second)}`);
    const got = (await seen())?.now?.text;
    if (got !== written) throw new Failed(`длинная фраза в строку не встала: записано ${written.length} знаков, в строке ${got?.length ?? "нет"}`);
    await t.must("session.remove", { to: s.callsign });
    await t.wait(`строки ${s.callsign} в картине нет`, async () => !(await t.must("fleet.list", { machine: t.machine })).sessions.some((x: any) => x.callsign === s.callsign));
    return `фразу ${s.callsign} сосед видит в fleet_list: 1 из 1 · длинная с замечанием · у убранной строки нет: 1 из 1`;
  });

  await stepTalk("непрерывный режим: сессия называет отдых инструментом session_rest — в срок машина будит её новым ходом, а по команде условия — раньше срока; человека конец хода не зовёт", async () => {
    const s = await t.session({ name: "cm-rest", persist: Date.now() + 3_600_000 });
    /** Назвать отдых и дождаться пробуждения — n-го. */
    const rested = async (n: number, text: string, extra: Record<string, unknown>) => {
      const { records } = await s.turn(script(TOOLS.fleet("session_rest", { to: s.callsign, text, ...extra }), say("отдыхаю")));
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

  await stepTalk("справка прочитана: сессия по просьбе читает страницу практик — инструмент вернул её текст", async () => {
    // что вернул инструмент — из записи его результата в ленте
    const a = answerOf((await child.turn(script(tool("ReadMcpResourceTool", { server: "fleet", uri: "fleet://guide/practices" }), say("прочитано")))).records, "ReadMcpResourceTool");
    if (a.refused || !a.text.includes("session_remove")) throw new Failed("справка: " + a.text.slice(0, 120));
    return `знаков справки ${a.text.length}`;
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
    if (!a.has(name) || !a.has("message")) throw new Failed(`в ответе нет ${a.has(name) ? "инструмента message" : "позывного " + name}`);
    return `названы ${name} и message`;
  });

  // страница, открытая после разговора, читает его из истории флота: без ClickHouse читать нечего
  if (!t.lacks("clickhouse")) await stepTalk("карточки входящего от флота стоят в разговоре ведущей на выложенной странице", async () => {
    const page = await t.page({ console: true });
    await page.goto(t.base + "/#/work/" + parent.callsign);
    await t.wait("карточка входящего от флота в ленте ведущей", () => page.locator(".pcard").first().count());
    let cards: string[] = [];
    for (const [w, h, scheme] of [[1280, 900, "light"], [390, 844, "dark"]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.emulateMedia({ colorScheme: scheme });
      // прокрутка к карточке ждёт, пока она встанет на место в новой раскладке
      await page.locator(".pcard").first().scrollIntoViewIfNeeded();
      cards = await page.locator(".pcard").evaluateAll((els: Element[]) => els.map((e) => `${e.getAttribute("aria-label")} [${e.className.replace("pcard ", "")}]`));
      await page.screenshot({ path: path.join(t.shots(), `cards-${w}-${scheme}.png`) });
    }
    if (!cards.length) throw new Failed("карточек входящего нет");
    return `карточек ${cards.length}: ${[...new Set(cards)].join("; ").slice(0, 160)}`;
  });
});

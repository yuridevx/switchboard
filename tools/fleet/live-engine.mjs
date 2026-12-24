// Сьют фич движка сессии: node tools/fleet/live-engine.mjs <флот> <устройство> <машина>
// Один набор проверок против нейтрального договора — записей разговора и запросов флота: тело одно, харнес — параметр (SB2_HARNESS,
// по умолчанию claude; ключ и модель пробных сессий — SB2_KEY и SB2_MODEL). Проверка не знает ни сообщений Claude SDK, ни событий ACP.
// Фича — шаг; номер фичи (Ф2, Ф11) — из дизайна «Gemini во флоте: один разговор, любые харнесы».
// Части (SB2_PART): turn — ход, инструменты, расход; input — ввод посреди хода; ask — разрешения; life — жизнь процесса;
// points — память проекта на ходу и точки хода модулей (идёт во флоте в коробке: память проекта — её репозиторий проектов);
// acts — действия над разговором: шаг на действие договора — оно исполнено либо харнес отказал со словами причины из записи своего движка
// (идёт во флоте в коробке: память проекта — её репозиторий проектов);
// effort — уровень усилия из каталога модели: выбор уровня по правилу договора принят, ход идёт на нём (Codex — параметр, agy — модель линии);
// video — видео из файлов сообщения: файл дошёл до папки сессии, настоящая модель ответила по его содержимому (идёт на живом флоте:
// двойник модели видео не смотрит).
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { CALL_REPLY, effortPick, effortsOf, fleetTool, PROC_FILES } from "@sb/protocol";
import { PROJECT as DOCS, TAG as DOCS_TAG } from "../box/docs.mjs";
import { MEMORY } from "../box/github.mjs";
import { answerOf, callOf, callsOf, check, Failed, resultOf, Strayed, TOOLS } from "./harness.mjs";
import { PUZZLE, said, say, turn as script } from "./turn.mjs";

// инструменты харнеса для родов действий — таблица обвязки: ею же обвязка держит ход на шаге сценария
const H = TOOLS;

const short = (v, n = 90) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);
/** Записи ответа со счётом токенов — по одной на вызов модели. */
const counted = (records) => records.filter((r) => r.kind === "out" && r.usage);

await check(async (t) => {
  const { tag, machine } = t;
  const partTurn = t.only("turn"), partInput = t.only("input"), partAsk = t.only("ask"), partLife = t.only("life"), partPoints = t.only("points"), partActs = t.only("acts"), partVideo = t.only("video"), partEffort = t.only("effort");

  /* ===== ход, инструменты, расход ===== */
  let s;
  await partTurn("Ф25 версия закреплена: машина называет версию харнеса", async () => {
    const sdk = (await t.must("fleet.list", { machine })).machines.find((m) => m.name === machine)?.sdk;
    if (!sdk) throw new Failed("машина версию харнеса не назвала");
    return sdk;
  });

  await partTurn("Ф1 ход: входящее, ответ и конец хода — записи с местами подряд; после хода сессия свободна", async () => {
    s = await t.session({ name: "eng" });
    const uuid = await s.send(script(say("слово-" + tag)));
    const reply = await s.ended(uuid);
    const all = await s.records();
    // нужные записи хода есть и стоят по порядку: своё входящее, за ним ответ, за ответом конец хода. Сколько записей даст модель — не предмет шага
    const asked = all.find((r) => r.kind === "in" && r.id === uuid), end = reply.end;
    const out = asked && all.find((r) => r.kind === "out" && r.seq > asked.seq && r.seq < end.seq);
    if (!asked || !out) throw new Failed(`записи хода: ${all.map((r) => r.kind).join(" ")}`);
    if (all.some((r, i) => r.seq !== i + 1)) throw new Failed(`места не подряд: ${all.map((r) => r.seq).join(" ")}`);
    if (end.stop !== "done" || !end.text) throw new Failed(`конец хода: ${short(end)}`);
    reply.named();
    if (!said(String(end.text), tag)) throw new Failed(`модель слово назвала, а в записи конца хода его нет: ${short(end)}`);
    // конец хода и состояние «свободна» — два события: строку ждём сигналом, а не читаем один раз
    await s.idle();
    return `входящее ${asked.seq} · ответ ${out.seq} · конец хода ${end.seq} · места 1…${all.length}`;
  });

  await partTurn("Ф2 инструмент: вызов с родом «команда» и командой во входе, за ним результат с тем же номером", async () => {
    const word = "эхо-" + tag;
    const { records } = await s.turn(script(H.command("echo " + word), say("готово")));
    // свой вызов — по роду и входу: какой он по счёту в ходе, решает модель
    const call = callOf(records, `команды с «${word}»`, (c) => c.kind === "command" && String(c.input.command).includes(word));
    const res = resultOf(records, call.id);
    if (!res || res.error || !res.text.includes(word)) throw new Failed(`результат вызова ${call.id}: ${short(res)}`);
    // результат стоит после записи вызова
    if (!(res.seq > records.find((r) => r.kind === "out" && r.parts.some((p) => p.t === "call" && p.id === call.id)).seq)) throw new Failed("результат раньше вызова");
    return `${call.tool} → ${call.kind} · ${short(res.text, 40)}`;
  });

  await partTurn("Ф3 роды действий: правка с путём и содержимым, чтение с путём, поиск со словом; инструмент без общего рода — «прочее» с именем и входом", async () => {
    const file = `${s.cwd}/kinds-${tag}.txt`;
    const { records } = await s.turn(script(H.write(file, "род " + tag), H.read(file), H.search("род " + tag, s.cwd), H.fleet("fleet_list", { machine }), say("готово")));
    const calls = callsOf(records);
    // свой вызов — по инструменту и входу: модель и харнес могут позвать лишнее (поиск отложенного инструмента, ещё одно чтение). Инструмент выбирает
    // модель, род ему ставит харнес: командой оболочки она вправе сделать любое из трёх, а поиска и чтения инструментом у харнеса может и не быть —
    // у Codex их нет вовсе, Claude Code на Linux вместо Grep подменяет grep оболочки (24 дек. 2026)
    const by = (step, kind, fits, text) => {
      const c = calls.find((c) => c.tool === step.tool && fits(c.input)) ?? callOf(records, `${step.tool} со своим входом`, (c) => c.kind === "command" && String(c.input.command).includes(text));
      if (c.kind !== kind && !(c.kind === "command" && (H.shell || c.tool !== step.tool))) throw new Failed(`${c.tool}: род «${c.kind}», а должен «${kind}» · ${short(c.input, 200)}`);
      return c;
    };
    const named = `kinds-${tag}.txt`, mine = (i) => String(i.path).endsWith(named);
    const edit = by(H.write(file, ""), "edit", mine, named);
    by(H.read(file), "read", mine, named);
    by(H.search("", ""), "search", (i) => String(i.query ?? i.command).includes("род " + tag), "род " + tag);
    const other = callOf(records, "fleet_list", (c) => fleetTool(c.tool) === "fleet_list");
    if (other.kind !== "other") throw new Failed(`прочее: ${short(other)}`);
    if (other.input.machine !== machine) throw new Strayed(`fleet_list позван с другим входом: ${short(other.input)}`);
    if (edit.kind !== "edit") throw new Strayed(`файл записан командой оболочки, а не правкой: ${short(edit.input)}`);
    if (edit.input.content !== H.written("род " + tag)) throw new Strayed(`в файл записано не то, что просили: ${short(edit.input, 200)}`);
    await t.wait("правка файла на диске машины", async () => (await s.file(`kinds-${tag}.txt`)) === H.written("род " + tag));
    return calls.map((c) => `${c.tool} → ${c.kind}`).join(" · ");
  });

  await partTurn("Ф4 инструменты флота: вызов дошёл серверу с пропуском и позывным сессии — адресат получил сообщение от неё", async () => {
    const peer = await t.session({ name: "eng-peer" });
    const word = "привет-" + tag;
    const { records } = await s.turn(script(H.fleet("message", { to: peer.callsign, text: script(say(word)) }), say("отправлено")));
    const sent = answerOf(records, "message");
    if (sent.refused) throw new Failed(`сервер инструментов отказал: ${short(sent.text, 160)}`);
    // отправителя сервер берёт из заголовка позывного, а не из слов модели; текст просьбы она вправе пересказать: сверяется с её же вызовом
    if (sent.call.input.to !== peer.callsign) throw new Strayed(`сообщение послано не тому: ${sent.call.input.to}`);
    const got = await t.wait(`входящее от ${s.callsign} у ${peer.callsign}`, async () => (await peer.records()).find((r) => r.kind === "in" && r.from === s.callsign));
    return `${fleetTool(sent.call.tool)} · у адресата запись ${got.seq} от ${got.from}`;
  });

  // с этим сессия приходит на поручение: процесса ещё не было, а первый же шаг — инструменты флота. Разом — потому что процессы одного харнеса
  // делят папку данных: agy, открывая разговоры вместе, терял инструменты, которых нет под рукой (23 дек. 2026, agy 1.6.1)
  await partTurn("Ф4а первая задача: четыре сессии открыты разом, и первый же ход каждой пишет соседу и зовёт инструмент не под рукой", async () => {
    const peer = await t.session({ name: "eng-cold" });
    const word = "старт-" + tag, turn = script(H.fleet("fleet_list", { machine }), H.fleet("message", { to: peer.callsign, text: script(say(word)) }), say("отправлено"));
    const cold = await Promise.all([1, 2, 3, 4].map((n) => t.session({ name: `eng-cold${n}`, prompt: turn })));
    for (const c of cold) for (const tool of ["fleet_list", "message"]) {
      const got = answerOf(c.first.records, tool, (i) => tool !== "message" || i.to === peer.callsign);
      if (got.refused) throw new Failed(`${c.callsign}, ${tool} первым ходом: ${short(got.text, 160)}`);
    }
    await t.wait(`сообщения четырёх у ${peer.callsign}`, async () => { const from = new Set((await peer.records()).filter((r) => r.kind === "in").map((r) => r.from)); return cold.every((c) => from.has(c.callsign)); });
    return `${cold.length} сессии · у адресата сообщения от каждой`;
  });

  // что дошло до модели, называет только она сама: утверждение — за двойником, он читает настоящий запрос харнеса.
  // На флоте записи «добавка дошла» нет — шаг там не идёт
  if (t.lacks("mind")) await partTurn("Ф5 добавка к промпту: слова машины о флоте дошли до модели", async () => {
    const text = (await s.turn(script(say("{в контексте Ты во флоте Switchboard как}")))).scripted;
    if (!text.includes(s.callsign)) throw new Failed(`модель добавки не видит: ${short(text)}`);
    return short(text);
  });

  // свойство: правила работы с флотом видны модели у любого харнеса — инструкциями сервера или добавкой
  if (t.lacks("mind")) await partTurn("правила флота видны модели: поручение и необратимое", async () => {
    const heads = ["- task ticket=", "- Необратимое — по слову человека об этом самом деле"];
    for (const head of heads) {
      const text = (await s.turn(script(say(`{в контексте ${head}}`)))).scripted;
      if (!text.startsWith(head)) throw new Failed(`модель не видит строки «${head}»: ${short(text)}`);
    }
    return `строк ${heads.length}`;
  });

  await partTurn("Ф13 расход вызова: запись ответа со счётом несёт модель и токены входа и выхода", async () => {
    const { records } = await s.turn(script(H.command("echo расход"), say("готово")));
    // харнес, который называет токены каждого вызова модели, даёт запись со счётом на вызов; харнес, который называет их только за ход
    // (agy), — одну на ход. Сколько вызовов модель сделала в ходе и на каком месте стоит запись со счётом — не предмет шага;
    // «один счёт на ответ модели» держит эталон переводчика на стенде: здесь число вызовов решает модель, а прокси пишет и служебные вызовы харнеса
    const outs = counted(records);
    if (!outs.length) throw new Failed("в ходе нет записи ответа со счётом токенов");
    for (const r of outs) if (!r.model || !(r.usage.in > 0) || !(r.usage.out > 0)) throw new Failed(`счёт вызова: ${short({ model: r.model, usage: r.usage })}`);
    return `записей со счётом в ходе ${outs.length} · ${outs[0].model} · вход ${outs[0].usage.in}, выход ${outs[0].usage.out}${outs[0].usage.cached !== undefined ? `, из кэша ${outs[0].usage.cached}` : ""}`;
  });

  // чьё: дизайн «Размышление в истории» — у ответа число токенов размышления, часть выхода, и текст; читает их история флота, а не файл машины
  if (!t.lacks("clickhouse")) await partTurn("размышление: в истории флота у ответа число токенов размышления — часть выхода — и его текст", async () => {
    const { records, end } = await s.turn(PUZZLE);
    const from = records[0].seq;
    const outs = (await s.history(end.seq)).records.filter((r) => r.kind === "out" && r.seq >= from && r.seq <= end.seq);
    const seen = short(outs.map((r) => ({ usage: r.usage, parts: r.parts.map((p) => `${p.t} ${p.text?.length ?? 0}`) })), 300);
    const told = outs.find((r) => r.usage?.think > 0);
    if (!told && outs.some((r) => r.usage?.think === 0)) throw new Strayed(`модель над задачей не размышляла: ${seen}`);
    if (!told) throw new Failed(`числа размышления у ответа нет: ${seen}`);
    if (told.usage.think > told.usage.out) throw new Failed(`размышление больше выхода: ${seen}`);
    const text = outs.flatMap((r) => r.parts).filter((p) => p.t === "think").map((p) => p.text).join("\n").trim();
    // настоящая подписка ChatGPT отдаёт сводку рассуждения не в каждом ходе, хотя Host просит её всегда (проба 22 дек. 2026, gpt-6.3-astra: при 563 токенах
    // рассуждения есть, при 600 нет): от неё проверка ждёт только число
    if (!text && (t.lacks("mind") || process.env.SB2_HARNESS !== "codex")) throw new Failed(`текста размышления нет: ${seen}`);
    return `размышление ${told.usage.think} из ${told.usage.out} токенов · ${text ? `текст ${text.length} знаков` : "сводку провайдер не дал"}`;
  });

  await partTurn("Ф14 вызовы через прокси: каждый вызов модели прошёл через прокси машины и назвал сессию и ключ", async () => {
    // ответ модели даёт одну запись со счётом, прокси пишет строку на вызов — ответов и служебных вызовов харнеса: строк не меньше, чем записей
    const calls = counted(await s.records()).length;
    let seen = 0;
    const lines = await t.wait("строки вызовов в журнале машины", async () => {
      const got = (await t.journal({ session: s.callsign, limit: 400 })).filter((l) => l.msg === "call" && (l.status ?? 200) < 400);
      seen = got.length;
      return got.length >= calls && got;
    }, () => `строк вызовов ${seen}, записей ответа со счётом ${calls}`);
    const keys = [...new Set(lines.map((l) => l.key ?? l.account))];
    if (keys.some((k) => !k)) throw new Failed("вызов без названного ключа или аккаунта");
    return `вызовов модели ${calls}, строк прокси ${lines.length} · ${keys.join(", ")}`;
  });

  /** Идущие работы сессии — как их видит страница: снимок живого при подписке на ленту. */
  const works = async (s) => ((await t.must("session.watch", { to: s.callsign })).live ?? []).filter((l) => l.t === "task" && !l.end);

  /* ===== ввод посреди хода ===== */
  let q;
  await partInput("Ф7 прерывание: ход посреди долгой команды кончается «прерван», команда снята с ним; следующий ход принят и отвечен", async () => {
    q = await t.session({ name: "eng-in" });
    const hold = await q.hold();
    await t.must("session.call", { to: q.callsign, method: "interrupt" });
    const { end } = await q.ended(hold.uuid);
    if (end.stop !== "interrupted") throw new Failed(`конец прерванного хода: ${short(end)}`);
    // ворота закрыты: кончить команду может только прерывание
    await t.wait("команды прерванного хода среди работ нет", async () => !(await works(q)).length);
    await t.must("session.unwatch", { to: q.callsign });
    const next = await q.turn(script(say("дальше-" + tag)));
    if (next.end.stop !== "done") throw new Failed(`следующий ход: ${short(next.end)}`);
    next.named();
    return `прерван → следующий ход кончен на месте ${next.end.seq}`;
  });

  // сценарий субагенту даёт двойник модели: настоящая модель строк сценария вложенному разговору дословно не передаёт
  if (H.detached && t.lacks("mind")) await partInput("прерывание с фоном: ход прерван, фоновый субагент и фоновая команда идут дальше и снимаются по номеру; с живым фоном процесс по остановке выходит сам", async () => {
    const s = await t.session({ name: "eng-fon" }), g = t.gate(machine, s.cwd), bg = t.gate(machine, s.cwd), fore = t.gate(machine, s.cwd);
    const uuid = await s.send(script(H.detached("fon", script(H.command(g.command()), say("субагент кончил"))), H.background(bg.command()), H.command(fore.command()), say("не дойдёт")));
    // долгая команда самого субагента — тоже работа: нужные узнаются по роду и по вызову, а не по счёту
    const callOf = async (id) => callsOf(await s.records()).find((c) => String(c.input?.command).includes(id));
    const mine = async () => { const w = await works(s), call = (await callOf(bg.id))?.id; return { agent: w.find((l) => l.agent), command: call && w.find((l) => l.bg && l.call === call) }; };
    await t.wait("субагент и команда — идущие фоновые работы, ход — у долгой команды", async () => { const w = await mine(); return w.agent && w.command && (await callOf(fore.id)); });
    await t.must("session.call", { to: s.callsign, method: "interrupt" });
    // пока субагент жив, строка сессии — «работает» и после конца хода: конец читается записью
    const end = await t.wait("конец прерванного хода", async () => { const all = await s.records(); return all.slice(all.findIndex((r) => r.id === uuid) + 1).find((r) => r.kind === "end"); });
    if (end.stop !== "interrupted") throw new Failed(`конец прерванного хода: ${short(end)}`);
    const left = await mine();
    if (!left.agent || !left.command) throw new Failed(`после прерывания нет ${left.agent ? "фоновой команды" : "субагента"}: ${short(await works(s))}`);
    await t.must("session.call", { to: s.callsign, method: "taskStop", args: [left.command.id] });
    await t.wait("команды среди работ нет, субагент идёт", async () => { const w = await mine(); return !w.command && w.agent?.id === left.agent.id; });
    await t.must("session.unwatch", { to: s.callsign });
    await t.must("session.stop", { to: s.callsign });
    const late = (await t.journal({ session: s.callsign, level: "warn", limit: 50 })).find((l) => l.msg === "stop_late");
    if (late) throw new Failed(`остановка с живым субагентом: ${late.why}`);
    return "прерван, две работы целы · команда снята по номеру · с живым субагентом процесс вышел сам";
  });

  await partInput("Ф8 второе сообщение посреди хода: оба взяты и дошли до конца хода, записи входящих — в порядке ввода", async () => {
    const hold = await q.hold(say("первое-" + tag));
    const word = "second-" + tag;
    const second = await q.send(script(say(word)));
    const first = await hold.release();
    const next = await q.ended(second);
    const all = await q.records();
    const a = all.find((r) => r.kind === "in" && r.id === hold.uuid), b = all.find((r) => r.kind === "in" && r.id === second);
    if (!a || !b || !(a.seq < b.seq)) throw new Failed(`входящие: первое на месте ${a?.seq}, второе на месте ${b?.seq}`);
    if (process.env.SB2_HARNESS === "agy" && (next.end.seq !== first.end.seq || all.filter((r) => r.kind === "in" && r.id === second).length !== 1)) throw new Failed(`уточнение не в одном ходе: ${first.end.seq}, ${next.end.seq}`);
    if (first.end.stop !== "done") throw new Failed(`конец хода за первым сообщением: ${short(first.end)}`);
    if (next.end.stop !== "done") throw new Failed(`конец хода за вторым сообщением: ${short(next.end)}`);
    // agy: уточнение взято до конца первого хода — это видно по записям; только оно несло эту метку
    if (process.env.SB2_HARNESS === "agy") first.named(word);
    return `места входящих ${a.seq} и ${b.seq}, конец хода за вторым — ${next.end.seq}`;
  });

  // чьё: pmx6r0757-w1266 — у Claude Code список взятого кончается на 64 номерах за ход, и слова сверх него пропадали из разговора. О каждом взятом программа
  // говорит событием, которого в объявлениях SDK нет: пропадёт оно с новой версией — покажет этот шаг. Предел — только у этой программы; Antigravity к тому же
  // уводит команду, на которой стоит ход, в фон через 10 секунд, и на медленном раннере ход кончался раньше семидесятой отправки
  if (t.lacks("mind") && (process.env.SB2_HARNESS ?? "claude") === "claude") await partInput("семьдесят сообщений посреди одного хода: все в разговоре, по порядку", async () => {
    const hold = await q.hold(), words = Array.from({ length: 70 }, (_, i) => `слово-${i + 1}-${tag}`), ids = [];
    for (const w of words) ids.push(await q.send(w));
    await hold.release();
    let got = [];
    await t.wait("семьдесят слов в разговоре", async () => {
      got = (await q.records()).filter((r) => r.kind === "in" && ids.includes(r.id)).map((r) => r.text);
      return got.length === ids.length || (await q.row()).state === "idle";
    }, () => `в разговоре ${got.length} из ${ids.length}`);
    await q.idle();
    got = (await q.records()).filter((r) => r.kind === "in" && ids.includes(r.id)).map((r) => r.text);
    if (String(got) !== String(words)) throw new Failed(`в разговоре ${got.length} из ${words.length}, нет: ${short(words.filter((w) => !got.includes(w)))}`);
    return `в разговоре ${got.length} из ${words.length}`;
  });

  await partInput("Ф9 срочное сообщение: идущий ход прерван, срочное взято следующим и отвечено", async () => {
    const hold = await q.hold();
    const urgent = await q.send(script(say("срочно-" + tag)), { priority: "now" });
    const first = await q.ended(hold.uuid);
    if (first.end.stop !== "interrupted") throw new Failed(`идущий ход не прерван: ${short(first.end)}`);
    const next = await q.ended(urgent);
    if (next.end.stop !== "done") throw new Failed(`срочное не отвечено: ${short(next.end)}`);
    const all = await q.records();
    const cut = all.find((r) => r.kind === "end" && r.seq === first.end.seq), taken = all.find((r) => r.kind === "in" && r.id === urgent);
    if (!(taken.seq > cut.seq)) throw new Failed(`срочное на месте ${taken.seq}, конец прерванного хода — ${cut.seq}`);
    next.named();
    return `прерван на месте ${cut.seq}, срочное — ${taken.seq}`;
  });

  await partInput("письмо «к сведению»: свободной сессии хода не начинает; уходит с ближайшим сообщением — модель видит оба письма целиком, хода по-прежнему один", async () => {
    await q.idle();
    const ends = async () => (await q.records()).filter((r) => r.kind === "end").length, had = await ends(), words = ["alpha-" + tag, "omega-" + tag], ids = [];
    for (const w of words) ids.push(await q.send(`Итог: ${w}.`, { priority: "quiet" }));
    const feed = await q.records();
    if (feed.some((r) => ids.includes(r.id)) || (await q.row()).state !== "idle") throw new Failed("письмо начало ход");
    const got = await q.turn(t.lacks("mind") ? script(say(words.map((w) => `{в контексте ${w}}`).join(" | "))) : "Назови одной строкой слова из двух последних писем «Итог».");
    const all = await q.records(), at = ids.map((id) => all.findIndex((r) => r.id === id));
    if (at.some((i) => i < 0) || (await ends()) !== had + 1) throw new Failed(`записи писем на местах ${at}, ходов стало на ${(await ends()) - had} больше`);
    for (const w of words) got.named(w);
    return `писем 2, ход 1, записи на местах ${at.map((i) => all[i].seq)}`;
  });

  /* ===== разрешения ===== */
  /** Файл на диске — тот, что записал этот вызов: слова в нём модель выбирает сама. */
  const wrote = (x, name, call) => t.wait(`файл ${name} на диске машины — как в вызове`, async () => { const text = (await x.file(name)).trim(); return text && JSON.stringify(call.input).includes(JSON.stringify(text).slice(1, -1)); });
  /** Вызов хода с файлом name; не сделан — поступок модели. */
  const doing = (records, name) => callOf(records, `с файлом ${name}`, (c) => JSON.stringify(c.input).includes(name));
  /** Вопрос человеку о действии с файлом name: строка сессии. Ход u кончен без вопроса — действия модель не делала либо о нём не спросили. */
  const question = (x, u, name) => t.wait("вопрос в строке сессии", async () => {
    const r = await x.row();
    if (r?.ask) return r;
    const all = await x.records(), at = all.findIndex((c) => c.id === u);
    await x.alive(u, all);
    if (at >= 0 && all.slice(at).some((c) => c.kind === "end")) throw new Failed(`действие без вопроса: ${short(doing(all.slice(at + 1), name))}`);
  });
  /** Ход с действием, на которое нужен ответ человека: дождаться вопроса, ответить, дождаться конца хода. */
  const asked = async (x, name, answer) => {
    const u = await x.send(script(H.asks(`${x.cwd}/${name}`, "ок " + tag), say("сделано")));
    const { ask } = await question(x, u, name);
    // вопрос несёт номер вызова из записи ответа: по нему страница находит карточку
    const call = callsOf(await x.records()).find((c) => c.id === ask.id);
    if (!call) throw new Failed(`вызова с номером вопроса ${ask.id} среди записей нет`);
    if (!JSON.stringify(call.input).includes(name)) throw new Strayed(`вопрос не о том действии: ${short(call.input)}`);
    await t.must("answer", { to: x.callsign, ask: ask.id, answer });
    // модель может спросить ещё раз (после отказа — то же действие другим способом): каждому новому вопросу — тот же ответ
    let last = ask.id;
    await t.wait("вопрос снят и ход закончен", async () => {
      const r = await x.row();
      if (r?.ask && r.ask.id !== last) {
        last = r.ask.id;
        await t.must("answer", { to: x.callsign, ask: last, answer });
      }
      return r && !r.ask && r.state === "idle";
    });
    const turn = await x.ended(u);
    return { ask, call, turn };
  };
  let a;
  await partAsk("Ф11 разрешение: вопрос с номером вызова; «да» — действие выполнено; «нет» — не выполнено, модель получила отказ", async () => {
    a = await t.session({ name: "eng-ask", mode: "ask" });
    const yes = await asked(a, `yes-${tag}.txt`, "allow");
    if (!yes.ask.to) throw new Failed("вопрос не назвал, кому он задан (ask.to)");
    await wrote(a, `yes-${tag}.txt`, yes.call);
    const no = await asked(a, `no-${tag}.txt`, "deny");
    const refused = resultOf(no.turn.records, no.call.id);
    if (!refused?.error) throw new Failed(`отказ до модели не дошёл: ${short(refused)}`);
    // гарантия флота: отказ записан — отказанное действие файла не оставило
    if ((await a.file(`no-${tag}.txt`)) !== "") throw new Failed("после «нет» действие выполнено");
    // итоги вопросов в разговоре: сначала «да», потом «нет»; сколько раз модель спросила — не предмет шага
    const marks = (await a.records()).filter((r) => r.kind === "mark" && r.what === "answer").map((r) => r.asked.answer);
    if (!/^allow( allow)*( deny)+$/.test(marks.join(" "))) throw new Failed(`итоги вопросов в разговоре: ${marks.join(" ")}`);
    return `вопросы ${yes.ask.kind}, адресат ${yes.ask.to}: да — файл записан; нет — ${short(refused.text, 50)}`;
  });

  /** Процессы, которые машина подняла этой сессии после строки журнала at: времена запусков, новые первыми. Без at — последние: ответ несёт не
   *  больше предела строк, и общий счёт на длинном журнале убывал бы. */
  const launches = async (s, at) => (await t.journal({ session: s.callsign, ...(at ? { since: at + 1 } : {}) })).filter((x) => x.msg === "launch").map((x) => x.t);
  /** Процесс сессии убит, как его убила бы ОС. */
  const kill = async (s) => {
    const { serial } = await s.row();
    // записи процессов — в папке флота на машине; её называет SB_HOME, а нет — место по умолчанию. Читается одна, своя: чужие сессии уходят, пока
    // папку перебирают, и файла уже нет
    const r = await t.must("shell.run", { to: "@" + machine, shell: "node", wait: 30, script: `
      import fs from "node:fs"; import os from "node:os"; import path from "node:path";
      const dir = path.join(process.env.SB_HOME ?? path.join(os.homedir(), ".switchboard2", ${JSON.stringify(t.fleet)}), "procs");
      const r = JSON.parse(fs.readFileSync(path.join(dir, ${JSON.stringify(PROC_FILES.record.replace("{id}", serial))}), "utf8"));
      process.kill(r.pid, "SIGKILL"), console.log("убит", r.pid);` });
    if (r.code) throw new Failed(`процесс не убит: ${short(r.out, 200)}`);
    return r.out.trim();
  };
  await partAsk("процесс убит, пока ход ждал ответа человека: новый один, ход сам не продолжается; действие не выполнено", async () => {
    const h = await t.session({ name: "eng-held", mode: "ask" }), file = `held-${tag}.txt`;
    await question(h, await h.send(script(H.asks(`${h.cwd}/${file}`, "ок " + tag), say("сделано"))), file);
    const [was] = await launches(h), killed = await kill(h);
    await t.wait("новый процесс готов", async () => (await launches(h, was)).length === 1 && (await h.row())?.state === "idle");
    const { end } = await h.turn(script(say("жива")));
    const news = (await h.records()).filter((r) => r.kind === "in" && r.tag?.kind === "news").length;
    if (end.stop !== "done" || news) throw new Failed(`следующий ход: ${short(end)}; ходов, начатых вестью: ${news}`);
    if ((await h.file(file)) !== "") throw new Failed("действие без ответа человека выполнено");
    return `${killed} · ходов без человека 0`;
  });

  await partAsk("Ф12 «разрешено всё»: то же действие — вопросов нет, действие выполнено", async () => {
    const free = await t.session({ name: "eng-all" });
    const { records } = await free.turn(script(H.asks(`${free.cwd}/all-${tag}.txt`, "ок " + tag), say("сделано")));
    await wrote(free, `all-${tag}.txt`, doing(records, `all-${tag}.txt`));
    const marks = (await free.records()).filter((r) => r.kind === "mark" && r.what === "answer").length;
    if (marks || (await free.row())?.ask) throw new Failed(`вопросов человеку ${marks}`);
    return "вопросов 0";
  });

  await partAsk("режимы разрешений: каждый либо стоит в документе и у харнеса, либо отказан со словами причины", async () => {
    const got = [];
    for (const mode of ["plan", "edits", "auto", "ask"]) {
      const r = await t.call("session.update", { to: a.callsign, patch: { mode } });
      let now = (await a.row()).spec.mode;
      // ответ на правку приходит раньше, чем её строка доходит до картины флота
      if (r.ok) await t.wait(`режим ${mode} в документе сессии`, async () => (now = (await a.row()).spec.mode) === mode, () => `режим ${mode} принят, а в документе ${now}`);
      if (!r.ok && !(r.error === "not_supported" && r.why)) throw new Failed(`режим ${mode}: ${r.error} ${short(r.why ?? "")}`);
      if (!r.ok && now === mode) throw new Failed(`режим ${mode} отказан, а в документе стоит`);
      // «правки без вопросов» — на ходу у того же процесса: правка файла прошла, а вопроса человеку не было
      if (r.ok && mode === "edits") {
        const { records } = await a.turn(script(H.write(`${a.cwd}/edits-${tag}.txt`, "ок " + tag), say("сделано")));
        if (records.some((x) => x.kind === "mark" && x.what === "answer")) throw new Failed("в режиме «правки без вопросов» о правке спросили");
        const edit = doing(records, `edits-${tag}.txt`);
        if (edit.kind !== "edit") throw new Strayed(`файл записан не правкой: ${edit.tool}`);
        await wrote(a, `edits-${tag}.txt`, edit);
      }
      got.push(`${mode} — ${r.ok ? "стоит" : "отказ с причиной"}`);
    }
    return got.join(" · ");
  });

  // у Codex инструмент вопроса есть только в его режиме плана, которого app-server не отдаёт
  if (H.question && t.lacks("mind")) await partAsk("вопрос модели человеку: встаёт вопросом с вариантами, ответ доходит до модели словами", async () => {
    const sent = await a.send(script(H.question("Город?", ["riga-" + tag, "vilnius-" + tag]), say("выбрано: {итог 1}")));
    const ask = await t.wait("вопрос в строке сессии", async () => (await a.row())?.ask);
    if (ask.kind !== "question" || ask.options?.length !== 2) throw new Failed(`вопрос: ${short(ask, 200)}`);
    await t.must("answer", { to: a.callsign, ask: ask.id, answer: { answers: { "Город?": "vilnius-" + tag } } });
    const reply = await a.ended(sent);
    if (!reply.has("vilnius-" + tag)) throw new Failed(`ответ до модели не дошёл · ${reply.quote}`);
    return `вопрос «${ask.text}» · ответ у модели`;
  });

  // agy хода субагентов клиенту не шлёт (движок, «чего agy не несёт»): показать нечего
  if (H.helper && t.lacks("mind")) await partAsk("субагент: его команда и слова — записями под вызовом, которым он запущен; итог вызова — его последнее слово", async () => {
    const s = await t.session({ name: "eng-sub" }), word = "sub-" + tag;
    const uuid = await s.send(script(H.helper("probe", script(H.command("echo " + word), say("final-" + tag))), say("главный кончил")));
    await s.ended(uuid);
    const call = await t.wait("вызов субагента", async () => (await s.records()).flatMap((r) => (r.kind === "out" && !r.under ? r.parts : [])).find((p) => p.t === "call" && p.kind === "agent"));
    const all = await t.wait("итог субагента", async () => { const rs = await s.records(); return rs.some((r) => r.kind === "tool" && r.id === call.id && String(r.text).includes("final-" + tag)) && rs; });
    const his = all.filter((r) => r.under === call.id);
    if (!his.some((r) => r.kind === "tool" && String(r.text).includes(word))) throw new Failed(`итога команды субагента под вызовом нет: ${short(his.map((r) => r.kind))}`);
    const counts = his.flatMap((r) => (r.kind === "out" && r.usage ? [r.usage.out] : []));
    if (!counts.length) throw new Failed("счёта вызовов субагента нет");
    // начало ответа двойник, как и провайдер, называет единицей: такой счёт — не итог вызова
    if (counts.some((n) => n <= 1)) throw new Failed(`выход вызова субагента — начало ответа, а не итог: ${short(counts)}`);
    return `записей субагента ${his.length} · выход по вызовам: ${counts.join(", ")}`;
  });

  /* ===== точки хода модулей ===== */
  /** Строка журнала машины о сессии от модуля памяти: why — после чего память встала во ввод. */
  const memoryLine = (s, why) => t.wait(`строка журнала «память: ${why}» о ${s.callsign}`, async () =>
    (await t.journal({ session: s.callsign })).find((l) => l.msg === "memory" && l.why === why));
  let p;
  await partPoints("Ф23 память проекта у новой сессии: первый ход видит её — строка индекса с записью проекта и строка скила в контексте модели; тот же скил — в меню «/»", async () => {
    p = await t.session({ name: "eng-pt", project: DOCS, tags: [DOCS_TAG] });
    const line = await memoryLine(p, "start");
    const reply = await p.turn(script(say("{в контексте Стенд коробки} · {в контексте " + MEMORY.skillAbout + "}")));
    if (!reply.has(MEMORY.stand)) throw new Failed(`строки индекса с записью проекта в контексте модели нет · ${reply.quote}`);
    // чьё: дизайн «Скилы — одна система на все модели»: строка одна у любого харнеса, меню «/» берёт список у памяти, а не у программы модели
    if (!reply.has(MEMORY.skill)) throw new Failed(`строки скила в контексте модели нет · ${reply.quote}`);
    const { skills } = await t.must("memory.skills", { to: p.callsign });
    if (!skills.some((k) => k.name === MEMORY.skill && k.about === MEMORY.skillAbout)) throw new Failed(`скила ${MEMORY.skill} в меню нет: ${skills.map((k) => k.name).join(", ").slice(0, 300)}`);
    return `${p.callsign} · записей ${line.records} · скилов ${skills.length}`;
  });

  // чьё: дизайн «Память проекта — папка в git», секция «Память приходит сообщением»: новое посреди хода модель видит до его конца — на любом харнесе
  await partPoints("память изменилась, пока ход стоит на шаге: модель видит новое до конца этого хода", async () => {
    const held = await p.hold(say("{в контексте Поздняя запись коробки}"));
    // у сессии сменили теги: память целиком встаёт во ввод заново — теперь с записью под новым тегом
    await t.must("session.update", { to: p.callsign, patch: { tags: [DOCS_TAG, MEMORY.lateTag] } });
    await memoryLine(p, "tags");
    const reply = await held.release();
    if (!reply.has(MEMORY.late)) throw new Failed(`вложение, положенное посреди хода, до конца этого хода модель не увидела · ${reply.quote}`);
    return "запись под новым тегом названа в том же ходе";
  });

  // чьё: слово владельца 22 дек. — «система не дает закончить ход без решения»; правила — договор «Поручение»
  await partPoints("поручение: ход без решения возвращён один раз, второй конец отдаёт его поручившей; назвала срок — держит; остановили — вернулось с причиной", async () => {
    const giver = await t.session({ name: "eng-give", project: DOCS }), taker = await t.session({ name: "eng-take", project: DOCS });
    const act = async (fields) => {
      const done = answerOf((await giver.turn(script(H.fleet("board_do", fields), say("поручено")))).records, "board_do");
      if (done.refused) throw new Failed(`board_do ${fields.do}: ${short(done.text, 200)}`);
      return JSON.parse(done.text);
    };
    const back = (id, line) => t.wait(`поручение ${id} вернулось: ${line}`, async () => {
      const { ticket } = await t.must("board.get", { ticket: id });
      return ticket.holder === giver.callsign && ticket.lines.some((l) => l.text.includes(line)) && ticket;
    });
    // двойник о поручении не решает: отвечает «ок» и на задачу, и на возвращённый ход
    const { id } = await act({ do: "post", to: taker.callsign, title: `Проба поручения ${tag}`, gist: "Ответить на задачу", ready: "ответ на задачу" });
    await back(id, "ход дважды кончился без решения");
    const bounced = (await t.journal({ session: taker.callsign })).filter((l) => l.msg === "work" && l.kind === "errand");
    if (bounced.length !== 1) throw new Failed(`ход возвращён раз: ${bounced.length}, а должен один`);
    await t.wait("ответ на поручение во вводе поручившей", async () => (await giver.records()).some((r) => r.kind === "in" && r.tag?.kind === "result" && r.tag.ticket === id));
    // второй круг: держатель называет срок — ход кончается, поручение у него; его остановили — вернулось с причиной
    await act({ do: "give", ticket: id, to: taker.callsign, line: "ещё раз", machine: script(H.fleet("board_do", { do: "add", ticket: id, in: "1h", or: "верну как есть" }), say("жду")) });
    await t.wait("срок назван, поручение у держателя", async () => { const { ticket } = await t.must("board.get", { ticket: id }); return ticket.holder === taker.callsign && ticket.term; });
    await taker.idle();
    await t.must("session.stop", { to: taker.callsign });
    await back(id, "сессия остановлена");
    await t.must("board.do", { do: "close", ticket: id, outcome: "dropped", line: "проба кончена" });
    return `${id}: возвращён ход 1 раз · ушла держательница — поручение у ${giver.callsign}`;
  });
  await partPoints("Н9 запрет перед инструментом: модуль запретил действие — вызов не исполнен, причина запрета дошла до модели, строка следа модуля", async () => {
    // человек говорит с сессией — убрать себя она не вправе: вызов останавливает точка «перед инструментом» модуля работы
    const refusal = await p.refusal(H.fleet("session_remove", { to: p.callsign, after_turn: true }));
    if (!refusal.includes("Сессия не убрана")) throw new Failed(`причины запрета нет в итоге вызова: ${short(refusal, 200)}`);
    await t.wait("строка следа модуля работы", async () => (await t.journal({ session: p.callsign })).find((l) => l.msg === "work" && l.kind === "human"));
    if (!(await p.row())) throw new Failed("запрещённый вызов убрал сессию");
    return short(refusal, 80);
  });

  /* ===== жизнь процесса ===== */
  let l;
  // «помнит сказанное» утверждается за двойником модели; на флоте шаг утверждает состояние: записи прошлого на месте, ход после подъёма принят и кончен
  await partLife("Ф17 своя память и Ф24 остановка свободной сессии: процесс остановлен и поднят — разговор на месте, ход принят и кончен", async () => {
    l = await t.session({ name: "eng-life" });
    const word = "память-" + tag;
    await l.turn(script(H.command("echo " + word), say("запомнил")));
    await t.must("session.stop", { to: l.callsign });
    await t.wait("сессия остановлена", async () => (await l.row())?.state === "stopped");
    await t.must("session.start", { to: l.callsign });
    await l.idle();
    const reply = await l.turn(script(say("слово: {прошлый итог}")));
    if (reply.end.stop !== "done") throw new Failed(`ход после запуска: ${short(reply.end)}`);
    // запись результата команды прошлого хода — в том же разговоре
    const kept = answerOf(await l.records(), H.command("").tool, (i) => JSON.stringify(i).includes(word));
    if (!kept.text.includes(word)) throw new Failed(`записи прошлого хода после запуска нет: ${short(kept.text)}`);
    if (t.lacks("mind") && !said(reply.scripted, tag)) throw new Failed(`после запуска слово не названо: ${short(reply.scripted)}`);
    return `ход после запуска кончен на месте ${reply.end.seq}`;
  });

  // память харнеса едет файлами: снимок точки встаёт в другую папку, харнес открывает разговор по ним. Хранилище блоков — R2
  /* ===== действия над разговором: одно действие — один шаг, на любом харнесе ===== */
  // Действие исполнено — шаг сверяет его след в записях разговора и журнале машины. Харнес его не умеет — отказ not_supported со словами
  // причины: шаг зелёный и называет причину. Молчаливый отказ и отказ другим словом — красный.
  // Репозитория проектов нет (SB2_WITHOUT=github; у прода — определения проекта docs): действия идут на проекте проверок, а возврат памяти
  // проекта после очистки и сжатия не проверяется
  const bare = t.lacks("github");
  let act;
  const memoryAgain = (why) => memoryLine(act, why);
  /** Отказ «харнес не умеет» со словами причины; иначе — ничего. */
  const unable = (r) => (!r.ok && r.error === "not_supported" && r.why ? String(r.why) : undefined);

  await partActs("действие «очистить»: разговор начат заново — отметка очистки в записях, память проекта целиком приходит снова и видна модели нового разговора", async () => {
    act = await t.session({ name: "eng-acts", ...(bare ? {} : { project: DOCS, tags: [DOCS_TAG] }) });
    await act.turn(script(say("начали-" + tag)));
    const r = await t.call("session.rewind", { to: act.callsign });
    const no = unable(r);
    if (no) return `отказ с причиной: ${short(no, 160)}`;
    if (!r.ok) throw new Failed(`очистка: ${r.error} ${short(r.why ?? "")}`);
    await t.wait("отметка очистки в записях разговора", async () => (await act.records()).some((x) => x.kind === "mark" && x.what === "clear"));
    // пустой разговор харнес не сжимает: следующему шагу нужен ход после очистки
    if (bare) { await act.turn(script(say("заново-" + tag))); return `ушло ходов ${r.result.gone} · память проекта не проверена: репозитория проектов нет`; }
    const line = await memoryAgain("clear");
    // память нового разговора видна модели: строка индекса записи проекта — в её контексте
    const reply = await act.turn(script(say("{в контексте Стенд коробки}")));
    await t.saw(act, reply, MEMORY.stand);
    return `ушло ходов ${r.result.gone} · память заново: записей ${line.records}`;
  });

  await partActs("действие «сжать»: в записях отметка сжатия, память проекта целиком приходит снова — либо харнес отказал со словами причины", async () => {
    const r = await t.call("session.call", { to: act.callsign, method: "compact" });
    const no = unable(r);
    if (no) return `отказ с причиной: ${short(no, 160)}`;
    if (!r.ok) throw new Failed(`сжатие: ${r.error} ${short(r.why ?? "")}`);
    const m = await t.wait("отметка сжатия в записях разговора", async () => (await act.records()).find((x) => x.kind === "mark" && x.what === "compact"));
    // сводку Claude Code и agy в потоке не отдают: движок берёт её из памяти разговора — у отметки должен быть текст. У Codex она зашифрована
    if (process.env.SB2_HARNESS !== "codex" && !m.text) throw new Failed("у отметки сжатия нет текста сводки");
    const line = bare ? undefined : await memoryAgain("compact");
    return `отметка сжатия${m.text ? ` со сводкой, ${m.text.length} знаков` : ""} · ${line ? `память заново: записей ${line.records}` : "память проекта не проверена: репозитория проектов нет"}`;
  });

  // у настоящей модели разговор до порога не довести; у Claude Code и Codex сжатие по порогу — то же событие, что по просьбе
  if (t.lacks("mind") && process.env.SB2_HARNESS === "agy" && !bare) await partActs("agy сжал разговор сам: окно полно — отметка сжатия, и память проекта целиком стоит в следующем ходе", async () => {
    const compacts = async () => (await act.records()).filter((r) => r.kind === "mark" && r.what === "compact"), marks = async () => (await compacts()).length;
    const before = await marks();
    // окно названо полным ответом первого хода; сжимает agy на обращении второго — его ответ уже идёт по сводке
    await act.turn(script(say("занято 900000")));
    await act.turn(script(say("после сводки")));
    await t.wait("отметка сжатия по порогу", async () => (await marks()) > before);
    await act.idle();
    const reply = await act.turn(script(say("{в контексте Стенд коробки}")));
    if (!reply.has(MEMORY.stand)) throw new Failed(`после сжатия по порогу строки индекса с записью проекта в контексте модели нет · ${reply.quote}`);
    const got = (await marks()) - before;
    if (got !== 1) throw new Failed(`отметок сжатия ${got}, ожидалась одна`);
    if (!(await compacts()).at(-1).text) throw new Failed("у отметки сжатия по порогу нет текста сводки");
    return "отметка одна, со сводкой · память видна модели следующего хода";
  });

  // модель с окном меньше разговора есть только у двойника коробки: на живом флоте такой разговор — сотни тысяч токенов.
  // У Antigravity шага нет: на модели с маленьким окном agy 1.5.31 ход не начинает вовсе — и с запуска, и после смены («maxMessageTokens
  // must be positive, got 0»: проба в коробке 16 дек., окно 64 тыс. — отказ, 200 тыс. — работает), а разговор больше 200 тыс. токенов
  // проверка не набирает. Смена на лету между окнами 1 млн и 200 тыс. в обе стороны у него проходит
  if (t.lacks("mind") && process.env.SB2_HARNESS !== "agy") await partActs("смена на модель с окном меньше разговора: сначала сжатие прежней моделью, потом смена — сессия отвечает", async () => {
    // разговор заметно больше окна маленькой модели, а после сжатия — меньше: длинный вывод команды уходит со сжатием. Сжатый разговор
    // больше окна смену не получает — это держит эталон стенда; здесь проверяется путь, которым смена проходит
    // вывод длиннее 30 тыс. знаков Claude Code убирает в файл: два вывода по 25 тыс.
    for (const n of [1, 2]) await act.turn(script(H.command(`node -e "process.stdout.write(String(7).repeat(25000))"`), say(`длинный вывод ${n} получен`)));
    await act.idle();
    const row = await act.row(), size = row.cache?.size ?? 0, { key, model } = row.spec;
    const small = (await t.must("keys.models", { name: key })).models.find((m) => m.window && m.window < size);
    if (!small) throw new Failed(`в каталоге ${key} нет модели с окном меньше разговора (${size} токенов)`);
    const marks = async () => (await act.records()).filter((r) => r.kind === "mark" && r.what === "compact").length;
    const before = await marks();
    const u = await t.must("session.update", { to: act.callsign, patch: { model: small.id } });
    if (!(u.later ?? []).includes("model")) throw new Failed(`смена на ${small.id} не отложена до сжатия: ${short(u)}`);
    await t.wait("отметка сжатия в записях разговора", async () => (await marks()) > before);
    await t.wait(`модель в документе сессии — ${small.id}`, async () => (await act.row())?.spec.model === small.id);
    const reply = await act.turn(script(H.command("echo 99"), say("после смены")));
    const out = answerOf(reply.records, H.command("").tool);
    if (out.refused || !out.text.includes("99")) throw new Failed(`команда хода на ${small.id} не вернула «99»: ${short(out.text)}`);
    // дальше сьют идёт на прежней модели
    await t.must("session.update", { to: act.callsign, patch: { model } });
    return `разговор ${size} токенов, окно ${small.id} — ${small.window} · сжат и переведён · команда хода: ${out.text.trim()}`;
  });

  // вопросы о живом разговоре без аргументов: у каждого — ответ по форме договора либо отказ со словами причины из записи движка.
  // Claude Code умеет их все, и часть зовётся вне публичных типов SDK: отказ «не умеет» у него — метод пропал при обновлении SDK, это красный
  const all = (process.env.SB2_HARNESS ?? "claude") === "claude";
  const ASKS = ["commands", "contextUsage", "mcpStatus", "permissionRules", "hooks", "agents", "status", "tasks"];
  await partActs(`вопросы о разговоре (${ASKS.length}): у каждого действия судьба — ответ по форме договора либо отказ харнеса со словами причины`, async () => {
    const fate = [], lost = [];
    for (const method of ASKS) {
      const r = await t.call("session.call", { to: act.callsign, method });
      const no = unable(r);
      if (no && !all) fate.push(`${method} — отказ`);
      else if (r.ok && CALL_REPLY[method].safeParse(r.result).success) fate.push(`${method} — ответ`);
      else lost.push(`${method}: ${short(r.ok ? r.result : `${r.error} ${r.why ?? ""}`, 120)}`);
    }
    if (lost.length) throw new Failed(`действий без судьбы ${lost.length}: ${lost.join("; ")}`);
    return fate.join(", ");
  });

  /** Сколько ходов в памяти харнеса у разговора сессии: показ отката без названного сообщения — число называет сам харнес. */
  const remembered = async (callsign) => (await t.must("session.rewind", { to: callsign, dry: true })).gone;
  /** Входящие сообщения разговора по порядку. */
  const incoming = async (x) => (await x.records()).filter((r) => r.kind === "in" && r.id);

  await partActs("действие «откатить к сообщению»: сообщение и всё после него ушли из памяти харнеса, сессия ведёт разговор дальше", async () => {
    await act.turn(script(say("первое-" + tag)));
    await act.turn(script(say("второе-" + tag)));
    const before = await remembered(act.callsign);
    const second = (await incoming(act)).at(-1);
    // показ с файлами — запрос страницы: файлы харнес возвращает либо называет, почему нет; отката разговора это не касается
    const shown = await t.must("session.rewind", { to: act.callsign, upto: second.id, files: true, dry: true });
    if (!shown.files && !shown.nofiles) throw new Failed(`показ отката о файлах молчит: ${short(shown)}`);
    const r = await t.call("session.rewind", { to: act.callsign, upto: second.id });
    const no = unable(r);
    if (no) return `отказ с причиной: ${short(no, 160)}`;
    if (!r.ok) throw new Failed(`откат: ${r.error} ${short(r.why ?? "")}`);
    await act.idle();
    const after = await remembered(act.callsign);
    if (!(r.result.gone > 0 && after < before)) throw new Failed(`в памяти харнеса было ходов ${before}, откат назвал ${r.result.gone}, осталось ${after}`);
    const reply = await act.turn(script(say("дальше-" + tag)));
    if (reply.end.stop !== "done") throw new Failed(`ход после отката: ${short(reply.end)}`);
    return `в памяти харнеса было ходов ${before}, ушло ${r.result.gone}, осталось ${after}; ход после отката кончен; файлы: ${shown.nofiles ? `отказ — ${short(shown.nofiles, 100)}` : "возвращаются"}`;
  });

  /** Есть ли сообщение в памяти харнеса: место отката к нему харнес находит в ней самой. */
  const holds = async (x, id) => {
    const r = await t.call("session.rewind", { to: x.callsign, upto: id, dry: true });
    if (!r.ok && r.error !== "not_found") throw new Failed(`место сообщения в памяти ${x.callsign}: ${r.error} ${short(r.why ?? "")}`);
    return r.ok;
  };
  /** Модель сессии не видит сказанного после места (cut) и видит сказанное до него (kept). Двойник модели цитирует свой контекст — судим о каждом
   *  слове. Настоящая модель метку, которую помнит, может и не назвать: на вопрос о ней она ответила «нет», рассудив, что это просьба, а не метка
   *  (23 дек. 2026, w1214), — её молчание не доказывает ничего. Названная метка после места доказывает: случайный код взять больше неоткуда.
   *  Что в памяти, на любом флоте говорит сам харнес: holds и remembered. */
  const seen = async (x, kept, cut) => {
    if (t.lacks("mind")) {
      for (const w of [...kept, ...cut]) {
        const has = (await x.turn(script(say(`{в контексте ${w}}`)))).has(w);
        if (has !== kept.includes(w)) throw new Failed(`слово ${kept.includes(w) ? "до места модель не видит" : "после места модель видит"}: ${w}`);
      }
      return "слова до места модель видит, после места — нет";
    }
    const reply = await x.turn("В этом разговоре я просила тебя ответить текстом-меткой. Такие метки начинаются на «kept-» или на «cut-», дальше идёт код. Напиши одной строкой целиком каждую метку, которая есть в разговоре. Метку, которой в разговоре нет, не придумывай.");
    const leak = cut.filter((w) => reply.has(w));
    if (leak.length) throw new Failed(`модель назвала сказанное после места: ${leak} · ${reply.quote}`);
    return `из ${kept.length} слов до места модель назвала ${kept.filter((w) => reply.has(w)).length}, после места — ни одного`;
  };

  await partActs("действие «копия до места»: новая сессия ведёт свой разговор с памятью исходного до названного места — что было после места, в ней нет; исходный разговор цел", async () => {
    // слова — со своими случайными кодами, не с меткой прогона: метка стоит в имени и папке копии, и слово «после места» модель могла бы
    // собрать из неё, не помня разговора
    const code = () => randomBytes(3).toString("hex");
    const kept = "kept-" + code(), cut = "cut-" + code();
    await act.turn(script(say(kept)));
    await act.turn(script(say(cut)));
    const whole = await remembered(act.callsign);
    const [before, last] = (await incoming(act)).slice(-2);
    // копия до записи перед последним входящим: оно и ответ на него в копию не идут
    const r = await t.call("session.open", { to: "@" + machine, spec: { name: "eng-copy" + tag }, source: { session: act.callsign, upto: last.seq - 1 } });
    const no = unable(r);
    if (no) return `отказ с причиной: ${short(no, 160)}`;
    if (!r.ok) throw new Failed(`копия: ${r.error} ${short(r.why ?? "")}`);
    const copy = t.own(r.result.callsign, act.cwd);
    await copy.idle();
    const eyes = await seen(copy, [kept], [cut]);
    // после хода: Claude пишет память копии с первым её ходом. По числу ходов копию с исходной не сверить: у сжатого разговора Claude считает
    // исходной и сказанное до сводки, а в память копии оно не идёт
    if (!(await holds(copy, before.id))) throw new Failed(`сообщения перед местом в памяти копии нет · ${eyes}`);
    if (await holds(copy, last.id)) throw new Failed(`сообщение после места в памяти копии есть · ${eyes}`);
    const theirs = await remembered(act.callsign);
    if (theirs !== whole) throw new Failed(`исходный разговор изменился: было ${whole} сообщений, стало ${theirs}`);
    return `${r.result.callsign}: в памяти копии сообщение до места есть, после места нет; исходный разговор цел (${whole}); ${eyes}`;
  });

  // разговор после отката — в новом файле, а точка снята до него: на Codex файл, которым точка встаёт рядом, пишет Host в форме этого выпуска
  // программы (host/src/core/engine/codex-memory.ts). Сменился выпуск и форма — шаг красный здесь
  if (!t.lacks("r2")) await partActs("возврат к точке на той же машине: разговор откатили и повели иначе — точка возвращает своё, сказанное после неё ушло, ход после возврата кончен", async () => {
    const code = () => randomBytes(3).toString("hex");
    const kept = "kept-" + code(), late = "kept-" + code(), cut = "cut-" + code();
    const b = await t.session({ name: "eng-back" });
    await b.turn(script(say(kept)));
    await b.turn(script(say(late)));
    await b.idle();
    const saved = await t.must("points.save", { to: b.callsign, label: "сьют движка" });
    const was = await remembered(b.callsign);
    const { serial } = await b.row();
    t.defer(`точки сессии ${b.callsign}`, (go) => go("points.delete", { serial }));
    const r = await t.call("session.rewind", { to: b.callsign, upto: (await incoming(b)).at(-1).id });
    if (!r.ok && !unable(r)) throw new Failed(`откат: ${r.error} ${short(r.why ?? "")}`);
    await b.idle();
    // ходов после отката больше, чем ушло: по числу видно, чья память вернулась
    for (const w of [cut, "cut-" + code()]) await b.turn(script(say(w)));
    await b.idle();
    const other = await remembered(b.callsign);
    if (other === was) throw new Failed(`ходов в памяти и в точке, и после отката ${was}: по числу их не различить`);
    // новая память сохранена раньше возврата: сессии сохраняются сами, и точка до отката уже не в последней записи архива
    await t.must("points.save", { to: b.callsign });
    await t.must("session.stop", { to: b.callsign });
    await t.wait("сессия остановлена", async () => (await b.row())?.state === "stopped");
    const back = await t.must("session.open", { to: "@" + machine, spec: {}, source: { session: b.callsign, point: saved.point } });
    if (back.callsign !== b.callsign || back.failed) throw new Failed(`возврат: ${short(back)}`);
    await b.idle();
    const has = await remembered(b.callsign);
    if (has !== was) throw new Failed(`в памяти ходов ${has}, а в точке их было ${was}; перед возвратом — ${other}`);
    return `точка ${saved.point}: ходов в памяти ${other} → ${has}, как в точке; ${await seen(b, [kept, late], [cut])}`;
  });

  await partActs("действие «остановить задачу»: фоновая команда хода видна идущей работой сессии и останавливается по её номеру — либо харнес отказал со словами причины", async () => {
    if (!H.background) {
      const no = unable(await t.call("session.call", { to: act.callsign, method: "taskStop", args: ["нет"] }));
      if (!no) throw new Failed("харнес без фоновых команд на «остановить задачу» не отказал словами причины");
      return `отказ с причиной: ${short(no, 160)}`;
    }
    // команда стоит на воротах, которых проверка не открывает: кончить её может только остановка
    const g = t.gate(machine, act.cwd);
    const { records } = await act.turn(script(H.background(g.command()), say("запустила-" + tag)));
    const call = callOf(records, "фоновой команды", (c) => c.kind === "command" && String(c.input.command).includes(g.id));
    if (call.input.run_in_background === false) throw new Strayed("команда запущена не в фоне");
    await act.idle();
    const work = await t.wait("фоновая команда — идущая работа сессии после конца хода", async () => (await works(act)).find((l) => l.call === call.id));
    const r = await t.call("session.call", { to: act.callsign, method: "taskStop", args: [work.id] });
    if (!r.ok) throw new Failed(`остановка работы ${work.id}: ${r.error} ${short(r.why ?? "")}`);
    await t.wait("работы у сессии больше нет", async () => !(await works(act)).some((l) => l.id === work.id));
    await t.must("session.unwatch", { to: act.callsign });
    return `работа ${work.id}${work.bg ? " в фоне" : ""} остановлена`;
  });

  if (!t.lacks("r2")) await partLife("Ф18 память переносится файлами: сессия убрана, разговор открыт из точки в другой папке — первая запись — отметка «открыт памятью», ход принят и кончен", async () => {
    const word = "файлами-" + tag;
    const a = await t.session({ name: "eng-mem" });
    await a.turn(script(H.command("echo " + word), say("запомнил")));
    const last = (await a.records()).at(-1);
    const saved = await t.must("points.save", { to: a.callsign, label: "сьют движка" });
    await t.must("session.remove", { to: a.callsign });
    await t.wait("сессия убрана", async () => !(await a.row()));
    const cwd = `${await t.tmp(machine)}/mem-${tag}`;
    const r = await t.must("session.open", { to: "@" + machine, spec: { name: "eng-mem2" + tag, cwd }, mkdir: true, source: { talk: last.talk } });
    if (!r.callsign) throw new Failed("разговор не открыт: " + short(r));
    const b = t.own(r.callsign, cwd);
    await b.idle();
    const first = (await b.records())[0];
    if (first?.kind !== "mark" || first.what !== "open" || first.way !== "memory" || first.from !== last.talk || first.upto !== last.seq) throw new Failed(`первая запись: ${short(first, 200)}; точка ${saved.point} — запись ${last.seq} разговора ${last.talk}`);
    // на флоте: ход после отметки принят и кончен; слово из прошлого разговора называет двойник модели
    const reply = await b.turn(script(say("слово: {прошлый итог}")));
    if (reply.end.stop !== "done") throw new Failed(`ход открытого разговора: ${short(reply.end)}`);
    if (t.lacks("mind") && !said(reply.scripted, tag)) throw new Failed(`слово не названо: ${short(reply.scripted)}`);
    return `${r.callsign} · из разговора ${first.from} до записи ${first.upto} · ход кончен на месте ${reply.end.seq}`;
  });

  await partLife("процесс убит посреди хода: новый один, узнаёт об этом одним вводом и доводит ход; разговор цел", async () => {
    const [was] = await launches(l), hold = await l.hold();
    await hold.still();
    const killed = await kill(l);
    let all = [];
    // раньше вести стоит обычный конец хода — он успел кончиться между сверкой и убийством
    const news = await t.wait("весть о смерти процесса взята в ход", async () => (all = await l.records()).slice(all.findIndex((r) => r.id === hold.uuid) + 1).find((r) => (r.kind === "in" && r.tag?.kind === "news") || (r.kind === "end" && r.stop === "done")));
    if (!news.text?.includes("завершился посреди хода")) throw new Failed(`процесс убит не посреди хода: ${short(news)}`);
    // команда хода ждёт ворот: проверит модель, прошла ли она, или запустит снова, решает она — ход кончается и так, и так
    await hold.open();
    const end = await t.wait("ход, начатый вестью, кончен", async () => (all = await l.records()).find((r) => r.kind === "end" && r.seq > news.seq));
    if (end.stop !== "done") throw new Failed(`ход после смерти процесса: ${short(end)}`);
    if (!all.some((r) => r.kind === "in" && r.id === hold.uuid) || all.some((r, i) => r.seq !== i + 1)) throw new Failed(`записи: ${all.map((r) => r.kind).join(" ")}`);
    const born = (await launches(l, was)).length;
    if (born !== 1) throw new Failed(`новых процессов: ${born}`);
    await l.idle();
    return `${killed} · весть на месте ${news.seq}, конец хода ${end.seq}`;
  });

  await partLife("Ф24 остановка посреди хода: ход прерван записью конца хода, процесс вышел", async () => {
    const hold = await l.hold();
    await t.must("session.stop", { to: l.callsign });
    await t.wait("сессия остановлена", async () => (await l.row())?.state === "stopped");
    const all = await l.records();
    const at = all.findIndex((r) => r.kind === "in" && r.id === hold.uuid);
    const end = all.slice(at + 1).find((r) => r.kind === "end");
    if (at < 0 || end?.stop !== "interrupted") throw new Failed(`конец остановленного хода: ${short(end ?? "записи конца хода нет")}`);
    return `конец хода на месте ${end.seq} — «прерван»`;
  });

  /* ===== уровень усилия из каталога модели ===== */
  // Дизайн «Усилие у каждого харнеса»: уровни модели называет каталог её провайдера. Уровень — SB2_EFFORT (Codex — «ultra»); не назван —
  // другой уровень модели (у линии Antigravity — соседняя модель). Что пишется в документ, решает правило договора effortPick, а не проверка
  await partEffort("усилие: уровень из каталога модели принят по правилу договора, ход идёт на нём", async () => {
    const e = await t.session({ name: "eng-eff" });
    const { key, model } = (await e.row()).spec;
    const { models } = await t.must("keys.models", { name: key });
    const levels = effortsOf(models, model);
    if (!levels.length) throw new Failed(`у ${model} в каталоге ${key} уровней нет`);
    const level = process.env.SB2_EFFORT ?? levels.find((l) => l.model !== model)?.level ?? levels.at(-1).level;
    const patch = effortPick(models, model, level);
    if (!patch) throw new Failed(`у ${model} нет уровня ${level}: ${levels.map((l) => l.level).join(", ")}`);
    await t.must("session.update", { to: e.callsign, patch });
    await t.wait(`документ ${e.callsign}: ${short(patch)}`, async () => { const spec = (await e.row())?.spec ?? {}; return Object.entries(patch).every(([k, v]) => spec[k] === v); });
    const reply = await e.turn(script(say("уровень-" + tag)));
    if (reply.end.stop !== "done") throw new Failed(`ход на уровне ${level}: ${short(reply.end)}`);
    reply.named();
    return `${model}: уровни ${levels.map((l) => l.level).join(", ")} · ${level} → ${short(patch)} · ход прошёл`;
  });

  /* ===== видео из файлов сообщения ===== */
  // Ролик проверки (tools/fleet/fixtures/clip.mp4, 6 с): три сцены по 2 с — жёлтая с двумя белыми квадратами, фиолетовая с четырьмя,
  // голубая с одним. Ответ «241» не выводится ни из имени файла, ни из вопроса: назвать его может только модель, которая видео посмотрела.
  // Названное исключение правила живых проверок: шаг идёт только на флоте и читает слова настоящей модели — как метку
  if (!t.lacks("mind")) await partVideo("видео: файл сообщения дошёл до папки сессии, модель ответила по его содержимому", async () => {
    const bytes = fs.readFileSync(new URL("./fixtures/clip.mp4", import.meta.url));
    const v = await t.session({ name: "eng-vid" });
    const file = await t.put("clip.mp4", bytes);
    const reply = await v.turn("Посмотри видео uploads/clip.mp4. В нём три сцены подряд, в каждой — белые квадраты на цветном фоне. Ответь одним числом из трёх цифр: сколько квадратов в первой, второй и третьей сцене, цифры слитно. Посмотреть видео не можешь — ответь словом «не вижу» и назови, что вернул инструмент; не угадывай.", { files: [file] });
    // загрузка: в папке сессии лежит тот же файл — по размеру глазами машины
    const size = await t.node(machine, `const p=${JSON.stringify(v.cwd + "/uploads/clip.mp4")};process.stdout.write(String(fs.existsSync(p)?fs.statSync(p).size:-1))`);
    if (Number(size) !== bytes.length) throw new Failed(`файл в папке сессии: ${size} байт, отправлено ${bytes.length}`);
    // обработка: число квадратов по сценам
    if (reply.end.stop !== "done") throw new Failed(`видео не разобрано: ${short(reply.end)}`);
    // «не вижу» — видео до модели не дошло; названы другие числа — дошло, а сосчитала она неверно
    if (!reply.has("241") && !/\d{3}/.test(String(reply.end.text))) throw new Failed(`видео до модели не дошло: ${reply.quote}`);
    reply.named("241");
    return `файл ${size} байт в папке сессии · сцены названы верно`;
  });
});

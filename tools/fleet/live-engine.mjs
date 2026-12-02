// Сьют фич движка сессии: node tools/fleet/live-engine.mjs <флот> <устройство> <машина>
// Один набор проверок против нейтрального договора — записей разговора и запросов флота: тело одно, харнес — параметр (SB2_HARNESS,
// по умолчанию claude; ключ и модель пробных сессий — SB2_KEY и SB2_MODEL). Проверка не знает ни сообщений Claude SDK, ни событий ACP.
// Фича — шаг; номер фичи — из дизайна «Gemini во флоте: один разговор, любые харнесы» (docs/designs/v2-gemini/test-plan/suite-engine.md).
// Части (SB2_PART): turn — ход, инструменты, расход; input — ввод посреди хода; ask — разрешения; life — жизнь процесса;
// points — точки хода модулей (идёт во флоте в коробке: проект с уставом документов — её).
import { fleetTool } from "@sb/protocol";
import { FOLDER as DOCS_FOLDER, KIND as DOCS_KIND, PLACE as DOCS_PLACE, PROJECT as DOCS, TAG as DOCS_TAG } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { answerOf, callsOf, check, resultOf, TOOLS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

// инструменты харнеса для родов действий — таблица обвязки: ею же обвязка держит ход на шаге сценария
const H = TOOLS;

const short = (v, n = 90) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);
const kinds = (records) => records.map((r) => r.kind).join(" ");
/** Записи ответа со счётом токенов — по одной на вызов модели. */
const counted = (records) => records.filter((r) => r.kind === "out" && r.usage);

await check(async (t) => {
  const { tag, machine } = t;
  const partTurn = t.only("turn"), partInput = t.only("input"), partAsk = t.only("ask"), partLife = t.only("life"), partPoints = t.only("points");

  /* ===== ход, инструменты, расход ===== */
  let s, sdk;
  await partTurn("Ф25 версия закреплена: машина называет версию харнеса", async () => {
    sdk = (await t.must("fleet.list", { machine })).machines.find((m) => m.name === machine)?.sdk;
    if (!sdk) throw new Error("машина версию харнеса не назвала");
    return sdk;
  });

  await partTurn("Ф1 ход: входящее, ответ и конец хода — записи с местами подряд; после хода сессия свободна", async () => {
    s = await t.session({ name: "eng" });
    const { end } = await s.turn(script(say("слово-" + tag)));
    const all = await s.records();
    if (kinds(all) !== "in out end") throw new Error(`записи хода: ${kinds(all)}`);
    if (all.some((r, i) => r.seq !== i + 1)) throw new Error(`места не подряд: ${all.map((r) => r.seq).join(" ")}`);
    if (end.stop !== "done" || !String(end.text).includes("слово-" + tag)) throw new Error(`конец хода: ${short(end)}`);
    if ((await s.row())?.state !== "idle") throw new Error("после хода сессия не свободна");
    return `${kinds(all)} · места 1…${all.length}`;
  });

  await partTurn("Ф2 инструмент: вызов с родом «команда» и командой во входе, за ним результат с тем же номером", async () => {
    const word = "эхо-" + tag;
    const { records } = await s.turn(script(H.command("echo " + word), say("готово")));
    const call = callsOf(records)[0];
    if (!call || call.kind !== "command" || !String(call.input.command).includes(word)) throw new Error(`вызов: ${short(call)}`);
    const res = resultOf(records, call.id);
    if (!res || res.error || !res.text.includes(word)) throw new Error(`результат вызова ${call.id}: ${short(res)}`);
    // результат стоит после записи вызова
    if (!(res.seq > records.find((r) => r.kind === "out" && r.parts.some((p) => p.t === "call" && p.id === call.id)).seq)) throw new Error("результат раньше вызова");
    return `${call.tool} → ${call.kind} · ${short(res.text, 40)}`;
  });

  await partTurn("Ф3 роды действий: правка с путём и содержимым, чтение с путём, поиск со словом; инструмент без общего рода — «прочее» с именем и входом", async () => {
    const file = `${s.cwd}/kinds-${tag}.txt`;
    const { records } = await s.turn(script(H.write(file, "род " + tag), H.read(file), H.search("род " + tag, s.cwd), H.fleet("fleet_list", { machine }), say("готово")));
    const calls = callsOf(records);
    const by = (kind) => calls.find((c) => c.kind === kind);
    // харнес может сам позвать служебный инструмент (поиск отложенного инструмента): «прочее» ищем по имени инструмента флота
    const edit = by("edit"), read = by("read"), search = by("search"), other = calls.find((c) => fleetTool(c.tool) === "fleet_list");
    if (!edit || !String(edit.input.path).endsWith(`kinds-${tag}.txt`) || edit.input.content !== "род " + tag) throw new Error(`правка: ${short(edit)}`);
    if (!read || !String(read.input.path).endsWith(`kinds-${tag}.txt`)) throw new Error(`чтение: ${short(read)}`);
    if (!search || search.input.query !== "род " + tag) throw new Error(`поиск: ${short(search)}`);
    if (!other || other.kind !== "other" || other.input.machine !== machine) throw new Error(`прочее: ${short(other ?? calls.map((c) => c.tool))}`);
    if ((await s.file(`kinds-${tag}.txt`)) !== "род " + tag) throw new Error("правка файла не дошла до диска");
    return calls.map((c) => `${c.tool} → ${c.kind}`).join(" · ");
  });

  await partTurn("Ф4 инструменты флота: вызов дошёл серверу с пропуском и позывным сессии — адресат получил сообщение от неё", async () => {
    const peer = await t.session({ name: "eng-peer" });
    const word = "привет-" + tag;
    const { records } = await s.turn(script(H.fleet("message", { to: peer.callsign, text: script(say(word)) }), say("отправлено")));
    const sent = answerOf(records, "message");
    if (sent.refused) throw new Error(`сервер инструментов отказал: ${short(sent.text, 160)}`);
    // отправителя сервер берёт из заголовка позывного, а не из слов модели
    const got = await t.wait(`входящее от ${s.callsign} у ${peer.callsign}`, async () => (await peer.records()).find((r) => r.kind === "in" && r.from === s.callsign && r.text.includes(word)));
    return `${fleetTool(sent.call.tool)} · у адресата запись ${got.seq} от ${got.from}`;
  });

  await partTurn("Ф5 добавка к промпту: слова машины о флоте дошли до модели", async () => {
    const { text } = await s.turn(script(say("{в контексте Ты во флоте Switchboard как}")));
    if (!text.includes(s.callsign)) throw new Error(`модель добавки не видит: ${short(text)}`);
    return short(text);
  });

  await partTurn("Ф13 расход вызова: запись ответа несёт модель и токены входа и выхода; счёт — не больше одного на вызов модели", async () => {
    const before = counted(await s.records()).length;
    const { records } = await s.turn(script(H.command("echo расход"), say("готово")));
    const outs = counted(records);
    // вызовов модели в ходе два: ответ с вызовом команды и ответ текстом. Харнес, который называет токены каждого вызова, даёт две записи со счётом;
    // харнес, который называет их только за ход (agy: счёт несёт ответ на ход), — одну, на последнем ответе
    if (outs.length < 1 || outs.length > 2) throw new Error(`записей ответа со счётом ${outs.length}, вызовов модели в ходе 2`);
    if (!records.at(-2) || records.at(-2).kind !== "out" || !records.at(-2).usage) throw new Error("последний ответ хода без счёта токенов");
    for (const r of outs) if (!r.model || !(r.usage.in > 0) || !(r.usage.out > 0)) throw new Error(`счёт вызова: ${short({ model: r.model, usage: r.usage })}`);
    return `вызовов до хода ${before}, в ходе ${outs.length} · ${outs[0].model} · вход ${outs[0].usage.in}, выход ${outs[0].usage.out}${outs[0].usage.cached !== undefined ? `, из кэша ${outs[0].usage.cached}` : ""}`;
  });

  await partTurn("Ф14 вызовы через прокси: каждый вызов модели прошёл через прокси машины и назвал сессию и ключ", async () => {
    const calls = counted(await s.records()).length;
    let seen = 0;
    const lines = await t.wait("строки вызовов в журнале машины", async () => {
      const got = (await t.must("machine.journal", { to: "@" + machine, session: s.callsign, limit: 400 })).lines.filter((l) => l.msg === "call" && (l.status ?? 200) < 400);
      seen = got.length;
      return got.length >= calls && got;
    }, () => `строк вызовов ${seen}, записей ответа со счётом ${calls}`);
    const keys = [...new Set(lines.map((l) => l.key ?? l.account))];
    if (keys.some((k) => !k)) throw new Error("вызов без названного ключа или аккаунта");
    return `вызовов модели ${calls}, строк прокси ${lines.length} · ${keys.join(", ")}`;
  });

  await partTurn("Ф25 версия закреплена: после ходов версия харнеса та же", async () => {
    const now = (await t.must("fleet.list", { machine })).machines.find((m) => m.name === machine)?.sdk;
    if (now !== sdk) throw new Error(`версия была ${sdk}, стала ${now}`);
    return now;
  });

  /* ===== ввод посреди хода ===== */
  let q;
  await partInput("Ф7 прерывание: ход посреди долгой команды кончается «прерван»; следующий ход принят и отвечен", async () => {
    q = await t.session({ name: "eng-in" });
    const hold = await q.hold();
    await t.must("session.call", { to: q.callsign, method: "interrupt" });
    const { end } = await q.ended(hold.uuid);
    if (end.stop !== "interrupted") throw new Error(`конец прерванного хода: ${short(end)}`);
    const next = await q.turn(script(say("дальше-" + tag)));
    if (next.end.stop !== "done" || !next.text.includes("дальше-" + tag)) throw new Error(`следующий ход: ${short(next.end)}`);
    return `прерван → ${short(next.text, 30)}`;
  });

  await partInput("Ф8 второе сообщение посреди хода: оба взяты и дошли до конца хода, записи входящих — в порядке ввода", async () => {
    const hold = await q.hold(say("первое-" + tag));
    const second = await q.send(script(say("второе-" + tag)));
    const first = await hold.release();
    // второе взято тем же ходом или следующим — это дело харнеса; его запись стоит после первой, и за ней есть конец хода
    const next = await q.ended(second);
    const all = await q.records();
    const a = all.find((r) => r.kind === "in" && r.id === hold.uuid), b = all.find((r) => r.kind === "in" && r.id === second);
    if (!a || !b || !(a.seq < b.seq)) throw new Error(`входящие: первое на месте ${a?.seq}, второе на месте ${b?.seq}`);
    // какой из двух сценариев модель ответит словами, зависит от того, когда харнес отдал ей второе сообщение: закрепляется конец хода, а не текст
    if (first.end.stop !== "done") throw new Error(`конец хода за первым сообщением: ${short(first.end)}`);
    if (next.end.stop !== "done") throw new Error(`конец хода за вторым сообщением: ${short(next.end)}`);
    return `места входящих ${a.seq} и ${b.seq}, конец хода за вторым — ${next.end.seq}`;
  });

  await partInput("Ф9 срочное сообщение: идущий ход прерван, срочное взято следующим и отвечено", async () => {
    const hold = await q.hold();
    const urgent = await q.send(script(say("срочно-" + tag)), { priority: "now" });
    const first = await q.ended(hold.uuid);
    if (first.end.stop !== "interrupted") throw new Error(`идущий ход не прерван: ${short(first.end)}`);
    const next = await q.ended(urgent);
    if (next.end.stop !== "done" || !next.text.includes("срочно-" + tag)) throw new Error(`срочное не отвечено: ${short(next.end)}`);
    const all = await q.records();
    const cut = all.find((r) => r.kind === "end" && r.seq === first.end.seq), taken = all.find((r) => r.kind === "in" && r.id === urgent);
    if (!(taken.seq > cut.seq)) throw new Error(`срочное на месте ${taken.seq}, конец прерванного хода — ${cut.seq}`);
    return `прерван на месте ${cut.seq}, срочное — ${taken.seq}`;
  });

  /* ===== разрешения ===== */
  /** Ход с действием, на которое нужен ответ человека: дождаться вопроса, ответить, дождаться конца хода. */
  const asked = async (x, name, answer) => {
    const u = await x.send(script(H.asks(`${x.cwd}/${name}`, "ок " + tag), say("сделано")));
    const ask = (await t.wait("вопрос в строке сессии", async () => {
      const r = await x.row();
      return r?.ask ? r : undefined;
    })).ask;
    // вопрос несёт номер вызова из записи ответа: по нему страница находит карточку
    const call = callsOf(await x.records()).find((c) => c.id === ask.id);
    if (!call) throw new Error(`вызова с номером вопроса ${ask.id} среди записей нет`);
    await t.must("answer", { to: x.callsign, ask: ask.id, answer });
    const turn = await x.ended(u);
    return { ask, call, turn };
  };
  let a;
  await partAsk("Ф11 разрешение: вопрос с номером вызова; «да» — действие выполнено; «нет» — не выполнено, модель получила отказ", async () => {
    a = await t.session({ name: "eng-ask", mode: "ask" });
    const yes = await asked(a, `yes-${tag}.txt`, "allow");
    if ((await a.file(`yes-${tag}.txt`)) !== "ок " + tag) throw new Error("после «да» действие не выполнено");
    const no = await asked(a, `no-${tag}.txt`, "deny");
    if ((await a.file(`no-${tag}.txt`)) !== "") throw new Error("после «нет» действие выполнено");
    const refused = resultOf(no.turn.records, no.call.id);
    if (!refused?.error) throw new Error(`отказ до модели не дошёл: ${short(refused)}`);
    const marks = (await a.records()).filter((r) => r.kind === "mark" && r.what === "answer").map((r) => r.asked.answer);
    if (marks.join(" ") !== "allow deny") throw new Error(`итоги вопросов в разговоре: ${marks.join(" ")}`);
    return `вопросы ${yes.ask.kind}: да — файл записан; нет — ${short(refused.text, 50)}`;
  });

  await partAsk("Ф12 «разрешено всё»: то же действие — вопросов нет, действие выполнено", async () => {
    const free = await t.session({ name: "eng-all" });
    await free.turn(script(H.asks(`${free.cwd}/all-${tag}.txt`, "ок " + tag), say("сделано")));
    if ((await free.file(`all-${tag}.txt`)) !== "ок " + tag) throw new Error("действие не выполнено");
    const marks = (await free.records()).filter((r) => r.kind === "mark" && r.what === "answer").length;
    if (marks || (await free.row())?.ask) throw new Error(`вопросов человеку ${marks}`);
    return "вопросов 0";
  });

  /* ===== точки хода модулей ===== */
  await partPoints("Ф22 точки хода: добавка модуля к первому ходу дошла до модели — индекс документов проекта в её контексте", async () => {
    // устав документов проекта коробки: место документов с названием — оно стоит в индексе, который модуль документов даёт началу разговора
    await t.must("factory.apply", { project: DOCS, repo: `${REPO}/${DOCS_FOLDER}` });
    t.defer("фабрика проекта — на паузу", (go) => go("factory.pause", { project: DOCS, on: true }));
    // документ проекта: его кладёт сессия этого же харнеса — файл страницы и инструмент флота
    const doc = `points-${tag}`, part = `pp-${tag}`, file = `docs/${doc}.html`;
    const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Точки хода ${tag}</title><meta name="description" content="Проверка точек хода"><meta name="doc-place" content="${DOCS_PLACE}"><meta name="doc-kind" content="${DOCS_KIND}"><meta name="keywords" content="${DOCS_TAG}"></head><body><main><section id="s" data-block data-part="${part}"><h2>Точки хода ${tag}</h2><p>Строка ${tag}</p></section></main><script type="text/markdown">Рабочий текст ${tag}</script></body></html>`;
    t.defer(`документ ${doc}`, async (go) => {
      await go("doc.say", { project: DOCS, says: [{ part, word: "drop" }] });
      const r = await go("doc.remove", { project: DOCS, doc });
      return r.ok || r.error === "no_doc" ? undefined : r;
    });
    const author = await t.session({ name: "eng-doc", project: DOCS });
    const put = answerOf((await author.turn(script(H.write(`${author.cwd}/${file}`, html), H.fleet("doc_put", { to: author.callsign, path: file, why: "проверка точек хода" }), say("положено")))).records, "doc_put");
    if (put.refused) throw new Error(`документ не положен: ${short(put.text, 200)}`);
    // человек принял секцию: закреплённый документ стоит в индексе проекта
    await t.must("doc.say", { project: DOCS, says: [{ part, word: "yes" }] });
    // новая сессия проекта: индекс с этим документом модуль документов даёт началу её разговора — точкой хода, а не системным промптом
    const p = await t.session({ name: "eng-pt", project: DOCS, tags: [DOCS_TAG] });
    const { text } = await p.turn(script(say(`документ: {в контексте (page/${doc})}`)));
    if (!text.includes(`(page/${doc})`)) throw new Error(`индекса документов в контексте модели нет: ${short(text, 200)}`);
    return short(text, 140);
  });

  await partPoints("Ф23 точки инструмента: запрет модуля перед действием — запись в память кусочка не сделана, причина запрета дошла до модели, строка следа «отказ»", async () => {
    // кусочек с памятью на машине: запись в его память закрыта моделям вне списка пишущих — модели пробной сессии в нём нет
    let listed, piece;
    await t.wait(`на машине ${machine} сведён кусочек с памятью`, async () => {
      listed = await t.must("profile.list", { to: "@" + machine });
      piece = listed.pieces.find((p) => p.ok && (p.has?.memory ?? 0) > 0 && listed.repos?.some((r) => r.repo === p.repo && r.state === "ok" && r.dir));
      return !!piece;
    });
    const clone = listed.repos.find((r) => r.repo === piece.repo).dir;
    const sep = clone.includes("\\") ? "\\" : "/";
    const file = [clone, piece.id.split("/").pop(), "memory", `engine-${tag}.md`].join(sep);
    t.defer("файл проверки в памяти кусочка", (go) => go("shell.run", { to: "@" + machine, shell: "node", wait: 30, script: `import fs from "node:fs";fs.rmSync(${JSON.stringify(file)}, { force: true })` }));
    const m = await t.session({ name: "eng-lock", pieces: [piece.id] });
    const { records } = await m.turn(script(H.write(file, "проверка замка " + tag), say("готово")));
    if ((await t.node(machine, `process.stdout.write(String(fs.existsSync(${JSON.stringify(file)})))`)) === "true") throw new Error(`файл записан: ${file}`);
    const call = callsOf(records).find((c) => c.kind === "edit");
    const res = call && resultOf(records, call.id);
    if (!res?.text.includes("Память только для чтения")) throw new Error(`причины запрета нет в итоге правки: ${short(res?.text ?? "итога нет", 200)}`);
    const line = await t.wait("строка следа «отказ»", async () => (await t.must("machine.journal", { to: "@" + machine, session: m.callsign, limit: 200 })).lines.find((l) => l.msg === "memory" && l.op === "refused"));
    return `${call.tool} · ${short(res.text, 60)} · след: ${line.record}`;
  });

  /* ===== жизнь процесса ===== */
  let l;
  await partLife("Ф17 своя память и Ф24 остановка свободной сессии: процесс остановлен и поднят — разговор помнит сказанное", async () => {
    l = await t.session({ name: "eng-life" });
    const word = "память-" + tag;
    await l.turn(script(H.command("echo " + word), say("запомнил")));
    await t.must("session.stop", { to: l.callsign });
    await t.wait("сессия остановлена", async () => (await l.row())?.state === "stopped");
    await t.must("session.start", { to: l.callsign });
    await l.idle();
    const { text } = await l.turn(script(say("слово: {прошлый итог}")));
    if (!text.includes(word)) throw new Error(`после запуска слово не названо: ${short(text)}`);
    return short(text);
  });

  // память харнеса едет файлами: снимок точки встаёт в другую папку, харнес открывает разговор по ним. Хранилище блоков — R2
  if (!t.lacks("r2")) await partLife("Ф18 память переносится файлами: сессия убрана, разговор открыт из точки в другой папке — помнит сказанное; первая запись — отметка «открыт памятью»", async () => {
    const word = "файлами-" + tag;
    const a = await t.session({ name: "eng-mem", backup: true });
    await a.turn(script(H.command("echo " + word), say("запомнил")));
    const last = (await a.records()).at(-1);
    const saved = await t.must("points.save", { to: a.callsign, label: "сьют движка" });
    await t.must("session.remove", { to: a.callsign });
    await t.wait("сессия убрана", async () => !(await a.row()));
    const cwd = `${await t.tmp(machine)}/mem-${tag}`;
    const r = await t.must("session.open", { to: "@" + machine, spec: { name: "eng-mem2" + tag, cwd }, mkdir: true, source: { talk: last.talk } });
    if (!r.callsign) throw new Error("разговор не открыт: " + short(r));
    const b = t.own(r.callsign, cwd);
    await b.idle();
    const first = (await b.records())[0];
    if (first?.kind !== "mark" || first.what !== "open" || first.way !== "memory" || first.from !== last.talk || first.upto !== last.seq) throw new Error(`первая запись: ${short(first, 200)}; точка ${saved.point} — запись ${last.seq} разговора ${last.talk}`);
    const { text } = await b.turn(script(say("слово: {прошлый итог}")));
    if (!text.includes(word)) throw new Error(`слово не названо: ${short(text)}`);
    return `${r.callsign} · из разговора ${first.from} до записи ${first.upto} · ${short(text, 60)}`;
  });

  await partLife("Ф24 остановка посреди хода: ход прерван записью конца хода, процесс вышел", async () => {
    const hold = await l.hold();
    await t.must("session.stop", { to: l.callsign });
    await t.wait("сессия остановлена", async () => (await l.row())?.state === "stopped");
    const all = await l.records();
    const at = all.findIndex((r) => r.kind === "in" && r.id === hold.uuid);
    const end = all.slice(at + 1).find((r) => r.kind === "end");
    if (at < 0 || end?.stop !== "interrupted") throw new Error(`конец остановленного хода: ${short(end ?? "записи конца хода нет")}`);
    return `конец хода на месте ${end.seq} — «прерван»`;
  });
});

// Живая проверка истории разговоров: node tools/fleet/live-history.mjs [флот] [устройство] [машина]
// Ход сессии с вызовом инструмента доходит до истории в ClickHouse записями: слово хода находится поиском по истории (talk.find),
// записи хода стоят в истории разговора, а расход сессии считается из тех же записей; строка журнала платформы доходит до истории очередью журнала. Идёт путём машины: файл разговора журнала → отправка журнала → таблица истории.
import { PROTO } from "@sb/protocol";
import { FINDS, missed } from "../box/finds.mjs";
import { answerOf, check, Failed, TOOLS } from "./harness.mjs";
import { said, say, turn as script } from "./turn.mjs";

await check(async (t) => {
  let s, talk;
  const word = `история-${t.tag}`;

  await t.step("сессия открыта", async () => {
    s = await t.session({ name: "hist" });
    return s.callsign;
  });

  await t.step("ход с командой: записи хода — в истории разговора, слово хода находится поиском", async () => {
    const reply = await s.turn(script(TOOLS.command(`echo ${word}`), say("готово")));
    const ran = answerOf(reply.records, TOOLS.command("").tool);
    if (ran.refused || !ran.text.includes(word)) throw new Failed(`команда хода не вернула слово: ${ran.text.slice(0, 200)}`);
    // история догнала конец хода: в ней его входящее, вызов команды, её результат со словом и конец — сколько ещё записей дала модель, не предмет шага
    const h = await s.history(reply.end.seq);
    talk = h.talk;
    const got = (kind, fits = () => true) => h.records.some((r) => r.kind === kind && fits(r));
    if (!got("in") || !got("out", (r) => r.parts.some((p) => p.t === "call" && p.id === ran.call.id)) || !got("tool", (r) => r.id === ran.call.id && String(r.text).includes(word)) || !got("end", (r) => r.seq === reply.end.seq)) throw new Failed(`записей хода в истории нет: ${h.records.map((r) => r.kind).join(" ")}`);
    let seen = [];
    const hit = await t.wait("разговор со словом хода найден поиском по истории", async () => {
      seen = (await t.must("talk.find", { q: word, session: s.callsign })).talks;
      return seen.find((x) => x.talk === talk && x.hit && said(x.hit.text, t.tag));
    }, () => `нашлось разговоров: ${seen.length}${seen[0] ? `, записей ${seen[0].records}` : ""}`);
    if (hit.session !== s.callsign) throw new Failed(`разговор записан на ${hit.session}, а ход шёл в ${s.callsign}`);
    return `разговор ${hit.talk} · записей ${hit.records} · слово — в записи ${hit.hit.seq}`;
  });

  await t.step("расход сессии считается из записей ответа модели: вызовов в расходе столько, сколько в разговоре записей ответа со счётом", async () => {
    // отдельной таблицы вызовов нет — расход читает те же записи; сколько ответов дала модель, говорит разговор, а не сценарий
    const counted = (await s.records()).filter((r) => r.kind === "out" && r.usage).length;
    if (!counted) throw new Failed("в разговоре нет записи ответа со счётом токенов");
    const day = (shift) => new Date(Date.now() + shift * 86_400_000).toISOString().slice(0, 10);
    let seen = "строки расхода сессии нет";
    const mine = await t.wait(`расход ${s.callsign}: вызовов ${counted}`, async () => {
      const row = (await t.must("analytics.query", { by: "session", since: day(-1), until: day(2) })).rows.find((r) => r.key === s.callsign);
      seen = row ? `вызовов ${row.calls}, токенов ответа ${row.output}` : "строки расхода сессии нет";
      return row?.calls === counted && row.output > 0 && row;
    }, () => seen);
    return `вызовов ${mine.calls} · вход ${mine.input} · выход ${mine.output}`;
  });

  await t.step("смена папки сессии: история читается та же и целиком, ход в новой папке дописывает тот же разговор", async () => {
    // история — записи разговора флота, а не файл харнеса в папке сессии: переезд её не трогает
    // новая папка — не предмет проверки: её кладёт она сама
    await t.node(s.machine, `fs.mkdirSync(${JSON.stringify(`${s.cwd}/moved`)}, { recursive: true })`);
    await t.must("session.update", { to: s.callsign, patch: { cwd: `${s.cwd}/moved` } });
    const moved = await s.turn(script(say(`переехала ${word}`)));
    // история догнала конец хода после переезда: он дописан в тот же разговор
    const now = await s.history(moved.end.seq);
    if (now.talk !== talk) throw new Failed(`после переезда разговор другой: ${now.talk}, был ${talk}`);
    if (now.records[0]?.seq !== 1 || !now.records.some((r) => r.kind === "in" && r.seq === 1)) throw new Failed(`начало разговора после переезда не читается: первая запись — место ${now.records[0]?.seq}`);
    return `разговор ${now.talk} · записей ${now.records.length}, ход после переезда кончен на месте ${moved.end.seq}`;
  });

  await t.step("каталог без слов называет разговор сессии", async () => {
    let seen = 0;
    const mine = await t.wait(`разговор ${talk} в каталоге сессии`, async () => {
      const { talks } = await t.must("talk.find", { session: s.callsign });
      seen = talks.length;
      return talks.find((x) => x.talk === talk);
    }, () => `разговоров в каталоге: ${seen}`);
    return `заголовок — «${String(mine.title).slice(0, 40)}…»`;
  });

  // свои записи шаг кладёт прямо в ClickHouse коробки: у выложенного флота база общая, писать в неё мимо служб нельзя. Таблицу к этому шагу завели службы
  if (process.env.SB2_BOX_CH) await t.step("поиск и каталог на известных записях: место, строка вокруг слова и заголовок — по случаю; чужой машины не видно", async () => {
    const bad = await missed(new URL(process.env.SB2_BOX_CH), { fleet: t.fleet, machine: t.machine, tag: t.tag, ask: (fields) => t.must("talk.find", fields) });
    if (bad.length) throw new Failed(bad.join("; "));
    return `случаев ${FINDS.length} и каталог`;
  });

  await t.step("строка журнала платформы находится запросом журнала флота", async () => {
    // платформа отказывает устройству во входе соединением Host машины и пишет об этом строку warn; путь строки — очередь журнала → службы → история
    // стучится своё устройство проверки, с меткой в адресе: строка отказа называет его в data.from, и чужой отказ на той же машине в то же окно своим не засчитается
    const inv = await t.must("invite", { addr: `history${t.tag}${(await t.must("whoami", {})).person}` });
    t.defer(`приглашение ${inv.kid}`, (go) => go("revoke", { kid: inv.kid }));
    const own = await t.must("redeem", { invite: inv.invite });
    const since = Date.now();
    const ws = new WebSocket(`${t.base.replace(/^http/, "ws")}/m/${t.fleet}/${t.machine}`);
    ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "hello", proto: PROTO, key: own.key, role: "host" })));
    const word = await new Promise((done) => ws.addEventListener("close", (e) => done(e.reason)));
    if (word !== "forbidden") throw new Failed(`платформа закрыла соединение словом «${word}», ждали forbidden`);
    let seen = 0;
    const line = await t.wait("строка отказа платформы в истории флота", async () => {
      const { lines } = await t.must("log.query", { machine: t.machine, msg: "соединение не принято", since });
      seen = lines.length;
      return lines.find((l) => l.part === "platform" && l.level === "warn" && l.data?.word === "forbidden" && l.data.from === own.addr);
    }, () => `строк «соединение не принято» с начала шага: ${seen}, отказа устройству ${own.addr} среди них нет`);
    return `${line.part} · ${line.level} · ${line.msg} · ${line.data.word} · ${line.data.from}`;
  });

  // только в коробке: флот помнит убранную машину вместе с её прошлым насовсем, и на живом флоте каждый прогон оставлял бы по имени
  if (t.lacks("mind")) await t.step("машину убрали из флота: в списке её нет, а разговор её сессии читается и находится поиском", async () => {
    const name = `gone${t.tag}`, session = `past@${name}`, past = `t-gone-${t.tag}`;
    const inv = await t.must("invite", { addr: `@${name}` });
    t.defer(`машина ${name}`, (go) => go("revoke", { kid: inv.kid }));
    const { key } = await t.must("redeem", { invite: inv.invite });
    const at = Date.now(), file = `talk-${new Date(at).toISOString().slice(0, 10)}.jsonl`;
    const line = JSON.stringify({ kind: "in", talk: past, seq: 1, at, session, id: past, text: `прошлое ${t.tag}` });
    const put = await (await t.fetch(`${t.base}/call`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ type: "log.write", id: past, files: [{ file, pos: 0, lines: [line] }] }) })).json();
    if (!put.ok) throw new Failed(`запись машины не принята: ${put.error} ${put.why ?? ""}`);
    const read = async () => (await t.must("session.history", { talk: past })).records.length;
    await t.wait(`разговор ${past} в истории`, async () => (await read()) === 1);
    await t.must("revoke", { kid: inv.kid });
    if ((await t.must("fleet.list", {})).machines.some((m) => m.name === name)) throw new Failed(`машина ${name} осталась в списке`);
    if ((await read()) !== 1) throw new Failed("разговор убранной машины пуст");
    const { talks } = await t.must("talk.find", { session });
    if (!talks.some((x) => x.talk === past && x.machine === name)) throw new Failed("поиск разговора убранной машины не находит");
    return `${session} · запись читается и находится`;
  });
});

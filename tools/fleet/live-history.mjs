// Живая проверка истории разговоров: node tools/fleet/live-history.mjs [флот] [устройство] [машина]
// Ход сессии с вызовом инструмента доходит до истории в ClickHouse записями: слово хода находится поиском по истории (talk.find),
// записей у разговора столько, сколько реплик было в ходе, а расход сессии считается из тех же записей. Идёт путём машины: файл разговора журнала → отправка журнала → таблица истории.
import { check } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

await check(async (t) => {
  let s;
  const word = `история-${t.tag}`;

  await t.step("сессия открыта", async () => {
    s = await t.session({ name: "hist" });
    return s.callsign;
  });

  await t.step("ход с командой: слово хода находится в истории, записей столько, сколько реплик в ходе", async () => {
    // реплик пять: входящее, ответ с вызовом команды, результат команды, ответ текстом, конец хода
    await s.turn(script(tool("Bash", { command: `echo ${word}` }), say("готово")));
    let seen = [];
    const hit = await t.wait("разговор со словом хода в истории", async () => {
      seen = (await t.must("talk.find", { q: word, session: s.callsign })).talks;
      // конец хода — последняя запись хода: пока его нет в истории, отправка ещё идёт
      return seen.find((x) => x.records >= 5);
    }, () => `нашлось разговоров: ${seen.length}${seen[0] ? `, записей ${seen[0].records}` : ""}`);
    if (hit.session !== s.callsign) throw new Error(`разговор записан на ${hit.session}, а ход шёл в ${s.callsign}`);
    if (!hit.hit?.text.includes(word)) throw new Error(`строка вокруг слова без самого слова: ${hit.hit?.text}`);
    if (hit.records !== 5) throw new Error(`записей ${hit.records}, реплик в ходе 5`);
    return `разговор ${hit.talk} · записей ${hit.records} из 5 · слово — в записи ${hit.hit.seq}`;
  });

  await t.step("расход сессии считается из записей ответа модели: вызовов столько, сколько ответов в ходе", async () => {
    // ответов модели в ходе два: с вызовом команды и текстом; отдельной таблицы вызовов нет — расход читает те же записи
    const day = (shift) => new Date(Date.now() + shift * 86_400_000).toISOString().slice(0, 10);
    const { rows } = await t.must("analytics.query", { by: "session", since: day(-1), until: day(2) });
    const mine = rows.find((r) => r.key === s.callsign);
    if (!mine) throw new Error(`строки расхода сессии ${s.callsign} нет: ${rows.map((r) => r.key).join(", ") || "расход пуст"}`);
    if (mine.calls !== 2) throw new Error(`вызовов модели в расходе ${mine.calls}, ответов в ходе 2`);
    if (!(mine.output > 0)) throw new Error(`токенов ответа в расходе ${mine.output}`);
    return `вызовов ${mine.calls} · вход ${mine.input} · выход ${mine.output}`;
  });

  await t.step("смена папки сессии: история читается та же и целиком, ход в новой папке дописывает тот же разговор", async () => {
    // история — записи разговора флота, а не файл харнеса в папке сессии: переезд её не трогает
    const was = await t.must("session.history", { to: s.callsign });
    await s.turn(script(tool("Bash", { command: "mkdir -p moved" }), say("папка есть")));
    await t.must("session.update", { to: s.callsign, patch: { cwd: `${s.cwd}/moved` } });
    await s.turn(script(say(`переехала ${word}`)));
    let now;
    await t.wait("ход после переезда в истории того же разговора", async () => {
      now = await t.must("session.history", { to: s.callsign, limit: 200 });
      return now.records.some((r) => r.kind === "end" && r.text?.includes(`переехала ${word}`));
    }, () => `записей в истории: ${now?.records.length ?? 0}`);
    if (now.talk !== was.talk) throw new Error(`после переезда разговор другой: ${now.talk}, был ${was.talk}`);
    if (now.records[0]?.seq !== 1 || !now.records.some((r) => r.kind === "in" && r.seq === 1)) throw new Error(`начало разговора после переезда не читается: первая запись — место ${now.records[0]?.seq}`);
    return `разговор ${now.talk} · записей ${now.records.length}, до переезда ${was.records.length}`;
  });

  await t.step("каталог без слов называет разговор сессии первым её разговором", async () => {
    const { talks } = await t.must("talk.find", { session: s.callsign });
    if (talks.length !== 1) throw new Error(`разговоров у сессии ${talks.length}, а она вела один`);
    return `заголовок — «${String(talks[0].title).slice(0, 40)}…»`;
  });
});

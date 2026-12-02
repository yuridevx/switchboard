// Живая проверка истории разговоров: node tools/fleet/live-history.mjs [флот] [устройство] [машина]
// Ход сессии с вызовом инструмента доходит до истории в ClickHouse записями: слово хода находится поиском по истории (talk.find),
// а записей у разговора столько, сколько реплик было в ходе. Идёт путём машины: файл разговора журнала → отправка журнала → таблица истории.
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

  await t.step("каталог без слов называет разговор сессии первым её разговором", async () => {
    const { talks } = await t.must("talk.find", { session: s.callsign });
    if (talks.length !== 1) throw new Error(`разговоров у сессии ${talks.length}, а она вела один`);
    return `заголовок — «${String(talks[0].title).slice(0, 40)}…»`;
  });
});

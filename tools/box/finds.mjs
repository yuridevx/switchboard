// Поиск по разговорам — на настоящем ClickHouse: известные записи → что обязан ответить запрос talk.find. Строки записаны формой, какой их
// кладут службы; каждая лежит дважды — повтор пачки машины ответа не меняет. Сверяет проверка «история разговоров».

const PAD = "а".repeat(200);
/** Разговоры: записи [вид, текст, размышление] с места 1. away — на машине, до которой человек не достаёт. */
const TALKS = {
  text: [["in", "первый вопрос"], ["out", `${PAD} Очередь Барсуков и выдр ${PAD}`], ["in", "ещё раз про очередь барсуков"]],
  think: [["in", "второй вопрос"], ["out", "готово", `думаю: ${PAD} рысь важнее ${PAD}`], ["in", "дальше"], ["out", "рысь важнее"]],
  silent: [["out", "без вопроса: слово енот"]],
  signs: [["in", "третий вопрос"], ["out", "готово 1005 из aXb"], ["out", "готово 100% из a_b, путь C:\\temp"]],
  away: [["in", "чужая очередь барсуков, рысь важнее, енот"]],
};
/** Случай: что ищут, разговор, место первой записи со словом, начало и конец строки вокруг него, слово только в размышлении. */
export const FINDS = [
  ["очередь барсуков", "text", 2, "аа Очередь Барсуков и", "аа", false], // другой регистр, фраза из двух слов
  ["арсук", "text", 2, "аа Очередь Барсуков и", "аа", false], // кусок из середины слова
  ["первый вопрос", "text", 1, "первый вопрос", "первый вопрос", false], // слово с начала записи
  ["РЫСЬ важнее", "think", 2, "аа рысь важнее аа", "аа", true], // раньше — в размышлении, позже — в тексте: место — первое
  ["енот", "silent", 1, "без вопроса: слово енот", "енот", false],
  ["100%", "signs", 3, "готово 100% из a_b", "temp", false], // знаки отбора в слове — просто знаки: место не то, где 1005 и aXb
  ["a_b", "signs", 3, "100% из a_b, путь", "temp", false],
  ["c:\\temp", "signs", 3, "путь C:\\temp", "temp", false],
  ["ено", "silent", 1, "слово енот", "енот", false], // ровно кусок индекса: короче не ищут
  ["зубр", null],
];
const TITLES = [["signs", "третий вопрос"], ["silent", undefined], ["think", "второй вопрос"], ["text", "первый вопрос"]]; // каталог: новые первыми; входящего нет — заголовка нет

/** Чего не сошлось: записи кладутся в базу base под своей сессией, каждый случай спрашивается запросом ask. */
export async function missed(base, { fleet, machine, tag, ask }) {
  const session = `finds-${tag}@${machine}`, id = (talk) => `finds-${talk}-${tag}`, now = Date.now();
  const rows = Object.entries(TALKS).flatMap(([talk, records], n) => records.map(([kind, text, think], i) => ({
    fleet, talk: id(talk), seq: i + 1, at: (now - 60_000 + n * 10_000 + i) / 1000, kind, session, machine: talk === "away" ? `away-${tag}` : machine, project: "", harness: "", model: "", account: "",
    text, data: JSON.stringify({ kind, text, parts: [...(think ? [{ t: "think", text: think }] : []), { t: "text", text }, { t: "call", input: { command: "зубр" } }] }),
  })));
  const url = new URL(base.origin);
  url.searchParams.set("query", "INSERT INTO sb2_talk FORMAT JSONEachRow");
  const put = () => fetch(url, { method: "POST", headers: { authorization: "Basic " + btoa(`${decodeURIComponent(base.username) || "default"}:${decodeURIComponent(base.password)}`) }, body: rows.map((r) => JSON.stringify(r)).join("\n"), signal: AbortSignal.timeout(30_000) });
  for (const r of [await put(), await put()]) if (!r.ok) throw new Error(`ClickHouse ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const bad = [], same = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${what}: ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`); };
  for (const [q, talk, seq, part, end, think] of FINDS) {
    const { talks } = await ask({ q, session });
    same(q, talks.map((x) => [x.talk, x.hit.seq, x.hit.think ?? false]), talk ? [[id(talk), seq, think]] : []);
    const line = talks[0]?.hit.text;
    if (talk && line && !(line.includes(part) && line.endsWith(end) && [...line].length <= q.length + 120)) bad.push(`${q}: строка вокруг — «${line}»`);
  }
  same("каталог", (await ask({ session })).talks.map((x) => [x.talk, x.title, x.records, x.session, x.machine]), TITLES.map(([talk, title]) => [id(talk), title, TALKS[talk].length, session, machine]));
  return bad;
}

// Эталоны истории разговоров: записи разговора из файла журнала машины — в таблице истории ClickHouse, чтение отрезком, отметка отката.
// Источник — дизайн «Gemini во флоте: один разговор, любые харнесы»: слово пользователя 2 дек. — «история в ClickHouse; протокол записи истории универсальный».
// SQL против настоящего ClickHouse проверяет живой шаг «N = N» в коробке; здесь — что служба кладёт, чем отбирает и что отдаёт.
import { describe, expect, it } from "vitest";
import type { TalkRecord } from "@sb/protocol";
import { readTalk, spoken } from "./analytics/analytics.ts";
import { type Stand, stand } from "../../test/stand.ts";

const CH = { CH_URL: "https://ch.test:8443/", CH_USER: "sb", CH_PASSWORD: "pw" };
type Row = Record<string, string | number>;

/** Подделка ClickHouse для таблиц истории: вставки складываются по ключу таблицы; чтение применяет отбор из параметров и условий запроса. */
function clickhouse(s: Stand) {
  const talk = new Map<string, Row>();
  const log = new Map<string, Row>();
  s.state.net = (url, init) => {
    const p = new URL(url).searchParams;
    const q = p.get("query") ?? "";
    const lines = () => String(init?.body).split("\n").map((l) => JSON.parse(l) as Row);
    if (q.startsWith("INSERT INTO sb2_talk")) for (const r of lines()) talk.set([r.fleet, r.talk, r.seq].join("|"), r);
    if (q.startsWith("INSERT INTO sb2_log")) for (const r of lines()) log.set([r.fleet, r.machine, r.file, r.pos, r.n].join("|"), r);
    if (!/^(SELECT|WITH) /.test(q)) return new Response("");
    const mine = [...talk.values()].filter((r) => r.fleet === p.get("param_fleet"));
    const listed = () => (p.get("param_machines") ?? "[]").slice(1, -1).split(",").map((x) => x.slice(1, -1));
    if (q.includes("GROUP BY k, m")) {
      // расход: записи ответа со счётом вызова от машин из параметра за даты из параметров; разрез — выражение запроса
      const key = /^SELECT (.+?) AS k,/.exec(q)![1]!;
      const [from, to] = [Date.parse(p.get("param_from")!) / 1000, Date.parse(p.get("param_to")!) / 1000];
      const sums = new Map<string, Record<string, string | number>>();
      for (const r of mine) {
        const u = (JSON.parse(String(r.data)) as { usage?: Record<string, number> }).usage;
        if (r.kind !== "out" || !u || !listed().includes(String(r.machine)) || Number(r.at) < from || Number(r.at) >= to) continue;
        const k = key.startsWith("toString(toDate") ? new Date(Number(r.at) * 1000).toISOString().slice(0, 10) : String(r[key]);
        const row = sums.get(k + "|" + r.model) ?? sums.set(k + "|" + r.model, { k, m: r.model!, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }).get(k + "|" + r.model)!;
        Object.assign(row, { calls: Number(row.calls) + 1, input: Number(row.input) + (u.in ?? 0), output: Number(row.output) + (u.out ?? 0), cacheRead: Number(row.cacheRead) + (u.cached ?? 0), cacheWrite: Number(row.cacheWrite) + (u.written ?? 0) });
      }
      // ClickHouse отдаёт большие числа строками
      return Response.json({ data: [...sums.values()].sort((a, b) => String(a.k).localeCompare(String(b.k))).map((r) => Object.fromEntries(Object.entries(r).map(([n, v]) => [n, String(v)]))) });
    }
    if (q.startsWith("SELECT machine, count()"))
      return Response.json({ data: [...new Set(mine.map((r) => String(r.machine)))].map((machine) => ({ machine, rows: String(mine.filter((r) => r.machine === machine).length), last: String(Math.round(Math.max(...mine.filter((r) => r.machine === machine).map((r) => Number(r.at))) * 1000)) })) });
    // каталог и поиск: разговоры машин из параметра, со словом — только те, где оно есть; затем тексты названных мест. Размышление модели —
    // части think записи ответа: их текст база держит колонкой think
    const word = p.get("param_q")?.toLowerCase();
    const thinkOf = (r: Row) => (r.kind === "out" ? ((JSON.parse(String(r.data)) as { parts?: Array<{ t: string; text?: string }> }).parts ?? []).filter((x) => x.t === "think").map((x) => x.text ?? "").join("\n") : "");
    const inText = (r: Row) => !!word && String(r.text).toLowerCase().includes(word);
    if (q.includes("GROUP BY talk")) {
      // отбор индексом: в тексте есть все куски слова по три знака, а самого слова может и не быть
      const all3 = (t: string) => !!word && [...word].slice(2).every((_, i) => t.toLowerCase().includes(word.slice(i, i + 3))), rough = q.includes("hasAllTokens(");
      const has = (r: Row) => (rough ? all3(String(r.text)) || (q.includes("lowerUTF8(think)") && all3(thinkOf(r))) : inText(r) || (!!word && q.includes("lowerUTF8(think) LIKE") && thinkOf(r).toLowerCase().includes(word)));
      const seen = mine.filter((r) => (!q.includes("talk IN ('") || q.includes(`'${r.talk}'`)) && listed().includes(String(r.machine)) && (!q.includes("session = ") || r.session === p.get("param_session")));
      const data = [...new Set(seen.map((r) => String(r.talk)))].map((t) => {
        const rows = seen.filter((r) => r.talk === t).sort((a, b) => Number(a.seq) - Number(b.seq));
        return { talk: t, whose: rows.at(-1)!.session, host: rows.at(-1)!.machine, last: String(Math.round(Math.max(...rows.map((r) => Number(r.at))) * 1000)), records: rows.at(-1)!.seq, first: rows.find((r) => r.kind === "in")?.seq ?? 0, hit: rows.find(has)?.seq ?? 0 };
      }).filter((r) => !word || r.hit).sort((a, b) => Number(b.last) - Number(a.last)).slice(0, Number(p.get(rough ? "param_near" : "param_limit")));
      return Response.json({ data });
    }
    if (q.includes("(talk, seq) IN (")) {
      return Response.json({ data: mine.filter((r) => q.includes(`('${r.talk}',${r.seq})`)).map((r) => {
        const said = inText(r) || !word ? String(r.text) : thinkOf(r), at = said.toLowerCase().indexOf(word ?? "");
        return { talk: r.talk, seq: r.seq, head: String(r.text).slice(0, 120), thought: inText(r) ? 0 : 1, line: said.slice(Math.max(0, at - 60), at + (word ?? "").length + 60) };
      }) });
    }
    if (q.includes("talk IN (SELECT talk")) {
      // последние слова человека в разговорах сессии, новые первыми: его сообщения и ответы на вопросы
      // чужой проект: разговор — последний с часа открытия сессии, слова — после последнего ответа в ином проекте
      const since = p.get("param_since"), its = mine.filter((r) => r.session === p.get("param_session") && Number(r.at) * 1000 >= Number(since ?? 0)).sort((a, b) => Number(b.at) - Number(a.at));
      const talks = new Set((since ? its.slice(0, 1) : its).map((r) => r.talk)), after = since ? Math.max(0, ...mine.filter((r) => talks.has(r.talk) && r.kind === "out" && r.project !== p.get("param_project")).map((r) => Number(r.seq))) : 0, of = (r: Row) => JSON.parse(String(r.data)) as { what?: string; from?: string };
      const said = (r: Row) => (r.kind === "in" ? of(r).from!.includes("~") : r.kind === "mark" && of(r).what === "answer");
      return Response.json({ data: mine.filter((r) => talks.has(r.talk) && Number(r.seq) > after && said(r)).sort((a, b) => Number(b.at) - Number(a.at)).slice(0, +/LIMIT (\d+)/.exec(q)![1]!).map((r) => ({ data: r.data })) });
    }
    if (q.startsWith("SELECT talk, machine, session")) {
      // чей разговор: по номеру — он сам, по сессии — её последний
      const by = q.includes("talk = {talk:String}") ? mine.filter((r) => r.talk === p.get("param_talk")) : mine.filter((r) => r.session === p.get("param_session"));
      return Response.json({ data: by.sort((a, b) => Number(b.at) - Number(a.at) || Number(b.seq) - Number(a.seq)).slice(0, 1).map((r) => ({ talk: r.talk, machine: r.machine, session: r.session })) });
    }
    if (q.includes("FROM sb2_log")) {
      // беды сессии: строки журнала её машины уровня warn и error за время из параметров
      const [from, to] = [Number(p.get("param_from")), p.get("param_to") === null ? Infinity : Number(p.get("param_to"))];
      const rows = [...log.values()].filter((r) => r.fleet === p.get("param_fleet") && r.machine === p.get("param_machine") && r.session === p.get("param_session") && (!q.includes("part = 'host'") || r.part === "host") && (r.level === "warn" || r.level === "error") && Number(r.at) * 1000 >= from && Number(r.at) * 1000 < to);
      return Response.json({ data: rows.sort((a, b) => Number(a.at) - Number(b.at)).map((r) => ({ ms: String(Math.round(Number(r.at) * 1000)), level: r.level, msg: r.msg, text: r.text })) });
    }
    const own = mine.filter((r) => r.talk === p.get("param_talk"));
    // без записей, где кроме счёта ничего нет, — только когда об этом сказал запрос
    const said = (r: Row) => !q.includes("NOT (kind = 'out' AND JSONLength(data, 'parts') = 0)") || r.kind !== "out" || (JSON.parse(String(r.data)) as { parts: unknown[] }).parts.length > 0;
    if (q.includes("min(at)")) {
      const later = own.filter((r) => Number(r.seq) > Number(p.get("param_seq")) && said(r));
      return Response.json({ data: [{ ms: String(Math.round(Math.min(...later.map((r) => Number(r.at))) * 1000)), n: String(later.length) }] });
    }
    if (q.includes("kind = 'mark' AND (JSONHas")) return Response.json({ data: own.filter((r) => r.kind === "mark" && ("upto" in JSON.parse(String(r.data)) || JSON.parse(String(r.data)).what === "clear")).sort((a, b) => Number(a.seq) - Number(b.seq)).map((r) => ({ data: r.data })) });
    const hidden = [...q.matchAll(/NOT \(seq > (\d+) AND seq < (\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    // только переписка с людьми: то же правило, что в запросе службы
    const human = (r: Row) => {
      const d = JSON.parse(String(r.data)) as { from?: string; what?: string };
      return (r.kind === "in" && !!d.from?.includes("~")) || (r.kind === "out" && (String(r.data).includes('"kind":"ask"') || String(r.data).includes('"to":"~'))) || (r.kind === "mark" && d.what === "answer");
    };
    const fits = (r: Row) => said(r) && !hidden.some(([a, b]) => Number(r.seq) > a && Number(r.seq) < b) && (!q.includes("{before:") || Number(r.seq) < Number(p.get("param_before"))) && (!q.includes("{after:") || Number(r.seq) > Number(p.get("param_after"))) && (!q.includes("position(JSONExtractString(data, 'from'), '~')") || human(r));
    const up = q.includes("ORDER BY seq ASC");
    return Response.json({ data: own.filter(fits).sort((a, b) => (up ? 1 : -1) * (Number(a.seq) - Number(b.seq))).slice(0, Number(p.get("param_limit"))).map((r) => ({ data: r.data })) });
  };
  return { talk, log };
}

const T = Date.UTC(2026, 11, 2, 12, 0, 0);
const FILE = "talk-2026-12-02.jsonl";
const base = (talk: string, seq: number) => ({ talk, seq, at: T + seq * 1000, session: "site@laptop" });
/** Ход: входящее, ответ с вызовом, результат, конец хода — четыре записи с места from. */
const turn = (talk: string, from: number, word: string): TalkRecord[] => [
  { ...base(talk, from), kind: "in", id: `m${from}`, from: "~yuri@example.com", text: `сделай ${word}` },
  { ...base(talk, from + 1), kind: "out", harness: "claude", model: "claude-fable-5-2", account: "a@example.com", project: "site", parts: [{ t: "text", text: `делаю ${word}` }, { t: "call", id: `c${from}`, tool: "Bash", kind: "command", input: { command: `echo ${word}` } }], usage: { in: 100, out: 20, cached: 5, written: 7 } },
  { ...base(talk, from + 2), kind: "tool", id: `c${from}`, text: word },
  { ...base(talk, from + 3), kind: "end", stop: "done", text: `готово ${word}`, ms: 900 },
];
const write = (s: Stand, records: unknown[], pos = 0, as = "klaptop", file = FILE) => s.ask("log.write", { files: [{ file, pos, lines: records.map((r) => (typeof r === "string" ? r : JSON.stringify(r))) }] }, as);
const read = (s: Stand, i: Parameters<typeof readTalk>[3]) => readTalk(s.env, s.deps.fetch!, s.fleet, i);
const seqs = (r: { records: TalkRecord[] }) => r.records.map((x) => x.seq);

describe("история разговоров: записи в ClickHouse", () => {
  // чьё: устав — отказ словом, машина шлёт пачку снова; в пачке куски двух таблиц, и одна вставка могла пройти до отказа другой
  it("в пачке разговор и журнал: одна таблица приняла, другая отказала — машине отказ; та же пачка снова — строк в обеих ровно по одной", async () => {
    const s = stand(undefined, { env: CH });
    const { talk, log } = clickhouse(s), take = s.state.net;
    const files = [
      { file: FILE, pos: 0, lines: turn("t-1", 1, "раз").map((r) => JSON.stringify(r)) },
      { file: "host-2026-12-02.jsonl", pos: 512, lines: [1, 2].map((n) => JSON.stringify({ t: T + n, level: "info", part: "host", msg: "launch" })) },
      { file: "proxy-2026-12-02.jsonl", pos: 512, lines: [JSON.stringify({ t: T, level: "info", part: "proxy", msg: "call" })] },
    ];
    const ship = () => s.ask("log.write", { files }, "klaptop");
    s.state.net = (url, init) => (new URL(url).searchParams.get("query")!.startsWith("INSERT INTO sb2_log") ? new Response("нет места", { status: 503 }) : take(url, init));
    expect(await ship()).toMatchObject({ ok: false, error: "analytics_unavailable" });
    expect([talk.size, log.size]).toEqual([4, 0]);
    s.state.net = take;
    expect(await ship()).toMatchObject({ ok: true });
    expect([talk.size, log.size]).toEqual([4, 3]);
  });

  // эталон: «записи доходят до истории» и «повтор той же пачки» — чьё: слово пользователя 15 нояб. — «вся история и весь лог в ClickHouse»; код — строка заменяет саму себя по ключу
  it("файл разговора — в таблицу истории, не в журнал; пачка дважды — записей столько же; строка не формы записи — не запись", async () => {
    const s = stand(undefined, { env: CH });
    const { talk, log } = clickhouse(s);
    const records = turn("t-1", 1, "раз");
    expect((await write(s, [...records, "{недописанная стро", { talk: "t-1", seq: 0, kind: "in" }])).ok).toBe(true);
    expect([talk.size, log.size]).toEqual([4, 0]);
    expect((await write(s, records)).ok).toBe(true);
    expect(talk.size).toBe(4);
    // машина и флот — из пропуска; у ответа модели свои колонки расхода; текст — слова записи; запись целиком — в data
    expect(talk.get([s.fleet, "t-1", 2].join("|"))).toEqual({
      fleet: s.fleet, talk: "t-1", seq: 2, at: (T + 2000) / 1000, kind: "out", session: "site@laptop", machine: "laptop",
      project: "site", harness: "claude", model: "claude-fable-5-2", account: "a@example.com", text: "делаю раз", data: JSON.stringify(records[1]),
    });
    // файл журнала идёт прежним путём
    expect((await write(s, [JSON.stringify({ t: T, level: "info", part: "host", msg: "launch" })], 0, "klaptop", "host-2026-12-02.jsonl")).ok).toBe(true);
    expect([talk.size, log.size]).toEqual([4, 1]);
    // пишет только машина
    expect(await write(s, records, 0, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  // чьё: приёмка удаления фабрики 22 дек. — прежних записей с видом ticket в истории десятки тысяч, и машина, бывшая не на связи, ещё пришлёт свои
  it("прежнее входящее вида ticket с полями тега ticket, on, key: досланное машиной ложится в историю, session.history отдаёт его среди соседних", async () => {
    const s = stand(undefined, { env: CH });
    const { talk } = clickhouse(s);
    s.state.sessions = [{ callsign: "site@laptop", serial: "s-1", state: "idle", spec: { name: "site", cwd: "~" }, by: "~yuri@example.com", since: 1 }];
    const old = { ...base("t-1", 1), kind: "in", id: "m1", from: ".factory", text: "Тикет site-7: место кончается", tag: { kind: "ticket", ticket: "site-7", on: "disk", key: "c:" } };
    expect((await write(s, [old, ...turn("t-1", 2, "раз")])).ok).toBe(true);
    expect(talk.size).toBe(5);
    // строка, которая уже лежит в истории, несёт тег целиком — чтение её не разбирает и не режет
    talk.set([s.fleet, "t-1", 1].join("|"), { ...talk.get([s.fleet, "t-1", 1].join("|"))!, data: JSON.stringify(old) });
    const got = await s.ask("session.history", { to: "site@laptop", limit: 10 }, "kyura1");
    expect(got).toMatchObject({ ok: true });
    const { records } = got.result as { records: TalkRecord[] };
    expect(records.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(records[0]).toEqual(old);
  });

  // эталон 5 дизайна: «чтение истории: отрезок с конца; машина не на связи — ответ тот же» — чьё: слово пользователя 2 дек. — «история в ClickHouse»
  it("отрезок с конца и раньше него — записи по порядку мест; разговор по сессии — её последний; связь с машиной не нужна", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, [...turn("t-old", 1, "старое"), ...turn("t-1", 1, "раз"), ...turn("t-1", 5, "два"), ...turn("t-1", 9, "три")]);
    const tail = await read(s, { session: "site@laptop", limit: 5 });
    expect([tail.talk, seqs(tail), tail.cut]).toEqual(["t-1", [8, 9, 10, 11, 12], true]);
    const head = await read(s, { talk: "t-1", before: 8, limit: 80 });
    expect([seqs(head), head.cut]).toEqual([[1, 2, 3, 4, 5, 6, 7], false]);
    expect(tail.records[4]).toEqual(turn("t-1", 9, "три")[3]);
    // дочитать после места — как подписка зрителя
    expect(seqs(await read(s, { talk: "t-1", after: 10 }))).toEqual([11, 12]);
    // платформу чтение не спрашивает: машина сессии может быть не на связи
    expect(s.seen.delivered).toEqual([]);
    expect(await read(s, { session: "нет@laptop" })).toEqual({ talk: "", machine: "", session: "", records: [], cut: false });
  });

  // эталон 6 дизайна: «откат — отметка» — чьё: слово пользователя 15 нояб. — история хранит всё; правило скрытия — одно, из договора
  it("отметка «открыт до 5» скрывает записи между 5 и собой; в таблице они целы; вторая отметка скрывает и первую", async () => {
    const s = stand(undefined, { env: CH });
    const { talk } = clickhouse(s);
    await write(s, [...turn("t-1", 1, "раз"), ...turn("t-1", 5, "два"), { ...base("t-1", 9), kind: "in", text: "лишнее" }]);
    await write(s, [{ ...base("t-1", 10), kind: "mark", what: "open", upto: 5, harness: "claude", way: "own", by: "~yuri@example.com" }], 4096);
    expect(seqs(await read(s, { talk: "t-1" }))).toEqual([1, 2, 3, 4, 5, 10]);
    expect(talk.size).toBe(10);
    await write(s, [{ ...base("t-1", 11), kind: "in", text: "дальше" }, { ...base("t-1", 12), kind: "mark", what: "open", upto: 4, harness: "claude", way: "own" }], 8192);
    expect(seqs(await read(s, { talk: "t-1" }))).toEqual([1, 2, 3, 4, 12]);
  });

  // шаг 2 дизайна: «поиск по истории отвечает из неё — первый читатель записей» — чьё: слово пользователя 2 дек. — «история в ClickHouse»; код — поиск архива отдаёт строку вокруг слова
  it("поиск слова — разговор, место записи и строка вокруг слова; каталог — новые первыми; чужие машины не видны", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    const long = "а".repeat(200);
    await write(s, [...turn("t-1", 1, "раз"), { ...base("t-1", 5), kind: "in", from: "~yuri@example.com", text: `${long} кодовое слово барсук-41 ${long}` }]);
    await write(s, turn("t-2", 1, "чужое").map((r) => ({ ...r, session: "bot@oleg-mac", at: r.at + 60_000 })), 0, "kolegm");
    const find = async (i: Record<string, unknown>, as = "kyura1") => ((await s.ask("talk.find", i, as)).result as { talks: Array<Record<string, any>> }).talks;
    const hit = await find({ q: "Барсук-41" });
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ talk: "t-1", session: "site@laptop", machine: "laptop", records: 5, title: "сделай раз", hit: { seq: 5 } });
    expect(hit[0]!.hit.text).toContain("кодовое слово барсук-41");
    expect(hit[0]!.hit.text.length).toBeLessThanOrEqual("барсук-41".length + 120);
    // чьё: слово владельца 16 дек. — поиск видит и размышления моделей: фраза, что есть только в размышлении ответа, находится; слова из
    // входа вызова инструмента — нет; найденное в видимом тексте — как прежде, без отметки
    await write(s, [{ ...base("t-1", 6), kind: "out", harness: "agy", parts: [{ t: "think", text: "Initial impulse leans toward broad architectural reorganization" }, { t: "text", text: "готово" }, { t: "call", id: "c1", tool: "Bash", kind: "command", input: { command: "echo выдра-77" } }] }]);
    const thought = await find({ q: "leans toward broad" });
    expect(thought).toMatchObject([{ talk: "t-1", hit: { seq: 6, think: true } }]);
    expect(thought[0]!.hit.text).toContain("Initial impulse leans toward broad architectural");
    expect(await find({ q: "выдра-77" })).toEqual([]);
    expect((await find({ q: "Барсук-41" }))[0]!.hit).not.toHaveProperty("think");
    // знаки отбора в слове — просто знаки; места найденного идут телом запроса: списку в адресе тесно
    const asked = s.seen.net.at(-1)!;
    expect(String(asked.init!.body)).toContain("(talk, seq) IN (('t-1',1),('t-1',5))");
    await find({ q: "100%_\\" });
    expect(new URL(s.seen.net.at(-1)!.url).searchParams.get("param_like")).toBe("%100\\\\%\\\\_\\\\\\\\%");
    // чьё: замер 31 дек. — частое слово ждали 6–9 с: текст читается у новейших разговоров, где есть все его куски; слова там нет — у всех
    const wide = () => s.seen.net.filter((n) => String(n.init?.body).includes("INNER JOIN") && !String(n.init?.body).includes("talk IN ('")).length;
    await find({ q: "Барсук-41", limit: 1 });
    expect(wide()).toBe(0);
    for (const n of [3, 4]) await write(s, turn(`t-${n}`, 1, "барсу арсук рсук-4 сук-41").map((r) => ({ ...r, at: r.at + n * 1000 })), n * 4096);
    expect((await find({ q: "Барсук-41", limit: 1 })).map((t) => t.talk)).toEqual(["t-1"]);
    expect(wide()).toBe(1);
    // чьё: замер 31 дек. — две буквы читали всю переписку 22,6 с: до базы такое слово не доходит, пробелы не в счёт
    const asks = s.seen.net.length;
    expect(await s.ask("talk.find", { q: " ёж " }, "kyura1")).toMatchObject({ ok: false, error: "bad_input", why: "q: слово — от 3 знаков; весь список — без q" });
    expect(s.seen.net).toHaveLength(asks);
    // каталог без слов: админ видит оба разговора, новые первыми; Аня до машины Олега не достаёт
    expect((await find({})).map((t) => t.talk)).toEqual(["t-2", "t-4", "t-3", "t-1"]);
    expect((await find({}, "kanya1")).map((t) => t.talk)).toEqual(["t-4", "t-3", "t-1"]);
    expect((await find({ session: "bot@oleg-mac" })).map((t) => t.talk)).toEqual(["t-2"]);
    expect(await stand().ask("talk.find", {})).toMatchObject({ ok: false, error: "analytics_unavailable" });
  });

  // ветка: ClickHouse не принял — отказ словом, машина пришлёт пачку снова
  it("ClickHouse не принял пачку записей — машине отказ словом; принял — записи на месте", async () => {
    const s = stand(undefined, { env: CH });
    s.state.net = () => new Response("down", { status: 503 });
    expect(await write(s, turn("t-1", 1, "раз"))).toMatchObject({ ok: false, error: "analytics_unavailable", why: expect.stringContaining("503") });
    const { talk } = clickhouse(s);
    expect((await write(s, turn("t-1", 1, "раз"))).ok).toBe(true);
    expect(talk.size).toBe(4);
  });
});

/** Ответ модели со счётом вызова. */
const call = (talk: string, seq: number, o: Record<string, unknown> = {}): TalkRecord =>
  ({ ...base(talk, seq), kind: "out", harness: "claude", model: "claude-fable-5-2", account: "a@example.com", project: "site", parts: [{ t: "text", text: "ответ" }], usage: { in: 100, out: 20, cached: 5, written: 7 }, ...o });
const DATES = { since: "2026-12-01", until: "2026-12-03" };
type Spend = { key: string; calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost?: number };
const spend = async (s: Stand, by: string, as = "kyura1", more: Record<string, unknown> = {}) => ((await s.ask("analytics.query", { by, ...DATES, ...more }, as)).result as { rows: Spend[] }).rows;

describe("расход из записей", () => {
  // эталон 23 дизайна: «расход считается из записей ответа модели» — чьё: слово пользователя 15 нояб. — наблюдаемость первой; код — разрезы расхода
  it("три вызова двух харнесов: расход по модели, аккаунту, проекту, сессии, дню и человеку; запись без счёта вызовом не считается; скрытое откатом в расходе остаётся", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, [
      { ...base("t-1", 1), kind: "in", text: "сделай" },
      call("t-1", 2),
      // вторая часть того же ответа: счёт вызова уже записан у первой
      { ...call("t-1", 3), usage: undefined },
      call("t-1", 4, { account: "b@example.com" }),
      call("t-1", 5, { harness: "agy", model: "gemini-4-neon-high", account: "g@example.com", project: "docs", usage: { in: 1000, out: 50 } }),
      // откат до записи 2: записи 3…5 чтение не показывает — вызовы были сделаны
      { ...base("t-1", 6), kind: "mark", what: "open", upto: 2, harness: "claude", way: "own" },
    ]);
    await write(s, [call("t-9", 1, { session: "bot@oleg-mac" })], 0, "kolegm");
    expect(seqs(await read(s, { talk: "t-1" }))).toEqual([1, 2, 6]);
    const fable = { calls: 2, input: 200, output: 40, cacheRead: 10, cacheWrite: 14 };
    const neon = { calls: 1, input: 1000, output: 50, cacheRead: 0, cacheWrite: 0 };
    expect(await spend(s, "model", "kanya1")).toEqual([{ key: "claude-fable-5-2", ...fable }, { key: "gemini-4-neon-high", ...neon }]);
    expect(await spend(s, "account", "kanya1")).toEqual([
      { key: "a@example.com", calls: 1, input: 100, output: 20, cacheRead: 5, cacheWrite: 7 },
      { key: "b@example.com", calls: 1, input: 100, output: 20, cacheRead: 5, cacheWrite: 7 },
      { key: "g@example.com", ...neon },
    ]);
    expect(await spend(s, "project", "kanya1")).toEqual([{ key: "docs", ...neon }, { key: "site", ...fable }]);
    expect(await spend(s, "session", "kanya1")).toEqual([{ key: "site@laptop", calls: 3, input: 1200, output: 90, cacheRead: 10, cacheWrite: 14 }]);
    expect(await spend(s, "day", "kanya1")).toEqual([{ key: "2026-12-02", calls: 3, input: 1200, output: 90, cacheRead: 10, cacheWrite: 14 }]);
    // человек — хозяин машины: его называет платформа; админ видит и машину Олега, и когда она из флота уже убрана
    s.machines.splice(s.machines.findIndex((m) => m.name === "oleg-mac"), 1);
    s.state.gone = { "oleg-mac": "~oleg@example.com" };
    expect(await spend(s, "person")).toEqual([
      { key: "~oleg@example.com", calls: 1, input: 100, output: 20, cacheRead: 5, cacheWrite: 7 },
      { key: "~yuri@example.com", calls: 3, input: 1200, output: 90, cacheRead: 10, cacheWrite: 14 },
    ]);
  });

  // чьё: код — расход видят по своим машинам; отказ словом
  it("расход — только по машинам человека; чужая машина — forbidden; разрез не из списка и запрос без дат — bad_input; ClickHouse лёг — analytics_unavailable", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, [call("t-1", 1)]);
    await write(s, [call("t-9", 1, { session: "bot@oleg-mac" })], 0, "kolegm");
    expect((await spend(s, "machine", "kanya1")).map((r) => r.key)).toEqual(["laptop"]);
    expect(new URL(s.seen.net.at(-1)!.url).searchParams.get("param_machines")).toBe("['anya-pc','laptop','server']");
    expect((await spend(s, "machine")).map((r) => r.key)).toEqual(["laptop", "oleg-mac"]);
    expect((await spend(s, "machine", "kyura1", { machine: "oleg-mac" })).map((r) => r.key)).toEqual(["oleg-mac"]);
    const asked = s.seen.net.length;
    expect(await s.ask("analytics.query", { by: "day", ...DATES, machine: "oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("analytics.query", { by: "week", ...DATES })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("analytics.query", { by: "model" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(s.seen.net.length).toBe(asked);
    s.state.net = () => new Response("down", { status: 503 });
    expect(await s.ask("analytics.query", { by: "day", ...DATES })).toMatchObject({ ok: false, error: "analytics_unavailable", why: expect.stringContaining("503") });
  });

  // чьё: код — состояние ClickHouse на экране «Наблюдение»
  it("состояние: не подключён — on:false; записи приняты — счёт и время последней по машине; ClickHouse лёг — ok:false с причиной", async () => {
    expect((await stand().ask("analytics.state", {})).result).toEqual({ on: false, ok: false, machines: [] });
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    const state = async () => (await s.ask("analytics.state", {})).result as { ok: boolean; error?: string; machines: Array<{ machine: string; rows: number; last?: number }> };
    expect((await state()).machines.find((m) => m.machine === "laptop")).toEqual({ machine: "laptop", rows: 0 });
    await write(s, turn("t-1", 1, "раз"));
    expect((await state()).machines.find((m) => m.machine === "laptop")).toEqual({ machine: "laptop", rows: 4, last: T + 4000 });
    s.state.net = () => new Response("down", { status: 503 });
    expect(await state()).toMatchObject({ ok: false, error: expect.stringContaining("503"), machines: [] });
  });
});

type History = { talk: string; records: TalkRecord[]; cut: boolean; troubles?: Array<{ after: number; at: number; level: string; msg: string; why?: string }> };
const history = async (s: Stand, i: Record<string, unknown>, as = "kyura1") => (await s.ask("session.history", i, as)).result as History;
/** Строка журнала машины о сессии. */
const logLine = (at: number, level: string, msg: string, why: string, callsign = "site@laptop") => JSON.stringify({ t: at, level, part: "host", msg, callsign, why });

describe("session.history: разговор записями из истории", () => {
  // эталон 5 дизайна — чьё: слово пользователя 2 дек. — «история в ClickHouse»: чтение не зависит от того, на связи ли машина
  it("отрезок с конца и раньше него по позывному; вперёд от места; машина сессии не спрашивается", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, [...turn("t-1", 1, "раз"), ...turn("t-1", 5, "два"), ...turn("t-1", 9, "три")]);
    const tail = await history(s, { to: "site@laptop", limit: 5 });
    expect([tail.talk, seqs(tail), tail.cut]).toEqual(["t-1", [8, 9, 10, 11, 12], true]);
    const head = await history(s, { to: "site@laptop", before: 8 });
    expect([seqs(head), head.cut]).toEqual([[1, 2, 3, 4, 5, 6, 7], false]);
    // страница знает место 4 и дочитывает вперёд: с него, а не с конца
    const next = await history(s, { to: "site@laptop", after: 4, limit: 3 });
    expect([seqs(next), next.cut]).toEqual([[5, 6, 7], true]);
    expect(s.seen.delivered).toEqual([]);
  });

  // чьё: дизайн — «talk — разговор остановленной или удалённой сессии»
  it("разговор по его номеру читается без сессии; отметка очистки скрывает всё до себя, в таблице записи целы", async () => {
    const s = stand(undefined, { env: CH });
    const { talk } = clickhouse(s);
    await write(s, [...turn("t-1", 1, "раз"), { ...base("t-1", 5), kind: "mark", what: "clear" }, ...turn("t-1", 6, "два")]);
    expect(seqs(await history(s, { talk: "t-1" }))).toEqual([5, 6, 7, 8, 9]);
    expect(talk.size).toBe(9);
    expect(await history(s, { talk: "t-нет" })).toEqual({ talk: "", records: [], cut: false });
  });

  // эталон 28 дизайна — чьё: код — беда стоит в истории за записью, после которой пришла; чьё: дизайн — в таблице разговоров её нет
  it("беда сессии из журнала машины стоит между записями по времени; чужая сессия и строки info в ответ не идут", async () => {
    const s = stand(undefined, { env: CH });
    const { talk } = clickhouse(s);
    await write(s, [...turn("t-1", 1, "раз"), ...turn("t-1", 5, "два")]);
    await write(s, [
      logLine(T + 2500, "warn", "sdk.hook", "хук PreToolUse не сработал"),
      logLine(T + 2600, "info", "sdk.api_retry", "попытка 2 из 10"),
      logLine(T + 6500, "error", "sdk.result", "ход остановлен: лимит"),
      logLine(T + 2700, "error", "sdk.result", "чужая беда", "api@laptop"),
    ], 0, "klaptop", "host-2026-12-02.jsonl");
    const whole = await history(s, { to: "site@laptop" });
    expect(whole.troubles).toEqual([
      { after: 2, at: T + 2500, level: "warn", msg: "sdk.hook", why: "хук PreToolUse не сработал" },
      { after: 6, at: T + 6500, level: "error", msg: "sdk.result", why: "ход остановлен: лимит" },
    ]);
    expect(talk.size).toBe(8);
    // отрезок из середины берёт беды только своего времени: беда после записи 6 — у отрезка с ней
    expect((await history(s, { to: "site@laptop", before: 5 })).troubles).toEqual([{ after: 2, at: T + 2500, level: "warn", msg: "sdk.hook", why: "хук PreToolUse не сработал" }]);
  });

  // чьё: факт — 23 дек., рабочий журнал: за сутки 97 отказов стояли в открытой заново ленте дважды, строкой Host и строкой посредника
  it("отказ модели, о котором написали Host, посредник и службы, — одна беда: строка Host", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, turn("t-1", 1, "раз"));
    const by = (part: string, msg: string) => JSON.stringify({ t: T + 2500, level: "warn", part, msg, callsign: "site@laptop", why: "вызов модели отклонён (404)" });
    await write(s, [by("host", "call.refused")], 0, "klaptop", "host-2026-12-02.jsonl");
    await write(s, [by("proxy", "call")], 0, "klaptop", "proxy-2026-12-02.jsonl");
    await write(s, [by("services", "tool")], 0, "klaptop", "services-2026-12-02.jsonl");
    expect((await history(s, { to: "site@laptop" })).troubles).toEqual([{ after: 2, at: T + 2500, level: "warn", msg: "call.refused", why: "вызов модели отклонён (404)" }]);
  });

  // чьё: код — только переписка с людьми
  it("people: входящие от людей, вопрос человеку и итог вопроса; вызовы инструментов и реплики сессий — нет", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, [
      { ...base("t-1", 1), kind: "in", from: "pult~yuri@example.com", text: "сделай" },
      { ...base("t-1", 2), kind: "out", harness: "claude", parts: [{ t: "call", id: "c1", tool: "Bash", kind: "command", input: { command: "ls" } }] },
      { ...base("t-1", 3), kind: "tool", id: "c1", text: "a.ts" },
      { ...base("t-1", 4), kind: "in", from: "lead@laptop", text: "как дела?" },
      { ...base("t-1", 5), kind: "out", harness: "claude", parts: [{ t: "call", id: "c2", tool: "AskUserQuestion", kind: "ask", input: { questions: [{ question: "Ветка?" }] } }] },
      { ...base("t-1", 6), kind: "mark", what: "answer", id: "c2", by: "pult~yuri@example.com", asked: { q: { id: "c2" }, answer: "main" } },
      { ...base("t-1", 7), kind: "end", stop: "done", text: "готово" },
    ]);
    expect(seqs(await history(s, { to: "site@laptop", people: true }))).toEqual([1, 5, 6]);
  });

  // чьё: приёмка pmx6r0757-w1106 — у занятой сессии последняя запись бывает счётом: каждый восемнадцатый вопрос с limit 1 вернул бы пустой ответ
  it("сессия спрашивает инструментом: записей счёта нет, и места среди limit они не занимают; странице они приходят", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    const count = (seq: number) => ({ ...base("t-1", seq), kind: "out", harness: "claude", model: "claude-opus-5-6", parts: [], usage: { in: 100, out: 20 } });
    const said = (seq: number, id: string) => ({ ...base("t-1", seq), kind: "out", harness: "claude", model: "claude-opus-5-6", parts: [{ t: "call", id, tool: "Bash", kind: "command", input: { command: "ls" } }] });
    await write(s, [{ ...base("t-1", 1), kind: "in", from: "~yuri@example.com", text: "дело" }, said(2, "c1"), count(3), { ...base("t-1", 4), kind: "tool", id: "c1", text: "a.ts" }, said(5, "c2"), count(6)]);
    // беда между счётом и следующей записью — у отрезка, за чьей записью она стоит
    await write(s, [logLine(T + 3500, "warn", "sdk.hook", "хук не сработал")], 0, "klaptop", "host-2026-12-02.jsonl");
    // дорога инструмента: посредник идёт пропуском машины и называет сессию
    const tool = async (args: Record<string, unknown>) => {
      const headers = { "content-type": "application/json", authorization: `Bearer ${s.key("klaptop")}`, "x-sb-as": "coder@laptop" };
      const res = await s.http("/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "session_history", arguments: { to: "site@laptop", ...args } } }) });
      return JSON.parse((await res.json<{ result: { content: Array<{ text: string }> } }>()).result.content[0]!.text) as History;
    };
    const last = await tool({ limit: 1 });
    expect([seqs(last), last.cut]).toEqual([[5], true]);
    const before = await tool({ limit: 2, before: 4 });
    expect([seqs(before), before.cut, before.troubles?.map((x) => x.after)]).toEqual([[1, 2], false, [2]]);
    expect(seqs(await history(s, { to: "site@laptop", limit: 1 }))).toEqual([6]);
    expect(seqs(await history(s, { to: "site@laptop" }))).toEqual([1, 2, 3, 4, 5, 6]);
  });

  // ветки отказа — чьё: устав — отказ словом; права по машинам
  it("чужая сессия и чужой разговор — forbidden; без адресата и limit больше 200 — bad_input; ClickHouse лёг или не подключён — analytics_unavailable", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, turn("t-9", 1, "чужое").map((r) => ({ ...r, session: "bot@oleg-mac" })), 0, "kolegm");
    const asked = s.seen.net.length;
    expect(await s.ask("session.history", { to: "bot@oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    // сводка — о том же разговоре: право то же
    expect(await s.ask("session.sheet", { to: "bot@oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(s.seen.net.length).toBe(asked);
    expect(await s.ask("session.history", { talk: "t-9" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(seqs(await history(s, { talk: "t-9" }, "koleg1"))).toEqual([1, 2, 3, 4]);
    expect(await s.ask("session.history", {})).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("session.history", { to: "site@laptop", limit: 500 })).toMatchObject({ ok: false, error: "bad_input" });
    s.state.net = () => new Response("down", { status: 503 });
    expect(await s.ask("session.history", { to: "site@laptop" })).toMatchObject({ ok: false, error: "analytics_unavailable", why: expect.stringContaining("503") });
    expect(await stand().ask("session.history", { to: "site@laptop" })).toMatchObject({ ok: false, error: "analytics_unavailable" });
  });

  // эталон — чьё: слово пользователя 3 дек. («надо убрать это ограничение с да»): слово, сказанное другой сессии, доказывает запись её разговора;
  // по началу сообщения — тикет pmx6r0757-w1428
  it("слово человека по началу сообщения: регистр, знаки и «ё» не важны, слова — целиком, из двух подходящих — новое; сказанное сессией, другой сессии и не сказанное — нет", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    const said = (seq: number, text: string, from = "~yuri@example.com"): TalkRecord => ({ ...base("t-1", seq), kind: "in", id: `m${seq}`, from, text });
    expect((await write(s, [said(1, "Ещё раз: опечатка в «крмпютере», поправь"), said(2, "Дай ссылку"), said(3, "сделай сайт"), said(4, "Сделай сайт, но короче"), said(5, "владелец сказал да", "lead@server")])).ok).toBe(true);
    const ask = async (text: string, session = "site@laptop") => (await spoken(s.env, s.deps.fetch!, s.fleet, { session, text }))?.id;
    expect(await spoken(s.env, s.deps.fetch!, s.fleet, { session: "site@laptop", text: "еще раз опечатка в крмпютере" })).toEqual({ who: "~yuri@example.com", words: "Ещё раз: опечатка в «крмпютере», поправь", id: "m1" });
    expect([await ask("СДЕЛАЙ САЙТ"), await ask("сделай сайт но"), await ask("да"), await ask("владелец сказал да"), await ask("—!"), await ask("дай ссылку", "other@laptop")]).toEqual(["m4", "m4", undefined, undefined, undefined, undefined]);
  });

  // чьё: живой случай 23 дек. — сессии проекта переехали на другую машину, и слова владельца, сказанные им до переезда, под новым позывным не находились
  it("слово, сказанное сессии под прежним позывным, — в том же разговоре под новым", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    expect((await write(s, [...turn("t-1", 1, "раз"), ...turn("t-1", 5, "два").map((r) => ({ ...r, session: "site@server" })), ...turn("t-2", 1, "чужое").map((r) => ({ ...r, session: "other@server" }))])).ok).toBe(true);
    const ask = (text: string) => spoken(s.env, s.deps.fetch!, s.fleet, { session: "site@server", text });
    expect(await ask("сделай раз")).toMatchObject({ words: "сделай раз", id: "m1" });
    expect(await ask("сделай чужое")).toBeNull();
  });

  // чьё: совет prod178 (дело pmx6r0757-y101) — «да» из чужого разговора сходило за согласие здесь
  it("слово сессии чужого проекта: только нынешней сессии с этим именем, только сказанное в этом её проекте и не короче четырёх слов", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    const who = "~yuri@example.com", said = (talk: string, seq: number, text: string): TalkRecord => ({ ...base(talk, seq), kind: "in", id: `${talk}-${seq}`, from: who, text });
    const out = (talk: string, seq: number, project: string): TalkRecord => ({ ...base(talk, seq), kind: "out", harness: "claude", project, parts: [] });
    const was = [said("t-1", 1, "обойди столб слева и молча"), out("t-1", 2, "there")];
    const now = [said("t-2", 11, "обойди столб сверху и быстро"), out("t-2", 12, "before"), said("t-2", 13, "да"), said("t-2", 14, "обойди столб справа и тихо"), out("t-2", 15, "there")];
    expect((await write(s, [...was, ...now])).ok).toBe(true);
    const ask = async (text: string, since = now[0]!.at) => (await spoken(s.env, s.deps.fetch!, s.fleet, { session: "site@laptop", text, far: { only: [who], project: "there", since } }))?.id;
    expect([await ask("обойди столб справа и"), await ask("обойди столб сверху и"), await ask("обойди столб слева и"), await ask("обойди столб справа"), await ask("да")]).toEqual(["t-2-14", undefined, undefined, undefined, undefined]);
    // новая сессия с прежним именем ещё молчит: слова прежней — не её
    expect(await ask("обойди столб справа и", now.at(-1)!.at + 1)).toBeUndefined();
  });

  // чьё: живой случай 22 дек. — решением четырёх секций дизайна записали фразу «задай все вопросы», а решением был ответ «После уборки» на вопрос сессии
  it("ответ человека на вопрос сессии — его слово: вопрос и ответ из отметки; ответ сессии, снятый вопрос и разрешение — нет", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    const mark = (seq: number, q: string, m: { by?: string; kind?: string; answer: unknown }): TalkRecord => ({ ...base("t-1", seq), kind: "mark", what: "answer", id: `q${seq}`, ...(m.by ? { by: m.by } : {}), asked: { q: { id: `q${seq}`, kind: m.kind ?? "question", text: q, input: { questions: [{ question: q }, { question: "Кто делает?" }] } }, answer: m.answer } }) as unknown as TalkRecord;
    const mac = "mac~yuri@example.com", to = (q: string, a: string) => ({ answers: { [q]: a, "Кто делает?": "code" } });
    expect((await write(s, [mark(1, "Когда начинать?", { by: mac, answer: to("Когда начинать?", "После уборки") }), mark(2, "Стирать?", { by: "lead@server", answer: to("Стирать?", "Да") }), mark(3, "Ждать?", { answer: "cancelled" }), mark(4, "Запустить?", { by: mac, kind: "permission", answer: { action: "allow" } })])).ok).toBe(true);
    const ask = (text: string) => spoken(s.env, s.deps.fetch!, s.fleet, { session: "site@laptop", text });
    expect(await ask("после уборки")).toEqual({ who: "~yuri@example.com", words: "Когда начинать? → После уборки\nКто делает? → code", id: "q1" });
    expect([await ask("стирать"), await ask("ждать"), await ask("запустить")]).toEqual([null, null, null]);
  });

});

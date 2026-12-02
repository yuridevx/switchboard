// Эталоны истории разговоров: записи разговора из файла журнала машины — в таблице истории ClickHouse, чтение отрезком, отметка отката.
// Источник — дизайн «Gemini во флоте: один разговор, любые харнесы»: слово пользователя 2 дек. — «история в ClickHouse; протокол записи истории универсальный».
// SQL против настоящего ClickHouse проверяет живой шаг «N = N» в коробке; здесь — что служба кладёт, чем отбирает и что отдаёт.
import { describe, expect, it } from "vitest";
import type { TalkRecord } from "@sb/protocol";
import { readTalk } from "./analytics/analytics.ts";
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
    if (!q.startsWith("SELECT")) return new Response("");
    const mine = [...talk.values()].filter((r) => r.fleet === p.get("param_fleet"));
    if (q.includes("GROUP BY talk")) {
      // каталог и поиск: разговоры машин из параметра, со словом — только те, где оно есть
      const machines = (p.get("param_machines") ?? "[]").slice(1, -1).split(",").map((x) => x.slice(1, -1));
      const word = p.get("param_q")?.toLowerCase();
      const has = (r: Row) => !!word && String(r.text).toLowerCase().includes(word);
      const seen = mine.filter((r) => machines.includes(String(r.machine)) && (!q.includes("session = ") || r.session === p.get("param_session")));
      const data = [...new Set(seen.map((r) => String(r.talk)))].map((t) => {
        const rows = seen.filter((r) => r.talk === t).sort((a, b) => Number(a.seq) - Number(b.seq));
        const hit = rows.find(has);
        return { talk: t, whose: rows.at(-1)!.session, host: rows.at(-1)!.machine, last: String(Math.round(Math.max(...rows.map((r) => Number(r.at))) * 1000)), records: String(rows.at(-1)!.seq), title: rows.find((r) => r.kind === "in")?.text ?? "", hit: hit?.seq ?? 0, hitText: hit?.text ?? "", found: !!hit };
      }).filter((r) => !word || r.found).sort((a, b) => Number(b.last) - Number(a.last)).slice(0, Number(p.get("param_limit")));
      return Response.json({ data });
    }
    if (q.startsWith("SELECT talk")) return Response.json({ data: mine.filter((r) => r.session === p.get("param_session")).sort((a, b) => Number(b.at) - Number(a.at) || Number(b.seq) - Number(a.seq)).slice(0, 1).map((r) => ({ talk: r.talk })) });
    const own = mine.filter((r) => r.talk === p.get("param_talk"));
    if (q.includes("kind = 'mark'")) return Response.json({ data: own.filter((r) => r.kind === "mark" && "upto" in JSON.parse(String(r.data))).sort((a, b) => Number(a.seq) - Number(b.seq)).map((r) => ({ data: r.data })) });
    const hidden = [...q.matchAll(/NOT \(seq > (\d+) AND seq < (\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    const fits = (r: Row) => !hidden.some(([a, b]) => Number(r.seq) > a && Number(r.seq) < b) && (!q.includes("{before:") || Number(r.seq) < Number(p.get("param_before"))) && (!q.includes("{after:") || Number(r.seq) > Number(p.get("param_after")));
    return Response.json({ data: own.filter(fits).sort((a, b) => Number(b.seq) - Number(a.seq)).slice(0, Number(p.get("param_limit"))).map((r) => ({ data: r.data })) });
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
const write = (s: Stand, records: unknown[], pos = 0, as = "klaptop", file = FILE) => s.ask("log.write", { file, pos, lines: records.map((r) => (typeof r === "string" ? r : JSON.stringify(r))) }, as);
const read = (s: Stand, i: Parameters<typeof readTalk>[3]) => readTalk(s.env, s.deps.fetch!, s.fleet, i);
const seqs = (r: { records: TalkRecord[] }) => r.records.map((x) => x.seq);

describe("история разговоров: записи в ClickHouse", () => {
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

  // эталон 5 дизайна: «чтение истории: отрезок с конца; машина не на связи — ответ тот же» — чьё: слово пользователя 2 дек. — «история в ClickHouse»
  it("отрезок с конца и раньше него — записи по порядку мест; разговор по сессии — её последний; связь с машиной не нужна", async () => {
    const s = stand(undefined, { env: CH });
    clickhouse(s);
    await write(s, [...turn("t-old", 1, "старое"), ...turn("t-1", 1, "раз"), ...turn("t-1", 5, "два"), ...turn("t-1", 9, "три")]);
    const tail = await read(s, { session: "site@laptop", limit: 5 });
    expect([tail.talk, seqs(tail), tail.more]).toEqual(["t-1", [8, 9, 10, 11, 12], true]);
    const head = await read(s, { talk: "t-1", before: 8, limit: 80 });
    expect([seqs(head), head.more]).toEqual([[1, 2, 3, 4, 5, 6, 7], false]);
    expect(tail.records[4]).toEqual(turn("t-1", 9, "три")[3]);
    // дочитать после места — как подписка зрителя
    expect(seqs(await read(s, { talk: "t-1", after: 10 }))).toEqual([11, 12]);
    // платформу чтение не спрашивает: машина сессии может быть не на связи
    expect(s.seen.delivered).toEqual([]);
    expect(await read(s, { session: "нет@laptop" })).toEqual({ talk: "", records: [], more: false });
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
    // каталог без слов: админ видит оба разговора, новые первыми; Аня до машины Олега не достаёт
    expect((await find({})).map((t) => t.talk)).toEqual(["t-2", "t-1"]);
    expect((await find({}, "kanya1")).map((t) => t.talk)).toEqual(["t-1"]);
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

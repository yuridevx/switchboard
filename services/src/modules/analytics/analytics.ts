// История — ClickHouse: записи разговоров и строки журналов машин. Машина шлёт свои файлы пачками с места остановки; расход считается
// прямо из записей ответа модели — отдельной таблицы вызовов нет. Его отказ ломает только отчёты и чтение истории: точки и подъём от него не зависят.
import { analyticsQuery, analyticsState, canReach, hiddenBy, logQuery, logWrite, pricesGet, pricesSet, sessionHistory, talkFind, talkWord, machineOf, personOf, Refusal, CALL_MS, within, TALK_FILE, TalkRecord, wordOf, type LogLine, type LogRow, type Prices, type TalkHit, type TroubleAt } from "@sb/protocol";
import { type Env, type Module, changed, handle } from "../../env.ts";
import { clickhouse, fleetBase } from "../../clickhouse.ts";
import { records } from "../../records.ts";

const NAME = "analytics";
/** Записи модуля: цены моделей флота одной записью. История — в ClickHouse, ей эти записи не нужны. */
const db = (env: Env, fleet: string) => records(env, fleet, NAME, ["CREATE TABLE IF NOT EXISTS prices (one INTEGER PRIMARY KEY CHECK (one = 1), value TEXT NOT NULL)"]);

/** Таблица цен флота: модель (или начало её имени) → доллары за миллион токенов. Не задана — пустая. */
async function prices(env: Env, fleet: string): Promise<Prices> {
  const r = await db(env, fleet).first<{ value: string }>("SELECT value FROM prices WHERE one = 1");
  return r ? (JSON.parse(r.value) as Prices) : {};
}

/** Стоимость вызовов модели по таблице цен: берётся самое длинное имя, с которого начинается модель. Цены нет — стоимости нет. */
export function costOf(table: Prices | null, model: string, t: { input: number; output: number; cacheRead: number; cacheWrite: number }): number | undefined {
  if (!table) return undefined;
  const key = Object.keys(table).filter((k) => model.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  if (key === undefined) return undefined;
  const p = table[key]!;
  return (t.input * (p.input ?? 0) + t.output * (p.output ?? 0) + t.cacheRead * (p.cacheRead ?? 0) + t.cacheWrite * (p.cacheWrite ?? 0)) / 1_000_000;
}
const CH_MS = 30_000;

/** История флота: строки журналов машин. Ключ строки — машина, файл журнала, начало пачки в файле и номер строки в пачке: повтор пачки строк не добавляет. */
const LOG = "sb2_log";
const CREATE_LOG = `CREATE TABLE IF NOT EXISTS ${LOG} (fleet String, machine String, file String, pos UInt64, n UInt32, at DateTime64(3), part String, level String, msg String,
  session String, account String, status UInt16, kind String, text String, data String) ENGINE = ReplacingMergeTree ORDER BY (fleet, machine, file, pos, n)`;
/** Поля строки журнала, у которых своя колонка; остальные идут в data. */
const COLUMNS = new Set(["t", "part", "level", "msg", "callsign", "account", "status", "kind", "why", "fleet", "machine"]);
/** Отбор по уровню — как у журнала машины: этот уровень и выше. */
const LEVELS: Record<string, string[]> = { info: ["info", "warn", "error"], warn: ["warn", "error"], error: ["error"] };

/** Сколько знаков вокруг найденного слова и сколько знаков первого входящего в заголовке разговора. */
const AROUND = 60;
const TITLE = 120;

/** История разговоров: по записи на строку. Ключ — флот, разговор и место записи: повтор пачки записей не добавляет. data — запись целиком;
 *  у полей, по которым история отбирает, ищет и считает расход, свои колонки. */
const TALK = "sb2_talk";
/** Текст размышлений модели в записи ответа: части think из колонки data, по строке на часть. У записи другого вида — пусто.
 *  Зашифрованных и пустых размышлений в записи нет: их движок не пишет. */
const THINK = "if(kind = 'out', arrayStringConcat(arrayMap(p -> JSONExtractString(p, 'text'), arrayFilter(p -> JSONExtractString(p, 't') = 'think', JSONExtractArrayRaw(data, 'parts'))), '\\n'), '')";
const CREATE_TALK = `CREATE TABLE IF NOT EXISTS ${TALK} (fleet String, talk String, seq UInt32, at DateTime64(3), kind LowCardinality(String), session String, machine String,
  project String, harness LowCardinality(String), model String, account String, text String, data String) ENGINE = ReplacingMergeTree ORDER BY (fleet, talk, seq)`;

/** Строка файла разговора машины → строка истории; строка не формы записи — не запись. */
function talkRow(fleet: string, machine: string, line: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const got = TalkRecord.safeParse(raw);
  if (!got.success) return null;
  const r = got.data;
  // текст записи — для поиска: слова реплики; у ответа модели — её текстовые части
  const text = r.kind === "out" ? r.parts.flatMap((p) => (p.t === "text" ? [p.text] : [])).join("\n") : "text" in r ? (r.text ?? "") : "";
  const own = r.kind === "out" ? { project: r.project ?? "", harness: r.harness, model: r.model ?? "", account: r.account ?? "" } : { project: "", harness: "", model: "", account: "" };
  return JSON.stringify({ fleet, talk: r.talk, seq: r.seq, at: r.at / 1000, kind: r.kind, session: r.session, machine, ...own, text, data: JSON.stringify(r) });
}

/** Только переписка с людьми: входящие от людей, ответы с вопросом человеку или сообщением ему, итоги вопросов. Человека называет адрес с «~». */
const PEOPLE = `((kind = 'in' AND position(JSONExtractString(data, 'from'), '~') > 0) OR (kind = 'out' AND (position(data, '"kind":"ask"') > 0 OR position(data, 'reach_send') > 0)) OR (kind = 'mark' AND JSONExtractString(data, 'what') = 'answer'))`;
/** Сколько бед сессии отдаёт один отрезок истории. */
const TROUBLES = 200;

type Segment = { talk: string; machine: string; session: string; records: TalkRecord[]; cut: boolean };
/** Отрезок разговора по местам записей, по порядку. Разговор называют сам или сессией — тогда берётся её последний разговор.
 *  before и after — места: записи раньше before, позже after; limit — сколько с конца отрезка. Записи, скрытые отметкой отката или очистки, не отдаются.
 *  machine и session — чей разговор: по ним вход проверяет доступ и находит беды сессии. */
export async function readTalk(env: Env, f: typeof fetch, fleet: string, i: { talk?: string; session?: string; before?: number; after?: number; limit?: number; people?: boolean }): Promise<Segment> {
  await ensure(env, f, TALK, CREATE_TALK);
  const data = async (query: string, params: Record<string, string>) => (JSON.parse(await ch(env, f, query, undefined, params)) as { data: Record<string, string>[] }).data;
  const own = i.talk
    ? await data(`SELECT talk, machine, session FROM ${TALK} WHERE fleet = {fleet:String} AND talk = {talk:String} ORDER BY seq DESC LIMIT 1 FORMAT JSON`, { fleet, talk: i.talk })
    : await data(`SELECT talk, machine, session FROM ${TALK} WHERE fleet = {fleet:String} AND session = {session:String} ORDER BY at DESC, seq DESC LIMIT 1 FORMAT JSON`, { fleet, session: i.session ?? "" });
  const { talk, machine = "", session = "" } = own[0] ?? {};
  if (!talk) return { talk: "", machine: "", session: "", records: [], cut: false };
  const params: Record<string, string> = { fleet, talk };
  // отметки отката и очистки разговора: что они скрывают, считает правило договора
  const marks = (await data(`SELECT data FROM ${TALK} FINAL WHERE fleet = {fleet:String} AND talk = {talk:String} AND kind = 'mark' AND (JSONHas(data, 'upto') OR JSONExtractString(data, 'what') = 'clear') ORDER BY seq FORMAT JSON`, params)).map((r) => JSON.parse(r.data!) as TalkRecord);
  const where = ["fleet = {fleet:String}", "talk = {talk:String}", ...hiddenBy(marks).map(([from, to]) => `NOT (seq > ${from} AND seq < ${to})`)];
  if (i.before !== undefined) (where.push("seq < {before:UInt32}"), (params.before = String(i.before)));
  if (i.after !== undefined) (where.push("seq > {after:UInt32}"), (params.after = String(i.after)));
  if (i.people) where.push(PEOPLE);
  const limit = Math.min(i.limit ?? 80, 200);
  // «после места» читается от него вперёд, остальное — с конца: ответ в обоих случаях по порядку мест
  const order = i.after !== undefined && i.before === undefined ? "ASC" : "DESC";
  const rows = await data(`SELECT data FROM ${TALK} FINAL WHERE ${where.join(" AND ")} ORDER BY seq ${order} LIMIT {limit:UInt32} FORMAT JSON`, { ...params, limit: String(limit + 1) });
  const records = rows.slice(0, limit).map((r) => JSON.parse(r.data!) as TalkRecord);
  return { talk, machine, session, records: order === "ASC" ? records : records.reverse(), cut: rows.length > limit };
}

/** Слово человека в разговоре сессии по номеру его сообщения или вопроса, на который он ответил: кто и что сказал — из самой записи истории, её
 *  пишет ядро Host. Записи нет или в ней не слово человека (wordOf) — null. */
export async function spoken(env: Env, f: typeof fetch, fleet: string, i: { session: string; id: string }): Promise<{ who: string; words: string } | null> {
  if (!env.CH_URL) throw new Refusal("analytics_unavailable", "аналитика не подключена");
  await ensure(env, f, TALK, CREATE_TALK);
  const query = `SELECT data FROM ${TALK} FINAL WHERE fleet = {fleet:String} AND session = {session:String} AND (kind = 'in' OR (kind = 'mark' AND JSONExtractString(data, 'what') = 'answer')) AND JSONExtractString(data, 'id') = {id:String} LIMIT 1 FORMAT JSON`;
  const row = (JSON.parse(await ch(env, f, query, undefined, { fleet, ...i })) as { data: { data: string }[] }).data[0];
  if (!row) return null;
  const word = wordOf(JSON.parse(row.data) as TalkRecord);
  return word ? { who: personOf(word.who)!, words: word.words } : null;
}

/** Что делать при отказе сверки слова тому, кто нёс его закреплённому — документу или записи памяти. */
export const FIXED_HINT = "Закреплённое меняет его слово: предложи замену — она будет ждать слова";
/** Слово человека по ссылке на его сообщение — одна сверка на флот: сессия ссылки стоит в проекте project, и запись её разговора
 *  с этим номером есть в истории. Кто и что сказал — из записи, а не из вызова. Не сошлось — отказ no_word: что не сошлось и hint. */
export async function cited(c: { env: Env; fetch: typeof fetch; fleet: string }, sessions: Array<{ callsign: string; spec: { project?: string | null } }>, project: string, at: { session: string; id: string }, /** что делать спросившему при отказе — у каждого своё: документу — предложить замену, тикету — своя строка */ hint: string): Promise<{ who: string; words: string }> {
  if (sessions.find((s) => s.callsign === at.session)?.spec.project !== project) throw new Refusal("no_word", `сессии ${at.session} в этом проекте нет: слово человека принимается из разговора сессии того же проекта. ${hint}`);
  const said = await spoken(c.env, c.fetch, c.fleet, at);
  if (!said) throw new Refusal("no_word", `в истории флота нет сообщения человека с номером ${at.id} и его ответа на вопрос с этим номером в разговоре сессии ${at.session}. ${hint}`);
  return said;
}

/** Беды сессии за время отрезка: строки журнала машины о ней уровня warn и error. Беда встаёт за записью, после которой пришла; в таблице разговоров её нет.
 *  Отрезок с конца разговора берёт беды до нынешнего часа; отрезок из середины — до первой записи после него. */
async function troublesOf(env: Env, f: typeof fetch, fleet: string, seg: Segment, tail: boolean): Promise<TroubleAt[]> {
  const first = seg.records[0], last = seg.records.at(-1);
  if (!first || !last) return [];
  await ensure(env, f, LOG, CREATE_LOG);
  const data = async (query: string, params: Record<string, string>) => (JSON.parse(await ch(env, f, query, undefined, params)) as { data: Record<string, string | number>[] }).data;
  const params: Record<string, string> = { fleet, machine: seg.machine, session: seg.session, from: String(first.at), limit: String(TROUBLES) };
  let upto = "";
  if (!tail) {
    const next = await data(`SELECT toUnixTimestamp64Milli(min(at)) AS ms, count() AS n FROM ${TALK} FINAL WHERE fleet = {fleet:String} AND talk = {talk:String} AND seq > {seq:UInt32} FORMAT JSON`, { fleet, talk: seg.talk, seq: String(last.seq) });
    if (Number(next[0]?.n ?? 0) > 0) (upto = " AND at < fromUnixTimestamp64Milli({to:Int64})"), (params.to = String(next[0]!.ms));
  }
  const rows = await data(`SELECT toUnixTimestamp64Milli(at) AS ms, level, msg, text FROM ${LOG} FINAL
    WHERE fleet = {fleet:String} AND machine = {machine:String} AND session = {session:String} AND level IN ('warn', 'error') AND at >= fromUnixTimestamp64Milli({from:Int64})${upto}
    ORDER BY at LIMIT {limit:UInt32} FORMAT JSON`, params);
  return rows.map((r) => {
    const at = Number(r.ms);
    return { after: seg.records.findLast((x) => x.at <= at)?.seq ?? 0, at, level: r.level === "error" ? "error" as const : "warn" as const, msg: String(r.msg), ...(r.text ? { why: String(r.text) } : {}) };
  });
}

/** Таблицы, заведённые в этом экземпляре Worker'а. */
const created = new Set<string>();
async function ensure(env: Env, f: typeof fetch, table: string, ddl: string): Promise<void> {
  if (created.has(table)) return;
  await ch(env, f, ddl);
  created.add(table);
}

/** Строка журнала машины → строка истории; недописанная строка — не запись. */
function logRow(fleet: string, machine: string, file: string, pos: number, n: number, text: string): string | null {
  let l: Record<string, unknown> | null;
  try {
    l = JSON.parse(text) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (!l || typeof l.t !== "number" || typeof l.msg !== "string") return null;
  const rest = Object.fromEntries(Object.entries(l).filter(([k]) => !COLUMNS.has(k)));
  const word = (v: unknown) => (typeof v === "string" ? v : "");
  return JSON.stringify({
    fleet, machine, file, pos, n, at: l.t / 1000, part: word(l.part), level: word(l.level), msg: l.msg, session: word(l.callsign), account: word(l.account),
    status: typeof l.status === "number" ? l.status : 0, kind: word(l.kind), text: word(l.why), data: Object.keys(rest).length ? JSON.stringify(rest) : "",
  });
}

/** Строка истории от службы флота: file — имя службы, msg — имя строки; machine — машина, которой событие касается (строку без машины видит только админ);
 *  account — аккаунт Claude, о котором строка: то же поле, что у строк машин.
 *  Ключ строки — время и случайный номер: повторов у неё нет. Аналитика не подключена — строки нет.
 *  Несколько строк одного события идут одной вставкой. */
type Line = { file: string; msg: string; machine?: string; session?: string; account?: string; level?: "info" | "warn" | "error"; kind?: string; text?: string; data?: unknown };
export async function line(env: Env, f: typeof fetch, fleet: string, l: Line | Line[]): Promise<void> {
  const all = Array.isArray(l) ? l : [l];
  if (!env.CH_URL || !all.length) return;
  const at = Date.now();
  await ensure(env, f, LOG, CREATE_LOG);
  await ch(env, f, `INSERT INTO ${LOG} FORMAT JSONEachRow`, all.map((x) => JSON.stringify({
    fleet, machine: x.machine ?? "", file: x.file, pos: at, n: Math.floor(Math.random() * 0xffffffff), at: at / 1000, part: "services", level: x.level ?? "info", msg: x.msg,
    session: x.session ?? "", account: x.account ?? "", status: 0, kind: x.kind ?? "", text: x.text ?? "", data: x.data === undefined ? "" : JSON.stringify(x.data),
  })).join("\n"));
}

/** Строки журнала части, у которой своего пути в историю нет (платформа): та же форма строки, что у журнала машины, и та же раскладка по колонкам.
 *  Флот и машина — из строки; file — часть; ключ — время строки и случайный номер. Строки одного флота идут одной вставкой.
 *  Строка без флота не пишется: читателя у неё нет. Аналитика не подключена — строк нет. */
export async function journal(env: Env, f: typeof fetch, lines: LogLine[]): Promise<void> {
  const rows = lines.filter((l) => l.fleet).map((l) => logRow(l.fleet!, l.machine ?? "", l.part, l.t, Math.floor(Math.random() * 0xffffffff), JSON.stringify(l))).filter((r): r is string => r !== null);
  if (!env.CH_URL || !rows.length) return;
  await ensure(env, f, LOG, CREATE_LOG);
  await ch(env, f, `INSERT INTO ${LOG} FORMAT JSONEachRow`, rows.join("\n"));
}

/** Строка журнала о вызове инструмента сервером MCP: msg tool, сессия — кто звал, машина — его машина; в data — инструмент, знаков ответа, время. */
export function toolLine(env: Env, f: typeof fetch, fleet: string, machine: string, l: { tool: string; from: string; ms: number; ok: boolean; chars: number; images?: number; trace?: string }): Promise<void> {
  const { from, ...data } = l;
  return line(env, f, fleet, { file: "tools", msg: "tool", machine, session: from, level: l.ok ? "info" : "warn", data });
}

/** Запрос к базе истории флота: запрос — в адресе, данные вставки — телом. */
const ch = (env: Env, f: typeof fetch, query: string, body?: string, params: Record<string, string> = {}): Promise<string> =>
  clickhouse(f, fleetBase(env)!, query, { body: body ?? "", params, ms: CH_MS });

/** Разрез расхода — колонка записи ответа. Человек — хозяин машины: его называет платформа, расход складывается по машинам. */
const KEY: Record<string, string> = { day: "toString(toDate(at))", model: "model", machine: "machine", session: "session", person: "machine", project: "project", account: "account" };
/** Токены вызова лежат в записи ответа модели — и только у той записи, что несёт счёт вызова: вызовов столько, сколько таких записей. */
const tokens = (field: string) => `sum(JSONExtractUInt(data, 'usage', '${field}'))`;

export const analytics: Module = {
  name: NAME,
  handlers: [
    handle(pricesGet, async (_i, ctx) => {
      return { prices: await prices(ctx.env, ctx.fleet) };
    }),

    /** Запись заменяет цены целиком; страницы узнают кадром «изменилось». Строки журнала и истории — измерения: кадра не дают. */
    handle(pricesSet, async (i, ctx) => {
      await db(ctx.env, ctx.fleet).run("INSERT OR REPLACE INTO prices (one, value) VALUES (1, ?)", JSON.stringify(i.prices));
      await changed(ctx, NAME);
      return {};
    }),

    handle(analyticsQuery, async (i, ctx) => {
      if (!ctx.env.CH_URL) throw new Refusal("analytics_unavailable", "аналитика не подключена");
      if (i.machine && !canReach(ctx.who, i.machine)) throw new Refusal("forbidden", `до машины ${i.machine} вы не достаёте`);
      const machines = i.machine ? [i.machine] : ctx.who.machines;
      // разрез и модель: стоимость считается по модели, затем складывается по разрезу. Записи, скрытые откатом, в расходе остаются: вызовы были сделаны.
      // Имена итогов не совпадают с именами колонок: ClickHouse подставил бы итог и в условие отбора
      const query = `SELECT ${KEY[i.by]} AS k, model AS m, count() AS calls, ${tokens("in")} AS input, ${tokens("out")} AS output, ${tokens("cached")} AS cacheRead, ${tokens("written")} AS cacheWrite
        FROM ${TALK} FINAL
        WHERE fleet = {fleet:String} AND has({machines:Array(String)}, machine) AND kind = 'out' AND JSONHas(data, 'usage') AND at >= parseDateTimeBestEffort({from:String}) AND at < parseDateTimeBestEffort({to:String})
        GROUP BY k, m ORDER BY k FORMAT JSON`;
      let text: string;
      try {
        // на свежем ClickHouse таблицы нет, пока её не завела первая запись: чтение заводит её так же, как запись
        await ensure(ctx.env, ctx.fetch, TALK, CREATE_TALK);
        text = await ch(ctx.env, ctx.fetch, query, undefined, { fleet: ctx.fleet, machines: `[${machines.map((m) => `'${m}'`).join(",")}]`, from: i.since, to: i.until });
      } catch (e) {
        throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e));
      }
      const data = (JSON.parse(text) as { data: Record<string, string | number>[] }).data;
      const table = await prices(ctx.env, ctx.fleet);
      const owners = i.by === "person" ? new Map((await ctx.platform.machines(ctx.fleet)).map((m) => [m.name, m.owner])) : null;
      const rows = new Map<string, { key: string; calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost?: number }>();
      for (const r of data) {
        const t = { input: Number(r.input), output: Number(r.output), cacheRead: Number(r.cacheRead), cacheWrite: Number(r.cacheWrite) };
        const cost = costOf(table, String(r.m ?? ""), t);
        const key = owners ? (owners.get(String(r.k)) ?? "") : String(r.k);
        const row = rows.get(key) ?? { key, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        row.calls += Number(r.calls);
        for (const k of ["input", "output", "cacheRead", "cacheWrite"] as const) row[k] += t[k];
        // стоимость — только по моделям с известной ценой
        if (cost !== undefined) row.cost = (row.cost ?? 0) + cost;
        rows.set(row.key, row);
      }
      // по людям строки сложены из машин: порядок — по ключу, как у остальных разрезов
      return { rows: owners ? [...rows.values()].sort((x, y) => x.key.localeCompare(y.key)) : [...rows.values()] };
    }),

    /** Состояние: один запрос в ClickHouse — сколько записей разговоров принято от каждой машины и когда последняя. */
    handle(analyticsState, async (_i, ctx) => {
      if (!ctx.env.CH_URL) return { on: false, ok: false, machines: [] };
      const started = Date.now();
      let data: Array<{ machine: string; rows: string | number; last: string | number }>;
      try {
        await ensure(ctx.env, ctx.fetch, TALK, CREATE_TALK);
        const text = await ch(ctx.env, ctx.fetch, `SELECT machine, count() AS rows, toUnixTimestamp64Milli(max(at)) AS last FROM ${TALK} FINAL WHERE fleet = {fleet:String} GROUP BY machine FORMAT JSON`, undefined, { fleet: ctx.fleet });
        data = (JSON.parse(text) as { data: typeof data }).data;
      } catch (e) {
        return { on: true, ok: false, error: e instanceof Error ? e.message : String(e), machines: [] };
      }
      const ms = Date.now() - started;
      const machines = ctx.who.machines.map((machine) => {
        const row = data.find((r) => r.machine === machine);
        const last = Number(row?.last ?? 0);
        return { machine, rows: Number(row?.rows ?? 0), ...(last ? { last } : {}) };
      });
      return { on: true, ok: true, ms, machines };
    }),

    /** Пачка строк журнала машины — в ClickHouse внутри запроса: ответ после записи. Не принял — отказ словом, машина пришлёт пачку снова с того же места. */
    handle(logWrite, async (i, ctx) => {
      if (!ctx.env.CH_URL) throw new Refusal("analytics_unavailable", "аналитика не подключена");
      const machine = machineOf(ctx.who.addr)!;
      // файл разговора — записи истории разговоров; остальные файлы — строки журнала
      const talk = TALK_FILE.test(i.file);
      const rows = (talk ? i.lines.map((text) => talkRow(ctx.fleet, machine, text)) : i.lines.map((text, n) => logRow(ctx.fleet, machine, i.file, i.pos, n, text))).filter((r): r is string => r !== null);
      if (!rows.length) return {};
      const [table, ddl] = talk ? [TALK, CREATE_TALK] : [LOG, CREATE_LOG];
      try {
        await ensure(ctx.env, ctx.fetch, table, ddl);
        await ch(ctx.env, ctx.fetch, `INSERT INTO ${table} FORMAT JSONEachRow`, rows.join("\n"));
      } catch (e) {
        throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e));
      }
      return {};
    }),

    /** Разговор сессии записями — из истории: машина сессии для чтения не нужна. Человек читает разговоры машин, до которых достаёт. */
    handle(sessionHistory, async (i, ctx) => {
      if (!ctx.env.CH_URL) throw new Refusal("analytics_unavailable", "аналитика не подключена");
      if (!i.to && !i.talk) throw new Refusal("bad_input", "session.history: назовите to — позывной сессии — или talk — номер разговора");
      const reach = (machine: string | null) => {
        if (!machine || !canReach(ctx.who, machine)) throw new Refusal("forbidden", `до машины ${machine ?? i.to} вы не достаёте`);
      };
      // по позывному машина известна до чтения: чужой разговор не читается вовсе
      if (i.to && !i.talk) reach(machineOf(i.to));
      try {
        const seg = await readTalk(ctx.env, ctx.fetch, ctx.fleet, { ...(i.talk ? { talk: i.talk } : { session: i.to }), before: i.before, after: i.after, limit: i.limit, people: i.people });
        if (seg.talk) reach(seg.machine);
        const troubles = i.people ? [] : await troublesOf(ctx.env, ctx.fetch, ctx.fleet, seg, i.before === undefined);
        return { talk: seg.talk, records: seg.records, cut: seg.cut, ...(troubles.length ? { troubles } : {}) };
      } catch (e) {
        if (e instanceof Refusal) throw e;
        throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e));
      }
    }),

    handle(talkWord, async (i, ctx) => cited(ctx, await within(ctx.platform.sessions(ctx.fleet), CALL_MS, "платформа не назвала сессии"), i.project, i.at, FIXED_HINT)),

    /** Каталог разговоров и поиск слов по ним — из истории. Слово ищется в тексте записей и в размышлениях модели; у найденного разговора —
     *  первая запись со словом. */
    handle(talkFind, async (i, ctx) => {
      if (!ctx.env.CH_URL) throw new Refusal("analytics_unavailable", "аналитика не подключена");
      const limit = Math.min(i.limit ?? 50, 200);
      const params: Record<string, string> = { fleet: ctx.fleet, machines: `[${ctx.who.machines.map((m) => `'${m}'`).join(",")}]`, limit: String(limit) };
      const where = ["fleet = {fleet:String}", "has({machines:Array(String)}, machine)"];
      const add = (cond: string, name: string, value: string | undefined) => {
        if (!value) return;
        where.push(cond);
        params[name] = value;
      };
      add("session = {session:String}", "session", i.session);
      add(`talk IN (SELECT talk FROM ${TALK} WHERE fleet = {fleet:String} AND project = {project:String})`, "project", i.project);
      const q = i.q?.trim();
      // слово: разговоры, где оно есть, и первая запись с ним. Имена итогов не совпадают с именами колонок: ClickHouse подставил бы итог и в условие отбора
      // слово ищется в видимом тексте записи и в размышлении модели: его текст лежит в частях think записи ответа (колонка data), в поисковой
      // колонке text его нет. Вызовы инструментов и их входы в поиск не идут. Найдено только в размышлении — hitThink
      const inText = "positionCaseInsensitiveUTF8(text, {q:String}) > 0", has = `(${inText} OR positionCaseInsensitiveUTF8(${THINK}, {q:String}) > 0)`;
      const found = q ? `, minIf(seq, ${has}) AS hit, argMinIf(if(${inText}, text, ${THINK}), seq, ${has}) AS hitText, argMinIf(NOT (${inText}), seq, ${has}) AS hitThink` : "";
      if (q) params.q = q;
      const query = `SELECT talk, argMax(session, seq) AS whose, argMax(machine, seq) AS host, toUnixTimestamp64Milli(max(at)) AS last, max(seq) AS records, argMinIf(text, seq, kind = 'in') AS title${found}
        FROM ${TALK} FINAL WHERE ${where.join(" AND ")} GROUP BY talk ${q ? `HAVING countIf(${has}) > 0 ` : ""}ORDER BY last DESC LIMIT {limit:UInt32} FORMAT JSON`;
      let text: string;
      try {
        await ensure(ctx.env, ctx.fetch, TALK, CREATE_TALK);
        text = await ch(ctx.env, ctx.fetch, query, undefined, params);
      } catch (e) {
        throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e));
      }
      const around = (s: string) => {
        const at = s.toLowerCase().indexOf(q!.toLowerCase());
        return s.slice(Math.max(0, at - AROUND), at + q!.length + AROUND);
      };
      const talks: TalkHit[] = (JSON.parse(text) as { data: Record<string, string | number>[] }).data.map((r) => ({
        talk: String(r.talk), session: String(r.whose), machine: String(r.host), last: Number(r.last), records: Number(r.records),
        ...(r.title ? { title: String(r.title).slice(0, TITLE) } : {}), ...(q ? { hit: { seq: Number(r.hit), text: around(String(r.hitText)), ...(Number(r.hitThink) ? { think: true as const } : {}) } } : {}),
      }));
      return { talks };
    }),

    /** История флота: строки журналов машин, до которых человек достаёт, и строки служб о них, новые первыми. Строку службы без машины видит админ. */
    handle(logQuery, async (i, ctx) => {
      if (!ctx.env.CH_URL) throw new Refusal("analytics_unavailable", "аналитика не подключена");
      if (i.machine && !canReach(ctx.who, i.machine)) throw new Refusal("forbidden", `до машины ${i.machine} вы не достаёте`);
      const limit = Math.min(i.limit ?? 100, 1000);
      const list = (items: string[]) => `[${items.map((m) => `'${m}'`).join(",")}]`;
      const where = ["fleet = {fleet:String}", ctx.who.admin && !i.machine ? "(has({machines:Array(String)}, machine) OR machine = '')" : "has({machines:Array(String)}, machine)"];
      const params: Record<string, string> = { fleet: ctx.fleet, machines: list(i.machine ? [i.machine] : ctx.who.machines), limit: String(limit + 1) };
      const add = (cond: string, name: string, value: string | undefined) => {
        if (value === undefined || value === "") return;
        where.push(cond);
        params[name] = value;
      };
      add("startsWith(msg, {msg:String})", "msg", i.msg);
      add("session = {session:String}", "session", i.session);
      add("account = {account:String}", "account", i.account);
      add("has({levels:Array(String)}, level)", "levels", i.level ? list(LEVELS[i.level]!) : undefined);
      add("at >= fromUnixTimestamp64Milli({since:Int64})", "since", i.since === undefined ? undefined : String(i.since));
      add("at < fromUnixTimestamp64Milli({before:Int64})", "before", i.before === undefined ? undefined : String(i.before));
      // время строки отдаётся под своим именем: псевдоним at перекрыл бы колонку at в условии — since перестал бы отсекать, а before дал бы пусто
      const query = `SELECT toUnixTimestamp64Milli(at) AS ms, machine, part, level, msg, session, account, status, kind, text, data FROM ${LOG} FINAL
        WHERE ${where.join(" AND ")} ORDER BY at DESC LIMIT {limit:UInt32} FORMAT JSON`;
      let text: string;
      try {
        await ensure(ctx.env, ctx.fetch, LOG, CREATE_LOG);
        text = await ch(ctx.env, ctx.fetch, query, undefined, params);
      } catch (e) {
        throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e));
      }
      const data = (JSON.parse(text) as { data: Record<string, string | number>[] }).data;
      const lines: LogRow[] = data.slice(0, limit).map((r) => ({
        at: Number(r.ms), machine: String(r.machine), part: String(r.part), level: String(r.level), msg: String(r.msg),
        ...(r.session ? { session: String(r.session) } : {}), ...(r.account ? { account: String(r.account) } : {}), ...(Number(r.status) ? { status: Number(r.status) } : {}),
        ...(r.kind ? { kind: String(r.kind) } : {}), ...(r.text ? { text: String(r.text) } : {}), ...(r.data ? { data: JSON.parse(String(r.data)) as unknown } : {}),
      }));
      return { lines, cut: data.length > limit };
    }),
  ],
};

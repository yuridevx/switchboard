// История — ClickHouse: записи разговоров и строки журналов машин. Машина шлёт свои файлы пачками с места остановки; расход считается
// прямо из записей ответа модели — отдельной таблицы вызовов нет. Его отказ ломает только отчёты и чтение истории: точки и подъём от него не зависят.
import { analyticsQuery, analyticsState, canReach, FIND_FROM, FIRST_WORDS, hiddenBy, kindOf, logQuery, logWrite, pricesGet, pricesSet, sessionHistory, talkFind, useAdd, useGet, type UseKey, machineOf, personOf, Refusal, saysIt, TALK_FILE, TalkRecord, wordOf, type LogLine, type FleetLine, type Prices, type TalkHit, type TroubleAt } from "@sb/protocol";
import { type Ctx, type Env, type Module, changed, handle } from "../../env.ts";
import { clickhouse, fleetBase } from "../../clickhouse.ts";
import { projects } from "../../project.ts";
import { records } from "../../records.ts";
import { countUse, daysOf, type Deed, since } from "./use.ts";

const NAME = "analytics";
/** Записи модуля: цены моделей флота одной записью. История — в ClickHouse, ей эти записи не нужны. */
const db = (env: Env, fleet: string) => records(env, fleet, NAME, ["CREATE TABLE IF NOT EXISTS prices (one INTEGER PRIMARY KEY CHECK (one = 1), value TEXT NOT NULL)"]);

/** Таблица цен флота: модель (или начало её имени) → доллары за миллион токенов. Не задана — пустая. */
async function prices(env: Env, fleet: string): Promise<Prices> {
  const r = await db(env, fleet).first<{ value: string }>("SELECT value FROM prices WHERE one = 1");
  return r ? (JSON.parse(r.value) as Prices) : {};
}

/** Стоимость вызовов модели по таблице цен: берётся самое длинное имя, с которого начинается модель. Цены нет — стоимости нет. */
export function costOf(table: Prices, model: string, t: { input: number; output: number; cacheRead: number; cacheWrite: number }): number | undefined {
  const p = Object.entries(table).filter(([k]) => model.startsWith(k)).sort(([a], [b]) => b.length - a.length)[0]?.[1];
  if (!p) return undefined;
  return (t.input * (p.input ?? 0) + t.output * (p.output ?? 0) + t.cacheRead * (p.cacheRead ?? 0) + t.cacheWrite * (p.cacheWrite ?? 0)) / 1_000_000;
}
const CH_MS = 30_000;

/** Таблицы истории лежат по месяцам: прошлые почти не меняются, и копия досылает только новое. Время повтора — из самой строки: он в том же месяце. */
const MONTHS = "PARTITION BY toYYYYMM(at, 'UTC')";
/** История флота: строки журналов машин. Ключ строки — машина, файл журнала, начало пачки в файле и номер строки в пачке: повтор пачки строк не добавляет. */
const LOG = "sb2_log";
const CREATE_LOG = `CREATE TABLE IF NOT EXISTS ${LOG} (fleet String, machine String, file String, pos UInt64, n UInt32, at DateTime64(3), part String, level String, msg String,
  session String, account String, status UInt16, kind String, text String, data String) ENGINE = ReplacingMergeTree ${MONTHS} ORDER BY (fleet, machine, file, pos, n)`;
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
/** Колонка think — текст размышлений модели в записи ответа: части think из data, по строке на часть; у записи другого вида — пусто. База считает
 *  её сама при вставке: поиск читает готовый текст, а не разбирает запись целиком. Зашифрованных и пустых размышлений в записи нет: их движок не пишет.
 *  Колонка usage — счёт вызова модели из той же записи ответа, пусто — счёта нет: расход за неделю складывает её, а не читает записи целиком.
 *  Индексы _parts — куски слова: поиск читает только записи, где они есть; слов короче куска договор не ищет. Гранула 128 КБ, а не 10 МБ:
 *  ради одной записи база распаковывает её целиком. Колонку и индекс готовой таблице даёт агент (ALTER TABLE … ADD, затем MATERIALIZE), гранулу — перелив. */
const THINK = "if(kind = 'out', arrayStringConcat(arrayMap(p -> JSONExtractString(p, 'text'), arrayFilter(p -> JSONExtractString(p, 't') = 'think', JSONExtractArrayRaw(data, 'parts'))), '\\n'), '')";
const CREATE_TALK = `CREATE TABLE IF NOT EXISTS ${TALK} (fleet String, talk String, seq UInt32, at DateTime64(3), kind LowCardinality(String), session String, machine String,
  project String, harness LowCardinality(String), model String, account String, text String, data String,
  think String MATERIALIZED ${THINK}, usage Map(LowCardinality(String), UInt64) MATERIALIZED JSONExtract(data, 'usage', 'Map(LowCardinality(String), UInt64)'),
  ${["text", "think"].map((c) => `INDEX ${c}_parts lowerUTF8(${c}) TYPE text(tokenizer = ngrams(${FIND_FROM}), posting_list_codec = 'bitpacking')`).join(", ")}) ENGINE = ReplacingMergeTree ${MONTHS} ORDER BY (fleet, talk, seq) SETTINGS index_granularity_bytes = 131072`;
type Table = typeof LOG | typeof TALK;
const CREATE: Record<Table, string> = { [LOG]: CREATE_LOG, [TALK]: CREATE_TALK };

/** Строка файла машины; недописанная — пусто. */
function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
/** Строка файла разговора машины → строка истории; строка не формы записи — не запись. */
function talkRow(fleet: string, machine: string, line: string): string | null {
  const got = TalkRecord.safeParse(parsed(line));
  if (!got.success) return null;
  const r = got.data;
  // текст записи — для поиска: слова реплики; у ответа модели — её текстовые части
  const text = r.kind === "out" ? r.parts.flatMap((p) => (p.t === "text" ? [p.text] : [])).join("\n") : "text" in r ? (r.text ?? "") : "";
  const own = r.kind === "out" ? { project: r.project ?? "", harness: r.harness, model: r.model ?? "", account: r.account ?? "" } : { project: "", harness: "", model: "", account: "" };
  return JSON.stringify({ fleet, talk: r.talk, seq: r.seq, at: r.at / 1000, kind: r.kind, session: r.session, machine, ...own, text, data: JSON.stringify(r) });
}

/** Только переписка с людьми: входящие от людей, ответы с вопросом человеку или сообщением ему, итоги вопросов. Человека называет адрес с «~». */
const PEOPLE = `((kind = 'in' AND position(JSONExtractString(data, 'from'), '~') > 0) OR (kind = 'out' AND (position(data, '"kind":"ask"') > 0 OR position(data, '"to":"~') > 0)) OR (kind = 'mark' AND JSONExtractString(data, 'what') = 'answer'))`;
/** Без записей, где кроме счёта вызова модели ничего нет: читать в них нечего, а место среди limit они бы заняли. */
const WORDS = "NOT (kind = 'out' AND JSONLength(data, 'parts') = 0)";
/** Сколько бед сессии отдаёт один отрезок истории. */
const TROUBLES = 200;

type Segment = { talk: string; machine: string; session: string; records: TalkRecord[]; cut: boolean };
/** Отрезок разговора по местам записей, по порядку. Разговор называют сам или сессией — тогда берётся её последний разговор.
 *  before и after — места: записи раньше before, позже after; limit — сколько с конца отрезка; words — без записей счёта. Записи, скрытые отметкой отката или очистки, не отдаются.
 *  machine и session — чей разговор: по ним вход проверяет доступ и находит беды сессии. */
export async function readTalk(env: Env, f: typeof fetch, fleet: string, i: { talk?: string; session?: string; before?: number; after?: number; limit?: number; people?: boolean; words?: boolean }): Promise<Segment> {
  const data = (query: string, params: Record<string, string>) => rowsOf<Record<string, string>>(env, f, TALK, query, params);
  const own = i.talk
    ? await data(`SELECT talk, machine, session FROM ${TALK} WHERE fleet = {fleet:String} AND talk = {talk:String} ORDER BY seq DESC LIMIT 1`, { fleet, talk: i.talk })
    : await data(`SELECT talk, machine, session FROM ${TALK} WHERE fleet = {fleet:String} AND session = {session:String} ORDER BY at DESC, seq DESC LIMIT 1`, { fleet, session: i.session ?? "" });
  const { talk, machine = "", session = "" } = own[0] ?? {};
  if (!talk) return { talk: "", machine: "", session: "", records: [], cut: false };
  // отметки отката и очистки разговора: что они скрывают, считает правило договора
  const marks = (await data(`SELECT data FROM ${TALK} FINAL WHERE fleet = {fleet:String} AND talk = {talk:String} AND kind = 'mark' AND (JSONHas(data, 'upto') OR JSONExtractString(data, 'what') = 'clear') ORDER BY seq`, { fleet, talk })).map((r) => JSON.parse(r.data!) as TalkRecord);
  const { where, params, add } = filter(["fleet = {fleet:String}", "talk = {talk:String}", ...hiddenBy(marks).map(([from, to]) => `NOT (seq > ${from} AND seq < ${to})`), ...(i.people ? [PEOPLE] : []), ...(i.words ? [WORDS] : [])], { fleet, talk });
  add("seq < {before:UInt32}", "before", i.before);
  add("seq > {after:UInt32}", "after", i.after);
  const limit = Math.min(i.limit ?? 80, 200);
  // «после места» читается от него вперёд, остальное — с конца: ответ в обоих случаях по порядку мест
  const order = i.after !== undefined && i.before === undefined ? "ASC" : "DESC";
  const rows = await data(`SELECT data FROM ${TALK} FINAL WHERE ${where.join(" AND ")} ORDER BY seq ${order} LIMIT {limit:UInt32}`, { ...params, limit: String(limit + 1) });
  const records = rows.slice(0, limit).map((r) => JSON.parse(r.data!) as TalkRecord);
  return { talk, machine, session, records: order === "ASC" ? records : records.reverse(), cut: rows.length > limit };
}

/** Столько последних слов человека в разговорах сессии служба просматривает: у сотой доли сессий их больше 240. */
const SAID = 300;
/** Слово человека в разговорах сессии по его началу (saysIt), новое первым: кто, что сказал и номер записи — из самой записи истории, её пишет ядро
 *  Host. Не нашлось — null. Ищут в разговорах сессии: ключ таблицы — разговор, отбор по одному позывному читал бы историю всего флота; и слово,
 *  сказанное до переезда сессии, лежит в том же разговоре под прежним позывным. far — сессия чужого проекта: годится лишь сообщение этих людей (only) и лишь
 *  с первого слова; ответ на вопрос начинается словами сессии, а не человека, и не годится. Разговор — один, нынешней сессии: прежняя под тем же именем писала
 *  до её открытия (since). Проект записи называют ответы модели: слово — после последнего её ответа в ином проекте. */
export async function spoken(env: Env, f: typeof fetch, fleet: string, i: { session: string; text: string; far?: { only: string[]; project: string; since: number } }): Promise<{ who: string; words: string; id: string } | null> {
  const { far } = i, talks = `fleet = {fleet:String} AND talk IN (SELECT talk FROM ${TALK} WHERE fleet = {fleet:String} AND session = {session:String}${far ? " AND at >= fromUnixTimestamp64Milli({since:Int64}) ORDER BY at DESC, seq DESC LIMIT 1" : ""})`;
  const here = far ? ` AND seq > (SELECT max(seq) FROM ${TALK} WHERE ${talks} AND kind = 'out' AND project <> {project:String})` : "";
  const query = `SELECT data FROM ${TALK} FINAL WHERE ${talks}${here} AND ((kind = 'in' AND position(JSONExtractString(data, 'from'), '~') > 0) OR (kind = 'mark' AND JSONExtractString(data, 'what') = 'answer')) ORDER BY at DESC, seq DESC LIMIT ${SAID}`;
  for (const { data } of await rowsOf<{ data: string }>(env, f, TALK, query, { fleet, session: i.session, ...(far ? { since: String(far.since), project: far.project } : {}) })) {
    const r = JSON.parse(data) as TalkRecord, word = wordOf(r);
    if (!word?.id || !saysIt(word.words, i.text, !!far)) continue;
    const who = personOf(word.who)!;
    if (!far || (r.kind === "in" && far.only.includes(who))) return { who, words: word.words, id: word.id };
  }
  return null;
}

/** Слово человека по его началу — одна сверка на флот: в истории разговоров названной сессии оно есть. Кто и что сказал — из записи, а не из вызова.
 *  Сессия другого проекта — годится слово участника обоих проектов. Читать тот разговор спросившая не вправе: в ответе — её же текст, а отказ один на все
 *  причины, чтобы не узнать по нему, есть ли такая сессия и говорил ли это кто-то другой. sessions — картина всего флота.
 *  Не сошлось — отказ no_word: что не сошлось и hint. */
export async function cited(c: Pick<Ctx, "env" | "fetch" | "fleet" | "platform">, sessions: Array<{ callsign: string; since: number; spec: { project?: string | null } }>, project: string, at: { session: string; text: string }, /** что делать спросившему при отказе */ hint: string): Promise<{ who: string; words: string; id: string }> {
  const row = sessions.find((s) => s.callsign === at.session), home = row?.spec.project;
  if (home === project) {
    const said = await spoken(c.env, c.fetch, c.fleet, at);
    if (!said) throw new Refusal("no_word", `среди последних слов человека сессии ${at.session} нет «${at.text}»: приведи начало его сообщения дословно; сказал другой сессии — назови её в session; пришло только что — повтори через несколько секунд. ${hint}`);
    return said;
  }
  const all = await projects(c, c.fleet), [here, there] = [project, home].map((id) => all.find((p) => p.id === id)?.members ?? []), only = here!.filter((m) => there!.includes(m));
  const said = row && home && only.length ? await spoken(c.env, c.fetch, c.fleet, { ...at, far: { only, project: home, since: row.since } }) : null;
  if (!said) throw new Refusal("no_word", `сессии ${at.session} в этом проекте нет, а из другого проекта принимается только сообщение участника обоих проектов, с первого его слова и не меньше ${FIRST_WORDS} слов: такого среди последних нет. ${hint}`);
  return { ...said, words: at.text };
}

/** Беды сессии за время отрезка: строки её Host уровня warn и error — те же, что он шлёт в живую ленту. Посредник и службы пишут о том же отказе
 *  своими строками: их место — журнал. Беда встаёт за записью, после которой пришла; в таблице разговоров её нет.
 *  Отрезок с конца разговора берёт беды до нынешнего часа; отрезок из середины — до первой записи после него. */
async function troublesOf(env: Env, f: typeof fetch, fleet: string, seg: Segment, tail: boolean, words: boolean): Promise<TroubleAt[]> {
  const first = seg.records[0], last = seg.records.at(-1);
  if (!first || !last) return [];
  const params: Record<string, string> = { fleet, machine: seg.machine, session: seg.session, from: String(first.at), limit: String(TROUBLES) };
  let upto = "";
  if (!tail) {
    const next = await rowsOf(env, f, TALK, `SELECT toUnixTimestamp64Milli(min(at)) AS ms, count() AS n FROM ${TALK} FINAL WHERE fleet = {fleet:String} AND talk = {talk:String} AND seq > {seq:UInt32}${words ? ` AND ${WORDS}` : ""}`, { fleet, talk: seg.talk, seq: String(last.seq) });
    if (Number(next[0]?.n ?? 0) > 0) (upto = " AND at < fromUnixTimestamp64Milli({to:Int64})"), (params.to = String(next[0]!.ms));
  }
  const rows = await rowsOf(env, f, LOG, `SELECT toUnixTimestamp64Milli(at) AS ms, level, msg, text FROM ${LOG} FINAL
    WHERE fleet = {fleet:String} AND machine = {machine:String} AND session = {session:String} AND part = 'host' AND level IN ('warn', 'error') AND at >= fromUnixTimestamp64Milli({from:Int64})${upto}
    ORDER BY at LIMIT {limit:UInt32}`, params);
  return rows.map((r) => {
    const at = Number(r.ms);
    return { after: seg.records.findLast((x) => x.at <= at)?.seq ?? 0, at, level: r.level === "error" ? "error" as const : "warn" as const, msg: String(r.msg), ...(r.text ? { why: String(r.text) } : {}) };
  });
}

/** Таблицы, заведённые в этом экземпляре Worker'а: на свежем ClickHouse таблицы нет, пока её не завёл первый запрос — запись или чтение. */
const created = new Set<string>();
/** Запрос к таблице истории флота; body — данные вставки. База не подключена, не ответила или отказала — analytics_unavailable. */
async function ch(env: Env, f: typeof fetch, table: Table, query: string, o: { body?: string; params?: Record<string, string> } = {}): Promise<string> {
  const base = fleetBase(env);
  if (!base) throw new Refusal("analytics_unavailable", "аналитика не подключена");
  try {
    if (!created.has(table)) {
      await clickhouse(f, base, CREATE[table], { body: "", ms: CH_MS });
      created.add(table);
    }
    return await clickhouse(f, base, query, { ...o, ms: CH_MS });
  } catch (e) {
    throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e));
  }
}
type Cell = string | number;
/** Строки ответа на чтение: формат ответа называет этот вход, а не запрос. */
const rowsOf = async <T extends Record<string, Cell> = Record<string, Cell>>(env: Env, f: typeof fetch, table: Table, query: string, params: Record<string, string>): Promise<T[]> =>
  (JSON.parse(await ch(env, f, table, `${query} FORMAT JSON`, { params })) as { data: T[] }).data;
const insert = (env: Env, f: typeof fetch, table: Table, lines: string[]) => ch(env, f, table, `INSERT INTO ${table} FORMAT JSONEachRow`, { body: lines.join("\n") });
/** Слова человека — значением параметра String: база разбирает его сама, и обратная черта с переводом строки пишутся знаками. */
const quoted = (s: string) => JSON.stringify(s).slice(1, -1);
/** Список имён — значением параметра Array(String). */
const list = (items: string[]) => `[${items.map((m) => `'${m}'`).join(",")}]`;
/** Условия запроса и их параметры; условие без значения в запрос не идёт. */
function filter(where: string[], params: Record<string, string>) {
  return { where, params, add(cond: string, name: string, value: string | number | undefined) {
    if (value === undefined || value === "") return;
    where.push(cond);
    params[name] = String(value);
  } };
}

/** Строка журнала машины → строка истории; недописанная строка — не запись. */
function logRow(fleet: string, machine: string, file: string, pos: number, n: number, text: string): string | null {
  const l = parsed(text) as Record<string, unknown> | null | undefined;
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
  await insert(env, f, LOG, all.map((x) => JSON.stringify({
    fleet, machine: x.machine ?? "", file: x.file, pos: at, n: Math.floor(Math.random() * 0xffffffff), at: at / 1000, part: "services", level: x.level ?? "info", msg: x.msg,
    session: x.session ?? "", account: x.account ?? "", status: 0, kind: x.kind ?? "", text: x.text ?? "", data: x.data === undefined ? "" : JSON.stringify(x.data),
  })));
}

/** Строки журнала части, у которой своего пути в историю нет (платформа): та же форма строки, что у журнала машины, и та же раскладка по колонкам.
 *  Флот и машина — из строки; file — часть; ключ — время строки и случайный номер. Строки одного флота идут одной вставкой.
 *  Строка без флота не пишется: читателя у неё нет. Аналитика не подключена — строк нет. */
export async function journal(env: Env, f: typeof fetch, lines: LogLine[]): Promise<void> {
  const rows = lines.filter((l) => l.fleet).map((l) => logRow(l.fleet!, l.machine ?? "", l.part, l.t, Math.floor(Math.random() * 0xffffffff), JSON.stringify(l))).filter((r): r is string => r !== null);
  if (!env.CH_URL || !rows.length) return;
  await insert(env, f, LOG, rows);
}

/** Строка журнала о вызове инструмента сервером MCP: msg tool, сессия — кто звал, машина — его машина; в data — инструмент, знаков ответа, время. */
export function toolLine(env: Env, f: typeof fetch, fleet: string, machine: string, l: { tool: string; from: string; ms: number; ok: boolean; chars: number; images?: number; trace?: string }): Promise<void> {
  const { from, ...data } = l;
  return line(env, f, fleet, { file: "tools", msg: "tool", machine, session: from, level: l.ok ? "info" : "warn", data });
}

/** Разрез расхода — колонка записи ответа. Человек — хозяин машины: его называет платформа, расход складывается по машинам. */
const KEY: Record<string, string> = { day: "toString(toDate(at))", model: "model", machine: "machine", session: "session", person: "machine", project: "project", account: "account" };
/** Токены вызова несёт запись ответа модели со счётом: вызовов столько, сколько таких записей. */
const tokens = (field: string) => `sum(usage['${field}'])`;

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
      if (i.machine && !canReach(ctx.who, i.machine)) throw new Refusal("forbidden", `до машины ${i.machine} вы не достаёте`);
      // разрез и модель: стоимость считается по модели, затем складывается по разрезу. Записи, скрытые откатом, в расходе остаются: вызовы были сделаны.
      // Имена итогов не совпадают с именами колонок: ClickHouse подставил бы итог и в условие отбора
      const query = `SELECT ${KEY[i.by]} AS k, model AS m, count() AS calls, ${tokens("in")} AS input, ${tokens("out")} AS output, ${tokens("cached")} AS cacheRead, ${tokens("written")} AS cacheWrite
        FROM ${TALK} FINAL
        WHERE fleet = {fleet:String} AND has({machines:Array(String)}, machine) AND kind = 'out' AND notEmpty(usage) AND at >= parseDateTimeBestEffort({from:String}) AND at < parseDateTimeBestEffort({to:String})
        GROUP BY k, m ORDER BY k`;
      const data = await rowsOf(ctx.env, ctx.fetch, TALK, query, { fleet: ctx.fleet, machines: list(i.machine ? [i.machine] : ctx.who.machines), from: i.since, to: i.until });
      const table = await prices(ctx.env, ctx.fleet);
      const owners = i.by === "person" ? await ctx.platform.owners(ctx.fleet) : null;
      const rows = new Map<string, { key: string; calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost?: number }>();
      for (const r of data) {
        const t = { input: Number(r.input), output: Number(r.output), cacheRead: Number(r.cacheRead), cacheWrite: Number(r.cacheWrite) };
        const cost = costOf(table, String(r.m ?? ""), t);
        const key = owners ? (owners[String(r.k)] ?? "") : String(r.k);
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
      let data: { machine: string; rows: Cell; last: Cell }[];
      try {
        data = await rowsOf(ctx.env, ctx.fetch, TALK, `SELECT machine, count() AS rows, toUnixTimestamp64Milli(max(at)) AS last FROM ${TALK} FINAL WHERE fleet = {fleet:String} GROUP BY machine`, { fleet: ctx.fleet });
      } catch (e) {
        return { on: true, ok: false, error: (e as Refusal).why, machines: [] };
      }
      const ms = Date.now() - started;
      const machines = ctx.who.machines.map((machine) => {
        const row = data.find((r) => r.machine === machine);
        return { machine, rows: Number(row?.rows ?? 0), ...(row ? { last: Number(row.last) } : {}) };
      });
      return { on: true, ok: true, ms, machines };
    }),

    /** Действия без запроса — такими же строками журнала служб, какие вход пишет о запросах человека. */
    handle(useAdd, async (i, ctx) => {
      if (!ctx.hand) throw new Refusal("bad_input", "use.add шлёт страница, за которой сидит человек: метки hand нет");
      await journal(ctx.env, ctx.fetch, i.rows.map((x) => ({ t: Date.now() - x.ago, level: "info" as const, part: "services", msg: "действие", fleet: ctx.fleet, from: ctx.who.addr, ok: true, use: x.action, hand: ctx.hand })));
      return {};
    }),

    /** Строки служб лежат в истории под пустой машиной, файлом «services» и местом-временем: отбор идёт по ключу таблицы, а не по всему журналу. */
    handle(useGet, async (i, ctx) => {
      const now = Date.now(), from = since(i.days ?? 30, now), word = (k: string) => `JSONExtractString(data, '${k}')`;
      const rows = await rowsOf(ctx.env, ctx.fetch, LOG, `SELECT toUnixTimestamp64Milli(at) AS t, ${word("use")} AS u, ${word("from")} AS f, ${word("hand")} AS h, ${word("word")} AS w, ${word("to")} AS o,
          JSONExtractBool(data, 'ok') AS k, JSONExtractUInt(data, 'ms') AS m
        FROM ${LOG} FINAL WHERE fleet = {fleet:String} AND machine = '' AND file = 'services' AND pos >= {from:UInt64} AND u != ''`, { fleet: ctx.fleet, from: String(from) });
      const deeds = rows.map((x): Deed => ({ at: Number(x.t), person: personOf(String(x.f))!, use: x.u as UseKey, phone: x.h === "phone", ok: !!Number(x.k), word: String(x.w), ms: Number(x.m), to: String(x.o) }));
      // «за сколько дней есть записи» — о флоте, а не о спросившем; имена и числа чужих людей видит только админ
      return { of: daysOf(deeds, now), rows: countUse(ctx.who.admin ? deeds : deeds.filter((d) => d.person === ctx.who.person), now) };
    }),

    /** Пачка строк журнала машины — в ClickHouse внутри запроса: ответ после записи. Не принял — отказ словом, машина пришлёт пачку снова с того же места. */
    handle(logWrite, async (i, ctx) => {
      const machine = machineOf(ctx.who.addr)!;
      // файл разговора — записи истории разговоров; остальные файлы — строки журнала
      const rowsIn = (talk: boolean) => i.files.filter((f) => TALK_FILE.test(f.file) === talk).flatMap(({ file, pos, lines }) => lines.map((text, n) => (talk ? talkRow(ctx.fleet, machine, text) : logRow(ctx.fleet, machine, file, pos, n, text)))).filter((r): r is string => r !== null);
      const talks = rowsIn(true), logs = rowsIn(false);
      await Promise.all([talks.length && insert(ctx.env, ctx.fetch, TALK, talks), logs.length && insert(ctx.env, ctx.fetch, LOG, logs)]);
      return {};
    }),

    /** Разговор сессии записями — из истории: машина сессии для чтения не нужна. Человек читает разговоры машин, до которых достаёт. */
    handle(sessionHistory, async (i, ctx) => {
      if (!i.to && !i.talk) throw new Refusal("bad_input", "session.history: назовите to — позывной сессии — или talk — номер разговора");
      const reach = (machine: string | null) => {
        if (!machine || !canReach(ctx.who, machine)) throw new Refusal("forbidden", `до машины ${machine ?? i.to} вы не достаёте`);
      };
      // по позывному машина известна до чтения: чужой разговор не читается вовсе
      if (i.to && !i.talk) reach(machineOf(i.to));
      // счёт вызовов нужен странице и Host, а сессия читает слова
      const words = kindOf(ctx.who.addr) === "session";
      const seg = await readTalk(ctx.env, ctx.fetch, ctx.fleet, { ...(i.talk ? { talk: i.talk } : { session: i.to }), before: i.before, after: i.after, limit: i.limit, people: i.people, words });
      if (seg.talk) reach(seg.machine);
      const troubles = i.people ? [] : await troublesOf(ctx.env, ctx.fetch, ctx.fleet, seg, i.before === undefined, words);
      return { talk: seg.talk, records: seg.records, cut: seg.cut, ...(troubles.length ? { troubles } : {}) };
    }),

    /** Каталог разговоров и поиск слов по ним — из истории. Слово ищется в тексте записей и в размышлениях модели; у найденного разговора —
     *  первая запись со словом. */
    handle(talkFind, async (i, ctx) => {
      const limit = Math.min(i.limit ?? 50, 200), { where, params, add } = filter(["fleet = {fleet:String}", "has({machines:Array(String)}, machine)"], { fleet: ctx.fleet, machines: list(ctx.who.machines), limit: String(limit), near: String(2 * limit) });
      add("session = {session:String}", "session", i.session);
      add(`talk IN (SELECT talk FROM ${TALK} WHERE fleet = {fleet:String} AND project = {project:String})`, "project", i.project);
      const { q } = i, all = where.join(" AND "), has = (column: string) => `lowerUTF8(${column}) LIKE lowerUTF8({like:String})`;
      if (q) Object.assign(params, { q: quoted(q), like: quoted(`%${q.replace(/[\\%_]/g, "\\$&")}%`) });
      const either = (cols: string, all: string, has: (column: string) => string) => `(${["text", "think"].map((c) => `SELECT ${cols} FROM ${TALK} WHERE ${all} AND ${has(c)}`).join(" UNION ALL ")})`;
      const named = (talk: Cell) => `'${String(talk).replace(/[\\']/g, "\\$&")}'`, place = (talk: Cell, seq: Cell) => `(${named(talk)},${seq})`;
      // список — один проход по лёгким колонкам. Слово ищет индекс его кусков: у каждой колонки — свой отбор, той же записью, что у индекса; вызовы
      // инструментов и их входы в поиск не идут. Без FINAL: повторы записи одинаковы и итогов не меняют
      const find = (all: string) => rowsOf(ctx.env, ctx.fetch, TALK, `SELECT talk, argMax(session, seq) AS whose, argMax(machine, seq) AS host, toUnixTimestamp64Milli(max(at)) AS last, max(seq) AS records, minIf(seq, kind = 'in') AS first
        ${q ? ", any(place) AS hit" : ""} FROM ${TALK} ${q ? `INNER JOIN (SELECT talk, min(seq) AS place FROM ${either("talk, seq", all, has)} GROUP BY talk) AS hits USING (talk)` : ""} WHERE ${all} GROUP BY talk ORDER BY last DESC LIMIT {limit:UInt32}`, params);
      // разговоры, где есть все куски слова, индекс называет, не читая текста: он читается у новейших, у всех — когда слова в них не набралось на список
      const near = q ? (await rowsOf(ctx.env, ctx.fetch, TALK, `SELECT talk, max(at) AS last FROM ${TALK} WHERE ${all} AND talk IN ${either("talk", all, (c) => `hasAllTokens(lowerUTF8(${c}), lowerUTF8({q:String}))`)} GROUP BY talk ORDER BY last DESC LIMIT {near:UInt32}`, params)).map((r) => named(r.talk!)) : [];
      let rows = q && !near.length ? [] : await find(q ? `${all} AND talk IN (${near.join(",")})` : all);
      if (rows.length < limit && near.length === 2 * limit) rows = await find(all);
      if (!rows.length) return { talks: [] };
      // затем тексты названных мест: начало первого входящего — заголовок; у первой записи со словом — строка вокруг него, thought — слово только в размышлении
      const places = rows.flatMap((r) => [place(r.talk!, r.first!), ...(q ? [place(r.talk!, r.hit!)] : [])]);
      const around = q ? `WITH NOT (${has("text")}) AS thought, if(thought, think, text) AS said, toInt64(positionUTF8(lowerUTF8(said), lowerUTF8({q:String}))) AS pos, greatest(1, pos - ${AROUND}) AS start ` : "";
      const texts = new Map((await rowsOf(ctx.env, ctx.fetch, TALK, `${around}SELECT talk, seq, substringUTF8(text, 1, ${TITLE}) AS head${q ? `, thought, substringUTF8(said, start, pos + lengthUTF8({q:String}) + ${AROUND} - start) AS line` : ""}
        FROM ${TALK} WHERE fleet = {fleet:String} AND (talk, seq) IN (${places.join(",")})`, params)).map((r) => [place(r.talk!, r.seq!), r]));
      return { talks: rows.map((r): TalkHit => {
        const title = texts.get(place(r.talk!, r.first!))?.head, hit = q ? texts.get(place(r.talk!, r.hit!))! : null;
        return {
          talk: String(r.talk), session: String(r.whose), machine: String(r.host), last: Number(r.last), records: Number(r.records),
          ...(title ? { title: String(title) } : {}), ...(hit ? { hit: { seq: Number(r.hit), text: String(hit.line), ...(Number(hit.thought) ? { think: true as const } : {}) } } : {}),
        };
      }) };
    }),

    /** История флота: строки журналов машин, до которых человек достаёт, и строки служб о них, новые первыми. Строку службы без машины видит админ. */
    handle(logQuery, async (i, ctx) => {
      if (i.machine && !canReach(ctx.who, i.machine)) throw new Refusal("forbidden", `до машины ${i.machine} вы не достаёте`);
      const limit = Math.min(i.limit ?? 100, 1000);
      const { where, params, add } = filter(
        ["fleet = {fleet:String}", ctx.who.admin && !i.machine ? "(has({machines:Array(String)}, machine) OR machine = '')" : "has({machines:Array(String)}, machine)"],
        { fleet: ctx.fleet, machines: list(i.machine ? [i.machine] : ctx.who.machines), limit: String(limit + 1) },
      );
      add("startsWith(msg, {msg:String})", "msg", i.msg);
      add("session = {session:String}", "session", i.session);
      add("account = {account:String}", "account", i.account);
      add("has({levels:Array(String)}, level)", "levels", i.level ? list(LEVELS[i.level]!) : undefined);
      add("at >= fromUnixTimestamp64Milli({since:Int64})", "since", i.since);
      add("at < fromUnixTimestamp64Milli({before:Int64})", "before", i.before);
      // время строки отдаётся под своим именем: псевдоним at перекрыл бы колонку at в условии — since перестал бы отсекать, а before дал бы пусто
      const query = `SELECT toUnixTimestamp64Milli(at) AS ms, machine, part, level, msg, session, account, status, kind, text, data FROM ${LOG} FINAL
        WHERE ${where.join(" AND ")} ORDER BY at DESC LIMIT {limit:UInt32}`;
      const data = await rowsOf(ctx.env, ctx.fetch, LOG, query, params);
      // колонки складываются обратно в строку журнала: имена у неё те же, какими её записала машина
      const lines = data.slice(0, limit).map((r) => ({
        ...(r.data ? (JSON.parse(String(r.data)) as Record<string, unknown>) : {}),
        t: Number(r.ms), machine: String(r.machine), part: String(r.part), level: String(r.level) as FleetLine["level"], msg: String(r.msg),
        ...(r.session ? { callsign: String(r.session) } : {}), ...(r.account ? { account: String(r.account) } : {}), ...(Number(r.status) ? { status: Number(r.status) } : {}),
        ...(r.kind ? { kind: String(r.kind) } : {}), ...(r.text ? { why: String(r.text) } : {}),
      }));
      return { lines, cut: data.length > limit };
    }),
  ],
};

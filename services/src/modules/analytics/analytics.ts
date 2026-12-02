// Аналитика — ClickHouse в стороне: вызовы модели, расход и история флота. Главной копии в нём нет: вызовы получены из блоков архива и доливаются заново,
// история — из файлов журнала машин: машина шлёт их пачками с места остановки. Его отказ ломает только отчёты и чтение истории:
// точки, подъём, поиск и вызовы модели от него не зависят.
import { canReach, errFields, hiddenBy, machineOf, Refusal, TALK_FILE, TalkRecord, type LogRow, type TalkHit } from "@sb/protocol";
import { outbound } from "../../env.ts";
import type { Ctx, Deps, Env, Module, PointNote } from "../../env.ts";
import { log } from "../../env.ts";
import { callsOf, conversation, costOf, pointsSince, prices } from "../archive/contract.ts";
import { record } from "../ledger/contract.ts";
import { partFailed } from "../obs/contract.ts";

const NAME = "analytics";
const TABLE = "sb2_calls";
const CH_MS = 30_000;
/** После стольких подач очередь больше не повторяет: строка в журнал флота, пропущенное доливает агент. */
const TRIES = 3;

/** req — номер запроса Claude: по нему вызов соединяется со строкой вызова журнала машины. */
const CREATE = `CREATE TABLE IF NOT EXISTS ${TABLE} (fleet String, machine String, owner String, sid String, callsign String, project String, call String, at DateTime64(3),
  model String, input UInt64, output UInt64, cache_read UInt64, cache_write UInt64, req String) ENGINE = ReplacingMergeTree ORDER BY (fleet, machine, sid, call)`;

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
  const text = r.kind === "out" ? r.parts.flatMap((p) => (p.t === "text" ? [p.text] : [])).join("\n") : (r.text ?? "");
  const own = r.kind === "out" ? { project: r.project ?? "", harness: r.harness, model: r.model ?? "", account: r.account ?? "" } : { project: "", harness: "", model: "", account: "" };
  return JSON.stringify({ fleet, talk: r.talk, seq: r.seq, at: r.at / 1000, kind: r.kind, session: r.session, machine, ...own, text, data: JSON.stringify(r) });
}

/** Отрезок разговора по местам записей, по порядку. Разговор называют сам или сессией — тогда берётся её последний разговор.
 *  before и after — места: записи раньше before, позже after; limit — сколько с конца отрезка. Записи, скрытые отметкой «открыт до N», не отдаются. */
export async function readTalk(env: Env, f: typeof fetch, fleet: string, i: { talk?: string; session?: string; before?: number; after?: number; limit?: number }): Promise<{ talk: string; records: TalkRecord[]; more: boolean }> {
  await ensure(env, f, TALK, CREATE_TALK);
  const data = async (query: string, params: Record<string, string>) => (JSON.parse(await ch(env, f, query, undefined, params)) as { data: Record<string, string>[] }).data;
  const talk = i.talk ?? (await data(`SELECT talk FROM ${TALK} WHERE fleet = {fleet:String} AND session = {session:String} ORDER BY at DESC, seq DESC LIMIT 1 FORMAT JSON`, { fleet, session: i.session ?? "" }))[0]?.talk;
  if (!talk) return { talk: "", records: [], more: false };
  const params: Record<string, string> = { fleet, talk };
  // отметки отката разговора: что они скрывают, считает правило договора
  const marks = (await data(`SELECT data FROM ${TALK} FINAL WHERE fleet = {fleet:String} AND talk = {talk:String} AND kind = 'mark' AND JSONHas(data, 'upto') ORDER BY seq FORMAT JSON`, params)).map((r) => JSON.parse(r.data!) as TalkRecord);
  const where = ["fleet = {fleet:String}", "talk = {talk:String}", ...hiddenBy(marks).map(([from, to]) => `NOT (seq > ${from} AND seq < ${to})`)];
  if (i.before !== undefined) (where.push("seq < {before:UInt32}"), (params.before = String(i.before)));
  if (i.after !== undefined) (where.push("seq > {after:UInt32}"), (params.after = String(i.after)));
  const limit = Math.min(i.limit ?? 80, 200);
  const rows = await data(`SELECT data FROM ${TALK} FINAL WHERE ${where.join(" AND ")} ORDER BY seq DESC LIMIT {limit:UInt32} FORMAT JSON`, { ...params, limit: String(limit + 1) });
  return { talk, records: rows.slice(0, limit).map((r) => JSON.parse(r.data!) as TalkRecord).reverse(), more: rows.length > limit };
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

/** Строка журнала о вызове инструмента сервером MCP: msg tool, сессия — кто звал, машина — его машина; в data — инструмент, знаков ответа, время. */
export function toolLine(env: Env, f: typeof fetch, fleet: string, machine: string, l: { tool: string; from: string; ms: number; ok: boolean; chars: number; images?: number; trace?: string }): Promise<void> {
  const { from, ...data } = l;
  return line(env, f, fleet, { file: "tools", msg: "tool", machine, session: from, level: l.ok ? "info" : "warn", data });
}

async function ch(env: Env, f: typeof fetch, query: string, body?: string, params: Record<string, string> = {}): Promise<string> {
  const url = new URL(env.CH_URL!);
  url.searchParams.set("query", query);
  for (const [k, v] of Object.entries(params)) url.searchParams.set("param_" + k, v);
  const res = await f(url, {
    method: "POST",
    headers: {
      authorization: "Basic " + btoa(`${env.CH_USER ?? "default"}:${env.CH_PASSWORD ?? ""}`),
      // ClickHouse за Cloudflare Access: служебный токен входа, если он задан
      ...(env.CH_ACCESS_ID && env.CH_ACCESS_SECRET ? { "CF-Access-Client-Id": env.CH_ACCESS_ID, "CF-Access-Client-Secret": env.CH_ACCESS_SECRET } : {}),
    },
    body: body ?? "",
    signal: AbortSignal.timeout(CH_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`ClickHouse ответил ${res.status}: ${text.slice(0, 200)}`);
  return text;
}

/** Одна точка — в ClickHouse. Повторная подача строк не прибавляет: ключ строки — флот, машина, сессия и номер вызова. */
async function feed(env: Env, deps: Deps, n: PointNote): Promise<number> {
  const f = deps.fetch ?? outbound;
  const { session, lines } = await conversation(env, n.fleet, n.machine, n.sid, n.point);
  const calls = callsOf(lines);
  if (!calls.length) return 0;
  const owner = (await (deps.platform ?? env.PLATFORM).machines(n.fleet)).find((m) => m.name === n.machine)?.owner ?? "";
  await ensure(env, f, TABLE, CREATE);
  const rows = calls.map((c) => JSON.stringify({ fleet: n.fleet, machine: n.machine, owner, sid: n.sid, callsign: session?.callsign ?? "", project: session?.project ?? "", ...c, at: c.at / 1000 })); // ClickHouse читает число как секунды: время вызова у нас в миллисекундах
  await ch(env, f, `INSERT INTO ${TABLE} FORMAT JSONEachRow`, rows.join("\n"));
  return rows.length;
}

/** Потребитель очереди. ClickHouse не принял — очередь повторяет; не принял и после повторов — строка в журнал флота. */
export async function consume(batch: MessageBatch<PointNote>, env: Env, deps: Deps = {}): Promise<void> {
  for (const m of batch.messages) {
    if (!env.CH_URL) {
      m.ack();
      continue;
    }
    try {
      const rows = await feed(env, deps, m.body);
      log.info("точка в аналитике", { module: NAME, fleet: m.body.fleet, machine: m.body.machine, rows });
      m.ack();
    } catch (e) {
      if (m.attempts < TRIES) {
        m.retry();
        continue;
      }
      log.error("аналитика не приняла точку", { module: NAME, fleet: m.body.fleet, machine: m.body.machine, ...errFields(e) });
      const text = e instanceof Error ? e.message : String(e);
      await record(env, m.body.fleet, { what: "analytics.failed", who: ".analytics", machine: m.body.machine, text, data: { sid: m.body.sid, point: m.body.point } });
      await partFailed(env, m.body.fleet, { platform: deps.platform ?? env.PLATFORM, fetch: deps.fetch ?? outbound, log }, { what: "analytics.failed", who: ".analytics", machine: m.body.machine, text }).catch((x) =>
        log.error("оповещение о сбое аналитики не ушло", { module: NAME, fleet: m.body.fleet, ...errFields(x) }),
      );
      m.ack();
    }
  }
}

const KEY: Record<string, string> = { day: "toString(toDate(c.at))", model: "c.model", machine: "c.machine", session: "c.callsign", person: "c.owner", project: "c.project", account: "a.name" };
/** Аккаунт вызова: строка вызова журнала машины с тем же номером запроса Claude. Имя колонки итога — не account: ClickHouse подставил бы его в WHERE вместо колонки таблицы.
 * Вызов без такой строки (провайдер, вызов до журнала) — с пустым аккаунтом. */
const ACCOUNTS = `LEFT JOIN (SELECT JSONExtractString(data, 'req') AS req, argMax(account, at) AS name FROM ${LOG} FINAL
        WHERE fleet = {fleet:String} AND msg = 'call' AND account != '' AND at >= parseDateTimeBestEffort({from:String}) - INTERVAL 1 DAY AND at < parseDateTimeBestEffort({to:String}) + INTERVAL 1 DAY
        GROUP BY req HAVING req != '') AS a ON a.req = c.req`;

export const analytics: Module = {
  name: NAME,
  handlers: {
    async "analytics.query"(i: { by: string; since: string; until: string; machine?: string }, ctx: Ctx) {
      if (!ctx.env.CH_URL) throw new Refusal("analytics_unavailable", "аналитика не подключена");
      if (i.machine && !canReach(ctx.who, i.machine)) throw new Refusal("forbidden", `до машины ${i.machine} вы не достаёте`);
      const machines = i.machine ? [i.machine] : ctx.who.machines;
      // разрез и модель: стоимость считается по модели, затем складывается по разрезу
      const query = `SELECT ${KEY[i.by]} AS key, c.model AS model, count() AS calls, sum(c.input) AS input, sum(c.output) AS output, sum(c.cache_read) AS cacheRead, sum(c.cache_write) AS cacheWrite
        FROM ${TABLE} AS c FINAL ${i.by === "account" ? ACCOUNTS : ""}
        WHERE c.fleet = {fleet:String} AND has({machines:Array(String)}, c.machine) AND c.at >= parseDateTimeBestEffort({from:String}) AND c.at < parseDateTimeBestEffort({to:String})
        GROUP BY key, model ORDER BY key FORMAT JSON`;
      let text: string;
      try {
        // на свежем ClickHouse таблицы нет, пока её не завела первая точка: чтение заводит её так же, как запись
        await ensure(ctx.env, ctx.fetch, TABLE, CREATE);
        text = await ch(ctx.env, ctx.fetch, query, undefined, { fleet: ctx.fleet, machines: `[${machines.map((m) => `'${m}'`).join(",")}]`, from: i.since, to: i.until });
      } catch (e) {
        throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e));
      }
      const data = (JSON.parse(text) as { data: Record<string, string | number>[] }).data;
      const table = await prices(ctx.env, ctx.fleet);
      const rows = new Map<string, { key: string; calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost?: number }>();
      for (const r of data) {
        const t = { input: Number(r.input), output: Number(r.output), cacheRead: Number(r.cacheRead), cacheWrite: Number(r.cacheWrite) };
        const cost = costOf(table, String(r.model ?? ""), t);
        const row = rows.get(String(r.key)) ?? { key: String(r.key), calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        row.calls += Number(r.calls);
        for (const k of ["input", "output", "cacheRead", "cacheWrite"] as const) row[k] += t[k];
        // стоимость — только по моделям с известной ценой
        if (cost !== undefined) row.cost = (row.cost ?? 0) + cost;
        rows.set(row.key, row);
      }
      return { rows: [...rows.values()] };
    },

    /** Состояние: один запрос в ClickHouse и счёт точек архива новее его последней строки по каждой машине. */
    async "analytics.state"(_i: unknown, ctx: Ctx) {
      if (!ctx.env.CH_URL) return { on: false, ok: false, machines: [] };
      const started = Date.now();
      let data: Array<{ machine: string; rows: string | number; last: string | number }>;
      try {
        await ensure(ctx.env, ctx.fetch, TABLE, CREATE);
        const text = await ch(ctx.env, ctx.fetch, `SELECT machine, count() AS rows, toUnixTimestamp64Milli(max(at)) AS last FROM ${TABLE} FINAL WHERE fleet = {fleet:String} GROUP BY machine FORMAT JSON`, undefined, { fleet: ctx.fleet });
        data = (JSON.parse(text) as { data: typeof data }).data;
      } catch (e) {
        return { on: true, ok: false, error: e instanceof Error ? e.message : String(e), machines: [] };
      }
      const ms = Date.now() - started;
      const machines = await Promise.all(ctx.who.machines.map(async (machine) => {
        const row = data.find((r) => r.machine === machine);
        const last = Number(row?.last ?? 0);
        return { machine, rows: Number(row?.rows ?? 0), ...(last ? { last } : {}), pending: (await pointsSince(ctx.env, ctx.fleet, machine, last + 1)).length };
      }));
      return { on: true, ok: true, ms, machines };
    },

    /** Доливка: точки архива с этого момента — снова в очередь. */
    async "analytics.fill"(i: { since: number }, ctx: Ctx) {
      let queued = 0;
      for (const m of await ctx.platform.machines(ctx.fleet))
        for (const p of await pointsSince(ctx.env, ctx.fleet, m.name, i.since)) {
          await ctx.env.ANALYTICS.send({ fleet: ctx.fleet, machine: m.name, sid: p.sid, point: p.point });
          queued++;
        }
      return { queued };
    },

    /** Пачка строк журнала машины — в ClickHouse внутри запроса: ответ после записи. Не принял — отказ словом, машина пришлёт пачку снова с того же места. */
    async "log.write"(i: { file: string; pos: number; lines: string[] }, ctx: Ctx) {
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
    },

    /** Каталог разговоров и поиск слов по ним — из истории. Слово ищется в тексте записей; у найденного разговора — первая запись со словом. */
    async "talk.find"(i: { q?: string; session?: string; project?: string; limit?: number }, ctx: Ctx) {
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
      const found = q ? `, minIf(seq, positionCaseInsensitiveUTF8(text, {q:String}) > 0) AS hit, argMinIf(text, seq, positionCaseInsensitiveUTF8(text, {q:String}) > 0) AS hitText` : "";
      if (q) params.q = q;
      const query = `SELECT talk, argMax(session, seq) AS whose, argMax(machine, seq) AS host, toUnixTimestamp64Milli(max(at)) AS last, max(seq) AS records, argMinIf(text, seq, kind = 'in') AS title${found}
        FROM ${TALK} FINAL WHERE ${where.join(" AND ")} GROUP BY talk ${q ? "HAVING countIf(positionCaseInsensitiveUTF8(text, {q:String}) > 0) > 0 " : ""}ORDER BY last DESC LIMIT {limit:UInt32} FORMAT JSON`;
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
        ...(r.title ? { title: String(r.title).slice(0, TITLE) } : {}), ...(q ? { hit: { seq: Number(r.hit), text: around(String(r.hitText)) } } : {}),
      }));
      return { talks };
    },

    /** История флота: строки журналов машин, до которых человек достаёт, и строки служб о них, новые первыми. Строку службы без машины видит админ. */
    async "log.query"(i: { msg?: string; machine?: string; session?: string; account?: string; level?: string; since?: number; before?: number; limit?: number }, ctx: Ctx) {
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
      return { lines, more: data.length > limit };
    },
  },
};

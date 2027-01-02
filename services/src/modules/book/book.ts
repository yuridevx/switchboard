// Книга метрик: числа проекта. У числа одна мера, цель и один снимок — значение и время. Числа и подключения
// к базам называет определение проекта; книга читает его в момент прохода и копии не держит. Своё у книги — текст
// запроса каждого числа (файл в папке определения, прочитан при применении) и последний снимок.
// Проход — по расписанию числа, без модели: запрос к базе по HTTP только на чтение и с пределом времени — настройками самого ClickHouse,
// либо команда на машине той же дорогой, что проверка тикета. Мера не ответила или сказала «рано» — снимок прежний,
// со своим временем, рядом — когда спрашивали и почему: старое число свежим не выдаётся.
// Что следует из снимка — тикет, побудка, закрытие, рука, — решает модель работы проекта: книга говорит ей «число снято» и сама ни досок, ни дел не знает.
// Число с each — одно и то же у многих: мера отдаёт строки «значение, предмет», снимок лежит по предметам, а само число — сколько из них в цели.
// Каждый проход — строка истории флота.
import { BOOK, bookGet, bookHistory, changedWhat, CHECK_EARLY, errFields, goalUnit, inGoal, type MeasureDef, newId, PROD_UNITS, Refusal, termMs, type BookConnection, type BookNumber } from "@sb/protocol";
import { accessOf, clickhouse, fleetBase } from "../../clickhouse.ts";
import { type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { ran } from "../../machine.ts";
import { projectFor, rootOf } from "../../project.ts";
import { type Op, records } from "../../records.ts";
import { line as historyLine } from "../analytics/contract.ts";
import { drop, on, sync } from "../clock/contract.ts";
import { password } from "../secrets/contract.ts";
import { named, type Numbers, numbersOf, onApply, type Shot, shotsBy } from "../work/contract.ts";

const NAME = "book";
/** Вид правила часов: срок меры числа. */
const PASS = "book.number";
const timerBase = (project: string) => `book/${project}/`;
/** Предел запроса к базе, секунд: его держит сам ClickHouse (max_execution_time); ответа ждём чуть дольше. */
const QUERY_SEC = 30;
/** Сколько знаков ответа меры идёт в часть тикета для машин. */
const RAW_MAX = 16_000;

const SCHEMA = [
  // query — текст запроса числа из файла определения (у меры-команды его нет). value, at, out — последний снимок: значение, когда снят,
  // вне цели ли. asked и why — мера после снимка не ответила или сказала «рано»: когда спрашивали и почему
  "CREATE TABLE IF NOT EXISTS numbers (name TEXT PRIMARY KEY, query TEXT, value REAL, at INTEGER, out INTEGER, asked INTEGER, why TEXT)",
  // предметы числа с each: последний снимок каждого
  "CREATE TABLE IF NOT EXISTS parts (name TEXT NOT NULL, key TEXT NOT NULL, value REAL NOT NULL, at INTEGER NOT NULL, out INTEGER NOT NULL, PRIMARY KEY (name, key))",
  // когда число последний раз переходило через цель
  "CREATE TABLE IF NOT EXISTS crossings (name TEXT PRIMARY KEY, at INTEGER NOT NULL)",
];
const db = (env: Env, fleet: string, project: string) => records(env, fleet, NAME, SCHEMA, project);
type Stored = { name: string; query: string | null; value: number | null; at: number | null; out: number | null; asked: number | null; why: string | null };

/** Что сказала мера: значение и ответ целиком; «рано» — данных мало, судить нечего; не ответила — почему. */
type Measured = { value: number; raw: string; /** строки ответа: значение и предмет */ rows: [value: unknown, key: unknown][] } | { early: true; why: string } | { failed: true; why: string };
const EARLY = "мера сказала «рано»";
/** Чем кончился последний спрос, если значения он не дал: «рано» или молчание; значение было — пусто. */
const quietOf = (r: Pick<Stored, "asked" | "why"> | null): "early" | "silent" | undefined => (!r || r.asked === null ? undefined : (r.why ?? "").startsWith(EARLY) ? "early" : "silent");

/** Значение — первое слово ответа меры; не число — мера не ответила. */
const numberOf = (x: unknown): number => (typeof x === "number" ? x : typeof x === "string" && x.trim() ? Number(x.trim().replace(",", ".")) : NaN);
function valueOf(rows: [unknown, unknown][], raw: string): Measured {
  const value = numberOf(rows[0]?.[0]);
  return Number.isFinite(value) ? { value, raw: raw.slice(0, RAW_MAX), rows } : { failed: true, why: `значение меры — не число: «${String(rows[0]?.[0] ?? "").slice(0, 80)}»` };
}

/** Мера-запрос: база подключения — либо, у готовой меры без подключения, история флота доступом служб; только чтение и предел времени — её настройками. Первая колонка первой строки — значение;
 *  строк нет или там NULL — «рано». Пароль — секрет проекта, читается сейчас. Текст — файл определения (stored) либо готовая мера
 *  мастерской по имени, взятая сейчас; параметры запроса — флот, проект и params числа. */
type Own = Numbers["def"]["numbers"][string];
async function query(env: Env, w: Outside, fleet: string, { def, workers, measure }: Numbers, x: Own, stored: string | null): Promise<Measured> {
  const sql = x.measure ? measure?.(x.measure) : stored;
  if (!sql) return { failed: true, why: x.measure ? `готовой меры ${x.measure} нет: примените определение — workshop_apply` : `текста запроса ${x.query} у книги нет: примените определение — workshop_apply` };
  // готовая мера без подключения: её текст — мастерской, не проекта, и идёт доступом служб к истории флота; проект задаёт только
  // параметры. Таблицу истории службы читают напрямую — слияние повторов строк (final) ставит запрос, а не представление проекта
  const conn = x.from === undefined ? undefined : def.connections[x.from]!;
  const own = conn ? null : fleetBase(env);
  if (!conn && !own) return { failed: true, why: "история флота не подключена: готовой мере без подключения читать нечего" };
  let text: string;
  try {
    // корневую называет платформа, и нужна она одной мере
    const root: Record<string, string> = x.measure && sql.includes("{root:") ? { root: (await rootOf(w, fleet, def.project)) ?? "" } : {};
    text = await clickhouse(w.fetch, conn ? { url: conn.url, user: conn.user, password: await password(env, fleet, def.project, conn.key), ...accessOf(env, conn.url) } : own!, sql, {
      settings: { readonly: "1", max_execution_time: String(QUERY_SEC), default_format: "JSONCompact", ...(conn ? {} : { final: "1" }) }, params: { ...x.params, fleet, project: def.project, ...(x.measure ? { workers: `[${workers.map((c) => `'${c}'`).join(",")}]` } : {}), ...root }, ms: (QUERY_SEC + 5) * 1000,
    });
  } catch (e) {
    return { failed: true, why: e instanceof Refusal ? e.why ?? e.word : errFields(e).why ?? String(e) };
  }
  let got: { meta?: { name: string }[]; data?: unknown[][] };
  try {
    got = JSON.parse(text) as typeof got;
  } catch {
    return { failed: true, why: "ответ базы — не JSON: запрос меры не называет свой FORMAT" };
  }
  const first = got.data?.[0]?.[0];
  if (first === null || first === undefined) return { early: true, why: `${EARLY}: в ответе запроса нет значения` };
  return valueOf(got.data!.map((r) => [r[0], r[1]]), JSON.stringify({ columns: got.meta?.map((m) => m.name), rows: got.data }));
}

/** Мера-команда: на её машине, той же дорогой и с тем же пределом, что проверка тикета. Код 0 — первое слово первой
 *  строки вывода — значение; код «рано» — «рано»; иначе мера не ответила. */
async function run(w: Outside, fleet: string, c: NonNullable<MeasureDef["check"]>): Promise<Measured> {
  const r = await ran(w, fleet, newId("t"), BOOK, c);
  if ("why" in r) return { failed: true, why: r.why };
  if (r.word !== "pass") return r.word === "early" ? { early: true, why: `${EARLY}: код ${CHECK_EARLY}` } : { failed: true, why: r.text };
  return valueOf(r.out.map((l) => { const [value, ...key] = l.split(/\s+/); return [value, key.join(" ")]; }), r.raw);
}

/** Как менялись числа проекта: за HISTORY_DAYS — последний снимок каждого отрезка, отрезков HISTORY_POINTS. Строки служб лежат без имени
 *  машины: названо оно — база читает по ключу только их. */
const HISTORY_DAYS = 4, HISTORY_POINTS = 60;
const HISTORY = `SELECT JSONExtractString(data, 'number') AS number, toUnixTimestamp64Milli(max(at)) AS t, argMax(JSONExtractFloat(data, 'value'), at) AS value FROM sb2_log
  WHERE fleet = {fleet:String} AND machine = '' AND file = '${NAME}' AND msg = 'number' AND kind = 'snapshot' AND JSONExtractString(data, 'project') = {project:String} AND at > now() - INTERVAL ${HISTORY_DAYS} DAY
  GROUP BY number, intDiv(toUnixTimestamp(at), ${(HISTORY_DAYS * 86_400) / HISTORY_POINTS}) ORDER BY number, t DESC LIMIT ${HISTORY_POINTS} BY number`;

/** Значение словами: до шести значащих цифр. */
const shown = (v: number) => String(Number(v.toPrecision(6)));

// срок числа: мера, слово модели работы и снимок
on(PASS, async (env, fleet, input, w) => {
  const { project, number: name } = input as { project: string; number: string }, own = await numbersOf(env, w, fleet, project, true);
  // модель стоит на паузе — меры не идут: число спросят со следующего срока после снятия
  if (!own) return;
  const x = own.def.numbers[name];
  if (!x) return w.log.warn("числа нет в определении проекта", { module: NAME, fleet, project, number: name });
  const d = db(env, fleet, project), was = await d.first<Stored>("SELECT * FROM numbers WHERE name = ?", name);
  const got = x.check ? await run(w, fleet, x.check) : await query(env, w, fleet, own, x, was?.query ?? null);
  let crossed = false;
  const history = (kind: string, text: string, data: Record<string, unknown> = {}) =>
    historyLine(env, w.fetch, fleet, { file: NAME, msg: "number", kind, text: text.slice(0, 500), ...("failed" in got ? { level: "warn" as const } : {}), data: { project, number: name, goal: x.goal, commit: own.sha, ...data } })
      .catch((e: unknown) => w.log.warn("строка истории книги не записалась", { module: NAME, fleet, ...errFields(e) }));
  if (!("value" in got)) {
    await d.run("INSERT INTO numbers (name, asked, why) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET asked = ?2, why = ?3", name, w.now, got.why);
    if ("early" in got) await own.early(name);
    // строка истории — на смену: замолчала или стало «рано»; что заговорила, скажет строка снимка
    const kind = "early" in got ? "early" : "silent";
    if (quietOf(was) !== kind) await history(kind, got.why);
  } else {
    const parts = x.each ? got.rows.flatMap(([v, key]) => { const value = numberOf(v), of = String(key ?? "").trim(); return Number.isFinite(value) && of ? [{ key: of, value, out: !inGoal(value, x.goal) }] : []; }) : [];
    const value = x.each ? parts.filter((p) => !p.out).length : got.value, out = x.each ? parts.some((p) => p.out) : !inGoal(value, x.goal);
    const store = () => d.batch([
      ["INSERT INTO numbers (name, value, at, out) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (name) DO UPDATE SET value = ?2, at = ?3, out = ?4, asked = NULL, why = NULL", name, value, w.now, out ? 1 : 0],
      ...(x.each ? [["DELETE FROM parts WHERE name = ?", name] as Op, ...parts.map((p): Op => ["INSERT OR REPLACE INTO parts (name, key, value, at, out) VALUES (?, ?, ?, ?, ?)", name, p.key, p.value, w.now, p.out ? 1 : 0])] : []),
      ...(was && was.out !== null && !!was.out !== out ? [["INSERT OR REPLACE INTO crossings (name, at) VALUES (?, ?)", name, w.now] as Op] : []),
    ]);
    const said = await own.counted({ name, was: was && { value: was.value, out: !!was.out }, value, out, raw: got.raw, now: w.now }, store);
    crossed = said.crossed;
    await history("snapshot", `${shown(value)}${x.each ? ` из ${parts.length}` : ""} при цели ${x.goal}`, { value, out, ...said.data });
  }
  // машинам — только переход через цель: по нему просыпается сессия, которая его ждёт
  await changed({ platform: w.platform, fleet }, NAME, crossed ? changedWhat("book", project) : undefined);
});

/** Снимки проекта — модели его работы; предметы — от худшего: цель «не меньше» — с малых, «не больше» — с больших. */
shotsBy(async (env, fleet, project) => {
  const [rows, parts, crossed] = await db(env, fleet, project).batch([["SELECT * FROM numbers"], ["SELECT * FROM parts ORDER BY value"], ["SELECT * FROM crossings"]]) as unknown as [Stored[], { name: string; key: string; value: number; at: number; out: number }[], { name: string; at: number }[]];
  const at = new Map(crossed.map((c) => [c.name, c.at]));
  return new Map(rows.map((r): [string, Shot] => {
    const mine = parts.filter((p) => p.name === r.name), first = mine[0], last = mine.at(-1);
    // вне цели большие — цель «не больше»: худшие в конце
    if (last?.out && !first?.out) mine.reverse();
    return [r.name, { ...(r.value === null ? {} : { value: r.value, at: r.at!, out: !!r.out }), ...(at.has(r.name) ? { crossed: at.get(r.name)! } : {}), ...(r.asked === null ? {} : { quiet: r.why ?? "" }), ...(quietOf(r) === "early" ? { early: true as const } : {}), ...(mine.length ? { parts: mine.map((p) => ({ key: p.key, value: p.value, at: p.at, out: !!p.out })) } : {}) }];
  }));
});

// определение проекта применяется: тексты запросов читаются из его папки — файла нет, определение не принято; числа, которых
// в определении больше нет, уходят со снимками и сроками; число получает срок по своему расписанию
onApply(async (ctx, project, def, from, bad) => {
  // пароль подключения — секрет своего проекта: в сейфе его нет — определение не принято
  for (const [name, c] of Object.entries(def.connections))
    await password(ctx.env, ctx.fleet, project, c.key).catch((e: unknown) => {
      throw e instanceof Refusal ? new Refusal(bad, `connections.${name}.key: ${e.why}`) : e;
    });
  const names = Object.keys(def.numbers);
  const texts = new Map(await Promise.all(Object.entries(def.numbers).filter(([, x]) => x.query).map(async ([name, x]): Promise<[string, string]> => [name, await named(ctx, from, `numbers.${name}.query`, x.query!, bad)])));
  const d = db(ctx.env, ctx.fleet, project), had = new Map((await d.all<Pick<Stored, "name" | "query">>("SELECT name, query FROM numbers")).map((x) => [x.name, x.query]));
  await d.batch([
    ...["numbers", "parts", "crossings"].map((t): Op => [`DELETE FROM ${t} WHERE name NOT IN (SELECT value FROM json_each(?))`, JSON.stringify(names)]),
    ...names.map((n): Op => ["INSERT INTO numbers (name, query) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET query = ?2", n, texts.get(n) ?? null]),
  ]);
  // сроки чисел: новое и число с другим расписанием ставится, снятое убирается; число с прежним расписанием идёт как шло
  await sync(ctx.env, ctx.fleet, PASS, timerBase(project), new Map(names.map((n) => [n, { every: termMs(def.numbers[n]!.every), input: { project, number: n } }])));
  return names.some((n) => had.has(n) && had.get(n) !== (texts.get(n) ?? null));
});

export const book: Module = {
  name: NAME,
  // проект убран: снимки чисел — объект записей проекта целиком; правила часов — проходы мер
  async gone(env, _w, fleet, project) {
    await drop(env, fleet, { prefix: timerBase(project) });
    await db(env, fleet, project).wipe();
  },
  handlers: [
    handle(bookGet, async (i, ctx) => {
      const project = (await projectFor(ctx, i.project)).id, { def, about } = (await numbersOf(ctx.env, ctx, ctx.fleet, project))!;
      const [rows, open] = await Promise.all([db(ctx.env, ctx.fleet, project).all<Stored>("SELECT * FROM numbers"), about()]);
      const numbers = Object.entries(def.numbers).map(([name, x]): BookNumber => {
        const s = rows.find((r) => r.name === name);
        return {
          name, title: x.title, owner: x.owner ?? x.tag ?? "", goal: x.goal, every: x.every, ...(x.board ? { board: x.board } : {}), ...(x.main ? { main: true } : {}),
          ...(s && s.value !== null ? { value: s.value, at: s.at!, ...(s.out ? { out: true } : {}) } : {}),
          ...(s && s.asked !== null ? { silent: { at: s.asked, why: s.why ?? "" } } : {}), ...open.get(name),
        };
      });
      // подключение: когда последний раз ответило мере (снимок или «рано») и не молчит ли сейчас — из записей его чисел, в момент чтения
      const connections = Object.entries(def.connections).map(([name, c]): BookConnection => {
        const mine = rows.filter((r) => def.numbers[r.name]?.from === name);
        const early = (r: Stored) => quietOf(r) === "early";
        const at = Math.max(0, ...mine.map((r) => (early(r) ? r.asked! : r.at ?? 0)));
        const quiet = mine.filter((r) => r.asked !== null && !early(r)).sort((x, y) => y.asked! - x.asked!)[0];
        return { name, kind: c.kind, url: c.url, user: c.user, ...(at ? { at } : {}), ...(quiet && quiet.asked! > at ? { silent: { at: quiet.asked!, why: quiet.why ?? "" } } : {}) };
      });
      // сколько ждёт прода самое старое слитое, говорит число с отметкой prod: раньше его снимка на столько — уже в проде
      const old = numbers.find((n) => def.numbers[n.name]!.prod && n.value !== undefined);
      // главное число проекта — первым; остальные — в порядке определения
      return { now: Date.now(), numbers: [...numbers.filter((n) => n.main), ...numbers.filter((n) => !n.main)], connections, ...(old ? { prod: Math.round(old.at! - old.value! * PROD_UNITS[goalUnit(old.goal)]!) } : {}) };
    }),
    // отдельно от книги: её читают сессии и Host, а зависшая история держала бы и их
    handle(bookHistory, async (i, ctx) => {
      const project = (await projectFor(ctx, i.project)).id, base = fleetBase(ctx.env), { def } = (await numbersOf(ctx.env, ctx, ctx.fleet, project))!;
      if (!base) throw new Refusal("analytics_unavailable", "история флота не подключена");
      const text = await clickhouse(ctx.fetch, base, HISTORY, { settings: { readonly: "1", max_execution_time: String(QUERY_SEC), default_format: "JSONCompact", final: "1" }, params: { fleet: ctx.fleet, project }, ms: (QUERY_SEC + 5) * 1000 })
        .catch((e: unknown) => { throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e)); });
      const points: Record<string, [number, number][]> = {};
      for (const [name, t, value] of (JSON.parse(text) as { data: [string, string | number, number][] }).data) if (def.numbers[name]) (points[name] ??= []).unshift([Number(t), value]);
      return { points };
    }),
  ],
};

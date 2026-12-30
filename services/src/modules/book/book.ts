// Книга метрик: числа проекта-мастерской. У числа одна мера, цель, роль-хозяин и один снимок — значение и время. Числа и подключения
// к базам называет определение мастерской; книга читает его у мастерской в момент прохода и копии не держит. Своё у книги — текст
// запроса каждого числа (файл в папке определения, прочитан при применении) и последний снимок.
// Проход — по расписанию числа, без модели: запрос к базе по HTTP только на чтение и с пределом времени — настройками самого ClickHouse,
// либо команда на машине той же командой, что проверка тикета. Мера не ответила или сказала «рано» — снимок прежний,
// со своим временем, рядом — когда спрашивали и почему: старое число свежим не выдаётся.
// Число перешло из цели вне цели — пост по ключу числа на его доску: один тикет на уход. Пока число вне цели, тикет не трогается:
// значение сейчас — в снимке. Число в цели — открытые тикеты со ссылкой на него закрываются «сделано» с фактом «число в цели».
// У числа есть выдержка (hold) — вернулось оно, когда пробыло в цели столько подряд. До того для книги оно не возвращалось: ушло снова — тот же
// уход, ни строки «повтор», ни побудки. Снимок вне цели, «рано» и смена цели начинают отсчёт заново; мера не ответила — отсчёт идёт.
// Число — условие побудки роли, которая назвала его в своих будильниках: на том же переходе роль будят, в сводке — название, значение,
// цель и ответ меры; пока число вне цели, проход кладёт роли строку к её следующей побудке и сам не будит. Отдельного вида «условие» нет.
// С досками книга говорит входом мастерской; мастерская о книге не знает. Каждый проход — строка истории флота.
import { BOOK, bookGet, bookHistory, changedWhat, CHECK_EARLY, checkRun, errFields, goalUnit, inGoal, PROD_UNITS, checkOutcome, newId, numberLink, Refusal, roleSessions, termMs, type BookConnection, type BookNumber, type NumberDef, type WorkshopDef } from "@sb/protocol";
import { accessOf, clickhouse, fleetBase } from "../../clickhouse.ts";
import { type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { ask } from "../../machine.ts";
import { projectFor, rootOf } from "../../project.ts";
import { type Op, records } from "../../records.ts";
import { line as historyLine } from "../analytics/contract.ts";
import { drop, on, sync } from "../clock/contract.ts";
import { password } from "../secrets/contract.ts";
import { applied, byLink, lined, MEASURES, named, numberHolds, numberSaid, onApply, post, running, settle } from "../workshop/contract.ts";

const NAME = "book";
/** Вид правила часов: срок меры числа. */
const PASS = "book.number";
const timerBase = (project: string) => `book/${project}/`;
/** Предел запроса к базе, секунд: его держит сам ClickHouse (max_execution_time); ответа ждём чуть дольше. */
const QUERY_SEC = 30;
/** Сколько знаков ответа меры идёт в часть тикета для машин. */
const RAW_MAX = 16_000;
/** Сколько знаков ответа меры идёт в строку сводки роли. */
const SAID_MAX = 300;

const SCHEMA = [
  // query — текст запроса числа из файла определения (у меры-команды его нет). value, at, out — последний снимок: значение, когда снят,
  // вне цели ли. asked и why — мера после снимка не ответила или сказала «рано»: когда спрашивали и почему
  "CREATE TABLE IF NOT EXISTS numbers (name TEXT PRIMARY KEY, query TEXT, value REAL, at INTEGER, out INTEGER, asked INTEGER, why TEXT)",
  // цель числа при последнем снимке: сменили её в определении — строка в открытые тикеты числа
  "CREATE TABLE IF NOT EXISTS goals (name TEXT PRIMARY KEY, goal TEXT NOT NULL)",
  // «было» открытого тикета со ссылкой на число: значение, когда ссылка легла; числа тогда ещё не мерили — NULL
  "CREATE TABLE IF NOT EXISTS befores (name TEXT NOT NULL, ticket TEXT NOT NULL, value REAL, PRIMARY KEY (name, ticket))",
  // число снова в цели, но ещё не вернулось: since — с какого часа в цели подряд; NULL — отсчёт прервало «рано», начнёт его следующий снимок в цели
  "CREATE TABLE IF NOT EXISTS holds (name TEXT PRIMARY KEY, since INTEGER)",
];
const db = (env: Env, fleet: string, project: string) => records(env, fleet, NAME, SCHEMA, project);
type Stored = { name: string; query: string | null; value: number | null; at: number | null; out: number | null; asked: number | null; why: string | null };

/** Позывные работников ролей определения — параметр готовых мер о сессиях: массив ClickHouse текстом. */
const WORKERS = (def: WorkshopDef): string => `[${Object.entries(def.roles).flatMap(([role, r]) => roleSessions(role, r)).map((c) => `'${c}'`).join(",")}]`;

/** Что сказала мера: значение и ответ целиком; «рано» — данных мало, судить нечего; не ответила — почему. */
type Measured = { value: number; raw: string } | { early: true; why: string } | { failed: true; why: string };
const EARLY = "мера сказала «рано»";
/** Чем кончился последний спрос, если значения он не дал: «рано» или молчание; значение было — пусто. */
const quietOf = (r: Pick<Stored, "asked" | "why"> | null): "early" | "silent" | undefined => (!r || r.asked === null ? undefined : (r.why ?? "").startsWith(EARLY) ? "early" : "silent");

/** Значение — первое слово ответа меры; не число — мера не ответила. */
function valueOf(first: unknown, raw: string): Measured {
  const value = typeof first === "number" ? first : typeof first === "string" && first.trim() ? Number(first.trim().replace(",", ".")) : NaN;
  return Number.isFinite(value) ? { value, raw: raw.slice(0, RAW_MAX) } : { failed: true, why: `значение меры — не число: «${String(first).slice(0, 80)}»` };
}

/** Мера-запрос: база подключения — либо, у готовой меры без подключения, история флота доступом служб; только чтение и предел времени — её настройками. Первая колонка первой строки — значение;
 *  строк нет или там NULL — «рано». Пароль — секрет проекта, читается сейчас. Текст — файл определения (stored) либо готовая мера
 *  мастерской по имени, взятая сейчас; параметры запроса — флот, проект и params числа. */
async function query(env: Env, w: Outside, fleet: string, def: WorkshopDef, x: NumberDef, stored: string | null): Promise<Measured> {
  const sql = x.measure ? MEASURES[x.measure] : stored;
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
      settings: { readonly: "1", max_execution_time: String(QUERY_SEC), default_format: "JSONCompact", ...(conn ? {} : { final: "1" }) }, params: { ...x.params, fleet, project: def.project, ...(x.measure ? { workers: WORKERS(def) } : {}), ...root }, ms: (QUERY_SEC + 5) * 1000,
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
  return valueOf(first, JSON.stringify({ columns: got.meta?.map((m) => m.name), rows: got.data }));
}

/** Мера-команда: на её машине, той же командой и с тем же пределом, что проверка тикета. Код 0 — первое слово первой
 *  строки вывода — значение; код «рано» — «рано»; иначе мера не ответила. */
async function run(w: Outside, fleet: string, x: NumberDef): Promise<Measured> {
  const cmd = x.check!;
  const r = await ask(w, fleet, newId("t"), BOOK, { type: "shell.run", ...checkRun(cmd) });
  if (!r.ok) return { failed: true, why: r.why };
  const got = r.result as { state: string; code?: number; out?: string };
  const o = checkOutcome(cmd, got);
  if (o.word !== "pass") return o.word === "early" ? { early: true, why: `${EARLY}: код ${CHECK_EARLY}` } : { failed: true, why: o.text };
  const out = (got.out ?? "").trim();
  return valueOf(out.split("\n")[0]!.trim().split(/\s+/)[0], out);
}

/** Как менялись числа проекта: за HISTORY_DAYS — последний снимок каждого отрезка, отрезков HISTORY_POINTS. Строки служб лежат без имени
 *  машины: названо оно — база читает по ключу только их. */
const HISTORY_DAYS = 4, HISTORY_POINTS = 60;
const HISTORY = `SELECT JSONExtractString(data, 'number') AS number, toUnixTimestamp64Milli(max(at)) AS t, argMax(JSONExtractFloat(data, 'value'), at) AS value FROM sb2_log
  WHERE fleet = {fleet:String} AND machine = '' AND file = '${NAME}' AND msg = 'number' AND kind = 'snapshot' AND JSONExtractString(data, 'project') = {project:String} AND at > now() - INTERVAL ${HISTORY_DAYS} DAY
  GROUP BY number, intDiv(toUnixTimestamp(at), ${(HISTORY_DAYS * 86_400) / HISTORY_POINTS}) ORDER BY number, t DESC LIMIT ${HISTORY_POINTS} BY number`;

/** Значение словами: до шести значащих цифр. */
const shown = (v: number) => String(Number(v.toPrecision(6)));

// срок числа: мера, тикет и побудка на переходе и снимок. Тикет и побудка раньше снимка: не легли — снимок прежний, следующий проход
// повторит переход
on(PASS, async (env, fleet, input, w) => {
  const { project, number: name } = input as { project: string; number: string };
  // мастерская на паузе: меры не идут; число спросят со следующего срока после снятия
  const a = await running(env, w, fleet, project, "проход числа не прошёл", { number: name });
  if (!a) return;
  const x = a.def.numbers[name];
  if (!x) return w.log.warn("числа нет в определении мастерской", { module: NAME, fleet, project, number: name });
  const d = db(env, fleet, project);
  const was = await d.first<Stored>("SELECT * FROM numbers WHERE name = ?", name);
  const hold = await d.first<{ since: number | null }>("SELECT since FROM holds WHERE name = ?", name), away = !!was?.out || !!hold, link = numberLink(name);
  const got = x.check ? await run(w, fleet, x) : await query(env, w, fleet, a.def, x, was?.query ?? null);
  let crossed = false;
  const history = (kind: string, text: string, data: Record<string, unknown> = {}) =>
    historyLine(env, w.fetch, fleet, { file: NAME, msg: "number", kind, text: text.slice(0, 500), ...("failed" in got ? { level: "warn" as const } : {}), data: { project, number: name, goal: x.goal, commit: a.row?.sha, ...data } })
      .catch((e: unknown) => w.log.warn("строка истории книги не записалась", { module: NAME, fleet, ...errFields(e) }));
  if (!("value" in got)) {
    await d.run("INSERT INTO numbers (name, asked, why) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET asked = ?2, why = ?3", name, w.now, got.why);
    if ("early" in got && hold) {
      await d.run("UPDATE holds SET since = NULL WHERE name = ?", name);
      await numberHolds(env, w, fleet, project, link);
    }
    // строка истории — на смену: замолчала или стало «рано»; что заговорила, скажет строка снимка
    const kind = "early" in got ? "early" : "silent";
    if (quietOf(was) !== kind) await history(kind, got.why);
  } else {
    const out = !inGoal(got.value, x.goal);
    const goal = (await d.first<{ goal: string }>("SELECT goal FROM goals WHERE name = ?", name))?.goal, moved = goal !== undefined && goal !== x.goal;
    // в цели подряд с этого часа; till — раньше него число не вернулось
    const since = out || !away ? undefined : (moved ? undefined : hold?.since) ?? w.now, end = since === undefined || !x.hold ? undefined : since + termMs(x.hold), till = end !== undefined && end > w.now ? end : undefined;
    const still = out || till !== undefined;
    crossed = still !== away;
    const words = `${shown(got.value)} при цели ${x.goal}`;
    let ticket: string | undefined;
    if (out && !away && x.board)
      ticket = (await post(env, w, fleet, project, link, {
        by: BOOK, board: x.board, links: [link], title: `${x.title}: вне цели ${x.goal}`, // без значения: заголовок живёт дольше снимка, нынешнее скажет книга
        gist: `Число книги метрик ушло от цели. Хозяин числа — роль «${a.def.roles[x.owner]?.title ?? x.owner}».`,
        ready: `число в цели: ${x.goal}`, line: `ушло от цели: ${words}`, machine: got.raw,
      })).id;
    // условие побудки: на переходе роль будят, дальше — строка к её следующей побудке; в цели — строка снята
    const woken = out
      ? await numberSaid(env, w, fleet, project, name, { line: `— число «${x.title}» ${away ? "вне цели" : "ушло от цели"}: ${words} · ответ меры: ${got.raw.length > SAID_MAX ? `${got.raw.slice(0, SAID_MAX)}…` : got.raw}`, wake: !away })
      : was?.out ? await numberSaid(env, w, fleet, project, name, {}) : [];
    // цель сменили в определении: строка в открытые тикеты числа. Этот проход их не закрывает — закрывает число, а не правка цели
    if (moved) await lined(env, w, fleet, project, BOOK, { link, line: `цель сменена: ${goal} → ${x.goal}` });
    // «было» тикета — снимок, при котором легла ссылка: между проходами он один, и первый проход после неё его ещё видит; у тикета, который
    // книга завела сейчас, — нынешнее значение
    const tied = (await byLink(env, w, fleet, project, link)).filter((t) => t.links.includes(link)).map((t) => t.id);
    if (tied.length) await d.batch(tied.map((id): Op => ["INSERT INTO befores (name, ticket, value) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", name, id, id === ticket ? got.value : was?.value ?? null]));
    const before = new Map((await d.all<{ ticket: string; value: number }>("SELECT ticket, value FROM befores WHERE name = ? AND value IS NOT NULL", name)).map((b) => [b.ticket, `${shown(b.value)} → `]));
    // тикет с несколькими числами закрыт, когда вернулись все: число вне цели, число без снимка и то, что ещё держится, его держат
    const held = (await d.all<{ name: string }>("SELECT name FROM numbers WHERE name <> ? AND (out = 1 OR value IS NULL OR name IN (SELECT name FROM holds))", name)).map((n) => numberLink(n.name));
    const closed = still || moved ? [] : await settle(env, w, fleet, project, BOOK, { link, line: (id) => `число в цели: ${before.get(id) ?? ""}${words}`, fact: (id) => `число в цели: ${x.title} — ${before.get(id) ?? ""}${words}`, source: NAME, held });
    if (x.hold) await numberHolds(env, w, fleet, project, link, till);
    await d.batch([
      ["INSERT INTO numbers (name, value, at, out) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (name) DO UPDATE SET value = ?2, at = ?3, out = ?4, asked = NULL, why = NULL", name, got.value, w.now, out ? 1 : 0],
      ["INSERT INTO goals (name, goal) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET goal = ?2", name, x.goal],
      till === undefined ? ["DELETE FROM holds WHERE name = ?", name] : ["INSERT INTO holds (name, since) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET since = ?2", name, since!],
      ["DELETE FROM befores WHERE name = ? AND ticket NOT IN (SELECT value FROM json_each(?))", name, JSON.stringify(tied.filter((id) => !closed.includes(id)))],
    ]);
    await history("snapshot", words, { value: got.value, out, ...(ticket ? { ticket } : {}), ...(closed.length ? { closed } : {}), ...(woken.length ? { woken } : {}) });
  }
  // машинам — только переход через цель: по нему просыпается сессия, которая его ждёт
  await changed({ platform: w.platform, fleet }, NAME, crossed ? changedWhat("book", project) : undefined);
});

// определение мастерской применяется: тексты запросов читаются из его папки — файла нет, определение не принято; числа, которых
// в определении больше нет, уходят со снимками и сроками; число получает срок по своему расписанию
onApply(async (ctx, project, def, from) => {
  // пароль подключения — секрет своего проекта: в сейфе его нет — определение не принято
  for (const [name, c] of Object.entries(def.connections))
    await password(ctx.env, ctx.fleet, project, c.key).catch((e: unknown) => {
      throw e instanceof Refusal ? new Refusal("bad_workshop", `connections.${name}.key: ${e.why}`) : e;
    });
  const names = Object.keys(def.numbers);
  const texts = new Map(await Promise.all(Object.entries(def.numbers).filter(([, x]) => x.query).map(async ([name, x]): Promise<[string, string]> => [name, await named(ctx, from, `numbers.${name}.query`, x.query!)])));
  await db(ctx.env, ctx.fleet, project).batch([
    ["DELETE FROM numbers WHERE name NOT IN (SELECT value FROM json_each(?))", JSON.stringify(names)],
    ["DELETE FROM goals WHERE name NOT IN (SELECT value FROM json_each(?))", JSON.stringify(names)],
    ["DELETE FROM befores WHERE name NOT IN (SELECT value FROM json_each(?))", JSON.stringify(names)],
    ["DELETE FROM holds WHERE name NOT IN (SELECT value FROM json_each(?))", JSON.stringify(names)],
    ...names.map((n): Op => ["INSERT INTO numbers (name, query) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET query = ?2", n, texts.get(n) ?? null]),
  ]);
  // сроки чисел: новое и число с другим расписанием ставится, снятое убирается; число с прежним расписанием идёт как шло
  await sync(ctx.env, ctx.fleet, PASS, timerBase(project), new Map(names.map((n) => [n, { every: termMs(def.numbers[n]!.every), input: { project, number: n } }])));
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
      const project = (await projectFor(ctx, i.project)).id;
      const a = await applied(ctx.env, ctx.fleet, project);
      const [rows, open] = await Promise.all([db(ctx.env, ctx.fleet, project).all<Stored & { since: number | null }>("SELECT n.*, h.since FROM numbers n LEFT JOIN holds h ON h.name = n.name"), byLink(ctx.env, ctx, ctx.fleet, project, numberLink(""))]);
      const numbers = Object.entries(a.def.numbers).map(([name, x]): BookNumber => {
        const s = rows.find((r) => r.name === name), t = open.find((o) => o.links.includes(numberLink(name)));
        return {
          name, title: x.title, owner: x.owner, goal: x.goal, every: x.every, ...(x.board ? { board: x.board } : {}), ...(x.main ? { main: true } : {}),
          ...(s && s.value !== null ? { value: s.value, at: s.at!, ...(s.out ? { out: true } : {}) } : {}),
          ...(s && s.asked !== null ? { silent: { at: s.asked, why: s.why ?? "" } } : {}), ...(x.hold && s && s.since !== null ? { holds: s.since + termMs(x.hold) } : {}), ...(t ? { ticket: t.id, ...(t.holder ? { holder: t.holder } : {}) } : {}),
        };
      });
      // подключение: когда последний раз ответило мере (снимок или «рано») и не молчит ли сейчас — из записей его чисел, в момент чтения
      const connections = Object.entries(a.def.connections).map(([name, c]): BookConnection => {
        const mine = rows.filter((r) => a.def.numbers[r.name]?.from === name);
        const early = (r: Stored) => quietOf(r) === "early";
        const at = Math.max(0, ...mine.map((r) => (early(r) ? r.asked! : r.at ?? 0)));
        const quiet = mine.filter((r) => r.asked !== null && !early(r)).sort((x, y) => y.asked! - x.asked!)[0];
        return { name, kind: c.kind, url: c.url, user: c.user, ...(at ? { at } : {}), ...(quiet && quiet.asked! > at ? { silent: { at: quiet.asked!, why: quiet.why ?? "" } } : {}) };
      });
      // сколько ждёт прода самое старое слитое, говорит число с отметкой prod: раньше его снимка на столько — уже в проде
      const old = numbers.find((n) => a.def.numbers[n.name]!.prod && n.value !== undefined);
      // главное число проекта — первым; остальные — в порядке определения
      return { now: Date.now(), numbers: [...numbers.filter((n) => n.main), ...numbers.filter((n) => !n.main)], connections, ...(old ? { prod: Math.round(old.at! - old.value! * PROD_UNITS[goalUnit(old.goal)]!) } : {}) };
    }),
    // отдельно от книги: её читают сессии и Host, а зависшая история держала бы и их
    handle(bookHistory, async (i, ctx) => {
      const project = (await projectFor(ctx, i.project)).id, base = fleetBase(ctx.env), { def } = await applied(ctx.env, ctx.fleet, project);
      if (!base) throw new Refusal("analytics_unavailable", "история флота не подключена");
      const text = await clickhouse(ctx.fetch, base, HISTORY, { settings: { readonly: "1", max_execution_time: String(QUERY_SEC), default_format: "JSONCompact", final: "1" }, params: { fleet: ctx.fleet, project }, ms: (QUERY_SEC + 5) * 1000 })
        .catch((e: unknown) => { throw new Refusal("analytics_unavailable", e instanceof Error ? e.message : String(e)); });
      const points: Record<string, [number, number][]> = {};
      for (const [name, t, value] of (JSON.parse(text) as { data: [string, string | number, number][] }).data) if (def.numbers[name]) (points[name] ??= []).unshift([Number(t), value]);
      return { points };
    }),
  ],
};

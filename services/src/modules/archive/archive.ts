// Архив сессий: точки. Точка — место в разговоре флота, память харнеса и строки сессии у Host: файлы блоками в R2 под именем хэша содержимого,
// у каждой машины свои; реестр точек — в записях на машину. Разговор точка не хранит: его отдаёт история флота.
import { type ArchPoint, type ArchSession, canReach, isUp, machineOf, newId, READ_MS, Refusal, personOf, pointsPut, pointsList, pointsStats, pointsGet, pointsDelete, within } from "@sb/protocol";
import { type Ctx, type Env, type Module, changed, handle } from "../../env.ts";
import { link, uploadLinks } from "../../r2.ts";
import { type Op, records } from "../../records.ts";

const NAME = "archive";
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, callsign TEXT, cwd TEXT, project TEXT, last INTEGER, points INTEGER, bytes INTEGER)",
  "CREATE TABLE IF NOT EXISTS points (sid TEXT, point TEXT, at INTEGER, label TEXT, bytes INTEGER, files TEXT NOT NULL, PRIMARY KEY (sid, point))",
  // блоки линии сессии: с какой точки блок в ней стоит и с какой его нет (ends; строки нет — стоит и в последней). Память харнеса растёт с конца, и
  // от точки к точке меняется пара блоков из сотен: запись на каждый блок каждой точки стоила бы миллионы строк в сутки. Точки идут по имени:
  // в нём час съёма. Блок без ссылок убирается из хранилища
  "CREATE TABLE IF NOT EXISTS refs (hash TEXT, sid TEXT, point TEXT, PRIMARY KEY (hash, sid, point))",
  "CREATE TABLE IF NOT EXISTS ends (hash TEXT, sid TEXT, point TEXT, till TEXT NOT NULL, PRIMARY KEY (hash, sid, point)) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS refs_point ON refs (sid, point)",
  // блоки, на которые ссылок не осталось: by — какое стирание их взяло, оно одно; since — с какого часа; done — когда стёрли; пусто — ещё стирает.
  // Точка на такой блок не ссылается, пока он не загружен заново
  "CREATE TABLE IF NOT EXISTS dying (hash TEXT PRIMARY KEY, by TEXT NOT NULL, since INTEGER NOT NULL, done INTEGER) WITHOUT ROWID",
  // документ сессии на последней точке: с ним её поднимают
  "CREATE TABLE IF NOT EXISTS specs (sid TEXT PRIMARY KEY, spec TEXT NOT NULL)",
  // от какой точки продолжена точка: ветки линии
  "CREATE TABLE IF NOT EXISTS bases (sid TEXT, point TEXT, base TEXT NOT NULL, PRIMARY KEY (sid, point))",
  // место точки в разговоре флота: разговор и его последняя запись на момент точки
  "CREATE TABLE IF NOT EXISTS places (sid TEXT, point TEXT, talk TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (sid, point))",
  "CREATE INDEX IF NOT EXISTS places_talk ON places (talk)",
  // постоянный номер сессии Host, с которым клали последнюю точку: по нему пометка «идёт сейчас»
  "CREATE TABLE IF NOT EXISTS serials (sid TEXT PRIMARY KEY, serial TEXT NOT NULL)",
];
const db = (env: Env, fleet: string, machine: string) => records(env, fleet, NAME, SCHEMA, machine);

const HASH = /^[0-9a-f]{64}$/;
/** Столько ключей R2 удаляется одним вызовом. */
const DELETE_AT_ONCE = 500;
/** Стирание, не законченное за это время, оборвано: его блоки доделывает следующее. */
const ERASE_MS = 10 * 60_000;
/** Столько помнится стёртый блок: дольше записи точки, которая успела увидеть его в хранилище. */
const ERASED_MS = 3_600_000;
/** Час по часам базы: запись точки и стирание блока сверяются по одним часам, где бы их ни вели. */
const CLOCK = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

/** Блоки у каждой машины свои: уборка блока не зависит от архивов соседних машин. Блок лежит сжатым: это видно по имени, а не угадывается по содержимому. */
export const blockKey = (fleet: string, machine: string, hash: string) => `blocks/${fleet}/${machine}/${hash}.gz`;

type FileIn = { path: string; blocks: string[]; size: number };
type SessionRow = { sid: string; callsign: string; cwd: string | null; project: string | null; last: number; points: number; bytes: number | null };
/** files — раскладка точки, у большой памяти сотни КБ: читается только у одной точки. */
type PointRow = { sid: string; point: string; at: number; label: string | null; bytes: number | null };

/** Порядок точек — по имени, последняя первой: имена в линии только растут, а час ставит тот Worker, который принял точку, и часы у них свои. Им же
 *  порядок стоит в списке, у подъёма, удаления и сроков: «последняя» у всех одна. */
const NEWEST = "ORDER BY point DESC";
const byName = (a: { point: string }, b: { point: string }) => (a.point < b.point ? -1 : 1);

const session = (s: SessionRow, machine: string, extra: { live?: boolean; owner?: string; serial?: string | null } = {}): ArchSession => ({
  sid: s.sid, machine, callsign: s.callsign, points: s.points, last: s.last,
  ...(s.cwd ? { cwd: s.cwd } : {}), ...(s.project ? { project: s.project } : {}), ...(s.bytes != null ? { bytes: s.bytes } : {}),
  ...(extra.live ? { live: true } : {}), ...(extra.serial ? { serial: extra.serial } : {}), ...(extra.owner ? { owner: extra.owner } : {}),
});
/** Провайдер и точная модель из документа сессии на последней точке — в строку списка: с ними окно подъёма открывается уже заполненным. Один запрос на машину. */
async function withDoc(ctx: Ctx, rows: ArchSession[]): Promise<ArchSession[]> {
  const docs = new Map<string, { key: string | null; model: string | null }>();
  await Promise.all([...new Set(rows.map((r) => r.machine))].map(async (m) => {
    const sids = rows.filter((r) => r.machine === m).map((r) => r.sid);
    for (const d of await db(ctx.env, ctx.fleet, m).all<{ sid: string; key: string | null; model: string | null }>("SELECT sid, json_extract(spec, '$.key') AS key, json_extract(spec, '$.model') AS model FROM specs WHERE sid IN (SELECT value FROM json_each(?))", JSON.stringify(sids))) docs.set(d.sid, d);
  }));
  return rows.map((r) => {
    const d = docs.get(r.sid);
    return d?.key && d.model ? { ...r, key: d.key, model: d.model } : r;
  });
}

const point = (p: PointRow, until?: number | null): ArchPoint => ({
  point: p.point, at: p.at,
  ...(p.label ? { label: p.label } : {}), ...(p.bytes != null ? { bytes: p.bytes } : {}),
  ...(until != null ? { until } : {}),
});

/* ===== Правило хранения =====
   Последняя точка сессии — без срока. Линия редеет сама: последняя точка недели живёт год от своего дня, последняя точка дня — 30 дней, прочие — два дня. */

const DAY = 86_400_000;
const dayOf = (t: number) => t - (t % DAY);
/** Номер недели с понедельника: 1 января 1970 — четверг. */
const weekOf = (t: number) => Math.floor((Math.floor(t / DAY) + 3) / 7);

/** Срок каждой точки сессии: null — без срока. Чистая функция над точками одной сессии. */
export function expiries(points: { point: string; at: number }[]): Map<string, number | null> {
  const sorted = [...points].sort(byName);
  const lastBy = (group: (at: number) => number) => {
    const last = new Map<number, string>();
    for (const p of sorted) last.set(group(p.at), p.point);
    return new Set(last.values());
  };
  const days = lastBy(dayOf), weeks = lastBy(weekOf);
  const until = new Map<string, number | null>();
  for (const p of sorted) until.set(p.point, dayOf(p.at) + (weeks.has(p.point) ? 365 * DAY : days.has(p.point) ? 30 * DAY : 2 * DAY));
  const head = sorted.at(-1);
  if (head) until.set(head.point, null);
  return until;
}

/** Конец отрезка, на котором блок стоит в линии: точка, в которой его уже нет; стоит до сих пор — позже любой точки. */
const TILL = "coalesce((SELECT till FROM ends e WHERE e.hash = refs.hash AND e.sid = refs.sid AND e.point = refs.point), '~')";

/** Стирать ли блоки из хранилища. Выключено на первую выкладку (решение code-chief, 23 дек. 2026): точки и ссылки редеют, блоки лежат, как в сборке 134.
 *  Вернуть — true; накопленное за это время уберёт разовая сверка хранилища с архивом. Включают его тесты: код стирания они держат рабочим. */
export const erasing = { on: false };

/** Убрать точки сессии — названные или все, тогда и саму запись архива — и блоки, на которые больше никто не ссылается. Блок объявляется
 *  стираемым той же пачкой, что снимает последнюю ссылку, а стирается после неё: сбой хранилища оставит лишний блок, а не битую точку.
 *  stop — на чём стояло решение удалить: запрос вернул строку — за это время архив сменился, не убрано ничего, ответ — эта строка. */
async function drop(env: Env, fleet: string, machine: string, sid: string, names: string[] | "all", stop?: Op): Promise<{ blocks: number } | { stopped: Record<string, unknown> }> {
  const whole = names === "all", d = db(env, fleet, machine);
  const those = whole ? "sid = ?1" : "sid = ?1 AND point IN (SELECT value FROM json_each(?2))", args = whole ? [sid] : [sid, JSON.stringify(names)];
  const by = newId("e"), now = Date.now(), dead = `sid = ?1 AND NOT EXISTS (SELECT 1 FROM points p WHERE p.sid = ?1 AND p.point >= refs.point AND p.point < ${TILL})`;
  const ops: Op[] = [
    ...["points", "places", "bases"].map((table): Op => [`DELETE FROM ${table} WHERE ${those}`, ...args]),
    ...(whole ? ["serials", "specs", "sessions"].map((table): Op => [`DELETE FROM ${table} WHERE sid = ?`, sid]) : [recount(sid)]),
    // на отрезке блока точек не осталось — ссылка мертва
    ...(erasing.on ? [[`INSERT INTO dying (hash, by, since) SELECT DISTINCT hash, ?2, ?3 FROM refs WHERE ${dead} ON CONFLICT (hash) DO UPDATE SET by = excluded.by, since = excluded.since, done = NULL`, sid, by, now] as Op] : []),
    [`DELETE FROM refs WHERE ${dead}`, sid],
    ["DELETE FROM ends WHERE sid = ?1 AND NOT EXISTS (SELECT 1 FROM refs r WHERE r.hash = ends.hash AND r.sid = ?1 AND r.point = ends.point)", sid],
    // блок держит другая линия — он живёт
    ["DELETE FROM dying WHERE done IS NULL AND EXISTS (SELECT 1 FROM refs WHERE refs.hash = dying.hash)"],
    ["DELETE FROM dying WHERE done < ?", now - ERASED_MS],
    // брошенное чужое берёт одно стирание: у следующего оно уже свежее. Стирать некому — брошенный блок снова просто лежит: иначе точку на него не записать
    erasing.on ? ["UPDATE dying SET by = ?, since = ? WHERE done IS NULL AND since < ?", by, now, now - ERASE_MS] : ["DELETE FROM dying WHERE done IS NULL AND since < ?", now - ERASE_MS],
    ["SELECT hash FROM dying WHERE done IS NULL AND by = ?", by],
  ];
  const got = stop ? await d.batchUnless(stop, ops) : { rows: await d.batch(ops) };
  if ("stopped" in got) return { stopped: got.stopped[0]! };
  const hashes = got.rows.at(-1)!.map((r) => r.hash as string);
  for (let i = 0; i < hashes.length; i += DELETE_AT_ONCE) {
    // к половине срока остаток отдан следующему: взявший его не должен встретить здесь ещё идущее стирание
    if (Date.now() - now > ERASE_MS / 2) return { blocks: i };
    const part = hashes.slice(i, i + DELETE_AT_ONCE);
    await env.FILES.delete(part.map((h) => blockKey(fleet, machine, h)));
    await d.run(`UPDATE dying SET done = ${CLOCK} WHERE by = ? AND hash IN (SELECT value FROM json_each(?))`, by, JSON.stringify(part));
  }
  return { blocks: hashes.length };
}
/** Число точек в записи сессии — по её точкам. */
const recount = (sid: string): Op => ["UPDATE sessions SET points = (SELECT count(*) FROM points WHERE sid = ?1) WHERE sid = ?1", sid];

/** Машины, по которым идёт запрос: названная (если до неё достаёт) или все свои. */
function machinesOf(ctx: Ctx, machine?: string): string[] {
  if (!machine) return ctx.who.machines;
  if (!canReach(ctx.who, machine)) throw new Refusal("forbidden", `до машины ${machine} вы не достаёте`);
  return [machine];
}

/** Сессия архива по тому, как её назвали: номером, разговором флота или позывным — тогда последняя с ним. Позывной называет
 *  машину, и его строки — только в её архиве; остальное ищется среди всех машин, до которых человек достаёт. point — запись,
 *  у которой эта точка есть: после отката разговора память у сессии новая, и её записей с этим именем уже две. */
async function find(ctx: Ctx, i: { sid?: string; talk?: string; session?: string; point?: string }): Promise<{ machine: string; row: SessionRow }> {
  const by: { sql: string; arg: string; none: string; home?: string | null } | null = i.sid ? { sql: "WHERE sid = ?", arg: i.sid, none: `сессии ${i.sid} в архиве нет` }
    : i.talk ? { sql: "WHERE sid IN (SELECT sid FROM places WHERE talk = ?)", arg: i.talk, none: `точек разговора ${i.talk} в архиве нет` }
    : i.session ? { sql: "WHERE callsign = ?", arg: i.session, none: `сессии ${i.session} в архиве нет`, home: machineOf(i.session) } : null;
  if (!by) throw new Refusal("bad_input", "сессию архива называют sid, talk или session");
  const has = i.point ? " AND sid IN (SELECT sid FROM points WHERE point = ?)" : "";
  const machines = by.home === undefined ? ctx.who.machines : ctx.who.machines.filter((m) => m === by.home);
  const [hit] = await among(ctx, machines, `SELECT * FROM sessions ${by.sql}${has} ORDER BY last DESC LIMIT 1`, by.arg, ...(i.point ? [i.point] : []));
  if (hit) return hit;
  // сессия есть, а точки такой у неё нет — причина в точке
  if (i.point) await find(ctx, { ...i, point: undefined });
  throw new Refusal("not_found", i.point ? `точки ${i.point} у сессии ${by.arg} нет` : by.none);
}

/** Строки сессий из архивов этих машин, новые первыми. Молчит архив одной — отказ с её именем: какая держит ответ, больше узнать неоткуда. */
async function among(ctx: Ctx, machines: string[], sql: string, ...args: string[]): Promise<{ machine: string; row: SessionRow }[]> {
  const got = await Promise.all(machines.map(async (machine) => (await within(db(ctx.env, ctx.fleet, machine).all<SessionRow>(sql, ...args), READ_MS, `архив машины ${machine} не ответил за ${READ_MS / 1000} с`)).map((row) => ({ machine, row }))));
  return got.flat().sort((a, b) => b.row.last - a.row.last);
}

/** Записи архива, которые положила сессия с этим постоянным номером, новые первыми. Номер у сессии один на всю жизнь, а запись — своя у каждой
 *  памяти харнеса: очистка разговора и смена харнеса начинают новую. По позывному сессию здесь не узнают: его могла носить другая. */
const bySerial = (ctx: Ctx, serial: string) => among(ctx, ctx.who.machines, "SELECT * FROM sessions WHERE sid IN (SELECT sid FROM serials WHERE serial = ?)", serial);

/** Место точек сессии в разговоре флота: точка → разговор и место его записи. */
async function placesOf(env: Env, fleet: string, machine: string, sid: string): Promise<Map<string, { talk: string; seq: number }>> {
  return new Map((await db(env, fleet, machine).all<{ point: string; talk: string; seq: number }>("SELECT point, talk, seq FROM places WHERE sid = ?", sid)).map((p) => [p.point, { talk: p.talk, seq: p.seq }]));
}

/** Точка сессии: названная или последняя. */
async function pointOf(env: Env, fleet: string, machine: string, sid: string, name?: string): Promise<PointRow & { files: string }> {
  const d = db(env, fleet, machine);
  const p = name ? await d.first<PointRow & { files: string }>("SELECT * FROM points WHERE sid = ? AND point = ?", sid, name) : await d.first<PointRow & { files: string }>(`SELECT * FROM points WHERE sid = ? ${NEWEST} LIMIT 1`, sid);
  if (!p) throw new Refusal("not_found", name ? `точки ${name} у сессии ${sid} нет` : `у сессии ${sid} нет точек`);
  return p;
}

/** Постоянные номера сессий, которые сейчас есть на машинах и не остановлены, и владельцы машин — пометки каталога. */
async function marks(ctx: Ctx): Promise<{ live: Set<string>; owner: Record<string, string> }> {
  const [sessions, owner] = await Promise.all([ctx.platform.sessions(ctx.fleet), ctx.platform.owners(ctx.fleet)]);
  return {
    live: new Set(sessions.filter((s) => isUp(s.state)).flatMap((s) => (s.serial ? [s.serial] : []))),
    owner,
  };
}

export const archive: Module = {
  name: NAME,
  handlers: [
    handle(pointsPut, async (i, ctx) => {
      const machine = machineOf(ctx.who.addr)!;
      const hashes = [...new Set(i.files.flatMap((f) => f.blocks))];
      const bad = hashes.find((h) => !HASH.test(h));
      if (bad) throw new Refusal("bad_input", `блок ${bad} — не хэш SHA-256`);
      const d = db(ctx.env, ctx.fleet, machine), named = JSON.stringify(hashes);
      // на какой блок есть ссылка, тот в хранилище лежит: у хранилища спрашивают только о прочих
      const [rows, clock] = await d.batch([["SELECT value AS hash FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM refs WHERE hash = value)", named], [`SELECT ${CLOCK} AS at`]]);
      const fresh = rows!.map((r) => r.hash as string), asked = clock![0]!.at as number;
      const upload = await uploadLinks(ctx.env, fresh, (h) => blockKey(ctx.fleet, machine, h));
      const need = Object.keys(upload).length;
      if (need) {
        if (i.commit) throw new Refusal("blocks_missing", `не загружено блоков: ${need}`);
        return { upload, done: false };
      }
      const now = Date.now();
      const bytes = i.files.reduce((n, f) => n + f.size, 0);
      const ops: Op[] = [
        [
          `INSERT INTO sessions (sid, callsign, cwd, project, last, points, bytes) VALUES (?, ?, ?, ?, ?, 0, ?)
           ON CONFLICT (sid) DO UPDATE SET callsign = excluded.callsign, cwd = coalesce(excluded.cwd, cwd), project = coalesce(excluded.project, project), last = excluded.last, bytes = excluded.bytes`,
          i.sid, i.callsign, i.cwd ?? null, i.project ?? null, now, bytes,
        ],
        ["INSERT OR REPLACE INTO points (sid, point, at, label, bytes, files) VALUES (?, ?, ?, ?, ?, ?)", i.sid, i.point, now, i.label ?? null, bytes, JSON.stringify(i.files)],
        ["INSERT OR REPLACE INTO serials (sid, serial) VALUES (?, ?)", i.sid, i.serial],
        ...(i.spec ? [["INSERT OR REPLACE INTO specs (sid, spec) VALUES (?, ?)", i.sid, JSON.stringify(i.spec)] as Op] : []),
        ...(i.base ? [["INSERT OR REPLACE INTO bases (sid, point, base) VALUES (?, ?, ?)", i.sid, i.point, i.base] as Op] : []),
        ...(i.talk ? [["INSERT OR REPLACE INTO places (sid, point, talk, seq) VALUES (?, ?, ?, ?)", i.sid, i.point, i.talk, i.seq ?? 0] as Op] : []),
        recount(i.sid),
        // блоков, которых в этой точке нет, в линии больше нет; новые — с этой точки
        [`INSERT INTO ends (hash, sid, point, till) SELECT hash, sid, point, ?2 FROM refs WHERE sid = ?1 AND ${TILL} = '~' AND hash NOT IN (SELECT value FROM json_each(?3))`, i.sid, i.point, named],
        [`INSERT INTO refs (hash, sid, point) SELECT value, ?1, ?2 FROM json_each(?3) WHERE NOT EXISTS (SELECT 1 FROM refs WHERE hash = value AND sid = ?1 AND ${TILL} = '~')`, i.sid, i.point, named],
        ["SELECT point, at FROM points WHERE sid = ?", i.sid],
      ];
      // ссылка ложится, только если блок лежит в этот миг: на него уже есть ссылка либо его только что подтвердило хранилище и с тех пор не стирали.
      // Иначе точка не пишется: следующая просьба о ней получит ссылку на загрузку.
      // Отрезки блоков идут по именам точек: точка раньше уже записанной (later) легла бы вне отрезка своих же блоков, и стирание забрало бы их из-под неё
      const gone: Op = [
        `SELECT value AS hash, NULL AS later FROM json_each(?1) WHERE NOT EXISTS (SELECT 1 FROM refs WHERE hash = value)
         AND (value NOT IN (SELECT value FROM json_each(?2)) OR EXISTS (SELECT 1 FROM dying WHERE hash = value AND (done IS NULL OR done >= ?3)))
         UNION ALL SELECT NULL, max(point) FROM points WHERE sid = ?4 AND point > ?5 HAVING max(point) IS NOT NULL`,
        named, JSON.stringify(fresh), asked, i.sid, i.point,
      ];
      const put = await d.batchUnless(gone, ops);
      // стирание могло оборваться на отказе хранилища: брошенное доделывают здесь, иначе точка ждала бы чужого удаления
      if ("stopped" in put) {
        const later = put.stopped.find((r) => r.later)?.later;
        if (later) throw new Refusal("out_of_order", `точка ${i.point} раньше записанной ${later}: имена точек линии только растут`);
        ctx.after(drop(ctx.env, ctx.fleet, machine, i.sid, []));
        throw new Refusal("blocks_missing", `блоков точки стёрто, пока она писалась: ${put.stopped.length} — запишите её снова`);
      }
      const got = put.rows;
      // точка записана — страницам «изменилось»; шаг «каких блоков не хватает» записей не меняет и кадра не даёт
      await changed(ctx, NAME);
      // правило хранения: с каждой новой точкой линия сессии редеет; блоки без ссылок убираются
      const all = got.at(-1) as unknown as { point: string; at: number }[];
      const until = expiries(all);
      const expired = all.filter((p) => until.get(p.point) != null && until.get(p.point)! <= now).map((p) => p.point), kept = all.map((p) => p.point).filter((p) => !expired.includes(p));
      // срок точки считан по соседям: убрали одну из остающихся — просроченная могла стать последней сама, срок сочтёт следующая запись
      if (expired.length)
        ctx.after(drop(ctx.env, ctx.fleet, machine, i.sid, expired, ["SELECT value AS gone FROM json_each(?2) WHERE NOT EXISTS (SELECT 1 FROM points WHERE sid = ?1 AND point = value)", i.sid, JSON.stringify(kept)])
          .then((r) => ctx.log.info("stopped" in r ? "точки с вышедшим сроком оставлены: точек стало меньше, пока срок считали" : "точки с вышедшим сроком убраны", { machine, sid: i.sid, points: expired.length, ...("stopped" in r ? { gone: r.stopped.gone } : r) })));
      return { upload: {}, done: true };
    }),

    /** Реестр точек. С sid или talk — точки одной сессии архива и её строка; без них — сессии архива машин, до которых человек достаёт, новые первыми.
     *  У разговора флота точек может не быть (сессия без архива): по talk это пустой ответ, а не отказ. */
    handle(pointsList, async (i, ctx) => {
      const limit = Math.min(i.limit ?? 50, 200);
      const before = i.before ?? Number.MAX_SAFE_INTEGER, since = i.since ?? 0;
      const mark = await marks(ctx);
      const seen = (s: SessionRow & { serial: string | null }, m: string) => session(s, m, { live: !!s.serial && mark.live.has(s.serial), serial: s.serial, owner: mark.owner[m] });
      /** Запись архива и её точки. */
      const lineOf = async ({ machine, row }: { machine: string; row: SessionRow }) => {
        const d = db(ctx.env, ctx.fleet, machine);
        const pts = await d.all<PointRow>(`SELECT sid, point, at, label, bytes FROM points WHERE sid = ? ${NEWEST}`, row.sid);
        const until = expiries(pts);
        const bases = new Map((await d.all<{ point: string; base: string }>("SELECT point, base FROM bases WHERE sid = ?", row.sid)).map((b) => [b.point, b.base]));
        const places = await placesOf(ctx.env, ctx.fleet, machine, row.sid);
        // разговор сессии — тот, что она вела на последней точке
        const talk = places.get(pts[0]?.point ?? "")?.talk;
        const serial = (await d.first<{ serial: string }>("SELECT serial FROM serials WHERE sid = ?", row.sid))?.serial ?? null;
        return {
          session: { ...seen({ ...row, serial }, machine), ...(talk ? { talk } : {}) },
          points: pts.map((p) => ({ ...point(p, until.get(p.point)), ...(bases.has(p.point) ? { base: bases.get(p.point)! } : {}), ...places.get(p.point) })),
        };
      };
      if (i.sid || i.talk || i.serial) {
        const hits = i.serial ? await bySerial(ctx, i.serial) : await find(ctx, { sid: i.sid, talk: i.talk }).then((hit) => [hit], (e: unknown) => {
          if (!i.sid && e instanceof Refusal && e.word === "not_found") return [];
          throw e;
        });
        const here = hits.filter((h) => !i.machine || h.machine === i.machine);
        if (i.sid && !here.length) throw new Refusal("not_found", `сессии ${i.sid} в архиве машины ${i.machine} нет`);
        const lines = await Promise.all(here.map(lineOf));
        return { sessions: await withDoc(ctx, lines.map((l) => l.session)), points: lines.flatMap((l) => l.points).sort((a, b) => byName(b, a)), cut: false };
      }
      const per = await Promise.all(machinesOf(ctx, i.machine).map(async (m) => {
        const d = db(ctx.env, ctx.fleet, m);
        const rows = await d.all<SessionRow & { serial: string | null }>("SELECT s.*, n.serial FROM sessions s LEFT JOIN serials n ON n.sid = s.sid WHERE s.last < ? AND s.last >= ? ORDER BY s.last DESC LIMIT ?", before, since, limit + 1);
        // разговор флота каждой сессии — по её последней точке
        const talks = new Map((await d.all<{ sid: string; talk: string }>(
          `SELECT p.sid, p.talk FROM places p WHERE p.point = (SELECT point FROM points WHERE sid = p.sid ${NEWEST} LIMIT 1) AND p.sid IN (SELECT value FROM json_each(?))`,
          JSON.stringify(rows.map((r) => r.sid)),
        )).map((r) => [r.sid, r.talk]));
        return rows.map((r) => ({ ...seen(r, m), ...(talks.has(r.sid) ? { talk: talks.get(r.sid)! } : {}) }));
      }));
      const all = per.flat().sort((a, b) => b.last - a.last);
      return { sessions: await withDoc(ctx, all.slice(0, limit)), cut: all.length > limit };
    }),

    /** Обзор архива: по объекту записей каждой машины, до которой человек достаёт. */
    handle(pointsStats, async (i, ctx) => {
      const machines = await Promise.all(
        machinesOf(ctx, i.machine).map(async (machine) => {
          const got = await db(ctx.env, ctx.fleet, machine).batch([
            ["SELECT count(*) AS sessions, coalesce(sum(bytes), 0) AS bytes FROM sessions"],
            ["SELECT count(*) AS points FROM points"],
          ]);
          return { machine, sessions: got[0]![0]!.sessions as number, bytes: got[0]![0]!.bytes as number, points: got[1]![0]!.points as number };
        }),
      );
      const sum = (k: "sessions" | "points" | "bytes") => machines.reduce((n, m) => n + m[k], 0);
      return { sessions: sum("sessions"), points: sum("points"), bytes: sum("bytes"), machines: machines.filter((m) => m.sessions || m.points) };
    }),

    handle(pointsGet, async (i, ctx) => {
      const { machine, row } = await find(ctx, i);
      const sid = row.sid;
      let gone = false;
      if (i.move) {
        // перенос забирает сессию у её машины: это решает владелец той машины или админ. Машина называет человека, который начал перенос
        const person = personOf(i.by ?? "") ?? ctx.who.person;
        const [owners, admins, machines] = await Promise.all([ctx.platform.owners(ctx.fleet), ctx.platform.admins(ctx.fleet), ctx.platform.machines(ctx.fleet)]);
        const owner = owners[machine];
        gone = !machines.some((m) => m.name === machine);
        if (person !== owner && !admins.includes(person)) throw new Refusal("not_owner", `хозяин сессии — ${owner ?? "владелец машины " + machine}`);
      }
      const p = await pointOf(ctx.env, ctx.fleet, machine, sid, i.point);
      const files = [];
      for (const f of JSON.parse(p.files) as FileIn[]) {
        const blocks = [];
        for (const hash of f.blocks) blocks.push({ hash, url: await link(ctx.env, "GET", blockKey(ctx.fleet, machine, hash)) });
        files.push({ path: f.path, size: f.size, blocks });
      }
      const spec = await db(ctx.env, ctx.fleet, machine).first<{ spec: string }>("SELECT spec FROM specs WHERE sid = ?", sid);
      const base = await db(ctx.env, ctx.fleet, machine).first<{ base: string }>("SELECT base FROM bases WHERE sid = ? AND point = ?", sid, p.point);
      const place = (await placesOf(ctx.env, ctx.fleet, machine, sid)).get(p.point);
      return { session: { ...session(row, machine), ...(spec ? { spec: JSON.parse(spec.spec) } : {}), ...(place ? { talk: place.talk } : {}) }, point: { ...point(p), ...(base ? { base: base.base } : {}), ...place }, files, ...(gone ? { gone } : {}) };
    }),

    handle(pointsDelete, async (i, ctx) => {
      if (!i.sid === !i.serial || (i.serial && (i.point || i.expect))) throw new Refusal("bad_input", "что удалить, называет одно из двух: sid — запись архива, с ней point и expect; serial — все записи сессии");
      const hits = i.sid ? [await find(ctx, { sid: i.sid })] : await bySerial(ctx, i.serial!);
      // хозяин сессии архива — владелец её машины
      const owners = await ctx.platform.owners(ctx.fleet);
      for (const { machine } of hits) {
        const owner = owners[machine];
        if (!ctx.who.admin && ctx.who.person !== owner) throw new Refusal("not_owner", `хозяин сессии — ${owner ?? "владелец машины " + machine}`);
      }
      for (const { machine, row: { sid } } of hits) {
        if (i.point) await pointOf(ctx.env, ctx.fleet, machine, sid, i.point);
        // последняя точка — та, которую видел человек; сверяется вместе с удалением: легла новая — не убрано ничего
        const r = await drop(ctx.env, ctx.fleet, machine, sid, i.point ? [i.point] : "all", i.expect === undefined ? undefined : [`SELECT head FROM (SELECT (SELECT point FROM points WHERE sid = ?1 ${NEWEST} LIMIT 1) AS head) WHERE head IS NOT ?2`, sid, i.expect]);
        if ("stopped" in r) throw r.stopped.head ? new Refusal("changed", `в архиве уже точка ${r.stopped.head as string}, а не ${i.expect}`) : new Refusal("not_found", `у сессии ${sid} нет точек`);
        ctx.log.info("архив: удалено", { machine, sid, point: i.point, ...r });
      }
      if (hits.length) await changed(ctx, NAME);
      return {};
    }),
  ],
};

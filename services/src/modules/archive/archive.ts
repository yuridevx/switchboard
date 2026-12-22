// Архив сессий: точки. Точка — место в разговоре флота, память харнеса и снимок папки: файлы блоками в R2 под именем хэша содержимого,
// у каждой машины свои; реестр точек — в записях на машину. Разговор точка не хранит: его отдаёт история флота.
import { type ArchPoint, type ArchSession, canReach, machineOf, Refusal, personOf, pointsPut, pointsList, pointsStats, pointsGet, pointsDelete } from "@sb/protocol";
import { type Ctx, type Env, type Module, changed, handle } from "../../env.ts";
import { link, uploadLinks } from "../../r2.ts";
import { type Op, records } from "../../records.ts";

const NAME = "archive";
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, callsign TEXT, title TEXT, model TEXT, cwd TEXT, project TEXT, last INTEGER, points INTEGER, bytes INTEGER, tokens INTEGER)",
  "CREATE TABLE IF NOT EXISTS points (sid TEXT, point TEXT, at INTEGER, label TEXT, turns INTEGER, bytes INTEGER, git TEXT, files TEXT NOT NULL, PRIMARY KEY (sid, point))",
  // какая точка держит какой блок: блок без ссылок убирается из хранилища
  "CREATE TABLE IF NOT EXISTS refs (hash TEXT, sid TEXT, point TEXT, PRIMARY KEY (hash, sid, point))",
  "CREATE INDEX IF NOT EXISTS refs_point ON refs (sid, point)",
  // документ сессии на последней точке: с ним её поднимают
  "CREATE TABLE IF NOT EXISTS specs (sid TEXT PRIMARY KEY, spec TEXT NOT NULL)",
  // от какой точки продолжена точка: ветки линии
  "CREATE TABLE IF NOT EXISTS bases (sid TEXT, point TEXT, base TEXT NOT NULL, PRIMARY KEY (sid, point))",
  // место точки в разговоре флота: разговор и его последняя запись на момент точки
  "CREATE TABLE IF NOT EXISTS places (sid TEXT, point TEXT, talk TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (sid, point))",
  "CREATE INDEX IF NOT EXISTS places_talk ON places (talk)",
  // постоянный номер сессии Host, с которым клали последнюю точку: по нему пометка «идёт сейчас»
  "CREATE TABLE IF NOT EXISTS serials (sid TEXT PRIMARY KEY, serial TEXT NOT NULL)",
  // последняя уборка линии точек: когда и сколько убрано
  "CREATE TABLE IF NOT EXISTS sweeps (one INTEGER PRIMARY KEY CHECK (one = 1), at INTEGER, points INTEGER, blocks INTEGER)",
];
const db = (env: Env, fleet: string, machine: string) => records(env, fleet, NAME, SCHEMA, machine);

const HASH = /^[0-9a-f]{64}$/;
/** Столько ключей R2 удаляется одним вызовом. */
const DELETE_AT_ONCE = 500;

/** Блоки у каждой машины свои: уборка блока не зависит от архивов соседних машин. */
/** Блок лежит сжатым: это видно по имени, а не угадывается по содержимому. */
export const blockKey = (fleet: string, machine: string, hash: string) => `blocks/${fleet}/${machine}/${hash}.gz`;

type FileIn = { path: string; blocks: string[]; size: number };
type SessionRow = { sid: string; callsign: string; title: string | null; model: string | null; cwd: string | null; project: string | null; last: number; points: number; bytes: number | null; tokens: number | null };
type PointRow = { sid: string; point: string; at: number; label: string | null; turns: number | null; bytes: number | null; git: string | null; files: string };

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

const point = (p: Pick<PointRow, "point" | "at" | "label" | "bytes" | "git">, until?: number | null): ArchPoint => ({
  point: p.point, at: p.at,
  ...(p.label ? { label: p.label } : {}), ...(p.bytes != null ? { bytes: p.bytes } : {}), ...(p.git ? { git: p.git } : {}),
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
  const sorted = [...points].sort((a, b) => a.at - b.at || a.point.localeCompare(b.point));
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

/** Убрать точки сессии и блоки, на которые больше никто не ссылается. Блоки стираются после записей: сбой хранилища оставит лишний блок, а не битую точку. */
async function drop(env: Env, fleet: string, machine: string, sid: string, names: string[] | "all"): Promise<number> {
  const d = db(env, fleet, machine);
  const orphans = new Set<string>();
  if (names === "all") {
    const got = await d.batch([
      ["SELECT DISTINCT hash FROM refs WHERE sid = ?1 AND NOT EXISTS (SELECT 1 FROM refs o WHERE o.hash = refs.hash AND o.sid != ?1)", sid],
      ["DELETE FROM refs WHERE sid = ?", sid],
      ["DELETE FROM points WHERE sid = ?", sid],
      ["DELETE FROM places WHERE sid = ?", sid],
      ["DELETE FROM serials WHERE sid = ?", sid],
      ["DELETE FROM sessions WHERE sid = ?", sid],
    ]);
    for (const r of got[0]!) orphans.add(r.hash as string);
  } else {
    // по одной точке: блок, общий для двух убираемых точек, станет сиротой на второй
    for (const name of names) {
      const got = await d.batch([
        ["SELECT hash FROM refs WHERE sid = ?1 AND point = ?2 AND NOT EXISTS (SELECT 1 FROM refs o WHERE o.hash = refs.hash AND NOT (o.sid = ?1 AND o.point = ?2))", sid, name],
        ["DELETE FROM refs WHERE sid = ? AND point = ?", sid, name],
        ["DELETE FROM points WHERE sid = ? AND point = ?", sid, name],
        ["DELETE FROM places WHERE sid = ? AND point = ?", sid, name],
        ["UPDATE sessions SET points = (SELECT count(*) FROM points WHERE sid = ?1) WHERE sid = ?1", sid],
      ]);
      for (const r of got[0]!) orphans.add(r.hash as string);
    }
  }
  const keys = [...orphans].map((h) => blockKey(fleet, machine, h));
  for (let i = 0; i < keys.length; i += DELETE_AT_ONCE) await env.FILES.delete(keys.slice(i, i + DELETE_AT_ONCE));
  return keys.length;
}

/** Машины, по которым идёт запрос: названная (если до неё достаёт) или все свои. */
function machinesOf(ctx: Ctx, machine?: string): string[] {
  if (!machine) return ctx.who.machines;
  if (!canReach(ctx.who, machine)) throw new Refusal("forbidden", `до машины ${machine} вы не достаёте`);
  return [machine];
}

/** Где лежит сессия архива: среди машин, до которых человек достаёт. */
async function find(ctx: Ctx, sid: string): Promise<{ machine: string; row: SessionRow }> {
  const got = await Promise.all(ctx.who.machines.map(async (m) => ({ machine: m, row: await db(ctx.env, ctx.fleet, m).first<SessionRow>("SELECT * FROM sessions WHERE sid = ?", sid) })));
  const hit = got.find((g) => g.row);
  if (!hit) throw new Refusal("not_found", `сессии ${sid} в архиве нет`);
  return { machine: hit.machine, row: hit.row! };
}

/** Сессия архива по тому, как её назвали: номером, разговором флота или позывным — тогда последняя с ним. Ищется среди машин, до которых человек достаёт. */
async function findBy(ctx: Ctx, i: { sid?: string; talk?: string; session?: string }): Promise<{ machine: string; row: SessionRow }> {
  if (i.sid) return find(ctx, i.sid);
  if (!i.talk && !i.session) throw new Refusal("bad_input", "сессию архива называют sid, talk или session");
  const got = await Promise.all(ctx.who.machines.map(async (m) => ({
    machine: m,
    row: i.talk
      ? await db(ctx.env, ctx.fleet, m).first<SessionRow>("SELECT s.* FROM sessions s JOIN places p ON p.sid = s.sid WHERE p.talk = ? ORDER BY s.last DESC LIMIT 1", i.talk)
      : await db(ctx.env, ctx.fleet, m).first<SessionRow>("SELECT * FROM sessions WHERE callsign = ? ORDER BY last DESC LIMIT 1", i.session!),
  })));
  const hit = got.filter((g) => g.row).sort((a, b) => b.row!.last - a.row!.last)[0];
  if (!hit) throw new Refusal("not_found", i.talk ? `точек разговора ${i.talk} в архиве нет` : `сессии ${i.session} в архиве нет`);
  return { machine: hit.machine, row: hit.row! };
}

/** Записи архива, которые положила сессия с этим постоянным номером, новые первыми. Номер у сессии один на всю жизнь, а запись — своя у каждой
 *  памяти харнеса: очистка разговора и смена харнеса начинают новую. По позывному сессию здесь не узнают: его могла носить другая. */
async function bySerial(ctx: Ctx, serial: string): Promise<{ machine: string; row: SessionRow }[]> {
  const got = await Promise.all(ctx.who.machines.map(async (machine) =>
    (await db(ctx.env, ctx.fleet, machine).all<SessionRow>("SELECT s.* FROM sessions s JOIN serials n ON n.sid = s.sid WHERE n.serial = ?", serial)).map((row) => ({ machine, row }))));
  return got.flat().sort((a, b) => b.row.last - a.row.last);
}

/** Место точек сессии в разговоре флота: точка → разговор и место его записи. */
async function placesOf(env: Env, fleet: string, machine: string, sid: string): Promise<Map<string, { talk: string; seq: number }>> {
  return new Map((await db(env, fleet, machine).all<{ point: string; talk: string; seq: number }>("SELECT point, talk, seq FROM places WHERE sid = ?", sid)).map((p) => [p.point, { talk: p.talk, seq: p.seq }]));
}

/** Точка сессии: названная или последняя. */
async function pointOf(env: Env, fleet: string, machine: string, sid: string, name?: string): Promise<PointRow> {
  const d = db(env, fleet, machine);
  const p = name ? await d.first<PointRow>("SELECT * FROM points WHERE sid = ? AND point = ?", sid, name) : await d.first<PointRow>("SELECT * FROM points WHERE sid = ? ORDER BY at DESC LIMIT 1", sid);
  if (!p) throw new Refusal("not_found", name ? `точки ${name} у сессии ${sid} нет` : `у сессии ${sid} нет точек`);
  return p;
}

/** Постоянные номера сессий, которые сейчас есть на машинах и не остановлены, и владельцы машин — пометки каталога. */
async function marks(ctx: Ctx): Promise<{ live: Set<string>; owner: Map<string, string> }> {
  const [sessions, machines] = await Promise.all([ctx.platform.sessions(ctx.fleet), ctx.platform.machines(ctx.fleet)]);
  return {
    live: new Set(sessions.filter((s) => s.state !== "stopped" && s.state !== "failed").flatMap((s) => (s.serial ? [s.serial] : []))),
    owner: new Map(machines.map((m) => [m.name, m.owner])),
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
      const upload = await uploadLinks(ctx.env, hashes, (h) => blockKey(ctx.fleet, machine, h));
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
        ["INSERT OR REPLACE INTO points (sid, point, at, label, bytes, git, files) VALUES (?, ?, ?, ?, ?, ?, ?)", i.sid, i.point, now, i.label ?? null, bytes, i.git ?? null, JSON.stringify(i.files)],
        ["INSERT OR REPLACE INTO serials (sid, serial) VALUES (?, ?)", i.sid, i.serial],
        ...(i.spec ? [["INSERT OR REPLACE INTO specs (sid, spec) VALUES (?, ?)", i.sid, JSON.stringify(i.spec)] as Op] : []),
        ...(i.base ? [["INSERT OR REPLACE INTO bases (sid, point, base) VALUES (?, ?, ?)", i.sid, i.point, i.base] as Op] : []),
        ...(i.talk ? [["INSERT OR REPLACE INTO places (sid, point, talk, seq) VALUES (?, ?, ?, ?)", i.sid, i.point, i.talk, i.seq ?? 0] as Op] : []),
        ["DELETE FROM refs WHERE sid = ? AND point = ?", i.sid, i.point],
        ["UPDATE sessions SET points = (SELECT count(*) FROM points WHERE sid = ?1) WHERE sid = ?1", i.sid],
      ];
      for (const h of hashes) ops.push(["INSERT OR IGNORE INTO refs (hash, sid, point) VALUES (?, ?, ?)", h, i.sid, i.point]);
      ops.push(["SELECT point, at FROM points WHERE sid = ?", i.sid]);
      const got = await db(ctx.env, ctx.fleet, machine).batch(ops);
      // точка записана — страницам «изменилось»; шаг «каких блоков не хватает» записей не меняет и кадра не даёт
      await changed(ctx, NAME);
      // правило хранения: с каждой новой точкой линия сессии редеет; блоки без ссылок убираются
      const all = got.at(-1) as unknown as { point: string; at: number }[];
      const until = expiries(all);
      const expired = all.filter((p) => until.get(p.point) != null && until.get(p.point)! <= now).map((p) => p.point);
      if (expired.length)
        ctx.after(drop(ctx.env, ctx.fleet, machine, i.sid, expired).then(async (blocks) => {
          await db(ctx.env, ctx.fleet, machine).run("INSERT OR REPLACE INTO sweeps (one, at, points, blocks) VALUES (1, ?, ?, ?)", Date.now(), expired.length, blocks);
          ctx.log.info("точки с вышедшим сроком убраны", { machine, sid: i.sid, points: expired.length, blocks });
        }));
      return { upload: {}, done: true };
    }),

    /** Реестр точек. С sid или talk — точки одной сессии архива и её строка; без них — сессии архива машин, до которых человек достаёт, новые первыми.
     *  У разговора флота точек может не быть (сессия без архива): по talk это пустой ответ, а не отказ. */
    handle(pointsList, async (i, ctx) => {
      const limit = Math.min(i.limit ?? 50, 200);
      const before = i.before ?? Number.MAX_SAFE_INTEGER, since = i.since ?? 0;
      const mark = await marks(ctx);
      const seen = (s: SessionRow & { serial: string | null }, m: string) => session(s, m, { live: !!s.serial && mark.live.has(s.serial), serial: s.serial, owner: mark.owner.get(m) });
      /** Запись архива и её точки. */
      const lineOf = async ({ machine, row }: { machine: string; row: SessionRow }) => {
        const d = db(ctx.env, ctx.fleet, machine);
        const pts = await d.all<PointRow>("SELECT * FROM points WHERE sid = ? ORDER BY at DESC", row.sid);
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
        const hits = i.serial ? await bySerial(ctx, i.serial) : await findBy(ctx, i.sid ? { sid: i.sid } : { talk: i.talk }).then((hit) => [hit], (e: unknown) => {
          if (!i.sid && e instanceof Refusal && e.word === "not_found") return [];
          throw e;
        });
        const here = hits.filter((h) => !i.machine || h.machine === i.machine);
        if (i.sid && !here.length) throw new Refusal("not_found", `сессии ${i.sid} в архиве машины ${i.machine} нет`);
        const lines = await Promise.all(here.map(lineOf));
        return { sessions: await withDoc(ctx, lines.map((l) => l.session)), points: lines.flatMap((l) => l.points).sort((a, b) => b.at - a.at), cut: false };
      }
      const per = await Promise.all(machinesOf(ctx, i.machine).map(async (m) => {
        const d = db(ctx.env, ctx.fleet, m);
        const rows = await d.all<SessionRow & { serial: string | null }>("SELECT s.*, n.serial FROM sessions s LEFT JOIN serials n ON n.sid = s.sid WHERE s.last < ? AND s.last >= ? ORDER BY s.last DESC LIMIT ?", before, since, limit + 1);
        // разговор флота каждой сессии — по её последней точке
        const talks = new Map((await d.all<{ sid: string; talk: string }>(
          "SELECT p.sid, p.talk FROM places p JOIN points pt ON pt.sid = p.sid AND pt.point = p.point WHERE pt.at = (SELECT max(at) FROM points WHERE sid = p.sid) AND p.sid IN (SELECT value FROM json_each(?))",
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
            ["SELECT count(DISTINCT hash) AS blocks FROM refs"],
            ["SELECT at, points, blocks FROM sweeps WHERE one = 1"],
          ]);
          const sweep = got[3]![0] as { at: number; points: number; blocks: number } | undefined;
          return { machine, sessions: got[0]![0]!.sessions as number, bytes: got[0]![0]!.bytes as number, points: got[1]![0]!.points as number, blocks: got[2]![0]!.blocks as number, ...(sweep ? { sweep } : {}) };
        }),
      );
      const sum = (k: "sessions" | "points" | "blocks" | "bytes") => machines.reduce((n, m) => n + m[k], 0);
      const last = machines.flatMap((m) => (m.sweep ? [m.sweep] : [])).sort((a, b) => b.at - a.at)[0];
      return { sessions: sum("sessions"), points: sum("points"), blocks: sum("blocks"), bytes: sum("bytes"), ...(last ? { sweep: last } : {}), machines: machines.filter((m) => m.sessions || m.points) };
    }),

    handle(pointsGet, async (i, ctx) => {
      const { machine, row } = await findBy(ctx, i);
      const sid = row.sid;
      if (i.move) {
        // перенос забирает сессию у её машины: это решает владелец той машины или админ. Машина называет человека, который начал перенос
        const person = personOf(i.by ?? "") ?? ctx.who.person;
        const [machines, admins] = await Promise.all([ctx.platform.machines(ctx.fleet), ctx.platform.admins(ctx.fleet)]);
        const owner = machines.find((m) => m.name === machine)?.owner;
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
      return { session: { ...session(row, machine), ...(spec ? { spec: JSON.parse(spec.spec) } : {}), ...(place ? { talk: place.talk } : {}) }, point: { ...point(p), ...(base ? { base: base.base } : {}), ...place }, files };
    }),

    handle(pointsDelete, async (i, ctx) => {
      if (!i.sid === !i.serial || (i.serial && (i.point || i.expect))) throw new Refusal("bad_input", "что удалить, называет одно из двух: sid — запись архива, с ней point и expect; serial — все записи сессии");
      const hits = i.sid ? [await find(ctx, i.sid)] : await bySerial(ctx, i.serial!);
      // хозяин сессии архива — владелец её машины
      const machines = await ctx.platform.machines(ctx.fleet);
      for (const { machine } of hits) {
        const owner = machines.find((m) => m.name === machine)?.owner;
        if (!ctx.who.admin && ctx.who.person !== owner) throw new Refusal("not_owner", `хозяин сессии — ${owner ?? "владелец машины " + machine}`);
      }
      for (const { machine, row: { sid } } of hits) {
        if (i.expect !== undefined) {
          const head = await pointOf(ctx.env, ctx.fleet, machine, sid);
          if (head.point !== i.expect) throw new Refusal("changed", `в архиве уже точка ${head.point}, а не ${i.expect}`);
        }
        if (i.point) await pointOf(ctx.env, ctx.fleet, machine, sid, i.point);
        const blocks = await drop(ctx.env, ctx.fleet, machine, sid, i.point ? [i.point] : "all");
        ctx.log.info("архив: удалено", { machine, sid, point: i.point, blocks });
      }
      if (hits.length) await changed(ctx, NAME);
      return {};
    }),
  ],
};

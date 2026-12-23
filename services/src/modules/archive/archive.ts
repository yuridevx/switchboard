// Архив сессий: последняя точка каждой памяти харнеса. Точка — место в разговоре флота, память харнеса и строки сессии у Host: файлы блоками в R2
// под именем хэша содержимого, в папке этой записи; запись — строка на память в записях машины. Разговор точка не хранит: его отдаёт история флота.
import { ArchSession, canReach, isMemory, isUp, machineOf, READ_MS, Refusal, personOf, pointsPut, pointsList, pointsStats, pointsGet, pointsDelete, within } from "@sb/protocol";
import { type Ctx, type Env, type Module, changed, handle } from "../../env.ts";
import { link, uploadLinks } from "../../r2.ts";
import { type Op, records } from "../../records.ts";

const NAME = "archive";
const SCHEMA = [
  // dir — папка блоков записи, по имени точки, с которой запись завели: у записи, удалённой и сохранённой заново, она другая. files — раскладка точки.
  // gone — блоки папки не из этой точки: выпавшие — до следующей записи их ещё качает взявший прежние ссылки — и те, что просили загрузить, а точку не
  // записали. Их стирает следующая запись. Точка '' — запись заведена, а её первая точка ещё грузится: читатели такой не видят
  `CREATE TABLE IF NOT EXISTS memory (sid TEXT PRIMARY KEY, point TEXT NOT NULL, at INTEGER NOT NULL, callsign TEXT NOT NULL, serial TEXT NOT NULL, cwd TEXT, project TEXT,
    talk TEXT, seq INTEGER, spec TEXT, bytes INTEGER NOT NULL, dir TEXT NOT NULL, files TEXT NOT NULL, gone TEXT NOT NULL) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS memory_at ON memory (at)",
  "CREATE INDEX IF NOT EXISTS memory_talk ON memory (talk)",
  "CREATE INDEX IF NOT EXISTS memory_serial ON memory (serial)",
];
const db = (env: Env, fleet: string, machine: string) => records(env, fleet, NAME, SCHEMA, machine);

const HASH = /^[0-9a-f]{64}$/;
/** Столько ключей R2 удаляется одним вызовом. */
const DELETE_AT_ONCE = 1000;

/** Блок лежит сжатым: это видно по имени, а не угадывается по содержимому. */
const blockKey = (dir: string, hash: string) => `${dir}/${hash}.gz`;
async function erase(env: Env, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += DELETE_AT_ONCE) await env.FILES.delete(keys.slice(i, i + DELETE_AT_ONCE));
}
/** Стереть папку записи целиком — вместе с тем, что загрузили и не записали. */
async function eraseDir(env: Env, dir: string): Promise<void> {
  for (let more = true; more; ) {
    const page = await env.FILES.list({ prefix: `${dir}/` });
    await erase(env, page.objects.map((o) => o.key));
    more = page.truncated;
  }
}

type FileIn = { path: string; blocks: string[]; size: number };
/** Строка записи без раскладки: у большой памяти она сотни КБ и читается только у одной записи. */
type Row = { sid: string; point: string; at: number; callsign: string; serial: string; cwd: string | null; project: string | null; talk: string | null; seq: number | null; spec: string | null; bytes: number; dir: string };
type Whole = Row & { files: string; gone: string };
const ROW = "sid, point, at, callsign, serial, cwd, project, talk, seq, spec, bytes, dir";
type Found = { machine: string; row: Row };
/** Записи, у которых точка есть. */
const SAVED = "point <> ''";
const blocksOf = (files: string) => new Set((JSON.parse(files) as FileIn[]).flatMap((f) => f.blocks));

/** Строка каталога: провайдер и модель — из документа сессии, с ними окно подъёма открывается уже заполненным. */
function shown({ machine, row: { at, dir: _dir, spec, ...row } }: Found, mark?: Marks): ArchSession {
  const doc = spec ? (JSON.parse(spec) as ArchSession["spec"]) : undefined;
  return ArchSession.parse({
    ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)), machine, last: at, ...(doc?.key && doc.model ? { key: doc.key, model: doc.model } : {}),
    ...(mark?.live.has(row.serial) ? { live: true } : {}), ...(mark?.owner[machine] ? { owner: mark.owner[machine] } : {}),
  });
}

/** Машины, по которым идёт запрос: названная (если до неё достаёт) или все свои. */
function machinesOf(ctx: Ctx, machine?: string): string[] {
  if (!machine) return ctx.who.machines;
  if (!canReach(ctx.who, machine)) throw new Refusal("forbidden", `до машины ${machine} вы не достаёте`);
  return [machine];
}

/** Чем запись назвали: номером памяти, разговором флота, постоянным номером сессии или позывным. */
const NAMED = { sid: "сессии", talk: "разговора", serial: "сессии с номером", session: "сессии" } as const;
type Name = Partial<Record<keyof typeof NAMED, string>>;
/** Записи с этим именем на машинах, до которых человек достаёт, новые первыми. Молчит архив одной — отказ с её именем: какая держит ответ, больше узнать неоткуда. По разговору и номеру их бывает несколько: очистка и смена харнеса
 *  начинают новую память. */
async function named(ctx: Ctx, i: Name, which = SAVED): Promise<Found[]> {
  const by = (Object.keys(NAMED) as (keyof typeof NAMED)[]).find((k) => i[k]);
  if (!by) throw new Refusal("bad_input", "запись архива называют sid, talk или session");
  // позывной называет машину: его строки — только в её архиве, и чужой молчащий тут не помеха
  const home = by === "session" ? machineOf(i.session!) : undefined, machines = home === undefined ? ctx.who.machines : ctx.who.machines.filter((m) => m === home);
  const got = await Promise.all(machines.map(async (machine) => (await within(db(ctx.env, ctx.fleet, machine).all<Row>(`SELECT ${ROW} FROM memory WHERE ${by === "session" ? "callsign" : by} = ? AND ${which}`, i[by]!), READ_MS, `архив машины ${machine} не ответил за ${READ_MS / 1000} с`)).map((row) => ({ machine, row }))));
  return got.flat().sort((a, b) => b.row.at - a.row.at);
}
/** Последняя из них; нет ни одной — отказ с именем. */
async function find(ctx: Ctx, i: Name): Promise<Found> {
  const [hit] = await named(ctx, i);
  if (hit) return hit;
  const [by, arg] = Object.entries(i).find(([, v]) => v)!;
  throw new Refusal("not_found", `${NAMED[by as keyof typeof NAMED]} ${arg} в архиве нет`);
}

type Marks = { live: Set<string>; owner: Record<string, string> };
/** Постоянные номера сессий, которые сейчас есть на машинах и не остановлены, и владельцы машин — пометки каталога. */
async function marks(ctx: Ctx): Promise<Marks> {
  const [sessions, owner] = await Promise.all([ctx.platform.sessions(ctx.fleet), ctx.platform.owners(ctx.fleet)]);
  return { live: new Set(sessions.flatMap((s) => (isUp(s.state) && s.serial ? [s.serial] : []))), owner };
}

export const archive: Module = {
  name: NAME,
  handlers: [
    /** Точку пишет одна машина, и точки одной памяти она шлёт по очереди. Первый шаг называет блоки, которых ещё нет; второй заменяет запись. */
    handle(pointsPut, async (i, ctx) => {
      const machine = machineOf(ctx.who.addr)!, d = db(ctx.env, ctx.fleet, machine);
      const hashes = [...new Set(i.files.flatMap((f) => f.blocks))], bad = hashes.find((h) => !HASH.test(h));
      if (bad) throw new Refusal("bad_input", `блок ${bad} — не хэш SHA-256`);
      const was = await d.first<Whole>("SELECT * FROM memory WHERE sid = ?", i.sid), had = was ? blocksOf(was.files) : new Set<string>();
      if (was && was.point >= i.point) throw new Refusal("out_of_order", `точка ${i.point} не позже записанной ${was.point}`);
      // файлов памяти на диске машины не нашлось, а запись их хранит: точка одна, и пустая стёрла бы память насовсем
      if (was && (JSON.parse(was.files) as FileIn[]).some(isMemory) && !i.files.some(isMemory)) throw new Refusal("memory_broken", `в точке ${i.point} нет ни одного файла памяти, а в записанной ${was.point} они есть: прежняя остаётся`);
      const dir = was?.dir ?? `memory/${ctx.fleet}/${machine}/${i.sid}/${i.point}`;
      const upload = await uploadLinks(ctx.env, hashes.filter((h) => !had.has(h)), (h) => blockKey(dir, h)), need = Object.keys(upload).length;
      if (need && i.commit) throw new Refusal("blocks_missing", `не загружено блоков: ${need}`);
      const waste = was ? (JSON.parse(was.gone) as string[]) : [];
      const row: Whole = {
        sid: i.sid, point: i.point, at: Date.now(), callsign: i.callsign, serial: i.serial, cwd: i.cwd ?? null, project: i.project ?? null, talk: i.talk ?? null, seq: i.seq ?? null,
        spec: i.spec ? JSON.stringify(i.spec) : null, bytes: i.files.reduce((n, f) => n + f.size, 0), dir, files: JSON.stringify(i.files), gone: JSON.stringify([...had].filter((h) => !hashes.includes(h))),
      };
      const write = async (next: Whole) => {
        const put: Op = [`INSERT OR REPLACE INTO memory (${Object.keys(next).join(", ")}) VALUES (${Object.keys(next).map(() => "?").join(", ")})`, ...Object.values(next)];
        // пока шла запись, её удалили: блоки уйдут вместе с прежней папкой — следующая попытка начнёт с новой
        const r = await d.batchUnless(["SELECT 1 AS other WHERE (SELECT point FROM memory WHERE sid = ?) IS NOT ?", i.sid, was?.point ?? null], [put]);
        if ("stopped" in r) throw new Refusal("changed", `запись ${i.sid} сменилась, пока точка писалась: сохраните её снова`);
      };
      if (need) {
        // что просим загрузить, записано раньше ссылок: сорвалась точка — следующая найдёт её папку и сотрёт лишнее
        await write({ ...(was ?? { ...row, point: "", bytes: 0, files: "[]" }), gone: JSON.stringify([...new Set([...waste, ...Object.keys(upload)])]) });
        return { upload, done: false };
      }
      // лишнее уходит раньше записи: хранилище отказало — точки нет, машина пришлёт её снова. Блок, который в точке есть, остаётся
      await erase(ctx.env, waste.filter((h) => !hashes.includes(h)).map((h) => blockKey(dir, h)));
      await write(row);
      await changed(ctx, NAME);
      return { upload: {}, done: true };
    }),

    /** Каталог: названные записи либо все на машинах, до которых человек достаёт, новые первыми. У разговора без архива записи нет — пустой ответ. */
    handle(pointsList, async (i, ctx) => {
      const mark = await marks(ctx);
      if (i.sid || i.talk || i.serial) {
        const here = (await named(ctx, i)).filter((h) => !i.machine || h.machine === i.machine);
        if (i.sid && !here.length) throw new Refusal("not_found", `сессии ${i.sid} в архиве${i.machine ? ` машины ${i.machine}` : ""} нет`);
        return { sessions: here.map((h) => shown(h, mark)), cut: false };
      }
      const limit = Math.min(i.limit ?? 50, 200), before = i.before ?? Number.MAX_SAFE_INTEGER;
      const per = await Promise.all(machinesOf(ctx, i.machine).map(async (machine) => (await db(ctx.env, ctx.fleet, machine).all<Row>(`SELECT ${ROW} FROM memory WHERE at < ? AND at >= ? AND ${SAVED} ORDER BY at DESC LIMIT ?`, before, i.since ?? 0, limit + 1)).map((row) => ({ machine, row }))));
      const all = per.flat().sort((a, b) => b.row.at - a.row.at);
      return { sessions: all.slice(0, limit).map((h) => shown(h, mark)), cut: all.length > limit };
    }),

    /** Обзор архива: по объекту записей каждой машины, до которой человек достаёт. */
    handle(pointsStats, async (i, ctx) => {
      const machines = await Promise.all(machinesOf(ctx, i.machine).map(async (machine) => ({ machine, ...(await db(ctx.env, ctx.fleet, machine).first<{ sessions: number; bytes: number }>(`SELECT count(*) AS sessions, coalesce(sum(bytes), 0) AS bytes FROM memory WHERE ${SAVED}`))! })));
      const sum = (k: "sessions" | "bytes") => machines.reduce((n, m) => n + m[k], 0);
      return { sessions: sum("sessions"), bytes: sum("bytes"), machines: machines.filter((m) => m.sessions) };
    }),

    handle(pointsGet, async (i, ctx) => {
      const hit = await find(ctx, i), { machine, row } = hit;
      let gone = false;
      if (i.move) {
        // перенос забирает сессию у её машины: это решает владелец той машины или админ. Машина называет человека, который начал перенос
        const person = personOf(i.by ?? "") ?? ctx.who.person;
        const [owners, admins, machines] = await Promise.all([ctx.platform.owners(ctx.fleet), ctx.platform.admins(ctx.fleet), ctx.platform.machines(ctx.fleet)]);
        const owner = owners[machine];
        gone = !machines.some((m) => m.name === machine);
        if (person !== owner && !admins.includes(person)) throw new Refusal("not_owner", `хозяин сессии — ${owner ?? "владелец машины " + machine}`);
      }
      const { files } = (await db(ctx.env, ctx.fleet, machine).first<{ files: string }>("SELECT files FROM memory WHERE sid = ?", row.sid))!;
      return {
        session: { ...shown(hit), ...(row.spec ? { spec: JSON.parse(row.spec) } : {}) },
        files: await Promise.all((JSON.parse(files) as FileIn[]).map(async (f) => ({ path: f.path, size: f.size, blocks: await Promise.all(f.blocks.map(async (hash) => ({ hash, url: await link(ctx.env, "GET", blockKey(row.dir, hash)) }))) }))),
        ...(gone ? { gone } : {}),
      };
    }),

    /** Удалить запись: сперва строку, потом её папку — сбой хранилища оставит лишние блоки, а не битую точку. */
    handle(pointsDelete, async (i, ctx) => {
      if (!i.sid === !i.serial || (i.serial && i.expect)) throw new Refusal("bad_input", "что удалить, называет одно из двух: sid — запись архива, с ней expect; serial — все записи сессии");
      const hits = i.sid ? [await find(ctx, { sid: i.sid })] : await named(ctx, { serial: i.serial }, "1");
      const owners = await ctx.platform.owners(ctx.fleet);
      for (const { machine } of hits) if (!ctx.who.admin && ctx.who.person !== owners[machine]) throw new Refusal("not_owner", `хозяин сессии — ${owners[machine] ?? "владелец машины " + machine}`);
      for (const { machine, row: { sid } } of hits) {
        const [was] = await db(ctx.env, ctx.fleet, machine).all<{ dir: string }>("DELETE FROM memory WHERE sid = ?1 AND (?2 IS NULL OR point = ?2) RETURNING dir", sid, i.expect ?? null);
        if (!was) throw new Refusal("changed", `в архиве уже другая точка сессии ${sid}, а не ${i.expect}`);
        await eraseDir(ctx.env, was.dir);
        ctx.log.info("архив: удалено", { machine, sid });
      }
      if (hits.length) await changed(ctx, NAME);
      return {};
    }),
  ],
};

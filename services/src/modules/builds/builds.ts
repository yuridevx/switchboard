// Выпуски: сборки по номеру и строка флота — какая сборка стоит и какие машины закреплены на другой. Сам ничего не собирает: собирает CI.
// Сборка называет файл каждой части машины по отпечатку кода и программы, на которых часть работает; файлы частей и программ лежат в R2
// по отпечатку содержимого — что уже лежит, второй раз не грузится.
import { Refusal, buildsLink, buildsList, buildsUpload, buildsDeploy, buildsKeeper, buildsPlan, dueOf, lateHost, type MachineRow, partOf, type BuildFile, type BuildProgram, type Plan } from "@sb/protocol";
import { type Ctx, type Env, type Module, changed, handle } from "../../env.ts";
import { link, uploadLinks } from "../../r2.ts";
import { type Op, records } from "../../records.ts";
import { record } from "../ledger/contract.ts";

const NAME = "builds";
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS fleet (one INTEGER PRIMARY KEY CHECK (one = 1), stable INTEGER, pins TEXT NOT NULL)",
  "INSERT OR IGNORE INTO fleet (one, stable, pins) VALUES (1, NULL, '{}')",
  // files — файлы частей сборки: отпечаток кода, сборка, где файл собран, и программы части
  "CREATE TABLE IF NOT EXISTS builds (build INTEGER PRIMARY KEY, at INTEGER, sha TEXT, files TEXT NOT NULL)",
  // отпечаток кода сборки: сверка «в дереве то же, что загружено»
  "CREATE TABLE IF NOT EXISTS digests (build INTEGER PRIMARY KEY, digest TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS programs (name TEXT NOT NULL, version TEXT NOT NULL, os TEXT NOT NULL, arch TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (name, version, os, arch))",
  // ревизия назначения: растёт при каждом builds.deploy, Keeper называет исполненную
  "CREATE TABLE IF NOT EXISTS rev (one INTEGER PRIMARY KEY CHECK (one = 1), rev INTEGER NOT NULL)",
  "INSERT OR IGNORE INTO rev (one, rev) VALUES (1, 0)",
];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

type Stored = { build: number; at: number; sha: string | null; files: string };
const PROGRAMS = "SELECT name, version, os, arch, sha256, size FROM programs";
type FleetRow = { stable: number | null; pins: string };

/** Ключ файла части и программы: по отпечатку содержимого. */
const contentKey = (fleet: string, sha256: string) => `builds/${fleet}/sha256/${sha256}`;
/** Имя файла Keeper по ОС и процессору. Процессор не назван — тот, под который Keeper этой системы собирается: macOS — только Apple Silicon. */
export const keeperFile = (os: string, arch = os === "darwin" ? "arm64" : "amd64") => `keeper-${os}-${arch}${os === "windows" ? ".exe" : ""}`;
const filesOf = (b: Stored) => JSON.parse(b.files) as BuildFile[];
/** Ссылка на скачивание файла по отпечатку содержимого. */
const getLink = (ctx: Pick<Ctx, "env" | "fleet">, sha256: string) => link(ctx.env, "GET", contentKey(ctx.fleet, sha256));

/** Строки машин со словами о тех, кто на связи, но стоит не на назначенной сборке. */
export async function withLate(env: Env, fleet: string, machines: MachineRow[]): Promise<MachineRow[]> {
  const d = db(env, fleet), row = (await d.first<FleetRow>("SELECT stable, pins FROM fleet WHERE one = 1"))!, at = { stable: row.stable, pins: JSON.parse(row.pins) as Record<string, number> };
  const due = [...new Set(machines.map((m) => dueOf(at, m.name)))];
  const builds = (await d.all<Stored>("SELECT * FROM builds WHERE build IN (SELECT value FROM json_each(?))", JSON.stringify(due))).map((b) => ({ build: b.build, parts: filesOf(b) }));
  return machines.map((m) => { const late = lateHost(m, { ...at, builds }); return late ? { ...m, late } : m; });
}

/** Файл Keeper стоящей сборки со ссылкой на скачивание. */
export async function keeperLink(c: Pick<Ctx, "env" | "fleet">, os: string, arch?: string): Promise<{ build: number; file: string; url: string; sha256: string }> {
  const d = db(c.env, c.fleet), row = (await d.first<FleetRow>("SELECT stable, pins FROM fleet WHERE one = 1"))!;
  if (row.stable == null) throw new Refusal("not_found", "флоту не назначена сборка");
  const b = await d.first<Stored>("SELECT * FROM builds WHERE build = ?", row.stable);
  const name = keeperFile(os, arch);
  const f = (b ? filesOf(b) : []).find((x) => x.name === name);
  if (!f) throw new Refusal("not_found", `в сборке ${row.stable} нет файла ${name}`);
  // номер — сборки, в которой файл собран: его называет сам файл Keeper
  return { build: f.build, file: name, url: await getLink(c, f.sha256), sha256: f.sha256 };
}

export const builds: Module = {
  name: NAME,
  handlers: [
    handle(buildsList, async (i, ctx) => {
      const [[fleet, rows, sums, programs], machines] = await Promise.all([
        db(ctx.env, ctx.fleet).batch([["SELECT stable, pins FROM fleet WHERE one = 1"], ["SELECT * FROM builds ORDER BY build DESC LIMIT 100"], ["SELECT build, digest FROM digests"], [PROGRAMS]]),
        ctx.platform.machines(ctx.fleet),
      ]);
      const row = fleet![0] as unknown as FleetRow;
      const digest = new Map((sums as unknown as { build: number; digest: string }[]).map((d) => [d.build, d.digest]));
      // закрепление — только за машиной флота: строка ушедшей машины не показывается
      const names = new Set(machines.map((m) => m.name));
      return {
        stable: row.stable,
        pins: Object.fromEntries(Object.entries(JSON.parse(row.pins) as Record<string, number>).filter(([m]) => names.has(m))),
        builds: (rows as unknown as Stored[]).map((b) => ({ build: b.build, at: b.at, ...(b.sha ? { commit: b.sha } : {}), ...(i.full ? { ...(digest.has(b.build) ? { digest: digest.get(b.build)! } : {}), parts: filesOf(b) } : {}) })),
        ...(i.full ? { programs: programs as unknown as BuildProgram[] } : {}),
      };
    }),

    handle(buildsUpload, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet);
      const write = (): Op[] => [
        ["INSERT OR REPLACE INTO builds (build, at, sha, files) VALUES (?, ?, ?, ?)", i.build, Date.now(), i.commit ?? null, JSON.stringify(i.files)],
        i.digest ? ["INSERT OR REPLACE INTO digests (build, digest) VALUES (?, ?)", i.build, i.digest] : ["DELETE FROM digests WHERE build = ?", i.build],
        ...(i.programs ?? []).map((p): Op => ["INSERT OR REPLACE INTO programs (name, version, os, arch, sha256, size) VALUES (?, ?, ?, ?, ?, ?)", p.name, p.version, p.os, p.arch, p.sha256, p.size]),
      ];
      // сборка записана, только когда её файлы лежат: части и программы, которые им нужны, — новые и те, что каталог уже знает.
      // Чего-то нет — в ответе ссылки на загрузку, записи нет: оборванная загрузка не оставляет в каталоге сборку без файлов
      const given = i.programs ?? [];
      const needs = i.files.flatMap((f) => f.needs ?? []);
      const known = (await d.all<BuildProgram>(PROGRAMS)).filter((k) => needs.some((n) => n.name === k.name && n.version === k.version) && !given.some((g) => g.name === k.name && g.version === k.version && g.os === k.os && g.arch === k.arch));
      const content = [...new Set([...i.files, ...given, ...known].map((f) => f.sha256))];
      const links = await uploadLinks(ctx.env, content, (sha) => contentKey(ctx.fleet, sha));
      if (!Object.keys(links).length) {
        await d.batch(write());
        await changed(ctx, NAME);
      }
      return { links };
    }),

    handle(buildsDeploy, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet);
      if (i.build !== null && !(await d.first("SELECT 1 FROM builds WHERE build = ?", i.build))) throw new Refusal("not_found", `сборки ${i.build} нет`);
      const next: Op = ["UPDATE rev SET rev = rev + 1 WHERE one = 1 RETURNING rev"];
      let rows;
      if (i.machine) {
        // закрепление — только за машиной флота; снять можно и за ушедшей
        if (i.build !== null && !(await ctx.platform.machines(ctx.fleet)).some((m) => m.name === i.machine)) throw new Refusal("not_found", `машины ${i.machine} нет во флоте`);
        rows = await d.batch([["UPDATE fleet SET pins = json_patch(pins, ?) WHERE one = 1", JSON.stringify({ [i.machine]: i.build })], next]);
      } else {
        if (i.build === null) throw new Refusal("bad_input", "флоту нужна сборка: build — номер");
        rows = await d.batch([["UPDATE fleet SET stable = ? WHERE one = 1", i.build], next]);
      }
      const rev = (rows[1]![0] as unknown as { rev: number }).rev;
      const told = await ctx.platform.broadcast(ctx.fleet, { type: "plan.changed", trace: ctx.trace }, ["keeper"]);
      await changed(ctx, NAME);
      await record(ctx.env, ctx.fleet, { what: "builds.deploy", who: ctx.who.addr, machine: i.machine, text: i.build === null ? "закрепление снято" : `сборка ${i.build}`, data: { build: i.build, told, rev }, trace: ctx.trace });
      return { told, rev };
    }),

    handle(buildsKeeper, (i, ctx) => keeperLink(ctx, i.os, i.arch)),

    handle(buildsPlan, async (i, ctx) => {
      const machine = ctx.who.addr.slice(1);
      const d = db(ctx.env, ctx.fleet);
      const [fleet, revs] = await d.batch([["SELECT stable, pins FROM fleet WHERE one = 1"], ["SELECT rev FROM rev WHERE one = 1"]]);
      const row = fleet![0] as unknown as FleetRow;
      const build = (JSON.parse(row.pins) as Record<string, number>)[machine] ?? row.stable;
      if (build == null) return null;
      // вид машины — у объекта флота: спрашивается при каждом вопросе о плане, своей копии каталог не держит
      const scripts = (await ctx.platform.machines(ctx.fleet)).find((m) => m.name === machine)?.kind === "scripts";
      const b = await d.first<Stored>("SELECT * FROM builds WHERE build = ?", build);
      if (!b) throw new Refusal("not_found", `сборки ${build} нет в каталоге`);
      const files = filesOf(b);
      const name = keeperFile(i.os, i.arch), keeper = files.find((f) => f.name === name);
      if (!keeper) throw new Refusal("not_found", `в сборке ${b.build} нет файла ${name}`);
      const arch = i.arch ?? "amd64";
      const known = await d.all<BuildProgram>(PROGRAMS + " WHERE os = ? AND arch = ?", i.os, arch);
      // части плана — всё, что собрал сборщик: Keeper этой системы и каждый архив части; списка имён частей здесь нет
      // машина для скриптов: в плане один Keeper — Host, прокси и их программы на неё не идут
      const led = scripts ? [] : files.filter((f) => f.name.endsWith(".tgz") && partOf(f));
      // часть вне плана Keeper останавливает: сборка, где Host частью не назван (нет архива или его программ), сняла бы Host с машины
      if (!scripts && !led.some((f) => partOf(f) === "host")) throw new Refusal("not_found", `в сборке ${b.build} Host не назван частью: плана по ней нет`);
      const needs = [...new Map(led.flatMap((f) => f.needs ?? []).map((n) => [n.name + " " + n.version, n])).values()];
      const programs = needs.map((n) => {
        const p = known.find((x) => x.name === n.name && x.version === n.version);
        if (!p) throw new Refusal("not_found", `программы ${n.name} ${n.version} под ${i.os} ${arch} нет в каталоге`);
        return { name: p.name, version: p.version, file: `${p.name}-${p.version}-${p.os}-${p.arch}.tgz`, sha256: p.sha256, size: p.size };
      });
      const part = (f: BuildFile) => ({ name: partOf(f) as Plan["parts"][number]["name"], print: f.print, build: f.build, file: f.name, sha256: f.sha256, size: f.size, needs: f.needs ?? [] });
      return { build: b.build, rev: (revs![0] as unknown as { rev: number }).rev, parts: [keeper, ...led].map(part), programs };
    }),

    handle(buildsLink, async (i, ctx) => {
      if (!(await ctx.env.FILES.head(contentKey(ctx.fleet, i.sha256)))) throw new Refusal("not_found", `файла с отпечатком ${i.sha256} нет в хранилище флота`);
      return { url: await getLink(ctx, i.sha256) };
    }),
  ],
};

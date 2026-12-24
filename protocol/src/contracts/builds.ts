// Выпуски (builds): файл и сборка каталога, план машины, программы.
import { Name, request, z } from "../define.ts";
import { type KeeperState, Plan, ProgramName } from "../wire.ts";
import { MACHINE_PART_WORD } from "../words.ts";
import type { MachineRow } from "./fleet.ts";
import { Hash } from "./session.ts";

/** Файл сборки — файл части машины: print — отпечаток кода части, build — сборка, в которой файл собран:
 *  отпечаток не изменился — новая сборка называет прежний файл и прежний номер; needs — программы, на которых часть работает.
 *  Имя говорит, чей файл: <часть>.tgz — архив части, которую Keeper ведёт процессом, keeper-<ос>-<процессор>[.exe] — часть keeper под
 *  свою систему. */
export const BuildFile = z.object({ name: z.string(), sha256: Hash, size: z.number(), print: z.string(), build: z.number(), needs: z.array(z.object({ name: ProgramName, version: z.string() })).optional() });
export type BuildFile = z.infer<typeof BuildFile>;
/** Часть машины, чей это файл сборки: keeper-… — keeper; архив <часть>.tgz, который называет свои программы, — эта часть. Архив без
 *  программ запустить не на чем — частью плана он не называется (посредник сборок до того, как каталог стал класть его в план). */
export const partOf = (f: Pick<BuildFile, "name" | "needs">): string | undefined =>
  f.name.startsWith("keeper-") ? "keeper" : f.name.endsWith(".tgz") && f.needs ? f.name.slice(0, -".tgz".length) : undefined;
/** Части назначенной сборки: имя части → отпечаток кода и сборка, где собран её файл. rev — ревизия назначения: её знает только тот, кто назначал. */
export type Assigned = { rev?: number; [part: string]: Pick<BuildFile, "print" | "build"> | number | undefined };
/** Части сборки каталога; файл Keeper у каждой системы свой, отпечаток кода у них один. */
export const buildParts = (files: BuildFile[]): Record<string, Pick<BuildFile, "print" | "build">> =>
  Object.fromEntries(files.flatMap((f) => { const part = partOf(f); return part ? [[part, { print: f.print, build: f.build }]] : []; }));
/** Имена частей назначения: всё, что оно называет, кроме ревизии. */
export const assignedParts = (want: Assigned): string[] => Object.keys(want).filter((name) => name !== "rev");
/** Часть машины в ответе её службы keeper.state. */
export const partIn = (state: Pick<KeeperState, "parts"> | null | undefined, name: string) => state?.parts.find((p) => p.name === name);
/** Чего машине не хватает до назначенной сборки, словами: пусто — встала. Правило одно: его зовут выкладка и страница.
 *  Встала — служба машины (Keeper) исполнила эту или более позднюю ревизию, отпечатки её частей — те, что в сборке, каждая часть, которую
 *  она ведёт процессом, готова, а Host вышел на связь со сборкой своей части. Номера сборок не сверяются: часть, чей код не менялся,
 *  сборка называет прежним файлом с прежним номером. state — ответ keeper.state, null — служба не ответила; row — строка машины в картине. */
export function behind(state: Omit<KeeperState, "host"> | null, row: Pick<MachineRow, "online" | "build" | "kind"> | undefined, want: Assigned): string {
  if (!state) return "служба машины не отвечает";
  const part = (name: string) => partIn(state, name), print = (name: string) => (want[name] as BuildFile | undefined)?.print;
  // ревизия одна на флот и растёт с каждым назначением, чужим тоже (закрепили другую машину): исполнена эта или более поздняя
  const why = state.parts.find((p) => p.why)?.why;
  if (want.rev !== undefined && !((state.rev ?? -1) >= want.rev)) return `ревизия ${want.rev} не исполнена (названа ${state.rev ?? "никакая"})${why ? `: ${why}` : ""}`;
  if (part("keeper")?.print !== print("keeper")) return "файл Keeper не тот, что в сборке";
  // машина для скриптов: в её плане один Keeper — остальных частей сборки и Host на связи у неё не ждут
  if (row?.kind === "scripts") return "";
  for (const name of assignedParts(want).filter((n) => n !== "keeper")) {
    const p = part(name), word = MACHINE_PART_WORD[name as keyof typeof MACHINE_PART_WORD];
    if (p?.print !== print(name)) return `${word} — не та, что в сборке`;
    if (p!.state !== "ready") return `${word} ${p!.state}`;
  }
  const host = part("host");
  return row?.online && row.build === host?.build ? "" : `Host сборки ${host?.build} не на связи`;
}
/** Сборка, назначенная машине: своя, если закреплена, иначе — флота. */
export const dueOf = (c: { stable: number | null; pins: Record<string, number> } | undefined, machine: string): number | null => c?.pins[machine] ?? c?.stable ?? null;
/** Машина на связи, а её Host не той сборки, что ей назначена, — словами; встала, без связи или сверить нечем — undefined. Слова верны и пока
 *  машина ставит сборку, и когда плана не исполнила: что из двух, видно по времени. Файл части, чей код не менялся, сборка называет прежним номером:
 *  сверяется он, а не номер сборки. */
export function lateHost(m: Pick<MachineRow, "name" | "online" | "build" | "kind">, c: { stable: number | null; pins: Record<string, number>; builds: { build: number; parts: BuildFile[] }[] } | undefined): string | undefined {
  const due = dueOf(c, m.name), want = buildParts(c?.builds.find((b) => b.build === due)?.parts ?? []).host?.build;
  if (!m.online || m.kind === "scripts" || m.build === undefined || want === undefined || m.build === want) return undefined;
  return `на связи, но стоит сборка ${m.build}, назначена ${due}`;
}
/** Слово сбоя части в журнале флота: его пишет машина с причиной, по нему зовут админов и кончают ожидание выкладки. */
export const failWord = (part: string): string => part + ".failed";
/** Программа поставки под систему: архив tar.gz с одним файлом <имя>[.exe], лежит в хранилище флота по отпечатку содержимого. */
export const BuildProgram = z.object({ name: ProgramName, version: z.string(), os: z.enum(["windows", "linux"]), arch: z.string(), sha256: Hash, size: z.number() });
export type BuildProgram = z.infer<typeof BuildProgram>;
/** digest — отпечаток кода, из которого сборка собрана: по нему сверяют «в дереве то же, что загружено»; parts — файлы частей сборки. */
export const Build = z.object({ build: z.number(), at: z.number(), commit: z.string().optional(), digest: z.string().optional(), parts: z.array(BuildFile) });
export type Build = z.infer<typeof Build>;
export const buildsList = request("builds.list", {
  owner: "builds", target: "service", tool: "Сборки флота, новые первыми: какая стоит (stable) и какие машины закреплены на другой. full: true — с файлами частей. cut: true — старые сборки в ответ не вошли.", example: {}, reads: true, long: { list: "builds" },
  input: z.object({ full: z.literal(true).optional() }),
  // отпечаток и файлы сборок и programs — только с full; programs — версии программ, которые каталог уже знает: сборщик грузит только остальные
  output: z.object({ stable: z.number().nullable(), pins: z.record(z.string(), z.number()), builds: z.array(z.union([Build, Build.pick({ build: true, at: true, commit: true })])), programs: z.array(BuildProgram).optional() }),
});
/** Запись сборки и ссылки для загрузки её файлов (CI). Файл части и программа лежат по отпечатку содержимого: ссылка — под ключом sha256
 *  и только на то, чего в хранилище флота ещё нет — из файлов сборки, её программ и программ каталога, которые нужны её частям.
 *  Сборка записана, когда ссылок в ответе нет: чего-то не хватает — каталог её не знает; сборщик грузит недостающее и повторяет запрос. */
export const buildsUpload = request("builds.upload", {
  owner: "builds", target: "service", admin: true,
  input: z.object({ build: z.number(), commit: z.string().optional(), digest: z.string().optional(), files: z.array(BuildFile), programs: z.array(BuildProgram).optional() }),
  output: z.object({ links: z.record(z.string(), z.string()) }),
});
export const buildsDeploy = request("builds.deploy", {
  owner: "builds", target: "service", admin: true,
  tool: "Назначить сборку флоту (build) или закрепить машину на сборке (machine и build; build null — снять закрепление). Откат — та же команда с прежним номером. Ответ: told — машины, чья служба получила новый план, rev — ревизия назначения.", example: {"build":27},
  input: z.object({ build: z.number().nullable(), machine: Name.optional() }),
  // told — машины, чья служба (Keeper) на связи и получила весть о плане: только они встанут на сборку сами;
  // rev — ревизия этого назначения: Keeper называет её исполненной, когда встали все части плана
  output: z.object({ told: z.array(Name), rev: z.number() }),
});
/** План машины: спрашивает Keeper своим пропуском; форма — в договоре машины (wire.ts). parts не читает
 *  никто; Keeper шлёт его, пока рабочий флот может вернуться на службы, где поле обязательно, — уйдёт следующей выкладкой после этой
 *  (pmx6r0757-w1205). */
export const buildsPlan = request("builds.plan", {
  owner: "builds", target: "service", machineOnly: true,
  input: z.object({ os: z.enum(["windows", "linux", "darwin"]), arch: z.string().optional(), parts: z.literal(true).optional() }),
  output: Plan.nullable(),
});
/** Ссылка на файл плана — части или программы — по отпечатку содержимого: Keeper просит её в момент скачивания. Живёт час. */
export const buildsLink = request("builds.link", {
  owner: "builds", target: "service", machineOnly: true,
  input: z.object({ sha256: Hash }),
  output: z.object({ url: z.string() }),
});

/** Файл Keeper стоящей сборки для человека, который ставит машину: ссылка на час. Команду установки собирает страница. */
export const buildsKeeper = request("builds.keeper", {
  owner: "builds", target: "service",
  input: z.object({ os: z.enum(["windows", "linux", "darwin"]), arch: z.string().optional() }),
  output: z.object({ build: z.number(), file: z.string(), url: z.string(), sha256: z.string() }),
});

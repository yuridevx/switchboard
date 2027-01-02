// Определение проекта из git: файл в его папке, файлы, которые он называет, и сверка того, что у обеих моделей работы одно: машины, подключения, меры чисел,
// проверки, люди. Свои части определения модель сверяет сама.
import { CALL_MS, canReach, goalUnit, kindOf, type MeasureDef, type memorySend, type OutputOf, type Project, PROD_UNITS, Refusal, splitFolder, within, type WorkshopDef, type z } from "@sb/protocol";
import type { Ctx } from "../../env.ts";
import { ask } from "../../machine.ts";
import { projectFor } from "../../project.ts";
import type { Db } from "../../records.ts";
import { file, fleetRepos } from "../github/contract.ts";

/** Слово отказа: определение какой модели не принято. */
export type Bad = "bad_workshop" | "bad_yard";
/** Откуда определение: репозиторий, папка в нём (в корне — пустая) и коммит; waits — файлы, чью правку машина вызвавшей сессии в git не отправила. */
export type Home = { repo: string; folder: string; commit: string; waits: string[] };
/** Сколько применение ждёт отправки: оно само идёт в пределе одного запроса, и остаток — на чтение файлов, каталоги моделей и запись. */
const SEND_MS = CALL_MS / 2;
/** Определение правит сессия в своей копии памяти, а в git его отправляет её машина: правка уходит до чтения. Машина не ответила — не применено ничего. */
async function sent(ctx: Ctx, name: string, bad: Bad, how: string): Promise<string[]> {
  if (kindOf(ctx.who.addr) !== "session") return [];
  const no = (why: string) => new Refusal(bad, `машина не сказала, ушла ли в git твоя правка ${name}, — ${why}. Действует прежнее: повтори ${how}`);
  const r = await within(ask(ctx, ctx.fleet, ctx.trace, ".work", { type: "memory.send", to: ctx.who.addr }), SEND_MS, () => no(`ответа нет ${SEND_MS / 1000} с`));
  if (!r.ok) throw no(r.why);
  return (r.result as OutputOf<typeof memorySend>).waits;
}
/** Файл определения, чья правка до git не дошла: прежний текст вместо неё не применяют. */
function arrived(waits: string[], path: string, bad: Bad): void {
  if (waits.includes(path)) throw new Refusal(bad, `твоя правка ${path} в git не ушла, действует прежнее. Почему — в сообщении флота о записи памяти; не было его — машина не успела, повтори`);
}

/** Файл определения name из папки проекта: папку называет запись проекта у объекта флота, читается в момент применения. */
export async function source(ctx: Ctx, asked: string | undefined, name: string, bad: Bad, how: string): Promise<{ project: string; place: string; members: string[]; root: Project["root"]; home: Home; text: string }> {
  const { id: project, repo: place, members, root } = await projectFor(ctx, asked);
  if (!place) throw new Refusal("no_repo", `у проекта ${project} папка в git не названа: project_set {project, repo: "владелец/имя/папка"} — затем ${how} {project}`);
  // где лежит файл: репозиторий проекта — в корне; папка проекта в нём — в этой папке
  const folder = splitFolder(place), repo = folder?.repo ?? place;
  if (!(await fleetRepos(ctx.env, ctx.fleet)).includes(repo)) throw new Refusal(bad, `репозитория ${repo} нет в списке репозиториев флота (Настройки → GitHub)`);
  const path = folder ? `${folder.folder}/${name}` : name, waits = await sent(ctx, name, bad, how);
  arrived(waits, path, bad);
  const got = await file(ctx, repo, path);
  return { project, place, members, root, home: { repo, folder: folder?.folder ?? "", commit: got.commit, waits }, text: got.text };
}
/** Текст файла, который называет определение, — от его папки; at — место в определении: файла нет — определение не принято. */
export async function named(ctx: Ctx, from: Pick<Home, "repo" | "folder" | "waits">, at: string, name: string, bad: Bad): Promise<string> {
  const path = [from.folder, name].filter(Boolean).join("/");
  arrived(from.waits, path, bad);
  try {
    return (await file(ctx, from.repo, path)).text;
  } catch (e) {
    throw e instanceof Refusal && e.word === "no_file" ? new Refusal(bad, `${at}: в ${from.repo} нет файла ${path}`) : e;
  }
}
/** Текст непрерывного режима, если определение назвало его файл. */
export async function persisted(ctx: Ctx, def: { persist?: string }, home: Home, bad: Bad): Promise<string | undefined> {
  const text = def.persist === undefined ? undefined : await named(ctx, home, "persist", def.persist, bad);
  if (text?.trim() === "") throw new Refusal(bad, `persist: файл ${def.persist} пуст — режим остался бы без правил; свой текст не нужен — сними поле`);
  return text;
}

/** Определение по схеме: каждая ошибка — с путём к месту. */
export function parsed<T>(schema: z.ZodType<T>, text: string, name: string, bad: Bad): T {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Refusal(bad, `${name} — не JSON: ${e instanceof Error ? e.message : e}`);
  }
  const got = schema.safeParse(raw);
  if (!got.success) throw new Refusal(bad, got.error.issues.map((i) => `${i.path.join(".") || "файл"}: ${i.message}`).join("; "));
  return got.data;
}

/** Сохранённое определение: нет — null. Форма определения меняется вместе с кодом, а кодовых миграций нет: запись прежней формы — отказ word, проект переводят
 *  повторным применением how. */
export async function savedIn<T>(d: Db, schema: z.ZodType<T>, project: string, word: "old_workshop" | "old_yard", how: string): Promise<{ def: T; row: Saved } | null> {
  const row = await d.first<Saved>("SELECT repo, sha, at, json FROM def WHERE one = 1");
  if (!row) return null;
  const got = schema.safeParse(JSON.parse(row.json));
  if (got.success) return { def: got.data, row };
  const at = got.error.issues[0]!;
  throw new Refusal(word, `сохранённое определение проекта ${project} — прежней формы (${at.path.join(".") || "определение"}: ${at.message}): примените заново — ${how} {project}`);
}
export type Saved = { repo: string; sha: string; at: number; json: string };

/** Машины флота — достаёт ли до них пришедший — и участники проекта. */
export type Reach = { machines: Map<string, boolean>; members: string[] };
export const reachOf = async (ctx: Ctx, members: string[]): Promise<Reach> =>
  ({ machines: new Map((await within(ctx.platform.machines(ctx.fleet), CALL_MS, "платформа не назвала машины")).map((m) => [m.name, canReach(ctx.who, m.name)])), members });
/** Машина по картине флота: есть и пришедший до неё достаёт; нет — слова об этом. */
export function unreached(fleet: Reach, path: string, at: string): string[] {
  const m = at.slice(1);
  return !fleet.machines.has(m) ? [`${path}: машины ${m} нет во флоте`] : fleet.machines.get(m) ? [] : [`${path}: до машины ${m} вы не достаёте`];
}
/** Числа и подключения определения: что из него нужно книге метрик. measure, prod и hold бывают только у числа мастерской, each — у числа Верфи. */
export type Measured = Pick<WorkshopDef, "project" | "connections"> & { numbers: Record<string, MeasureDef & { measure?: string; prod?: true; hold?: string; each?: true; owner?: string; board?: string; tag?: string }> };

/** Ошибки частей определения, одинаковых у обеих моделей работы. */
export function common(def: Measured & Pick<WorkshopDef, "checks" | "call" | "map"> & { places: { path: string }[] }, project: string, fleet: Reach, /** готовые меры модели */ measures: Record<string, string> = {}): string[] {
  const errors: string[] = [];
  if (def.project !== project) errors.push(`project: в файле ${def.project}, применяется к ${project}`);
  if (def.map && !def.places.some((x) => x.path === def.map)) errors.push(`map: места ${def.map} нет в словаре places`);
  const prods = Object.entries(def.numbers).filter(([, x]) => x.prod);
  if (prods.length > 1) errors.push(`${prods.map(([name]) => `numbers.${name}.prod`).join(", ")}: число о часе прода у проекта одно`);
  for (const [name, x] of prods) if (!PROD_UNITS[goalUnit(x.goal)]) errors.push(`numbers.${name}.prod: единица цели — ${Object.keys(PROD_UNITS).join(" или ")}, а не «${goalUnit(x.goal)}»: значение — сколько ждёт прода самое старое слитое`);
  for (const [name, x] of Object.entries(def.numbers)) {
    const asks = x.query !== undefined || x.measure !== undefined;
    if ([x.check, x.query, x.measure].filter((m) => m !== undefined).length !== 1) errors.push(`numbers.${name}: у числа одна мера — query (файл запроса), measure (готовая мера) или check (команда на машине)`);
    if (x.measure !== undefined && !measures[x.measure]) errors.push(`numbers.${name}.measure: готовой меры ${x.measure} нет; есть: ${Object.keys(measures).join(", ")}`);
    if (x.params && !asks) errors.push(`numbers.${name}.params: параметры — у меры-запроса (query или measure)`);
    if (x.check) errors.push(...unreached(fleet, `numbers.${name}.check.at`, x.check.at));
    // запрос проекта идёт только по подключению проекта; готовую меру без подключения службы считают своим доступом к истории флота
    if (x.query !== undefined && x.from === undefined) errors.push(`numbers.${name}.from: запросу проекта (query) нужно подключение`);
    if (x.from !== undefined && !asks) errors.push(`numbers.${name}.from: подключение называют вместе с query или measure`);
    if (x.from !== undefined && !def.connections[x.from]) errors.push(`numbers.${name}.from: подключения ${x.from} нет в connections`);
  }
  for (const [name, x] of Object.entries(def.checks)) errors.push(...unreached(fleet, `checks.${name}.at`, x.at));
  for (const to of def.call ?? []) if (!fleet.members.includes(to)) errors.push(`call: ${to} — не участник проекта ${project}; участники: ${fleet.members.join(", ") || "участников нет"}`);
  return errors;
}

/** Слово соседа перед применением определения: файл проверен, запись ещё не сделана. Сосед заводит своё по новому определению; его отказ — определение не
 *  принято, действует прежнее. Ответ — сменилось ли то, что он читает из файлов рядом: в самом определении этого не видно. */
export type Applying = (ctx: Ctx, project: string, def: Measured, from: Home, bad: Bad) => Promise<boolean>;
const APPLYING: Applying[] = [];
export const onApply = (run: Applying): void => void APPLYING.push(run);
export async function applying(ctx: Ctx, project: string, def: Measured, home: Home, bad: Bad): Promise<boolean> { let news = false; for (const run of APPLYING) news = (await run(ctx, project, def, home, bad)) || news; return news; }

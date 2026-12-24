// Сейф: секреты проекта — токены, ключи, пароли, файлы входа. Значение кладёт человек со страницы, команда на машине из ввода или Host — ключ, пришедший
// сообщением; отдаёт его один запрос, secret.value, и только пропуску машины. Чтение описаний столбца со значением не называет: строка сейфа собирается
// без него. Чужому проекту — ни имени: «такого нет» одно и то же и у чужого, и у того, чего нет.
import { bySerial, type InputOf, kindOf, machineOf, newId, notice, Refusal, secretAsk, secretDeny, secretList, secretPut, secretRemove, type SecretRow, secretValue, utcWord } from "@sb/protocol";
import { type Ctx, type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { ask } from "../../machine.ts";
import { member, projectOf, projects, rootOf, sessionsOf } from "../../project.ts";
import { type Db, type Op, records } from "../../records.ts";
import { drop, on, set } from "../clock/contract.ts";

const NAME = "secrets", FROM = `.${NAME}`;
/** Вид правила часов: срок секрета близко. За сколько до срока говорить, мс; сколько последних запусков видно у секрета. */
const UNTIL = "secrets.until", AHEAD_MS = 7 * 86_400_000, USES = 5;

const SCHEMA = [
  // vals — значения по переменным, JSON; у ссылки (same_*) их нет — они у источника, как и put и until. ask и no — просьба и отказ человека, JSON строки сейфа
  `CREATE TABLE IF NOT EXISTS secrets (project TEXT NOT NULL, name TEXT NOT NULL, about TEXT NOT NULL, vars TEXT NOT NULL, page TEXT, vals TEXT, same_project TEXT, same_name TEXT,
    put_by TEXT, put_at INTEGER, ask TEXT, no TEXT, until INTEGER, PRIMARY KEY (project, name))`,
  "CREATE INDEX IF NOT EXISTS secrets_same ON secrets (same_project, same_name) WHERE same_project IS NOT NULL",
  "CREATE TABLE IF NOT EXISTS uses (project TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, run TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS uses_of ON uses (project, name, at)",
];
const db = (env: Env, fleet: string): Db => records(env, fleet, NAME, SCHEMA);
/** Секрет и его источник: у ссылки o — тот, на кого она ведёт, у своего o пуст. */
const FROM_SECRETS = "FROM secrets s LEFT JOIN secrets o ON o.project = s.same_project AND o.name = s.same_name";
const COLUMNS = `s.project, s.name, s.about, s.vars, s.page, s.same_project, s.same_name, coalesce(o.put_by, s.put_by) AS put_by, coalesce(o.put_at, s.put_at) AS put_at, s.ask, s.no,
  CASE WHEN o.name IS NULL THEN s.until ELSE o.until END AS until`;
type Stored = { project: string; name: string; about: string; vars: string; page: string | null; same_project: string | null; same_name: string | null; put_by: string | null; put_at: number | null; ask: string | null; no: string | null; until: number | null };
/** Просьба в записи: serial — постоянный номер просившей: её переименовали или перенесли — новость всё равно её. by — имя на час просьбы. */
type Ask = NonNullable<SecretRow["ask"]> & { serial?: string };
const askOf = (json: string): SecretRow["ask"] => { const { serial: _serial, ...ask } = JSON.parse(json) as Ask; return ask; };

const find = (d: Db, project: string, name: string): Promise<Stored | null> => d.first<Stored>(`SELECT ${COLUMNS} ${FROM_SECRETS} WHERE s.project = ? AND s.name = ?`, project, name);
const rowOf = (s: Stored, used: SecretRow["used"] = []): SecretRow => ({
  project: s.project, name: s.name, about: s.about, vars: JSON.parse(s.vars) as SecretRow["vars"], ...(s.page ? { where: s.page } : {}),
  ...(s.put_by ? { put: { by: s.put_by, at: s.put_at! } } : {}), ...(s.ask ? { ask: askOf(s.ask) } : {}), ...(s.no ? { no: JSON.parse(s.no) as SecretRow["no"] } : {}),
  ...(s.same_project ? { same: { project: s.same_project, name: s.same_name! } } : {}), ...(s.until === null ? {} : { until: s.until }), ...(used.length ? { used } : {}),
});
/** Положен человеком — значение, слова и адрес меняет и убирает только человек: по этому адресу он пойдёт за новым ключом, и чужой адрес стал бы приманкой.
 *  Ссылку ставит только он. */
const byHuman = (s: Stored): boolean => !!s.same_project || (!!s.put_by && kindOf(s.put_by) === "device");
const keysOf = (vars: object): string => Object.keys(vars).sort().join(", ");
/** Один ответ на чужое и на то, чего нет. */
const none = (...names: (string | undefined)[]) => new Refusal("not_found", `в сейфе проекта нет: ${names.map((n) => n ?? "секрет без имени").join(", ")}`);

/** Чей сейф: у сессии — её проекта по картине флота, а не со слов; у человека — названного; у машины — названного, чья сессия на ней стоит. Чужой —
 *  undefined. Строку картины пишет сама машина, поэтому у всех троих человек — у сессии и машины её владелец — ещё и участник проекта. */
async function safeOf(ctx: Ctx, named?: string): Promise<string | undefined> {
  const { addr } = ctx.who;
  if (kindOf(addr) === "session") {
    const own = await projectOf(ctx, ctx.fleet, addr);
    if (!own) throw new Refusal("no_project", `${addr} вне проекта: сейф есть только у проекта`);
    return named === undefined || named === own ? (await member(ctx, own)).id : undefined;
  }
  if (!named) throw new Refusal("no_project", "назовите проект: project — номер из people_list");
  if (kindOf(addr) === "device") return (await member(ctx, named)).id;
  return (await ctx.platform.sessions(ctx.fleet)).some((s) => s.spec.project === named && machineOf(s.callsign) === machineOf(addr)) ? (await member(ctx, named)).id : undefined;
}

/** Весть сессии — после ответа: не дошла — строка журнала, секрет виден ей в списке. */
const tell = async (w: Outside, fleet: string, trace: string, to: string, text: string): Promise<void> => {
  const r = await ask(w, fleet, trace, FROM, { type: notice.name, to, kind: "news", text });
  if (!r.ok) w.log.warn("весть о секрете не дошла", { module: NAME, fleet, to, why: r.why });
};
/** Просьба кончилась не по воле просившей — она узнаёт чем. */
const answer = (ctx: Ctx, json: string | null, text: (a: Ask) => string): void => {
  const a = json ? (JSON.parse(json) as Ask) : undefined;
  if (a) ctx.after(sessionsOf(ctx, ctx.fleet).then((all) => { const to = bySerial(all, a.serial)?.callsign; return to && to !== ctx.who.addr ? tell(ctx, ctx.fleet, ctx.trace, to, text(a)) : undefined; }));
};

/* ===== Срок ===== */
const timer = (project: string, name = ""): string => `${NAME}/${project}/${name}`;
const watch = (env: Env, fleet: string, project: string, name: string, until: number | null, now = Date.now()): Promise<void> =>
  until === null ? drop(env, fleet, { id: timer(project, name) }) : set(env, fleet, { id: timer(project, name), kind: UNTIL, at: Math.max(now, until - AHEAD_MS), input: { project, name } });
// срок близко — одна новость корневой сессии проекта: выпустить новый или попросить его решает она. Корневой нет — дата видна в списке
on(UNTIL, async (env, fleet, input, w) => {
  const { project, name } = input as { project: string; name: string }, s = await find(db(env, fleet), project, name);
  const root = s?.until ? await rootOf(w, fleet, project) : undefined;
  if (root) await tell(w, fleet, newId("t"), root, `Секрет ${name} — «${s!.about}» — действует до ${utcWord(s!.until!)}. ${byHuman(s!) ? "Его положил человек: новый попроси той же просьбой, secret_ask с bad; можешь выпустить сама — положи под другим именем" : `Можешь выпустить новый сама — положи его: … | sb secret put ${name}${Object.keys(JSON.parse(s!.vars) as object).map((v) => ` --var ${v}`).join("")}. Не можешь — попроси у человека: secret_ask с bad`}.`);
});

/* ===== Положить и убрать ===== */
/** Сам секрет и ссылки на него. */
const HERE = "((project = ?1 AND name = ?2) OR (same_project = ?1 AND same_name = ?2))";
/** Секрет ушёл, без имени — все секреты проекта: с ним запуски, срок и ссылки на него; ссылка, чьей замены просят, остаётся просьбой. */
async function forget(env: Env, fleet: string, project: string, name: string | null = null): Promise<void> {
  await db(env, fleet).batch([
    ["DELETE FROM secrets WHERE (project = ?1 AND name = coalesce(?2, name)) OR (same_project = ?1 AND same_name = coalesce(?2, same_name) AND ask IS NULL)", project, name],
    ["UPDATE secrets SET same_project = NULL, same_name = NULL WHERE same_project = ?1 AND same_name = coalesce(?2, same_name)", project, name],
    ["DELETE FROM uses WHERE NOT EXISTS (SELECT 1 FROM secrets s WHERE s.project = uses.project AND s.name = uses.name)"],
  ]);
  await drop(env, fleet, name === null ? { prefix: timer(project) } : { id: timer(project, name) });
}
/** Имя ключу, пришедшему без имени: то же значение уже лежит — его имя; иначе по переменной, занятое — со следующим номером. */
async function unnamed(d: Db, project: string, { values, vars, about, where, until, same: link }: InputOf<typeof secretPut>, by: string): Promise<string> {
  if (!values || !vars || !about || where || until !== undefined || link) throw new Refusal("bad_input", "ключу без имени — values, vars и about, и только они");
  const print = (vals: Record<string, string>) => JSON.stringify(Object.values(vals).sort());
  const kept = await d.all<{ name: string; vals: string }>(`SELECT s.name, coalesce(o.vals, s.vals) AS vals ${FROM_SECRETS} WHERE s.project = ? AND coalesce(o.vals, s.vals) IS NOT NULL ORDER BY s.name`, project);
  const same = kept.find((k) => print(JSON.parse(k.vals) as Record<string, string>) === print(values));
  if (same) return same.name;
  const base = Object.keys(vars)[0]!.toLowerCase().replaceAll("_", "-").slice(0, 36).replace(/-+$/, "");
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    const [put] = await d.all("INSERT INTO secrets (project, name, about, vars, vals, put_by, put_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING name",
      project, name, about, JSON.stringify(vars), JSON.stringify(values), by, Date.now());
    if (put) return name;
  }
}

/** Источник ссылки: сам секрет, а не другая ссылка; человек — участник и его проекта. */
async function source(ctx: Ctx, d: Db, to: { project: string; name: string }): Promise<Stored> {
  const s = await find(d, (await member(ctx, to.project)).id, to.name);
  if (!s?.put_by || s.same_project) throw none(to.name);
  return s;
}

async function put(ctx: Ctx, i: InputOf<typeof secretPut>): Promise<string> {
  const d = db(ctx.env, ctx.fleet), by = ctx.who.addr, human = kindOf(by) === "device", project = await safeOf(ctx, i.project);
  if (!project) throw none(i.name);
  if (i.values && i.vars && keysOf(i.values) !== keysOf(i.vars)) throw new Refusal("bad_input", `значения нужны переменным ${keysOf(i.vars)} — каждой и только им`);
  if (i.name === undefined) return unnamed(d, project, i, by);
  const { name } = i, was = await find(d, project, name);
  if (i.same && !human) throw new Refusal("forbidden", "секрет другого проекта даёт человек со страницы");
  if (i.same && (i.values || i.until !== undefined || was?.put_by)) throw new Refusal("bad_input", `${name}: значение и срок ссылки — у секрета, на который она ведёт; положенный ссылкой не становится`);
  if (was && !human && byHuman(was) && (i.values || i.about || i.vars || i.where)) throw new Refusal("forbidden", `секрет ${name} положил человек: сессия ставит ему только срок. Не подошёл — попроси новый: secret_ask с bad; нужны другие права или переменные — это другой секрет, под своим именем`);
  if (!was && !i.values && !i.same) throw none(name);
  const vars = i.vars ?? (was ? (JSON.parse(was.vars) as SecretRow["vars"]) : undefined), about = i.about ?? was?.about;
  if (!vars || !about) throw new Refusal("bad_input", `${name}: новому секрету нужны about и vars`);
  if (i.values && keysOf(i.values) !== keysOf(vars)) throw new Refusal("bad_input", `${name}: значения нужны переменным ${keysOf(vars)} — каждой и только им`);
  if (!i.values && !i.same && i.vars && keysOf(i.vars) !== keysOf(JSON.parse(was!.vars) as object)) throw new Refusal("bad_input", `${name}: переменные меняют вместе со значением, без него — только их слова`);
  const from = i.same ? await source(ctx, d, i.same) : undefined, putting = !!i.values || !!from;
  if (from && keysOf(JSON.parse(from.vars) as object) !== keysOf(vars)) throw new Refusal("bad_input", `${name}: у секрета ${from.name} другие переменные — ${keysOf(JSON.parse(from.vars) as object)}`);
  if (was?.same_project && !putting && i.until !== undefined) throw new Refusal("bad_input", `${name}: срок ссылки — у секрета, на который она ведёт`);
  // новое значение прежний срок снимает
  const until = putting ? i.until ?? null : i.until === undefined ? (was!.same_project ? null : was!.until) : i.until, now = Date.now();
  const words: Op = ["UPDATE secrets SET about = ?, vars = ?, page = ?, until = ? WHERE project = ? AND name = ?", about, JSON.stringify(vars), i.where ?? was?.page ?? null, until, project, name];
  // правило «положенное человеком меняет только он» сверяет и сама запись: между чтением и ею человек мог положить своё
  const stop: Op = [`SELECT 1 ${FROM_SECRETS} WHERE s.project = ? AND s.name = ? AND coalesce(o.put_at, s.put_at) IS NOT ?`, project, name, was?.put_at ?? null];
  const r = await d.batchUnless(stop, !putting ? [words] : [
    ["INSERT INTO secrets (project, name, about, vars) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", project, name, about, JSON.stringify(vars)],
    words,
    ["UPDATE secrets SET vals = ?, same_project = ?, same_name = ?, put_by = ?, put_at = ? WHERE project = ? AND name = ?",
      i.values ? JSON.stringify(i.values) : null, from?.project ?? null, from?.name ?? null, from ? null : by, from ? null : now, project, name],
    // новое значение — ответ и тем, кто просил замену по ссылке на него
    [`SELECT name, about, vars, ask FROM secrets WHERE ask IS NOT NULL AND ${HERE}`, project, name],
    [`UPDATE secrets SET ask = NULL, no = NULL WHERE ${HERE}`, project, name],
  ]);
  if ("stopped" in r) throw new Refusal("changed", `секрет ${name} сменили, пока шла правка: повтори`);
  if (until !== (was?.same_project ? null : was?.until ?? null)) await watch(ctx.env, ctx.fleet, project, name, until, now);
  if (putting) for (const s of r.rows[3] as unknown as Stored[]) answer(ctx, s.ask, () => `Секрет ${s.name} — «${s.about}» — в сейфе. Запуск: sb secret run ${s.name} -- команда; значение придёт в ${Object.keys(JSON.parse(s.vars) as object).join(", ")}.`);
  return name;
}

/** Положить и сказать страницам: запрос человека и сосед по службам — о ключе, пришедшем словами. Ответ — имя секрета. */
export async function keep(ctx: Ctx, i: InputOf<typeof secretPut>): Promise<string> {
  const name = await put(ctx, i);
  await changed(ctx, NAME);
  return name;
}

/* ===== Значение — единственные два места, где его читают наружу ===== */
/** Значения секретов проекта по именам: у ссылки — источника. Нет такого или он ещё не положен — отказ словом. */
async function valuesOf(d: Db, project: string, names: string[]): Promise<{ name: string; values: Record<string, string> }[]> {
  const rows = new Map((await d.all<{ name: string; vals: string | null }>(`SELECT s.name, coalesce(o.vals, s.vals) AS vals ${FROM_SECRETS} WHERE s.project = ? AND s.name IN (SELECT value FROM json_each(?))`, project, JSON.stringify(names))).map((r) => [r.name, r.vals]));
  const lost = names.filter((n) => !rows.has(n)), empty = names.filter((n) => rows.get(n) === null);
  if (lost.length) throw none(...lost);
  if (empty.length) throw new Refusal("not_found", `ещё не положено: ${empty.join(", ")} — просьба у человека или он отказал, это видно в secret_list`);
  return names.map((name) => ({ name, values: JSON.parse(rows.get(name)!) as Record<string, string> }));
}
/** Пароль базы — соседу по службам (книге метрик): у такого секрета одна переменная. Читается в момент вопроса: новый действует со следующего запроса. */
export async function password(env: Env, fleet: string, project: string, name: string): Promise<string> {
  const values = Object.values((await valuesOf(db(env, fleet), project, [name]))[0]!.values);
  if (values.length !== 1) throw new Refusal("bad_input", `секрет ${name}: паролю базы нужна одна переменная, а их ${values.length}`);
  return values[0]!;
}

export const secrets: Module = {
  name: NAME,
  // проект убран: его строки, ссылки на них, запуски и сроки
  gone: (env, _w, fleet, project) => forget(env, fleet, project),
  handlers: [
    handle(secretAsk, async (i, ctx) => {
      const by = ctx.who.addr;
      if (kindOf(by) !== "session") throw new Refusal("forbidden", "secret.ask — только сессии: человек кладёт секрет сам");
      const d = db(ctx.env, ctx.fleet), project = (await safeOf(ctx))!, was = await find(d, project, i.name), own = was && rowOf(was);
      // лежит, человек отказал или просьба уже у него — второй раз его не просят; просившей больше нет — просит эта
      const all = await sessionsOf(ctx, ctx.fleet), alive = was?.ask && bySerial(all, (JSON.parse(was.ask) as Ask).serial)?.spec.project === project;
      if (own && (own.no || (own.put && !i.bad) || alive)) return own;
      const now = Date.now(), asked: Ask = { by, serial: all.find((x) => x.callsign === by)?.serial, at: now, why: i.why, without: i.without, ...(i.bad && own?.put ? { bad: i.bad } : {}) };
      // у положенного человеком просьба несёт только своё: слова, переменные и адрес прежние
      const words = was && byHuman(was) ? [was.about, was.vars, was.page] : [i.about, JSON.stringify(i.vars), i.where ?? was?.page ?? null];
      await d.run("INSERT INTO secrets (project, name, about, vars, page, ask) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (project, name) DO UPDATE SET about = ?3, vars = ?4, page = ?5, ask = ?6 WHERE ask IS ?7 AND put_at IS ?8",
        project, i.name, ...words, JSON.stringify(asked), was?.ask ?? null, was?.same_project ? null : was?.put_at ?? null);
      await changed(ctx, NAME);
      return rowOf((await find(d, project, i.name))!);
    }),

    handle(secretList, async (i, ctx) => {
      const { addr, person } = ctx.who, d = db(ctx.env, ctx.fleet);
      const own = kindOf(addr) === "device" && !i.project ? (await projects(ctx, ctx.fleet)).filter((p) => p.members.includes(person)).map((p) => p.id) : [await safeOf(ctx, i.project)].flatMap((p) => p ?? []);
      const mine = JSON.stringify(own), [rows, uses] = await d.batch([
        [`SELECT ${COLUMNS} ${FROM_SECRETS} WHERE s.project IN (SELECT value FROM json_each(?)) ORDER BY s.project, s.name`, mine],
        ["SELECT project, name, at, by, run FROM uses WHERE project IN (SELECT value FROM json_each(?)) ORDER BY at DESC, rowid DESC", mine],
      ]) as unknown as [Stored[], { project: string; name: string; at: number; by: string; run: string }[]];
      return { secrets: rows.map((s) => rowOf(s, uses.filter((u) => u.project === s.project && u.name === s.name).map(({ by, at, run }) => ({ by, at, run })))) };
    }),

    handle(secretPut, async (i, ctx) => ({ name: await keep(ctx, i) })),

    handle(secretDeny, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet), project = (await safeOf(ctx, i.project))!, was = await find(d, project, i.name);
      if (!was?.ask) throw new Refusal("not_found", `секрета ${i.name} никто не просит`);
      await d.run("UPDATE secrets SET ask = NULL, no = ? WHERE project = ? AND name = ?", JSON.stringify({ by: ctx.who.addr, at: Date.now() }), project, i.name);
      answer(ctx, was.ask, (a) => `Секрет ${i.name} человек не дал. Делай, как сказала в просьбе: ${a.without}.`);
      await changed(ctx, NAME);
      return {};
    }),

    handle(secretRemove, async (i, ctx) => {
      const project = await safeOf(ctx, i.project), was = project ? await find(db(ctx.env, ctx.fleet), project, i.name) : null;
      if (!project || !was) throw none(i.name);
      // и отказ человека — его слово: убрав строку, сессия попросила бы снова
      if (kindOf(ctx.who.addr) !== "device" && (byHuman(was) || was.no)) throw new Refusal("forbidden", `секрет ${i.name} ${was.no ? "человек не дал: его отказ" : "положил человек: его"} убирает только он`);
      await forget(ctx.env, ctx.fleet, project, i.name);
      answer(ctx, was.ask, (a) => `Секрет ${i.name} убран вместе с твоей просьбой. Делай, как сказала в ней: ${a.without}.`);
      await changed(ctx, NAME);
      return {};
    }),

    handle(secretValue, async (i, ctx) => {
      const by = ctx.who.addr;
      if (kindOf(by) === "device") throw new Refusal("forbidden", "значение отдаётся только машине, под один запуск: sb secret run");
      const d = db(ctx.env, ctx.fleet), names = [...new Set(i.names)], project = await safeOf(ctx, i.project);
      if (!project) throw none(...names);
      const got = await valuesOf(d, project, names), now = Date.now();
      await d.batch(names.flatMap((name): Op[] => [
        ["INSERT INTO uses (project, name, at, by, run) VALUES (?, ?, ?, ?, ?)", project, name, now, by, i.run],
        [`DELETE FROM uses WHERE project = ?1 AND name = ?2 AND rowid NOT IN (SELECT rowid FROM uses WHERE project = ?1 AND name = ?2 ORDER BY at DESC, rowid DESC LIMIT ${USES})`, project, name],
      ]));
      return { secrets: got };
    }),
  ],
};

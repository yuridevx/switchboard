// Сейф: секреты проекта — токены, ключи, пароли, файлы входа. Значение кладёт человек со страницы, команда на машине из ввода или Host — ключ, пришедший
// сообщением; отдаёт его один запрос, secret.value, и только пропуску машины. Чтение описаний столбца со значением не называет: строка сейфа собирается
// без него. Лежащее у другого проекта сессия видит именем и словами и просит к нему доступ — даёт его человек; чего не видно, того «нет», как и несуществующего.
import { alike, bySerial, CALL_MS, type InputOf, kindOf, lendable, machineOf, newId, notice, Refusal, secretAsk, secretDeny, secretList, secretPut, secretRemove, type SecretRow, secretValue, utcWord, within } from "@sb/protocol";
import { type Ctx, type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { ask } from "../../machine.ts";
import { belongs, member, projects, rootOf, sessionsOf } from "../../project.ts";
import { type Db, type Op, records } from "../../records.ts";
import { drop, on, set } from "../clock/contract.ts";

const NAME = "secrets", FROM = `.${NAME}`;
/** Вид правила часов: срок секрета близко. За сколько до срока говорить, мс; сколько последних запусков видно у секрета. */
const UNTIL = "secrets.until", AHEAD_MS = 7 * 86_400_000, USES = 5;

const SCHEMA = [
  // vals — значения по переменным, JSON. У ссылки (same_*) своё — только put_*, ask и no: слова, переменные, адрес, срок и значение — у источника, а здесь пусто.
  // put_* у неё — кто и когда дал доступ; их нет — его просят или не дали. ask и no — просьба и отказ человека, JSON строки сейфа
  `CREATE TABLE IF NOT EXISTS secrets (project TEXT NOT NULL, name TEXT NOT NULL, about TEXT NOT NULL, vars TEXT NOT NULL, page TEXT, vals TEXT, same_project TEXT, same_name TEXT,
    put_by TEXT, put_at INTEGER, ask TEXT, no TEXT, until INTEGER, PRIMARY KEY (project, name))`,
  "CREATE INDEX IF NOT EXISTS secrets_same ON secrets (same_project, same_name) WHERE same_project IS NOT NULL",
  "CREATE TABLE IF NOT EXISTS uses (project TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, run TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS uses_of ON uses (project, name, at)",
];
const db = (env: Env, fleet: string): Db => records(env, fleet, NAME, SCHEMA);
/** Секрет и его источник: у ссылки o — тот, на кого она ведёт, у своего o пуст. */
const FROM_SECRETS = "FROM secrets s LEFT JOIN secrets o ON o.project = s.same_project AND o.name = s.same_name";
const COLUMNS = `s.project, s.name, coalesce(o.about, s.about) AS about, coalesce(o.vars, s.vars) AS vars, coalesce(o.page, s.page) AS page, s.same_project, s.same_name,
  s.put_by, s.put_at, s.ask, s.no, coalesce(o.until, s.until) AS until`;
/** Значение: до слова человека его нет и у ссылки. */
const VALS = "CASE WHEN s.put_by IS NOT NULL THEN coalesce(o.vals, s.vals) END";
type Stored = { project: string; name: string; about: string; vars: string; page: string | null; same_project: string | null; same_name: string | null; put_by: string | null; put_at: number | null; ask: string | null; no: string | null; until: number | null };
/** Просьба в записи: serial — постоянный номер просившей: её переименовали или перенесли — новость всё равно её. by — имя на час просьбы. */
type Ask = NonNullable<SecretRow["ask"]> & { serial?: string };
const askOf = (json: string): SecretRow["ask"] => { const { serial: _serial, ...ask } = JSON.parse(json) as Ask; return ask; };

const find = (d: Db, project: string, name: string): Promise<Stored | null> => d.first<Stored>(`SELECT ${COLUMNS} ${FROM_SECRETS} WHERE s.project = ? AND s.name = ?`, project, name);
const rowOf = (s: Stored, used: SecretRow["used"] = [], given: SecretRow["given"] = []): SecretRow => ({
  project: s.project, name: s.name, about: s.about, vars: JSON.parse(s.vars) as SecretRow["vars"], ...(s.page ? { where: s.page } : {}),
  ...(s.put_by ? { put: { by: s.put_by, at: s.put_at! } } : {}), ...(s.ask ? { ask: askOf(s.ask) } : {}), ...(s.no ? { no: JSON.parse(s.no) as SecretRow["no"] } : {}),
  ...(s.same_project ? { same: { project: s.same_project, name: s.same_name! } } : {}), ...(s.until === null ? {} : { until: s.until }), ...(used.length ? { used } : {}), ...(given.length ? { given } : {}),
});
/** Положен человеком — значение, слова и адрес меняет и убирает только человек: по этому адресу он пойдёт за новым ключом, и чужой адрес стал бы приманкой.
 *  И доступ к чужому даёт только он. */
const byHuman = (s: Stored): boolean => !!s.put_by && kindOf(s.put_by) === "device";
const keysOf = (vars: object): string => Object.keys(vars).sort().join(", ");
/** Один ответ на чужое и на то, чего нет. */
const none = (...names: (string | undefined)[]) => new Refusal("not_found", `в сейфе проекта нет: ${names.map((n) => n ?? "секрет без имени").join(", ")}`);

/** Чей сейф: у сессии — её проекта по картине флота, а не со слов; у человека — названного; у машины — названного, чья сессия на ней стоит. Чужой —
 *  undefined. Строку картины пишет сама машина, поэтому у всех троих человек — у сессии и машины её владелец — ещё и участник проекта. */
async function safeOf(ctx: Ctx, named?: string): Promise<string | undefined> {
  const { addr } = ctx.who;
  if (kindOf(addr) === "session") {
    const own = ctx.who.project;
    if (!own) throw new Refusal("no_project", `${addr} вне проекта: сейф есть только у проекта`);
    // участник ли — раньше, чем чужой ли номер: снятому с проекта отказ на любой
    const { id } = await member(ctx, own);
    return named === undefined || named === id ? id : undefined;
  }
  if (!named) throw new Refusal("no_project", "назовите проект: project — номер из people_list");
  if (kindOf(addr) === "device") return (await member(ctx, named)).id;
  return (await ctx.platform.sessions(ctx.fleet)).some((s) => s.spec.project === named && machineOf(s.callsign) === machineOf(addr)) ? (await member(ctx, named)).id : undefined;
}

/** Лежащее у других проектов, что сессия этого проекта видит и может попросить. Видно, если каждый участник её проекта и так достаёт до того: имён, которых он не
 *  мог прочесть сам, список ему не открывает. Уже открытого проекту здесь нет. */
async function others(ctx: Ctx, d: Db, project: string): Promise<SecretRow[]> {
  const [all, admins] = await Promise.all([projects(ctx, ctx.fleet), within(ctx.platform.admins(ctx.fleet), CALL_MS, "объект флота не назвал админов")]);
  const { members } = all.find((p) => p.id === project)!, seen = all.filter((p) => members.every((m) => belongs(p, m, admins.includes(m)))).map((p) => p.id);
  const rows = await d.all<Stored>(`SELECT ${COLUMNS} ${FROM_SECRETS} WHERE s.project IN (SELECT value FROM json_each(?1))
    AND NOT EXISTS (SELECT 1 FROM secrets l WHERE l.project = ?2 AND l.same_project = s.project AND l.same_name = s.name AND l.put_by IS NOT NULL) ORDER BY s.project, s.name`, JSON.stringify(seen), project);
  return rows.map((s) => rowOf(s)).filter((s) => lendable(s, project));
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
/** Сам секрет и данные ссылки на него: просьбу доступа новое значение не закрывает. */
const HERE = "((s.project = ?1 AND s.name = ?2) OR (s.same_project = ?1 AND s.same_name = ?2 AND s.put_by IS NOT NULL))";
/** Секрет ушёл, без имени — все секреты проекта: с ним запуски, срок, ссылки на него и просьбы о доступе. Ответ — что ушло и чего там просили. */
async function forget(env: Env, fleet: string, project: string, name: string | null = null): Promise<{ name: string; ask: string | null }[]> {
  const [gone] = await db(env, fleet).batch([
    ["DELETE FROM secrets WHERE (project = ?1 AND name = coalesce(?2, name)) OR (same_project = ?1 AND same_name = coalesce(?2, same_name)) RETURNING name, ask", project, name],
    ["DELETE FROM uses WHERE NOT EXISTS (SELECT 1 FROM secrets s WHERE s.project = uses.project AND s.name = uses.name)"],
  ]);
  await drop(env, fleet, name === null ? { prefix: timer(project) } : { id: timer(project, name) });
  return gone as { name: string; ask: string | null }[];
}
/** Имя ключу, пришедшему без имени: то же значение уже лежит — его имя; иначе по переменной, занятое — со следующим номером. */
async function unnamed(d: Db, project: string, { values, vars, about, where, until, same: link }: InputOf<typeof secretPut>, by: string): Promise<string> {
  if (!values || !vars || !about || where || until !== undefined || link) throw new Refusal("bad_input", "ключу без имени — values, vars и about, и только они");
  const print = (vals: Record<string, string>) => JSON.stringify(Object.values(vals).sort());
  const kept = await d.all<{ name: string; vals: string }>(`SELECT s.name, ${VALS} AS vals ${FROM_SECRETS} WHERE s.project = ? AND ${VALS} IS NOT NULL ORDER BY s.name`, project);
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

/** Слова, переменные и адрес в строке ссылки: свои у неё не лежат, а столбцам пусто быть нельзя. */
const NO_WORDS = ["", "{}", null];
/** Источник ссылки; человек — участник и его проекта. */
async function source(ctx: Ctx, d: Db, project: string, to: { project: string; name: string }): Promise<Stored> {
  const s = await find(d, (await member(ctx, to.project)).id, to.name);
  if (!s || !lendable(rowOf(s), project)) throw none(to.name);
  return s;
}

async function put(ctx: Ctx, i: InputOf<typeof secretPut>): Promise<string> {
  const d = db(ctx.env, ctx.fleet), by = ctx.who.addr, human = kindOf(by) === "device", project = await safeOf(ctx, i.project);
  if (!project) throw none(i.name);
  if (i.values && i.vars && keysOf(i.values) !== keysOf(i.vars)) throw new Refusal("bad_input", `значения нужны переменным ${keysOf(i.vars)} — каждой и только им`);
  if (i.name === undefined) return unnamed(d, project, i, by);
  const { name } = i, was = await find(d, project, name);
  if (i.same && !human) throw new Refusal("forbidden", "секрет другого проекта даёт человек со страницы");
  if (i.same && (i.values || i.about || i.vars || i.where || i.until !== undefined || was?.put_by)) throw new Refusal("bad_input", `${name}: у ссылки всё — от секрета, на который она ведёт: называют только same; положенный ссылкой не становится`);
  if (was && !human && byHuman(was) && (i.values || i.about || i.vars || i.where)) throw new Refusal("forbidden", `секрет ${name} положил человек: сессия ставит ему только срок. Не подошёл — попроси новый: secret_ask с bad; нужны другие права или переменные — это другой секрет, под своим именем`);
  if (!was && !i.values && !i.same) throw none(name);
  const from = i.same ? await source(ctx, d, project, i.same) : undefined, putting = !!i.values || !!from;
  if (was?.same_project && !putting) throw new Refusal("bad_input", `${name}: слова, переменные, адрес и срок ссылки — у секрета, на который она ведёт`);
  const vars = i.vars ?? (was ? (JSON.parse(was.vars) as SecretRow["vars"]) : undefined), about = i.about ?? was?.about;
  if (!from && (!vars || !about)) throw new Refusal("bad_input", `${name}: новому секрету нужны about и vars`);
  if (i.values && keysOf(i.values) !== keysOf(vars!)) throw new Refusal("bad_input", `${name}: значения нужны переменным ${keysOf(vars!)} — каждой и только им`);
  if (!putting && i.vars && keysOf(i.vars) !== keysOf(JSON.parse(was!.vars) as object)) throw new Refusal("bad_input", `${name}: переменные меняют вместе со значением, без него — только их слова`);
  // новое значение прежний срок снимает
  const until = putting ? i.until ?? null : i.until === undefined ? was!.until : i.until, now = Date.now();
  const words: Op = ["UPDATE secrets SET about = ?, vars = ?, page = ?, until = ? WHERE project = ? AND name = ?", ...(from ? NO_WORDS : [about!, JSON.stringify(vars), i.where ?? was?.page ?? null]), until, project, name];
  // правило «положенное человеком меняет только он» сверяет и сама запись: между чтением и ею человек мог положить своё, а источник — уйти
  const stop: Op = ["SELECT 1 WHERE (SELECT put_at FROM secrets WHERE project = ? AND name = ?) IS NOT ? OR (SELECT put_at FROM secrets WHERE project = ? AND name = ?) IS NOT ?",
    project, name, was?.put_at ?? null, from?.project ?? null, from?.name ?? null, from?.put_at ?? null];
  const r = await d.batchUnless(stop, !putting ? [words] : [
    ["INSERT INTO secrets (project, name, about, vars) VALUES (?, ?, '', '{}') ON CONFLICT DO NOTHING", project, name],
    words,
    ["UPDATE secrets SET vals = ?, same_project = ?, same_name = ?, put_by = ?, put_at = ? WHERE project = ? AND name = ?",
      i.values ? JSON.stringify(i.values) : null, from?.project ?? null, from?.name ?? null, by, now, project, name],
    // новое значение — ответ и тем, кто просил замену по ссылке на него
    [`SELECT ${COLUMNS} ${FROM_SECRETS} WHERE s.ask IS NOT NULL AND ${HERE}`, project, name],
    [`UPDATE secrets AS s SET ask = NULL, no = NULL WHERE ${HERE}`, project, name],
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
  const rows = new Map((await d.all<{ name: string; vals: string | null }>(`SELECT s.name, ${VALS} AS vals ${FROM_SECRETS} WHERE s.project = ? AND s.name IN (SELECT value FROM json_each(?))`, project, JSON.stringify(names))).map((r) => [r.name, r.vals]));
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
  gone: async (env, _w, fleet, project) => void (await forget(env, fleet, project)),
  handlers: [
    handle(secretAsk, async (i, ctx) => {
      const by = ctx.who.addr;
      if (kindOf(by) !== "session") throw new Refusal("forbidden", "secret.ask — только сессии: человек кладёт секрет сам");
      if (i.same ? i.about || i.vars || i.where || i.bad : !i.about || !i.vars) throw new Refusal("bad_input", `${i.name}: новому секрету нужны about и vars; доступу к лежащему — same вместо них, без where и bad`);
      const d = db(ctx.env, ctx.fleet), project = (await safeOf(ctx))!, was = await find(d, project, i.name), own = was && rowOf(was);
      // лежит, человек отказал или просьба уже у него — второй раз его не просят; просившей больше нет — просит эта
      const all = await sessionsOf(ctx, ctx.fleet), alive = was?.ask && bySerial(all, (JSON.parse(was.ask) as Ask).serial)?.spec.project === project;
      if (own && (own.no || (own.put && !i.bad) || alive)) return own;
      const seen = await others(ctx, d, project), near = i.same ? [] : seen.filter((s) => alike(s, { vars: i.vars!, where: i.where }));
      if (i.same && !seen.some((s) => s.project === i.same!.project && s.name === i.same!.name)) throw none(i.same.name);
      if (near.length && !i.bad) throw new Refusal("alike", `уже лежит у другого проекта: ${near.map((s) => `${s.project}/${s.name} — «${s.about}»`).join("; ")}. Попроси доступ: та же просьба, same: {project, name} вместо about, vars и where. Не подходит — та же просьба с bad: чем`);
      const now = Date.now(), asked: Ask = { by, serial: all.find((x) => x.callsign === by)?.serial, at: now, why: i.why, without: i.without, ...(i.bad && (own?.put || near.length) ? { bad: i.bad } : {}) };
      const words = i.same ? NO_WORDS : [i.about!, JSON.stringify(i.vars), i.where ?? was?.page ?? null];
      // у положенного человеком просьба несёт только своё: слова, переменные, адрес и ссылка прежние
      await d.run(`INSERT INTO secrets (project, name, ask, about, vars, page, same_project, same_name) VALUES (?1, ?2, ?3, ?6, ?7, ?8, ?9, ?10) ON CONFLICT (project, name) DO UPDATE
        SET ask = ?3${was && byHuman(was) ? "" : ", about = ?6, vars = ?7, page = ?8, same_project = ?9, same_name = ?10"} WHERE ask IS ?4 AND put_at IS ?5`,
        project, i.name, JSON.stringify(asked), was?.ask ?? null, was?.put_at ?? null, ...words, i.same?.project ?? null, i.same?.name ?? null);
      await changed(ctx, NAME);
      return rowOf((await find(d, project, i.name))!);
    }),

    handle(secretList, async (i, ctx) => {
      const { addr, person, admin } = ctx.who, d = db(ctx.env, ctx.fleet), human = kindOf(addr) === "device", all = human ? await projects(ctx, ctx.fleet) : [];
      const own = human && !i.project ? all.filter((p) => p.members.includes(person)).map((p) => p.id) : [await safeOf(ctx, i.project)].flatMap((p) => p ?? []);
      // кому открыт — человеку и только о проектах, до которых он сам достаёт: имени чужого строка не открывает, и забрать он сможет
      const mine = JSON.stringify(own), reach = JSON.stringify(all.filter((p) => belongs(p, person, admin)).map((p) => p.id)), [rows, uses, links] = await d.batch([
        [`SELECT ${COLUMNS} ${FROM_SECRETS} WHERE s.project IN (SELECT value FROM json_each(?)) ORDER BY s.project, s.name`, mine],
        ["SELECT project, name, at, by, run FROM uses WHERE project IN (SELECT value FROM json_each(?)) ORDER BY at DESC, rowid DESC", mine],
        ["SELECT project, name, put_by, put_at, same_project, same_name FROM secrets WHERE put_by IS NOT NULL AND same_project IN (SELECT value FROM json_each(?)) AND project IN (SELECT value FROM json_each(?)) ORDER BY put_at", mine, reach],
      ]) as unknown as [Stored[], { project: string; name: string; at: number; by: string; run: string }[], Pick<Stored, "project" | "name" | "put_by" | "put_at" | "same_project" | "same_name">[]];
      return {
        secrets: rows.map((s) => rowOf(s, uses.filter((u) => u.project === s.project && u.name === s.name).map(({ by, at, run }) => ({ by, at, run })),
          links.filter((l) => l.same_project === s.project && l.same_name === s.name).map((l) => ({ project: l.project, name: l.name, by: l.put_by!, at: l.put_at! })))),
        ...(kindOf(addr) === "session" && own[0] ? { others: (await others(ctx, d, own[0])).map(({ project, name, about }) => ({ project, name, about })) } : {}),
      };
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
      for (const x of await forget(ctx.env, ctx.fleet, project, i.name)) answer(ctx, x.ask, (a) => `Секрет ${x.name} убран вместе с твоей просьбой. Делай, как сказала в ней: ${a.without}.`);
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

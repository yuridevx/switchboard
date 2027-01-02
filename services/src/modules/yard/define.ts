// Определение Верфи: yard.json сверен целиком и применён — дерево целей, числа, проход. Проект ещё на мастерской — ответ планом переезда, а с move — сам переезд (move.ts).
// Сессий применение не открывает: ведущих поднимает проход, каждую своим обращением.
import { askerOf, machineOf, type Model, type Note, Refusal, type SessionDef, sessionName, TOP, type WsWhen, YARD_FILE, yardApply, YardDef } from "@sb/protocol";
import { type Bound, changed, type Ctx, handle } from "../../env.ts";
import type { Op } from "../../records.ts";
import { exact } from "../keys/contract.ts";
import { active, applying, common, parsed, persisted, type Reach, reachOf, source, unreached } from "../work/contract.ts";
import { callPass, FOLDER, NAME, ours, placeIn, whens, type Yard, yardWith } from "./base.ts";
import { move, plan } from "./move.ts";
import { badPlan, handFor, postsOf, termsOf, treeOf } from "./tree.ts";

/** Имя ведущей — позывной её сессии. */
const LATIN = /^[a-z0-9][a-z0-9_-]{0,62}$/;
export function check(text: string, project: string, fleet: Reach): YardDef {
  const def = parsed(YardDef, text, YARD_FILE, "bad_yard"), errors = common(def, project, fleet), { of } = treeOf(def);
  const session = (path: string, x?: SessionDef) => { if (x?.at) errors.push(...unreached(fleet, `${path}.at`, x.at)); for (const t of x?.tags ?? []) if (!def.tags.some((y) => y.name === t)) errors.push(`${path}.tags: тега ${t} нет в tags`); };
  const ready = (path: string, all: YardDef["ready"]) => (all ?? []).forEach((l, i) => {
    const a = askerOf(l.ask), wrong = badPlan(l);
    if (a.kind === "check" && !def.checks[a.name]) errors.push(`${path}.${i}.ask: проверки ${a.name} нет в checks`);
    if (a.kind === "number" && !def.numbers[a.name]) errors.push(`${path}.${i}.ask: числа ${a.name} нет в numbers`);
    if (a.kind === "case") errors.push(`${path}.${i}.ask: ${l.ask} — строка одного дела, а не всей цели`);
    if (wrong) errors.push(`${path}.${i}: ${wrong}`);
  });
  const twice = (all: string[]) => [...new Set(all.filter((x, i) => all.indexOf(x) !== i))];
  session("worker", def.worker); session("judge", def.judge); ready("ready", def.ready);
  def.tags.forEach((t, i) => {
    const at = `tags.${i}`;
    if (t.name === TOP) errors.push(`${at}.name: ${TOP} — имя верхней цели, самого проекта: её поля стоят в корне файла`);
    if (t.lead && t.name === FOLDER(project)) errors.push(`${at}.name: ${t.name} — так зовётся папка работниц, и ведущей цели встать было бы негде. Назови тег иначе`);
    if (t.lead && !LATIN.test(t.name)) errors.push(`${at}.name: у тега «${t.name}» своя ведущая, а имя тега — её позывной: латиница, цифры, дефис. Имя для людей — title`);
    session(`${at}.worker`, t.worker); session(`${at}.judge`, t.judge); session(`${at}.lead`, t.lead); ready(`${at}.ready`, t.ready);
  });
  for (const [who, x] of [def, ...def.tags].flatMap((t) => [["worker", t.worker], ["judge", t.judge]] as const)) {
    if (x?.name === FOLDER(project)) errors.push(`${who}.name: ${x.name} — так зовётся папка пришедших работниц: назови постоянную иначе`);
    if (x?.compact && !x.name) errors.push(`${who}.compact: окно — у постоянной, а имени (name) нет; пришедшие живут по окну проекта — compact в корне файла`);
  }
  for (const [at, pace] of [["pace", def.pace] as const, ...def.tags.map((t, i) => [`tags.${i}.pace`, t.pace] as const)]) if (pace?.load && !def.numbers[pace.load]) errors.push(`${at}.load: числа ${pace.load} нет в numbers`);
  for (const name of twice(def.tags.map((t) => t.name))) errors.push(`tags: тег ${name} назван дважды`);
  for (const h of twice([def, ...def.tags].flatMap((t) => t.hook ?? []))) errors.push(`hook: адрес ${h} назван дважды`);
  for (const [name, x] of Object.entries(def.numbers)) if (x.tag !== undefined && !of.has(x.tag)) errors.push(`numbers.${name}.tag: цели ${x.tag} нет в tags; число всего проекта — ${TOP}`);
  const mains = Object.entries(def.numbers).filter(([, x]) => x.main && x.tag);
  for (const tag of twice(mains.map(([, x]) => x.tag!))) errors.push(`${mains.filter(([, x]) => x.tag === tag).map(([n]) => `numbers.${n}.main`).join(", ")}: главное число у цели ${tag} одно`);
  for (const [name, x] of Object.entries(def.numbers)) if (x.main && !x.tag) errors.push(`numbers.${name}.main: главное — у какой цели? tag; у всего проекта — ${TOP}`);
  if (errors.length) throw new Refusal("bad_yard", errors.join("; "));
  return def;
}
/** Сколько имён идёт замечанием: остальные — счётом. */
const NAMED = 5;
/** О чём сказать, не отказывая: цель, которую нечем мерить; число, которое ничьё; место, которого нет в словаре. */
function notesFor(def: YardDef): Note[] {
  const goals = [...treeOf(def).of.values()].filter((g) => g.up), blind = goals.filter((g) => !g.main && !g.kids.length && !g.cells.length).map((g) => g.tag), roots = def.places.map((p) => p.path);
  const lost = [...def.tags.flatMap((t) => t.place ?? []), ...Object.values(def.numbers).flatMap((x) => x.place ?? [])].filter((p) => !roots.some((r) => p === r || (p.startsWith(r) && /[/.~]/.test(p[r.length]!))));
  const all = Object.entries(def.numbers), stray = all.filter(([, x]) => !x.tag).map(([name]) => name);
  return [
    ...(stray.length ? [{ sign: "без цели", text: `чисел без цели: ${stray.length} из ${all.length} — ${stray.slice(0, NAMED).join(", ")}${stray.length > NAMED ? " и другие" : ""}. Они снимаются, но дел не заводят: чьё число, говорит его tag` }] : []),
    ...(blind.length ? [{ sign: "без числа", text: `у целей нет главного числа (main): ${blind.join(", ")}. Взяты ли они, сказать нечем` }] : []),
    ...(lost.length ? [{ sign: "место", text: `мест нет в places: ${[...new Set(lost)].join(", ")}. Цель будет в списке, а не на карте` }] : []),
  ];
}
/** Имя ведущей, руки или приёмщицы на её машине занято сессией другого проекта: машина чужой сессии работы не даст, и постоянной не будет. */
async function taken(y: Yard): Promise<Note[]> {
  const sessions = await y.everyone(), root = await y.root(sessions), at = root ? `@${machineOf(root.callsign)}` : "";
  return [...postsOf(y.tree)].flatMap(([name, { g, who }]) => {
    const mine = sessions.some((s) => ours(y, s) && sessionName(s.callsign) === name), other = mine ? undefined : sessions.find((s) => s.callsign === `${name}${handFor(g, who, { at, cwd: "" }).at}` && !ours(y, s));
    return other ? [{ sign: "имя занято", text: `постоянную ${name} у цели ${g.tag} открыть нельзя: ${other.callsign} — сессия ${other.spec.project ? `проекта ${other.spec.project}` : "без проекта"}. Назови иначе или освободи имя` }] : [];
  });
}
/** Модели сессий словами — в точные имена по каталогу: слова негодны — определение не принято; каталог не ответил — принято, сессию откроет её первая задача. Чего у сессии не названо, берут
 *  там же, где возьмут и открывая её, — у цели выше. */
async function models(ctx: Ctx, def: YardDef): Promise<void> {
  const all = [...treeOf(def).of.values()].flatMap((g) => (["worker", "judge", "lead"] as const).flatMap((who) => (g.own[who]?.model ? [{ at: `${g.up ? `tags.${g.tag}.` : ""}${who}`, hand: handFor(g, who, { at: "", cwd: "" }) }] : []))), asked = new Map<string, Promise<Model[]>>();
  const wrong = await Promise.all(all.map(async ({ at, hand: { key, model, effort } }) => { if (!model || !key) return ""; const is = await exact({ env: ctx.env, w: ctx, fleet: ctx.fleet, models: asked }, { key, model, ...(effort ? { effort } : {}) }); return "bad" in is ? `${at}.${is.bad}: ${is.why}` : ""; }));
  if (wrong.some(Boolean)) throw new Refusal("bad_yard", wrong.filter(Boolean).join("; "));
}

export const defineHandlers: Bound[] = [
  handle(yardApply, async (i, ctx) => {
    const { project, place, members, home, text } = await source(ctx, i.project, YARD_FILE, "bad_yard", "yard_apply"), def = check(text, project, await reachOf(ctx, members)), tree = treeOf(def), p = placeIn(ctx, project);
    const lost = Object.values(i.boards ?? {}).filter((tag) => !tree.of.has(tag));
    if (lost.length) throw new Refusal("bad_input", `boards: целей ${lost.join(", ")} нет в tags`);
    await models(ctx, def);
    const persist = await persisted(ctx, def, home, "bad_yard");
    // мастерская ещё ведёт проект, или переезд оборвался: определения у Верфи нет
    const was = (await active(ctx.env, ctx.fleet, project)) === NAME ? await p.d.first<{ json: string; persist: string | null }>("SELECT json, persist FROM def") : null, own = !!was, y = yardWith(p, def, { repo: place, sha: home.commit, at: Date.now(), json: JSON.stringify(def) });
    const notes = [...notesFor(def), ...(await taken(y))], out = { commit: home.commit, goals: tree.of.size, numbers: Object.keys(def.numbers).length, ...(notes.length ? { notes } : {}) };
    if (!own && !i.move) return { ...out, plan: await plan(ctx, y, i.boards ?? {}) };
    // всё, что может отказать, — до смены модели: числа с подключениями тоже
    const asks = await applying(ctx, project, def, home, "bad_yard"), same = !asks && was?.json === y.row.json && was.persist === (persist ?? null);
    const put: Op = ["INSERT INTO def (one, repo, sha, at, by, json, persist, calm) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT (one) DO UPDATE SET repo = ?1, sha = ?2, at = ?3, by = ?4, json = ?5, persist = ?6", place, home.commit, Date.now(), ctx.who.addr, y.row.json, persist ?? null, Date.now() + termsOf(tree.top).quiet], moved = own ? undefined : await move(ctx, y, i.boards ?? {}, put);
    if (own && !same) await p.d.run(...put);
    // переехавшие сроки ждут и своей команды: правила часов у нового номера ещё нет. И прежнее применение могло оборваться, едва записав определение: правила ставит повтор
    await whens(p, (await p.d.all<{ n: number; cond: string }>("SELECT n, cond FROM tasks WHERE over IS NULL AND cond IS NOT NULL")).map((t) => ({ n: t.n, cond: JSON.parse(t.cond) as WsWhen })));
    await callPass(p);
    // своя правка уже в git, а чужая могла ещё не дойти: действует прежнее, и ответ так и говорит. Определение не писали: сдвинулся бы его час, и строки о числах ждали бы нового снимка
    if (same) return { ...out, notes: [{ sign: "то же", text: `${YARD_FILE} тот же, что уже действует. Правила его другая сессия — её машина могла ещё не отправить: повтори через полминуты` }, ...notes] };
    ctx.log.info("определение Верфи применено", { module: NAME, project, repo: place, commit: home.commit, by: ctx.who.addr, ...(moved ? { cases: moved.cases } : {}) });
    // сменились и дела, и словарь проекта: страницы перечитывают всё, что о нём знают
    ctx.after(changed(ctx, NAME));
    return { ...out, ...(moved ? { moved } : {}) };
  }),
];

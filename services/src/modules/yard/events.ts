// Что приходит Верфи со стороны: событие службы и адреса с секретом — делом цели, исход запроса на слияние — вопросом тем, кто его ждёт; конец хода сессии.
import { bySerial, caseId, caseOf, COMMAND_MS, errFields, type InputOf, machineOf, prOf, Refusal, TOP, type workGive, utcWord, WS_TITLE_MAX, YARD } from "@sb/protocol";
import type { Ctx, Env, Outside } from "../../env.ts";
import { ran, told } from "../../machine.ts";
import type { Op } from "../../records.ts";
import { drop, on } from "../clock/contract.ts";
import type { PrEvent } from "../github/contract.ts";
import { type HookEvent, sameMachine, type ServiceEvent, spoken } from "../work/contract.ts";
import { acting, addOps, BUMP, callPass, casesBy, claim, COMING, cut, deedOf, edit, type Edit, type Full, goalOf, history, learntOps, NAME, nameOf, OPEN, ours, overOp, type Place, placeIn, placeOf, quietly, revise, sayOp, sooner, UNREAD, WHEN, withHuman, withMain, wordOps, type Yard, yardOf } from "./base.ts";
import { settle } from "./calls.ts";
import { isWork, opened, sentAt } from "./flow.ts";
import { editsOf, isEdit, termsOf, wantsEdit } from "./tree.ts";
import { turnWords } from "./words.ts";

/** Последнее слово ключа — у самого ключа: дела сливают и переносят, их часть для машин дописывают. */
const spokeOp = (key: string, text: string, at: number): Op => ["INSERT INTO events (key, text, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET text = excluded.text, at = excluded.at", key, text, at];
/** Слова повтора в части для машин: целиком, под своим часом. */
export const onward = (machine: string, text: string): string => [machine, `Снова, ${utcWord(Date.now())}:\n${text}`].filter(Boolean).join("\n\n");
/** Событие по ключу: пока его дело — или то, с которым его слили, — не сделано, повтор — строка в нём; сделали тем временем — беда вернулась, и событие новое. tag — чья цель. Повтор
 *  с другими словами, а после сдачи и с теми же, — новое о деле: они целиком в части для машин, и их слышит та, кто дело делает, а сдано оно — приёмщица и ведущая. Проект ещё переезжает —
 *  переехавшее дело не трогают: повтор переезда положит его заново, а событие соединят с ним в конце (move.ts, joined). */
export async function landed(p: Place, tag: string, e: { key: string; title: string; gist?: string; ready?: string; text: string; links?: string[]; by: string }): Promise<{ id: string; note: boolean }> {
  const now = Date.now(), made = await p.d.batchUnless([`${withMain(p.project, "SELECT n FROM cases WHERE key = ?")} SELECT n FROM cases WHERE n IN (SELECT n FROM at) AND ${OPEN} AND good IS NULL AND (was IS NULL OR EXISTS (SELECT 1 FROM def))`, e.key],
    [...addOps({ tag, title: cut(e.title, WS_TITLE_MAX - 1), gist: e.gist ?? "", machine: e.text, links: e.links?.filter((l) => prOf(l)) ?? [], key: e.key, by: e.by, ready: e.ready ? [{ text: e.ready, ask: "session" }] : [] }, {}, now), spokeOp(e.key, e.text, now), BUMP]);
  const fresh = "rows" in made, n = Number((fresh ? made.rows[0]! : made.stopped)[0]!.n), id = caseId(p.project, n);
  if (!fresh) {
    const y = await yardOf(p), lead = y && await y.leads(await y.sessions());
    // прежнее слово читают после дела: два повтора рядом оба меняют дело, и опоздавший решает заново — уже по слову первого
    const again = async (f: Full, at: number): Promise<Edit | undefined> => {
      const { c } = f, last = await p.d.first<{ text: string; at: number }>("SELECT text, at FROM events WHERE key = ?", e.key), same = last?.text === e.text, news = !same || last.at < sentAt(f);
      // кончено, под присмотром или слито с другим — какое дело теперь держит ключ, ищут заново
      if (c.n !== n || c.over !== null || c.good !== null) return undefined;
      return { lines: [{ text: `снова — ${cut(e.text.split("\n")[0]!)}`, by: e.by, sys: true }], ...(same ? {} : { set: { machine: onward(c.machine, e.text) } }), ops: news ? [spokeOp(e.key, e.text, at), ...(y && lead ? wordOps(y, f, "word", `${id}: снова — ${e.text}`, at, { lead: lead(goalOf(y.tree, c.tag))?.serial }) : [])] : [] };
    };
    if (!(await revise(p, n, again))) return landed(p, tag, e);
  }
  await p.after(history(p, { msg: "case", kind: fresh ? "case" : "again", n, who: e.by, text: e.title, data: { tag, key: e.key } }).then(() => callPass(p, now)));
  return { id, note: !fresh };
}
/** Событие службы — дело верхней цели, а назван её тег — его. Определение ещё ложится (переезд) — дело встаёт и так. */
export async function event(env: Env, w: Outside, fleet: string, e: ServiceEvent): Promise<{ id: string; note: boolean }> {
  const p = placeOf(env, w, fleet, e.project, e.trace), y = await quietly(p, "событие службы легло без определения Верфи");
  return landed(p, e.to !== undefined && y?.tree.of.has(e.to) ? e.to : TOP, { key: e.key, title: e.people?.title ?? (e.text.split("\n")[0]!.trim() || `событие ${e.key}`), gist: e.people?.gist, ready: e.people?.ready, text: e.text, by: e.by });
}

/** Событие о правке посреди переезда: дел ещё нет или их положат заново, а второй раз его не пришлют. Оно ждёт в записях целиком и по порядку — и пришедшее вслед, пока прежние не разобраны; разбирает
 *  их первым делом ближайший проход (drain): решать о делах, не зная сказанного, нельзя. Ответ — ждёт ли. */
type Late = { pr?: PrEvent; hook?: HookEvent };
async function waits(p: Place, e: Late): Promise<boolean> {
  if (!(await p.d.first("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM def) OR EXISTS (SELECT 1 FROM later)"))) return false;
  await p.d.run("INSERT INTO later (json) VALUES (?)", JSON.stringify(e));
  await callPass(p);
  return true;
}
export async function drain(y: Yard): Promise<void> {
  for (let x; (x = await y.d.first<{ id: number; json: string }>("SELECT id, json FROM later ORDER BY id LIMIT 1")); await y.d.run("DELETE FROM later WHERE id = ?", x.id)) {
    const e = JSON.parse(x.json) as Late;
    try { await (e.pr ? outcome(y, e.pr) : hook(y, e.hook!)); } catch (no) {
      if (!(no instanceof Refusal)) throw no;
      y.w.log.warn("событие ждало конца переезда и не легло", { module: NAME, fleet: y.fleet, project: y.project, event: x.json, ...errFields(no) });
    }
  }
}

const goalWith = (y: Yard, name: string): string => {
  const g = [...y.tree.of.values()].find((x) => x.own.hook === name);
  if (!g) throw new Refusal("no_rule", `цели с адресом ${name} (hook) у Верфи проекта ${y.project} нет`);
  return g.tag;
};
export const hookable = async (env: Env, w: Outside, fleet: string, project: string, name: string): Promise<void> => void goalWith(await acting(placeOf(env, w, fleet, project)), name);
/** Событие на адрес цели. Без ключа, а правка названа — делам этой правки: так об упавших проверках говорит CI; нет таких — дело о ней самой. Ни ключа, ни правки — ключом служит имя адреса. */
export async function hooked(env: Env, w: Outside, fleet: string, e: HookEvent): Promise<{ id?: string }> {
  const p = placeOf(env, w, fleet, e.project, e.trace);
  return (await waits(p, { hook: e })) ? {} : hook(await acting(p), e);
}
async function hook(y: Yard, e: HookEvent): Promise<{ id?: string }> {
  const tag = goalWith(y, e.name), first = e.text.split("\n")[0]!.trim() || `событие ${e.name}`, its = [...new Set((e.links ?? []).map((l) => prOf(l) ?? l))];
  if (!e.key && its.length) { const ns = await stir(y, its, first, e.by, { no: e.text }); if (ns.length) return { id: caseId(y.project, ns[0]!) }; }
  return { id: (await landed(y, tag, { key: e.key ?? [`hook/${e.name}`, ...its].join("/"), title: first, text: e.text, links: e.links, by: e.by })).id };
}
/** Дела с этими правками: строка в хронологию, а сказанное ложится в запись самой правки — и тогда, когда её у дела на время сняли или строку о ней переписали: вернут — слова при ней. no — она
 *  отвечает «нет» этими словами, хотя бы до строки ещё не дошли: идёт приёмка или проверка; иначе GitHub спросят сейчас. Работник ещё не сдал — слово ему, а об исходе — только тому, кто встал ждать со сроком;
 *  сдал, а строки о правках нет — приёмщице и ведущей, а ему скажет следующая задача. Кто ждёт саму правку, поставив себе час, — будят раньше него: решилось (end) или сломалось. Ответ — дела, где
 *  правка названа. Дело, с которым соседнее слили только что, слышит второй раз лишь о тех правках, которых у него ещё не было. */
async function stir(y: Yard, edits: string[], text: string, by: string, { no, end }: { no?: string; end?: "yes" | "no" }): Promise<number[]> {
  const all = await casesBy(y, `${OPEN} AND n IN (SELECT n FROM answers WHERE row IN (SELECT value FROM json_each(?)))`, JSON.stringify(edits));
  const words = no && cut(no.trim().replace(/\s*\n\s*/g, " · "), 1_000), got = new Map<number, string[]>(), hers = new Set<number>(), lead = all.length ? await y.leads(await y.sessions()) : undefined;
  for (const { c } of all) {
    let fresh: string[] = [], mine: string[] = [];
    const at = await revise(y, c.n, (f, now) => {
      const { n } = f.c, open = opened(f), busy = isWork(open);
      fresh = f.c.over === null ? edits.filter((x) => f.answers.has(x) && !got.get(n)?.includes(x)) : [];
      mine = editsOf(f.c.links).filter((x) => fresh.includes(x));
      const row = !busy && deedOf(y.tree, f).ready.some((l) => l.ask === "pr"), waits = mine.length && f.c.tag === null && open?.who === f.c.asker && (end || !!no) ? [soonOp(open, text, now)] : [];
      const tells = mine.length && (words || (end && busy && open!.till !== null)) && !row && !waits.length ? wordOps(y, f, "word", `${caseId(y.project, n)}: ${words ? `${mine.join(", ")}: ${words}` : text}`, now, { lead: lead?.(goalOf(y.tree, f.c.tag))?.serial, later: !busy }) : waits;
      // отказ скажет строка о правках, а сказать сейчас некому или правку на время сняли — проход: до тех пор он неуслышан
      const ops = fresh.flatMap((x) => learntOps(f, x, { ...(words ? { words: [words] } : {}), end, ...(tells.length && mine.includes(x) ? { to: busy ? "work" : "lead" } : {}) }, now));
      if (mine.length) return { lines: [{ text, by, sys: true }], ops: [...ops, ...tells] };
      return ops.length ? { ops } : undefined;
    });
    if (at === undefined) continue;
    got.set(at, [...(got.get(at) ?? []), ...fresh]);
    if (mine.length) hers.add(at);
  }
  if (all.length) await callPass(y);
  return [...hers];
}
/** Час задачи — сейчас: то, чего она ждала, наступило раньше. */
const soonOp = (t: { k: number; or: string | null }, what: string, now: number): Op => ["UPDATE tasks SET till = ?, word = ?, cond = NULL WHERE k = ?", now, sooner(what, t.or), t.k];
const PR_WORD = { merged: "слит", closed: "закрыт без слияния", reopened: "открыт снова", changes: "ревью просит правок" };
export async function pr(env: Env, w: Outside, fleet: string, project: string, e: PrEvent, trace: string): Promise<void> {
  const p = placeOf(env, w, fleet, project, trace), y = (await waits(p, { pr: e })) ? null : await quietly(p, "событие запроса на слияние не дошло до Верфи");
  if (y) await outcome(y, e);
}
/** Исход запроса на слияние. «Закрывает: site-y41» в описании слитого называет дело само, хотя бы прежним номером тикета, а дубль — своё основное: ссылки на запрос у него могло ещё не быть. Дело
 *  тем временем кончилось как «правки не было» — строк о коде никто не спросил: слышит ведущая; стоит под присмотром — их спросят. */
async function outcome(y: Yard, e: PrEvent): Promise<void> {
  const { project } = y, named = e.outcome === "merged" ? [...(e.body ?? "").matchAll(/^Закрывает:(.*)$/gm)].flatMap((m) => m[1]!.split(/[\s,;]+/).filter(Boolean)) : [];
  const lead = named.length ? await y.leads(await y.sessions()) : undefined;
  for (const { n } of named.length ? await y.d.all<{ n: number }>(`${withMain(project, "SELECT n FROM cases WHERE was IN (SELECT value FROM json_each(?1)) OR n IN (SELECT value FROM json_each(?2))")} SELECT n FROM cases WHERE n IN (SELECT n FROM at) AND end IS NOT 'dup'`, JSON.stringify(named), JSON.stringify(named.flatMap((id) => { const at = caseOf(id); return at?.project === project ? at.n : []; }))) : []) await revise(y, n, (f, now) => {
    const { c } = f, id = caseId(project, c.n);
    if (c.tag === null || c.links.some((l) => prOf(l) === e.pr)) return undefined;
    const bare = c.over !== null && c.end !== "dropped" && !c.links.some(isEdit) && wantsEdit(y.tree, { ...c, tag: c.tag }), who = bare ? lead!(goalOf(y.tree, c.tag))?.serial : undefined;
    return { set: { links: [...c.links, e.pr] }, ops: who ? [sayOp(c.n, who, "news", `${id} «${c.title}» сдали как «правки не было», а запрос ${e.pr} его закрывает: строк о коде не спросили. Посмотри правку сама или заведи дело`, now)] : [] };
  });
  if (named.length) await callPass(y);
  const said = (words = "") => `${PR_WORD[e.outcome]}${e.by ? ` (${e.by})` : ""}${words && `: ${words}`}`;
  await stir(y, [e.pr], `запрос ${e.pr} ${said(e.text && cut(e.text))}`, YARD, e.outcome === "changes" ? { no: said(e.text) } : { end: ({ merged: "yes", closed: "no", reopened: undefined } as const)[e.outcome] });
}

/** Ход сессии кончается, а задача в её руках без решения — ход вернуть со словами; сказано уже — задача уходит без ответа. Решение — сдала, назвала срок, идёт
 *  фоновая работа, раздала поручения и ждёт их. С сессией говорит человек — слов нет. Ушла (gone) — что с её задачами, решит проход. */
export async function turn(ctx: Ctx, i: { project: string; serial: string; gone?: string; background?: boolean }): Promise<{ words?: string }> {
  const p = placeIn(ctx, i.project), FROM = "FROM tasks t JOIN cases c ON c.n = t.n WHERE t.over IS NULL AND";
  // в руках — отвезённое и прочитанное. О непрочитанном слов нет: пришедшего под конец хода модель не видит и после возврата, его начнёт следующий ход
  const hers: Op = [`SELECT t.k, t.n, c.title, c.tag, c.asker, t.till, t.told ${FROM} t.sent IS NOT NULL AND t.told <> ${UNREAD} AND t.who = ? ORDER BY t.k`, i.serial];
  let [open, [coming]] = await p.d.batch([
    hers, [`SELECT 1 ${FROM} (t.sent IS NULL OR t.told = ${UNREAD}) AND c.asker IS NOT ?1 AND (t.who = ?1 OR (t.who IS NULL AND c.tag IS NOT NULL)) LIMIT 1`, i.serial],
  ]) as unknown as [{ k: number; n: number; title: string; tag: string | null; asker: string | null; till: number | null; told: number }[], unknown[]];
  if (!open.length && !coming) return {};
  const y = await yardOf(p), sessions = y ? await y.sessions() : [], me = bySerial(sessions, i.serial), now = Date.now();
  if (!y) return {};
  sameMachine(ctx, me?.callsign);
  // взяла ли она задачу и прочла ли, говорит машина
  if (coming && i.gone === undefined) {
    const cases = await casesBy(p, COMING);
    await claim(p, sessions, cases);
    for (const f of cases) if (opened(f)?.who === i.serial) await settle(y, f);
    open = await p.d.all(...hers);
  }
  if (i.gone !== undefined) { ctx.after(callPass(p, now)); return {}; }
  if (!open.length) return {};
  if (me && now < withHuman(me, termsOf(y.tree.top).quiet)) return {};
  const given = !!(await p.d.first(`SELECT n FROM cases WHERE asker = ?1 AND ${OPEN} AND n IN (SELECT n FROM tasks WHERE over IS NULL AND who <> ?1)`, i.serial));
  const held = open.filter((t) => t.till === null && !i.background && !given && t.asker !== i.serial), line = "ход дважды кончился без ответа";
  // о нерешённой говорят один раз; решили с прошлого раза — счёт заново
  const [, marked] = await p.d.batch([
    ["UPDATE tasks SET told = 0 WHERE who = ? AND over IS NULL AND told = 1 AND k NOT IN (SELECT value FROM json_each(?))", i.serial, JSON.stringify(held.map((t) => t.k))],
    ["UPDATE tasks SET told = 1 WHERE k IN (SELECT value FROM json_each(?)) AND who = ? AND over IS NULL AND told = 0 AND till IS NULL RETURNING k", JSON.stringify(held.filter((t) => !t.told).map((t) => t.k)), i.serial],
  ]) as unknown as [unknown, { k: number }[]];
  for (const { k, n } of held.filter((t) => t.told)) await revise(p, n, ({ c, tasks }, at) => {
    const t = tasks.find((x) => x.k === k);
    // тем временем сдала, назвала срок, получила новое или отдали другой — кончать уже нечего
    if (t?.over !== null || t.who !== i.serial || t.told !== 1 || t.till !== null) return undefined;
    return { set: c.tag === null ? { over: at, end: "dropped", answer: `ответа нет: ${line}` } : {}, ops: [overOp(k, "lost", line, at)], lines: [{ text: `${me ? nameOf(i.serial, sessions) : "сессия"}: ${line}`, by: YARD, sys: true }] };
  });
  if (held.length > marked.length) ctx.after(callPass(p, now));
  const fresh = held.filter((t) => marked.some((m) => m.k === t.k));
  return fresh.length ? { words: turnWords((n) => caseId(p.project, n), fresh.map((t) => ({ n: t.n, title: t.title, from: t.asker ? nameOf(t.asker, sessions) : "Верфи" }))) } : {};
}

/** Первая задача дочери — поручением от открывшей её сессии: везёт её проход. word — слово человека, по которому её дали. */
export async function give(ctx: Ctx, i: InputOf<typeof workGive>): Promise<{ id: string }> {
  const p = placeIn(ctx, i.project), y = await acting(p), sessions = await y.everyone(), serial = (c: string) => { const s = sessions.find((x) => x.callsign === c); if (!ours(p, s)) throw new Refusal("not_given", `сессии ${c} в проекте нет`); return s.serial; };
  const asker = serial(i.asker), who = serial(i.to), spoke = await spoken(ctx, sessions, p.project, i.word, i.asker, "в дело"), now = Date.now();
  const r = await p.d.batch([...addOps({ title: i.title, machine: i.text, asker, by: i.asker, human: !!spoke }, { tasks: [{ kind: "do", who, by: asker, text: i.title }], lines: spoke ? [{ by: spoke.by, text: `${i.title} (${spoke.ref})` }] : [] }, now), BUMP]), n = Number(r[0]![0]!.n);
  ctx.after(callPass(p, now).then(() => history(y, { msg: "case", kind: "errand", n, who: i.asker, text: i.title, data: { to: i.to } })));
  return { id: caseId(p.project, n) };
}
/** Что числится за сессией, которая убирает себя. Открытую Верфью она и убирает сама. */
export async function owes(ctx: Ctx, i: { project: string; serial: string }): Promise<{ staff?: boolean; held: { id: string; title: string; how: string }[] }> {
  const p = placeIn(ctx, i.project), y = await yardOf(p), sessions = y ? await y.sessions() : [], me = bySerial(sessions, i.serial);
  await claim(p, sessions, await casesBy(p, COMING));
  const held = await p.d.all<{ n: number; title: string; asker: string | null }>("SELECT DISTINCT c.n, c.title, c.asker FROM tasks t JOIN cases c ON c.n = t.n WHERE t.over IS NULL AND t.who = ?", i.serial);
  if (me?.by === YARD && !held.length) return { staff: true, held: [] };
  return { held: held.map((t) => ({ id: caseId(p.project, t.n), title: t.title, how: t.asker === i.serial ? 'сними: yard_do {do: "drop", ticket, line}' : 'сдай: yard_do {do: "done", ticket, line}' })) };
}

// команда срока: «рано» — молча, спросят снова; «да» и сломанная — час пришёл раньше: дальше решает проход
on(WHEN, async (env, fleet, input, w) => {
  const { project, n } = input as { project: string; n: number }, p = placeOf(env, w, fleet, project), y = await yardOf(p), [f] = await casesBy(p, "n = ?", n), t = f?.tasks.find((x) => x.over === null && x.cond);
  if (!y || !f || !t) return drop(env, fleet, { id: w.id });
  const row = bySerial(await y.sessions(), t.who);
  if (!row) return;
  const r = await ran(w, fleet, p.trace, YARD, { run: t.cond!.run, for: `${COMMAND_MS / 1000}s`, at: `@${machineOf(row.callsign)}`, cwd: row.spec.cwd });
  if ("why" in r) return w.log.warn("команда срока не запущена", { module: NAME, fleet, project, case: caseId(project, n), why: r.why });
  if (r.word === "early") return;
  // не легло: дело тем временем сменили — команду спросят снова через её шаг
  const out = r.word === "pass" ? told(r.out) : [r.end, told(r.out)].filter(Boolean).join(": ");
  if (await edit(p, f.c, { ops: [soonOp(t, `условие ${r.word === "pass" ? "выполнено раньше срока" : "сломано"}${out ? `: ${out}` : ""}`, w.now)] }, w.now)) await callPass(p, w.now);
});

// Что приходит Верфи со стороны: событие службы и адреса с секретом — делом цели, исход запроса на слияние — вопросом тем, кто его ждёт; конец хода сессии.
import { askerOf, bySerial, caseId, caseOf, type InputOf, machineOf, prOf, Refusal, TOP, type workGive, type WsWhen, WS_TITLE_MAX, YARD } from "@sb/protocol";
import type { Ctx, Env, Outside } from "../../env.ts";
import { ran, told } from "../../machine.ts";
import type { Op } from "../../records.ts";
import { drop, on } from "../clock/contract.ts";
import type { PrEvent } from "../github/contract.ts";
import { type HookEvent, sameMachine, type ServiceEvent, spoken } from "../work/contract.ts";
import { acting, add, addOps, answerOp, BUMP, callPass, casesBy, claim, COMING, cut, deedOf, edit, type Full, goalOf, history, lineOps, NAME, nameOf, OPEN, ours, overOp, type Place, placeIn, placeOf, quietly, reask, revise, sayOp, UNREAD, WHEN, withHuman, withMain, wordOps, type Yard, yardOf } from "./base.ts";
import { settle } from "./calls.ts";
import { answered, isWork, keyOf, opened } from "./flow.ts";
import { isEdit, termsOf, wantsEdit } from "./tree.ts";
import { turnWords } from "./words.ts";
import { sentAt } from "./world.ts";

/** Событие по ключу: пока его дело — или то, с которым его слили, — не сделано, повтор — строка в нём; сделали тем временем — беда вернулась, и событие новое. tag — чья цель. */
export async function landed(p: Place, tag: string, e: { key: string; title: string; gist?: string; ready?: string; text: string; links?: string[]; by: string }): Promise<{ id: string; note: boolean }> {
  const now = Date.now(), made = await add(p, { tag, title: cut(e.title, WS_TITLE_MAX - 1), gist: e.gist ?? "", machine: e.text, links: e.links?.filter((l) => prOf(l)) ?? [], key: e.key, by: e.by, ready: e.ready ? [{ text: e.ready, ask: "session" }] : [] }, { stop: [`${withMain(p.project, "SELECT n FROM cases WHERE key = ?")} SELECT n FROM cases WHERE n IN (SELECT n FROM at) AND ${OPEN} AND good IS NULL`, e.key] }, now);
  const fresh = "n" in made, n = fresh ? made.n : made.was;
  if (!fresh && "stopped" in (await p.d.batchUnless(["SELECT 1 FROM cases WHERE n = ? AND (over IS NOT NULL OR good IS NOT NULL)", n], [...lineOps(n, [{ text: `снова — ${cut(e.text.split("\n")[0]!)}`, by: e.by, sys: true }], now), ["UPDATE cases SET moved = ? WHERE n = ?", now, n], BUMP]))) return landed(p, tag, e);
  await p.after(history(p, { msg: "case", kind: fresh ? "case" : "again", n, who: e.by, text: e.title, data: { tag, key: e.key } }).then(() => callPass(p, now)));
  return { id: caseId(p.project, n), note: !fresh };
}
/** Событие службы — дело верхней цели, а назван её тег — его. Определение ещё ложится (переезд) — дело встаёт и так. */
export async function event(env: Env, w: Outside, fleet: string, e: ServiceEvent): Promise<{ id: string; note: boolean }> {
  const p = placeOf(env, w, fleet, e.project, e.trace), y = await quietly(p, "событие службы легло без определения Верфи");
  return landed(p, e.to !== undefined && y?.tree.of.has(e.to) ? e.to : TOP, { key: e.key, title: e.people?.title ?? (e.text.split("\n")[0]!.trim() || `событие ${e.key}`), gist: e.people?.gist, ready: e.people?.ready, text: e.text, by: e.by });
}

const goalWith = (y: Yard, name: string): string => {
  const g = [...y.tree.of.values()].find((x) => x.own.hook === name);
  if (!g) throw new Refusal("no_rule", `цели с адресом ${name} (hook) у Верфи проекта ${y.project} нет`);
  return g.tag;
};
export const hookable = async (env: Env, w: Outside, fleet: string, project: string, name: string): Promise<void> => void goalWith(await acting(placeOf(env, w, fleet, project)), name);
/** Событие на адрес цели. Со ссылками и без ключа — делам, где правка названа: так об упавших проверках говорит CI. Иначе — дело цели; ключ не назван — им служит имя
 *  адреса: пока дело открыто, повтор — строка в нём. */
export async function hooked(env: Env, w: Outside, fleet: string, e: HookEvent): Promise<{ id?: string }> {
  const y = await acting(placeOf(env, w, fleet, e.project, e.trace)), tag = goalWith(y, e.name), first = e.text.split("\n")[0]!.trim() || `событие ${e.name}`;
  if (!e.key && e.links?.length) { const ns = await stir(y, new Set(e.links.map((l) => prOf(l) ?? l)), first, e.by, { no: first }); if (ns.length) return { id: caseId(y.project, ns[0]!) }; }
  return { id: (await landed(y, tag, { key: e.key ?? `hook/${e.name}`, title: first, text: e.text, links: e.links, by: e.by })).id };
}
/** Правки, названные в словах, — целиком: #7 — не часть #70. */
const namedIn = (words: string): string[] => words.match(/[A-Za-z0-9-]+\/[\w.-]+#[1-9]\d*/g) ?? [];
/** Дела с этой правкой: строка в хронологию; строку «готово» о ней спрашивают сейчас, а названо no — она отвечает «нет» этими словами, хотя бы до неё ещё не дошли: идёт приёмка
 *  или проверка. Строки нет или работник ещё не сдал — слово делу. Кто ждёт саму правку, поставив себе час, — будят раньше него: решилось (over) или сломалось. */
async function stir(y: Yard, prs: ReadonlySet<string>, text: string, by: string, { no, over }: { no?: string; over?: boolean }): Promise<number[]> {
  const its = ({ c }: Full) => c.over === null && c.links.some((l) => prs.has(prOf(l) ?? l)), all = (await casesBy(y, `${OPEN} AND links <> '[]'`)).filter(its);
  // «нет» о правках — по строке на событие, и в каждой названа своя: слили её или закрыли — снято сказанное о ней, а о другой остаётся
  const words = no?.replace(/\s+/g, " "), event = words && (namedIn(words).some((pr) => prs.has(pr)) ? words : `${[...prs].join(", ")}: ${words}`);
  const landed: number[] = [], lead = all.length ? await y.leads(await y.sessions()) : undefined;
  for (const { c: { n } } of all) if (await revise(y, n, (f, now) => {
    if (!its(f)) return undefined;
    const sent = sentAt(f), open = opened(f), { ready, answers } = deedOf(y.tree, f), rows = isWork(open) ? [] : ready.flatMap((l): Op[] => {
      const row = keyOf(l), a = answers.get(row), had = a?.word === "no" && a.at >= sent ? a.text.split("\n") : [];
      if (askerOf(l.ask).kind !== "pr" || (a?.word === "yes" && a.at >= sent)) return [];
      if (event) return [answerOp(n, row, answered(a, "no", [...had.filter((x) => x !== event), event].slice(-12).join("\n"), now, sent))];
      const other = had.filter((x) => !namedIn(x).some((pr) => prs.has(pr))).join("\n");
      return a ? [answerOp(n, row, other ? { ...a, text: other } : { ...a, at: 0 })] : [];
    });
    const waits = f.c.tag === null && open?.who === f.c.asker && (over || !!no) ? [soonOp(open, text, now)] : [];
    return { lines: [{ text, by, sys: true }], ops: [...rows, ...waits, ...(no && !rows.length && !waits.length ? wordOps(y, f, "word", `${caseId(y.project, n)}: ${no}`, now, { lead: lead?.(goalOf(y.tree, f.c.tag))?.serial }) : [])] };
  })) landed.push(n);
  if (landed.length) await callPass(y);
  return landed;
}
/** Час задачи — сейчас: то, чего она ждала, наступило раньше. */
const soonOp = (t: { k: number; or: string | null }, what: string, now: number): Op => ["UPDATE tasks SET till = ?, word = ?, cond = NULL WHERE k = ?", now, `${what} (на срок было: ${t.or})`, t.k];
const PR_WORD = { merged: "слит", closed: "закрыт без слияния", reopened: "открыт снова", changes: "ревью просит правок" };
/** Исход запроса на слияние. «Закрывает: site-y41» в описании слитого называет дело само, а дубль — своё основное: ссылки на запрос у него могло ещё не быть. Дело тем временем кончилось как «правки
 *  не было» — строк о коде никто не спросил: слышит ведущая; стоит под присмотром — их спросят. */
export async function pr(env: Env, w: Outside, fleet: string, project: string, e: PrEvent, trace: string): Promise<void> {
  const p = placeOf(env, w, fleet, project, trace), y = await quietly(p, "событие запроса на слияние не дошло до Верфи");
  if (!y) return;
  const named = e.outcome === "merged" ? [...(e.body ?? "").matchAll(/^Закрывает:(.*)$/gm)].flatMap((m) => m[1]!.split(/[\s,;]+/)).flatMap((id) => { const at = caseOf(id); return at?.project === project ? at.n : []; }) : [];
  const lead = named.length ? await y.leads(await y.sessions()) : undefined;
  for (const { n } of named.length ? await y.d.all<{ n: number }>(`${withMain(project, "SELECT value FROM json_each(?)")} SELECT n FROM cases WHERE n IN (SELECT n FROM at) AND end IS NOT 'dup'`, JSON.stringify(named)) : []) await revise(y, n, (f, now) => {
    const { c } = f;
    if (c.tag === null || c.links.some((l) => prOf(l) === e.pr)) return undefined;
    const bare = c.over !== null && c.end !== "dropped" && !c.links.some(isEdit) && wantsEdit(y.tree, { tag: c.tag, ...(c.place ? { place: c.place } : {}), ready: c.ready }), who = bare ? lead!(goalOf(y.tree, c.tag))?.serial : undefined;
    // приёмка ещё впереди или идёт — и о новой правке: принятое до неё спросят снова, а та, что смотрит, узнаёт сейчас
    const open = c.over === null ? [...reask(y.tree, f, [e.pr]), ...(opened(f)?.kind === "judge" ? wordOps(y, f, "word", `${caseId(project, n)} «${c.title}»: назвали правку ${e.pr}`, now, {}) : [])] : [];
    return { set: { links: [...c.links, e.pr] }, ops: who ? [sayOp(n, who, "news", `${caseId(project, n)} «${c.title}» сдали как «правки не было», а запрос ${e.pr} его закрывает: строк о коде не спросили. Посмотри правку сама или заведи дело`, now)] : open };
  });
  if (named.length) await callPass(y);
  const text = `запрос ${e.pr} ${PR_WORD[e.outcome]}${e.by ? ` (${e.by})` : ""}${e.text ? `: ${cut(e.text)}` : ""}`; await stir(y, new Set([e.pr]), text, YARD, { ...(e.outcome === "changes" ? { no: text } : {}), over: e.outcome === "merged" || e.outcome === "closed" });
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
  const held = open.filter((t) => t.till === null && !i.background && !given && t.asker !== i.serial), late = held.filter((t) => t.told), fresh = held.filter((t) => !t.told), line = "ход дважды кончился без ответа", ks = (all: typeof open) => JSON.stringify(all.map((t) => t.k)), IN = "k IN (SELECT value FROM json_each(?))";
  await p.d.batch([
    ["UPDATE tasks SET told = 0 WHERE who = ? AND over IS NULL AND told = 1", i.serial], [`UPDATE tasks SET told = 1 WHERE ${IN}`, ks(fresh)],
    ...late.flatMap((t): Op[] => [overOp(t.k, "lost", line, now), ...lineOps(t.n, [{ text: `${me ? nameOf(i.serial, sessions) : "сессия"}: ${line}`, by: YARD, sys: true }], now), ...(t.tag === null ? [["UPDATE cases SET over = ?, end = 'dropped', answer = ? WHERE n = ? AND over IS NULL", now, `ответа нет: ${line}`, t.n] as Op] : [])]),
    ...(late.length ? [BUMP] : []),
  ]);
  if (late.length) ctx.after(callPass(p, now));
  return fresh.length ? { words: turnWords((n) => caseId(p.project, n), fresh.map((t) => ({ n: t.n, title: t.title, from: t.asker ? nameOf(t.asker, sessions) : "Верфи" }))) } : {};
}

/** Первая задача дочери — поручением от открывшей её сессии: везёт её проход. word — слово человека, по которому её дали. */
export async function give(ctx: Ctx, i: InputOf<typeof workGive>): Promise<{ id: string }> {
  const p = placeIn(ctx, i.project), y = await acting(p), sessions = await y.sessions(), serial = (c: string) => { const s = sessions.find((x) => x.callsign === c); if (!ours(p, s)) throw new Refusal("not_given", `сессии ${c} в проекте нет`); return s.serial; };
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
  const r = await ran(w, fleet, p.trace, YARD, { ...(t.cond as WsWhen), at: `@${machineOf(row.callsign)}`, cwd: row.spec.cwd });
  if ("why" in r) return w.log.warn("команда срока не запущена", { module: NAME, fleet, project, case: caseId(project, n), why: r.why });
  if (r.word === "early") return;
  // не легло: дело тем временем сменили — команду спросят снова через её шаг
  const out = r.word === "pass" ? told(r.out) : [r.end, told(r.out)].filter(Boolean).join(": ");
  if (await edit(p, f.c, { ops: [soonOp(t, `условие ${r.word === "pass" ? "выполнено раньше срока" : "сломано"}${out ? `: ${out}` : ""}`, w.now)] }, w.now)) await callPass(p, w.now);
});

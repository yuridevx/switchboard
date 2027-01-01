// Действие на Верфи — yard.do: завести дело, дать задачу, сдать, сказать, переписать, снять. Вызов пишет только своё — дело и задачи; что из этого следует, решает
// проход: его зовут следом.
import { askerOf, bySerial, caseId, caseOf, type InputOf, kindOf, type OutputOf, Refusal, type SessionRow, takesMessages, termMs, TOP, utcWord, type YardDo, yardDo } from "@sb/protocol";
import { type Bound, type Ctx, handle } from "../../env.ts";
import type { Op } from "../../records.ts";
import { set } from "../clock/contract.ts";
import { keyless, loop, notesOf, similar, spoken } from "../work/contract.ts";
import { add, after, answerOp, callPass, type Case, casesBy, claim, cut, edit, editOps, type Edit, type Fresh, type Full, goalOf, held, history, idle, nameOf, OPEN, ours, overOp, said, sayOp, seatName, type Seated, type Task, taskOp, timers, WHEN, wordOps, type Yard, yardIn } from "./base.ts";
import { caughtUp, pastOf } from "./calls.ts";
import { answered, isWork, opened } from "./flow.ts";
import { rowOf } from "./read.ts";
import { type Goal, isEdit, numbersIn, seatOf, upward, wantsEdit } from "./tree.ts";
import { kept, was } from "./words.ts";
import { sentAt } from "./world.ts";

type Input = InputOf<typeof yardDo>;
type Answer = OutputOf<typeof yardDo>;
/** Кто вызвал: who — чем он записан в задачах: сессия — постоянным номером, человек — адресом. */
type Me = { addr: string; human: boolean; who: string };
type Call = { i: Input; ctx: Ctx; y: Yard; sessions: SessionRow[]; /** час действия: позже всего, что было в деле, когда его прочли, — иначе слово сочли бы сказанным до задачи */ now: number; me: Me; /** слово человека: кто сказал и чем начинается */ spoke?: { by: string; words: string; ref: string }; lead: (g: Goal) => Seated | undefined };

const bad = (why: string) => new Refusal("bad_input", why);
const need = <T>(v: T | undefined, why: string): T => { if (v === undefined) throw bad(why); return v; };
const stale = (id: string) => new Refusal("changed", `дело ${id} изменилось, пока шла правка: перечитай его — yard_get {ticket} — и повтори`);

function meIn({ ctx, y, sessions }: Pick<Call, "ctx" | "y" | "sessions">): Me {
  const { addr, person } = ctx.who, kind = kindOf(addr);
  if (kind === "person" || kind === "device") return { addr: person, human: true, who: person };
  const row = sessions.find((s) => s.callsign === addr);
  if (!row?.serial) throw new Refusal("no_session", `сессии ${addr} в картине флота нет`);
  if (!ours(y, row)) throw new Refusal("forbidden", `сессия ${addr} — не из проекта ${y.project}`);
  return { addr, human: false, who: row.serial };
}
/** Ведёт ли вызвавший дело: ведущая цели, места правки или любой цели выше; человек — всегда, и словом, которое привела сессия. */
const leads = ({ y, me, lead, spoke }: Call, c: Pick<Case, "tag" | "place">): boolean => me.human || !!spoke || [...upward(goalOf(y.tree, c.tag)), ...(c.place ? upward(seatOf(y.tree, c.place) ?? y.tree.top) : [])].some((g) => lead(g)?.serial === me.who);
function mayLead(c: Call, f: Full, what: string): void {
  if (leads(c, f.c) || (f.c.by === c.me.addr && !f.tasks.length)) return;
  throw new Refusal("not_yours", `${what} дело ${caseId(c.y.project, f.c.n)} может ведущая цели или места, те, что выше, и человек (его слово — word), а завёвшая — пока его не начали. Остальные дописывают: do "say"`);
}
async function load(c: Call, id: string): Promise<Full> {
  const { y } = c, at = caseOf(id);
  if (!at || (at.project && at.project !== y.project)) throw new Refusal("no_ticket", `дела ${id} в проекте ${y.project} нет: номер дела — y41`);
  const [f] = await casesBy(y, "n = ?", at.n);
  if (!f) throw new Refusal("no_ticket", `дела ${id} нет`);
  c.now = Math.max(c.now, after(f));
  return f;
}
/** Дело, с которым пришли. Новых слов о нём — задачи, срока, слова ведущей — она ещё не прочла: вызов писала без них, и его не исполняют, каким бы он ни был. Поэтому срок бывает только
 *  у отвезённой задачи, и новых слов он не затрёт. */
async function enter(c: Call, why: string): Promise<Full> {
  const { y, sessions, me } = c, f = await load(c, need(c.i.ticket, why));
  await claim(y, sessions, [f]);
  if (await caughtUp(y, sessions, f, me.who)) return f;
  throw new Refusal("changed", `вызов не исполнен: о ${caseId(y.project, f.c.n)} есть новые слова, они придут тебе вводом. Прочти их; если вызов уже о них — повтори его`);
}
/** Открытая задача вызвавшего; вопрос человеку — его: ответил он сам или (word) его слово принесла сессия. */
const mine = (c: Call, f: Full, word = false): Task | undefined => f.tasks.findLast((t) => t.over === null && (t.who === c.me.who || ((c.me.human || (word && !!c.spoke)) && t.kind === "ask")));
/** Слово тем, чью задачу сняли: иначе доделывали бы её впустую. Сессия ещё открывается — её узнают по месту. heir — кто делает дальше: ему придёт новая. */
const released = (c: Call, f: Full, text: string, heir?: string | null): Op[] =>
  f.tasks.flatMap((t) => (t.over === null && t.kind !== "ask" && t.who !== c.me.who && t.who !== heir ? [sayOp(f.c.n, t.who ?? seatName(c.y.project, f, t), "stop", text, c.now)] : []));

/** Кому дают задачу: сессии проекта, которая работает или уложена самой Верфью, не ведущей. */
function doer(c: Call, to: string): string {
  const row = c.sessions.find((s) => s.callsign === to);
  if (kindOf(to) !== "session") throw bad(`to — позывной сессии проекта${c.i.do === "task" ? " или human" : ""}: ${to} — не он`);
  if (!ours(c.y, row)) throw new Refusal("not_given", `${to}: такой сессии в проекте нет`);
  if (row.state === "stopped" ? held(row) : !takesMessages(row.state)) throw new Refusal("not_given", `${to}: она ${row.state === "failed" ? "упала" : "остановлена"}`);
  const led = [c.y.tree.top, ...c.y.tree.of.values()].find((g) => row.serial !== c.me.who && (g === c.y.tree.top || g.own.lead) && c.lead(g)?.serial === row.serial);
  if (led) throw new Refusal("not_given", `${to} ведёт цель «${led.tag}», задач она не берёт: заведи дело в её цели — do "case", tag: "${led.tag}"`);
  return row.serial;
}
/** Строки «готово»: ответчик должен существовать; у числа открытое дело одно. */
async function checked(c: Call, ready: Input["ready"], self?: number): Promise<void> {
  const { y } = c;
  for (const l of ready ?? []) {
    const a = askerOf(l.ask);
    if (a.kind === "check" && !y.def.checks[a.name]) throw bad(`проверки ${a.name} в определении нет${Object.keys(y.def.checks).length ? `: есть ${Object.keys(y.def.checks).join(", ")}` : ""}`);
    if (a.kind === "number" && !y.def.numbers[a.name]) throw bad(`числа ${a.name} в определении нет`);
    if (a.kind === "case") await load(c, a.id);
  }
  if (self === undefined) return;
  // кольцо: дело, которого ждут, само ждёт этого — прямо или через другие
  const waits = (all: Input["ready"]) => (all ?? []).flatMap((l) => { const a = askerOf(l.ask), n = a.kind === "case" ? caseOf(a.id)!.n : undefined; return n === undefined ? [] : [caseId(y.project, n)]; }), me = caseId(y.project, self), mine = waits(ready);
  const path = mine.length ? loop(new Map((await casesBy(y, OPEN)).map((f) => [caseId(y.project, f.c.n), waits(f.c.ready)])), me, mine) : null;
  if (path) throw bad(`дела ждали бы друг друга вечно: ${path.join(" → ")}`);
}
/** Открытое дело о том же числе: второго не заводят. */
const sameNumber = (ready: Input["ready"], self = 0): Op | undefined => (numbersIn(ready ?? []).length
  ? [`SELECT n FROM cases WHERE ${OPEN} AND n <> ? AND EXISTS (SELECT 1 FROM json_each(cases.ready) x WHERE json_extract(x.value, '$.ask') IN (SELECT value FROM json_each(?)))`, self, JSON.stringify(ready!.map((l) => l.ask).filter((a) => a.startsWith("number:")))] : undefined);
const one = (y: Yard, n: number) => new Refusal("same_number", `об этом числе уже открыто ${caseId(y.project, n)}: допиши туда — do "say", а нужна работа — do "task" с этим ticket`);
/** Ведущая дела: ей говорят то, что некому делать. */
const leadOf = (c: Call, f: Full): string | undefined => c.lead(goalOf(c.y.tree, f.c.tag))?.serial;
/** Слово о деле, которое никто не делает, работой само не станет: сказавшая это знает. У кого в деле своя задача, у кого оно — ожидание себе или вопрос, тем говорить незачем. */
function unheard(c: Call, f: Full): NonNullable<Answer["notes"]> {
  const { tag, over, asker } = f.c, last = f.tasks.findLast(isWork)?.who, lead = leadOf(c, f);
  if (mine(c, f) || (tag === null && (!last || last === asker)) || !idle(c.y.tree, f, c.now)) return [];
  return [{ sign: "некому", text: `${over === null ? "работа сдана, и делать дело сейчас некому" : "дело кончено"}: ${tag !== null && lead && lead !== c.me.who ? "слово услышит ведущая" : "слова не услышит никто"}. Нужна работа — ${over !== null && tag !== null ? 'заведи дело: do "case"' : 'скажи, что сделать: do "task" с ticket'}` }];
}

const termIn = ({ i, now }: Call): { till: number; or: string } | undefined => {
  if ((i.in === undefined) !== (i.or === undefined)) throw bad("срок — час и что тогда: in и or вместе");
  return i.in === undefined ? undefined : { till: now + termMs(i.in), or: i.or! };
};
const spokenLine = ({ i, spoke }: Call): NonNullable<Edit["lines"]> => (spoke ? [{ by: spoke.by, text: `${i.line ?? i.gist ?? "слово человека"} (${spoke.ref})` }] : []);

/** Что вышло: номер, состояние и замечания. Записи сделаны — дальше решает проход. */
async function done(c: Call, n: number, { notes: mine = [], ...more }: Partial<Answer> = {}): Promise<Answer> {
  const { y, ctx, i, spoke, now } = c, [f] = await casesBy(y, "n = ?", n), row = rowOf(y, f!, c.sessions, now), notes = [...mine, ...notesOf({ title: i.title, gist: i.gist, line: i.line, or: i.or })];
  ctx.after(callPass(y, now).then(() => said(y)));
  return { id: row.id, state: row.state, step: row.step, ...(spoke ? { said: { by: spoke.by, text: cut(spoke.words, 120) } } : {}), ...(notes.length ? { notes } : {}), ...more };
}
/** Команда срока: её спрашивают своим правилом, пока срок стоит. */
const watch = (c: Call, n: number): void => { const { when } = c.i, { y } = c; if (when) c.ctx.after(set(y.env, y.fleet, { id: `${timers(y.project)}when/${n}`, kind: WHEN, every: termMs(when.every), input: { project: y.project, n } })); };
const log = (c: Call, n: number, kind: string, text: string, data: Record<string, unknown> = {}) => c.ctx.after(history(c.y, { msg: "case", kind, n, who: c.me.addr, text, data }));

const ACTIONS: Record<YardDo, (c: Call) => Promise<Answer>> = {
  async case(c) {
    const { i, y, me, spoke, now, sessions } = c, title = need(i.title, "делу нужен заголовок: title"), { tree } = y;
    if (i.tag !== undefined && !tree.of.has(i.tag)) throw bad(`цели ${i.tag} нет; есть: ${[...tree.of.keys()].join(", ")}`);
    if (i.to === "human") throw bad('человеку дают не дело, а вопрос: do "task", to: "human", options, in и or');
    await checked(c, i.ready);
    const who = i.to === undefined ? null : doer(c, i.to), tag = i.tag ?? (i.place ? seatOf(tree, i.place)?.tag : undefined) ?? TOP, after = i.in === undefined ? null : now + termMs(i.in);
    const made = await add(y, { tag, title, gist: i.gist, machine: i.machine, ready: i.ready, pace: i.pace, place: i.place ?? null, links: i.links, who, by: me.addr, human: me.human || !!spoke, urgent: !!i.urgent, after },
      { stop: sameNumber(i.ready), lines: [...(i.line && !spoke ? [{ by: me.addr, text: i.line }] : []), ...spokenLine(c)] }, now);
    if (!("n" in made)) throw one(y, made.was);
    log(c, made.n, "case", title, { tag });
    const like = similar(title, i.gist ?? "", (await casesBy(y, `${OPEN} AND tag IS NOT NULL AND n <> ?`, made.n)).map((f) => ({ ...f, title: f.c.title, gist: f.c.gist }))).map((f) => rowOf(y, f, sessions, now));
    return done(c, made.n, like.length ? { similar: like } : {});
  },

  async task(c) {
    const { i, y, me, spoke } = c, term = termIn(c), human = i.to === "human", text = [i.title, i.gist, i.line].filter(Boolean).join(". ") || undefined;
    // слова человека не ждут: вопрос — со сроком и тем, что сделают без ответа; просил показать сам — его словом
    if (human && !term && !spoke && !me.human) throw bad("вопрос человеку — с in и or: до какого часа он открыт и что ты сделаешь без ответа. Просил показать сам — word");
    if (i.when && (!term || me.human)) throw bad("when — к своему сроку: час, раньше которого команда может ответить, и что тогда, — in и or");
    if (i.ticket === undefined) {
      const title = need(i.title, "задаче нужен заголовок: title"), to = need(i.to, 'кому: to — позывной сессии, "human" или свой'), self = to === me.addr;
      if (self && !term) throw bad("задача себе — для ожидания: назови час (in) и что тогда (or)");
      if (term && !self && !human) throw bad("срок поручению назовёт та, у кого оно");
      if (me.human && !human && !self) throw bad("человек пишет сессии сам — сообщением");
      const who = human ? "human" : self ? me.who : doer(c, to), what: Fresh = { kind: human ? "ask" : "do", who, by: me.who, text: title, ...(i.options ? { options: i.options } : {}), ...term, ...(i.when ? { cond: i.when } : {}) };
      const made = await add(y, { title, gist: [i.gist, i.line].filter(Boolean).join(". "), machine: i.machine, links: i.links, asker: me.who, by: me.addr, human: !!spoke }, { tasks: [what], lines: spokenLine(c) }, c.now);
      const n = (made as { n: number }).n;
      log(c, n, human ? "question" : self ? "wait" : "errand", title, { to });
      watch(c, n);
      return done(c, n);
    }
    const f = await enter(c, ""), id = caseId(y.project, f.c.n), { now } = c;
    // поручение вернулось не тем — той же сессии ещё раз
    if (f.c.tag === null) {
      if (f.c.asker !== me.who && !me.human) throw new Refusal("not_yours", `поручение ${id} даёт заново только та, кто его дала`);
      const last = f.tasks.at(-1)!, words = need(text, "что не так: title или line"), who = i.to && !human ? doer(c, i.to) : last.who;
      if (!(await edit(y, f.c, { set: { over: null, end: null }, ops: [...f.tasks.filter((t) => t.over === null).map((t) => overOp(t.k, "lost", null, now)), taskOp(f.c.n, { kind: last.kind, who, by: me.who, text: words, ...term }, now), ...released(c, f, `${id} «${f.c.title}»: поручение отдали другой, не доделывай`, who)], lines: [{ by: me.addr, text: words }] }, now))) throw stale(id);
      return done(c, f.c.n);
    }
    mayLead(c, f, "дать задачу в деле");
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} кончено: заведи новое — do "case"`);
    const words = need(text, "что сделать: title или line"), open = f.tasks.filter((t) => t.over === null).map((t) => overOp(t.k, "lost", "дали другую", now));
    // названной больше нет, а новую не назвали — делает работник
    const named = i.to && !human ? doer(c, i.to) : bySerial(c.sessions, f.c.who)?.serial ?? null, heir = human ? undefined : named ?? f.tasks.findLast(isWork)?.who ?? null;
    const e: Edit = human
      ? { ops: [...open, taskOp(f.c.n, { kind: "ask", who: "human", by: me.who, text: words, ...(i.options ? { options: i.options } : {}), ...term }, now)] }
      : { set: { decided: now, after: null, good: null, bid: words, who: named }, ops: [...open, ["UPDATE answers SET noes = 0 WHERE n = ?", f.c.n]] };
    const stop = released(c, f, `${id} «${f.c.title}»: ${human ? `у человека спросили: «${words}». Остановись: дело ждёт ответа, дальше придёт новой задачей` : "задачу дали другую, эту не доделывай"}`, heir);
    if (!(await edit(y, f.c, { ...e, ops: [...e.ops!, ...stop], lines: [{ by: me.addr, text: words }, ...spokenLine(c)] }, now))) throw stale(id);
    log(c, f.c.n, "task", words, { to: i.to });
    return done(c, f.c.n);
  },

  async done(c) {
    const { i, y, me, sessions } = c, f = await enter(c, "какую задачу: ticket"), { now } = c, id = caseId(y.project, f.c.n), t = mine(c, f, true), ask = t?.kind === "ask", by = (ask && c.spoke?.by) || me.addr;
    if (f.c.over !== null) throw new Refusal("closed", `${id} уже кончено`);
    if (!t) {
      // человек принимает дело целиком, не дожидаясь строк; сессии сдать нечего
      if (!me.human && !c.spoke) throw new Refusal("not_yours", `у тебя нет открытой задачи в ${id}${opened(f)?.who ? `: она у ${nameOf(opened(f)!.who!, sessions)}` : ""}. Сказать своё — do "say"`);
      const who = c.spoke?.by ?? by, words = i.line ?? "принято", errand = f.c.tag === null;
      if (!(await edit(y, f.c, { set: { over: now, end: "done", ...(errand ? { answer: `человек закрыл: ${words}` } : {}) }, ops: [...f.tasks.filter((x) => x.over === null).map((x) => overOp(x.k, "done", null, now)), ...released(c, f, `${id} «${f.c.title}»: человек закрыл — ${words}. Делать дальше не нужно`)], lines: [{ by: who, text: words }] }, now))) throw stale(id);
      log(c, f.c.n, "over", f.c.title, { tag: f.c.tag, way: "human", since: f.c.since });
      return done(c, f.c.n);
    }
    if (i.no && !i.line) throw bad("«нет» — со словами: line — почему");
    const links = [...new Set([...f.c.links, ...(i.links ?? [])])], work = t.kind === "do" || t.kind === "plan", errand = f.c.tag === null;
    if (work && !errand && !i.no && t.kind === "do" && i.links === undefined && !f.c.links.some(isEdit) && wantsEdit(y.tree, { tag: f.c.tag!, ...(f.c.place ? { place: f.c.place } : {}), ready: f.c.ready }))
      throw bad('назови правку: links — "владелец/репозиторий#номер" или "владелец/репозиторий@коммит"; правки не было — links: []. Без неё строки о коде не спросят');
    const line = i.line ?? (ask ? "да" : ""), lines: NonNullable<Edit["lines"]> = [{ by, text: `${i.no ? (work ? "не выходит" : "нет") : work ? "сдала" : "да"}${line ? ` — ${line}` : ""}` }], ops = [overOp(t.k, i.no ? "no" : "done", line || null, now), ...(ask ? [["UPDATE tasks SET who = ? WHERE k = ?", c.spoke?.by ?? me.who, t.k] as Op] : [])];
    if (t.row) ops.push(answerOp(f.c.n, t.row, answered(f.answers.get(t.row), i.no ? "no" : "yes", line, now, sentAt(f))));
    const said = [i.no ? "не выходит" : "", line, i.machine].filter(Boolean).join(": ") || "сделано", over = errand ? { over: now, end: (i.no ? "dropped" : "done") as Case["end"], answer: said } : {};
    // ответ человека на вопрос дела — той, кто спросила, и той, кто дело делает; ответ по поручению отвезёт проход
    if (ask && !t.row && !errand) for (const [who, kind] of [[t.by, "news"], ["", "word"]] as const) if (who !== me.who) ops.push(sayOp(f.c.n, who, kind, `${id} «${f.c.title}»: человек ответил — ${said}`, now));
    if (!(await edit(y, f.c, { set: { ...over, ...(i.links?.length ? { links } : {}), ...(i.machine ? { machine: [f.c.machine, i.machine].filter(Boolean).join("\n") } : {}) }, ops, lines }, now))) throw stale(id);
    log(c, f.c.n, i.no ? "no" : "done", line, { tag: f.c.tag, task: t.kind, ...(work && !errand && !links.some(isEdit) ? { bare: true } : {}) });
    return done(c, f.c.n);
  },

  async say(c) {
    const { i, y, me } = c, f = await enter(c, "о каком деле: ticket"), { now } = c, id = caseId(y.project, f.c.n), term = termIn(c), t = mine(c, f);
    if (!i.line && !term && !c.spoke && !i.links?.length) throw bad("сказать нечего: line, links, срок (in и or) или word");
    if (term && (!t || me.human)) throw new Refusal("not_yours", `срок называют своей открытой задаче; отложить дело ${id} — do "edit" с in`);
    if (i.when && !term) throw bad("when — к сроку: in и or");
    const lines: NonNullable<Edit["lines"]> = [...(i.line && !c.spoke ? [{ by: me.addr, text: i.line }] : []), ...spokenLine(c), ...(term ? [{ by: me.addr, text: `ждёт до ${utcWord(term.till)}: ${term.or}` }] : [])];
    const ops: Op[] = t ? [["UPDATE tasks SET heard = ?, told = 0, line = coalesce(?, line) WHERE k = ?", now, i.line ?? null, t.k], ...(term ? [["UPDATE tasks SET till = ?, word = ?, cond = ? WHERE k = ?", term.till, term.or, i.when ? JSON.stringify(i.when) : null, t.k] as Op] : [])] : [];
    if (i.line) ops.push(...wordOps(y, f, leads(c, f.c) || f.c.asker === me.who ? "word" : "note", `${id} «${f.c.title}»: ${c.spoke?.by ?? me.addr} — ${i.line}`, now, { by: me.who, lead: leadOf(c, f) }));
    // правка, названная до сдачи: с этого часа слова GitHub и CI о ней идут сюда
    if (!(await edit(y, f.c, { set: i.links?.length ? { links: [...new Set([...f.c.links, ...i.links])] } : {}, ops, lines }, now))) throw stale(id);
    if (term) watch(c, f.c.n);
    return done(c, f.c.n, { notes: i.line ? unheard(c, f) : [] });
  },

  async edit(c) {
    const { i, y, me } = c, f = await enter(c, "какое дело: ticket"), { now } = c, id = caseId(y.project, f.c.n);
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} кончено`);
    if (f.c.tag === null ? f.c.asker !== me.who && !me.human : (mayLead(c, f, "переписать"), false)) throw new Refusal("not_yours", `поручение ${id} переписывает та, кто его дала`);
    if (i.tag !== undefined && !y.tree.of.has(i.tag)) throw bad(`цели ${i.tag} нет; есть: ${[...y.tree.of.keys()].join(", ")}`);
    await checked(c, i.ready, f.c.n);
    const busy = sameNumber(i.ready, f.c.n), taken = busy && (await y.d.first<{ n: number }>(...busy));
    if (taken) throw one(y, taken.n);
    const set: NonNullable<Edit["set"]> = Object.fromEntries((["title", "gist", "ready", "tag", "place", "pace", "links"] as const).flatMap((k) => (i[k] !== undefined ? [[k, i[k]]] : [])));
    if (i.urgent !== undefined) set.urgent = i.urgent;
    if (i.in !== undefined) set.after = now + termMs(i.in);
    if (!Object.keys(set).length) throw bad("переписать нечего: title, gist, ready, tag, place, pace, links, in, urgent");
    // правка ведущей — её решение: строки спрашивают снова, круги считают заново
    const what = Object.keys(set).map((k) => ({ title: "заголовок", gist: "суть", ready: "«готово»", tag: "цель", place: "место", pace: "сроки", links: "ссылки", urgent: "срочность", after: "час" })[k]).join(", ");
    // у кого задача уже в руках, той прежние слова врут; следующей придут новые, а не делает дело никто — решать ведущей
    const open = opened(f), anew = i.line || ((open && open.kind !== "ask") || idle(y.tree, f, now) ? set.title ?? set.gist ?? set.ready ?? set.place : undefined) !== undefined;
    const word = anew ? wordOps(y, f, "word", `${id} «${f.c.title}»: ${me.addr} переписала — ${what}${i.line ? `: ${i.line}` : ""}. Как теперь — yard_get {ticket: "${id}"}`, now, { by: me.who, lead: leadOf(c, f) }) : [];
    if (!(await edit(y, f.c, { set: { ...set, decided: now }, ops: [["UPDATE answers SET noes = 0 WHERE n = ?", f.c.n], ...word], lines: [{ by: me.addr, text: `переписала: ${what}${i.line ? ` — ${i.line}` : ""}`, sys: !i.line }, ...spokenLine(c)] }, now))) throw stale(id);
    log(c, f.c.n, "edit", what, { tag: set.tag ?? f.c.tag });
    return done(c, f.c.n, { notes: anew || set.after !== undefined ? unheard(c, f) : [] });
  },

  async drop(c) {
    const { i, y, me } = c, f = await enter(c, "какое дело: ticket"), id = caseId(y.project, f.c.n), why = need(i.line, "снять — со строкой line: кто решил и почему");
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} уже кончено`);
    if (f.c.tag !== null) mayLead(c, f, "снять"); else if (f.c.asker !== me.who && !me.human) throw new Refusal("not_yours", `поручение ${id} снимает та, кто его дала`);
    const into = i.into === undefined ? undefined : await load(c, i.into), { now } = c;
    if (into && (into.c.n === f.c.n || into.c.over !== null)) throw bad(`слить можно с другим открытым делом, а ${i.into} — нет`);
    // дубль отдаёт основному свои строки, ссылки и хронологию: кто делает основное, для дубля — пришедшая. Сданное или сделанное возвращается в работу: беда та же — значит, её ещё чинить
    const had = new Set(into?.c.ready.map((l) => l.text)), more = f.c.ready.filter((l) => !had.has(l.text)), past = into ? kept(await pastOf(y, f.c, now)) : [];
    const whole = [`слито ${id} «${f.c.title}» — ${why}`, f.c.gist, more.length && `к «готово» прибавилось: ${more.map((l) => l.text).join("; ")}`].filter(Boolean).join(". "), moved: Op[] = into ? [
      ...editOps(into.c.n, { set: { ready: [...into.c.ready, ...more], links: [...new Set([...into.c.links, ...f.c.links])], machine: [into.c.machine, f.c.machine].filter(Boolean).join("\n"), ...(idle(y.tree, into, now) ? { bid: `в дело влито ${id} «${f.c.title}»: сделай и это`, decided: now } : {}) }, lines: [{ by: me.addr, text: whole }, ...past.map((l) => ({ by: l.by, text: `(${id}) ${l.text}` }))] }, now),
      ...wordOps(y, into, "word", `${caseId(y.project, into.c.n)} «${into.c.title}»: ${me.addr} — ${whole}${past.length ? `\n${was(past, "О нём говорили")}` : ""}`, now, { by: me.who }),
    ] : [];
    // поручение снимает не давшая — она ждёт ответа
    const told = f.c.tag === null && f.c.asker !== me.who ? { answer: `снято: ${why}` } : {};
    if (!(await edit(y, f.c, { set: { over: now, end: into ? "dup" : "dropped", ...told, ...(into ? { links: [...f.c.links, caseId(y.project, into.c.n)] } : {}) }, ops: [...f.tasks.filter((t) => t.over === null).map((t) => overOp(t.k, "lost", "дело снято", now)), ...released(c, f, `${id} «${f.c.title}» снято: ${why}. Делать его больше не нужно`), ...moved], lines: [{ by: me.addr, text: `${into ? `слила с ${caseId(y.project, into.c.n)}` : "сняла"} — ${why}` }, ...spokenLine(c)] }, now, into?.c))) throw stale(into ? `${id} или ${i.into}` : id);
    log(c, f.c.n, "drop", why, { tag: f.c.tag, end: into ? "dup" : "dropped" });
    return done(c, f.c.n);
  },
};

export const actHandlers: Bound[] = [
  handle(yardDo, async (raw, ctx) => {
    const y = await yardIn(ctx, raw.project ?? (raw.ticket ? caseOf(raw.ticket)?.project : undefined)), sessions = await y.sessions(), now = Date.now();
    const i = await keyless(ctx, y.project, raw, "на Верфи"), me = meIn({ ctx, y, sessions }), spoke = await spoken(ctx, sessions, y.project, i.word, me.human ? undefined : me.addr, "в дело");
    return ACTIONS[i.do]({ i, ctx, y, sessions, now, me, spoke, lead: await y.leads(sessions) });
  }),
];

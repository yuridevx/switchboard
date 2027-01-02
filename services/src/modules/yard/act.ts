// Действие на Верфи — yard.do: завести дело, дать задачу, сдать, сказать, переписать, снять. Вызов пишет только своё — дело и задачи; что из этого следует, решает
// проход: его зовут следом.
import { askerOf, bySerial, caseId, caseOf, type InputOf, kindOf, type OutputOf, prOf, type ReadyLine, Refusal, type SessionRow, takesMessages, termMs, TOP, utcWord, YARD, type YardDo, yardDo } from "@sb/protocol";
import { type Bound, type Ctx, handle } from "../../env.ts";
import type { Op } from "../../records.ts";
import { prOutcome } from "../github/contract.ts";
import { keyless, loop, notesOf, similar, spoken } from "../work/contract.ts";
import { add, after, answerOp, askText, broughtOps, BUMP, callPass, type Case, casesBy, claim, cut, deedOf, edit, editOps, type Edit, type Fresh, freshIn, type Full, goalOf, held, history, idle, nameOf, onto, OPEN, ours, overOp, said, saidOps, sayOp, seatName, type Seated, settledOp, type Task, taskOp, UNREAD, whens, wordOps, type Yard, yardIn } from "./base.ts";
import { machineText, pastOf, report, unread } from "./calls.ts";
import { answered, isWork, keyOf, lastWork, opened, SAID, saidOf, sentAt, unsettled } from "./flow.ts";
import { rowOf } from "./read.ts";
import { badPlan, type Goal, isEdit, leadOf as leadGoal, lostRows, numbersIn, rowsOf, seatOf, upward, wantsEdit } from "./tree.ts";
import { kept, was } from "./words.ts";
import { doerOf, ENDS, endsIn, mainOf } from "./world.ts";

type Input = InputOf<typeof yardDo>;
type Answer = OutputOf<typeof yardDo>;
/** Кто вызвал: who — чем он записан в задачах: сессия — постоянным номером, человек — адресом. */
type Me = { addr: string; human: boolean; who: string };
type Call = { i: Input; ctx: Ctx; y: Yard; sessions: SessionRow[]; /** час действия: позже всего, что было в деле, когда его прочли, — иначе слово сочли бы сказанным до задачи */ now: number; me: Me; /** слово человека: кто сказал и чем начинается */ spoke?: { by: string; words: string; ref: string }; lead: (g: Goal) => Seated | undefined; /** на чём ещё стоит решение: сверят той же операцией, что и запись */ stops: Op[] };

const bad = (why: string) => new Refusal("bad_input", why);
const need = <T>(v: T | undefined, why: string): T => { if (v === undefined) throw bad(why); return v; };
/** Записать решённое о деле f, а с ним — и о деле into. То, на чём решали, тем временем сменилось — отказ. */
async function write({ y, now, stops }: Call, f: Full, e: Edit, into?: Full): Promise<void> {
  if (!(await edit(y, f.c, e, now, { also: into?.c, stops }))) throw new Refusal("changed", `дело ${[f, ...(into ? [into] : [])].map((x) => caseId(y.project, x.c.n)).join(" или ")} изменилось, пока шла правка: перечитай его — yard_get {ticket} — и повтори`);
}

/** Что берёт действие what сверх общего. Лишнее — отказ, а не тишина: этих слов никто бы не прочёл. Пустое слов не несёт — его модели шлют и без нужды. */
function takes({ i }: Call, what: string, ...took: (keyof Input)[]): void {
  const extra = (Object.keys(i) as (keyof Input)[]).filter((k) => i[k] && !(Array.isArray(i[k]) && !i[k].length) && !["do", "project", "ticket", "word", "machine", ...took].includes(k));
  if (extra.length) throw bad(`${what} не берёт ${extra.join(", ")}: скажи это в line, подробности — в machine`);
}
/** Подробности вызова — в часть для машин: её получит и пришедшая на дело. */
const details = ({ i }: Call, f: Full) => (i.machine ? { machine: [f.c.machine, i.machine].filter(Boolean).join("\n") } : {});

function meIn({ ctx, y, sessions }: Pick<Call, "ctx" | "y" | "sessions">): Me {
  const { addr, person } = ctx.who, kind = kindOf(addr);
  if (kind === "person" || kind === "device") return { addr: person, human: true, who: person };
  const row = sessions.find((s) => s.callsign === addr);
  if (!row?.serial) throw new Refusal("no_session", `сессии ${addr} в картине флота нет`);
  if (!ours(y, row)) throw new Refusal("forbidden", `сессия ${addr} — не из проекта ${y.project}`);
  return { addr, human: false, who: row.serial };
}
/** Ведёт ли вызвавший дело: ведущая цели, места правки или любой цели выше; человек — всегда, и словом, которое привела сессия. Её слово
 *  читают раньше, чем действуют, соседское — к сведению; прав это не даёт: править, снять и передать дело может любая сессия проекта. */
const leads = ({ y, me, lead, spoke }: Call, c: Pick<Case, "tag" | "place">): boolean => me.human || !!spoke || [...upward(goalOf(y.tree, c.tag)), ...(c.place ? upward(seatOf(y.tree, c.place) ?? y.tree.top) : [])].some((g) => lead(g)?.serial === me.who);
async function load(c: Call, id: string): Promise<Full> {
  const { y } = c, at = caseOf(id);
  if (!at || (at.project && at.project !== y.project)) throw new Refusal("no_ticket", `дела ${id} в проекте ${y.project} нет: номер дела — y41`);
  const [f] = await casesBy(y, "n = ?", at.n);
  if (!f) throw new Refusal("no_ticket", `дела ${id} нет`);
  c.now = Math.max(c.now, after(f));
  return f;
}
/** Действуют над основным: дубля уже нет, там его делают, там о нём и говорят. В строке «готово» дубль назвать можно — ждать будут основного. */
function alive({ y }: Call, f: Full): Full {
  if (f.c.end === "dup") throw new Refusal("closed", `${caseId(y.project, f.c.n)} слито с ${f.c.links[0]}: там его делают, там о нём и говорят — назови этот номер`);
  return f;
}
/** Дело, с которым пришли, и новое о нём — задача, срок, слово ведущей, — чего вызвавшая ещё не прочла. Не отвезено — отказ: срок бывает только у отвезённой задачи, и новых слов он не затрёт. */
async function come(c: Call, why: string): Promise<{ f: Full; news: { words: string[]; key: string; ops: Op[] } }> {
  const { y, sessions, me } = c, f = alive(c, await load(c, need(c.i.ticket, why)));
  await claim(y, sessions, [f]);
  const news = await unread(y, sessions, f, me.who);
  if (!news) throw new Refusal("changed", `вызов не исполнен: о ${caseId(y.project, f.c.n)} есть новые слова, они придут тебе вводом. Прочти их; если вызов уже о них — повтори его`);
  return { f, news };
}
const TWICE = "Они придут и вводом: второй раз их не исполняй";
/** Отдавали ли уже эти слова ответом на такое же действие; нет — с этого мига отдали. Считают по действию: соседний вызов того же шага написан до ответа и слов не видел. */
async function shown({ i, y, now }: Call, key: string): Promise<boolean> {
  const id = `seen/${i.do}/${key}`, was = !!(await y.d.first("SELECT 1 FROM calls WHERE id = ?", id));
  if (!was) await y.d.run("INSERT INTO calls (id, at) VALUES (?, ?)", id, now);
  return was;
}
/** То же для действия, которое решает: писали его без новых слов, и его не исполняют. Слова — в самом отказе: повтор пишут уже с ними, и он проходит. */
async function enter(c: Call, why: string): Promise<Full> {
  const { f, news: { words, key, ops } } = await come(c, why);
  if (!words.length) return f;
  if (await shown(c, key)) { await c.y.d.batch([...ops, BUMP]); return f; }
  throw new Refusal("changed", `вызов не исполнен: о ${caseId(c.y.project, f.c.n)} есть новые слова — прочти их; если вызов уже о них — повтори его. ${TWICE}.\n\n${words.join("\n\n")}`);
}
/** Открытая задача вызвавшей. */
const mine = (c: Call, f: Full): Task | undefined => f.tasks.find((t) => t.over === null && t.who === c.me.who);
const questionOf = (f: Full): Task | undefined => f.tasks.find((t) => t.over === null && t.kind === "ask");
/** Вопрос, на который отвечает человек — сам или словом, что принесла сессия. Ответ — на тот, что он видел: назван другой или решённый — отказ с тем, чем он кончился. */
function answering({ i, me }: Call, f: Full): Task {
  const open = questionOf(f), was = f.tasks.find((t) => t.k === i.question && t.kind === "ask" && t.over !== null);
  if (open && open.k === i.question) return open;
  const how = was && `вопрос «${was.text}» уже решён: ${was.line ?? "снят"}`;
  throw new Refusal(i.question === undefined ? "bad_input" : "changed", me.human ? how ?? (open ? `сейчас спрашивают «${open.text}»` : "этого вопроса уже нет") : [
    how ?? (i.question === undefined && open && "ответ — на вопрос: назови его номер, question"),
    open ? `сейчас спрашивают «${open.text}» — question: ${open.k}` : "сейчас человека ни о чём не спрашивают",
    'сказать его слово — do "say"; своя задача — без word; он принял дело целиком — all: true',
  ].filter(Boolean).join("; "));
}
/** Человек сказал о деле и ни на что не ответил: согласием его молчание уже не станет. Его спрашивали, или делать дело некому — слова тем, кто решает, и держат их вопросы; дело делают — слышит и
 *  исполнит работница. Спросили о готовом или сделанное сдано — слова о готовом. Открыт вопрос — спросившая слышит его сейчас; вопрос только что сняли и ещё не задали снова — писал он всё равно о
 *  нём. still — слова о том, что вопрос ещё открыт; anew — его тут же переписали, и номер у него уже другой. */
function overheard(c: Call, f: Full, text: string, anew = false): { ops: Op[]; still?: string } {
  const { i, me, now, y: { tree } } = c, last = f.tasks.at(-1), live = f.c.over === null || f.c.tag === null, q = questionOf(f) ?? (last?.kind === "ask" && last.end === "lost" && live ? last : undefined);
  if (!(me.human || c.spoke) || !i.line || !live) return { ops: [] };
  const ops = [...(q || idle(tree, f, now) ? [SAID.own] : []), ...((q && saidOf(q.row) === SAID.row) || (handed(f) && lastWork(f)!.kind === "do") ? [SAID.row] : [])].flatMap((key) => saidOps(tree, f, key, i.line!, now));
  if (!q) return { ops };
  const still = `Вопрос «${q.text}» человеку ${q.over === null ? "ещё открыт, но сам" : "сняли; зададут снова — сам"} собою уже не решится. ${RESOLVE(anew || q.over !== null ? undefined : q.k)}`;
  return { still, ops: [...ops, ...askers(c, f, q).map((who) => sayOp(f.c.n, who, "news", `${text}\n${still}`, now))] };
}
/** Кому, кроме вызвавшей, знать, что человек сказал о вопросе q: спросившей, а о вопросе дела — и нынешней ведущей: прежнюю могла сменить другая, а дело — перейти другой цели. */
const askers = (c: Call, f: Full, q: Task): string[] => [...new Set([q.by, f.c.tag === null ? YARD : leadOf(c, f) ?? YARD])].filter((who) => who !== YARD && who !== c.me.who);
const RESOLVE = (k?: number) => `Это был ответ — сдай его: do "done", question: ${k ?? "номер из yard_get"}, word; не ответ — реши сама`;
/** Сказать о чужой правке дела f: what — что и почему. Давшей поручение — сейчас; ведущей цели — поводом ближайшей сводки: сотню правок она прочтёт одним письмом; tags — чьи цели это задело. more — и
 *  той, кто дело делает или принимает, с этими подробностями; ожидание себе и вопрос человеку держит сама давшая. Себе не говорят. */
function spread({ y, me, now, lead }: Call, f: Full, what: string, more?: string, tags = [f.c.tag]): Op[] {
  const { n, tag, asker, title } = f.c, text = `${caseId(y.project, n)} «${title}»: ${me.addr} — ${what}`, alone = tag === null && (f.tasks.findLast(isWork)?.who ?? asker) === asker;
  // одна ведущая — одна весть, хотя бы её самой ещё и не открыли
  const goals = [...new Map(tags.map((t) => { const g = goalOf(y.tree, t); return [leadGoal(g).tag, g]; })).values()];
  const boss = tag === null ? (asker && asker !== me.who ? [sayOp(n, asker, "news", text, now)] : []) : goals.flatMap((g) => (lead(g)?.serial === me.who ? [] : [sayOp(n, g.tag, "edit", text, now)]));
  return [...(more === undefined || alone ? [] : wordOps(y, f, "word", text + more, now, { by: me.who })), ...boss];
}
/** Снять у дела f всё открытое — задачу, приёмку, вопрос человеку, — и сказать тем, у кого оно: иначе доделывали бы впустую, а спросившая ждала бы ответа. line — почему снято; text — слова тем, кто
 *  держит; instead — чем заменён вопрос. Сессия ещё открывается — её узнают по месту. heir — кто делает дальше: ему придёт новая. Давшей поручение скажут о нём самом. */
const lift = (c: Call, f: Full, line: string | null, text: string, { heir, instead = text, end = "lost" }: { heir?: string | null; instead?: string; end?: "lost" | "done" } = {}): Op[] =>
  f.tasks.flatMap((t) => (t.over !== null ? [] : [overOp(t.k, end, line, c.now), ...(t.kind === "ask" ? (t.row || t.by === c.me.who || (f.c.tag === null && t.by === f.c.asker) ? [] : [sayOp(f.c.n, t.by, "news", `Вопрос человеку «${t.text}» снят. ${instead}`, c.now)])
    : t.who !== c.me.who && t.who !== heir && !(f.c.tag === null && t.who === f.c.asker) ? [sayOp(f.c.n, t.who ?? seatName(c.y.project, f, t), "stop", text, c.now)] : [])]));
/** Сдано: замысел или работа, и сейчас дела не делает никто — его принимают, о нём спросили, оно ждёт рук или стоит под присмотром. */
const handed = (f: Full): boolean => !isWork(opened(f)) && lastWork(f)?.end === "done";
/** Вернуть дело в работу словами words: открытое у него снято (off), круги считают заново. who — кому: прежней названной больше нет — работнику. */
const rework = (c: Call, f: Full, words: string, off: Op[], who = bySerial(c.sessions, f.c.who)?.serial ?? null): { set: NonNullable<Edit["set"]>; ops: Op[] } => ({ set: { decided: c.now, bid: onto(f, words), who }, ops: [...off, ["UPDATE answers SET noes = 0 WHERE n = ?", f.c.n]] });
/** Вопрос человеку — вместо того, на который он не ответил: видит он один новый, прежний остаётся в хронологии. О прежнем он говорил — срока нет и у нового: молчание не решит и его. */
const asking = ({ i, me }: Call, f: Full, text: string, term: ReturnType<typeof termIn>): Fresh => ({ kind: "ask", who: "human", by: me.who, text, ...(i.options ? { options: i.options } : {}), ...(unsettled(f, null) === undefined ? term : {}) });
/** Что знать спросившей: прежнего вопроса человек уже не видит, а часа, в который она без ответа сделает по-своему, не будет. */
const askNotes = (f: Full): Partial<Answer> => {
  const said = unsettled(f, null), old = questionOf(f);
  const notes = [...(old && !old.row ? [{ sign: "вопрос заменён", text: `человек видит только новый, прежнего — «${cut(askText(f, old))}» — уже нет. Без прежнего новый непонятен — спроси ещё раз, целиком` }] : []), ...(said === undefined ? [] : [{ sign: "срока нет", text: `Человек о деле сказал «${cut(said)}»: молчание его — не согласие, и срока у вопроса нет. ${RESOLVE()}` }])];
  return notes.length ? { notes } : {};
};

/** Человек говорил о дубле f, да не ответил, а у основного into ему открыт вопрос: сам собою не решится и он. Кому это знать и какими словами. */
function silenced(c: Call, f: Full, into: Full): { who?: string; text: string } | undefined {
  const q = handed(into) ? undefined : questionOf(into), said = unsettled(f, null);
  return q && said ? { who: q.by === YARD ? leadOf(c, into) : q.by, text: `${caseId(c.y.project, into.c.n)} «${into.c.title}»: о влитом «${f.c.title}» человек сказал «${cut(said)}», поэтому и вопрос «${q.text}» сам собою теперь не решится. ${RESOLVE(q.k)}` } : undefined;
}

/** Кому дают задачу: сессии проекта, которая работает или уложена самой Верфью, — ведущей тоже. */
function doer(c: Call, to: string): string {
  const row = c.sessions.find((s) => s.callsign === to);
  if (kindOf(to) !== "session") throw bad(`to — позывной сессии проекта${c.i.do === "task" ? " или human" : ""}: ${to} — не он`);
  if (!ours(c.y, row)) throw new Refusal("not_given", `${to}: такой сессии в проекте нет`);
  if (row.fresh ?? (row.state === "stopped" ? held(row) : !takesMessages(row.state))) throw new Refusal("not_given", `${to}: ${row.fresh ? "это папка" : row.state === "failed" ? "она упала" : "она остановлена"}`);
  return row.serial;
}
/** Строки «готово»: ответчик должен существовать; у числа открытое дело одно. */
async function checked(c: Call, ready: Input["ready"], self?: number): Promise<void> {
  const { y } = c;
  for (const l of ready ?? []) {
    const a = askerOf(l.ask), wrong = badPlan(l);
    if (wrong) throw bad(`ready, «${l.text}»: ${wrong}`);
    if (a.kind === "check" && !y.def.checks[a.name]) throw bad(`проверки ${a.name} в определении нет${Object.keys(y.def.checks).length ? `: есть ${Object.keys(y.def.checks).join(", ")}` : ""}`);
    if (a.kind === "number" && !y.def.numbers[a.name]) throw bad(`числа ${a.name} в определении нет`);
    if (a.kind === "case") await load(c, a.id);
  }
  if (self !== undefined) await ringless(c, ready ?? [], self);
}
/** Строки «готово» дела self, с которым сливают дело dup: строку одного о другом снимают — само себя дело ждать не может, — а кольцо длиннее — отказ: дело, которого ждут, само ждёт этого —
 *  прямо, через другие или через слитое. Кто кого ждёт, решают по всем делам разом: сменилось любое — решают заново. */
async function ringless({ y, stops }: Call, ready: ReadyLine[], self: number, dup?: number): Promise<ReadyLine[]> {
  const cased = (all: ReadyLine[]) => all.flatMap((l) => { const a = askerOf(l.ask); return a.kind === "case" ? caseOf(a.id)!.n : []; });
  if (!cased(ready).length) return ready;
  const [rows, open, [rev]] = await y.d.batch([ENDS(y.project, cased(ready)), ["SELECT n, ready FROM cases WHERE over IS NULL"], ["SELECT n FROM rev"]]) as unknown as [Parameters<typeof endsIn>[0], { n: number; ready: string }[], { n: number }[]], ends = endsIn(rows), id = (n: number) => caseId(y.project, n);
  stops.push(["SELECT 1 FROM rev WHERE n <> ?", rev!.n]);
  if (dup !== undefined) ends.set(dup, { n: dup, over: 0, end: "dup", links: [id(self)], ready: [] });
  const waits = (all: ReadyLine[]) => cased(all).map((n) => id(mainOf(ends, n))), left = dup === undefined ? ready : ready.filter((l) => !waits([l]).includes(id(self)));
  const path = loop(new Map(open.map((x) => [id(x.n), waits(JSON.parse(x.ready) as ReadyLine[])])), id(self), waits(left));
  if (path) throw bad(`дела ждали бы друг друга вечно: ${path.join(" → ")}`);
  return left;
}
/** Ссылка дела — правка, и запрос есть: названная не по форме сошла бы за «правки не было», и дело кончилось бы без приёмки, а запроса, которого нет, ждали бы сутки. GitHub не ответил — принята:
 *  спросит её строка. */
async function vetted({ y }: Call, links: string[] = [], had: string[] = []): Promise<void> {
  for (const l of links.filter((x) => !had.includes(x))) {
    if (!isEdit(l)) throw bad(`ссылка ${l} — не правка: «владелец/репозиторий#номер» или «владелец/репозиторий@коммит»; прочее — словами в line`);
    const [repo, n] = (prOf(l) ?? "").split("#");
    if (n) await prOutcome({ env: y.env, fleet: y.fleet, fetch: y.w.fetch }, repo!, Number(n)).catch((e: unknown) => { if (e instanceof Refusal && e.word === "no_pr") throw bad(`ссылка ${l}: ${e.why}`); });
  }
}
/** Открытое дело о том же числе: второго не заводят. */
const sameNumber = (ready: Input["ready"], self = 0): Op | undefined => (numbersIn(ready ?? []).length
  ? [`SELECT n FROM cases WHERE ${OPEN} AND n <> ? AND EXISTS (SELECT 1 FROM json_each(cases.ready) x WHERE json_extract(x.value, '$.ask') IN (SELECT value FROM json_each(?)))`, self, JSON.stringify(ready!.map((l) => l.ask).filter((a) => a.startsWith("number:")))] : undefined);
const one = (y: Yard, n: number) => new Refusal("same_number", `об этом числе уже открыто ${caseId(y.project, n)}: допиши туда — do "say", а нужна работа — do "task" с этим ticket`);
/** Ведущая дела: ей говорят то, что некому делать. */
const leadOf = (c: Call, f: Full): string | undefined => c.lead(goalOf(c.y.tree, f.c.tag))?.serial;
/** Слово о деле, которое никто не делает, работой само не станет: сказавшая это знает. У кого в деле своя задача, у кого оно — ожидание себе или вопрос, тем говорить незачем. */
function unheard(c: Call, f: Full): NonNullable<Answer["notes"]> {
  const { tag, over, asker } = f.c, last = f.tasks.findLast(isWork)?.who, boss = tag === null ? asker : leadOf(c, f), hers = boss && boss !== c.me.who;
  if (mine(c, f) || (tag === null && (!last || last === asker)) || !idle(c.y.tree, f, c.now)) return [];
  return [{ sign: "некому", text: `${over === null ? "делать дело сейчас некому" : "дело кончено"}: ${hers ? `слово услышит ${tag === null ? "давшая" : "ведущая"}` : "слова не услышит никто"}${over !== null && tag !== null ? '. Нужна работа — заведи дело: do "case"' : '. Нужна работа — скажи, что сделать: do "task" с ticket'}` }];
}

const isSmall = (f: Full): boolean => f.c.ready.some((l) => l.only);
/** Строки «готово» дубля f — свои, его цели и места, — которых нет у основного into: сами они не переходят, нужные впишет та, что слила. Число цели называют, лишь когда основное
 *  мелкое (only) и строк цели у него нет: прочим его дают их цели, а названное своей строкой дело заняло бы его у всех. Ждать самого себя основному незачем. */
function untaken({ y }: Call, f: Full, into: Full): ReadyLine[] {
  const rows = (x: Case) => rowsOf(y.tree, { ...x, tag: x.tag! }), same = (l: ReadyLine) => [l.ask, l.text, l.plan, l.code].join(), has = new Set(rows(into.c).map(same)), small = isSmall(into);
  return rows(f.c).flatMap(({ from, only: _, ...l }) => { const a = askerOf(l.ask); return has.has(same(l)) || (from && a.kind === "number" && !small) || (a.kind === "case" && caseOf(a.id)!.n === into.c.n) ? [] : [l]; });
}
/** Дубль f отдаёт делу into своё: ссылки, части для машин, хронологию, место, срочность, просьбу человека и его слова, час, раньше которого не начинать; кто делает основное, для дубля —
 *  пришедшая. Сданное — его как раз принимают, о нём спросили человека, оно под присмотром — возвращается в работу сразу: беда та же — значит, её ещё чинить, и круги считают заново. Ведущая
 *  основного узнаёт об этом. */
async function merged(c: Call, f: Full, into: Full, why: string): Promise<Op[]> {
  const { i, y, me, now } = c, { c: old } = into, { n } = old, id = caseId(y.project, f.c.n), head = `${caseId(y.project, n)} «${old.title}»: ${me.addr} — `;
  // «готово» основного прежнее; лишь строка, что ждала самого дубля, снимается: ждать больше нечего
  const ready = await ringless(c, old.ready, n, f.c.n), left = untaken(c, f, into);
  const past = kept(await pastOf(y, f.c, now)), machine = [f.c.after !== null && f.c.after > now && `начать просили не раньше ${utcWord(f.c.after)}`, Object.keys(f.c.pace).length && `сроки были свои: ${JSON.stringify(f.c.pace)}`, f.c.place && old.place && f.c.place !== old.place && `место правки было ${f.c.place}`, await machineText(y, f.c), f.c.machine, i.machine].filter(Boolean).join("\n");
  const whole = [`слито ${id} «${f.c.title}» — ${why}`, ready.length < old.ready.length && "строка, что его ждала, снята", left.length && `его «готово» сюда не перешло: ${left.map((l) => l.text).join("; ")}`].filter(Boolean).join(". "), full = [f.c.gist, machine].filter(Boolean).join("\n");
  const hush = silenced(c, f, into), poured = `в дело влито ${id} «${f.c.title}»`, again = handed(into) ? rework(c, into, `${poured}: сделай и это`, lift(c, into, poured, `${caseId(y.project, n)} «${old.title}»: ${poured}, и работа пойдёт дальше. Приёмку не доделывай: о готовом спрошу заново`, { instead: `${caseId(y.project, n)} «${old.title}»: ${poured}, сперва сделают и его` })) : undefined;
  return [
    ...editOps(n, {
      set: { ready, links: [...new Set([...old.links, ...f.c.links])], machine: [old.machine, full && `${id} «${f.c.title}»: ${full}`].filter(Boolean).join("\n"), place: old.place ?? f.c.place, urgent: old.urgent || f.c.urgent, human: old.human || f.c.human, ...again?.set },
      // слова человека о дубле и записи о его правках переносят как есть: что из них в силе, решат строки и вопросы основного
      lines: [{ by: me.addr, text: whole }, ...past.map((l) => ({ by: l.by, text: `(${id}) ${l.text}` }))], ops: [...(again?.ops ?? [["UPDATE answers SET noes = 0 WHERE n = ?", n]]), ...Object.values(SAID).flatMap((key) => { const no = f.answers.get(key); return no ? saidOps(y.tree, into, key, no.text, now) : []; }), ...broughtOps(into, f, now), ...(hush?.who && hush.who !== me.who ? [sayOp(n, hush.who, "news", hush.text, now)] : [])],
    }, now),
    // и той, кто слила сама: в дубле говорили и другие
    ...wordOps(y, into, "word", [head + whole, full, past.length && was(past, "О нём говорили")].filter(Boolean).join("\n"), now, {}),
    ...(leadGoal(goalOf(y.tree, old.tag)) === leadGoal(goalOf(y.tree, f.c.tag)) ? [] : spread(c, into, whole)),
  ];
}

const termIn = ({ i, now }: Call): { till: number; or: string } | undefined => {
  if ((i.in === undefined) !== (i.or === undefined)) throw bad("срок — час и что тогда: in и or вместе");
  return i.in === undefined ? undefined : { till: now + termMs(i.in), or: i.or! };
};
/** Срок нужен вопросу человеку и ожиданию себе: без него их не кончит молчание. Чужой задаче его назовёт та, у кого она. */
function dated({ spoke, me }: Call, term: ReturnType<typeof termIn>, whose: "human" | "self" | "other"): void {
  // слова человека не ждут: вопрос — со сроком и тем, что сделают без ответа; просил показать сам — его словом
  if (whose === "human" && !term && !spoke && !me.human) throw bad("вопрос человеку — с in и or: до какого часа он открыт и что ты сделаешь без ответа. Просил показать сам — word");
  if (whose === "self" && !term) throw bad("задача себе — для ожидания: назови час (in) и что тогда (or)");
  if (whose === "other" && term) throw bad("срок задаче назовёт та, у кого она");
}
const spokenLine = ({ i, spoke }: Call): NonNullable<Edit["lines"]> => (spoke ? [{ by: spoke.by, text: `${i.line ?? i.gist ?? "слово человека"} (${spoke.ref})` }] : []);

/** Что вышло: номер, состояние и замечания. Записи сделаны — дальше решает проход. */
async function done(c: Call, n: number, { notes: mine = [], ...more }: Partial<Answer> = {}): Promise<Answer> {
  const { y, ctx, i, spoke, now } = c, [f] = await casesBy(y, "n = ?", n), row = rowOf(y, f!, c.sessions, now), notes = [...mine, ...notesOf({ title: i.title, gist: i.gist, line: i.line, or: i.or })];
  ctx.after(callPass(y, now).then(() => said(y)));
  return { id: row.id, state: row.state, step: row.step, ...(spoke ? { said: { by: spoke.by, text: cut(spoke.words, 120) } } : {}), ...(notes.length ? { notes } : {}), ...more };
}
/** Команда срока: её спрашивают своим правилом, пока срок стоит. */
const watch = ({ i, y, ctx }: Call, n: number): void => { if (i.when) ctx.after(whens(y, [{ n, cond: i.when }])); };
const log = (c: Call, n: number, kind: string, text: string, data: Record<string, unknown> = {}) => c.ctx.after(history(c.y, { msg: "case", kind, n, who: c.me.addr, text, data }));

const ACTIONS: Record<YardDo, (c: Call) => Promise<Answer>> = {
  async case(c) {
    takes(c, "case", "title", "gist", "ready", "pace", "place", "links", "line", "urgent", "tag", "to", "in");
    const { i, y, me, spoke, now, sessions } = c, title = need(i.title, "делу нужен заголовок: title"), { tree } = y;
    if (i.tag !== undefined && !tree.of.has(i.tag)) throw bad(`цели ${i.tag} нет; есть: ${[...tree.of.keys()].join(", ")}`);
    if (i.to === "human") throw bad('человеку дают не дело, а вопрос: do "task", to: "human", options, in и or');
    await checked(c, i.ready);
    await vetted(c, i.links);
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
    takes(c, `task${i.ticket === undefined ? "" : " с ticket"}`, "to", "title", "gist", "line", "in", "or", "when", ...(human ? ["options"] as const : []), ...(i.ticket === undefined ? ["links"] as const : []));
    if (i.when && (!term || me.human || human)) throw bad("when — к своему сроку: час, раньше которого команда может ответить, и что тогда, — in и or");
    if (i.ticket === undefined) {
      const title = need(i.title, "задаче нужен заголовок: title"), to = need(i.to, 'кому: to — позывной сессии, "human" или свой'), self = to === me.addr;
      if (me.human && !human && !self) throw bad("человек пишет сессии сам — сообщением");
      dated(c, term, human ? "human" : self ? "self" : "other");
      const who = human ? "human" : self ? me.who : doer(c, to), what: Fresh = { kind: human ? "ask" : "do", who, by: me.who, text: title, ...(i.options ? { options: i.options } : {}), ...term, ...(i.when ? { cond: i.when } : {}) };
      const made = await add(y, { title, gist: [i.gist, i.line].filter(Boolean).join(". "), machine: i.machine, links: i.links, asker: me.who, by: me.addr, human: !!spoke }, { tasks: [what], lines: spokenLine(c) }, c.now);
      const n = (made as { n: number }).n;
      log(c, n, human ? "question" : self ? "wait" : "errand", title, { to });
      watch(c, n);
      return done(c, n);
    }
    const f = await enter(c, ""), id = caseId(y.project, f.c.n), { now } = c;
    // поручение вернулось не тем — той же сессии ещё раз, вопрос — человеку; to — другой
    if (f.c.tag === null) {
      const last = f.tasks.at(-1)!, ask = human || (last.kind === "ask" && i.to === undefined), who = ask ? "human" : i.to === me.addr ? me.who : i.to ? doer(c, i.to) : last.who, words = need(text, "что не так: title или line");
      dated(c, term, ask ? "human" : who === f.c.asker ? "self" : "other");
      if (i.when && who !== me.who) throw bad("when — к своему сроку: команда идёт на машине той, у кого задача");
      // прежний ответ отдать сейчас не вышло — дойдёт вестью: новый его не сотрёт
      const left = await report(y, f.c), unsaid = left !== null && f.c.asker ? [sayOp(f.c.n, f.c.asker, "news", `${id} «${f.c.title}», прежний ответ — ${left}`, now)] : [];
      // неотвеченный вопрос без дела — он сам и есть заголовок с сутью: новый пишет их заново, как первый, а прежний ложится в хронологию. На отвеченный — уточнение: о чём он был, видно и дальше
      const [title, ...rest] = [i.title, i.gist, i.line].filter(Boolean) as string[], anew = ask && questionOf(f)?.text === f.c.title ? { title: title!, gist: rest.join(". ") } : undefined;
      const again: Fresh = ask ? asking(c, f, anew?.title ?? words, term) : { kind: "do", who, by: me.who, text: [onto(f, me.human || [f.c.asker, who].includes(me.who) ? words : `${me.addr}: ${words}`), i.machine].filter(Boolean).join("\n"), ...term, ...(i.when ? { cond: i.when } : {}) };
      await write(c, f, { set: { over: null, end: null, answer: null, ...anew, ...details(c, f) }, ops: [...unsaid, ...lift(c, f, null, `${id} «${f.c.title}»: ${me.addr} — поручение отдали другой: «${words}»; эту не доделывай`, { heir: who, instead: `${id} «${f.c.title}»: вместо него — ${words}` }), ...(ask ? [] : [settledOp(f.c.n)]), taskOp(f.c.n, again, now), ...spread(c, f, `дала поручение заново: ${words}`)], lines: [{ by: me.addr, text: anew ? `спросила иначе, а было: ${[f.c.title, f.c.gist].filter(Boolean).join(". ")}` : words }] });
      watch(c, f.c.n);
      return done(c, f.c.n, ask ? askNotes(f) : {});
    }
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} кончено: заведи новое — do "case"`);
    dated(c, term, human ? "human" : "other");
    const words = need(text, "что сделать: title или line");
    // названной больше нет, а новую не назвали, или назвали саму Верфь — делает её работник
    const named = i.to === YARD ? null : i.to && !human ? doer(c, i.to) : bySerial(c.sessions, f.c.who)?.serial ?? null;
    // номер открытой приёмщицы мог ещё не лечь в записи: тогда её выдаёт место
    if (named && f.tasks.some((t) => t.kind === "judge" && (t.who === named || (t.who === null && i.to?.startsWith(`${seatName(y.project, f, t)}@`))))) throw new Refusal("not_given", `${i.to}: она принимает это дело, а кто принимает, тот не делает. Назови другую, а не назовёшь — сделает работница`);
    const heir = human ? undefined : named ?? doerOf({ sessions: c.sessions, tree: y.tree }, f);
    // спросила человека — тоже решила: прерванное ради вопроса после ответа продолжат само. Велела делать — решила и то, о чём он говорил, да не ответил
    const off = lift(c, f, "дали другую", `${id} «${f.c.title}»: ${me.addr} — ${human ? `у человека спросили: «${words}». Остановись: дело ждёт ответа, дальше придёт новой задачей` : `задачу дали другую: «${words}»; эту не доделывай`}`, { heir, instead: `${id} «${f.c.title}»: вместо него — ${words}` });
    const bid = leads(c, f.c) || heir === me.who ? words : `${me.addr}: ${words}`, { set, ops } = human ? { set: { decided: now }, ops: [...off, ["UPDATE answers SET noes = 0 WHERE n = ?", f.c.n] as Op, taskOp(f.c.n, asking(c, f, words, term), now)] } : rework(c, f, bid, [...off, settledOp(f.c.n)], named);
    // велела делать — значит, сейчас, хотя бы и было отложено
    await write(c, f, { set: { ...set, ...(human ? {} : { after: null }), ...details(c, f) }, ops: [...ops, ...spread(c, f, `${human ? "спросила человека" : "дала задачу"}: ${words}`)], lines: [{ by: me.addr, text: words }, ...spokenLine(c)] });
    log(c, f.c.n, "task", words, { to: i.to });
    return done(c, f.c.n, human ? askNotes(f) : {});
  },

  async done(c) {
    takes(c, c.i.all ? "done с all" : "done", "line", ...(c.i.all ? ["all"] as const : ["links", "no", "question"] as const));
    const { i, y, me, sessions } = c, f = await enter(c, "какую задачу: ticket"), { now } = c, id = caseId(y.project, f.c.n), human = me.human || !!c.spoke, by = c.spoke?.by ?? me.addr, errand = f.c.tag === null;
    if (f.c.over !== null) throw new Refusal("closed", `${me.human ? "дело" : id} уже кончено: ${rowOf(y, f, sessions, now).step}`);
    // человек принимает дело целиком, не дожидаясь строк
    if (i.all) {
      if (!human) throw new Refusal("not_yours", "целиком дело принимает человек: его слово — word");
      const words = i.line ?? "принято";
      await write(c, f, { set: { over: now, end: "done", ...(errand ? { answer: `человек закрыл: ${words}` } : {}), ...details(c, f) }, ops: [...lift(c, f, null, `${id} «${f.c.title}»: человек закрыл — ${words}. Делать дальше не нужно`, { end: "done" }), settledOp(f.c.n)], lines: [{ by, text: words }] });
      log(c, f.c.n, "over", f.c.title, { tag: f.c.tag, way: "human", since: f.c.since });
      return done(c, f.c.n);
    }
    const t = human ? answering(c, f) : mine(c, f), ask = human;
    if (!t) throw new Refusal("not_yours", `у тебя нет открытой задачи в ${id}${opened(f)?.who ? `: она у ${nameOf(opened(f)!.who!, sessions)}` : ""}. Сказать своё — do "say"`);
    if (t.row && !deedOf(y.tree, f).ready.some((l) => keyOf(l) === t.row)) throw new Refusal("changed", `строку «${t.text}» у дела ${id} сменили: этот ответ уже не о ней, принимать её больше не нужно`);
    if (i.no && !i.line) throw bad("«нет» — со словами: line — почему");
    if (!errand) await vetted(c, i.links, f.c.links);
    const links = [...new Set([...f.c.links, ...(i.links ?? [])])], work = isWork(t);
    if (work && !errand && !i.no && t.kind === "do" && i.links === undefined && !f.c.links.some(isEdit) && wantsEdit(y.tree, { ...f.c, tag: f.c.tag! }))
      throw bad('назови правку: links — "владелец/репозиторий#номер" или "владелец/репозиторий@коммит"; правки не было — links: []. Без неё строки о коде не спросят');
    const line = i.line ?? (ask ? "да" : ""), lines: NonNullable<Edit["lines"]> = [{ by, text: `${i.no ? (work ? "не выходит" : "нет") : work ? "сдала" : "да"}${line ? ` — ${line}` : ""}` }], ops = [overOp(t.k, i.no ? "no" : "done", line || null, now), ...(ask ? [["UPDATE tasks SET who = ? WHERE k = ?", c.spoke?.by ?? me.who, t.k] as Op, ...(saidOf(t.row) === SAID.own ? [settledOp(f.c.n)] : [])] : [])];
    if (t.row) ops.push(answerOp(f.c.n, t.row, answered(f.answers, t.row, i.no ? "no" : "yes", line, now, sentAt(f))));
    // кончила сама давшая — своё ожидание или свой вопрос, на который человек ответил ей в разговоре, — слать ей её же слова незачем
    const said = [[i.no ? "не выходит" : "", line].filter(Boolean).join(": ") || "сделано", i.machine, i.links?.length && `Ссылки: ${i.links.join(", ")}`].filter(Boolean).join("\n"), over = errand ? { over: now, end: (i.no ? "dropped" : "done") as Case["end"], ...(f.c.asker === me.who ? {} : { answer: said }) } : {};
    // ответ человека — той, кто спросила, нынешней ведущей и той, кто дело делает; ответ по поручению отвезёт проход. Строку принял словами — слышат и их, а «нет» о ней скажет сама задача
    if (ask && !errand && (!t.row || (!i.no && i.line))) {
      const words = `${id} «${f.c.title}»: человек ${t.row ? `принял «${t.text}»` : "ответил"} — ${said}`;
      ops.push(...askers(c, f, t).map((who) => sayOp(f.c.n, who, "news", words, now)), sayOp(f.c.n, "", "word", words, now));
    }
    await write(c, f, { set: { ...over, ...(i.links?.length ? { links } : {}), ...details(c, f) }, ops, lines });
    log(c, f.c.n, i.no ? "no" : "done", line, { tag: f.c.tag, task: t.kind, ...(work && !errand && !links.some(isEdit) ? { bare: true } : {}) });
    return done(c, f.c.n);
  },

  async say(c) {
    takes(c, "say", "line", "links", "in", "or", "when");
    const { i, y, me } = c, { f, news } = await come(c, "о каком деле: ticket"), { now } = c, id = caseId(y.project, f.c.n), term = termIn(c), t = mine(c, f), fresh = freshIn(f, i.links ?? []), words = [i.line, i.machine, fresh.length && `Правка: ${fresh.join(", ")}`].filter(Boolean).join("\n");
    if (c.spoke && !i.line) throw bad("word — ссылка на слово человека, а смысл его — в line: о чём речь, что он решил и зачем");
    if (!words && !term && !i.links?.length) throw bad("сказать нечего: line, machine, links или срок (in и or)");
    if (f.c.tag !== null) await vetted(c, i.links, f.c.links);
    // чужой задаче час назовёт любая, и держащая его услышит, а команда у неё останется своя; не отвезённая слов ещё не несла, а вопросу человеку срок даёт сам вопрос
    const cond = t ? i.when : opened(f)?.cond, at = term && (t ?? f.tasks.find((x) => x.over === null && x.kind !== "ask" && x.sent !== null)), until = term && `ждёт до ${utcWord(term.till)}: ${term.or}`;
    if (term && !at) throw bad(`срок называют задаче, что у кого-то в руках, а в ${id} такой сейчас нет; отложить дело — do "edit" с in`);
    if (i.when && (!term || !t)) throw bad("when — к сроку своей задачи, in и or: команда идёт на машине той, у кого она");
    const text = `${id} «${f.c.title}»: ${c.spoke?.by ?? me.addr} — ${words}`, { still, ops: asks } = overheard(c, f, text);
    // подробности без слов — тоже строка: приёмщица, которую ещё открывают, прочтёт в ней, где их искать
    const lines: NonNullable<Edit["lines"]> = [...((i.line || i.machine) && !c.spoke ? [{ by: me.addr, text: i.line ?? "подробности — в части для машин" }] : []), ...spokenLine(c), ...(until ? [{ by: me.addr, text: until }] : [])];
    // новые слова строке и сроку не помеха: их отдаёт ответ, а непрочитанными они остаются — сдачу прежнего ещё остановят
    const ops: Op[] = t ? [["UPDATE tasks SET heard = ?, told = iif(told = ?, told, 0), line = coalesce(?, line) WHERE k = ?", now, UNREAD, i.line ?? null, t.k]] : [];
    if (at) ops.push(["UPDATE tasks SET heard = ?, till = ?, word = ?, cond = ? WHERE k = ?", now, term.till, term.or, cond ? JSON.stringify(cond) : null, at.k]);
    ops.push(...asks);
    if (still) ops.push(...(f.c.tag === null ? [] : [sayOp(f.c.n, "", "word", text, now)]));
    else if (at && !t) ops.push(...spread(c, f, [until, words].filter(Boolean).join("\n"), ""));
    else if (words) ops.push(...wordOps(y, f, leads(c, f.c) || f.c.asker === me.who || fresh.length ? "word" : "note", text, now, { by: me.who, lead: leadOf(c, f) }));
    // правка, названная до сдачи: с этого часа слова GitHub и CI о ней идут сюда
    await write(c, f, { set: { ...(i.links?.length ? { links: [...new Set([...f.c.links, ...i.links])] } : {}), ...details(c, f) }, ops, lines });
    watch(c, f.c.n);
    return done(c, f.c.n, { notes: [...(news.words.length && !(await shown(c, news.key)) ? [{ sign: "новые слова", text: `Этого ты ещё не читала. ${TWICE}.\n\n${news.words.join("\n\n")}` }] : []), ...(still ? [{ sign: "вопрос открыт", text: still }] : i.line || i.machine ? unheard(c, f) : [])] });
  },

  async edit(c) {
    const { i, y, me } = c, f = await enter(c, "какое дело: ticket"), { now } = c, id = caseId(y.project, f.c.n);
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} кончено`);
    // цели, места, строк «готово», сроков и очереди у поручения нет: его делает названная, а примет давшая
    takes(c, f.c.tag === null ? "edit поручения" : "edit", "title", "gist", "links", "line", ...(f.c.tag === null ? [] : ["ready", "tag", "place", "pace", "in", "urgent"] as const));
    if (i.tag !== undefined && !y.tree.of.has(i.tag)) throw bad(`цели ${i.tag} нет; есть: ${[...y.tree.of.keys()].join(", ")}`);
    await checked(c, i.ready, f.c.n);
    if (f.c.tag !== null) await vetted(c, i.links, f.c.links);
    const busy = sameNumber(i.ready, f.c.n), taken = busy && (await y.d.first<{ n: number }>(...busy));
    if (taken) throw one(y, taken.n);
    if (busy) c.stops.push(busy);
    // повторили прежнее — не правка: иначе вопрос человеку задали бы заново, а круги начали бы счёт
    const named = (["title", "gist", "ready", "tag", "place", "pace", "links", "urgent"] as const).filter((k) => i[k] !== undefined), set: NonNullable<Edit["set"]> = Object.fromEntries(named.filter((k) => JSON.stringify(i[k]) !== JSON.stringify(f.c[k])).map((k) => [k, i[k]]));
    if (i.in !== undefined) set.after = now + termMs(i.in);
    // принимает не та, что делала: строк цели и места дело по её слову не теряет, чем бы она их ни снимала, — и отдав его: оно может к ней вернуться. Ведущей, что отдала его несделанным, можно
    const was = { ...f.c, tag: f.c.tag! }, hers = f.c.tag !== null && !me.human && !c.spoke && (f.c.who === me.who || f.tasks.some((t) => isWork(t) && t.who === me.who && (t.over === null || t.end === "done" || !leads(c, f.c)))), gone = hers ? lostRows(y.tree, was, { ...was, ...set, tag: set.tag ?? was.tag }) : [];
    if (gone.length) throw bad(`ты это дело делаешь, а правка снимает с него условия цели: ${gone.join("; ")}. Такую правку делает ведущая или другая сессия, у которой дела не было, — скажи, зачем: do "say"`);
    if (!named.length && i.in === undefined) throw bad("переписать нечего: title, gist, ready, tag, place, pace, links, in, urgent");
    if (!Object.keys(set).length && !i.line && !i.machine) return done(c, f.c.n, { notes: [{ sign: "уже так", text: `${id} таким и было: ничего не изменилось` }] });
    // правка — решение: строки спрашивают снова, круги считают заново
    const names = { title: "заголовок", gist: "суть", ready: "«готово»", tag: "цель", place: "место", pace: "сроки", links: "ссылки", urgent: "срочность", after: "час" }, keys = Object.keys(set) as (keyof typeof names)[], what = keys.map((k) => names[k]).join(", ");
    // править может любая — значит, вернуть прежнее должно быть по чему
    const before = keys.map((k) => { const v = f.c[k] ?? "нет"; return `${names[k]} — ${typeof v === "string" ? v : typeof v === "number" ? utcWord(v) : JSON.stringify(v)}`; }).join("; ");
    // у кого задача уже в руках, той прежние слова врут; следующей придут новые
    const open = opened(f), fresh = freshIn(f, i.links ?? []), anew = i.line || fresh.length > 0 || (((open && open.kind !== "ask") || idle(y.tree, f, now)) && what !== "");
    const text = [what && `переписала: ${what}`, i.line].filter(Boolean).join(" — ") || "подробности — в части для машин";
    const word = spread(c, f, text, anew ? `${i.machine ? `\n${i.machine}\n` : ". "}Как теперь — yard_get {ticket: "${id}"}` : undefined, [f.c.tag, set.tag ?? f.c.tag]);
    // на карточке уже другое — заголовок, а у вопроса без дела и суть, — и вопрос другой: прежний номер «да» не примет. Строку о готовом спросит проход
    const q = set.title !== undefined || (f.c.tag === null && set.gist !== undefined) ? questionOf(f) : undefined, again = q ? [overOp(q.k, "lost", "вопрос переписали", now), ...(q.row ? [] : [taskOp(f.c.n, { kind: "ask", who: "human", by: q.by, text: q.text === f.c.title ? set.title ?? q.text : q.text, ...(q.options ? { options: q.options } : {}), ...(q.till === null ? {} : { till: q.till, or: q.or! }) }, now)])] : [];
    await write(c, f, { set: { ...set, ...details(c, f), ...(what ? { decided: now } : {}) }, ops: [...(what ? [["UPDATE answers SET noes = 0 WHERE n = ?", f.c.n] as Op] : []), ...again, ...word, ...overheard(c, f, `${id} «${f.c.title}»: ${c.spoke?.by ?? me.addr} — ${i.line}`, !!q).ops], lines: [{ by: me.addr, text, sys: !i.line }, ...spokenLine(c), ...(what ? [{ by: YARD, text: `прежнее: ${before}`, sys: true }] : [])] });
    log(c, f.c.n, "edit", what, { tag: set.tag ?? f.c.tag });
    return done(c, f.c.n, { notes: anew || set.after !== undefined ? unheard(c, f) : [] });
  },

  async drop(c) {
    takes(c, "drop", "line", "into");
    const { i, y, me } = c, f = await enter(c, "какое дело: ticket"), id = caseId(y.project, f.c.n), why = need(i.line, "снять — со строкой line: кто решил и почему");
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} уже кончено`);
    const into = i.into === undefined ? undefined : alive(c, await load(c, i.into)), { now } = c, to = into && caseId(y.project, into.c.n);
    // у поручения строк «готово» нет, и примет его давшая: слитое с ним кончилось бы без приёмки, а чужому делу досталось бы то, чего решать ей нельзя
    if (into && (into.c.tag === null || f.c.tag === null)) throw bad(`слить можно дело с делом, а ${f.c.tag === null ? id : to} — поручение: что в нём важно, скажи в деле — do "say", — и сними его: drop без into`);
    if (into && (into.c.n === f.c.n || into.c.over !== null)) throw bad(`слить можно с другим открытым делом, а ${i.into} — нет`);
    // поручение снимает не давшая — она ждёт ответа
    const told = f.c.tag === null && f.c.asker !== me.who ? { answer: `${me.addr} — снято: ${why}` } : {}, text = `${into ? `слила с ${to}` : "сняла"} — ${why}`;
    await write(c, f, { set: { over: now, end: into ? "dup" : "dropped", ...details(c, f), ...told, ...(into ? { links: [to!, ...f.c.links] } : {}) }, ops: [...lift(c, f, "дело снято", `${id} «${f.c.title}»: ${me.addr} — ${into ? `слито с ${to}: ${why}. Эту задачу не доделывай, а что успела — скажи туда: yard_do {do: "say", ticket: "${to}"}` : `снято: ${why}. Делать его больше не нужно`}`), ...(into ? await merged(c, f, into, why) : []), ...(f.c.tag === null ? [] : spread(c, f, text))], lines: [{ by: me.addr, text }, ...spokenLine(c)] }, into);
    log(c, f.c.n, "drop", why, { tag: f.c.tag, end: into ? "dup" : "dropped" });
    if (!into) return done(c, f.c.n);
    // сняли и её собственное в основном — вопрос или приёмку: вестью себе самой об этом не скажут
    const own = handed(into) ? opened(into) : undefined, mine = own && (own.kind === "ask" ? !own.row && own.by === me.who : own.who === me.who), hush = silenced(c, f, into), left = untaken(c, f, into);
    const notes = [
      ...(left.length ? [{ sign: "«готово» не перешло", text: `строк дубля у ${to} нет: ${JSON.stringify(left)}. Нужны — впиши: yard_do {do: "edit", ticket: "${to}", ready}, вместе со своими строками дела${isSmall(into) ? ". Оно мелкое (only): строки его цели вернёт ready без only" : ""}` }] : []),
      ...(hush?.who === me.who ? [{ sign: "срока нет", text: hush.text }] : mine ? [{ sign: "снято", text: `${to} снова в работе: ${own.kind === "ask" ? `твой вопрос человеку «${own.text}» снят. Сдадут — спроси заново, если ещё нужно` : "твою приёмку сняли, о готовом спросят заново"}` }] : []),
    ];
    return done(c, f.c.n, notes.length ? { notes } : {});
  },
};

export const actHandlers: Bound[] = [
  handle(yardDo, async (raw, ctx) => {
    const y = await yardIn(ctx, raw.project ?? (raw.ticket ? caseOf(raw.ticket)?.project : undefined)), all = await y.everyone(), sessions = all.filter((s) => ours(y, s)), now = Date.now();
    const i = await keyless(ctx, y.project, raw, "на Верфи"), me = meIn({ ctx, y, sessions: all }), spoke = await spoken(ctx, all, y.project, i.word, me.human ? undefined : me.addr, "в дело");
    return ACTIONS[i.do]({ i, ctx, y, sessions, now, me, spoke, lead: await y.leads(sessions), stops: [] });
  }),
];

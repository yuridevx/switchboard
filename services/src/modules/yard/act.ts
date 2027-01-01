// Действие на Верфи — yard.do: завести дело, дать задачу, сдать, сказать, переписать, снять. Вызов пишет только своё — дело и задачи; что из этого следует, решает
// проход: его зовут следом.
import { askerOf, bySerial, caseId, caseOf, type InputOf, kindOf, type OutputOf, prOf, type ReadyLine, Refusal, type SessionRow, takesMessages, termMs, TOP, utcWord, type YardDo, yardDo } from "@sb/protocol";
import { type Bound, type Ctx, handle } from "../../env.ts";
import type { Op } from "../../records.ts";
import { prOutcome } from "../github/contract.ts";
import { keyless, loop, notesOf, similar, spoken } from "../work/contract.ts";
import { add, after, answerOp, callPass, type Case, casesBy, claim, cut, deedOf, edit, editOps, type Edit, type Fresh, freshIn, type Full, goalOf, held, history, idle, nameOf, onto, OPEN, ours, overOp, reask, said, sayOp, seatName, type Seated, type Task, taskOp, whens, wordOps, type Yard, yardIn } from "./base.ts";
import { caughtUp, machineText, pastOf, report } from "./calls.ts";
import { answered, isWork, keyOf, opened } from "./flow.ts";
import { rowOf } from "./read.ts";
import { type Goal, isEdit, numbersIn, seatOf, upward, wantsEdit } from "./tree.ts";
import { kept, was } from "./words.ts";
import { ENDS, endsIn, mainOf, sentAt } from "./world.ts";

type Input = InputOf<typeof yardDo>;
type Answer = OutputOf<typeof yardDo>;
/** Кто вызвал: who — чем он записан в задачах: сессия — постоянным номером, человек — адресом. */
type Me = { addr: string; human: boolean; who: string };
type Call = { i: Input; ctx: Ctx; y: Yard; sessions: SessionRow[]; /** час действия: позже всего, что было в деле, когда его прочли, — иначе слово сочли бы сказанным до задачи */ now: number; me: Me; /** слово человека: кто сказал и чем начинается */ spoke?: { by: string; words: string; ref: string }; lead: (g: Goal) => Seated | undefined };

const bad = (why: string) => new Refusal("bad_input", why);
const need = <T>(v: T | undefined, why: string): T => { if (v === undefined) throw bad(why); return v; };
const stale = (id: string) => new Refusal("changed", `дело ${id} изменилось, пока шла правка: перечитай его — yard_get {ticket} — и повтори`);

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
/** Действуют над основным: дубля уже нет, там его делают, там о нём и говорят. В строке «готово» дубль назвать можно — ждать будут основного. */
function alive({ y }: Call, f: Full): Full {
  if (f.c.end === "dup") throw new Refusal("closed", `${caseId(y.project, f.c.n)} слито с ${f.c.links[0]}: там его делают, там о нём и говорят — назови этот номер`);
  return f;
}
/** Дело, с которым пришли. Новых слов о нём — задачи, срока, слова ведущей — она ещё не прочла: вызов писала без них, и его не исполняют, каким бы он ни был. Поэтому срок бывает только
 *  у отвезённой задачи, и новых слов он не затрёт. */
async function enter(c: Call, why: string): Promise<Full> {
  const { y, sessions, me } = c, f = alive(c, await load(c, need(c.i.ticket, why)));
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
  if (self !== undefined) await ringless(c, ready ?? [], self);
}
/** Строки «готово» дела self, с которым сливают дело dup: строку одного о другом снимают — само себя дело ждать не может, — а кольцо длиннее — отказ: дело, которого ждут, само ждёт этого —
 *  прямо, через другие или через слитое. */
async function ringless({ y }: Call, ready: ReadyLine[], self: number, dup?: number): Promise<ReadyLine[]> {
  if (!ready.some((l) => askerOf(l.ask).kind === "case")) return ready;
  const [rows, open] = await y.d.batch([ENDS(y.project), ["SELECT n, ready FROM cases WHERE over IS NULL"]]) as unknown as [Parameters<typeof endsIn>[0], { n: number; ready: string }[]], ends = endsIn(rows), id = (n: number) => caseId(y.project, n);
  if (dup !== undefined) ends.set(dup, { n: dup, over: 0, good: null, end: "dup", links: [id(self)] });
  const waits = (all: ReadyLine[]) => all.flatMap((l) => { const a = askerOf(l.ask); return a.kind === "case" ? [id(mainOf(ends, caseOf(a.id)!.n))] : []; }), left = dup === undefined ? ready : ready.filter((l) => !waits([l]).includes(id(self)));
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
  const { tag, over, asker } = f.c, last = f.tasks.findLast(isWork)?.who, lead = leadOf(c, f);
  if (mine(c, f) || (tag === null && (!last || last === asker)) || !idle(c.y.tree, f, c.now)) return [];
  return [{ sign: "некому", text: `${over === null ? "работа сдана, и делать дело сейчас некому" : "дело кончено"}: ${tag !== null && lead && lead !== c.me.who ? "слово услышит ведущая" : "слова не услышит никто"}. Нужна работа — ${over !== null && tag !== null ? 'заведи дело: do "case"' : 'скажи, что сделать: do "task" с ticket'}` }];
}

/** Дубль f отдаёт делу into своё: строки, ссылки, части для машин, хронологию, срочность и просьбу человека; кто делает основное, для дубля — пришедшая. Сданное или сделанное возвращается в
 *  работу: беда та же — значит, её ещё чинить, и круги считают заново. Слить своё вправе и та, кто основного не ведёт, — его ведущая узнаёт об этом. */
async function merged(c: Call, f: Full, into: Full, why: string): Promise<Op[]> {
  const { i, y, me, now } = c, { c: old } = into, { n } = old, id = caseId(y.project, f.c.n), head = `${caseId(y.project, n)} «${old.title}»: ${me.addr} — `, lead = leadOf(c, into), had = new Set(old.ready.map(keyOf));
  const ready = await ringless(c, [...old.ready, ...f.c.ready.filter((l) => !had.has(keyOf(l)))], n, f.c.n), more = ready.filter((l) => !had.has(keyOf(l))), again = idle(y.tree, into, now);
  const past = kept(await pastOf(y, f.c, now)), machine = [await machineText(y, f.c), f.c.machine, i.machine].filter(Boolean).join("\n");
  const whole = [`слито ${id} «${f.c.title}» — ${why}`, f.c.gist, more.length && `к «готово» прибавилось: ${more.map((l) => l.text).join("; ")}`].filter(Boolean).join(". ");
  return [
    ...editOps(n, {
      set: {
        ready, links: [...new Set([...old.links, ...f.c.links])], machine: [old.machine, machine].filter(Boolean).join("\n"), urgent: old.urgent || f.c.urgent, human: old.human || f.c.human,
        ...(again ? { bid: onto(into, "do", `в дело влито ${id} «${f.c.title}»: сделай и это`), decided: now } : {}),
      },
      lines: [{ by: me.addr, text: whole }, ...past.map((l) => ({ by: l.by, text: `(${id}) ${l.text}` }))], ops: again ? [["UPDATE answers SET noes = 0 WHERE n = ?", n]] : [],
    }, now),
    // и той, кто слила сама: в дубле говорили и другие
    ...wordOps(y, into, "word", [head + whole, machine, past.length && was(past, "О нём говорили")].filter(Boolean).join("\n"), now, {}),
    ...(lead && lead !== me.who ? [sayOp(n, lead, "news", head + whole, now)] : []),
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
    if (i.when && (!term || me.human)) throw bad("when — к своему сроку: час, раньше которого команда может ответить, и что тогда, — in и or");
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
      if (f.c.asker !== me.who && !me.human) throw new Refusal("not_yours", `поручение ${id} даёт заново только та, кто его дала`);
      const last = f.tasks.at(-1)!, ask = human || (last.kind === "ask" && i.to === undefined), kind = ask ? "ask" : "do", who = ask ? "human" : i.to ? doer(c, i.to) : last.who, words = need(text, "что не так: title или line");
      dated(c, term, ask ? "human" : who === f.c.asker ? "self" : "other");
      await report(y, f.c);
      if (!(await edit(y, f.c, { set: { over: null, end: null, ...details(c, f) }, ops: [...f.tasks.filter((t) => t.over === null).map((t) => overOp(t.k, "lost", null, now)), taskOp(f.c.n, { kind, who, by: me.who, text: [onto(f, kind, words), kind === "do" && i.machine].filter(Boolean).join("\n"), ...(i.options ? { options: i.options } : {}), ...term, ...(i.when ? { cond: i.when } : {}) }, now), ...released(c, f, `${id} «${f.c.title}»: поручение отдали другой, не доделывай`, who)], lines: [{ by: me.addr, text: words }] }, now))) throw stale(id);
      watch(c, f.c.n);
      return done(c, f.c.n);
    }
    mayLead(c, f, "дать задачу в деле");
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} кончено: заведи новое — do "case"`);
    dated(c, term, human ? "human" : "other");
    const words = need(text, "что сделать: title или line"), open = f.tasks.filter((t) => t.over === null).map((t) => overOp(t.k, "lost", "дали другую", now));
    // названной больше нет, а новую не назвали — делает работник
    const named = i.to && !human ? doer(c, i.to) : bySerial(c.sessions, f.c.who)?.serial ?? null;
    if (named && f.tasks.some((t) => t.kind === "judge" && t.who === named)) throw new Refusal("not_given", `${i.to}: она принимает это дело, а кто принимает, тот не делает. Назови другую, а не назовёшь — сделает работница`);
    const heir = human ? undefined : named ?? f.tasks.findLast(isWork)?.who ?? null;
    const e: Edit = human
      ? { ops: [...open, taskOp(f.c.n, { kind: "ask", who: "human", by: me.who, text: onto(f, "ask", words), ...(i.options ? { options: i.options } : {}), ...term }, now)] }
      : { set: { decided: now, after: null, good: null, bid: onto(f, "do", words), who: named }, ops: [...open, ["UPDATE answers SET noes = 0 WHERE n = ?", f.c.n]] };
    const stop = released(c, f, `${id} «${f.c.title}»: ${human ? `у человека спросили: «${words}». Остановись: дело ждёт ответа, дальше придёт новой задачей` : "задачу дали другую, эту не доделывай"}`, heir);
    if (!(await edit(y, f.c, { set: { ...e.set, ...details(c, f) }, ops: [...e.ops!, ...stop], lines: [{ by: me.addr, text: words }, ...spokenLine(c)] }, now))) throw stale(id);
    log(c, f.c.n, "task", words, { to: i.to });
    return done(c, f.c.n);
  },

  async done(c) {
    takes(c, "done", "line", "links", "no");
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
    if (t.row && !deedOf(y.tree, f).ready.some((l) => keyOf(l) === t.row)) throw new Refusal("changed", `строку «${t.text}» у дела ${id} сменили: этот ответ уже не о ней, принимать её больше не нужно`);
    if (i.no && !i.line) throw bad("«нет» — со словами: line — почему");
    if (f.c.tag !== null) await vetted(c, i.links, f.c.links);
    const links = [...new Set([...f.c.links, ...(i.links ?? [])])], work = t.kind === "do" || t.kind === "plan", errand = f.c.tag === null;
    if (work && !errand && !i.no && t.kind === "do" && i.links === undefined && !f.c.links.some(isEdit) && wantsEdit(y.tree, { tag: f.c.tag!, ...(f.c.place ? { place: f.c.place } : {}), ready: f.c.ready }))
      throw bad('назови правку: links — "владелец/репозиторий#номер" или "владелец/репозиторий@коммит"; правки не было — links: []. Без неё строки о коде не спросят');
    const line = i.line ?? (ask ? "да" : ""), lines: NonNullable<Edit["lines"]> = [{ by, text: `${i.no ? (work ? "не выходит" : "нет") : work ? "сдала" : "да"}${line ? ` — ${line}` : ""}` }], ops = [overOp(t.k, i.no ? "no" : "done", line || null, now), ...(ask ? [["UPDATE tasks SET who = ? WHERE k = ?", c.spoke?.by ?? me.who, t.k] as Op] : [])];
    if (t.row) ops.push(answerOp(f.c.n, t.row, answered(f.answers.get(t.row), i.no ? "no" : "yes", line, now, sentAt(f))));
    const said = [[i.no ? "не выходит" : "", line].filter(Boolean).join(": ") || "сделано", i.machine, i.links?.length && `Ссылки: ${i.links.join(", ")}`].filter(Boolean).join("\n"), over = errand ? { over: now, end: (i.no ? "dropped" : "done") as Case["end"], answer: said } : {};
    // ответ человека на вопрос дела — той, кто спросила, и той, кто дело делает; ответ по поручению отвезёт проход
    if (ask && !t.row && !errand) for (const [who, kind] of [[t.by, "news"], ["", "word"]] as const) if (who !== me.who) ops.push(sayOp(f.c.n, who, kind, `${id} «${f.c.title}»: человек ответил — ${said}`, now));
    if (!(await edit(y, f.c, { set: { ...over, ...(i.links?.length ? { links } : {}), ...details(c, f) }, ops, lines }, now))) throw stale(id);
    log(c, f.c.n, i.no ? "no" : "done", line, { tag: f.c.tag, task: t.kind, ...(work && !errand && !links.some(isEdit) ? { bare: true } : {}) });
    return done(c, f.c.n);
  },

  async say(c) {
    takes(c, "say", "line", "links", "in", "or", "when");
    const { i, y, me } = c, f = await enter(c, "о каком деле: ticket"), { now } = c, id = caseId(y.project, f.c.n), term = termIn(c), t = mine(c, f), fresh = freshIn(f, i.links ?? []), words = [i.line, i.machine, fresh.length && `Правка: ${fresh.join(", ")}`].filter(Boolean).join("\n");
    if (c.spoke && !i.line) throw bad("word — ссылка на слово человека, а смысл его — в line: о чём речь, что он решил и зачем");
    if (!words && !term && !i.links?.length) throw bad("сказать нечего: line, machine, links или срок (in и or)");
    if (f.c.tag !== null) await vetted(c, i.links, f.c.links);
    if (term && (!t || me.human)) throw new Refusal("not_yours", `срок называют своей открытой задаче; отложить дело ${id} — do "edit" с in`);
    if (i.when && !term) throw bad("when — к сроку: in и or");
    const lines: NonNullable<Edit["lines"]> = [...(i.line && !c.spoke ? [{ by: me.addr, text: i.line }] : []), ...spokenLine(c), ...(term ? [{ by: me.addr, text: `ждёт до ${utcWord(term.till)}: ${term.or}` }] : [])];
    const ops: Op[] = t ? [["UPDATE tasks SET heard = ?, told = 0, line = coalesce(?, line) WHERE k = ?", now, i.line ?? null, t.k], ...(term ? [["UPDATE tasks SET till = ?, word = ?, cond = ? WHERE k = ?", term.till, term.or, i.when ? JSON.stringify(i.when) : null, t.k] as Op] : [])] : [];
    // новая правка — не к сведению: приёмщица прочтёт о ней раньше, чем ответит
    ops.push(...reask(y.tree, f, fresh));
    if (words) ops.push(...wordOps(y, f, leads(c, f.c) || f.c.asker === me.who || fresh.length ? "word" : "note", `${id} «${f.c.title}»: ${c.spoke?.by ?? me.addr} — ${words}`, now, { by: me.who, lead: leadOf(c, f) }));
    // правка, названная до сдачи: с этого часа слова GitHub и CI о ней идут сюда
    if (!(await edit(y, f.c, { set: { ...(i.links?.length ? { links: [...new Set([...f.c.links, ...i.links])] } : {}), ...details(c, f) }, ops, lines }, now))) throw stale(id);
    if (term) watch(c, f.c.n);
    return done(c, f.c.n, { notes: i.line || i.machine ? unheard(c, f) : [] });
  },

  async edit(c) {
    const { i, y, me } = c, f = await enter(c, "какое дело: ticket"), { now } = c, id = caseId(y.project, f.c.n);
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} кончено`);
    if (f.c.tag === null ? f.c.asker !== me.who && !me.human : (mayLead(c, f, "переписать"), false)) throw new Refusal("not_yours", `поручение ${id} переписывает та, кто его дала`);
    // цели, места, строк «готово», сроков и очереди у поручения нет: его делает названная, а примет давшая
    takes(c, f.c.tag === null ? "edit поручения" : "edit", "title", "gist", "links", "line", ...(f.c.tag === null ? [] : ["ready", "tag", "place", "pace", "in", "urgent"] as const));
    if (i.tag !== undefined && !y.tree.of.has(i.tag)) throw bad(`цели ${i.tag} нет; есть: ${[...y.tree.of.keys()].join(", ")}`);
    await checked(c, i.ready, f.c.n);
    if (f.c.tag !== null) await vetted(c, i.links, f.c.links);
    const busy = sameNumber(i.ready, f.c.n), taken = busy && (await y.d.first<{ n: number }>(...busy));
    if (taken) throw one(y, taken.n);
    const set: NonNullable<Edit["set"]> = Object.fromEntries((["title", "gist", "ready", "tag", "place", "pace", "links"] as const).flatMap((k) => (i[k] !== undefined ? [[k, i[k]]] : [])));
    if (i.urgent !== undefined) set.urgent = i.urgent;
    if (i.in !== undefined) set.after = now + termMs(i.in);
    if (!Object.keys(set).length) throw bad("переписать нечего: title, gist, ready, tag, place, pace, links, in, urgent");
    // правка ведущей — её решение: строки спрашивают снова, круги считают заново
    const what = Object.keys(set).map((k) => ({ title: "заголовок", gist: "суть", ready: "«готово»", tag: "цель", place: "место", pace: "сроки", links: "ссылки", urgent: "срочность", after: "час" })[k]).join(", ");
    // у кого задача уже в руках, той прежние слова врут; следующей придут новые, а не делает дело никто — решать ведущей
    const open = opened(f), fresh = freshIn(f, i.links ?? []), anew = i.line || fresh.length > 0 || ((open && open.kind !== "ask") || idle(y.tree, f, now) ? set.title ?? set.gist ?? set.ready ?? set.place : undefined) !== undefined;
    const word = anew ? wordOps(y, f, "word", `${id} «${f.c.title}»: ${me.addr} переписала — ${what}${i.line ? `: ${i.line}` : ""}${i.machine ? `\n${i.machine}\n` : ". "}Как теперь — yard_get {ticket: "${id}"}`, now, { by: me.who, lead: leadOf(c, f) }) : [];
    if (!(await edit(y, f.c, { set: { ...set, ...details(c, f), decided: now }, ops: [["UPDATE answers SET noes = 0 WHERE n = ?", f.c.n], ...reask(y.tree, f, fresh), ...word], lines: [{ by: me.addr, text: `переписала: ${what}${i.line ? ` — ${i.line}` : ""}`, sys: !i.line }, ...spokenLine(c)] }, now))) throw stale(id);
    log(c, f.c.n, "edit", what, { tag: set.tag ?? f.c.tag });
    return done(c, f.c.n, { notes: anew || set.after !== undefined ? unheard(c, f) : [] });
  },

  async drop(c) {
    takes(c, "drop", "line", "into");
    const { i, y, me } = c, f = await enter(c, "какое дело: ticket"), id = caseId(y.project, f.c.n), why = need(i.line, "снять — со строкой line: кто решил и почему");
    if (f.c.over !== null) throw new Refusal("closed", `дело ${id} уже кончено`);
    if (f.c.tag !== null) mayLead(c, f, "снять"); else if (f.c.asker !== me.who && !me.human) throw new Refusal("not_yours", `поручение ${id} снимает та, кто его дала`);
    const into = i.into === undefined ? undefined : alive(c, await load(c, i.into)), { now } = c, to = into && caseId(y.project, into.c.n);
    // у поручения строк «готово» нет, и примет его давшая: слитое с ним кончилось бы без приёмки, а чужому делу досталось бы то, чего решать ей нельзя
    if (into && (into.c.tag === null || f.c.tag === null)) throw bad(`слить можно дело с делом, а ${f.c.tag === null ? id : to} — поручение: что в нём важно, скажи в деле — do "say", — и сними его: drop без into`);
    if (into && (into.c.n === f.c.n || into.c.over !== null)) throw bad(`слить можно с другим открытым делом, а ${i.into} — нет`);
    // поручение снимает не давшая — она ждёт ответа
    const told = f.c.tag === null && f.c.asker !== me.who ? { answer: `снято: ${why}` } : {};
    if (!(await edit(y, f.c, { set: { over: now, end: into ? "dup" : "dropped", ...details(c, f), ...told, ...(into ? { links: [to!, ...f.c.links] } : {}) }, ops: [...f.tasks.filter((t) => t.over === null).map((t) => overOp(t.k, "lost", "дело снято", now)), ...released(c, f, `${id} «${f.c.title}» ${into ? `слито с ${to}: ${why}. Эту задачу не доделывай, а что успела — скажи туда: yard_do {do: "say", ticket: "${to}"}` : `снято: ${why}. Делать его больше не нужно`}`), ...(into ? await merged(c, f, into, why) : [])], lines: [{ by: me.addr, text: `${into ? `слила с ${to}` : "сняла"} — ${why}` }, ...spokenLine(c)] }, now, into?.c))) throw stale(into ? `${id} или ${to}` : id);
    log(c, f.c.n, "drop", why, { tag: f.c.tag, end: into ? "dup" : "dropped" });
    return done(c, f.c.n);
  },
};

export const actHandlers: Bound[] = [
  handle(yardDo, async (raw, ctx) => {
    const y = await yardIn(ctx, raw.project ?? (raw.ticket ? caseOf(raw.ticket)?.project : undefined)), all = await y.everyone(), sessions = all.filter((s) => ours(y, s)), now = Date.now();
    const i = await keyless(ctx, y.project, raw, "на Верфи"), me = meIn({ ctx, y, sessions: all }), spoke = await spoken(ctx, sessions, y.project, i.word, me.human ? undefined : me.addr, "в дело");
    return ACTIONS[i.do]({ i, ctx, y, sessions, now, me, spoke, lead: await y.leads(sessions) });
  }),
];

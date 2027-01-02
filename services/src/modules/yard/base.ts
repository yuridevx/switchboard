// Основа Верфи: записи проекта — определение, дела, задачи, ответы, хронология — и их правка. Состояние дела не хранится: что с ним сейчас, считает flow.ts.
// Правка дела — одна пачка, всё или ничего: проходит, только если дело не менялось с чтения (rev дела). Каждая запись двигает и общий номер правки проекта: проход
// пишет, только если он тот же, что при чтении, — поэтому два прохода разом и правка посреди прохода ничего не удваивают.
// Схему живых таблиц не меняем: новое состояние — новой таблицей.
import { bySerial, caseId, changedWhat, errFields, kindOf, machineOf, newId, type Pace, type ReadyLine, Refusal, type SessionRow, sessionName, termMs, type WsWhen, YARD, YardDef, type YardEnd, type YardWord } from "@sb/protocol";
import { changed, type Ctx, type Env, outside, type Outside } from "../../env.ts";
import { projectFor, projects, sessionsOf } from "../../project.ts";
import { type Db, type Op, records } from "../../records.ts";
import { line as historyLine } from "../analytics/contract.ts";
import { set, soon } from "../clock/contract.ts";
import { active, type Saved, savedIn } from "../work/contract.ts";
import { type Answer, askOf, type Deed, isWork, keyOf, kinOf, type Line, rests, SAID, saidOf, sentAt, stemOf, type Task as Flow, turnsOf, unsettled } from "./flow.ts";
import { editsOf, type Goal, isCommit, isEdit, leadOf, readyOf, termsOf, type Tree, treeOf } from "./tree.ts";

export const NAME = "yard";
const SCHEMA = [
  // применённое определение: откуда и с какого коммита; persist — текст непрерывного режима из файла, который оно назвало. calm — до этого часа красным числам рук не дают:
  // проект только переехал, и ведущая ещё правит порядок и строки
  "CREATE TABLE IF NOT EXISTS def (one INTEGER PRIMARY KEY CHECK (one = 1), repo TEXT NOT NULL, sha TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, json TEXT NOT NULL, persist TEXT, calm INTEGER NOT NULL DEFAULT 0)",
  // дело: tag — чья цель; нет — поручение, вопрос человеку или ожидание себе, и дала его asker. ready и pace — свои строки и сроки. who — кому дело названо: нет —
  // работнику, которого откроет Верфь. key — ключ события службы, was — номер тикета до переезда: открытое дело ключа одно. human — его завёл или о нём просил
  // человек. bid — слова ведущей для следующей задачи. after — отложено до часа, decided — когда решала ведущая, good — с какого часа всё «да», over и end — когда и чем кончилось.
  // answer — ответ, который ещё не отвезли той, кто дала поручение: отвезли — пусто
  `CREATE TABLE IF NOT EXISTS cases (n INTEGER PRIMARY KEY AUTOINCREMENT, tag TEXT, title TEXT NOT NULL, gist TEXT NOT NULL, machine TEXT NOT NULL, ready TEXT NOT NULL, pace TEXT NOT NULL, place TEXT, links TEXT NOT NULL,
    who TEXT, asker TEXT, by TEXT NOT NULL, key TEXT, was TEXT, bid TEXT, human INTEGER NOT NULL, urgent INTEGER NOT NULL, since INTEGER NOT NULL, moved INTEGER NOT NULL, after INTEGER, decided INTEGER NOT NULL,
    good INTEGER, over INTEGER, end TEXT, answer TEXT, rev TEXT NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS cases_over ON cases (over)",
  "CREATE INDEX IF NOT EXISTS cases_key ON cases (key) WHERE key IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS cases_was ON cases (was) WHERE was IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS cases_dup ON cases (n) WHERE end = 'dup'",
  // задача: who — номер сессии или адрес человека, нет — сессию ещё не открыли. sent — когда отвезена: нет — везёт проход, хотя бы Worker и умер посреди. heard — когда о ней
  // последний раз что-то сказали; till, word и cond — срок, что тогда и команда, которая приводит его раньше; told — у отвезённой: 1 — сессии сказано, что ход кончается без решения; 2 — слова взяла, а прочла ли их, надо спросить машину
  `CREATE TABLE IF NOT EXISTS tasks (k INTEGER PRIMARY KEY AUTOINCREMENT, n INTEGER NOT NULL, kind TEXT NOT NULL, row TEXT, who TEXT, by TEXT NOT NULL, text TEXT NOT NULL, options TEXT, at INTEGER NOT NULL, sent INTEGER, heard INTEGER NOT NULL,
    till INTEGER, word TEXT, cond TEXT, told INTEGER NOT NULL DEFAULT 0, over INTEGER, end TEXT, line TEXT)`,
  "CREATE INDEX IF NOT EXISTS tasks_n ON tasks (n)",
  "CREATE INDEX IF NOT EXISTS tasks_open ON tasks (who) WHERE over IS NULL",
  // ответ: row — на что. Строка «готово» — вопросом целиком (keyOf), с набором правок. Что известно о самой правке — под её именем: «да» — слита, «рано» — открыта, «нет» — закрыта без
  // слияния, — а отказ о ней отдельно, под «✕ имя», и since у него — кто его слышал; строку pr выводят отсюда. Слова человека, которыми он вопроса не решил, — под SAID. at — 0: спросить сейчас; noes — сколько раз из-за этого возвращали в работу
  "CREATE TABLE IF NOT EXISTS answers (n INTEGER NOT NULL, row TEXT NOT NULL, word TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, since INTEGER NOT NULL, noes INTEGER NOT NULL, PRIMARY KEY (n, row))",
  "CREATE INDEX IF NOT EXISTS answers_row ON answers (row)",
  // хронология: sys — строку написала служба
  "CREATE TABLE IF NOT EXISTS lines (n INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, text TEXT NOT NULL, sys INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS lines_n ON lines (n)",
  // что ведущей сказано: who — тег её цели, key — повод; first — когда он появился, at — когда сказан последний раз. Повод ушёл — строки нет
  "CREATE TABLE IF NOT EXISTS told (who TEXT NOT NULL, key TEXT NOT NULL, first INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (who, key))",
  // слова о деле n, кроме задач и ответов на поручения: те везут по их собственным записям. who — кому: номер сессии или имя её места; пусто — той, кто делает дело, кто бы это
  // ни был. Дошли — строки нет
  "CREATE TABLE IF NOT EXISTS says (id INTEGER PRIMARY KEY AUTOINCREMENT, n INTEGER NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL)",
  // события: что и когда под этим ключом сказано в последний раз. Беда вернулась после сдачи — те же слова новы
  "CREATE TABLE IF NOT EXISTS events (key TEXT PRIMARY KEY, text TEXT NOT NULL, at INTEGER NOT NULL)",
  // события о правках, пришедшие посреди переезда: целиком и по порядку. Разобрали — строки нет
  "CREATE TABLE IF NOT EXISTS later (id INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL)",
  // обращения наружу, что сейчас в пути: id — о чём, at — когда ушло. Ответило — строки нет; не ответило за FLIGHT_MS — Worker умер, и проход обращается снова
  "CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
  // номер правки проекта: каждая запись двигает его
  "CREATE TABLE IF NOT EXISTS rev (one INTEGER PRIMARY KEY CHECK (one = 1), n INTEGER NOT NULL)", "INSERT OR IGNORE INTO rev (one, n) VALUES (1, 0)",
];
export const db = (env: Env, fleet: string, project: string): Db => records(env, fleet, NAME, SCHEMA, project);
/** Записи сменились: проход, который читал раньше, писать не станет. */
export const BUMP: Op = ["UPDATE rev SET n = n + 1"];

/** Записи проекта и мир вокруг на одно действие. after — что идёт следом за записью: у запроса — после ответа, у срока и события — сразу. */
export type Place = { env: Env; w: Outside; fleet: string; project: string; d: Db; trace: string; after: (work: Promise<unknown>) => unknown };
export const placeOf = (env: Env, w: Outside, fleet: string, project: string, trace = newId("t"), after: Place["after"] = (work) => work): Place => ({ env, w, fleet, project, d: db(env, fleet, project), trace, after });
export const placeIn = (ctx: Ctx, project: string): Place => placeOf(ctx.env, outside(ctx), ctx.fleet, project, ctx.trace, (work) => ctx.after(work));

/** Вид правила часов: проход проекта. Правило у проекта одно: идёт раз в EVERY_MS и к ближайшему названному часу, а событие зовёт его сейчас — сколько бы их ни пришло,
 *  проход один. */
export const PASS = "yard.pass", EVERY_MS = 10 * 60_000;
/** Вид правила часов: одно обращение наружу (calls.ts): id — о чём, до первой черты — какое. */
export const CALL = "yard.call";
/** Вид правила часов: команда срока, которая приводит его раньше (events.ts). */
export const WHEN = "yard.when";
export const timers = (project: string): string => `${NAME}/${project}/`;
export const callPass = (p: Pick<Place, "env" | "fleet" | "project">, at = Date.now()): Promise<void> => soon(p.env, p.fleet, { id: `${timers(p.project)}pass`, kind: PASS, at, every: EVERY_MS, input: { project: p.project } });
/** Обращения наружу — каждое своим правилом, сейчас. */
export const callOut = (p: Pick<Place, "env" | "fleet" | "project">, calls: { id: string; input: Record<string, unknown> }[], at = Date.now()): Promise<void> => set(p.env, p.fleet, calls.map((c) => ({ id: `${timers(p.project)}call/${c.id}`, kind: CALL, at, input: { project: p.project, id: c.id, ...c.input } })));

/** Команда срока: предел запуска у неё один на всех (events.ts). */
export type When = Omit<WsWhen, "for">;
/** Команды сроков: каждую спрашивают своим правилом, пока её срок стоит. */
export const whens = (p: Pick<Place, "env" | "fleet" | "project">, all: { n: number; cond: When }[]): Promise<void> => set(p.env, p.fleet, all.map(({ n, cond }) => ({ id: `${timers(p.project)}when/${n}`, kind: WHEN, every: termMs(cond.every), input: { project: p.project, n } })));

/* ===== Определение ===== */

export type Seated = SessionRow & { serial: string };
/** Верфь проекта: применённое определение, дерево целей и вопросы к картине флота — она читается в миг вопроса. sessions — сессии проекта: перешла в другой — здесь её больше нет, ни слов, ни
 *  задач ей не шлют; everyone — все сессии флота. leads — ведущая цели: сессия с именем её тега, у верхней — корневая сессия проекта. */
export type Yard = Place & { def: YardDef; tree: Tree; row: Saved; sessions: () => Promise<Seated[]>; everyone: () => Promise<SessionRow[]>; root: (sessions: SessionRow[]) => Promise<Seated | undefined>; leads: (sessions: SessionRow[]) => Promise<(g: Goal) => Seated | undefined> };
export const yardWith = (p: Place, def: YardDef, row: Saved): Yard => {
  const root = async (sessions: SessionRow[]) => { const at = (await projects(p.w, p.fleet)).find((x) => x.id === p.project)?.root, s = bySerial(sessions, at); return ours(p, s) ? s : undefined; };
  const leads = async (sessions: SessionRow[]) => { const top = await root(sessions), mine = sessions.filter((s): s is Seated => ours(p, s)); return (g: Goal) => { const x = leadOf(g); return x.up ? mine.find((s) => sessionName(s.callsign) === x.tag) : top; }; };
  const everyone = () => sessionsOf(p.w, p.fleet);
  return { ...p, def, tree: treeOf(def), row, sessions: async () => (await everyone()).filter((s) => ours(p, s)), everyone, root, leads };
};
/** Верфь по записям; определение ещё не применено — null. */
export async function yardOf(p: Place): Promise<Yard | null> { const own = await savedIn(p.d, YardDef, p.project, "old_yard", "yard_apply"); return own && yardWith(p, own.def, own.row); }
/** Верфь, которая уже действует. Определение ложится последним: нет его — проект ещё переезжает, и отказ у всех один. */
export async function acting(p: Place): Promise<Yard> {
  const y = await yardOf(p);
  if (!y) throw new Refusal("no_yard", `проект ${p.project} переезжает с мастерской: повтори через минуту. Стоит дольше — переезд оборвался, его кончает yard_apply {move: true}`);
  return y;
}
/** Верфь проекта запроса: названного или проекта сессии. Проект на мастерской — отказ с именем её инструментов. */
export async function yardIn(ctx: Ctx, named?: string): Promise<Yard> {
  const { id } = await projectFor(ctx, named);
  if ((await active(ctx.env, ctx.fleet, id)) !== NAME) throw new Refusal("no_yard", `проект ${id} — на мастерской: board_get и board_do. Перевести на Верфь — yard_apply, порядок — fleet://guide/yard`);
  return acting(placeIn(ctx, id));
}
/** Верфь для работы, которую никто не ждёт с ответом: прежняя форма — строка журнала, а не отказ. */
export const quietly = (p: Place, lost: string): Promise<Yard | null> => yardOf(p).catch((e: unknown) => {
  if (!(e instanceof Refusal)) throw e;
  p.w.log.warn(lost, { module: NAME, fleet: p.fleet, project: p.project, ...errFields(e) });
  return null;
});

/* ===== Дело ===== */

type StoredCase = Omit<Case, "ready" | "pace" | "links" | "human" | "urgent"> & { ready: string; pace: string; links: string; human: number; urgent: number };
type StoredTask = Omit<Task, "options" | "cond" | "or"> & { options: string | null; cond: string | null; word: string | null };
export type Case = {
  n: number; tag: string | null; title: string; gist: string; machine: string; ready: ReadyLine[]; pace: Pace; place: string | null; links: string[]; who: string | null; asker: string | null; by: string; key: string | null; was: string | null; bid: string | null; answer: string | null;
  human: boolean; urgent: boolean; since: number; moved: number; after: number | null; decided: number; good: number | null; over: number | null; end: YardEnd | null; rev: string;
};
export type Task = Flow & { n: number; by: string; text: string; options: string[] | null; cond: When | null; told: number; sent: number | null };
/** told: слова машина взяла посреди хода. */
export const UNREAD = 2;
/** Дело со своими задачами и ответами. */
export type Full = { c: Case; tasks: Task[]; answers: Map<string, Answer> };

export const caseIn = (x: StoredCase): Case => ({ ...x, ready: JSON.parse(x.ready) as ReadyLine[], pace: JSON.parse(x.pace) as Pace, links: JSON.parse(x.links) as string[], human: !!x.human, urgent: !!x.urgent });
const taskIn = ({ word, ...x }: StoredTask): Task => ({ ...x, or: word, options: x.options === null ? null : JSON.parse(x.options) as string[], cond: x.cond === null ? null : JSON.parse(x.cond) as When });

/** Чтение дел по условию which — со всеми задачами и ответами; fullOf складывает строки. */
export const READ = (which: string, ...params: (string | number)[]): Op[] => { const of = `n IN (SELECT n FROM cases WHERE ${which})`; return [[`SELECT * FROM cases WHERE ${which} ORDER BY n`, ...params], [`SELECT * FROM tasks WHERE ${of} ORDER BY k`, ...params], [`SELECT * FROM answers WHERE ${of}`, ...params]]; };
export function fullOf(cases: StoredCase[], tasks: StoredTask[], answers: (Answer & { n: number; row: string })[]): Full[] {
  const by = <T extends { n: number }>(rows: T[]) => { const m = new Map<number, T[]>(); for (const x of rows) m.get(x.n)?.push(x) ?? m.set(x.n, [x]); return m; }, mine = by(tasks), said = by(answers);
  return cases.map((x) => ({ c: caseIn(x), tasks: (mine.get(x.n) ?? []).map(taskIn), answers: new Map((said.get(x.n) ?? []).map(({ n: _, row, ...a }) => [row, a])) }));
}
export const casesBy = async ({ d }: Pick<Place, "d">, which: string, ...params: (string | number)[]): Promise<Full[]> => fullOf(...((await d.batch(READ(which, ...params))) as unknown as Parameters<typeof fullOf>));
export const OPEN = "over IS NULL";
/** Дела seed и те, с кем их слили, до конца цепочки — таблицей at: на основное ведёт первая ссылка дубля, дописать к ней можно только сзади. */
export const withMain = (project: string, seed: string): string => `WITH RECURSIVE at(n) AS (${seed} UNION SELECT CAST(substr(json_extract(links, '$[0]'), ${caseId(project, 0).length}) AS INTEGER) FROM cases JOIN at USING (n) WHERE end = 'dup')`;

/** Столько последних слов отказа помнит запись правки: больше за один круг не прочесть. */
const NOES = 12;
/** Отказ о правке x — ревью или CI — лежит отдельно от того, что с нею: спрошенное у GitHub его не сотрёт, когда бы ни ответило. */
export const spurn = (x: string): string => `✕ ${x}`;
/** Кто слышал отказ — его since: 0 — никто, 1 — приёмщица и ведущая, позже — час, когда его услышала работница. */
const LED = 1;
const unheard = (a: Answer, to: "work" | "lead"): boolean => a.since < (to === "work" ? LED + 1 : LED);
/** Отказы о правках names, что в силе: сказаны после сдачи или работница их ещё не слышала — сдача им не ответ, и стоят они, как сказанные с нею. */
const spurned = (names: string[], answers: Full["answers"], sent: number): { x: string; a: Answer }[] => names.flatMap((x) => { const a = answers.get(spurn(x)); return a && (a.at >= sent || a.since <= LED) ? [{ x, a: { ...a, at: Math.max(a.at, sent) } }] : []; });
const told = (all: { x: string; a: Answer }[]): string[] => all.flatMap(({ x, a }) => a.text.split("\n").map((t) => `${x}: ${t}`));
/** Событие о правке x дела f: words — слова отказа, новые — вслед за прежними; end — слита («да») или закрыта («нет»), и отказ снят; ни того ни другого — открыли снова. Что с правкой на самом деле,
 *  скажет GitHub: его спросят сейчас, если об этом исходе ещё не знают. to — кому об отказе говорят тем же разом: пусто — никому, скажет строка о правках или проход. */
export function learntOps({ c: { n }, tasks, answers }: Full, x: string, { words, end, to }: { words?: string[]; end?: "yes" | "no"; to?: "work" | "lead" }, now: number): Op[] {
  const sent = sentAt({ tasks }), [live] = spurned([x], answers, sent), was = answers.get(x);
  if (words) return [answerOp(n, spurn(x), { word: "no", text: [...(live ? live.a.text.split("\n").filter((t) => !words.includes(t)) : []), ...words].slice(-NOES).join("\n"), at: now, since: Math.min(to === "work" ? now : to ? LED : 0, live && live.a.since <= LED ? live.a.since : now), noes: 0 })];
  return [...(end ? [["DELETE FROM answers WHERE n = ? AND row = ?", n, spurn(x)] as Op] : []), ...(was && !(end && was.at >= sent && was.word === end) ? [answerOp(n, x, { word: "early", text: "", at: 0, since: now, noes: was.noes })] : [])];
}
/** Отказы о правках дела, у которого строки о них сейчас нет: работнице их скажет сама задача. to — только те, которых не слышала работница или, пока она не за делом, никто. */
export const unsaidOf = ({ c, tasks, answers }: Full, ready: Line[], to?: "work" | "lead"): string[] => (ready.some((l) => l.ask === "pr") ? [] : told(spurned(editsOf(c.links), answers, sentAt({ tasks })).filter(({ a }) => !to || unheard(a, to))));
/** Об отказах, что в силе у правок дела, с этого мига знает работница, а сказали не ей (lead) — приёмщица и ведущая. */
export const heardOps = ({ c, tasks, answers }: Full, now: number, to: "work" | "lead" = "work"): Op[] => { const all = spurned(editsOf(c.links), answers, sentAt({ tasks })).filter(({ a }) => unheard(a, to)); return all.length ? [["UPDATE answers SET at = ?1, since = ?2 WHERE n = ?3 AND row IN (SELECT value FROM json_each(?4))", now, to === "work" ? now : LED, c.n, JSON.stringify(all.map(({ x }) => spurn(x)))]] : []; };
/** Дубль f отдаёт основному into записи всех правок, что ему называли, и снятых на время тоже: событие о них найдёт основное. Отказы в силе — с этого мига: там их не слышал никто. */
export function broughtOps(into: Full, f: Full, now: number): Op[] {
  const names = [...f.answers.keys()].filter(isEdit);
  return [...namedOps(names, now, into.c.n), ...spurned(names, f.answers, sentAt(f)).flatMap(({ x, a }) => learntOps(into, x, { words: a.text.split("\n") }, now))];
}
/** Ответ строки pr — из записей самих правок: сказанное о правке одно, как бы ни менялись набор и слова строки. Забракована хоть одна — «нет» словами о каждой такой; о какой-то после сдачи ещё не
 *  спрошено — ответа нет; открыта — «рано»; слита хоть одна (коммит слит уже) — «да»; закрыты все — «нет». */
function editsSay(names: string[], answers: Full["answers"], sent: number): Answer | undefined {
  const bad = spurned(names, answers, sent), fresh = names.flatMap((x) => { const a = isCommit(x) ? { word: "yes", text: "", at: sent, since: sent, noes: 0 } satisfies Answer : answers.get(x); return a && a.at >= sent ? [{ x, a }] : []; });
  const noes = Math.max(0, ...[...answers].flatMap(([k, a]) => (isEdit(k) ? a.noes : []))), prs = names.filter((x) => !isCommit(x)).join(", "), open = fresh.filter(({ a }) => a.word === "early"), mute = open.find(({ a }) => a.text);
  const say = (of: typeof fresh, word: YardWord, text: string): Answer => ({ word, text, at: Math.max(...of.map(({ a }) => a.at)), since: Math.min(...of.map(({ a }) => a.since)), noes });
  if (bad.length) return say(bad, "no", told(bad).join("\n"));
  if (fresh.length < names.length) return undefined;
  if (open.length) return say(open, "early", mute ? `${mute.x}: ${mute.a.text}` : `${open.map(({ x }) => x).join(", ")}: открыт`);
  return fresh.some(({ a }) => a.word === "yes") ? say(fresh, "yes", prs) : say(fresh, "no", `${prs}: закрыт без слияния. Назови новый запрос, а не нужна правка — сдай «не выходит»`);
}
/** Действующие ответы. Вопрос узнают целиком (keyOf): о другом ответа просто нет. О правках он выводится из их записей. «Нет» человека — об условии, а не о наборе правок: сменился только набор —
 *  оно в силе, а решала с тех пор ведущая — спросят заново, и прежнее «да» о другом наборе уже не в счёт. */
function liveOf(ready: Deed["ready"], { c, answers }: Pick<Full, "c" | "answers">, sent: number): Full["answers"] {
  const live = new Map(answers);
  for (const l of ready) {
    const key = keyOf(l), own = answers.get(key), no = l.ask === "human" && !l.plan ? kinOf(answers, key).at(-1) : undefined;
    const says = l.ask === "pr" && l.edits ? editsSay(l.edits.split(", "), answers, sent) : no?.word !== "no" || no.at < sent || no === own ? own : no.at > c.decided ? no : undefined;
    if (says) live.set(key, says); else live.delete(key);
  }
  return live;
}
/** Дело возвращают в работу из-за «нет»: круг засчитан каждой строке, что его сказала. */
export function roundOps(tree: Tree, f: Full): Op[] {
  const { ready, answers } = deedOf(tree, f), sent = sentAt(f);
  return ready.flatMap((l): Op[] => { const key = keyOf(l), a = answers.get(key); return a?.word === "no" && a.at >= sent ? [["UPDATE answers SET noes = ? WHERE n = ? AND row IN (SELECT value FROM json_each(?))", turnsOf(answers, key) + 1, f.c.n, JSON.stringify(l.ask === "pr" && l.edits ? l.edits.split(", ") : [...f.answers.keys()].filter((k) => stemOf(k) === stemOf(key)))]] : []; });
}
/** Дело глазами правила хода: действующие строки, ответы и сроки — от дела и его целей. У поручения строк нет: примет его та, кто дала. Готово оно, пока каждая действующая строка —
 *  «да», а ведущая не велела делать дальше: сменили условия или правку, ушло число — и готовым оно уже не считается. */
export function deedOf(tree: Tree, { c, tasks, answers }: Full): Deed {
  const ready = c.tag === null ? [] : readyOf(tree, { ...c, tag: c.tag }), sent = sentAt({ tasks }), live = liveOf(ready, { c, answers }, sent);
  const holds = c.bid === null && ready.every((l) => { const a = live.get(keyOf(l)); return a?.word === "yes" && (!!l.plan || a.at >= sent); });
  return { ready, tasks, answers: live, after: c.after, decided: c.decided, bid: c.bid !== null, good: holds ? c.good : null, terms: termsOf(goalOf(tree, c.tag), c.pace) };
}
/** Имя сессии, которую открывают на задачу дела: его номер, а у приёмки — и кто отвечает: назвала строка модель — её словами. Место прежней у того же ответчика занято ею: следующая — вторая. */
export function seatName(project: string, { c, tasks }: Pick<Full, "c" | "tasks">, t: Pick<Task, "kind" | "row">): string {
  const model = askOf(t.row ?? "").replace(/^session:?/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32).replace(/-$/, ""), before = new Set(tasks.slice(0, tasks.findIndex((x) => x === t)).flatMap((x) => (t.kind === "judge" && x.kind === "judge" && x.who && askOf(x.row!) === askOf(t.row!) ? x.who : []))).size;
  return [caseId(project, c.n), ...(t.kind === "judge" ? ["judge"] : []), ...(model ? [model] : []), ...(before ? [before + 1] : [])].join("-");
}
/** Место ли это задачи t: сессию открыла Верфь под её именем — пока ответ машины в пути или потерялся, выдаёт её оно. Кто дело делал, тот его не принимает, и наоборот, а принимавшая за одного
 *  ответчика не отвечает за другого: это — по номеру, имя сменить можно. */
export const seats = (p: Pick<Place, "project">, f: Pick<Full, "c" | "tasks">, t: Pick<Task, "kind" | "row">, s: SessionRow): boolean =>
  s.by === YARD && ours(p, s) && sessionName(s.callsign) === seatName(p.project, f, t) && !f.tasks.some((x) => x.who === s.serial && askOf(x.row ?? "") !== askOf(t.row ?? ""));
const DUE = "Срок пришёл: ";
export const dueText = (or: string | null): string => `${DUE}${or ?? ""}`;
export const isDue = (t: Pick<Task, "text">): boolean => t.text.startsWith(DUE);
/** Чего ждали, пришло раньше часа: what — что именно, or — что думали сделать в час. */
export const sooner = (what: string, or: string | null): string => `${what}${or ? ` (на срок было: ${or})` : ""}`;
/** Отвозили ли задачу хоть раз: срок бывает только у отвезённой, а слова срока едут заново. */
export const carried = (t: Pick<Task, "sent" | "text">): boolean => t.sent !== null || isDue(t);
/** Слова задачи, когда сказать больше нечего. */
export const BARE = { plan: "напиши замысел", do: "сделай дело" };
/** Вопрос, каким его видит человек: у вопроса без дела, пока он и есть заголовок, — суть. */
export const askText = ({ c }: Pick<Full, "c">, t: Pick<Task, "text">): string => (c.tag === null && t.text === c.title ? c.gist || t.text : t.text);
/** Слова работы, которых ещё никто не прочёл: велённое ведущей или задача, не взятая машиной. Новые (words) встают за ними, а не вместо них: пока рук или связи нет, сказать успевают не раз.
 *  Заголовок поручения и служебное «сделай дело» придут и так. */
export function onto({ c, tasks }: Pick<Full, "c" | "tasks">, words = ""): string {
  const last = tasks.findLast(isWork), old = c.bid ?? (last && !carried(last) ? last.text : "");
  return [old === c.title || Object.values(BARE).includes(old) ? "" : old, words].filter(Boolean).join(". Следом сказано: ");
}
/** Ведёт ли who дело без перерыва: прежняя отвезённая задача того же рода — её. Нет — дела она не видела или с тех пор его вела другая: «Что было» приходит вместе с задачей. */
export const met = ({ tasks }: Pick<Full, "tasks">, t: Pick<Task, "k" | "kind" | "row">, who: string | null): boolean => tasks.findLast((x) => x.k !== t.k && carried(x) && isWork(x) === isWork(t) && stemOf(x.row ?? "") === stemOf(t.row ?? ""))?.who === who;
/** Поручение и дело, названное сессии: слова — ей одной. Не стало её — это конец задачи, а не работа другой. */
export const given = ({ c }: Pick<Full, "c">, t: Pick<Task, "kind">): boolean => c.tag === null || (!!c.who && t.kind !== "judge");
/** Столько ждут ответа обращения: три предела запроса. Дольше — Worker умер посреди, и обращаются снова: ввод несёт номер задачи, второго не будет. */
export const FLIGHT_MS = 6 * 60_000;
/** Задача, которую ещё не отвезли. Ожидания себе не возят: в свой час о нём скажет ответ. */
export const unsent = ({ c, tasks }: Pick<Full, "c" | "tasks">): Task | undefined => tasks.find((t) => t.over === null && t.sent === null && !(c.tag === null && c.asker === t.who));
/** Обращение, которое везёт слова задачи; в нём их версия — час at. */
export const sendId = (t: Pick<Task, "k" | "at">): string => `send/${t.k}/${t.at}`;
/** Чьи задачи этих дел, если служба того ещё не записала: ответ машины в пути или потерялся, а открытую сессию выдаёт имя. Номер ложится сразу: дальше её узнают по нему все. */
export async function claim(p: Place, sessions: SessionRow[], cases: Full[]): Promise<void> {
  const ops = cases.flatMap((f): Op[] => {
    const t = unsent(f), s = t && t.kind !== "ask" && !given(f, t) && !bySerial(sessions, t.who) ? sessions.find((x) => seats(p, f, t, x)) : undefined;
    if (!t || !s?.serial) return [];
    t.who = s.serial;
    return [["UPDATE tasks SET who = ? WHERE k = ? AND at = ? AND sent IS NULL", s.serial, t.k, t.at]];
  });
  if (ops.length) await p.d.batch([...ops, BUMP]);
}
/** Дела, о чьих задачах машина ещё не сказала последнего: не отвезены или взяты, а прочли ли их, неизвестно. */
export const COMING = `n IN (SELECT n FROM tasks WHERE over IS NULL AND (sent IS NULL OR told = ${UNREAD}))`;
export const goalOf = ({ of, top }: Tree, tag: string | null): Goal => (tag && of.get(tag)) || top;

/** Правка дела: поля, новые строки хронологии и записи рядом — задачи, ответы. */
export type Edit = { set?: Partial<Omit<Case, "n" | "rev" | "moved">>; lines?: { text: string; by: string; sys?: boolean }[]; ops?: Op[] };
const stored = (v: unknown) => (v === undefined || v === null ? null : typeof v === "boolean" ? Number(v) : typeof v === "object" ? JSON.stringify(v) : (v as string | number));
export const lineOps = (n: number, lines: NonNullable<Edit["lines"]>, now: number): Op[] => lines.map((l) => ["INSERT INTO lines (n, at, by, text, sys) VALUES (?, ?, ?, ?, ?)", n, now, l.by, l.text, l.sys ? 1 : 0]);
/** У каждой названной делу правки — своя запись, с этого мига: события о ней найдут дело и тогда, когда её на время сняли. n — дело; нет — только что заведённое. */
export const namedOps = (links: string[], now: number, n?: number): Op[] => { const its = editsOf(links); return its.length ? [[`INSERT OR IGNORE INTO answers (n, row, word, text, at, since, noes) SELECT ${n ?? "(SELECT max(n) FROM cases)"}, value, 'early', '', 0, ?, 0 FROM json_each(?)`, now, JSON.stringify(its)]] : []; };
/** Правка дела записями пачки. */
export const editOps = (n: number, e: Edit, now: number): Op[] => {
  const set = { ...e.set, moved: now, rev: newId("y") };
  return [...namedOps(e.set?.links ?? [], now, n), [`UPDATE cases SET ${Object.keys(set).map((k) => `${k} = ?`).join(", ")} WHERE n = ?`, ...Object.values(set).map(stored), n], ...lineOps(n, e.lines ?? [], now), ...(e.ops ?? [])];
};
/** Час правки прочитанного дела — позже каждой его задачи и её конца: сказанное о ней или о сданном не должно выйти сказанным прежде, хотя бы проход и правку записали в один миг или по
 *  разным часам. */
export const after = ({ tasks }: Pick<Full, "tasks">): number => Math.max(Date.now(), ...tasks.map((t) => Math.max(t.at, t.over ?? 0) + 1));
/** Записать правку прочитанного дела. Проверили и записали — одна операция, и всё, на чём стоит решение, сверяют здесь: дело — прежнее и на месте, also — и второе дело пачки, row — определение то же, stops —
 *  свои условия действия: вернули строки — решали по прежнему, и не пишется ничего. Ответ — прошла ли. */
export async function edit({ d, row }: Pick<Place, "d"> & { row?: Saved }, c: Pick<Case, "n" | "rev">, e: Edit, now: number, { also = c, stops = [] }: { also?: Pick<Case, "n" | "rev">; stops?: Op[] } = {}): Promise<boolean> {
  const all: Op[] = [["SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM cases WHERE n = ? AND rev = ?) OR NOT EXISTS (SELECT 1 FROM cases WHERE n = ? AND rev = ?)", c.n, c.rev, also.n, also.rev], ...(row ? [["SELECT 1 FROM def WHERE at <> ?", row.at] as Op] : []), ...stops];
  return "rows" in (await d.batchUnless([all.map(([sql]) => `SELECT 1 WHERE EXISTS (${sql})`).join(" UNION ALL "), ...all.flatMap(([, ...params]) => params)], [...editOps(c.n, e, now), BUMP]));
}
/** Правка дела n по событию: второй раз его не пришлют, поэтому дело, которое сменилось с чтения, читают и решают снова, а слитое тем временем с другим — правят то, другое. change вернул пусто —
 *  править нечего. Ответ — номер дела, в которое правка легла. */
export async function revise(p: Place, n: number, change: (f: Full, now: number) => Edit | undefined | Promise<Edit | undefined>): Promise<number | undefined> {
  for (let i = 0; i < 9; i++) {
    const [f] = await casesBy(p, `n IN (${withMain(p.project, "SELECT ?")} SELECT n FROM at) AND end IS NOT 'dup'`, n), now = f ? after(f) : 0, e = f && (await change(f, now));
    if (!f || !e) return undefined;
    if (await edit({ d: p.d }, f.c, e, now)) return f.c.n;
  }
  p.w.log.warn("событие в дело не легло: его всё время правят", { module: NAME, fleet: p.fleet, project: p.project, case: caseId(p.project, n) });
  return undefined;
}
/** Новая задача. */
export type Fresh = { kind: Task["kind"]; row?: string; who: string | null; by: string; text: string; options?: string[]; till?: number; or?: string; cond?: When };
export const taskOp = (n: number, t: Fresh, now: number): Op => ["INSERT INTO tasks (n, kind, row, who, by, text, options, at, heard, till, word, cond) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING k", n, t.kind, t.row ?? null, t.who, t.by, t.text, stored(t.options), now, now, t.till ?? null, t.or ?? null, stored(t.cond)];
/** Задача кончена. */
export const overOp = (k: number, end: NonNullable<Task["end"]>, line: string | null, now: number): Op => ["UPDATE tasks SET over = ?, end = ?, line = coalesce(?, line), told = 0 WHERE k = ? AND over IS NULL", now, end, line, k];
export const answerOp = (n: number, row: string, a: Answer): Op => ["INSERT OR REPLACE INTO answers (n, row, word, text, at, since, noes) VALUES (?, ?, ?, ?, ?, ?, ?)", n, row, a.word, a.text, a.at, a.since, a.noes];
/** Человек сказал words о деле f и ни на что не ответил — к чему слова, говорит key (SAID): срока у открытого вопроса больше нет, а слова, вслед за теми, что ещё в силе, помнит дело (unsettled).
 *  Возразил о готовом — погасло и всё, что он принял раньше, молчанием или сам, даже если такой строки у дела сейчас нет: её спросят снова. */
export function saidOps(tree: Tree, f: Full, key: string, words: string, now: number): Op[] {
  const { c: { n }, tasks, answers } = f, asked = tasks.flatMap((t) => (t.kind === "ask" && t.row !== null && saidOf(t.row) === SAID.row ? t.row : [])), rows = [...asked, ...deedOf(tree, f).ready.flatMap((l) => (l.ask === "human" && !l.plan ? keyOf(l) : []))];
  const had = key === SAID.row && rows.length && rows.every((row) => unsettled(f, row) === undefined) ? "" : answers.get(key)?.text;
  return [["UPDATE tasks SET till = NULL, word = NULL, heard = ? WHERE n = ? AND kind = 'ask' AND over IS NULL", now, n], answerOp(n, key, { word: "early", text: [had, words].filter(Boolean).join(" · "), at: now, since: now, noes: 0 }),
    ...(key === SAID.row ? [["UPDATE answers SET word = 'early', text = '', at = 0 WHERE n = ? AND word = 'yes' AND row IN (SELECT value FROM json_each(?))", n, JSON.stringify(asked)] as Op] : [])];
}
/** Сказанное к вопросам ведущей решено: человек на такой ответил, или она велела делать. */
export const settledOp = (n: number): Op => ["DELETE FROM answers WHERE n = ? AND row = ?", n, SAID.own];
/** Дело, каким оно заводится; номер ему дадут записи. */
export const newCase = (c: Partial<Case> & Pick<Case, "title" | "by">, now: number): Omit<Case, "n"> => ({
  tag: null, gist: "", machine: "", ready: [], pace: {}, place: null, links: [], who: null, asker: null, key: null, was: null, bid: null, answer: null, human: false, urgent: false, after: null, decided: 0, good: null, over: null, end: null,
  ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) as typeof c, since: c.since ?? now, moved: now, rev: newId("y"),
});
/** Новое дело записями пачки: первая отдаёт его номер. */
export function addOps(c: Parameters<typeof newCase>[0], o: { tasks?: Fresh[]; lines?: Edit["lines"] }, now: number): Op[] {
  const all = newCase(c, now);
  const keys = Object.keys(all), it = "(SELECT max(n) FROM cases)";
  return [
    [`INSERT INTO cases (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")}) RETURNING n`, ...Object.values(all).map(stored)],
    ...(o.lines ?? []).map((l): Op => [`INSERT INTO lines (n, at, by, text, sys) SELECT ${it}, ?, ?, ?, ?`, now, l.by, l.text, l.sys ? 1 : 0]),
    ...namedOps(all.links, now),
    ...(o.tasks ?? []).map((t): Op => { const [sql, , ...rest] = taskOp(0, t, now); return [sql.replace("VALUES (?,", `SELECT ${it},`).replace(") RETURNING", " RETURNING"), ...rest]; }),
  ];
}
/** Завести дело. stop вернул строки — дела нет, вот оно: открытое дело того же ключа или числа. */
export async function add({ d }: Pick<Place, "d">, c: Parameters<typeof addOps>[0], o: Parameters<typeof addOps>[1] & { stop?: Op }, now: number): Promise<{ n: number } | { was: number }> {
  const r = await d.batchUnless(o.stop ?? ["SELECT 1 WHERE 0"], [...addOps(c, o, now), BUMP]);
  return "stopped" in r ? { was: Number(r.stopped[0]!.n) } : { n: Number(r.rows[0]![0]!.n) };
}

/** Слова о деле. Той, кто его делает: word — ведущей, человека и GitHub, его читают раньше, чем действуют; note — соседа, к сведению. stop — той, чью задачу сняли. news — вести
 *  самой сессии: ведущей, спросившей, ждущей; они дойдут и после конца дела. edit — чужая правка дела цели who: её ведущей, сводкой; цели больше нет — ведущей нынешней цели дела (tag). */
export type Say = { id: number; n: number; who: string; kind: "word" | "note" | "stop" | "news" | "edit"; text: string; at: number; /** поручение n кончено, и его ещё могут вернуть */ back?: number; tag?: string | null };
/** Везёт их проход; who — не сессия: говорить некому, и строку он снимет. */
export const sayOp = (n: number, who: string, kind: Say["kind"], text: string, now: number): Op => ["INSERT INTO says (n, who, kind, text, at) VALUES (?, ?, ?, ?, ?)", n, who, kind, text, now];

/** Делать дело сейчас некому, и само оно в работу не вернётся: сдано, встало или кончено. */
export const idle = (tree: Tree, f: Full, now: number): boolean => f.c.over !== null || rests(deedOf(tree, f), now);
/** Слово делу: той, кто его делает, — сейчас или следующей, а идёт приёмка — и приёмщице. Ожидание себе и вопрос человеку держит давшая: слово о них — ей, и дойдёт оно, хотя бы дело тем
 *  временем кончилось. Делать дело некому — сдано, встало, под присмотром, кончено — слышит и ведущая (lead), а о поручении — давшая: нужна ли работа, решать ей; слова самой приёмщицы ей ни к чему,
 *  скажет ответ. by — кто говорит: себе самой слова не шлют. later — той, кто будет делать, скажет сама задача. */
export function wordOps(y: Pick<Yard, "project" | "tree">, f: Full, kind: "word" | "note", text: string, now: number, { by, lead, later }: { by?: string; lead?: string; later?: boolean }): Op[] {
  const { c: { n, tag, asker }, tasks } = f, judge = tasks.find((t) => t.over === null && t.kind === "judge"), last = tasks.findLast(isWork)?.who, boss = tag === null ? asker : lead;
  if (tag === null && (!last || last === asker)) return asker && asker !== by ? [sayOp(n, asker, "news", text, now)] : [];
  const heard = [...(later || (by && by === last) ? [] : [""]), ...(judge && judge.who !== by ? [judge.who ?? seatName(y.project, f, judge)] : [])].map((who) => sayOp(n, who, kind, text, now));
  return [...heard, ...(boss && boss !== by && !(by && by === judge?.who) && idle(y.tree, f, now) ? [sayOp(n, boss, "news", text, now)] : [])];
}

/** Правки среди links, которых у дела ещё не было. */
export const freshIn = ({ c }: Pick<Full, "c">, links: string[]): string[] => editsOf(links).filter((l) => !editsOf(c.links).includes(l));

/* ===== Люди и сессии ===== */

export const ours = (p: Pick<Place, "project">, s: SessionRow | undefined): s is Seated => !!s?.serial && s.spec.project === p.project;
/** Папка рук верхней цели: под корневой они легли бы россыпью в сам список проекта. */
export const FOLDER = (project: string): string => `${project}-hands`;
export const folderIn = (p: Pick<Place, "project">, sessions: SessionRow[]): SessionRow | undefined => sessions.find((s) => s.by === YARD && ours(p, s) && s.spec.name === FOLDER(p.project));
export const nameOf = (who: string, sessions: SessionRow[]): string => bySerial(sessions, who)?.callsign ?? who;
/** Остановила её не Верфь: такую она не поднимает и не убирает. Уложенную за тишину поднимает любое её дело. */
export const held = (s: Pick<SessionRow, "state" | "halt"> | undefined): boolean => s?.state === "stopped" && s.halt?.by !== YARD;
/** Ввода ей не дают: её остановил человек или она упала. Ради слов и ответов таких не поднимают — ждут, пока встанет; упавшую поднимает только новая задача. */
export const down = (s: SessionRow | undefined): boolean => held(s) || s?.state === "failed";
/** До какого часа сессия с человеком: час тишины после его слова. Часа машина не назвала — говорил он раньше, чем его стали записывать. */
export const withHuman = ({ humanAt = 0 }: Pick<SessionRow, "humanAt">, quiet: number): number => humanAt + quiet;

/* ===== Вести ===== */

export const said = (p: Place): Promise<void> => changed({ platform: p.w.platform, fleet: p.fleet, trace: p.trace }, NAME, changedWhat("yard", p.project));
/** Строка истории флота от Верфи: по ним считаются её числа. Не записалась — строка журнала службы. */
export const history = (p: Place, l: { msg: "case" | "wake"; kind: string; n?: number; who: string; text: string; data?: Record<string, unknown> }): Promise<void> =>
  historyLine(p.env, p.w.fetch, p.fleet, { file: NAME, msg: l.msg, kind: l.kind, machine: machineOf(l.who) ?? "", session: kindOf(l.who) === "session" ? l.who : "", text: l.text.slice(0, 500), data: { project: p.project, ...(l.n === undefined ? {} : { case: caseId(p.project, l.n) }), by: l.who, ...l.data } })
    .catch((e: unknown) => p.w.log.warn("строка истории Верфи не записалась", { module: NAME, fleet: p.fleet, ...errFields(e) }));
export const cut = (text: string, max = 200): string => (text.length > max ? `${text.slice(0, max)}…` : text);

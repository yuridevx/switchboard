// Обращения Верфи наружу: отвезти задачу, спросить GitHub и проверку, вернуть ответ, открыть ведущую, прислать сводку, отпустить сессию. Каждое — своим правилом часов и со
// своим пределом. Удалось — итог в записях, отметки «в пути» нет; не удалось — отметка стоит, и через её предел проход обратится снова. В номере обращения — версия того, что
// везут: им же помечен ввод, и второго машина не примет, а итог о прежних словах в новые не запишется.
import { askerOf, bySerial, caseId, casePath, errFields, fill, isUp, kindOf, machineOf, NAME_FITS, Refusal, type SessionDef, type SessionRow, sessionName, sha256hex, shopPath, YARD } from "@sb/protocol";
import { ask as toMachine, ran, told } from "../../machine.ts";
import type { Op } from "../../records.ts";
import { on } from "../clock/contract.ts";
import { prOutcome } from "../github/contract.ts";
import { exact } from "../keys/contract.ts";
import { former, summon } from "../work/contract.ts";
import { answerOp, BUMP, CALL, type Case, callPass, casesBy, cut, deedOf, editOps, FOLDER, folderIn, type Full, given, goalOf, held, history, isDue, lineOps, met, NAME, nameOf, overOp, placeOf, type Say, seatName, seats, sendId, spurn, type Task, UNREAD, unsent, type Yard, yardOf } from "./base.ts";
import { hearer, rest } from "./decide.ts";
import { answered, keyOf, kinOf, next, opened, sentAt } from "./flow.ts";
import { type Goal, handFor, isCommit, leadOf, POST, postsOf, seatOf, tagsFor, titleOf, windowsOf } from "./tree.ts";
import { errandText, judgeText, leadText, newest, ownText, type Past, sentBy, WHOLE, wholeBy, workText } from "./words.ts";
import { worldOf } from "./world.ts";

/** Удалось: записи итога; pass — итог меняет решения: проход нужен сейчас. Не удалось — почему: отметка «в пути» стоит; стоит она и у слова, которое взяли, а ещё не прочли (hold).
 *  unless вернул строки — везли уже не то, что в записях: итога не пишут. */
type Done = { why?: string; hold?: true; ops?: Op[]; pass?: boolean; unless?: Op };
type Input = Record<string, unknown> & { project: string; id: string };
/** Удалось — записи итога; нет — почему. */
const done = (r: { callsign: string } | { ok: true } | { why: string }, ops: Op[] = []): Done => ("why" in r ? { why: r.why } : { ops });

/** Номер ввода — от номера обращения: повтор второго ввода не даёт. */
async function uuidOf(y: Yard, key: string): Promise<string> { const h = await sha256hex(`${y.fleet}/${y.project}/${key}`); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; }

/** Предмет для имени сессии: начало слов о нём, целыми словами. */
const brief = (text: string): string => (text.length > NAME_FITS ? `${text.slice(0, text.lastIndexOf(" ", NAME_FITS) + 1 || NAME_FITS).replace(/[\s,.:;·—-]+$/, "")}…` : text);
/** Чем открыть сессию имени name: документ с точной моделью и местом под ведущей. Точного имени нет — причина словами. */
async function specFor(y: Yard, sessions: SessionRow[], o: { g: Goal; who: "worker" | "judge" | "lead"; name: string; title: string; first?: SessionDef; seat?: Goal }): Promise<{ to: string; spec: Record<string, unknown> } | { why: string }> {
  const root = await y.root(sessions), hand = handFor(o.g, o.who, { at: root ? `@${machineOf(root.callsign)}` : "", cwd: root?.spec.cwd ?? "~", key: root?.spec.key, model: root?.spec.model, effort: root?.spec.effort, tags: root?.spec.tags }, o.first);
  if (!hand.at || !hand.key || !hand.model) return { why: "чем открыть сессию, не сказано, а корневой у проекта нет: назови at, key и model в worker" };
  const x = await exact(y, { key: hand.key, model: hand.model, ...(hand.effort ? { effort: hand.effort } : {}) });
  if (!("model" in x)) return x;
  const tags = tagsFor(hand, o.g, o.seat), above = o.who === "lead" ? undefined : ((!leadOf(o.g).up && folderIn(y, sessions)) || (await y.leads(sessions))(o.g))?.serial;
  return { to: hand.at, spec: { name: o.name, cwd: hand.cwd, project: y.project, key: hand.key, model: x.model, ...(x.effort ? { effort: x.effort } : {}), ...(tags ? { tags } : {}), title: o.title, ...(above ? { under: above } : {}) } };
}
/** Ввод сессии, которая есть, от имени from. Стоящей машина ввода не даёт: уложенную самой Верфью и упавшую её дело сперва поднимает, а кого остановил человек, тех не поднимают —
 *  отказ и придёт. Номер и проект — чей ввод: картина отстаёт, под этим именем уже может стоять другая, а эта — работать в другом проекте. */
async function reach(y: Yard, s: SessionRow, from: string, frame: Record<string, unknown> & { type: string; to: string }, key: string): ReturnType<typeof toMachine> {
  const up = isUp(s.state) || held(s) ? { ok: true as const } : await toMachine(y.w, y.fleet, y.trace, YARD, { type: "session.start", to: s.callsign, ...whom(y, s) });
  return up.ok ? toMachine(y.w, y.fleet, y.trace, from, { ...frame, ...whom(y, s), uuid: await uuidOf(y, key) }) : up;
}
const whom = (y: Yard, s: SessionRow) => ({ serial: s.serial, project: y.project });
/** Взяла, а ход ввода ещё не прочёл. На повтор номера машина отвечает о прежнем вводе: так узнают, прочла ли его сессия. */
const queued = (r: { result?: unknown }): number => ((r.result as { queued?: boolean } | undefined)?.queued ? UNREAD : 0);
/** Чьими словами говорят с той, у кого задача: поручение и дело, с которым её назвали сразу, — словами давшей, ей же машина отдаст и вопросы о нём; прочее — Верфи: о деле решали и потом — отдала его, может быть, не завёвшая, и давшую называют сами слова. */
const voice = (f: Full, t: Task, sessions: SessionRow[]): string => (given(f, t) && (f.c.tag === null || !f.c.decided) ? nameOf(t.by, sessions) : YARD);
/** Задача и ответ на поручение — от имени той, кто дала или ответила; человека и ушедшую машина не знает — от Верфи. */
const hand = (y: Yard, s: SessionRow, by: string, what: { kind: "task" | "result"; ticket: string; text: string }, key: string) => reach(y, s, kindOf(by) === "session" ? by : YARD, { type: "notice", to: s.callsign, ...what }, key);
/** Сказать словами Верфи — после хода, одной сводкой с прочим. */
const wake = async (y: Yard, s: SessionRow, text: string, key: string) => heard(y, s.callsign, text, await reach(y, s, YARD, { type: "role.wake", to: `@${machineOf(s.callsign)}`, name: sessionName(s.callsign), text }, key));
/** Открыть сессию имени name по документу; первый ввод — задача дела ticket, у ведущей — слова. */
const open = async (y: Yard, made: { to: string; spec: object }, name: string, text: string, key: string, ticket?: string) =>
  heard(y, `${name}${made.to}`, text, await toMachine(y.w, y.fleet, y.trace, YARD, { type: "role.wake", to: made.to, name, text, spec: made.spec, uuid: await uuidOf(y, key), ...(ticket ? { ticket } : {}) }), ticket);
/** Дошёл ли ввод — строкой истории. */
async function heard(y: Yard, who: string, text: string, r: Awaited<ReturnType<typeof toMachine>>, ticket?: string): Promise<{ serial?: string; callsign: string; queued?: boolean } | { why: string }> {
  await history(y, { msg: "wake", kind: r.ok ? (ticket ? "task" : "digest") : "failed", who, text: r.ok ? text : r.why, ...(ticket ? { data: { case: ticket } } : {}) });
  return r.ok ? (r.result as { serial?: string; callsign: string; queued?: boolean }) : { why: r.why };
}

/** Часть для машин прежнего тикета — словами задачи: у давнего она больше, чем сессия прочтёт, и нужнее её конец. */
async function oldText(y: Yard, c: Case): Promise<string> {
  const { text, gone } = newest(await machineText(y, c), WHOLE / 2);
  return gone ? `Начало прежнего тикета, ещё ${gone} знаков, — ${wholeBy(caseId(y.project, c.n))}\n…${text}` : text;
}
/** Слова задачи — сессии, у которой она в руках. */
async function wordsOf(y: Yard, f: Full, t: Task, sessions: SessionRow[]): Promise<string> {
  const { c } = f, id = caseId(y.project, c.n), { ready } = deedOf(y.tree, f), here = !!bySerial(sessions, t.who), knows = here && met(f, t, t.who), before = knows && t.kind === "judge" ? kinOf(f.answers, t.row!).at(-1) : undefined;
  if (isDue(t) && here) return `${id} «${c.title}» — ${t.text}`;
  if (c.tag === null) return knows ? `${id} «${c.title}» — ${t.text}` : errandText(id, { ...c, machine: [await oldText(y, c), c.machine].filter(Boolean).join("\n") }, f.tasks.length > 1 ? await pastOf(y, c, t.at) : []);
  if (t.kind === "judge") return judgeText(id, c, ready.find((l) => keyOf(l) === t.row) ?? { text: t.text, ask: "session" }, sentBy(f, sessions), await y.d.all<Past>("SELECT by, text, sys FROM lines WHERE n = ? AND sys = 0 AND at > ? AND at <= ? ORDER BY rowid", c.n, sentAt(f), t.at), before?.word === "no" ? { text: before.text, same: f.answers.has(t.row!) } : undefined);
  return workText(id, c, titleOf(goalOf(y.tree, c.tag)), t, ready, knows ? [] : await pastOf(y, c, t.at), knows ? "" : await oldText(y, c));
}
/** Отвезти задачу дела: работнику, чужой сессии, названной сессии, человеку. */
async function send(y: Yard, f: Full, t: Task, key: string): Promise<Done> {
  // не дошло: почему — у задачи; отметка «в пути» стоит, и обратятся снова. Проход — сейчас: сессию могли открыть, а потерялся один ответ
  const late = (why: string): Done => ({ why, pass: true, ops: [["UPDATE tasks SET line = ? WHERE k = ?", why, t.k]] });
  // взяла: за задачей идут слова, которые её ждали
  const { c } = f, id = caseId(y.project, c.n), now = Date.now(), gone = (who = t.who, told = 0): Done => ({ pass: true, ops: [["UPDATE tasks SET who = ?, sent = ?, heard = ?, told = ?, line = iif(kind = 'ask', line, NULL) WHERE k = ?", who, now, now, told, t.k]] });
  if (t.kind === "ask") {
    const text = [t.text === c.title ? "" : c.title, t.row ? "" : c.gist, t.till ? `Ответа не будет — ${t.or}` : ""].filter(Boolean).join("\n");
    await summon(y, y.def.call, { title: t.text, text: text || id, kind: "ask", subject: id, path: casePath(id) }, t.by);
    return gone();
  }
  // названной сессии — от имени той, кто дала; прочее — от Верфи
  const sessions = await y.sessions(), had = t.who ? bySerial(sessions, t.who) : undefined, g = goalOf(y.tree, c.tag), judge = t.kind === "judge", named = given(f, t), text = await wordsOf(y, f, t, sessions);
  if (had || named || t.sent !== null) {
    // дело ей новое, а разговор больше её окна: сперва сжать — посреди дела это дороже. Поднятой сейчас незачем: новый процесс берёт окно сам
    if (had && t.sent === null && isUp(had.state) && (had.cache?.size ?? 0) > (windowsOf(y.tree)[sessionName(had.callsign)] ?? Infinity) && !f.tasks.some((x) => x.k !== t.k && x.who === t.who)) await toMachine(y.w, y.fleet, y.trace, YARD, { type: "session.call", to: had.callsign, method: "compact", ...whom(y, had) });
    const r = had ? await hand(y, had, voice(f, t, sessions), { kind: "task", ticket: id, text }, key) : { ok: false as const, why: "сессии нет", away: undefined };
    // отвезена прежде: спрашивали, прочла ли
    if (t.sent !== null) return r.ok ? { ops: [["UPDATE tasks SET told = ? WHERE k = ?", queued(r), t.k]] } : { why: r.why };
    if (r.ok) return gone(t.who, queued(r));
    // не ответила машина, а не сессия, — повторят с тем же номером; кончает задачу только отказ. Машина сессии не знает, а в картине она есть — её переименовали: картина отстала
    if (had && (r.away || r.why.startsWith("not_found") || (had.state !== "failed" && (!named || isDue(t))))) return late(r.why);
    // не взяла и держать её некому либо упала и не поднялась: та, кто дала, узнаёт сразу; дело — у ведущей
    return { pass: true, ops: editOps(c.n, { ...(c.tag === null ? { set: { over: now, end: "dropped", answer: `задача не дошла: ${r.why}` } } : {}), ops: [overOp(t.k, "lost", `не дошло: ${r.why}`, now)], lines: [{ text: `не дошло до ${nameOf(t.who!, sessions)}: ${r.why}`, by: YARD, sys: true }] }, now) };
  }
  const name = seatName(y.project, f, t), line = judge ? deedOf(y.tree, f).ready.find((l) => keyOf(l) === t.row) : undefined, a = line && askerOf(line.ask);
  const made = await specFor(y, sessions, { g, who: judge ? "judge" : "worker", name, title: `${judge ? "приёмка" : "работник"}: ${brief(c.title)}`, ...(a?.kind === "session" && a.key ? { first: { key: a.key, model: a.model! } } : {}), seat: seatOf(y.tree, c.place ?? undefined) });
  // под этим именем стоит другая: машина отдала бы задачу ей
  const other = "to" in made ? sessions.find((s) => s.callsign === `${name}${made.to}` && !seats(y, f, t, s)) : undefined;
  const got = "why" in made ? made : other ? { why: `имя ${other.callsign} занято` } : await open(y, made, name, text, key, id), serial = "why" in got ? undefined : got.serial ?? (await y.sessions()).find((s) => s.callsign === got.callsign)?.serial;
  if (serial) return gone(serial, queued({ result: got }));
  return late("why" in got ? got.why : "машина не назвала номера сессии");
}
/** Что было с делом до часа at — новому работнику: у переехавшего и то, что писали в тикете. Сказанное позже дойдёт своим вводом: слова задачи у всех попыток одни. */
export async function pastOf(y: Yard, c: Case, at: number): Promise<Past[]> {
  const old = c.was ? await former().past(y.env, y.fleet, y.project, c.was) : undefined;
  return [...(old?.lines ?? []).map((l) => ({ ...l, sys: 1 })), ...(await y.d.all<Past>("SELECT by, text, sys FROM lines WHERE n = ? AND at <= ? ORDER BY rowid", c.n, at))];
}
/** Сказать слово сессии: о её деле — вводом с его номером, на границе шага; ведущей — после хода; соседское — письмом, хода оно не начинает. */
async function tell(y: Yard, s: Say, row: SessionRow, sessions: SessionRow[]): Promise<Done> {
  const key = `say/${s.id}`, [f] = await casesBy(y, "n = ?", s.n), t = f?.tasks.findLast((x) => x.who === row.serial), gone: Op[] = [["DELETE FROM says WHERE id = ?", s.id]];
  if (s.kind === "news") return done(await wake(y, row, s.text, key), gone);
  if (s.kind === "note") return done(await toMachine(y.w, y.fleet, y.trace, YARD, { type: "message", to: row.callsign, ...whom(y, row), text: s.text, priority: "quiet", uuid: await uuidOf(y, key) }), gone);
  const r = await hand(y, row, t ? voice(f!, t, sessions) : YARD, { kind: "task", ticket: caseId(y.project, s.n), text: s.text }, key);
  return r.ok && s.kind === "word" && queued(r) ? { hold: true } : done(r, gone);
}
/** Ответ, которого давшая ещё не получила, отдать сейчас: она возвращает поручение, и следующий лёг бы поверх него. Вернёт то, что отдать не вышло. */
export async function report(y: Yard, { n, over, answer }: Case): Promise<string | null> {
  if (answer === null) return null;
  await call(y, { project: y.project, id: `report/${n}/${over}`, n, over });
  return (await y.d.first<Pick<Case, "answer">>("SELECT answer FROM cases WHERE n = ?", n))!.answer;
}
/** Узнать о задаче дела у машины: чего она не брала — отвезти сейчас, взяла — спросить, прочли ли. */
export async function settle(y: Yard, f: Full): Promise<void> { const t = opened(f); if (t && (unsent(f) || t.told === UNREAD)) await call(y, { project: y.project, id: sendId(t), n: f.c.n, k: t.k, at: t.at }); }
/** Чего сессия me о деле ещё не прочла: слова своей задачи и слова делу. Знает это машина; чего она не брала, везут сейчас же. Взятое, но не прочитанное, отдаёт ответ вызова: не всякая программа
 *  читает ввод посреди хода, и до его конца отказывали бы раз за разом. Ввод при этом остаётся в очереди: потеряется ответ — слова придут с ним. key — код этих слов, task — среди них
 *  сама задача, ops — они прочитаны. Пусто — отвезти не вышло или задача уже другая. */
export async function unread(y: Yard, sessions: SessionRow[], f: Full, me: string): Promise<{ words: string[]; key: string; task: boolean; ops: Op[] } | undefined> {
  const t = opened(f), now = Date.now();
  if (t?.who !== me || t.kind === "ask" || f.c.asker === me) return { words: [], key: "", task: false, ops: [] };
  await settle(y, f);
  const [g] = await casesBy(y, "n = ?", f.c.n), u = g && opened(g);
  if (u?.k !== t.k || u.at !== t.at || u.sent === null) return undefined;
  const says = (await y.d.all<Say>("SELECT * FROM says WHERE n = ? AND kind = 'word' ORDER BY id", f.c.n)).filter((s) => { const to = hearer({ sessions, project: y.project, now }, g, s); return typeof to === "object" && to.serial === me; });
  for (const s of says) await call(y, { project: y.project, id: `say/${s.id}`, who: me });
  const left = await y.d.all<Say>("SELECT * FROM says WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id", JSON.stringify(says.map((s) => s.id))), ids = left.map((s) => s.id), task = u.told === UNREAD;
  return { words: [...(task ? [await wordsOf(y, g!, u, sessions)] : []), ...left.map((s) => s.text)], key: [u.k, u.at.toString(36), ids.at(-1) ?? 0].join("-"), task, ops: [["UPDATE tasks SET told = 0 WHERE k = ?", u.k], ["DELETE FROM says WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(ids)]] };
}
export const machineText = async (y: Yard, c: Case): Promise<string> => (c.was ? (await former().past(y.env, y.fleet, y.project, c.was))?.machine ?? "" : "");

type Says = { word: "yes" | "no" | "early"; text: string };
async function checkSays(y: Yard, f: Full, name: string): Promise<Says> {
  const x = y.def.checks[name];
  if (!x) return { word: "early", text: `проверки ${name} в определении нет` };
  const holder = f.tasks.findLast((t) => t.kind === "do")?.who, r = await ran(y.w, y.fleet, y.trace, YARD, { ...x, run: fill(x.run, { id: caseId(y.project, f.c.n), holder: holder ? nameOf(holder, await y.sessions()) : "" }) });
  if ("why" in r) return { word: "early", text: `не запустилась: ${r.why}` };
  return { word: r.word === "pass" ? "yes" : r.word === "early" ? "early" : "no", text: cut([r.word === "fail" ? r.end : "", told(r.out)].filter(Boolean).join(": ")) };
}
/** Что с запросом: слит — «да», открыт — «рано», закрыт без слияния — «нет» без слов. GitHub молчит — «рано» с причиной. */
async function prSays(y: Yard, pr: string): Promise<Says> {
  const [repo, n] = pr.split("#") as [string, string];
  return prOutcome({ env: y.env, fleet: y.fleet, fetch: y.w.fetch }, repo, Number(n)).then((end) => ({ word: !end ? "early" : end.word === "merged" ? "yes" : "no", text: "" }), (e: unknown) => ({ word: "early", text: e instanceof Refusal ? e.why ?? e.word : errFields(e).why ?? String(e) }));
}

const KINDS: Record<string, (y: Yard, i: Input) => Promise<Done>> = {
  async send(y, i) {
    const [f] = await casesBy(y, "n = ?", i.n as number), t = f && opened(f);
    if (!f || !t || t.k !== i.k || t.at !== i.at || (t.sent !== null && t.told !== UNREAD)) return {};
    return { ...(await send(y, f, t, i.id)), unless: ["SELECT 1 FROM tasks WHERE k = ? AND (at <> ? OR sent IS NOT ? OR over IS NOT NULL)", t.k, t.at, t.sent] };
  },
  async ask(y, i) {
    // решено это раньше, и обращение могло постоять в очереди: тем временем строку забраковали, сменили или дело вернули в работу — спрашивать уже незачем
    const row = i.row as string, [f] = await casesBy(y, "n = ?", i.n as number), move = f && f.c.over === null ? next(deedOf(y.tree, f), Math.max(Date.now(), (i.at as number) ?? 0)).move : undefined, line = move?.do === "ask" && keyOf(move.line) === row ? move.line : undefined, a = line && askerOf(line.ask);
    if (!f || !line || !a) return { pass: true };
    // о правках спрашивают порознь: сказанное о каждой — её записи
    const names = a.kind === "pr" ? line.edits!.split(", ") : [row], of = names.filter((x) => !isCommit(x)), sent = sentAt(f), is = await Promise.all(of.map((x) => (a.kind === "check" ? checkSays(y, f, a.name) : prSays(y, x)))), now = Date.now();
    const got = of.map((k, j) => [k, answered(f.answers, k, is[j]!.word, is[j]!.text, now, sent)] as const), says = deedOf(y.tree, { ...f, answers: new Map([...f.answers, ...got]) }).answers.get(row), seen = names.flatMap((k) => [k, spurn(k)]).map((k) => { const x = f.answers.get(k); return [k, x ? `${x.word}/${x.at}/${x.since}/${x.noes}` : ""]; });
    return {
      // пока спрашивали, сдали новую правку, сменили их набор, о спрошенной пришло событие, дело вернули в работу или ведущая начала круги заново: этот ответ — о прежнем
      unless: [`SELECT 1 FROM json_each(?1) k LEFT JOIN answers x ON x.n = ?2 AND x.row = json_extract(k.value, '$[0]') WHERE coalesce(x.word || '/' || x.at || '/' || x.since || '/' || x.noes, '') <> json_extract(k.value, '$[1]')
        UNION ALL SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM cases WHERE n = ?2 AND links = ?3 AND bid IS NULL AND over IS NULL) UNION ALL SELECT 1 FROM tasks WHERE n = ?2 AND over IS NULL AND kind IN ('plan', 'do') UNION ALL SELECT 1 WHERE coalesce((SELECT over FROM tasks WHERE n = ?2 AND kind IN ('plan', 'do') AND end = 'done' ORDER BY k DESC LIMIT 1), 0) <> ?4`, JSON.stringify(seen), f.c.n, JSON.stringify(f.c.links), sent],
      pass: true, ops: [...got.map(([k, x]) => answerOp(f.c.n, k, x)), ...lineOps(f.c.n, !says || says.word === "early" ? [] : [{ text: `${says.word === "yes" ? "✓" : "✕"} ${line.text}${says.text ? ` — ${says.text}` : ""}`, by: YARD, sys: true }], now)],
    };
  },
  /** ответ той, кто дала поручение или спросила человека; её уже нет — ответ остаётся в деле */
  async report(y, i) {
    const [f] = await casesBy(y, "n = ?", i.n as number);
    if (!f?.c.answer || f.c.over !== i.over) return {};
    const { c } = f, id = caseId(y.project, c.n), sessions = await y.sessions(), row = c.asker ? bySerial(sessions, c.asker) : undefined, last = f.tasks.findLast((t) => t.over !== null), ops: Op[] = [["UPDATE cases SET answer = NULL WHERE n = ?", c.n]], unless: Op = ["SELECT 1 FROM cases WHERE n = ? AND over IS NOT ?", c.n, c.over];
    if (!row) return { unless, ops: [...ops, ...lineOps(c.n, c.asker?.startsWith("~") ? [] : [{ text: "ответ отдать некому: спросившей больше нет", by: YARD, sys: true }], Date.now())] };
    return { unless, ...done(await hand(y, row, last?.who && last.who !== c.asker ? nameOf(last.who, sessions) : YARD, { kind: "result", ticket: id, text: `${id} «${c.title}» — ${c.answer}` }, i.id), ops) };
  },
  async say(y, i) {
    const sessions = await y.sessions(), row = bySerial(sessions, i.who as string), [s] = await y.d.all<Say>("SELECT * FROM says WHERE id = ?", i.id.slice(4));
    return row && s ? tell(y, s, row, sessions) : {};
  },
  /** постоянная по имени: ведущая, рука или приёмщица цели */
  async stand(y, i) {
    const name = i.name as string, post = postsOf(y.tree).get(name), sessions = await y.sessions();
    if (!post || sessions.some((s) => sessionName(s.callsign) === name)) return {};
    const { g, who } = post, title = titleOf(g), made = await specFor(y, sessions, { g, who, name, title: `${POST[who]}: ${brief(title)}` });
    return "why" in made ? made : done(await open(y, made, name, who === "lead" ? leadText(title) : ownText(who, title), `${who}/${name}/${y.row.at}`));
  },
  // картина узнает о папке не сразу: отметка стоит, и второй раз её не заводят
  async folder(y) {
    const root = await y.root(await y.sessions()), { cwd, key, model } = root?.spec ?? {};
    return root ? { ...done(await toMachine(y.w, y.fleet, y.trace, YARD, { type: "session.open", to: `@${machineOf(root.callsign)}`, spec: { name: FOLDER(y.project), title: "Работники Верфи", cwd, key, model, project: y.project }, place: { under: root.callsign }, stopped: true })), hold: true } : {};
  },
  async digest(y, i) {
    const { who, last, keys, count, says = [], text } = i as Input & { who: string; last: number; keys: string[]; count: number; says?: number[]; text: string }, now = Date.now(), ops: Op[] = [["UPDATE told SET at = ? WHERE who = ? AND key IN (SELECT value FROM json_each(?))", now, who, JSON.stringify(keys)], ["DELETE FROM says WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(says)]];
    // ведущей нет: повод стоит у верхней слишком долго — человеку
    if (!who) { await summon(y, y.def.call, { title: `Ждёт решения: ${count}`, text, kind: "alert", subject: `yard/${y.project}`, path: shopPath(y.project) }); return { ops }; }
    const g = y.tree.of.get(who), row = g && (await y.leads(await y.sessions()))(g);
    if (!row || !isUp(row.state)) return {};
    const got = await wake(y, row, text, `digest/${who}/${last}/${[...keys, ...says].join()}`);
    return done(got, ops);
  },
  async leave(y, i) {
    // решено по картине прохода; тем временем могло смениться всё — решают заново. А прочитан ли ввод, не знает и картина: просят машину, и только спокойную; занята — решит следующий проход
    const w = await worldOf(y, Date.now()), s = bySerial(w.sessions, i.who as string), d = s && rest(w)(s);
    if (!d || d.type !== i.type || d.at > w.now) return {};
    const r = await toMachine(y.w, y.fleet, y.trace, YARD, { type: d.type, to: s.callsign, calm: true, ...whom(y, s) });
    return !r.ok && r.why.startsWith("busy") ? {} : done(r);
  },
};
/** Сделать обращение и записать итог. Кроме часов его вправе сделать действие, которому ждать нельзя: номер один, и второго ввода не будет. */
export async function call(y: Yard, i: Input): Promise<void> {
  const got = (await KINDS[i.id.split("/")[0]!]?.(y, i)) ?? {}, late = got.why !== undefined || got.hold;
  if (got.why !== undefined) y.w.log.warn("обращение Верфи не удалось", { module: NAME, fleet: y.fleet, project: i.project, call: i.id, why: got.why });
  if (got.ops?.length) await y.d.batchUnless(got.unless ?? ["SELECT 1 WHERE 0"], [...got.ops, BUMP]);
  // отметку не снимают, пока не вышло: повторит проход — через её предел, а не сразу
  if (!late) await y.d.run("DELETE FROM calls WHERE id = ?", i.id);
  if (got.pass) await callPass(y);
}
on(CALL, async (env, fleet, input, w) => {
  const i = input as Input, y = await yardOf(placeOf(env, w, fleet, i.project));
  if (y) await call(y, i);
});

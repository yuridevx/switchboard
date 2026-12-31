// Обращения Верфи наружу: отвезти задачу, спросить GitHub и проверку, вернуть ответ, открыть ведущую, прислать сводку, отпустить сессию. Каждое — своим правилом часов и со
// своим пределом. Удалось — итог в записях, отметки «в пути» нет; не удалось — отметка стоит, и через её предел проход обратится снова. Повтор безопасен: ввод несёт
// номер задачи, и второго машина не примет.
import { askerOf, bySerial, caseId, casePath, errFields, fill, isUp, kindOf, machineOf, NAME_FITS, prOf, Refusal, type SessionDef, type SessionRow, sessionName, sha256hex, shopPath, YARD } from "@sb/protocol";
import { ask as toMachine, ran, told } from "../../machine.ts";
import type { Op } from "../../records.ts";
import { on } from "../clock/contract.ts";
import { prOutcome } from "../github/contract.ts";
import { exact } from "../keys/contract.ts";
import { former, summon } from "../work/contract.ts";
import { answerOp, BUMP, CALL, type Case, callPass, casesBy, cut, deedOf, type Full, goalOf, history, laid, lastOf, lineOps, NAME, nameOf, overOp, type Place, placeOf, type Task, type Yard, yardOf } from "./base.ts";
import { answered, opened } from "./flow.ts";
import { type Goal, handFor, isCommit, seatOf, tagsFor, titleOf } from "./tree.ts";
import { errandText, judgeText, leadText, sentBy, workText } from "./words.ts";
import { isDue } from "./walk.ts";
import { sentAt } from "./world.ts";

/** Удалось: записи итога; pass — итог меняет решения: проход нужен сейчас. Не удалось — почему: отметка «в пути» стоит. */
type Done = { ops?: Op[]; pass?: boolean } | { why: string; ops?: Op[]; pass?: boolean };
type Input = Record<string, unknown> & { project: string; id: string };
/** Удалось — записи итога; нет — почему. */
const done = (r: { callsign: string } | { ok: true } | { why: string }, ops: Op[] = []): Done => ("why" in r ? { why: r.why } : { ops });

/** Номер ввода — от задачи: повтор обращения второго ввода не даёт. */
async function uuidOf(key: string): Promise<string> { const h = await sha256hex(key); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; }

/** Чем открыть сессию имени name: документ с точной моделью и местом под ведущей. Точного имени нет — причина словами. */
async function specFor(y: Yard, sessions: SessionRow[], o: { g: Goal; who: "worker" | "judge" | "lead"; name: string; title: string; first?: SessionDef; seat?: Goal }): Promise<{ to: string; spec: Record<string, unknown> } | { why: string }> {
  const root = await y.root(sessions), hand = handFor(o.g, o.who, { at: root ? `@${machineOf(root.callsign)}` : "", cwd: root?.spec.cwd ?? "~", key: root?.spec.key, model: root?.spec.model, effort: root?.spec.effort, tags: root?.spec.tags }, o.first);
  if (!hand.at || !hand.key || !hand.model) return { why: "чем открыть сессию, не сказано, а корневой у проекта нет: назови at, key и model в worker" };
  const x = await exact(y, { key: hand.key, model: hand.model, ...(hand.effort ? { effort: hand.effort } : {}) });
  if (!("model" in x)) return x;
  const tags = tagsFor(hand, o.g, o.seat), above = o.who === "lead" ? undefined : (await y.leads(sessions))(o.g)?.serial;
  return { to: hand.at, spec: { name: o.name, cwd: hand.cwd, project: y.project, key: hand.key, model: x.model, ...(x.effort ? { effort: x.effort } : {}), ...(tags ? { tags } : {}), title: cut(o.title, NAME_FITS - 1), ...(above ? { under: above } : {}) } };
}
/** Ввод сессии, которая есть, — запрос frame её машине от имени from. Остановленной машина ввода не даёт: ту, что уложила сама Верфь, её дело сперва поднимает, а кого
 *  остановил человек, тех не поднимают — отказ и придёт. */
async function reach(y: Yard, s: SessionRow, from: string, frame: Record<string, unknown> & { type: string; to: string }): ReturnType<typeof toMachine> {
  const up = laid(s) ? await toMachine(y.w, y.fleet, y.trace, YARD, { type: "session.start", to: s.callsign }) : { ok: true as const };
  return up.ok ? toMachine(y.w, y.fleet, y.trace, from, frame) : up;
}
/** Позвать от имени Верфи: сессии нет — машина откроет её по документу spec; ввод — задачей дела ticket или сводкой. */
async function knock(y: Yard, to: SessionRow | { at: string; name: string; spec: object }, text: string, o: { ticket?: string; key: string }): Promise<{ serial?: string; callsign: string } | { why: string }> {
  const here = "callsign" in to, at = here ? `@${machineOf(to.callsign)}` : to.at, name = here ? sessionName(to.callsign) : to.name;
  const frame = { type: "role.wake", to: at, name, text, uuid: await uuidOf(`${y.fleet}/${y.project}/${o.key}`), ...(o.ticket ? { ticket: o.ticket } : {}), ...(here ? {} : { spec: to.spec }) };
  const r = here ? await reach(y, to, YARD, frame) : await toMachine(y.w, y.fleet, y.trace, YARD, frame);
  await history(y, { msg: "wake", kind: r.ok ? (o.ticket ? "task" : "digest") : "failed", who: `${name}${at}`, text: r.ok ? text : r.why, ...(o.ticket ? { data: { case: o.ticket } } : {}) });
  return r.ok ? (r.result as { serial?: string; callsign: string }) : { why: r.why };
}
/** Поручение и ответ на него — от имени той, кто дала или ответила; человека и ушедшую машина не знает — от Верфи. */
const hand = async (y: Yard, s: SessionRow, by: string, what: { kind: "task" | "result"; ticket: string; text: string }, key: string) =>
  reach(y, s, kindOf(by) === "session" ? by : YARD, { type: "notice", to: s.callsign, ...what, uuid: await uuidOf(`${y.fleet}/${y.project}/${key}`) });

/** Отвезти задачу дела: работнику, чужой сессии, названной сессии, человеку. */
async function send(y: Yard, f: Full, t: Task): Promise<Done> {
  // не дошло: почему — у задачи, а отметка «в пути» стоит, и проход обратится снова
  const late = (why: string): Done => ({ why, ops: [["UPDATE tasks SET line = ? WHERE k = ?", why, t.k]] });
  const { c } = f, id = caseId(y.project, c.n), now = Date.now(), gone: Op = ["UPDATE tasks SET sent = ?, heard = ? WHERE k = ? AND sent IS NULL", now, now, t.k], key = `${t.k}/${t.at}`;
  if (t.kind === "ask") {
    const text = [t.row ? c.title : c.gist, t.till ? `Ответа не будет — ${t.or}` : ""].filter(Boolean).join("\n");
    await summon(y, y.def.call, { title: t.row ? t.text : c.tag === null ? c.title : t.text, text: text || id, kind: "ask", subject: id, path: casePath(id) }, t.by);
    return { ops: [gone] };
  }
  const sessions = await y.sessions(), had = t.who ? bySerial(sessions, t.who) : undefined, g = goalOf(y.tree, c.tag), line = t.row ? deedOf(y.tree, f).ready.find((l) => l.text === t.row) : undefined;
  // поручение и дело, названное сессии: ввод от имени той, кто дала
  if (c.tag === null || (c.who && t.kind !== "judge")) {
    const first = t.text === c.title || c.tag !== null, text = c.tag === null ? (first ? errandText(id, c.title, c.gist, c.machine) : `${id} «${c.title}» — ${t.text}`) : workText(id, c, titleOf(g), t.text, deedOf(y.tree, f).ready, []);
    const r = had ? await hand(y, had, nameOf(t.by, sessions), { kind: "task", ticket: id, text }, key) : { ok: false as const, why: "сессии нет" };
    if (r.ok) return { ops: [gone] };
    // задачу она уже взяла и назвала ей срок
    if (had && isDue(t)) return late(r.why);
    // держать её некому: та, кто дала, узнаёт сразу; дело — у ведущей
    return { pass: true, ops: [overOp(t.k, "lost", `не дошло: ${r.why}`, now), ...lineOps(c.n, [{ text: `не дошло до ${nameOf(t.who!, sessions)}: ${r.why}`, by: YARD, sys: true }], now), ...(c.tag === null ? [["UPDATE cases SET over = ?, end = 'dropped', answer = ? WHERE n = ?", now, `задача не дошла: ${r.why}`, c.n] as Op] : [])] };
  }
  const judge = t.kind === "judge", before = judge && had ? f.answers.get(t.row!) : undefined, name = had ? sessionName(had.callsign) : `${id}${judge ? `-judge${judges(f, t.row!)}` : ""}`;
  const text = judge ? judgeText(id, c, line ?? { text: t.row!, ask: "session" }, sentBy(f, sessions), before?.word === "no" ? before.text : undefined) : had && isDue(t) ? `${id}: ${t.text}` : workText(id, c, titleOf(g), t.text, deedOf(y.tree, f).ready, had ? [] : await pastOf(y, c), had ? "" : await machineText(y, c));
  if (had) { const got = await knock(y, had, text, { ticket: id, key }); return "why" in got ? late(got.why) : { ops: [gone] }; }
  const a = judge && line ? askerOf(line.ask) : undefined, made = await specFor(y, sessions, { g, who: judge ? "judge" : "worker", name, title: `${judge ? "приёмка" : "работник"}: ${titleOf(g)}`, ...(a?.kind === "session" && a.key ? { first: { key: a.key, model: a.model! } } : {}), seat: seatOf(y.tree, c.place ?? undefined) });
  const got = "why" in made ? made : await knock(y, { at: made.to, name, spec: made.spec }, text, { ticket: id, key }), serial = "why" in got ? undefined : got.serial ?? (await y.sessions()).find((s) => s.callsign === got.callsign)?.serial;
  if (serial) return { ops: [["UPDATE tasks SET who = ?, sent = ?, heard = ?, line = NULL WHERE k = ?", serial, now, now, t.k]] };
  return late("why" in got ? got.why : "машина не назвала номера сессии");
}
/** Которая по счёту приёмка у дела: вторая строка чужой сессии — вторая сессия. */
const judges = (f: Full, row: string): string => { const rows = [...new Set(f.tasks.flatMap((t) => (t.kind === "judge" ? t.row! : [])))], i = rows.indexOf(row); return i > 0 ? `-${i + 1}` : ""; };
/** Что было с делом — новому работнику: у переехавшего и то, что писали в тикете. */
async function pastOf(y: Yard, c: Case): Promise<{ by: string; text: string }[]> {
  const own = await y.d.all<{ by: string; text: string }>("SELECT by, text FROM lines WHERE n = ? ORDER BY rowid", c.n), old = c.was ? await former().past(y.env, y.fleet, y.project, c.was) : undefined, all = [...(old?.lines ?? []), ...own];
  return all.length > 1 ? all : [];
}
const machineText = async (y: Yard, c: Case): Promise<string> => (c.was ? (await former().past(y.env, y.fleet, y.project, c.was))?.machine ?? "" : "");

type Says = { word: "yes" | "no" | "early"; text: string };
async function checkSays(y: Yard, f: Full, name: string): Promise<Says> {
  const x = y.def.checks[name];
  if (!x) return { word: "early", text: `проверки ${name} в определении нет` };
  const holder = f.tasks.findLast((t) => t.kind === "do")?.who, r = await ran(y.w, y.fleet, y.trace, YARD, { ...x, run: fill(x.run, { id: caseId(y.project, f.c.n), holder: holder ? nameOf(holder, await y.sessions()) : "" }) });
  if ("why" in r) return { word: "early", text: `не запустилась: ${r.why}` };
  return { word: r.word === "pass" ? "yes" : r.word === "early" ? "early" : "no", text: cut([r.word === "fail" ? r.end : "", told(r.out)].filter(Boolean).join(": ")) };
}
/** Правка: слит хоть один запрос и открытых нет — «да», коммит слит уже; открыт — «рано»; закрыт без слияния — «нет». GitHub молчит — «рано» с причиной. */
async function prSays(y: Yard, links: string[]): Promise<Says> {
  const prs = [...new Set(links.flatMap((l) => prOf(l) ?? []))], said = await Promise.all(prs.map(async (pr) => {
    const [repo, n] = pr.split("#") as [string, string];
    return prOutcome({ env: y.env, fleet: y.fleet, fetch: y.w.fetch }, repo, Number(n)).then((end) => ({ pr, end, why: "" }), (e: unknown) => ({ pr, end: null, why: e instanceof Refusal ? e.why ?? e.word : errFields(e).why ?? String(e) }));
  }));
  const mute = said.find((x) => x.why), open = said.filter((x) => !x.end).map((x) => x.pr), merged = said.filter((x) => x.end?.word === "merged").map((x) => x.pr);
  if (mute) return { word: "early", text: `${mute.pr}: ${mute.why}` };
  if (open.length) return { word: "early", text: `открыт ${open.join(", ")}` };
  return merged.length || links.some(isCommit) ? { word: "yes", text: merged.join(", ") } : { word: "no", text: prs.length ? `закрыт без слияния: ${prs.join(", ")}` : "правка не названа" };
}

const KINDS: Record<string, (y: Yard, i: Input) => Promise<Done>> = {
  async send(y, i) {
    const [f] = await casesBy(y, "n = ?", i.n as number), t = f && opened(f);
    return !f || !t || t.k !== i.k || t.sent !== null ? {} : send(y, f, t);
  },
  async ask(y, i) {
    const row = i.row as string, [before] = await casesBy(y, "n = ?", i.n as number), line = before && deedOf(y.tree, before).ready.find((l) => l.text === row), a = line && askerOf(line.ask);
    if (!before || before.c.over !== null || !a) return {};
    const is = a.kind === "check" ? await checkSays(y, before, a.name) : await prSays(y, before.c.links), [f] = await casesBy(y, "n = ?", before.c.n), now = Date.now();
    // пока спрашивали, сдали новую правку: ответ — о прежней
    if (sentAt(f!) !== sentAt(before)) return { pass: true };
    return { pass: true, ops: [answerOp(f!.c.n, row, answered(f!.answers.get(row), is.word, is.text, now, sentAt(f!))), ...lineOps(f!.c.n, is.word === "early" ? [] : [{ text: `${is.word === "yes" ? "✓" : "✕"} ${row}${is.text ? ` — ${is.text}` : ""}`, by: YARD, sys: true }], now)] };
  },
  /** ответ той, кто дала поручение или спросила человека; её уже нет — ответ остаётся в деле */
  async report(y, i) {
    const [f] = await casesBy(y, "n = ?", i.n as number);
    if (!f?.c.answer) return {};
    const { c } = f, id = caseId(y.project, c.n), sessions = await y.sessions(), row = c.asker ? bySerial(sessions, c.asker) : undefined, last = f.tasks.findLast((t) => t.over !== null), ops: Op[] = [["UPDATE cases SET answer = NULL WHERE n = ?", c.n]];
    if (!row) return { ops };
    return done(await hand(y, row, last?.who && last.who !== c.asker ? nameOf(last.who, sessions) : YARD, { kind: "result", ticket: id, text: `${id} «${c.title}» — ${c.answer}` }, `report/${c.n}/${c.over}`), ops);
  },
  async say(y, i) {
    const row = bySerial(await y.sessions(), i.who as string);
    if (!row) return {};
    // к сведению — письмом: хода оно не начинает
    if (i.quiet) { await toMachine(y.w, y.fleet, y.trace, YARD, { type: "message", to: row.callsign, text: i.text, priority: "quiet" }); return {}; }
    return done(await knock(y, row, i.text as string, { key: i.id }));
  },
  async lead(y, i) {
    const g = y.tree.of.get(i.tag as string), sessions = await y.sessions();
    if (!g || (await y.leads(sessions))(g)) return {};
    const made = await specFor(y, sessions, { g, who: "lead", name: g.tag, title: `ведущая: ${titleOf(g)}` });
    if ("why" in made) return made;
    return done(await knock(y, { at: made.to, name: g.tag, spec: made.spec }, leadText(titleOf(g)), { key: `lead/${g.tag}/${y.row.at}` }));
  },
  async digest(y, i) {
    const { who, keys, count, text } = i as Input & { who: string; keys: string[]; count: number; text: string }, now = Date.now(), ops: Op[] = [["UPDATE told SET at = ? WHERE who = ? AND key IN (SELECT value FROM json_each(?))", now, who, JSON.stringify(keys)]];
    // ведущей нет: повод стоит у верхней слишком долго — человеку
    if (!who) { await summon(y, y.def.call, { title: `Ждёт решения: ${count}`, text, kind: "alert", subject: `yard/${y.project}`, path: shopPath(y.project) }); return { ops }; }
    const g = y.tree.of.get(who), row = g && (await y.leads(await y.sessions()))(g);
    if (!row || !isUp(row.state)) return {};
    const got = await knock(y, row, text, { key: `digest/${who}/${keys.join()}/${Math.floor(now / 60_000)}` });
    return done(got, ops);
  },
  async leave(y, i) {
    // решено по картине прохода; тем временем ей написали — решит следующий
    const s = (await y.sessions()).find((x) => x.callsign === i.to);
    if (!s || s.state !== i.state || lastOf(s) !== i.last) return {};
    const r = await toMachine(y.w, y.fleet, y.trace, YARD, { type: i.type as string, to: i.to as string });
    return done(r);
  },
};
on(CALL, async (env, fleet, input, w) => {
  const i = input as Input, p: Place = placeOf(env, w, fleet, i.project), y = await yardOf(p), run = KINDS[i.id.split("/")[0]!];
  if (!y || !run) return;
  const got = await run(y, i), late = "why" in got;
  if (late) w.log.warn("обращение Верфи не удалось", { module: NAME, fleet, project: i.project, call: i.id, why: got.why });
  // отметку не снимают, пока не вышло: повторит проход — через её предел, а не сразу
  const ops: Op[] = [...(got.ops ?? []), ...(late ? [] : [["DELETE FROM calls WHERE id = ?", i.id] as Op])];
  if (ops.length) await p.d.batch(got.ops?.length ? [...ops, BUMP] : ops);
  if (got.pass) await callPass(p);
});

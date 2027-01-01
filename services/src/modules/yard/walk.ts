// Ходы одного дела: подряд, пока следующий не ждёт часа, ответа, ведущую или руку. Решено — запись и память меняются вместе: за делом в том же проходе решают, кому рука.
import { askerOf, bySerial, caseId, YARD, type YardWord } from "@sb/protocol";
import type { Plan } from "./decide.ts";
import { answerOp, carried, type Case, cut, deedOf, dueText, type Edit, type Fresh, type Full, goalOf, overOp, sayOp, type Task, taskOp } from "./base.ts";
import { answered, lastWork, type Line, next, type Tell } from "./flow.ts";
import type { Tree } from "./tree.ts";
import { caseSays, numberSays, sentAt, type World } from "./world.ts";

/** Дальше стольких ходов подряд дело не идёт: строк у него меньше. */
const MOVES = 60;
/** Пойти за делом: правка его записей; обращения наружу и поводы ведущей ложатся в план. */
export function walk(w: World, f: Full, plan: Plan): Edit {
  const { c } = f, { now, tree } = w, set: NonNullable<Edit["set"]> = {}, lines: NonNullable<Edit["lines"]> = [], ops: NonNullable<Edit["ops"]> = [], id = caseId(w.project, c.n);
  const line = (text: string) => lines.push({ text, by: YARD, sys: true });
  const put = (l: Line, word: YardWord, text: string) => {
    const a = answered(f.answers.get(l.text), word, text, now, sentAt(f));
    f.answers.set(l.text, a);
    ops.push(answerOp(c.n, l.text, a));
    if (word !== "early") line(`${word === "yes" ? "✓" : "✕"} ${l.text}${text ? ` — ${text}` : ""}`);
  };
  const give = (t: Omit<Fresh, "by"> & { by?: string }) => { const made = { by: YARD, ...t }; ops.push(taskOp(c.n, made, now)); f.tasks.push(madeTask(c.n, made, now)); };
  const change = (x: Partial<Case>) => { Object.assign(set, x); Object.assign(c, x); };

  for (let i = 0; i < MOVES; i++) {
    const d = deedOf(tree, f), sent = sentAt(f);
    // число снимают после сдачи и после «да» строк выше: снимок до них — о прежнем
    const floor = (l: Line) => Math.max(sent, ...d.ready.slice(0, d.ready.indexOf(l)).map((x) => { const y = f.answers.get(x.text); return y?.word === "yes" ? y.at : 0; }));
    // снимок числа и конец другого дела — новость сразу, а не через beat; под присмотром ушедшее число — «нет»
    for (const l of d.ready) {
      const a = askerOf(l.ask), was = f.answers.get(l.text);
      if (!was || (a.kind !== "number" && a.kind !== "case")) continue;
      if (c.good !== null) { if (a.kind === "number" && was.word === "yes") { const is = numberSays(w, a, c.good, true); if (is.word === "no") put(l, "no", is.text); } continue; }
      if (was.word === "early" && was.at >= sent && (a.kind === "case" ? caseSays(w, a.id) : numberSays(w, a, floor(l))).word !== "early") f.answers.set(l.text, { ...was, at: 0 });
    }
    const { move, tell } = next(d, now);
    if (tell) plan.news.push({ goal: goalOf(tree, c.tag), key: `${tell.why}:${c.n}${tell.line ? `:${tell.line.text}` : ""}`, stands: true, text: told(id, c.title, tell) });
    if (move.do === "wait") plan.soon(move.till);
    else if (move.do === "ask") {
      const l = move.line, a = askerOf(l.ask);
      if (a.kind === "number" || a.kind === "case") { const is = a.kind === "case" ? caseSays(w, a.id) : numberSays(w, a, floor(l)); put(l, is.word, is.text); if (is.word !== "early") continue; plan.soon(now + d.terms.beat); }
      else if (a.kind === "pr" && !c.links.length) { put(l, "no", "правка не названа: links"); continue; }
      else if (a.kind === "pr" || a.kind === "check") plan.call(`ask/${c.n}/${l.text}`, { n: c.n, row: l.text });
      else if (a.kind === "human") give({ kind: "ask", row: l.text, who: "human", text: l.text });
      else give({ kind: "judge", row: l.text, who: f.tasks.findLast((t) => t.kind === "judge" && t.row === l.text && !!t.who && !!bySerial(w.sessions, t.who))?.who ?? null, text: l.text });
    } else if (move.do === "give") {
      // под присмотром число ушло — дело снова в работе
      if (c.good !== null) { change({ good: null }); continue; }
      if (c.who) { give({ kind: move.kind, who: c.who, text: wordsFor(tree, f, move.kind), by: c.asker ?? c.by }); if (c.bid !== null) change({ bid: null }); }
    } else if (move.do === "due" || move.do === "lapse") {
      const t = f.tasks.find((x) => x.over === null)!, l = d.ready.find((x) => x.text === t.row);
      if (t.kind !== "ask") { ops.push(dueOp(t, now)); break; }
      // человек не возразил: готовое принято, на вопрос — названное умолчание; без него решает спросившая
      const by = move.do === "due" ? `возражений нет: ${t.or}` : "возражений нет", how = l || move.do === "due" ? "done" as const : "lost" as const;
      ops.push(overOp(t.k, how, by, now));
      Object.assign(t, { over: now, end: how, line: by });
      if (l) put(l, "yes", by); else ops.push(sayOp(c.n, t.by, "news", `${id} «${c.title}»: ${move.do === "due" ? `человек не возразил — делай, как сказала: ${t.or}` : "человек не ответил — решай сама"}`, now));
      continue;
    } else if (move.do === "good") { change({ good: now }); line("готово: каждая строка — «да»"); plan.log("good", c.n, c.title, { tag: c.tag, since: c.since }); continue; }
    else if (move.do === "over") { change({ over: now, end: "done" }); line("сделано"); plan.log("over", c.n, c.title, { tag: c.tag, since: c.since }); plan.soon(now); }
    break;
  }
  return { set, lines, ops };
}
/** Новая задача в памяти: такая же, какой ляжет в записи. */
export const madeTask = (n: number, t: Fresh, now: number): Task => ({ k: 0, n, row: null, at: now, sent: null, heard: now, till: null, or: null, options: null, cond: null, told: 0, over: null, end: null, line: null, ...t });
/** Срок задачи пришёл: её отвезут снова — словами срока. С этого мига она новая и для памяти прохода: иначе в нём же сказали бы, что она давно не доходит. */
export function dueOp(t: Task, now: number): NonNullable<Edit["ops"]>[number] {
  Object.assign(t, { text: dueText(t.or), till: null, or: null, cond: null, heard: now, at: now, sent: null, told: 0 });
  return ["UPDATE tasks SET till = NULL, word = NULL, cond = NULL, heard = ?1, at = ?1, sent = NULL, told = 0, text = ?2 WHERE k = ?3", now, t.text, t.k];
}

/** Что сказать работнику: слова ведущей и каждое «нет» после сдачи — о правке его говорят и раньше, чем дошло до её строки, и второго круга ради него не нужно. Прежнюю задачу машина не
 *  взяла, а новых слов ведущая не дала — слова те же. Нет ничего — сделать дело или написать замысел. */
export function wordsFor(tree: Tree, f: Full, kind: "plan" | "do"): string {
  const { c } = f, sent = sentAt(f), noes = deedOf(tree, f).ready.flatMap((l) => { const a = f.answers.get(l.text); return !!l.plan === (kind === "plan") && a?.word === "no" && a.at >= sent ? [`строка «${l.text}» — «нет»${a.text ? `: ${a.text}` : ""}`] : []; });
  const last = lastWork(f), same = c.bid === null && last && !carried(last) ? last.text : undefined;
  if (same !== undefined) return [same, ...noes.filter((no) => !same.includes(no))].join(". ");
  if (c.bid !== null || noes.length) return [c.bid ?? "", ...noes, c.bid === null ? "Исправь и сдай снова" : ""].filter(Boolean).join(". ");
  return kind === "plan" ? "напиши замысел: что сделаешь и как. Самого дела не начинай: замысел сначала примут" : "сделай дело";
}
function told(id: string, title: string, { why, text, line }: Tell): string {
  const more = text ? `: ${cut(text)}` : "", head = `${id} «${title}»`;
  return { silent: `${head}: та, в чьих руках задача, давно молчит`, back: line ? `${head}: приёмка строки «${line.text}» вернулась без решения${more}. Спросить снова — {do: "edit", ticket, in: "1m"}` : `${head} вернулось без решения${more}`, rounds: `${head}: круги вышли, строка «${line?.text}» — «нет»${more}`, early: `${head}: строка «${line?.text}» слишком долго отвечает «рано»${more}` }[why];
}

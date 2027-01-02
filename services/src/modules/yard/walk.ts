// Ходы одного дела: подряд, пока следующий не ждёт часа, ответа, ведущую или руку. Решено — запись и память меняются вместе: за делом в том же проходе решают, кому рука.
import { askerOf, bySerial, caseId, YARD, type YardWord } from "@sb/protocol";
import type { Plan } from "./decide.ts";
import { answerOp, BARE, type Case, cut, deedOf, dueText, type Edit, type Fresh, type Full, goalOf, heardOps, onto, overOp, sayOp, seatName, type Task, taskOp, unsaidOf, wordOps } from "./base.ts";
import { answered, askOf, isWork, keyOf, type Line, next, opened, refused, SAID, saidOf, sentAt, stemOf, type Tell } from "./flow.ts";
import type { Op } from "../../records.ts";
import type { Tree } from "./tree.ts";
import { caseSays, handsOf, loadOf, numberSays, ownFree, talking, type World } from "./world.ts";

/** Дальше стольких ходов подряд дело не идёт: строк у него меньше. */
const MOVES = 60;
/** Пойти за делом: правка его записей; обращения наружу и поводы ведущей ложатся в план. */
export function walk(w: World, f: Full, plan: Plan): Edit {
  const { c } = f, { now, tree } = w, set: NonNullable<Edit["set"]> = {}, lines: NonNullable<Edit["lines"]> = [], ops: NonNullable<Edit["ops"]> = [], id = caseId(w.project, c.n);
  const line = (text: string) => lines.push({ text, by: YARD, sys: true });
  const put = (l: Line, word: YardWord, text: string) => {
    const a = answered(f.answers, keyOf(l), word, text, now, sentAt(f));
    f.answers.set(keyOf(l), a);
    ops.push(answerOp(c.n, keyOf(l), a));
    if (word !== "early") line(`${word === "yes" ? "✓" : "✕"} ${l.text}${text ? ` — ${text}` : ""}`);
  };
  const give = (t: Omit<Fresh, "by"> & { by?: string }) => { const made = { by: YARD, ...t }; ops.push(taskOp(c.n, made, now)); f.tasks.push(madeTask(c.n, made, now)); };
  const change = (x: Partial<Case>) => { Object.assign(set, x); Object.assign(c, x); };
  // вопрос уже другой — строку переписали, сменился ответчик или правка: спрошенное кончено, а той, кто принимала, говорят остановиться. О готовом человека не держат и тогда, когда о другой строке
  // уже известно «нет»: сперва исправят, потом спросят заново
  const old = opened(f), { ready: rows, answers } = deedOf(tree, f), keys = rows.map(keyOf), no = old?.kind === "ask" && saidOf(old.row) === SAID.row ? refused({ answers }, rows, sentAt(f)) : undefined;
  if (old?.row && (no || !keys.includes(old.row))) {
    const same = keys.map(stemOf).includes(stemOf(old.row)), why = no ? `о строке «${no.text}» уже «нет»` : same ? "назвали другую правку" : "строку сменили";
    ops.push(overOp(old.k, "lost", why, now), ...(old.kind === "judge" ? [sayOp(c.n, old.who ?? seatName(w.project, f, old), "stop", `${id} «${c.title}»: ${same ? `делу ${why} — прежнее не принимай, спрошу заново` : `строку «${old.text}» сменили, принимать её больше не нужно`}`, now)] : []));
    line(`${why}, прежний вопрос снят: ${old.text}`);
    Object.assign(old, { over: now, end: "lost", line: why });
  }

  for (let i = 0; i < MOVES; i++) {
    const { ready, answers: live } = deedOf(tree, f), sent = sentAt(f);
    // число снимают после сдачи и после «да» строк выше: снимок до них — о прежнем
    const floor = (l: Line) => Math.max(sent, ...ready.slice(0, ready.indexOf(l)).map((x) => { const y = live.get(keyOf(x)); return y?.word === "yes" ? y.at : 0; }));
    // снимок числа и конец другого дела — новость сразу, а не через beat; под присмотром ушедшее число — «нет»
    for (const l of ready) {
      const a = askerOf(l.ask), was = f.answers.get(keyOf(l));
      if (!was || (a.kind !== "number" && a.kind !== "case")) continue;
      if (c.good !== null) { if (a.kind === "number" && was.word === "yes") { const is = numberSays(w, a, c.good, true); if (is.word === "no") put(l, "no", is.text); } continue; }
      if (was.word === "early" && was.at >= sent && (a.kind === "case" ? caseSays(w, a.id) : numberSays(w, a, floor(l))).word !== "early") f.answers.set(keyOf(l), { ...was, at: 0 });
    }
    const d = { ...deedOf(tree, f), ready };
    // под присмотром, а условия сменились или число ушло — дело снова в работе
    if (c.good !== null && d.good === null) { change({ good: null }); line("сделанным дело больше не считается"); continue; }
    const { move, tell } = next(d, now);
    if (tell) plan.news.push({ goal: goalOf(tree, c.tag), key: `${tell.why}:${c.n}${tell.line ? `:${keyOf(tell.line)}` : ""}`, stands: true, text: told(id, c.title, tell) });
    if (move.do === "wait") plan.soon(move.till);
    else if (move.do === "ask") {
      const l = move.line, a = askerOf(l.ask);
      if (a.kind === "number" || a.kind === "case") { const is = a.kind === "case" ? caseSays(w, a.id) : numberSays(w, a, floor(l)); put(l, is.word, is.text); if (is.word !== "early") continue; plan.soon(now + d.terms.beat); }
      else if (a.kind === "pr" && !l.edits) { put(l, "no", "правка не названа: links"); continue; }
      else if (a.kind === "pr" || a.kind === "check") plan.call(`ask/${c.n}/${keyOf(l)}`, { n: c.n, row: keyOf(l), at: now });
      else if (a.kind === "human") give({ kind: "ask", row: keyOf(l), who: "human", text: l.text });
      else {
        // дело она уже читала: следующую строку того же ответчика принимает та же сессия; нет её — постоянная приёмщица, но не та, что делала. Занята другим делом, говорит с человеком или новых сейчас не открывают — строка ждёт; срочную от разговора берёт другая
        const did = (who: string | null) => f.tasks.some((t) => isWork(t) && t.who === who), was = f.tasks.findLast((t) => { const s = bySerial(w.sessions, t.who); return t.kind === "judge" && askOf(t.row!) === l.ask && !!s && !did(t.who) && !(c.urgent && talking(w, s, c.tag)); }), who = was?.who ?? (l.ask === "session" ? ownFree(w, f, "judge") : undefined) ?? null, row = bySerial(w.sessions, who);
        if (who ? handsOf(w, f).has(who) || (row && talking(w, row, c.tag)) : !c.urgent && loadOf(w, goalOf(tree, c.tag)) !== undefined) break;
        give({ kind: "judge", row: keyOf(l), who, text: l.text });
      }
    } else if (move.do === "due" || move.do === "lapse") {
      const t = f.tasks.find((x) => x.over === null)!, l = d.ready.find((x) => keyOf(x) === t.row);
      if (t.kind !== "ask") { ops.push(dueOp(t, now)); break; }
      // человек не возразил: готовое принято, на вопрос — названное умолчание; без него решает спросившая
      const due = move.do === "due", by = due ? `возражений нет: ${t.or}` : l ? "возражений нет" : "человек не ответил", how = l || due ? "done" as const : "lost" as const;
      ops.push(overOp(t.k, how, by, now));
      Object.assign(t, { over: now, end: how, line: by });
      if (l) put(l, "yes", by);
      else {
        line(`«${t.text}»: ${by}`);
        // решено умолчанием — знать это и той, кто дело делает; не решено — оно ждёт спросившую
        ops.push(sayOp(c.n, t.by, "news", `${id} «${c.title}»: ${due ? `человек не возразил — делай, как сказала: ${t.or}` : "человек не ответил — решай сама"}`, now), ...(due ? [sayOp(c.n, "", "word", `${id} «${c.title}»: человека спросили «${t.text}», он не возразил — ${t.or}`, now)] : []));
      }
      continue;
    } else if (move.do === "good") { change({ good: now }); line("готово: каждая строка — «да»"); plan.log("good", c.n, c.title, { tag: c.tag, since: c.since }); continue; }
    else if (move.do === "over") { change({ over: now, end: "done" }); line("сделано"); plan.log("over", c.n, c.title, { tag: c.tag, since: c.since }); plan.soon(now); }
    break;
  }
  return { set, lines, ops };
}
/** Отказ о правке ждал строки, а её сняли или она стоит за вопросом человеку, или правку вернули, когда дело уже делают: слышит та, кто делает, а нет её — приёмщица и ведущая, и работнице скажет
 *  следующая задача. Сказать сейчас некому — ждёт дальше. */
export function hushed(w: World, f: Full): Op[] {
  const { c } = f, open = opened(f), busy = isWork(open), to = busy ? "work" : "lead", no = unsaidOf(f, busy || open?.kind === "ask" ? [] : deedOf(w.tree, f).ready, to);
  const words = no.length ? wordOps(w, f, "word", `${caseId(w.project, c.n)} «${c.title}»: правку не приняли — ${no.join("; ")}`, w.now, { lead: w.lead(goalOf(w.tree, c.tag))?.serial, later: !busy }) : [];
  return words.length ? [...heardOps(f, w.now, to), ...words] : [];
}
/** Новая задача в памяти: такая же, какой ляжет в записи. */
export const madeTask = (n: number, t: Fresh, now: number): Task => ({ k: 0, n, row: null, at: now, sent: null, heard: now, till: null, or: null, options: null, cond: null, told: 0, over: null, end: null, line: null, ...t });
/** Срок задачи пришёл: её отвезут снова — словами срока. С этого мига она новая и для памяти прохода: иначе в нём же сказали бы, что она давно не доходит. */
export function dueOp(t: Task, now: number): NonNullable<Edit["ops"]>[number] {
  Object.assign(t, { text: dueText(t.or), till: null, or: null, cond: null, heard: now, at: now, sent: null, told: 0 });
  return ["UPDATE tasks SET till = NULL, word = NULL, cond = NULL, heard = ?1, at = ?1, sent = NULL, told = 0, text = ?2 WHERE k = ?3", now, t.text, t.k];
}

/** Что сказать работнику: слова ведущей и каждое «нет» после сдачи — о правке его говорят и раньше, чем дошло до её строки, хотя бы судили ещё замысел: следующая сдача сочла бы его прежним. Сказанное
 *  человеком и приёмкой «нет» говорят и тогда, когда строки его сейчас нет: её переписали или с дублем пришла другая правка, — иначе молчание сошло бы за согласие, а работа пошла бы по кругу. Нет ничего — сделать дело или написать замысел. */
export function wordsFor(tree: Tree, f: Full, kind: "plan" | "do"): string {
  const said = onto(f), sent = sentAt(f), { ready, answers } = deedOf(tree, f), rows = ready.flatMap((l) => { const a = answers.get(keyOf(l)); return a?.word === "no" && a.at >= sent ? [`строка «${l.text}» — «нет»${a.text ? `: ${a.text}` : ""}`] : []; });
  const his = f.tasks.flatMap((t) => (t.row !== null && t.end === "no" && t.over! >= sent && t.line && !rows.some((no) => no.includes(t.line!)) ? [`${t.kind === "ask" ? "человек сказал" : "приёмка сказала"} «нет»: ${t.line}`] : []));
  const noes = [...rows, ...his, ...unsaidOf(f, ready).map((t) => `правку не приняли — ${t}`)].filter((no) => !said.includes(no));
  return [said, ...noes, !said && noes.length ? "Исправь и сдай снова" : ""].filter(Boolean).join(". ") || BARE[kind];
}
function told(id: string, title: string, { why, text, line }: Tell): string {
  const more = text ? `: ${cut(text)}` : "", head = `${id} «${title}»`;
  return { silent: `${head}: та, в чьих руках задача, давно молчит`, asked: `${head}: человек ещё не ответил${line ? ` на «${line.text}»` : ""}${text ? `, а сказал: ${cut(text)}` : ""}`, back: line ? `${head}: приёмка строки «${line.text}» вернулась без решения${more}. Спросить снова — {do: "edit", ticket, in: "1m"}` : `${head} вернулось без решения${more}`, rounds: `${head}: круги вышли, строка «${line?.text}» — «нет»${more}`, gone: `${head}: дело, которого оно ждёт, сняли — строка «${line?.text}»${more}. Ждать больше нечего — поправь строки: {do: "edit", ticket, ready}`, early: `${head}: строка «${line?.text}» слишком долго отвечает «рано»${more}` }[why];
}

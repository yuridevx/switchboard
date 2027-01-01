// Ход дела — чистое правило: что с ним делать сейчас. Записей, сессий и сети здесь нет: дело приходит целиком — строки «готово», задачи, ответы, сроки, —
// а уходит один ход и, когда пора, слово ведущей. Тупика у правила нет: у каждого состояния есть ход или названный час — их перебирает yard-flow.test.ts.
import { askerOf, type ReadyLine, type YardStage, type YardState, type YardWord } from "@sb/protocol";

/** Строка «готово»; from — тег цели, чья она: у своей строки дела его нет; sense — знак того, что именно спрашивают у проверки и числа: команды, меры и цели; edits — о каких правках
 *  дела она: у строки о коде и о самих правках. */
export type Line = ReadyLine & { from?: string; sense?: string; edits?: string };
const PLAN = "замысел · ";
/** О чём этот ответ — вопрос целиком: слова, кто отвечает и что у него спрашивают, замысел ли это и о каких правках. Сменилось любое — вопрос другой: прежний ответ не о нём, и спросят заново. */
export const keyOf = ({ ask, text, plan, sense, edits }: Pick<Line, "ask" | "text" | "plan" | "sense" | "edits">): string => `${plan ? PLAN : ""}${ask}${sense ? `#${sense}` : ""} · ${text}${edits === undefined ? "" : ` ⟨${edits}⟩`}`;
/** Само условие, о каких бы правках ни спрашивали: по нему считают круги и держат место приёмщицы. */
export const stemOf = (key: string): string => key.replace(/ ⟨[^⟩]*⟩$/, "");
/** Кто отвечает на вопрос key: строки одного ответчика принимает одна сессия. */
export const askOf = (key: string): string => (key.startsWith(PLAN) ? key.slice(PLAN.length) : key).split(" · ")[0]!;
/** Ответы на то же условие, последний — в конце. */
export const kinOf = (answers: ReadonlyMap<string, Answer>, key: string): Answer[] => [...answers].flatMap(([k, a]) => (stemOf(k) === stemOf(key) ? [a] : [])).sort((a, b) => a.at - b.at);
/** Под этими именами у дела лежит — ответом «рано» — то, что человек сказал, да не ответил: own — любое его слово, оно держит вопросы ведущей и замысел; row — сказанное о готовом, возражение:
 *  о нём спросили или сделанное уже сдано. Оно держит каждую его строку о готовом. */
export const SAID = { row: "human", own: "human?" };
/** Какое из слов держит вопрос row (пусто — вопрос не о строке). */
export const saidOf = (row: string | null): string => (row !== null && !row.startsWith(PLAN) ? SAID.row : SAID.own);
/** Сколько раз дело уже возвращали из-за этого условия, о каких бы правках ни спрашивали. */
export const turnsOf = (answers: ReadonlyMap<string, Answer>, key: string): number => Math.max(0, ...kinOf(answers, key).map((a) => a.noes));
/** Задача: замысел, работа, приёмка строки row (keyOf) чужой сессией, вопрос человеку. who — номер сессии или адрес человека, null — сессия ещё открывается; heard — когда
 *  о задаче последний раз что-то сказали; till и or — её срок; over и end — когда и чем кончилась: сделано, «нет», без решения; line — слова о ней. */
export type Task = { k: number; kind: "plan" | "do" | "judge" | "ask"; row: string | null; who: string | null; at: number; heard: number; till: number | null; or: string | null; over: number | null; end: "done" | "no" | "lost" | null; line: string | null };
/** Ответ на строку: at — когда спрошена, 0 — спросить сейчас: есть чему измениться; since — с какого часа «рано»; noes — сколько раз дело из-за неё уже возвращали после решения ведущей. */
export type Answer = { word: YardWord; text: string; at: number; since: number; noes: number };
/** Сроки дела в миллисекундах; rounds — счёт. */
export type Terms = { quiet: number; beat: number; early: number; watch: number; rounds: number };
/** Дело глазами правила. ready — действующие строки по порядку; after — отложено до часа; decided — когда решала ведущая; bid — она сказала, что делать дальше, а задачи ещё не дали;
 *  good — с какого часа всё «да». */
export type Deed = { ready: Line[]; tasks: Task[]; answers: ReadonlyMap<string, Answer>; after: number | null; decided: number; bid: boolean; good: number | null; terms: Terms };

/** Слова, при которых молчание на вопрос row — не согласие; их нет — он молчал или уже ответил. Помнит их дело, а не вопрос: сколько бы раз и при каких условиях ни спросили снова. К какой строке
 *  возражение и «нет» после сдачи, неизвестно — строки переписывают: держат каждую, пока человек сам, а не молчанием, не ответит после них на неё, какие бы правки под нею ни были. */
export function unsettled({ tasks, answers }: Pick<Deed, "tasks" | "answers">, row: string | null): string | undefined {
  const said = answers.get(saidOf(row));
  if (saidOf(row) === SAID.own) return said?.text;
  const sent = sentAt({ tasks }), his = tasks.filter((t) => t.kind === "ask" && t.row !== null && saidOf(t.row) === SAID.row && (t.end === "done" || t.end === "no") && t.who !== "human");
  const words = [...(said ? [said] : []), ...his.flatMap((t) => (t.end === "no" && t.over! >= sent ? [{ text: t.line ?? "", at: t.over! + 1 }] : []))];
  return words.flatMap(({ text, at }) => (his.some((t) => stemOf(t.row!) === stemOf(row!) && t.over! >= at) ? [] : text)).join(" · ") || undefined;
}

/** Ход: ждать часа; пришёл срок задачи; человек промолчал; дать работнику задачу — нужна рука; спросить строку; ждать ведущую; всё «да»; дело кончено. */
export type Move =
  | { do: "wait"; till: number } | { do: "due" | "lapse"; task: Task } | { do: "give"; kind: "plan" | "do"; line?: Line }
  | { do: "ask"; line: Line } | { do: "stuck" } | { do: "good" } | { do: "over" };
/** Повод ведущей: задача молчит, человек не ответил, вернулась без решения, вышли круги, дело, которого ждут, сняли, ответа нет слишком долго. text — слова о нём. */
export type Tell = { why: "silent" | "asked" | "back" | "rounds" | "gone" | "early"; text: string; line?: Line };
export type Step = { move: Move; tell?: Tell };

/** Задача работника: замысел или само дело. */
export const isWork = (t: Pick<Task, "kind"> | undefined): boolean => t?.kind === "plan" || t?.kind === "do";
export const opened = <T extends Task>(d: { tasks: T[] }): T | undefined => d.tasks.find((t) => t.over === null);
/** Последняя задача работника. */
export const lastWork = <T extends Task>(d: { tasks: T[] }): T | undefined => d.tasks.findLast(isWork);
/** Ждёт ли задача названного часа дольше тишины: сессию к нему уложат, и руки она не держит. Час пришёл — она снова при деле, есть свободная рука или нет: начатое не бросают. */
export const away = (t: Pick<Task, "till" | "heard">, { quiet }: Pick<Terms, "quiet">): boolean => t.till !== null && t.till - t.heard > quiet;
/** Строка, о которой после сдачи уже известно «нет»: дело вернётся в работу, что бы ни ответили прочие. */
export const refused = ({ answers }: Pick<Deed, "answers">, of: Line[], sent: number): Line | undefined => of.find((l) => { const a = answers.get(keyOf(l)); return a?.word === "no" && a.at >= sent; });
/** Час последней сдачи работника: ответы раньше неё не в счёт, а позже — держатся до следующей, сколько бы задач между ними ни сняли. */
export const sentAt = (d: { tasks: Task[] }): number => d.tasks.findLast((t) => isWork(t) && t.end === "done")?.over ?? 0;
const isNumber = (l: Line) => askerOf(l.ask).kind === "number", isCase = (l: Line) => askerOf(l.ask).kind === "case";

export function next(d: Deed, now: number): Step {
  const { terms } = d, open = opened(d), plans = d.ready.filter((l) => l.plan), lines = d.ready.filter((l) => !l.plan);
  const stuck = (why: "back" | "rounds" | "gone", text: string, line?: Line): Step => ({ move: { do: "stuck" }, tell: { why, text, ...(line ? { line } : {}) } });
  const give = (kind: "plan" | "do", line?: Line): Step => ({ move: { do: "give", kind, ...(line ? { line } : {}) } });
  /** «Нет»: новая задача, а вышли круги — решает ведущая; сняли то, чего дело ждёт, — она же и сразу: работница этого не поправит. */
  const round = (kind: "plan" | "do", line: Line, a: Answer): Step => (isCase(line) ? stuck("gone", a.text, line) : turnsOf(d.answers, keyOf(line)) + 1 >= terms.rounds ? stuck("rounds", a.text, line) : give(kind, line));
  /** Известное «нет» — в работу сразу: прочих строк уже не спрашивают. Нет его — ход о первой строке без «да» после сдачи; все «да» — хода нет. */
  const asked = (of: Line[], sent: number, kind: "plan" | "do"): Step | undefined => {
    const no = refused(d, of, sent);
    if (no) return round(kind, no, d.answers.get(keyOf(no))!);
    for (const line of of) {
      const a = d.answers.get(keyOf(line)), left = d.tasks.findLast((t) => t.kind === "judge" && t.row === keyOf(line) && t.end === "lost" && t.over! >= sent && t.over! > d.decided);
      // приёмка вернулась без решения — ведущей, как и работа: звать ту же снова и снова некому
      if (left && (!a || a.at < sent)) return stuck("back", left.line ?? "", line);
      if (!a || a.at < sent) return { move: { do: "ask", line } };
      if (a.word === "yes") continue;
      const again = a.at + terms.beat;
      return { move: now >= again ? { do: "ask", line } : { do: "wait", till: again }, ...(now - a.since >= terms.early ? { tell: { why: "early", text: a.text, line } } : {}) };
    }
    return undefined;
  };
  if (open) {
    if (open.till !== null) return { move: now >= open.till ? { do: "due", task: open } : { do: "wait", till: open.till } };
    const late = open.heard + terms.early, row = d.ready.find((l) => keyOf(l) === open.row);
    if (now < late) return { move: { do: "wait", till: late } };
    // молчание человека — согласие с готовым: вето у него и потом. Сказал хоть слово, а не ответил — это не молчание. Замысел оно не принимает и так: в нём спрашивают то, чего не вернуть
    const ask = open.kind === "ask", said = ask ? unsettled(d, open.row) : open.line ?? undefined;
    if (ask && !row?.plan && said === undefined) return { move: { do: "lapse", task: open } };
    return { move: { do: "wait", till: now + terms.early }, tell: { why: ask ? "asked" : "silent", text: said ?? "", ...(row ? { line: row } : {}) } };
  }
  if (d.good !== null) { const till = d.good + terms.watch; return { move: !lines.some(isNumber) || now >= till ? { do: "over" } : { do: "wait", till } }; }
  if (d.after !== null && now < d.after) return { move: { do: "wait", till: d.after } };
  const last = lastWork(d);
  // ждёт другого дела — начнут после него, а велела ведущая — и раньше. Конец того дела — новость сразу, ждать часа незачем
  if (!last && !d.bid) for (const line of lines.filter(isCase)) {
    const a = d.answers.get(keyOf(line)), again = a?.at ? a.at + terms.early : 0;
    if (now >= again) return { move: { do: "ask", line } };
    if (a!.word !== "yes") return a!.word === "no" ? round("do", line, a!) : { move: { do: "wait", till: again } };
  }
  // человека спросили, и он не ответил — дальше решает ведущая
  const question = d.tasks.at(-1);
  if (!d.bid && question?.kind === "ask" && !question.row && question.end === "lost" && question.over! > d.decided) return stuck("back", question.line ?? "");
  if (!last) return give(plans.length ? "plan" : "do");
  // ведущая велела делать дальше — строки подождут новой сдачи: ответили бы все «да», и слова её пропали бы
  if (d.bid || last.end !== "done") return !d.bid && last.over! > d.decided ? stuck("back", last.line ?? "") : give(last.kind === "plan" && (last.end !== "done" || asked(plans, last.over!, "plan")) ? "plan" : "do");
  // замысел принимают один раз — раньше работы. Строку его добавили позже — правкой, определением, слиянием, — и спросят её после сдачи: без ответа дело не кончается
  if (last.kind === "plan") return asked(plans, last.over!, "plan") ?? give("do");
  return asked([...plans.filter((l) => d.answers.get(keyOf(l))?.word !== "yes"), ...lines], last.over!, "do") ?? { move: { do: "good" } };
}

/** Само дело в работу не вернётся: сделанное сдано и ждёт ответов или стоит под присмотром, или дело встало и ждёт ведущую. Слово о нём работой уже не станет — нужна ли она, решает она. */
export const rests = (d: Deed, now: number): boolean => { const last = lastWork(d), { move } = next(d, now); return move.do === "stuck" || (last?.kind === "do" && last.end === "done" && !isWork(opened(d)) && move.do !== "give"); };

/** Новый ответ на вопрос key поверх прежнего: «рано» помнит, с какого часа оно. Круг засчитывают не ответу, а возврату в работу (roundOps). sent — последняя сдача. */
export function answered(answers: ReadonlyMap<string, Answer>, key: string, word: YardWord, text: string, now: number, sent: number): Answer {
  const last = kinOf(answers, key).at(-1);
  return { word, text, at: now, since: word === "early" && last?.word === "early" && last.since >= sent ? last.since : now, noes: answers.get(key)?.noes ?? 0 };
}

/** Что с делом — человеку и сессиям: состояние, ступень и слова о том, что сейчас. */
export function seen(d: Deed, now: number): { state: YardState; stage: YardStage; line?: Line; till?: number; tell?: Tell } {
  const { move, tell } = next(d, now), open = opened(d), last = lastWork(d), row = open?.row ? d.ready.find((l) => keyOf(l) === open.row) : undefined;
  if (open) return { state: open.kind === "ask" ? "you" : away(open, d.terms) ? "wait" : "go", stage: open.kind === "plan" || row?.plan ? "plan" : open.kind === "do" ? "work" : "judge", ...(row ? { line: row } : {}), ...(open.till !== null ? { till: open.till } : {}) };
  // не начатое, что ждёт другого дела, приёмки не ждёт: работы ещё не было
  const planned = !last ? d.ready.some((l) => l.plan) : last.kind === "plan", at = planned ? "plan" : last ? "judge" : "work";
  switch (move.do) {
    case "give": return { state: "next", stage: move.kind === "plan" ? "plan" : "work", ...(move.line ? { line: move.line } : {}) };
    case "stuck": return { state: "stuck", stage: tell?.line ? at : planned ? "plan" : "work", tell, ...(tell?.line ? { line: tell.line } : {}) };
    case "ask": return { state: "wait", stage: move.line.plan ? "plan" : at, line: move.line };
    case "good": case "over": return { state: "watch", stage: "watch" };
    case "wait": case "due": case "lapse": {
      const till = move.do === "wait" ? move.till : now;
      if (d.good !== null) return { state: "watch", stage: "watch", till };
      const line = d.ready.find((l) => d.answers.get(keyOf(l))?.word === "early" && (last ? (!planned || l.plan) && !!last.over && d.answers.get(keyOf(l))!.at >= last.over : isCase(l)));
      return line ? { state: "wait", stage: at, line } : { state: "wait", stage: planned ? "plan" : "work", till };
    }
  }
}

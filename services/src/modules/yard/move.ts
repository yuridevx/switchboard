// Переезд с мастерской. Сначала модель проекта — с этого мига события соседей ложатся уже делами, — потом открытая работа: прочитать, положить делами, закрыть там. Закрывают
// только то, что прочитали: сменилось — читают снова, и тикет, заведённый посреди, не остаётся там, где его никто не увидит. Дело ложится по прежнему номеру (was), поэтому
// повтор после обрыва ничего не удваивает.
import { bySerial, caseId, caseOf, isUp, numberLink, type ReadyLine, Refusal, sessionName, TOP, WORKSHOP, YARD, type YardMove } from "@sb/protocol";
import type { Ctx } from "../../env.ts";
import type { Op } from "../../records.ts";
import { active, become, former, type Leaving, type Past } from "../work/contract.ts";
import { add, BUMP, type Case, type Fresh, NAME, OPEN, type Yard } from "./base.ts";
import { landed } from "./events.ts";
import { isEdit, termsOf } from "./tree.ts";

/** Числа из ссылок тикета, которые есть в новом определении. */
const numbersOf = (y: Yard, i: Past): string[] => i.links.flatMap((l) => { const name = l.startsWith("number:") ? l.slice(7) : ""; return y.def.numbers[name] ? [name] : []; });
/** Чья цель: та, чьё число у тикета в ссылках; нет его — названная для доски, иначе тег с её именем, иначе весь проект. */
const goalFor = (y: Yard, i: Past, boards: Record<string, string>): string => numbersOf(y, i).flatMap((n) => y.def.numbers[n]!.tag ?? [])[0] ?? boards[i.board] ?? (y.tree.of.has(i.board) ? i.board : TOP);
/** Поручение, вопрос и ожидание остаются собой; прочее — дело цели. */
const isErrand = (i: Past): boolean => !!i.human || (!!i.asker && !!i.holder);
/** «Готово, когда» и ссылки — строками. У ссылки ответчик известен; на слова ответит чужая сессия, а у тикета числа они о том же, что строка числа, и не нужны. */
export function readyFrom(y: Yard, i: Past, moved: ReadonlyMap<string, string>): ReadyLine[] {
  const numbers = numbersOf(y, i), checks = i.links.flatMap((l) => { const x = l.startsWith("check:") ? y.def.checks[l.slice(6)] : undefined; return x ? [{ text: x.title, ask: l }] : []; });
  return [
    ...(i.links.some(isEdit) ? [{ text: "правка слита", ask: "pr" }] : []), ...(i.ready.trim() && !numbers.length ? [{ text: i.ready.trim(), ask: "session" }] : []), ...checks,
    ...numbers.map((n) => ({ text: `${y.def.numbers[n]!.title}: ${y.def.numbers[n]!.goal}`, ask: numberLink(n) })), ...i.links.flatMap((l) => { const to = moved.get(l); return to ? [{ text: `кончено ${to}`, ask: to }] : []; }),
  ].filter((l, k, all) => all.findIndex((x) => x.text === l.text) === k);
}

/** Что переезд сделает: ничего не пишет. */
export async function plan(ctx: Ctx, y: Yard, boards: Record<string, string>): Promise<YardMove> { return summed(y, await former().leaving(ctx, y.project), boards); }
async function summed(y: Yard, from: Pick<Leaving, "open" | "held" | "paused">, boards: Record<string, string>): Promise<YardMove> {
  const goals: Record<string, number> = {}, n = { cases: 0, errands: 0, questions: 0, waits: 0 }, leads = new Set(y.def.tags.flatMap((t) => (t.lead ? t.name : []))), sessions = await y.sessions(), root = (await y.root(sessions))?.serial;
  for (const i of from.open) if (!isErrand(i)) { n.cases++; const g = goalFor(y, i, boards); goals[g] = (goals[g] ?? 0) + 1; } else if (i.human) n.questions++; else if (i.asker === i.holder) n.waits++; else n.errands++;
  const mine = sessions.filter((s) => s.spec.project === y.project && isUp(s.state)), leading = (c: string) => leads.has(sessionName(c));
  return { ...n, events: from.held.length, goals, leads: mine.filter((s) => leading(s.callsign) || s.serial === root).map((s) => s.callsign), leaving: mine.filter((s) => s.by === WORKSHOP && !leading(s.callsign) && s.serial !== root).map((s) => s.callsign), ...(from.paused ? { paused: true } : {}) };
}

/** Перевезти проект. */
export async function move(ctx: Ctx, y: Yard, boards: Record<string, string>): Promise<YardMove> {
  if ((await active(ctx.env, ctx.fleet, y.project)) !== NAME) await become(ctx, y.project, NAME);
  const all: Leaving = { open: [], held: [], paused: false, seal: "" }, seen = new Set<string>();
  for (let i = 0; i < 9; i++) {
    const from = await former().leaving(ctx, y.project), moved = await take(y, from, boards);
    all.open.push(...from.open.filter((x) => !seen.has(x.from) && seen.add(x.from)));
    for (const h of from.held) if (!seen.has(h.key)) { seen.add(h.key); all.held.push(h); await landed(y, TOP, { key: h.key, title: h.text.replace(/^— /, "").split("\n")[0]!, text: h.text, by: YARD }); }
    all.paused ||= from.paused;
    if (await former().close(ctx, y.project, from.seal, moved)) return summed(y, all, boards);
  }
  throw new Refusal("changed", "на досках мастерской всё время что-то меняется: прочитанное закрыть не вышло. Уже перенесённое цело — повтори yard_apply {move: true}");
}
/** Взять открытое делами. Кто держит — та и делает: дело названо ей, хода это не прерывает. Свободное отложено на час тишины: ведущая поправит строки и порядок раньше
 *  первой руки. Ответ — новый номер каждой прежней. */
async function take(y: Yard, { open }: Pick<Leaving, "open">, boards: Record<string, string>): Promise<Map<string, string>> {
  const now = Date.now(), sessions = await y.sessions(), out = new Map((await y.d.all<{ n: number; was: string }>(`SELECT n, was FROM cases WHERE was IS NOT NULL AND ${OPEN}`)).map((x) => [x.was, caseId(y.project, x.n)])), { quiet } = termsOf(y.tree.top), had = new Set(out.keys());
  for (const i of open) {
    if (had.has(i.from)) continue;
    const errand = isErrand(i), holder = i.holder ?? null, asker = i.asker ?? null, row = bySerial(sessions, holder), term = i.term ? { till: i.term.at, or: i.term.or, ...(i.term.when ? { cond: i.term.when } : {}) } : {}, person = holder?.startsWith("~") ?? false;
    const c: Partial<Case> & Pick<Case, "title" | "by"> = {
      title: i.title, gist: i.gist, by: i.by, since: i.since, was: i.from, links: i.links.filter((l) => isEdit(l) || caseOf(l)), urgent: !!i.urgent, human: i.by.startsWith("~"), key: i.key ?? null,
      // взятое человеком и вопрос без спросившей ждут его ответа; прочее свободное — работника
      ...(errand ? { asker } : { tag: goalFor(y, i, boards), ready: [], who: holder && !person ? holder : null, after: holder ? null : Math.max(i.term?.at ?? 0, now + quiet) }),
    };
    // уже отвезено: задача у неё в разговоре под прежним номером, новый назовёт отказ её первого вызова
    const task: Fresh[] = i.human || person ? [{ kind: "ask", who: "human", by: asker ?? YARD, text: i.title, ...term }] : holder ? [{ kind: "do", who: holder, by: asker ?? YARD, text: errand ? i.title : "доделай: ты его держала", ...term }] : [];
    const made = await add(y, c, { tasks: task, lines: [{ text: `переехало с мастерской: ${i.from}${row ? `, держит ${row.callsign}` : ""}`, by: YARD, sys: true }] }, now);
    if ("n" in made) out.set(i.from, caseId(y.project, made.n));
  }
  // отвезено то, что уже в руках, — и вопросы, на которые людей уже звали; строки — когда номера есть у всех: тикет ждал и того, кто старше его, и того, кто моложе
  await y.d.batch([
    ["UPDATE tasks SET sent = at WHERE sent IS NULL AND n IN (SELECT n FROM cases WHERE was IS NOT NULL)"],
    ...open.flatMap((i): Op[] => (isErrand(i) || had.has(i.from) ? [] : [["UPDATE cases SET ready = ? WHERE was = ?", JSON.stringify(readyFrom(y, i, out)), i.from]])), BUMP,
  ]);
  return out;
}

// Переезд с мастерской. Сначала модель проекта: с этого мига доски отказывают, а события соседей ложатся уже делами. Потом открытая работа: прочитать, положить делами, закрыть
// там. Кто-то дописал начатое раньше — читают снова и дела кладут заново: по прочитанному прежде доделывали бы закрытое. Последним — определение Верфи (define.ts): до него не
// работает и она. Поэтому обрыв на любом шаге оставляет одно состояние — «проект переезжает»: взять и сдать нельзя нигде, а повтор кончает начатое.
import { bySerial, caseId, caseOf, isUp, numberLink, type ReadyLine, Refusal, type SessionRow, sessionName, TOP, utcWord, WORKSHOP, YARD, type YardMove } from "@sb/protocol";
import type { Ctx } from "../../env.ts";
import type { Op } from "../../records.ts";
import { active, become, former, type Held, type Leaving, type Past } from "../work/contract.ts";
import { addOps, BUMP, type Case, type Fresh, NAME, namedOps, OPEN, sayOp, type Yard } from "./base.ts";
import { landed, onward } from "./events.ts";
import { keyOf } from "./flow.ts";
import { isEdit, termsOf } from "./tree.ts";

/** Числа из ссылок тикета, которые есть в новом определении. */
const numbersOf = (y: Yard, i: Past): string[] => i.links.flatMap((l) => { const name = l.startsWith("number:") ? l.slice(7) : ""; return y.def.numbers[name] ? [name] : []; });
/** Чья цель: та, чьё число у тикета в ссылках; нет его — та, которую держательница ведёт: иначе её цель выглядела бы брошенной; ещё нет — названная для доски, иначе тег с её именем, иначе весь проект. */
const goalFor = (y: Yard, i: Past, boards: Record<string, string>, sessions: SessionRow[]): string => numbersOf(y, i).flatMap((n) => y.def.numbers[n]!.tag ?? [])[0] ?? ledBy(y, bySerial(sessions, i.holder)) ?? boards[i.board] ?? (y.tree.of.has(i.board) ? i.board : TOP);
const ledBy = (y: Yard, s: SessionRow | undefined): string | undefined => { const g = s && y.tree.of.get(sessionName(s.callsign)); return g?.own.lead ? g.tag : undefined; };
/** Кому ждавшее в ящике: самой сессии, а роли — той, что под её именем ведёт цель или весь проект. Ответ — номер; нет такой — пусто. */
const heir = (y: Yard, h: Held, sessions: SessionRow[], root?: string): string | undefined => (bySerial(sessions, h.to) ?? sessions.find((s) => sessionName(s.callsign) === h.role && (ledBy(y, s) || s.serial === root)))?.serial;
/** Вопрос человеку: лежит на его доске или он взял сам. */
const isAsk = (i: Past): boolean => !!i.human || !!i.holder?.startsWith("~");
/** Срок человек назвал себе: он взял сам, или сессия его об этом не спрашивала. Это напоминание, а не согласие молчанием — такое бывает только у заданного ему вопроса. */
const isOwn = (i: Past): boolean => isAsk(i) && (!!i.holder || !i.question);
/** Поручение, вопрос и ожидание остаются собой; прочее — дело цели. */
const isErrand = (i: Past): boolean => isAsk(i) || (!!i.asker && !!i.holder);
/** Поручение вернулось, и часа ему давшая не назвала: ответ уже у неё. */
const PAUSE = "pause:term", BACK = 'поручение вернулось ещё в мастерской, ответ — в его хронологии (yard_get). Принимаешь — делать нечего; не то — дай заново: do "task", ticket и to';
const isBack = (i: Past): boolean => !isAsk(i) && !i.term && !!i.passes && i.asker === i.holder;
/** Задача без своего часа получает его — через час тишины, а ждущая другого дела — через early: её разбудит его конец. Иначе о ней не напомнил бы никто. links — чего ждал тикет, новыми номерами. */
const hourFor = (i: Past, links: string[]): string => isBack(i) ? BACK
  : `проект переехал на Верфь${links.length ? `, ждала: ${links.join(", ")}` : ""}. ${i.asker === i.holder ? 'Не дождалась — поставь себе новый срок: do "task", to — ты сама, in и or' : 'Сделано — сдай: do "done"; ждёшь дальше — назови срок: do "say", in и or'}`;
/** «Готово, когда» и ссылки — строками. У ссылки ответчик известен; на слова ответит чужая сессия, а у тикета числа они о том же, что строка числа, и не нужны. */
export function readyFrom(y: Yard, i: Past, moved: ReadonlyMap<string, string>): ReadyLine[] {
  const numbers = numbersOf(y, i), checks = i.links.flatMap((l) => { const x = l.startsWith("check:") ? y.def.checks[l.slice(6)] : undefined; return x ? [{ text: x.title, ask: l }] : []; });
  return [
    ...(i.links.some(isEdit) ? [{ text: "правка слита", ask: "pr" }] : []), ...(i.ready.trim() && !numbers.length ? [{ text: i.ready.trim(), ask: "session" }] : []), ...checks,
    ...numbers.map((n) => ({ text: `${y.def.numbers[n]!.title}: ${y.def.numbers[n]!.goal}`, ask: numberLink(n) })), ...i.links.flatMap((l) => { const to = moved.get(l); return to ? [{ text: `кончено ${to}`, ask: to }] : []; }),
  ].filter((l, k, all) => all.findIndex((x) => keyOf(x) === keyOf(l)) === k);
}

const AWAY = 'исполнительница работает уже в другом проекте, ответа от неё не будет. Дай поручение другой: do "task", ticket и to';
/** Открытое глазами Верфи: сессия, ушедшая в другой проект, здесь не держит и не ждёт; её поручение — снова у давшей. */
async function left(ctx: Ctx, y: Yard): Promise<Leaving> {
  const from = await former().leaving(ctx, y.project), sessions = await y.sessions(), here = (s?: string) => (s && (s.startsWith("~") || bySerial(sessions, s)) ? s : undefined);
  return { ...from, open: from.open.map((i) => { const holder = here(i.holder), asker = here(i.asker); return holder === i.holder ? { ...i, asker } : { ...i, asker, holder: asker, passes: undefined, term: undefined, news: asker && AWAY }; }) };
}
/** Что переезд сделает: ничего не пишет. */
export async function plan(ctx: Ctx, y: Yard, boards: Record<string, string>): Promise<YardMove> {
  const from = await left(ctx, y), sessions = await y.sessions(), root = (await y.root(sessions))?.serial;
  return summed(y, from.open.map((i) => (isErrand(i) ? { asker: i.asker, who: i.holder, ask: isAsk(i), back: isBack(i) } : { tag: goalFor(y, i, boards, sessions) })), from.held.filter((h) => h.role && !heir(y, h, sessions, root)).length, from.paused);
}
/** Открытое: чья цель; без цели — поручение, вопрос человеку (ask), вернувшееся поручение (back) или ожидание себе. */
type Gone = { tag?: string | null; asker?: string | null; who?: string | null; ask?: unknown; back?: unknown };
async function summed(y: Yard, all: Gone[], events: number, paused?: boolean): Promise<YardMove> {
  const goals: Record<string, number> = {}, n = { cases: 0, errands: 0, questions: 0, waits: 0, returned: 0 }, leads = new Set(y.def.tags.flatMap((t) => (t.lead ? t.name : []))), sessions = await y.sessions(), root = (await y.root(sessions))?.serial;
  for (const { tag, asker, who, ask, back } of all) if (tag) { n.cases++; goals[tag] = (goals[tag] ?? 0) + 1; } else if (ask) n.questions++; else if (back) n.returned++; else if (asker === who) n.waits++; else n.errands++;
  const mine = sessions.filter((s) => s.spec.project === y.project && isUp(s.state)), leading = (c: string) => leads.has(sessionName(c));
  return { ...n, events, goals, leads: mine.filter((s) => leading(s.callsign) || s.serial === root).map((s) => s.callsign), leaving: mine.filter((s) => s.by === WORKSHOP && !leading(s.callsign) && s.serial !== root).map((s) => s.callsign), ...(paused ? { paused: true } : {}) };
}

/** Перевезти проект. def — запись определения: с нею Верфь раздаёт руки, поэтому она последняя. */
export async function move(ctx: Ctx, y: Yard, boards: Record<string, string>, def: Op): Promise<YardMove> {
  // прежнее определение Верфи осталось бы с прошлого раза, и она взялась бы за дела посреди переезда
  if ((await active(ctx.env, ctx.fleet, y.project)) !== NAME) { await y.d.run("DELETE FROM def"); await become(ctx, y.project, NAME); }
  const held = new Set<string>(), unsaid = new Set<string>();
  for (let i = 0; i < 9; i++) {
    const from = await left(ctx, y), moved = await take(y, from, boards), sessions = await y.sessions(), root = (await y.root(sessions))?.serial;
    // ящик — слово той, что его читала бы, а не работа: одним вводом, и повтор кладёт его заново. Ушла сама — её вестей не ждёт никто, а о паузе скажут корневой; нет и её — ответом
    // переезда. Событие роли, которой здесь не ведёт никто, — дело верхней цели
    const box = new Map<string, string[]>();
    for (const h of from.held) {
      const who = heir(y, h, sessions, root) ?? (h.key === PAUSE ? root : undefined);
      if (who) box.set(who, [...(box.get(who) ?? []), h.text]);
      else if (h.key === PAUSE) unsaid.add(h.text);
      else if (h.role && !held.has(h.key)) { held.add(h.key); await landed(y, TOP, { key: h.key, title: h.text.replace(/^— /, "").split("\n")[0]!, text: h.text, by: YARD }); }
    }
    for (const [who, texts] of box) await y.d.batch([["DELETE FROM says WHERE n = 0 AND who = ?", who], sayOp(0, who, "news", texts.join("\n"), Date.now())]);
    if (!(await former().close(ctx, y.project, from.seal, moved))) continue;
    // считают положенное, а не прочитанное сейчас: оборванный переезд своё уже перевёз, и повтору читать нечего
    await joined(y, def);
    const [all, events] = await y.d.batch([["SELECT c.tag, c.asker, t.who, t.kind = 'ask' AS ask, t.word = ? AS back FROM cases c LEFT JOIN tasks t ON t.n = c.n WHERE c.was IS NOT NULL AND c.over IS NULL ORDER BY c.n", BACK], ["SELECT n FROM cases WHERE was IS NULL AND key LIKE 'event:%' AND over IS NULL"]]) as unknown as [Gone[], unknown[]];
    return { ...(await summed(y, all, events.length, from.paused)), ...(unsaid.size ? { unsaid: [...unsaid] } : {}) };
  }
  throw new Refusal("changed", "на досках мастерской ещё дописывают начатое раньше: закрыть прочитанное не вышло. Перенесённое цело, новых правок доски уже не берут — повтори yard_apply {move: true}");
}
/** Конец переезда — одной пачкой: определение Верфи (def) и события, что пришли посреди него и легли своими делами, а тикет того же ключа переехал: дело одно — переехавшее, слова и правки события в нём,
 *  и их слышит та, кто его держит. Записи с чтения сменились — читают снова: событие, пришедшее между, иначе пропало бы или осталось вторым делом. */
async function joined(y: Yard, def: Op): Promise<void> {
  for (let i = 0; i < 9; i++) {
    const [[rev], twice] = await y.d.batch([["SELECT n FROM rev"], [`SELECT f.n, m.n AS "to", f.machine AS text, m.machine, f.links AS named, m.links FROM cases f JOIN cases m ON m.key = f.key AND m.was IS NOT NULL AND m.over IS NULL WHERE f.was IS NULL AND f.over IS NULL`]]) as unknown as [{ n: number }[], { n: number; to: number; text: string; machine: string; named: string; links: string }[]];
    const r = await y.d.batchUnless(["SELECT 1 FROM rev WHERE n <> ?", rev!.n], [...twice.flatMap(({ n, to, text, machine, named, links }): Op[] => {
      const all = [...new Set([links, named].flatMap((x) => JSON.parse(x) as string[]))], now = Date.now();
      return [
        ["INSERT INTO lines (n, at, by, text, sys) SELECT ?, moved, by, 'снова — ' || title, 1 FROM cases WHERE n = ?", to, n], ["UPDATE lines SET n = ? WHERE n = ?", to, n],
        ["UPDATE cases SET machine = ?, links = ? WHERE n = ?", onward(machine, text), JSON.stringify(all), to], ...namedOps(all, now, to), sayOp(to, "", "word", `${caseId(y.project, to)}: снова — ${text}`, now + 1),
        ...["answers", "cases"].map((t): Op => [`DELETE FROM ${t} WHERE n = ?`, n]),
      ];
    }), def, BUMP]);
    if (!("stopped" in r)) return;
  }
  throw new Refusal("changed", "события идут одно за другим, и кончить переезд не вышло. Всё перенесённое цело — повтори yard_apply {move: true}");
}
/** Дела прежнего круга и оборванного переезда. Закрытое самим переездом второй раз не прочесть: его дело остаётся. */
const STALE = `n IN (SELECT n FROM cases WHERE was IS NOT NULL AND ${OPEN} AND was NOT IN (SELECT value FROM json_each(?)))`;
/** Взять открытое делами — одной пачкой, на место положенных раньше. Кто держит — та и делает: дело названо ей, хода это не прерывает. Задача в чьих-то руках без часа не едет, кроме
 *  вопроса человеку. Свободное отложено на час тишины: ведущая поправит строки и порядок раньше первой руки; слова его срока — в части для машин: начинать дело они не велят, оно вправе ждать и другого. Завёвшая — та, чьё имя под тикетом сейчас. Ответ — новый номер каждого прежнего. */
async function take(y: Yard, { open, gone }: Leaving, boards: Record<string, string>): Promise<Map<string, string>> {
  const now = Date.now(), sessions = await y.sessions(), root = (await y.root(sessions))?.serial, { quiet, early } = termsOf(y.tree.top), at: number[] = [], ops = ["tasks", "answers", "lines", "says", "authors", "cases"].map((t): Op => [`DELETE FROM ${t} WHERE ${STALE}`, JSON.stringify(gone)]);
  for (const i of open) {
    const errand = isErrand(i), own = isOwn(i), holder = i.holder ?? null, asked = isAsk(i), asker = i.asker ?? (asked ? root : null) ?? null, row = bySerial(sessions, holder), term = i.term && !own ? { till: i.term.at, or: i.term.or, ...(i.term.when && !asked ? { cond: i.term.when } : {}) } : asked ? {} : { till: now + (errand && holder === asker && !isBack(i) && open.some((x) => i.links.includes(x.from)) ? early : quiet) };
    const c: Partial<Case> & Pick<Case, "title" | "by"> = {
      title: i.title, gist: [i.gist, errand && i.ready.trim() && `Готово, когда: ${i.ready.trim()}`, asked && i.news === AWAY && AWAY, own && i.term && `Срок себе: ${utcWord(i.term.at)} — ${i.term.or}`].filter(Boolean).join("\n"), by: i.by, since: i.since, was: i.from, urgent: !!i.urgent, human: i.by.startsWith("~"), key: i.key ?? null,
      // спросившей уже нет или человек взял сам — ответ услышит корневая
      ...(errand ? { asker } : { tag: goalFor(y, i, boards, sessions), ready: [], who: holder, ...(holder ? {} : { after: Math.max(i.term?.at ?? 0, now + quiet) }) }),
    };
    // уже отвезено: задача у неё в разговоре под прежним номером, новый назовёт отказ её первого вызова
    const task: Fresh[] = asked ? [{ kind: "ask", who: "human", by: asker ?? YARD, text: i.title, ...term }] : holder ? [{ kind: "do", who: holder, by: asker ?? YARD, text: errand ? i.title : "доделай: ты его держала", ...term }] : [];
    at.push(ops.length);
    ops.push(...addOps(c, { author: sessions.find((s) => s.callsign === i.by)?.serial, tasks: task, lines: [{ text: `переехало с мастерской: ${i.from}${row ? `, держит ${row.callsign}` : ""}`, by: YARD, sys: true }] }, now));
  }
  const made = await y.d.batch([...ops, BUMP]), out = new Map(open.map((i, k) => [i.from, caseId(y.project, Number(made[at[k]!]![0]!.n))]));
  // отвезено то, что уже в руках, — и вопросы, на которые людей уже звали; строки — когда номера есть у всех: тикет ждал и того, кто старше его, и того, кто моложе
  await y.d.batch([
    ["UPDATE tasks SET sent = at WHERE sent IS NULL AND n IN (SELECT n FROM cases WHERE was IS NOT NULL)"],
    ...open.flatMap((i): Op[] => {
      const { n } = caseOf(out.get(i.from)!)!, links = i.links.filter((l) => !isEdit(l)).map((l) => out.get(l) ?? l);
      return [...namedOps(i.links, Date.now(), n), ["UPDATE cases SET ready = ?, links = ?, machine = ? WHERE n = ?", JSON.stringify(isErrand(i) ? [] : readyFrom(y, i, out)), JSON.stringify([...i.links.filter(isEdit), ...(isErrand(i) ? links.filter(caseOf) : [])]), [links.length && `Ссылки тикета: ${links.join(", ")}`, i.term && !i.holder && !isAsk(i) && `На срок ${utcWord(i.term.at)} было: ${i.term.or}`].filter(Boolean).join("\n"), n], ["UPDATE tasks SET word = ? WHERE n = ? AND kind = 'do' AND word IS NULL", hourFor(i, links), n], ...(i.news && !isAsk(i) ? [sayOp(n, "", "word", `сказано ещё в мастерской:\n${i.news}`, Date.now() + 1)] : [])];
    }), BUMP,
  ]);
  return out;
}

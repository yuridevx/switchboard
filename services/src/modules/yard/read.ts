// Чтение Верфи: цели и дела складываются в момент вопроса из записей и тех же чистых правил, по которым идёт проход. Ответ сессии не растёт с числом целей: один
// уровень, занятые и пять следующих, прочее — счётом; все дела — строками, сколько войдёт в ход. Странице — всё разом.
import { caseId, caseOf, type GoalState, hasWords, HUMAN, kindOf, OUTCOME_WORD, type OutputOf, Refusal, type SessionRow, TOP, type YardCase, type YardCell, type YardGoal, yardGet, type YardRow } from "@sb/protocol";
import { type Bound, handle } from "../../env.ts";
import { former } from "../work/contract.ts";
import { askText, casesBy, cut, deedOf, type Full, goalOf, nameOf, type Yard, yardIn } from "./base.ts";
import { isWork, keyOf, type Line, opened, seen, unsettled } from "./flow.ts";
import { branchOf, type Goal, isEdit, numbersIn, placeOf, seatOf, titleOf } from "./tree.ts";
import { newest, WHOLE, wholeBy } from "./words.ts";
import { atWork, awaited, bare, inHand, loadText, queueOf, shown, taken, type World, worldOf } from "./world.ts";

type Answer = OutputOf<typeof yardGet>;
/** NEXT — сколько следующих по порядку в ответе сессии, FOUND — сколько найденных, LOOKED — среди скольких последних дел ищут. */
const DAY = 86_400_000, NEXT = 5, FOUND = 40, LOOKED = 2000;

/** Что сейчас с делом — одной фразой. */
function stepOf(y: Pick<Yard, "tree">, f: Full, sessions: SessionRow[], now: number): Pick<YardRow, "state" | "step"> & { stage?: YardRow["stage"]; till?: number } {
  const { c } = f, open = opened(f), who = open?.who ? (open.who === "human" ? "человек" : nameOf(open.who, sessions)) : undefined;
  if (c.over !== null) return { state: "over", step: { done: "сделано", dropped: c.tag === null ? "не вышло" : "снято", dup: `дубль ${c.links[0] ?? ""}` }[c.end ?? "done"] };
  if (c.tag === null) return open?.kind === "ask" ? { state: "you", step: open.till ? `без ответа — ${open.or}` : "ждёт человека", ...(open.till ? { till: open.till } : {}) } : { state: c.asker === open?.who ? "wait" : "go", step: c.asker === open?.who ? `ждёт часа: ${open?.or ?? ""}` : open?.line ?? "у исполнителя", ...(open?.till ? { till: open.till } : {}) };
  // работница уснула или её остановили — дела сейчас не делают, хотя задача у неё
  const d = deedOf(y.tree, f), s = seen(d, now), state = s.state === "go" && isWork(open) && !atWork({ tree: y.tree, sessions, now }, f) ? "wait" : s.state, said = open?.or ?? open?.line, a = s.line ? d.answers.get(keyOf(s.line)) : undefined, note = a?.text ? `: ${cut(a.text, 120)}` : "";
  const step = {
    go: s.stage === "judge" ? `принимает: ${s.line?.text ?? ""}` : open?.till ? `ждёт: ${open.or}` : who ? "делает" : "открывается сессия", you: `ждёт вас: ${open?.text ?? ""}`, wait: open ? `ждёт${said ? `: ${said}` : ""}` : s.line ? `${s.line.text} — ${a?.at ? `«рано»${note}` : "ещё не спрошено"}` : c.after && now < c.after ? "отложено" : "ждёт",
    next: s.line ? `«нет» — ${s.line.text}${note}` : c.who ? `ждёт ${nameOf(c.who, sessions)}` : "ждёт рук", stuck: `${s.tell?.why === "rounds" ? "круги вышли" : s.tell?.why === "gone" ? "ждёт снятого" : s.line ? "приёмка вернулась" : "вернулось"}${s.line ? ` — ${s.line.text}` : ""}${s.tell?.text ? `: ${cut(s.tell.text, 120)}` : ""}`, watch: "под присмотром", over: "сделано",
  }[state];
  return { state, step, stage: s.stage, ...(s.till !== undefined ? { till: s.till } : {}) };
}
/** Строка дела — одна у списка, страницы и ответа действия. */
export function rowOf(y: Pick<Yard, "tree" | "project">, f: Full, sessions: SessionRow[], now: number, { queue, also = [] }: { queue?: ReadonlyMap<number, number>; also?: string[] } = {}): YardRow {
  const { c } = f, open = opened(f), at = queue?.get(c.n);
  return {
    id: caseId(y.project, c.n), ...(c.tag === null ? {} : { tag: goalOf(y.tree, c.tag).tag }), title: c.title, ...stepOf(y, f, sessions, now), ...(open?.who ? { who: open.who === "human" ? HUMAN : nameOf(open.who, sessions) } : {}),
    ...(c.asker ? { asker: nameOf(c.asker, sessions) } : {}), ...(c.urgent ? { urgent: true } : {}), since: c.since, moved: c.moved, ...(at ? { queue: at } : {}), ...(c.end ? { end: c.end } : {}), ...(c.place ? { place: c.place } : {}), ...(also.length ? { also } : {}), ...(c.tag !== null && deedOf(y.tree, f).ready.some((l) => l.plan) ? { plan: true as const } : {}),
  };
}
/** Чьи ещё цели ждут открытого дела: того, кому оно нужно строкой; чьё число у него в «готово»; чьё число красно о том же месте. */
function alsoOf(w: World): (f: Full) => string[] {
  const by = awaited(w), red = Object.entries(w.def.numbers).flatMap(([name, x]) => (x.tag && !x.main && w.shot.get(name)?.out ? [{ place: placeOf(w.tree, x), tag: x.tag }] : []));
  return ({ c }) => (c.tag === null || c.over !== null ? [] : [...new Set([...(by.get(c.n) ?? []), ...numbersIn(c.ready).flatMap((n) => w.def.numbers[n.split("/")[0]!]?.tag ?? []), ...red.flatMap((x) => (c.place && x.place === c.place ? x.tag : []))])].filter((x) => x !== goalOf(w.tree, c.tag).tag));
}
const brief = ({ id, tag, title, state, step, who, asker, urgent, till }: YardRow) => ({ id, ...(tag ? { tag } : {}), title, state, step, ...(who ? { who } : {}), ...(asker ? { asker } : {}), ...(urgent ? { urgent } : {}), ...(till ? { till } : {}) });

/** Дело — одним ответом: у прежнего тикета бывает по сто тысяч знаков и в части для машин, и в хронологии. Свежее — целиком, о начале сказано, сколько его и чем прочесть. */
function fitted(one: YardCase): Pick<Answer, "more" | "case"> {
  const size = (x: unknown) => JSON.stringify(x).length, { machine = "", lines } = one, room = Math.max(WHOLE / 4, WHOLE - 300 - size({ ...one, machine: "", lines: [] }));
  if (size(machine) + size(lines) <= room) return { case: one };
  // хронологии — то, чего не займёт часть для машин, и не меньше половины; части для машин — всё, что осталось
  let left = room - Math.min(size(machine), room / 2), from = lines.length;
  // последняя строка видна всегда: не вошла целиком — концом
  const end = lines.at(-1), said = end && newest(end.text, left - size({ ...end, text: "" })), past = said?.gone ? [...lines.slice(0, -1), { ...end!, text: `…${said.text}` }] : lines;
  while (from && (left -= size(past[from - 1]) + 1) >= 0) from--;
  const last = past.slice(from), { text, gone } = newest(machine, room - size(last));
  return { more: `здесь свежее, а раньше — ещё ${[gone && `${gone} знаков machine`, from && `${from} строк lines`, said?.gone && `${said.gone} знаков последней строки lines`].filter(Boolean).join(" и ")}: ${wholeBy(one.id)}`, case: { ...one, machine: text || undefined, lines: last } };
}
/** Клетка числа: значение, цель и дело о нём. */
function cellOf(w: World, name: string): YardCell {
  const x = w.def.numbers[name]!, s = w.shot.get(name), place = placeOf(w.tree, x), seat = seatOf(w.tree, place), own = [...w.mends].find(([k]) => k === name || k.startsWith(`${name}/`))?.[1];
  return { number: name, title: x.title, tag: x.tag ?? TOP, ...(place ? { place } : {}), ...(seat && seat.tag !== x.tag ? { from: seat.tag } : {}), ...(s?.value === undefined ? {} : { value: s.value }), ...(s?.at ? { at: s.at } : {}), goal: x.goal, ...(s?.out ? { out: true } : {}), ...(x.urgent ? { urgent: true } : {}), ...(own ? { case: caseId(w.project, own) } : {}) };
}
/** Цель: её число, состояние, руки и дела — в ней самой; занята — когда чинят её или то, что под ней. */
function goalView(w: World, g: Goal, at: ReadonlyMap<string, number>, heads: (g: Goal) => { day?: number; waits?: number }): YardGoal {
  const x = g.main ? w.def.numbers[g.main] : undefined, s = g.main ? w.shot.get(g.main) : undefined, own = w.open.filter((f) => f.c.tag !== null && goalOf(w.tree, f.c.tag) === g), under = new Set(branchOf(g)), all = w.open.filter((f) => f.c.tag !== null && f.c.good === null && under.has(goalOf(w.tree, f.c.tag)));
  // не начатое, что ждёт часа или другого дела, целью не занимается
  const states = all.flatMap((f) => { const { state } = stepOf(w, f, w.sessions, w.now); return state === "wait" && !f.tasks.length ? [] : state; }), hands = own.filter((f) => inHand(w, f)).length, lead = g.own.lead || !g.up ? w.lead(g) : undefined, load = loadText(w, g);
  const state: GoalState = taken(w)(g) ? "won" : g.own.pace?.size === 0 ? "paused" : bare(w, g, at) ? "idle" : states.some((x) => x === "go" || x === "wait") ? "go" : states.some((x) => x === "stuck" || x === "you") ? "stands" : at.has(g.tag) || s?.out ? "waits" : "blank";
  const { worker, judge, ready, pace } = g.own, rules = { ...(worker ? { worker } : {}), ...(judge ? { judge } : {}), ...(ready?.length ? { ready: ready.map((l) => l.text) } : {}), ...(pace ? { pace } : {}) };
  return {
    tag: g.tag, title: titleOf(g), ...(g.own.about ? { about: g.own.about } : {}), ...(g.own.place ? { place: g.own.place } : {}), ...(g.up ? { up: g.up.tag } : {}), state,
    ...(g.main ? { number: g.main, what: x!.title, goal: x!.goal } : {}), ...(s?.value === undefined ? {} : { value: s.value }), ...(s?.at ? { at: s.at } : {}),
    ...(x?.each && s?.parts ? { parts: s.parts.map((p) => { const own = w.mends.get(`${g.main}/${p.key}`); return { key: p.key, value: p.value, ...(p.out ? { out: true } : {}), ...(own ? { case: caseId(w.project, own) } : {}) }; }) } : {}),
    ...(lead ? { lead: lead.callsign } : {}), ...(load ? { load } : {}), hands, cases: own.length, ...(at.has(g.tag) ? { queue: at.get(g.tag)! } : {}), ...(g.own.lead || !g.up ? heads(g) : {}), ...(Object.keys(rules).length ? { rules } : {}),
  };
}

export const readHandlers: Bound[] = [
  handle(yardGet, async (i, ctx): Promise<Answer> => {
    const y = await yardIn(ctx, i.project ?? (i.ticket ? caseOf(i.ticket)?.project : undefined)), now = Date.now();
    if (i.ticket !== undefined) {
      const at = caseOf(i.ticket), old = at ? undefined : /^w\d+$/.test(i.ticket) ? `${y.project}-${i.ticket}` : i.ticket;
      if (at?.project && at.project !== y.project) throw new Refusal("no_ticket", `дела ${i.ticket} в проекте ${y.project} нет`);
      const sessions = await y.everyone(), f = (at ? await casesBy(y, "n = ?", at.n) : await casesBy(y, "was = ?", old!)).at(-1);
      // прежний тикет: стал делом — оно; закрыт до переезда — как был. Его хронология и часть для машин остались у него
      const past = f?.c.was ?? old, was = past && /-w[1-9]\d*$/.test(past) ? await former().past(ctx.env, ctx.fleet, y.project, past) : undefined;
      if (!f && !was) throw new Refusal("no_ticket", `дела ${i.ticket} нет: номер — y41, у прежнего тикета — w41`);
      const answer = (one: YardCase): Answer => (i.full ? { case: one } : fitted(one));
      if (!f) return answer({ id: was!.from, title: was!.title, state: "over", ...(was!.end ? { step: OUTCOME_WORD[was!.end], end: was!.end === "false" ? "dropped" : was!.end } : { step: "закрыт" }), since: was!.since, moved: was!.moved, gist: was!.gist, by: was!.by, links: was!.links, ...(was!.machine ? { machine: was!.machine } : {}), ready: [], tasks: [], lines: was!.lines });
      const { c } = f, d = deedOf(y.tree, f), lines = await y.d.all<{ at: number; by: string; text: string; sys: number }>("SELECT at, by, text, sys FROM lines WHERE n = ? ORDER BY rowid", c.n), machine = [was?.machine, c.machine].filter(Boolean).join("\n");
      return answer({
        ...rowOf(y, f, sessions, now), gist: c.gist, by: c.by, ...(c.was ? { was: c.was } : {}), links: c.links, ...(machine ? { machine } : {}), ...(Object.keys(c.pace).length ? { pace: c.pace } : {}),
        // и свои строки о коде, пока правка не названа: иначе ведущая, переписав «готово» по увиденному, стёрла бы их не глядя
        ready: [...d.ready, ...(c.over !== null || c.links.some(isEdit) ? [] : c.ready.filter((l) => l.code && !l.plan && !d.ready.some((x) => x.ask === l.ask && x.text === l.text && !x.plan)))].map((l: Line) => { const a = d.answers.get(keyOf(l)), { sense: _, edits: __, ...own } = l; return { ...own, ...(a?.at ? { word: a.word, at: a.at, ...(a.text ? { note: a.text } : {}) } : {}) }; }),
        // у открытого вопроса — и что человек уже сказал, не ответив
        tasks: f.tasks.map((t) => ({ ...t, line: t.line ?? (t.kind === "ask" && t.over === null ? unsettled(d, t.row) : undefined) })).map((t) => ({ kind: t.kind, ...(t.kind === "ask" ? { question: t.k } : {}), ...(t.who ? { who: t.who === "human" ? HUMAN : nameOf(t.who, sessions) } : {}), text: t.text, at: t.at, ...(t.till ? { till: t.till, or: t.or ?? "" } : {}), ...(t.options ? { options: t.options } : {}), ...(t.end ? { end: t.end, over: t.over! } : {}), ...(t.line ? { line: t.line } : {}) })),
        lines: [...(was?.lines ?? []), ...lines.map((l) => ({ at: l.at, by: l.by, text: l.text, ...(l.sys ? { sys: true } : {}) }))],
      });
    }
    const w = await worldOf(y, now), { order } = queueOf(w), nth = new Map(order.flatMap((s, k) => (s.want ? [[s.want.n, k + 1] as const] : []))), at = new Map<string, number>();
    order.forEach((s, k) => { const tag = (s.want ?? s.red).tag; if (!at.has(tag)) at.set(tag, k + 1); });
    const also = i.page ? alsoOf(w) : () => [], row = (f: Full) => rowOf(w, f, w.sessions, now, { queue: nth, also: also(f) }), goals = [w.tree.top, ...[...w.tree.of.values()].filter((g) => g.up)], me = w.sessions.find((s) => s.callsign === ctx.who.addr)?.serial, deeds = w.open.filter((f) => f.c.tag !== null);
    if (i.find !== undefined) {
      const found = (await casesBy(y, "n IN (SELECT n FROM cases ORDER BY moved DESC LIMIT ?)", LOOKED)).filter((f) => hasWords(`${f.c.title} ${f.c.gist} y${f.c.n} ${f.c.was ?? ""}`, i.find!.replaceAll(`${y.project}-`, ""))).sort((a, b) => b.c.moved - a.c.moved);
      return { cases: found.slice(0, FOUND).map((f) => ({ ...brief(row(f)), moved: f.c.moved })), ...(found.length > FOUND ? { more: `и ещё ${found.length - FOUND}` } : {}) };
    }
    if (i.page) {
      const day = new Map((await y.d.all<{ who: string; c: number }>("SELECT who, count(*) AS c FROM told WHERE first > ? AND who <> '' GROUP BY who", now - DAY)).map((x) => [x.who, x.c])), waits = new Map((await y.d.all<{ who: string; f: number }>("SELECT who, min(first) AS f FROM told WHERE key NOT LIKE 'new:%' AND key NOT LIKE 'won:%' AND key NOT LIKE 'left:%' AND key NOT LIKE 'edits:%' GROUP BY who")).map((x) => [x.who, x.f]));
      const ended = await casesBy(y, "over > ? AND tag IS NOT NULL", now - 2 * DAY), asks = w.open.flatMap((f) => { const t = opened(f); const said = t?.kind === "ask" ? unsettled(f, t.row) : undefined; return t?.kind === "ask" ? [{ ...row(f), question: t.k, text: askText(f, t), ...(said ? { said } : {}), ...(t.options ? { options: t.options } : {}), ...(t.or ? { or: t.or } : {}), ...(t.row ? { accept: true as const } : {}) }] : []; });
      return { page: {
        goals: goals.map((g) => goalView(w, g, at, (x) => ({ day: day.get(x.tag) ?? 0, ...(waits.has(x.tag) ? { waits: waits.get(x.tag)! } : {}) }))), cells: Object.entries(w.def.numbers).flatMap(([name, x]) => (x.tag && !x.main && w.tree.of.has(x.tag) ? [cellOf(w, name)] : [])),
        cases: [...deeds, ...ended].map(row), asks, at: y.row.at, commit: y.row.sha,
      } };
    }
    const g = i.tag === undefined ? undefined : w.tree.of.get(i.tag);
    if (i.tag !== undefined && !g) throw new Refusal("not_found", `цели ${i.tag} нет; есть: ${[...w.tree.of.keys()].join(", ")}`);
    if (i.full) {
      // следующая страница — по номеру, а не по счёту: дела кончаются и между вызовами, и счёт пропустил бы соседние
      const after = i.full === true ? 0 : caseOf(i.full)?.n, under = new Set(branchOf(g ?? w.tree.top));
      if (after === undefined) throw new Refusal("bad_input", `full — true или номер последнего прочитанного дела, y41, а не ${i.full}`);
      return { cases: deeds.filter(({ c }) => c.n > after && under.has(goalOf(w.tree, c.tag))).map((f) => { const { id, tag, title, state, who } = row(f); return { id, tag, title, state, who }; }) };
    }
    const made = new Map((await y.d.all<{ tag: string; c: number }>("SELECT tag, count(*) AS c FROM cases WHERE over > ? AND end = 'done' AND tag IS NOT NULL GROUP BY tag", now - DAY)).map((x) => [goalOf(w.tree, x.tag).tag, x.c]));
    const base = g ?? w.tree.top, view = (x: Goal) => { const v = goalView(w, x, at, () => ({})), under = branchOf(x), cases = deeds.filter((f) => under.includes(goalOf(w.tree, f.c.tag))).length, hands = under.reduce((n, k) => n + goalView(w, k, at, () => ({})).hands, 0), day = under.reduce((n, k) => n + (made.get(k.tag) ?? 0), 0); return { tag: v.tag, title: v.title, ...(v.value !== undefined ? { number: `${shown(v.value)} при цели ${v.goal}` } : v.goal ? { number: `не снято, цель ${v.goal}` } : {}), state: v.state, ...(hands ? { hands } : {}), ...(cases ? { cases } : {}), ...(day ? { day } : {}), ...(v.lead ? { lead: v.lead } : {}), ...(v.load ? { load: v.load } : {}) }; };
    const kids = base.kids.map((x) => ({ x, v: view(x) })), hot = kids.filter(({ v }) => v.state === "go" || v.state === "stands" || v.state === "idle" || v.state === "paused"), wait = kids.filter(({ v }) => v.state === "waits").sort((a, b) => (at.get(a.x.tag) ?? 1e9) - (at.get(b.x.tag) ?? 1e9)), rest = kids.length - hot.length - Math.min(wait.length, NEXT);
    const mine = me ? w.open.filter((f) => opened(f)?.who === me || (f.c.who === me && row(f).state === "next")) : kindOf(ctx.who.addr) === "session" ? [] : w.open.filter((f) => opened(f)?.kind === "ask"), rank = { go: 1, next: 2, wait: 3, stuck: 0, you: 0, watch: 4, over: 5 };
    const cases = deeds.filter((f) => (g ? goalOf(w.tree, f.c.tag) === g : !!opened(f) || ["stuck", "you", "next"].includes(row(f).state))).map(row).sort((a, b) => rank[a.state] - rank[b.state] || (a.queue ?? 1e9) - (b.queue ?? 1e9) || b.moved - a.moved), cells = g ? [...g.cells.map((name) => cellOf(w, name)), ...Object.entries(w.def.numbers).flatMap(([name, x]) => (x.tag && x.tag !== g.tag && !x.main && seatOf(w.tree, placeOf(w.tree, x)) === g ? [cellOf(w, name)] : []))].sort((a, b) => Number(!!b.out) - Number(!!a.out)) : [];
    const left = [rest > 0 && `целей под этой ещё ${rest}`, cases.length > 12 && `дел ещё ${cases.length - 12}`, cells.length > 12 && `чисел ещё ${cells.length - 12}`].filter(Boolean).join(", ");
    return {
      ...(mine.length ? { mine: mine.map((f) => brief(row(f))) } : {}), goals: [view(base), ...[...hot, ...wait.slice(0, NEXT)].map(({ v }) => v)], ...(cells.length ? { cells: cells.slice(0, 12) } : {}), ...(cases.length ? { cases: cases.slice(0, 12).map(brief) } : {}),
      ...(left ? { more: `${left}: tag — цель внутрь, find — по словам, full — все дела строками` } : {}),
    };
  }),
];

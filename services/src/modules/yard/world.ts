// Мир Верфи на один вопрос: цели, числа, открытые дела, сессии и номер правки, при котором всё это прочитано. Из него и проход, и чтение выводят одно и то же: взята ли
// цель, что красное и кому следующая рука. Записей и сети дальше этого файла у решений нет.
import { askerOf, bySerial, caseOf, isUp, type ReadyLine, sessionName, type SessionRow, termMs, YARD, type YardEnd, type YardWord } from "@sb/protocol";
import type { Op } from "../../records.ts";
import { type Shot, shots } from "../work/contract.ts";
import { type Case, caseIn, cut, deedOf, down, FLIGHT_MS, type Full, fullOf, goalOf, held, OPEN, ours, READ, type Say, type Seated, withHuman, withMain, type Yard } from "./base.ts";
import { away, isWork, lastWork, next, opened } from "./flow.ts";
import { pick, type Red, type Slot, type Want } from "./pick.ts";
import { branchOf, type Goal, numbersIn, ownName, paused, placeOf, seatOf, termsOf, upward } from "./tree.ts";

/** Чем кончились дела, которых ждут открытые, и те, с кем их слили. */
export type Ends = ReadonlyMap<number, { over: number | null; end: YardEnd | null; links: string[]; ready: ReadyLine[] }>;
type StoredEnd = { n: number; over: number | null; end: YardEnd | null; links: string; ready: string };
/** Ждут дела строкой «готово», а ожидание себе — ссылкой; дубль о числе нужен и без ждущих: число его чинит основное. more — номера из ещё не записанных строк. Номер в строке — полный или короткий; буква «y» бывает и в имени проекта. */
export const ENDS = (project: string, more: number[] = []): Op => [`${withMain(project, `SELECT value FROM json_each(?) UNION SELECT n FROM cases WHERE end = 'dup' AND ready LIKE '%"number:%' UNION SELECT CAST(substr(named, 2) AS INTEGER) FROM (SELECT replace(id, ?, 'y') AS named FROM (SELECT json_extract(x.value, '$.ask') AS id FROM cases c, json_each(c.ready) x WHERE c.${OPEN} UNION SELECT x.value FROM cases c, json_each(c.links) x WHERE c.${OPEN})) WHERE named GLOB 'y[1-9]*'`)} SELECT n, over, end, links, ready FROM cases WHERE n IN (SELECT n FROM at)`, JSON.stringify(more), `${project}-y`];
export const endsIn = (rows: StoredEnd[]) => new Map(rows.map((x) => [x.n, { ...x, links: JSON.parse(x.links) as string[], ready: JSON.parse(x.ready) as ReadyLine[] }]));
/** Кого ждут на самом деле: дубль — это его основное, до конца цепочки. */
export function mainOf(ends: Ends, n: number): number { const x = ends.get(n), to = x?.end === "dup" ? caseOf(x.links[0] ?? "")?.n : undefined; return to === undefined ? n : mainOf(ends, to); }

/** above — под кем стоит хоть одна сессия флота; told — что ведущим сказано; calls — обращения в пути; unsaid и says — ответы и слова, что ещё не отвезли; calm — до этого часа красным
 *  числам рук не дают. */
export type World = Omit<Yard, "sessions"> & {
  now: number; rev: number; calm: number; sessions: SessionRow[]; above: ReadonlySet<string>; shot: ReadonlyMap<string, Shot>; open: Full[]; unsaid: Full["c"][]; says: Say[]; ends: Ends; mends: ReadonlyMap<string, number>;
  told: { who: string; key: string; first: number; at: number }[]; calls: ReadonlyMap<string, number>; lead: (g: Goal) => Seated | undefined;
};
export async function worldOf(y: Yard, now: number): Promise<World> {
  // сессии и снимки — раньше записей: решение держится на номере правки, а он читается вместе с делами
  const [all, shot] = await Promise.all([y.everyone(), shots(y.env, y.fleet, y.project)]), sessions = all.filter((s) => ours(y, s));
  const [rev, def, told, calls, says, unsaid, ends, ...rows] = await y.d.batch([
    ["SELECT n FROM rev"], ["SELECT calm FROM def"], ["SELECT * FROM told"], ["SELECT * FROM calls"], ["SELECT s.*, c.tag IS NULL AND c.over IS NOT NULL AS back, c.tag FROM says s LEFT JOIN cases c ON c.n = s.n ORDER BY s.id"], ["SELECT * FROM cases WHERE over IS NOT NULL AND answer IS NOT NULL"],
    ENDS(y.project), ...READ(OPEN),
  ]) as unknown as [{ n: number }[], { calm: number }[], World["told"], { id: string; at: number }[], Say[], Parameters<typeof caseIn>[0][], StoredEnd[], ...Parameters<typeof fullOf>];
  const open = fullOf(...rows), ended = endsIn(ends);
  return { ...y, now, rev: rev[0]!.n, calm: def[0]!.calm, sessions, above: new Set(all.flatMap((s) => s.spec.under ?? [])), shot, open, says, unsaid: unsaid.map(caseIn), ends: ended, mends: mendsOf({ open, ends: ended }), told, calls: new Map(calls.map((x) => [x.id, x.at])), lead: await y.leads(sessions) };
}
export const shown = (v: number): string => String(Number(v.toPrecision(6)));
/** Взята ли цель: её главное число в цели. Числа нет или оно не снято — не взята. */
export const taken = (w: Pick<World, "shot">) => (g: Goal): boolean => !!g.main && w.shot.get(g.main)?.out === false;
/** Главное число вне меры, а у цели и под ней нет ни дела в работе, ни красного числа в очереди (queued — теги целей в ней): сама она не сдвинется. О той, что на паузе, хотя бы и выше, уже решили. */
export const bare = (w: Pick<World, "shot" | "open" | "tree">, g: Goal, queued: { has(tag: string): boolean }): boolean => { const under = new Set(branchOf(g)); return !!g.main && !!w.shot.get(g.main)?.out && !paused(g) && ![...under].some((x) => queued.has(x.tag)) && !w.open.some(({ c }) => c.tag !== null && c.good === null && under.has(goalOf(w.tree, c.tag))); };
/** Число, из-за которого новых сессий у цели не открывают: названо в pace.load у неё или выше и вышло из своей цели. Не снято или «рано» — не держит, а не ответила мера — держит
 *  ещё три её срока: на занятой машине она и молчит. */
export const loadOf = (w: Pick<World, "shot" | "def" | "now">, g: Goal): string | undefined => upward(g).flatMap((x) => x.own.pace?.load ?? []).find((name) => { const s = w.shot.get(name); return s?.out && !s.early && (s.quiet === undefined || w.now - s.at! < 3 * termMs(w.def.numbers[name]!.every)); });
/** Оно же словами. */
export const loadText = (w: Parameters<typeof loadOf>[0], g: Goal): string | undefined => { const name = loadOf(w, g), v = name === undefined ? undefined : w.shot.get(name)!.value; return name && `«${w.def.numbers[name]!.title}»${v === undefined ? "" : ` ${shown(v)}`} при цели ${w.def.numbers[name]!.goal}`; };
/** Постоянная делу: рука — у места, где чинят, а нет у него — у цели; приёмщица — у цели. Её сессии ещё нет, ввода ей не дают или это дело она уже держала с другой стороны — пусто: кто делал,
 *  тот не принимает, и наоборот. */
export function ownOf(w: Pick<World, "sessions" | "tree">, { c, tasks }: { c: Pick<Case, "tag" | "place">; tasks: Full["tasks"] }, who: "worker" | "judge"): SessionRow | undefined {
  const at = who === "worker" ? seatOf(w.tree, c.place ?? undefined) : undefined, name = (at && ownName(at, who)) ?? ownName(goalOf(w.tree, c.tag), who), s = name === undefined ? undefined : w.sessions.find((x) => sessionName(x.callsign) === name);
  return s && (down(s) || tasks.some((t) => t.who === s.serial && isWork(t) === (who === "judge"))) ? undefined : s;
}
/** Работница, которую Верфь уже ставила на это дело, и она на месте: своя постоянная или открытая под него. Названная сессия — не она, хотя бы и работница другого дела. */
export const doerOf = (w: Pick<World, "sessions" | "tree">, f: Pick<Full, "c" | "tasks">): string | null => f.tasks.findLast((t) => isWork(t) && t.by === YARD && t.who !== null && (bySerial(w.sessions, t.who)?.by === YARD || ownOf(w, f, "worker")?.serial === t.who))?.who ?? null;

/** Что сказало число по снимку новее часа floor и самого определения: прежде мерить могли иначе. Вне цели — «рано»: данные ещё идут; под присмотром (good) оно уже было в цели, и уход — «нет». */
export function numberSays({ def, shot, row }: Pick<World, "def" | "shot" | "row">, a: { name: string; part?: string }, floor: number, good = false): { word: YardWord; text: string } {
  const x = def.numbers[a.name], s = shot.get(a.name), v = a.part === undefined ? s : s?.parts?.find((p) => p.key === a.part);
  if (!x) return { word: "early", text: `числа ${a.name} в определении нет` };
  if (v?.value === undefined || v.at === undefined || v.at <= Math.max(floor, row.at)) return { word: "early", text: s?.quiet ? `мера молчит: ${cut(s.quiet)}` : "после сдачи его ещё не снимали" };
  return { word: v.out ? (good ? "no" : "early") : "yes", text: `${shown(v.value)} при цели ${x.goal}` };
}
/** Что сказало другое дело: сделано (и под присмотром тоже), снято; у дубля — слово основного. */
export function caseSays({ ends, open, tree }: Pick<World, "ends" | "open" | "tree">, id: string): { word: YardWord; text: string } {
  const n = mainOf(ends, caseOf(id)!.n), x = ends.get(n), f = open.find((o) => o.c.n === n && o.c.over === null);
  if (f && deedOf(tree, f).good !== null) return { word: "yes", text: "сделано, под присмотром" };
  if (!x || f || x.over === null) return { word: "early", text: x ? "ещё не кончено" : `дела ${id} нет` };
  return x.end === "done" ? { word: "yes", text: "сделано" } : { word: "no", text: `${id} снято` };
}

/** Говорит ли с сессией человек: нового ей тогда не дают. */
export const talking = (w: Pick<World, "tree" | "now">, s: SessionRow, tag: string | null): boolean => withHuman(s, termsOf(goalOf(w.tree, tag)).quiet) > w.now;
/** Постоянная, которой дело можно дать: новой работы на паузе не дают и ей. */
export const ownFree = (w: Pick<World, "sessions" | "tree" | "now">, f: Parameters<typeof ownOf>[1], who: "worker" | "judge"): string | undefined => { const s = ownOf(w, f, who); return s && !talking(w, s, f.c.tag) && !(who === "worker" && paused(goalOf(w.tree, f.c.tag))) ? s.serial : undefined; };
/** Какое открытое дело чинит число: названо своей строкой у него или у дубля, что в него влили, — иначе число завело бы дубль снова. */
export const mendsOf = ({ open, ends }: Pick<World, "open" | "ends">): ReadonlyMap<string, number> => {
  const live = new Set(open.map((f) => f.c.n)), dups = [...ends].flatMap(([n, x]) => { const main = mainOf(ends, n); return x.end === "dup" && live.has(main) ? numbersIn(x.ready).map((k) => [k, main] as const) : []; });
  return new Map([...dups, ...open.flatMap((f) => numbersIn(f.c.ready).map((k) => [k, f.c.n] as const))]);
};
/** Красные числа без своего дела. Дела у них нет, пока не дошла рука: число и есть напоминание. */
function redsOf(w: World): Red[] {
  const cells = Object.entries(w.def.numbers).flatMap(([name, x]) => (x.tag && !x.main && w.tree.of.has(x.tag) ? [{ name, x, tag: x.tag, place: placeOf(w.tree, x), s: w.shot.get(name) }] : []));
  const holds = (place?: string) => new Set(cells.flatMap((c) => (place !== undefined && c.place === place && c.s?.out ? c.tag : []))).size;
  return cells.flatMap(({ name, x, tag, place, s }): Red[] => {
    const red = { number: name, tag, holds: holds(place), ...(place === undefined ? {} : { place }), ...(x.urgent ? { urgent: true } : {}), own: ownFree(w, { c: { tag, place: place ?? null }, tasks: [] }, "worker") };
    // одно и то же у многих: предметы идут от худшего — так их и отдаёт книга; следующее дело — о следующем
    return x.each ? (s?.parts ?? []).filter((q) => q.out && !w.mends.has(`${name}/${q.key}`)).map((q) => ({ ...red, part: q.key })) : s?.out && !w.mends.has(name) ? [red] : [];
  });
}
/** Места, которые сейчас чинят, — и ради чьей цели. */
const mendingOf = (w: World): Map<string, string> => new Map(w.open.flatMap((f) => (f.c.tag !== null && f.c.place && f.c.good === null && f.c.after === null ? [[f.c.place, goalOf(w.tree, f.c.tag).tag] as const] : [])));
/** Чьи цели ждут дела: номер дела → теги тех, у кого оно, хотя бы дублем, стоит строкой «готово». */
export function awaited(w: Pick<World, "open" | "tree" | "ends">): Map<number, string[]> {
  const by = new Map<number, string[]>();
  for (const { c } of w.open) if (c.tag !== null) for (const l of c.ready) { const a = askerOf(l.ask), n = a.kind === "case" ? mainOf(w.ends, caseOf(a.id)!.n) : undefined; if (n !== undefined) by.set(n, [...(by.get(n) ?? []), goalOf(w.tree, c.tag).tag]); }
  return by;
}
/** Делают ли дело сейчас: работница на ногах — или задачу ей только что дали, и её откроют или поднимут: картина узнаёт об этом с опозданием — и не ждёт названного часа. Уложенная за тишину ждёт ответа
 *  на своё поручение, остановленная человеком — ведущую. */
export const atWork = (w: Pick<World, "tree" | "now"> & { sessions: SessionRow[] }, f: Full): boolean => isWork(opened(f)) && atTask(w, f);
/** То же о любой открытой задаче сессии: работе, поручении, приёмке. */
const atTask = ({ tree, sessions, now }: Parameters<typeof atWork>[0], f: Full): boolean => { const t = opened(f), s = bySerial(sessions, t?.who); return !!t && t.kind !== "ask" && !away(t, termsOf(goalOf(tree, f.c.tag), f.c.pace)) && (!s || isUp(s.state) || (!held(s) && now - (t.sent ?? now) < FLIGHT_MS)); };
/** У кого дело, поручение или приёмка сейчас в руках, кроме самого дела but: второго им не дают. Ожидание себе рук не держит. */
export const handsOf = (w: Pick<World, "tree" | "now" | "sessions" | "open">, but?: Full): Set<string> => new Set(w.open.flatMap((f) => { const who = f === but ? undefined : opened(f)?.who; return who && who !== f.c.asker && atTask(w, f) ? who : []; }));
/** Держит ли дело руку из предела: он — пришедшим, названная сессия и своя рука места в нём не занимают. */
export const inHand = (w: Parameters<typeof atWork>[0], f: Full): boolean => !f.c.who && atWork(w, f) && ownOf(w, f, "worker")?.serial !== opened(f)!.who;
/** Дела, которым нужна рука, красные числа и порядок, в котором до них дойдут; now — те, кому рука нашлась сейчас. */
export function queueOf(w: World): { order: Slot[]; now: Slot[] } {
  const at = (f: Full) => goalOf(w.tree, f.c.tag).tag, deeds = w.open.filter((f) => f.c.tag !== null), busy = new Map<string, number>(), waited = awaited(w);
  const wants = deeds.flatMap((f): Want[] => {
    if (inHand(w, f)) busy.set(at(f), (busy.get(at(f)) ?? 0) + 1);
    const { move } = next(deedOf(w.tree, f), w.now), who = f.c.who ?? doerOf(w, f), own = ownFree(w, f, "worker"), last = lastWork(f);
    return move.do === "give" ? [{ n: f.c.n, tag: at(f), since: f.c.since, ...(who ? { who } : { own }), ...(f.c.who || (who && who === own) ? { free: true } : {}), ...(who && last?.who === who && last.end === "lost" && last.over === f.c.decided ? { on: true } : {}), ...(f.c.urgent ? { urgent: true } : {}), ...(f.c.human ? { human: true } : {}), ...(move.line || f.c.bid !== null ? { again: true } : {}), ...(waited.has(f.c.n) ? { for: waited.get(f.c.n)! } : {}) }] : [];
  });
  const r = pick(w.tree, taken(w), busy, mendingOf(w), wants, redsOf(w), handsOf(w), (g) => loadOf(w, g) !== undefined);
  return { order: r.queue, now: r.now };
}

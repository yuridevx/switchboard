// Мир Верфи на один вопрос: цели, числа, открытые дела, сессии и номер правки, при котором всё это прочитано. Из него и проход, и чтение выводят одно и то же: взята ли
// цель, что красное и кому следующая рука. Записей и сети дальше этого файла у решений нет.
import { askerOf, bySerial, caseOf, isUp, type ReadyLine, type SessionRow, YARD, type YardEnd, type YardWord } from "@sb/protocol";
import type { Op } from "../../records.ts";
import { type Shot, shots } from "../work/contract.ts";
import { caseIn, cut, deedOf, FLIGHT_MS, type Full, fullOf, goalOf, held, OPEN, ours, READ, type Say, type Seated, withMain, type Yard } from "./base.ts";
import { away, isWork, next, opened } from "./flow.ts";
import { pick, type Red, type Slot, type Want } from "./pick.ts";
import { type Goal, numbersIn, placeOf, termsOf } from "./tree.ts";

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
  now: number; rev: number; calm: number; sessions: SessionRow[]; above: ReadonlySet<string>; shot: ReadonlyMap<string, Shot>; open: Full[]; unsaid: Full["c"][]; says: Say[]; ends: Ends;
  told: { who: string; key: string; first: number; at: number }[]; calls: ReadonlyMap<string, number>; lead: (g: Goal) => Seated | undefined;
};
export async function worldOf(y: Yard, now: number): Promise<World> {
  // сессии и снимки — раньше записей: решение держится на номере правки, а он читается вместе с делами
  const [all, shot] = await Promise.all([y.everyone(), shots(y.env, y.fleet, y.project)]), sessions = all.filter((s) => ours(y, s));
  const [rev, def, told, calls, says, unsaid, ends, ...rows] = await y.d.batch([
    ["SELECT n FROM rev"], ["SELECT calm FROM def"], ["SELECT * FROM told"], ["SELECT * FROM calls"], ["SELECT s.*, c.tag IS NULL AND c.over IS NOT NULL AS back FROM says s LEFT JOIN cases c ON c.n = s.n ORDER BY s.id"], ["SELECT * FROM cases WHERE over IS NOT NULL AND answer IS NOT NULL"],
    ENDS(y.project), ...READ(OPEN),
  ]) as unknown as [{ n: number }[], { calm: number }[], World["told"], { id: string; at: number }[], Say[], Parameters<typeof caseIn>[0][], StoredEnd[], ...Parameters<typeof fullOf>];
  return { ...y, now, rev: rev[0]!.n, calm: def[0]!.calm, sessions, above: new Set(all.flatMap((s) => s.spec.under ?? [])), shot, open: fullOf(...rows), says, unsaid: unsaid.map(caseIn), ends: endsIn(ends), told, calls: new Map(calls.map((x) => [x.id, x.at])), lead: await y.leads(sessions) };
}
export const shown = (v: number): string => String(Number(v.toPrecision(6)));
/** Взята ли цель: её главное число в цели. Числа нет или оно не снято — не взята. */
export const taken = (w: Pick<World, "shot">) => (g: Goal): boolean => !!g.main && w.shot.get(g.main)?.out === false;
/** Работница, которую Верфь уже ставила на это дело, и она на месте. Названная сессия — не она, хотя бы и работница другого дела. */
export const doerOf = (w: Pick<World, "sessions">, f: Pick<Full, "tasks">): string | null => f.tasks.findLast((t) => isWork(t) && t.by === YARD && bySerial(w.sessions, t.who)?.by === YARD)?.who ?? null;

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

/** Какое открытое дело чинит число: названо своей строкой у него или у дубля, что в него влили, — иначе число завело бы дубль снова. */
export const mendsOf = ({ open, ends }: Pick<World, "open" | "ends">): ReadonlyMap<string, number> => {
  const live = new Set(open.map((f) => f.c.n)), dups = [...ends].flatMap(([n, x]) => { const main = mainOf(ends, n); return x.end === "dup" && live.has(main) ? numbersIn(x.ready).map((k) => [k, main] as const) : []; });
  return new Map([...dups, ...open.flatMap((f) => numbersIn(f.c.ready).map((k) => [k, f.c.n] as const))]);
};
/** Красные числа без своего дела. Дела у них нет, пока не дошла рука: число и есть напоминание. */
function redsOf(w: World): Red[] {
  const own = mendsOf(w);
  const cells = Object.entries(w.def.numbers).flatMap(([name, x]) => (x.tag && !x.main && w.tree.of.has(x.tag) ? [{ name, x, tag: x.tag, place: placeOf(w.tree, x), s: w.shot.get(name) }] : []));
  const holds = (place?: string) => new Set(cells.flatMap((c) => (place !== undefined && c.place === place && c.s?.out ? c.tag : []))).size;
  return cells.flatMap(({ name, x, tag, place, s }): Red[] => {
    const red = { number: name, tag, holds: holds(place), ...(place === undefined ? {} : { place }), ...(x.urgent ? { urgent: true } : {}) };
    // одно и то же у многих: предметы идут от худшего — так их и отдаёт книга; следующее дело — о следующем
    return x.each ? (s?.parts ?? []).filter((q) => q.out && !own.has(`${name}/${q.key}`)).map((q) => ({ ...red, part: q.key })) : s?.out && !own.has(name) ? [red] : [];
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
export const atWork = ({ tree, sessions, now }: Pick<World, "tree" | "now"> & { sessions: SessionRow[] }, f: Full): boolean => { const t = opened(f), s = bySerial(sessions, t?.who); return isWork(t) && !away(t!, termsOf(goalOf(tree, f.c.tag), f.c.pace)) && (!s || isUp(s.state) || (!held(s) && now - (t!.sent ?? now) < FLIGHT_MS)); };
/** Держит ли дело руку из предела: названная сессия её не занимает. */
export const inHand = (w: Parameters<typeof atWork>[0], f: Full): boolean => !f.c.who && atWork(w, f);
/** Дела, которым нужна рука, красные числа и порядок, в котором до них дойдут; now — те, кому рука нашлась сейчас. */
export function queueOf(w: World): { order: Slot[]; now: Slot[] } {
  const at = (f: Full) => goalOf(w.tree, f.c.tag).tag, deeds = w.open.filter((f) => f.c.tag !== null), busy = new Map<string, number>(), waited = awaited(w);
  const wants = deeds.flatMap((f): Want[] => {
    if (inHand(w, f)) busy.set(at(f), (busy.get(at(f)) ?? 0) + 1);
    const { move } = f.c.who ? { move: undefined } : next(deedOf(w.tree, f), w.now);
    return move?.do === "give" ? [{ n: f.c.n, tag: at(f), since: f.c.since, ...(f.c.urgent ? { urgent: true } : {}), ...(f.c.human ? { human: true } : {}), ...(move.line || f.c.bid !== null ? { again: true } : {}), ...(waited.has(f.c.n) ? { for: waited.get(f.c.n)! } : {}) }] : [];
  });
  const r = pick(w.tree, taken(w), busy, mendingOf(w), wants, redsOf(w));
  return { order: r.queue, now: r.now };
}

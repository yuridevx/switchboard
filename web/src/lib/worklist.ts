// «Работа»: что стоит в списке проекта и в каком порядке. Сверху — закреплённые, под ними то, что зовёт или идёт, вместе с головами своих веток;
// ниже складки: «Держат тикет» и «Свободны» — папками по словам позывного. Чистые правила: экран только рисует готовое.
import { forHuman, type SessionRow, type Space, spacesOf, standsNow, works, type WsBoard, type WsRow } from "@sb/protocol";
import { groupOf, phaseOf, type Picture } from "../store/fleet.ts";
import { heldBy, parentOf, treeOf, type TreeRow } from "./work.ts";

/** Тикеты в руках у сессии: stuck — стоят, holds — остальные. Стоит ли тикет, решают службы. Доска человека в работу не входит. */
export type Hands = { stuck: WsRow[]; holds: WsRow[] };
export function handsOf(boards: WsBoard[], sessions: Record<string, SessionRow>): Map<string, Hands> {
  const out = new Map<string, Hands>();
  for (const t of boards.flatMap((b) => b.tickets.filter((t) => !forHuman(b, t)))) {
    if (!t.holder) continue;
    const mine = out.get(t.holder) ?? { stuck: [], holds: [] };
    mine[standsNow(t, sessions[t.holder]) === undefined ? "holds" : "stuck"].push(t);
    out.set(t.holder, mine);
  }
  return out;
}

/** Чем сессия стоит в списке, на карте и в счёте — в порядке внимания: ждёт вас, закончила непрочитанным, встала, работает, отдыхает до своего часа; ниже — держит тикет и свободна. */
export const CELLS = ["ask", "new", "stuck", "run", "rest", "holds", "free"] as const;
export type Cell = (typeof CELLS)[number];
export function cellOf(s: SessionRow, me: string, hands?: Hands): Cell {
  if (groupOf(s, me) === "wait") return "ask";
  // ждёт ответа или лимита дольше предела — в ходу, но служба зовёт её тикет стоящим
  if (works(s) && !hands?.stuck.length) return "run";
  if (s.unread?.includes(me)) return "new";
  // отдых стоящего тикета не оправдывает: о нём службы уже сказали
  return hands?.stuck.length ? "stuck" : phaseOf(s) === "rest" ? "rest" : hands?.holds.length ? "holds" : "free";
}
const folded = (c: Cell) => c === "holds" || c === "free";

/* ===== Место строки ===== */

/** Вид сессии в миг, когда её открыли: по нему она стоит, пока место держится. */
export type Pose = { s: SessionRow; hands?: Hands };
const ids = (h?: Hands) => [h?.stuck, h?.holds].map((x) => x?.map((t) => t.id).join() ?? "").join("|");
/** Случилось ли что-то с самой сессией: новый ход или его конец, вопрос, отдых, другой тикет, тикет встал. Прочтение — не в счёт. */
const happened = (was: Pose, now: Pose) => was.s.state !== now.s.state || was.s.last !== now.s.last || was.s.ask?.id !== now.s.ask?.id || was.s.background !== now.s.background || was.s.rest?.until !== now.s.rest?.until || ids(was.hands) !== ids(now.hands);

/** Строку двигает то, что случилось с сессией, а не то, что вы её открыли. Открытая сейчас стоит на месте в любом случае; после ухода с неё — пока с
 *  ней ничего не случилось. Открытая из складки после ухода возвращается в складку. */
export function holding(poses: Map<string, Pose>, now: (c: string) => Pose | undefined, open: string | undefined, me: string): Map<string, Pose> {
  const held = [...poses].filter(([c, was]) => { const n = now(c); return n && (c === open || (!folded(cellOf(was.s, me, was.hands)) && !happened(was, n))); });
  // никто не ушёл — прежняя карта: списку пересобираться не с чего
  return held.length === poses.size ? poses : new Map(held);
}
/** Картина, в которой сессии с удержанным местом стоят прежними: по ней идёт порядок, рисуются они нынешними. */
export function posed<P extends Pick<Picture, "sessions">>(p: P, held: Map<string, Pose>): P {
  const sessions = { ...p.sessions };
  for (const [c, { s: { state, ask, unread, last, background, rest } }] of held) sessions[c] = { ...sessions[c], state, ask, unread, last, background, rest };
  return { ...p, sessions };
}

/* ===== Раскладка ===== */

/** Заголовок складки или папки. self — свёрнута, пока человек не раскроет; prefix — у папки: начало имён её сессий. */
export type Head = { id: string; word: string; prefix?: string; self: boolean; shut: boolean; held: SessionRow[] };
/** Кусок списка: заголовок, если он есть, и строки под ним; level — ступень вложения. */
export type Sec = { level: number; head?: Head; rows: TreeRow[] };
export type Layout = { /** общее начало позывных: в строках его не пишут */ start: string; /** никто не занят и не зовёт: счёт и карта ничего не добавят */ quiet: boolean; secs: Sec[] };

/** Свёрнутое и раскрытое человеком — одним списком: «id» — свернул, «+id» — раскрыл то, что само свёрнуто. */
export const isShut = (closed: string[], id: string, self = false): boolean => closed.includes(id) || (self && !closed.includes("+" + id));
export function toggled(closed: string[], id: string, self = false): string[] {
  const rest = closed.filter((x) => x !== id && x !== "+" + id);
  return isShut(closed, id, self) === self ? [...rest, self ? "+" + id : id] : rest;
}

type O = { id: string; cell: (s: SessionRow) => Cell; pins: string[]; closed: string[]; open?: string; /** дочерние под родителем */ nested: boolean; /** папки по словам позывного */ spaced: boolean };
/** Раскладка одной группы списка. rows — её сессии в порядке человека; внутри одного рода он и остаётся. В ответе только видимое: под свёрнутым — ничего.
 *  Открытая сессия видна всегда: под какой бы складкой или папкой она ни лежала, раскладка поднимает её на вид. */
export function layoutOf(rows: SessionRow[], o: O): Layout {
  const got = laid(rows, o), here = rows.find((s) => s.callsign === o.open);
  return !here || got.secs.some((x) => x.rows.some((r) => r.s === here || r.folded?.includes(here))) ? got : laid(rows, o, here);
}
function laid(rows: SessionRow[], o: O, here?: SessionRow): Layout {
  const tree = (list: SessionRow[]) => treeOf(list, o.nested, o.closed);
  const secs: Sec[] = [], pinned = rows.filter((s) => o.pins.includes(s.callsign)), rest = rows.filter((s) => !pinned.includes(s));
  const start = o.spaced ? spacesOf(blocks(tree(rest)), (b) => b[0].s.callsign).head : "";
  const live = rest.filter((s) => !folded(o.cell(s))), waiting = rest.filter((s) => o.cell(s) === "holds");
  const quiet = !live.length && !pinned.length && !waiting.length;
  /** Складка или папка: заголовок встаёт в список; ответ — раскрыта ли она. */
  const under = (level: number, id: string, word: string, held: SessionRow[], prefix?: string): boolean => {
    const self = !quiet, shut = isShut(o.closed, `${o.id}/${id}`, self);
    secs.push({ level, head: { id: `${o.id}/${id}`, word, prefix, self, shut, held }, rows: [] });
    return !shut;
  };
  // на виду: живые с головами своих веток и поднятая открытая
  const seen = new Set<SessionRow>(), by = new Map(rest.map((s) => [s.callsign, s]));
  for (const one of here ? [...live, here] : live) for (let s: SessionRow | undefined = one; s && !seen.has(s); s = o.nested ? by.get(parentOf(s) ?? "") : undefined) seen.add(s);
  if (pinned.length) secs.push({ level: -1, rows: tree(pinned) });
  // ветка стоит по самой важной из своих сессий; род — отдельным куском: перенос строки мышью действует внутри него
  const branches = blocks(tree(rest.filter((s) => seen.has(s)))).map((b) => ({ b, at: Math.min(...b.flatMap((r) => [r.s, ...(r.folded ?? [])]).map((s) => CELLS.indexOf(o.cell(s)))) }));
  CELLS.forEach((_, at) => { const same = branches.filter((x) => x.at === at).flatMap((x) => x.b); if (same.length) secs.push({ level: -1, rows: same }); });
  const wait = waiting.filter((s) => !seen.has(s)), free = rest.filter((s) => !seen.has(s) && o.cell(s) === "free");
  if (wait.length && under(0, "~waits", "Держат тикет", wait)) secs.push({ level: 0, rows: tree(wait) });
  if (!free.length || (!quiet && !under(0, "~free", "Свободны", free))) return { start, quiet, secs };
  const base = quiet ? -1 : 0, list = blocks(tree(free)), free0 = o.spaced ? spacesOf(list, (b) => b[0].s.callsign) : { head: "", spaces: [], rest: list };
  // слово, общее одним свободным, а не всему проекту, — их папка, а не начало, которое пропускают
  const cut = free0.head.length > start.length ? { spaces: [{ space: free0.head.slice(start.length, -1), prefix: free0.head.slice(0, -1), spaces: free0.spaces, items: free0.rest }], rest: [] } : free0;
  const all = (sp: Space<TreeRow[]>): TreeRow[] => [...sp.spaces.flatMap(all), ...sp.items.flat()];
  // как в папке файлов: сначала подпапки, потом свои строки
  const walk = (sp: Space<TreeRow[]>, level: number): void => {
    if (!under(level, sp.prefix, sp.space, heldBy(rows, all(sp)), sp.prefix)) return;
    sp.spaces.forEach((x) => walk(x, level + 1));
    if (sp.items.length) secs.push({ level, rows: sp.items.flat() });
  };
  cut.spaces.forEach((sp) => walk(sp, base + 1));
  if (cut.rest.length) secs.push({ level: base, rows: cut.rest.flat() });
  return { start, quiet, secs };
}
/** Куда встаёт строка, брошенная внутри своего проекта: перед чьей строкой порядка, null — в конец. Папку даёт позывной, место на виду — состояние:
 *  в чужом куске строка не встанет — undefined. Бросок сразу под последней строкой своего куска — его конец, хотя следующая строка уже чужая. */
export function within(secs: Sec[], order: string[], id: string, before: string | null): string | null | undefined {
  const mine = secs.map((x) => x.rows.map((r) => r.s.callsign)).find((c) => c.includes(id)) ?? [], shown = secs.flatMap((x) => x.rows.map((r) => r.s.callsign));
  if (before !== null && mine.includes(before)) return before;
  // своих, кроме неё самой, в куске нет — вставать некуда
  if (mine.length < 2 || !mine.includes((before === null ? shown : shown.slice(0, shown.indexOf(before))).at(-1) ?? "")) return undefined;
  const rest = order.filter((c) => c !== id);
  return rest[Math.max(...mine.map((c) => rest.indexOf(c))) + 1] ?? null;
}
/** Ветки: корень и строки под ним. */
function blocks(rows: TreeRow[]): TreeRow[][] {
  const out: TreeRow[][] = [];
  for (const r of rows) if (r.depth) out.at(-1)!.push(r); else out.push([r]);
  return out;
}

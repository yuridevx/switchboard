// «Работа»: что стоит в списке проекта и в каком порядке. Сверху — закреплённые, под ними папки по словам позывного, под папками — остальные строки.
// Место даёт имя и свой порядок человека, а не занятость: чем сессия занята, говорят знаки на её строке. Чистые правила: экран только рисует готовое.
import { forHuman, type SessionRow, spaceItems, type Space, spacesOf, standsNow, works, type WsBoard, type WsRow } from "@sb/protocol";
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

/** Чем сессия стоит на карте и в счёте — в порядке внимания: ждёт вас, закончила непрочитанным, встала, работает, отдыхает до своего часа; ниже — держит тикет и свободна. */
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

/* ===== Раскладка ===== */

/** Заголовок папки: слово, начало имён её сессий и сами сессии со всеми вложенными. */
export type Head = { id: string; word: string; prefix: string; shut: boolean; held: SessionRow[] };
/** Кусок списка: заголовок, если он есть, и строки под ним; level — ступень вложения, −1 — сам проект. */
export type Sec = { level: number; head?: Head; rows: TreeRow[] };
export type Layout = { /** общее начало позывных: в строках его не пишут */ start: string; secs: Sec[] };

/** Свёрнутое и раскрытое человеком — одним списком: «id» — свернул, «+id» — раскрыл то, что само свёрнуто. Папка сама свёрнута, проект — нет. */
export const isShut = (closed: string[], id: string, self = false): boolean => closed.includes(id) || (self && !closed.includes("+" + id));
export function toggled(closed: string[], id: string, self = false): string[] {
  const rest = closed.filter((x) => x !== id && x !== "+" + id);
  return isShut(closed, id, self) === self ? [...rest, self ? "+" + id : id] : rest;
}

type O = { id: string; picture: Picture; pins: string[]; closed: string[]; open?: string; /** дочерние под родителем */ nested: boolean };
/** Раскладка проекта. rows — его сессии в порядке человека. В ответе только видимое: под свёрнутым — ничего, кроме открытой сейчас сессии. */
export function layoutOf(rows: SessionRow[], o: O): Layout {
  const tree = (list: SessionRow[]) => treeOf(o.picture, list, o.nested, o.closed);
  const secs: Sec[] = [], pinned = new Set(rows.filter((s) => o.pins.includes(s.callsign)));
  // закреплённая стоит со всей своей веткой: обход множества видит и тех, кого добавили по пути
  if (o.nested) for (const s of pinned) for (const k of rows) if (parentOf(k) === s.callsign) pinned.add(k);
  if (pinned.size) secs.push({ level: -1, rows: tree(rows.filter((s) => pinned.has(s))) });
  const { head: start, spaces, rest } = spacesOf(blocks(tree(rows.filter((s) => !pinned.has(s)))), (b) => b[0].s.callsign);
  // как в папке файлов: сначала подпапки, потом свои строки
  const walk = (sp: Space<TreeRow[]>, level: number): void => {
    const id = `${o.id}/${sp.prefix}`, shut = isShut(o.closed, id, true), held = heldBy(rows, spaceItems(sp).flat()), here = shut && held.find((s) => s.callsign === o.open);
    secs.push({ level, head: { id, word: sp.space, prefix: sp.prefix, shut, held }, rows: here ? [{ s: here, depth: 0 }] : [] });
    if (shut) return;
    sp.spaces.forEach((x) => walk(x, level + 1));
    if (sp.items.length) secs.push({ level, rows: sp.items.flat() });
  };
  spaces.forEach((sp) => walk(sp, 0));
  if (rest.length) secs.push({ level: -1, rows: rest.flat() });
  return { start, secs };
}
/** Куда встаёт строка, брошенная внутри своего проекта: перед чьей строкой порядка, null — в конец. Папку даёт позывной: в чужом куске строка
 *  не встанет — undefined. Бросок сразу под последней строкой своего куска — его конец, хотя следующая строка уже чужая. */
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

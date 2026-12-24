// «Работа»: что видно из дерева проекта и какие тикеты держит сессия. Место в дереве — правило договора (place.ts); чистые правила, экран только
// рисует готовое.
import { create } from "zustand";
import { type Branch, forHuman, type SessionRow, standsNow, type WsBoard, type WsRow } from "@sb/protocol";

/** Список «Работы», каким его оставили: ушли в другой раздел и вернулись — он тот же. q — поиск, past — человек вывел его за фильтр, top — прокрутка,
 *  held — строка открытой сессии, к которой список уже подъехал. */
export const useList = create<{ q: string; past: boolean; top: number; held?: string }>(() => ({ q: "", past: false, top: 0 }));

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

/** Свёрнутое и раскрытое человеком — одним списком: «id» — свернул, «+id» — раскрыл то, что само свёрнуто. Ветка сессии сама свёрнута, проект — нет. */
export const isShut = (closed: string[], id: string, self = false): boolean => closed.includes(id) || (self && !closed.includes("+" + id));
export function toggled(closed: string[], id: string, self = false): string[] {
  const rest = closed.filter((x) => x !== id && x !== "+" + id);
  return isShut(closed, id, self) === self ? [...rest, self ? "+" + id : id] : rest;
}
/** Каким номером ветка сессии стоит в списке свёрнутого: постоянным — позывной при переезде меняется. */
export const branchId = (s: SessionRow): string => s.serial ?? s.callsign;
/** Свёрнута ли ветка: пустую сворачивать не из чего. */
export const folded = (closed: string[], n: Branch<SessionRow>): boolean => n.kids.length > 0 && isShut(closed, branchId(n.s), true);
/** Видимые строки сверху вниз: под свёрнутой — никого, кроме открытой сейчас сессии. */
export const seenOf = (nodes: Array<Branch<SessionRow>>, closed: string[], open?: string): SessionRow[] =>
  nodes.flatMap((n) => [n.s, ...(folded(closed, n) ? n.all.filter((s) => s.callsign === open) : seenOf(n.kids, closed, open))]);

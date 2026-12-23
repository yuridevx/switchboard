// «Работа»: чем сессия стоит на карте и в счёте и какие тикеты держит. Чистые правила.
import { forHuman, type SessionRow, standsNow, works, type WsBoard, type WsRow } from "@sb/protocol";
import { groupOf, phaseOf } from "../store/fleet.ts";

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

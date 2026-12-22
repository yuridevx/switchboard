// Мастерская проекта для человека: что держит остальных, что стоит, кто чего ждёт. Всё считается из ссылок тикетов в момент чтения.
import { bookGet, boardGet, type BookNumber, HUMAN, numberLink, type OutputOf, pileOf, prOf, workshopGet, type WsBoard, type WsRow } from "@sb/protocol";
import { useMemo } from "react";
import { useRead } from "./api.ts";
import type { Room } from "./fleet.ts";

export type Ticket = WsRow & { boardTitle: string };
/** Чего ждут: слова и тикет, если ждут тикета. */
export type Target = { key: string; word: string; ticket?: Ticket };
export type Jam = { on: Target; /** ждут прямо */ first: Ticket[]; /** ждут через них */ then: Ticket[] };

export const ticketsOf = (boards: WsBoard[]): Map<string, Ticket> => new Map(boards.flatMap((b) => b.tickets.map((t) => [t.id, { ...t, boardTitle: b.title }] as const)));

/** Кто ждёт этого — прямо. */
export function waitingFor(tickets: Map<string, Ticket>, key: string): Ticket[] {
  return [...tickets.values()].filter((t) => t.waits?.includes(key));
}

/** Узкие места: чего ждут двое и больше, прямо или по цепочке. Конец цепочки, а не её звено: тикет, который сам кого-то ждёт, местом не
 *  считается — держит тот, кого ждёт он. Сверху тот, за кем стоит больше. */
export function jamsOf(tickets: Map<string, Ticket>, word: (key: string) => string): Jam[] {
  const keys = new Set([...tickets.values()].flatMap((t) => t.waits ?? []));
  return [...keys].filter((k) => !tickets.get(k)?.waits?.length).map((key): Jam => {
    const first = waitingFor(tickets, key), seen = new Set(first.map((t) => t.id)), then: Ticket[] = [];
    for (let line = first; line.length; ) {
      line = line.flatMap((t) => waitingFor(tickets, t.id)).filter((t) => t.id !== key && !seen.has(t.id) && seen.add(t.id));
      then.push(...line);
    }
    return { on: { key, word: word(key), ticket: tickets.get(key) }, first, then };
  }).filter((j) => j.first.length + j.then.length > 1).sort((a, b) => b.first.length + b.then.length - a.first.length - a.then.length);
}

/** Как идёт тикет: можно брать · движется · стоит (взят, ничего не ждёт, держатель не работает) · ждёт. */
export type Pace = "ready" | "moves" | "stuck" | "waits";
export function paceOf(t: WsRow, busy: (callsign: string) => boolean): Pace {
  const pile = pileOf(t);
  return pile === "ready" ? "ready" : pile === "wait" ? "waits" : busy(t.holder!) ? "moves" : "stuck";
}

type Def = OutputOf<typeof workshopGet>;
export type Shop = {
  boards: WsBoard[]; tickets: Map<string, Ticket>; numbers: BookNumber[]; def?: Def["def"]; paused: boolean; error?: string;
  word(key: string): string; pace(t: WsRow): Pace;
};

export function useShop(room: Room): Shop {
  const ask = room.workshop ? { project: room.id } : null;
  const got = useRead(boardGet, ask), book = useRead(bookGet, ask).data, def = useRead(workshopGet, ask).data;
  return useMemo(() => {
    const boards = got.data?.boards ?? [], tickets = ticketsOf(boards), numbers = book?.numbers ?? [];
    // отвечающий на вопрос человека тоже занят делом: тикет его ждёт ответа, а не стоит
    const busy = new Set(room.sessions.filter((x) => x.lamp === "busy" || x.lamp === "ask").map((x) => x.s.callsign));
    const word = (key: string): string => {
      const pr = prOf(key);
      return tickets.get(key)?.title ?? (pr ? `запрос ${pr.split("#")[1]}` : key.startsWith("number:") ? `число: ${numbers.find((n) => numberLink(n.name) === key)?.title ?? key.slice(7)}`
        : key.startsWith("check:") ? def?.def.checks[key.slice(6)]?.title ?? "проверка" : key.startsWith("wait:") ? key.slice(5).replaceAll("-", " ") : key);
    };
    return { boards, tickets, numbers, def: def?.def, paused: !!def?.paused, error: got.error, word, pace: (t) => paceOf(t, (c) => busy.has(c)) };
  }, [got.data, got.error, book, def, room]);
}

/** Тикеты сессии по их ходу. Доска человека в работу не входит. */
export function heldBy(shop: Shop): Map<string, { stuck: Ticket[]; waits: Ticket[] }> {
  const human = new Set(shop.boards.filter((b) => b.owner === HUMAN).map((b) => b.name)), out = new Map<string, { stuck: Ticket[]; waits: Ticket[] }>();
  for (const t of shop.tickets.values()) {
    const pace = shop.pace(t);
    if (!t.holder || human.has(t.board) || (pace !== "stuck" && pace !== "waits")) continue;
    const mine = out.get(t.holder) ?? { stuck: [], waits: [] };
    mine[pace].push(t);
    out.set(t.holder, mine);
  }
  return out;
}

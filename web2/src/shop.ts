// Мастерская проекта для человека: что держит остальных, что стоит, кто чего ждёт. Чем держится цепочка и с какого часа тикет стоит, считают службы.
import { bookGet, boardGet, type BookNumber, forHuman, numberLink, type OutputOf, pileOf, prOf, standsNow, workshopGet, type WorkshopDef, type WsBoard, type WsPile, type WsRow } from "@sb/protocol";
import { useMemo } from "react";
import { useRead } from "./api.ts";
import type { Room } from "./fleet.ts";
import { day } from "./ui.tsx";

export type Ticket = WsRow & { boardTitle: string };
/** Чем тикет помечен: стоит — либо его стопка. */
export type Pace = WsPile | "stuck";
/** Держит остальных: тикет, на котором кончаются цепочки ожиданий, и те, кто за ним. Корень и счёт считают службы. */
export type Jam = { on: Ticket; behind: Ticket[] };

export const ticketsOf = (boards: WsBoard[]): Map<string, Ticket> => new Map(boards.flatMap((b) => b.tickets.map((t) => [t.id, { ...t, boardTitle: b.title }] as const)));

/** Узкие места — корни, за которыми стоят двое и больше; сверху тот, за кем стоит больше. */
export const jamsOf = (tickets: Map<string, Ticket>): Jam[] =>
  [...tickets.values()].filter((t) => !t.root && (t.behind ?? 0) > 1).sort((a, b) => b.behind! - a.behind!).map((on) => ({ on, behind: [...tickets.values()].filter((t) => t.root === on.id) }));

type Def = OutputOf<typeof workshopGet> & { def: WorkshopDef };
export type Shop = {
  boards: WsBoard[]; tickets: Map<string, Ticket>; numbers: BookNumber[]; def?: Def["def"]; paused: boolean; error?: string;
  word(key: string): string; /** чего ждёт тикет: корень цепочки, иначе первая ссылка, а без неё — срок */ wait(t: WsRow): string; pace(t: WsRow): Pace;
};

export function useShop(room: Room): Shop {
  const ask = room.workshop ? { project: room.id } : null;
  const got = useRead(boardGet, ask), book = useRead(bookGet, ask).data, def = useRead(workshopGet, ask && { ...ask, full: true }).data as Def | undefined;
  return useMemo(() => {
    const boards = got.data?.boards ?? [], tickets = ticketsOf(boards), numbers = book?.numbers ?? [];
    const rows = new Map(room.sessions.map((x) => [x.s.callsign, x.s]));
    const word = (wait: string): string => {
      const key = wait.split(" — ")[0]; // за ссылкой — ответ проверки или числа
      const pr = prOf(key);
      return tickets.get(key)?.title ?? (pr ? `запрос ${pr.split("#")[1]}` : key.startsWith("number:") ? `число: ${numbers.find((n) => numberLink(n.name) === key)?.title ?? key.slice(7)}`
        : key.startsWith("check:") ? def?.def.checks[key.slice(6)]?.title ?? "проверка" : key);
    };
    const wait = (t: WsRow) => (t.root ?? t.waits?.length ? word(t.root ?? t.waits![0]) : t.term ? `до ${day(t.term.at)}: ${t.term.or}` : "");
    return { boards, tickets, numbers, def: def?.def, paused: !!def?.paused, error: got.error, word, wait, pace: (t) => (standsNow(t, rows.get(t.holder ?? "")) === undefined ? pileOf(t) : "stuck") };
  }, [got.data, got.error, book, def, room]);
}

/** Тикеты в руках у сессии: стоят и остальные. Доска человека в работу не входит. */
export function heldBy(shop: Shop): Map<string, { stuck: Ticket[]; holds: Ticket[] }> {
  const human = new Set(shop.boards.flatMap((b) => b.tickets.filter((t) => forHuman(b, t)).map((t) => t.id))), out = new Map<string, { stuck: Ticket[]; holds: Ticket[] }>();
  for (const t of shop.tickets.values()) {
    if (!t.holder || human.has(t.id)) continue;
    const mine = out.get(t.holder) ?? { stuck: [], holds: [] };
    mine[shop.pace(t) === "stuck" ? "stuck" : "holds"].push(t);
    out.set(t.holder, mine);
  }
  return out;
}

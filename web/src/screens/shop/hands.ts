// Руки проекта: кто из его сессий в деле, что держит и на какой доске. Своего чтения нет: строки сессий живые, тикеты — из картины досок.
import { crewOf, HUMAN, type SessionRow, type WorkshopDef } from "@sb/protocol";
import { useMemo } from "react";
import { NONE } from "../../common.tsx";
import { AT_WORK, ST_WORD, type St, stIn } from "../../lib/state.tsx";
import { type Picture, useFleet } from "../../store/fleet.ts";
import type { Item, Shop } from "./model.ts";
import { moving } from "./useBrief.ts";

/** Работник: в деле или нет; held — тикеты в руках. */
export type Hand = { s: SessionRow; role?: string; held: Item[]; st: St; live: boolean };
/** Руки проекта из картины флота: пока у своих ничего не сменилось, отдаются прежние, сколько бы кадров о чужих ни пришло. */
export function handsIn(project: string, def: WorkshopDef, s: Shop): (f: Pick<Picture, "sessions" | "machines" | "you">) => Hand[] {
  const held = new Map<string, Item[]>();
  for (const x of s.open) if (x.t.holder) held.set(x.t.holder, [...(held.get(x.t.holder) ?? []), x]);
  let was: Hand[] = [];
  return (f) => {
    const live = moving(f, project, held), now = crewOf(project, def.roles, Object.values(f.sessions), (r) => held.has(r.callsign) || live(r)).flatMap(({ role, s: r }): Hand[] => { if (!r) return []; const st = stIn(f, r); return [{ s: r, role, held: held.get(r.callsign) ?? [], st, live: AT_WORK.has(st) }]; });
    return now.length === was.length && now.every((h, i) => h.s === was[i].s && h.st === was[i].st && h.role === was[i].role) ? was : (was = now);
  };
}
/** Они же — живыми: начался ход — счёт сменился сразу, отдельного чтения нет. */
export const useHands = (project: string, def?: WorkshopDef, s?: Shop): Hand[] => useFleet(useMemo(() => (def && s ? handsIn(project, def, s) : () => NONE), [project, def, s]));
const GROUP: Partial<Record<St, string>> = { done: "свободны", idle: "свободны", off: "без связи", stopped: "остановлены", limit: "ждут лимита", rest: "отдыхают", ask: "ждут вас", failed: "упали", other: "ждут ответа", asleep: "спят" };
/** Кто не в деле — счётом по словам. Свободна та, за кем тикетов нет: у остальных тихих они ждут часа или соседа. */
export function restOf(hands: Hand[]): string { const by = new Map<string, number>(); for (const h of hands) if (!h.live) { const w = GROUP[h.st] === "свободны" && h.held.length ? "ждут" : GROUP[h.st] ?? ST_WORD[h.st]; by.set(w, (by.get(w) ?? 0) + 1); } return [...by].map(([w, n]) => `${w} ${n}`).join(" · "); }

/** На какой доске руки: чей тикет в работе, иначе доска роли; вне ролей и досок — своим делом. */
export const boardOf = (h: Hand, def: WorkshopDef): string | undefined => {
  const own = h.held.find((x) => x.fate === "work") ?? h.held[0], mine = (h.role ? def.roles[h.role]?.boards ?? [] : []).filter((b) => def.boards[b] && def.boards[b].owner !== HUMAN);
  return own?.t.board ?? mine.find((b) => def.boards[b].owner === h.role) ?? mine[0];
};

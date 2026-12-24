// Что с сессией прямо сейчас: одно состояние из её строки картины и связи её машины — одно правило всем страницам. Слова и знаки у страницы свои.
import { lost, type MachineRow } from "./contracts/fleet.ts";
import { asks, type SessionRow, works } from "./contracts/session.ts";
import { machineOf } from "./frame.ts";

/** Что со связью машины сессии: потеряна — до сессии не достать; заказанная без связи спит — сообщение её поднимет. Машины нет в картине — ещё не беда. */
export type MachineLink = "off" | "asleep" | undefined;
export const linkTo = (machines: Record<string, MachineRow>, callsign: string): MachineLink => { const m = machines[machineOf(callsign) ?? ""]; return !m || m.online ? undefined : lost(m) ? "off" : "asleep"; };

/** Состояние сессии — одно, в порядке внимания человека. */
export const STATES = ["ask", "failed", "done", "busy", "back", "pack", "starting", "other", "limit", "rest", "stopping", "asleep", "off", "stopped", "idle"] as const;
export type St = (typeof STATES)[number];
/** me — человек, который смотрит; link — что с её машиной (linkTo). */
export function stateOf(s: SessionRow, me: string, link?: MachineLink): St {
  if (link === "off") return "off";
  if (s.state === "failed" && !s.wait) return "failed";
  if (s.ask) return asks(s, me) ? "ask" : "other";
  if (s.wait) return "limit";
  if (link) return link;
  if (s.state === "starting" || s.state === "stopping") return s.state;
  if (s.compacting) return "pack";
  if (s.state === "busy") return "busy";
  if (works(s)) return "back";
  if (s.unread?.includes(me)) return "done";
  if (s.rest) return "rest";
  return s.state === "stopped" ? "stopped" : "idle";
}

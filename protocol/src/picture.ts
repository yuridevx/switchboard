// Картина флота из кадров соединения page: один разбор кадров roster и roster.delta — для страницы и для обвязки живых проверок.
import { type Frame, machineOf } from "./frame.ts";
import { roster, rosterDelta, type MachineRow } from "./contracts/fleet.ts";
import type { SessionRow } from "./contracts/session.ts";

export type You = { addr: string; person: string; admin: boolean };
/** you — кто смотрит; null — снимок картины ещё не приходил. */
export type Picture = { you: You | null; machines: Record<string, MachineRow>; sessions: Record<string, SessionRow> };
/** Итог шага: картина и, если кадр картины не прошёл свою схему, отказ словом — картина тогда прежняя. */
export type Applied = { picture: Picture; error?: "bad_frame"; why?: string };

export const emptyPicture: Picture = { you: null, machines: {}, sessions: {} };

const refuse = (picture: Picture, f: Frame, issue: { path: PropertyKey[]; message: string } | undefined): Applied =>
  ({ picture, error: "bad_frame", why: `${f.type}: ${issue?.path.join(".") ?? ""} — ${issue?.message ?? ""}` });

/** Чистый шаг: картина + кадр → картина. Кадр картины разбирается по схеме договора: негодный картину не меняет.
 *  Поля, которого в кадре нет, шаг не домысливает: roster без machines или sessions — негодный кадр, а не пустой список. */
export function applyFrame(p: Picture, f: Frame): Applied {
  if (f.type === "roster") {
    const r = roster.payload.safeParse(f);
    if (!r.success) return refuse(p, f, r.error.issues[0]);
    const machines = Object.fromEntries(r.data.machines.map((m) => [m.name, m]));
    const sessions = Object.fromEntries(r.data.sessions.map((s) => [s.callsign, s]));
    return { picture: { you: r.data.you, machines, sessions } };
  }
  if (f.type !== "roster.delta") return { picture: p };
  const r = rosterDelta.payload.safeParse(f);
  if (!r.success) return refuse(p, f, r.error.issues[0]);
  const machines = { ...p.machines }, sessions = { ...p.sessions };
  for (const m of r.data.machines ?? []) machines[m.name] = m;
  // машина убрана — и сессии её с ней: отдельных строк о них платформа не шлёт
  for (const name of r.data.gone ?? []) {
    delete machines[name];
    for (const callsign of Object.keys(sessions)) if (machineOf(callsign) === name) delete sessions[callsign];
  }
  for (const { callsign, row } of r.data.sessions ?? []) {
    if (row === null) delete sessions[callsign];
    else sessions[callsign] = row; // строка идёт целиком и заменяет прежнюю
  }
  return { picture: { ...p, machines, sessions } };
}

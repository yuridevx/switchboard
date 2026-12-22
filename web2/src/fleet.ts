// Картина флота и выборки из неё: чьё внимание нужно, что идёт, что закончено.
import { applyFrame, boardGet, emptyPicture, found, HUMAN, type Link, type LinkState, peopleList, pileOf, type Picture, type Project, type SessionRow, type WsRow } from "@sb/protocol";
import { useMemo, useSyncExternalStore } from "react";
import { api, useRead, useReads } from "./api.ts";

type State = Picture & { link: LinkState; why?: string };
let state: State = { ...emptyPicture, link: "connecting" };
const subs = new Set<() => void>();
const set = (next: Partial<State>) => ((state = { ...state, ...next }), subs.forEach((f) => f()));
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const useFleet = (): State => useSyncExternalStore(subscribe, () => state);
export const useSession = (callsign: string): SessionRow | undefined => useSyncExternalStore(subscribe, () => state.sessions[callsign]);

let link: Link | null = null;
export function openFleet(): void {
  link?.close();
  link = api.transport.open("page", {
    onFrame: (f) => {
      const r = applyFrame(state, f);
      if (r.error) console.error(r.error, r.why);
      else set(r.picture);
    },
    onState: (s, why) => set({ link: s, why }),
  });
}

export const nameOf = (callsign: string) => callsign.split("@")[0]!;
export const machineOf = (callsign: string) => callsign.split("@")[1] ?? "";
export const titleOf = (s: SessionRow) => s.spec.title ?? s.title ?? nameOf(s.callsign);
export const isBusy = (s: SessionRow) => s.state === "busy" || s.state === "starting";

/** Проект сессии: свой, иначе — того, кто дал ей задачу. */
export function projectOf(p: Picture, s: SessionRow, depth = 0): string {
  const up = p.sessions[s.spec.parent ?? s.by];
  return s.spec.project ?? (up && depth < 8 ? projectOf(p, up, depth + 1) : "");
}

/** Чего сессия хочет от человека: ответа, починки, чтения. Это же — цвет её лампы. */
export type Lamp = "ask" | "fail" | "new" | "busy" | "idle" | "off";
export function lampOf(p: Picture, s: SessionRow): Lamp {
  if (s.ask && p.machines[machineOf(s.callsign)]?.online !== false) return "ask";
  if (s.state === "failed") return "fail";
  if (isBusy(s)) return "busy";
  if (p.you && s.unread?.includes(p.you.person)) return "new";
  return s.state === "stopped" || s.state === "stopping" ? "off" : "idle";
}
/** Без человека не двинется: вопрос или сбой. Законченное и непрочитанное (new) — не зов, а итог. */
export const calls = (l: Lamp) => l === "ask" || l === "fail";

/** Проекты, у которых есть хоть одна сессия, — по имени: место проекта на табло не меняется от его занятости. */
export type Room = { id: string; name: string; workshop: boolean; sessions: Array<{ s: SessionRow; lamp: Lamp }> };
export function useRooms(): Room[] {
  const p = useFleet();
  const projects = useRead(peopleList, {}).data?.projects;
  return useMemo(() => {
    const by = new Map<string, Room>();
    const known = new Map<string, Project>((projects ?? []).map((x) => [x.id, x]));
    for (const s of Object.values(p.sessions)) {
      const id = projectOf(p, s), k = known.get(id);
      let room = by.get(id);
      if (!room) by.set(id, (room = { id, name: k?.name ?? (id || "Без проекта"), workshop: k?.system === "workshop", sessions: [] }));
      room.sessions.push({ s, lamp: lampOf(p, s) });
    }
    for (const r of by.values()) r.sessions.sort((a, b) => a.s.callsign.localeCompare(b.s.callsign));
    return [...by.values()].sort((a, b) => Number(!a.id) - Number(!b.id) || a.name.localeCompare(b.name, "ru"));
  }, [p, projects]);
}

/** Тикеты досок «Ждёт вас» всех проектов-мастерских. */
export function useHumanTickets(rooms: Room[]): Array<{ room: Room; t: WsRow }> {
  const shops = rooms.filter((r) => r.workshop);
  const got = useReads(boardGet, shops.map((r) => ({ project: r.id })));
  return shops.flatMap((room, i) => (got[i]?.data?.boards ?? []).filter((b) => b.owner === HUMAN).flatMap((b) => b.tickets.map((t) => ({ room, t }))));
}

/** Вставшая работа проекта: тикет взят, ничего не ждёт, а сессия, что его держит, не работает. Ключ — её позывной. */
export function useStuck(room: Room): Map<string, WsRow[]> {
  const boards = useRead(boardGet, room.workshop ? { project: room.id } : null).data?.boards;
  const idle = new Set(room.sessions.filter((x) => x.lamp !== "busy" && x.lamp !== "ask").map((x) => x.s.callsign)), out = new Map<string, WsRow[]>();
  for (const t of boards?.flatMap((b) => b.tickets) ?? []) if (t.holder && pileOf(t) === "work" && idle.has(t.holder)) out.set(t.holder, [...(out.get(t.holder) ?? []), t]);
  return out;
}

const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`", RU = "йцукенгшщзхъфывапролджэячсмитьбюё";
const swap = (q: string, a: string, b: string) => [...q.toLowerCase()].map((c) => b[a.indexOf(c)] ?? c).join("");
/** Поиск слов в названии и позывном — правилом флота; запрос, набранный в чужой раскладке, находит то же. */
export const finds = (title: string, callsign: string, q: string): boolean => [q, swap(q, EN, RU), swap(q, RU, EN)].some((w) => found({ title, callsign }, w));

// Картина флота и выборки из неё: чьё внимание нужно, что идёт, что закончено.
import { applyFrame, asks, boardGet, emptyPicture, forHuman, found, inTurn, type Link, type LinkState, machineOf, peopleList, personOf, type Picture, type SessionRow, takesMessages, workshopGet, works, type WsRow } from "@sb/protocol";
import { useMemo, useSyncExternalStore } from "react";
import { api, useRead, useReads } from "./api.ts";

/** stale — у флота форма новее, чем знает эта страница: кадр картины не по договору либо её куска сборки на адресе уже нет. */
type State = Picture & { link: LinkState; why?: string; stale?: true };
let state: State = { ...emptyPicture, link: "connecting" };
const subs = new Set<() => void>();
const set = (next: Partial<State>) => ((state = { ...state, ...next }), subs.forEach((f) => f()));
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const useFleet = (): State => useSyncExternalStore(subscribe, () => state);
export const useSession = (callsign: string): SessionRow | undefined => useSyncExternalStore(subscribe, () => state.sessions[callsign]);

// без связи кусок не грузится и у нынешней сборки: тогда говорит строка связи
addEventListener("vite:preloadError", () => state.link === "open" && set({ stale: true }));

let link: Link | null = null;
export function openFleet(): void {
  link?.close();
  link = api.transport.open("page", {
    onFrame: (f) => {
      const r = applyFrame(state, f);
      if (r.error) (console.error(r.error, r.why), set({ stale: true }));
      else set(r.picture);
    },
    onState: (s, why) => set({ link: s, why }),
  });
}

export const nameOf = (callsign: string) => callsign.split("@")[0];
/** Кто просил — коротко: человек — именем из почты, сессия — позывным; сама машина не названа. */
export const byWord = (by: string): string => { const person = personOf(by); return person ? person.slice(1).split("@")[0] : by.startsWith("@") ? "" : by; };
/** До машины сессии достать можно: без связи ей не ответить, её не откатить и не скопировать. */
export const onlineAt = (p: Picture, callsign: string) => p.machines[machineOf(callsign) ?? ""]?.online !== false;
export const titleOf = (s: SessionRow) => s.spec.title ?? s.title ?? nameOf(s.callsign);

/** Чего сессия хочет от человека: ответа, починки, чтения. Это же — цвет её лампы. */
export type Lamp = "ask" | "fail" | "new" | "busy" | "rest" | "idle" | "off";
export function lampOf(p: Picture, s: SessionRow): Lamp {
  const me = p.you?.person ?? "";
  if (asks(s, me) && onlineAt(p, s.callsign)) return "ask";
  if (s.state === "failed") return "fail";
  if (inTurn(s.state)) return "busy";
  if (me && s.unread?.includes(me)) return "new";
  // ход кончен, а фон идёт — работает; отдыхает до своего часа — не свободна
  if (works(s)) return "busy";
  return s.rest ? "rest" : takesMessages(s.state) ? "idle" : "off";
}
/** Без человека не двинется: вопрос или сбой. Законченное и непрочитанное (new) — не зов, а итог. */
export const calls = (l: Lamp) => l === "ask" || l === "fail";

/** Проекты, у которых есть хоть одна сессия, — по имени: место проекта на табло не меняется от его занятости. workshop — определение мастерской
 *  применено, и доски в нём есть; служба отказала — досок у проекта нет. */
export type Room = { id: string; name: string; workshop: boolean; sessions: Array<{ s: SessionRow; lamp: Lamp }> };
export function useRooms(): Room[] {
  const p = useFleet();
  const projects = useRead(peopleList, {}).data?.projects;
  const seats = useMemo(() => Map.groupBy(Object.values(p.sessions), (s) => s.spec.project ?? ""), [p.sessions]);
  // определение лежит в папке проекта: нет папки — нет и мастерской, спрашивать не о чем
  const ids = (projects ?? []).filter((x) => x.repo && seats.has(x.id)).map((x) => x.id).sort(), defs = useReads(workshopGet, ids.map((project) => ({ project })));
  const shops = ids.filter((_, i) => Object.keys(defs[i]?.data?.def.boards ?? {}).length).join(" ");
  return useMemo(() => [...seats].map(([id, list]): Room => ({
    id, name: projects?.find((x) => x.id === id)?.name ?? (id || "Без проекта"), workshop: shops.split(" ").includes(id) && !!id,
    sessions: list.map((s) => ({ s, lamp: lampOf(p, s) })).sort((a, b) => a.s.callsign.localeCompare(b.s.callsign)),
  })).sort((a, b) => Number(!a.id) - Number(!b.id) || a.name.localeCompare(b.name, "ru")), [p, seats, projects, shops]);
}

/** Тикеты досок «Ждёт вас» всех проектов-мастерских. */
export function useHumanTickets(rooms: Room[]): Array<{ room: Room; t: WsRow }> {
  const shops = rooms.filter((r) => r.workshop);
  const got = useReads(boardGet, shops.map((r) => ({ project: r.id })));
  return shops.flatMap((room, i) => (got[i]?.data?.boards ?? []).flatMap((b) => b.tickets.filter((t) => forHuman(b, t)).map((t) => ({ room, t }))));
}

const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`", RU = "йцукенгшщзхъфывапролджэячсмитьбюё";
const swap = (q: string, a: string, b: string) => [...q.toLowerCase()].map((c) => b[a.indexOf(c)] ?? c).join("");
/** Поиск слов в названии и позывном — правилом флота; запрос, набранный в чужой раскладке, находит то же. */
export const finds = (title: string, callsign: string, q: string): boolean => [q, swap(q, EN, RU), swap(q, RU, EN)].some((w) => found({ title, callsign }, w));

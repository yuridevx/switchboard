// Картина флота на странице: один стор из кадров roster и roster.delta. Разбор кадра — общий, из @sb/protocol.
import { asks, applyFrame, emptyPicture, type Frame, type HireOrder, lost, type LinkState, type MachineRow, type Picture, type SessionRow, type SessionState, serials, works, type You } from "@sb/protocol";
import { create } from "zustand";

export { applyFrame, emptyPicture };
export type { Picture, You };

type Store = Picture & { link: LinkState; /** у флота версия новее, чем у этой страницы: её кадры, протокол или куски сборки уже другие */ stale: boolean; apply(f: Frame): void; setLink(s: LinkState): void };

export const useFleet = create<Store>((set, get) => ({
  ...emptyPicture,
  link: "connecting",
  stale: false,
  apply: (f) => {
    const r = applyFrame(get(), f);
    // негодный кадр картины: картина прежняя, отказ — в консоль страницы, человеку — строка «Вышла новая версия»
    if (r.error) (console.error(r.error, r.why), set({ stale: true }));
    else set(r.picture);
  },
  setLink: (link) => set({ link }),
}));

/* ===== Выборки ===== */

export const machineOfCall = (c: string) => c.slice(c.indexOf("@") + 1);
/** До сессии не достать: её машина потеряна. Заказанная без связи спит — сообщение её поднимет. Машины нет в картине — ещё не беда. */
export const outOf = (p: Pick<Picture, "machines">, c: string): boolean => { const m = p.machines[machineOfCall(c)]; return !!m && lost(m); };
export const useOut = (c: string): boolean => useFleet((f) => outOf(f, c));
/** Что с сессией прямо сейчас — порядок один на все экраны: ждёт сброса лимита (упёршейся в него машина тоже ставит отдых), работает — ходом или
 *  фоном, — отдыхает до своего часа. Иначе — её состояние. */
export const phaseOf = (s: SessionRow): "limit" | "works" | "rest" | null => (s.wait ? "limit" : works(s) ? "works" : s.rest ? "rest" : null);
/** Процесс умер, не дождавшись ответа человека: сессия стоит свободной, а ждёт его, как с живым вопросом, — и лампой, и словом. */
export const unanswered = (s: SessionRow): boolean => !!s.ask?.gone;
/** Лампа сессии: идущий фон светит работой, хотя ход и кончен; у отдыхающей своя. */
export const lampOf = (s: SessionRow): SessionState | "rest" => { if (unanswered(s)) return "waiting"; const p = phaseOf(s); return p === "rest" ? p : p === "works" && s.state === "idle" ? "busy" : s.state; };

/** Отдельное место — заказ без имени на одну работу: такое имя ему дала служба. Своя машина с похожим именем — не место: она не заказанная. */
export const isPlace = (m: Pick<MachineRow, "name" | "kind">): boolean => m.kind === "hired" && /^p-[a-z0-9]{4}$/.test(m.name);
/** Почему заказанный компьютер в прошлый раз не встал. У работающего why — почему он не уснул. */
export const notUp = (o?: Pick<HireOrder, "state" | "why">): string | undefined => (o?.state === "asleep" ? o.why : undefined);
/** Что с заказанным компьютером, до которого не достать, — одними словами на всех экранах; на связи — undefined. why — почему не встал: у него, как и
 *  у заказа, прежняя причина молчит, пока просьба ждёт подъёма. slept — на нём есть сессии: такой просыпается, а новый — поднимается. */
export type Power = { state: "asleep" | "rising" | "gone"; word: string; why?: undefined } | { state: "failed"; word: string; why: string };
export const powerOf = (o: Pick<HireOrder, "state" | "why" | "waits"> | undefined, online: boolean, slept: boolean): Power | undefined => {
  if (!o) return undefined;
  if (o.state === "rising" || (o.state === "asleep" && o.waits)) return { state: "rising", word: slept ? "просыпается" : "поднимается" };
  const why = notUp(o);
  if (why) return { state: "failed", word: "не встал", why };
  return o.state === "asleep" ? { state: "asleep", word: "спит" } : online ? undefined : { state: "gone", word: "без связи" };
};
/** Служба машины (Keeper) на связи: её спрашивают и просят, и когда Host упал. Прежняя служба о себе не говорит — тогда по связи машины. */
export const keeperOn = (m: Pick<MachineRow, "online" | "keeper">): boolean => m.keeper ?? m.online;
/** Host упал или не поднят, а служба машины жива: поднять его можно отсюда. Машина для скриптов Host не держит. */
export const hostDown = (m: Pick<MachineRow, "online" | "keeper" | "kind">): boolean => !m.online && keeperOn(m) && holdsSessions(m);
/** Машина держит сессии; машина для скриптов — нет: на ней один Keeper. */
export const holdsSessions = (m: Pick<MachineRow, "kind">): boolean => m.kind !== "scripts";
/** Где сейчас можно открыть или поднять сессию. */
export const openOn = (machines: Record<string, MachineRow>): string[] => Object.values(machines).filter((m) => m.online && holdsSessions(m)).map((m) => m.name);

/** Ждёт ли что-то этого человека: вопрос ему от сессии на машине со связью или законченное, которого он не читал. Лампа на пункте «Работа». */
export function waitsYou(p: Picture): boolean {
  const me = p.you?.person ?? "";
  return Object.values(p.sessions).some((s) => (asks(s, me) && !outOf(p, s.callsign)) || (s.state !== "failed" && s.unread?.includes(me)));
}

/** Открыл сессию сам этот человек — с любого своего устройства. */
export const openedBy = (me: You, s: SessionRow): boolean => s.by === me.addr || s.by.endsWith(me.person);
/** Номер → строка: одна карта на картину. Новый кадр — новый объект sessions; «Мои» спрашивают открывшую о каждой строке, и карта на вопрос
 *  стоила бы на 280 сессиях десятки миллисекунд кадра. */
const numbers = new WeakMap<Picture["sessions"], Map<string, SessionRow>>();
function numbered(sessions: Picture["sessions"]): Map<string, SessionRow> {
  let by = numbers.get(sessions);
  if (!by) numbers.set(sessions, (by = serials(Object.values(sessions))));
  return by;
}
/** Строка сессии, которая открыла эту. Она могла переехать: её находят по номеру, а у открытых до него — по адресу. */
export const openerOf = (p: Pick<Picture, "sessions">, s: SessionRow): SessionRow | undefined => (s.openerSerial ? numbered(p.sessions).get(s.openerSerial) : p.sessions[s.by]);
/** Моя ли сессия: открыл я или сессия, которую открыл я. */
export function isMine(p: Pick<Picture, "sessions" | "you">, s: SessionRow, seen = new Set<string>()): boolean {
  const me = p.you;
  if (!me) return false;
  if (openedBy(me, s)) return true;
  if (seen.has(s.callsign)) return false;
  seen.add(s.callsign);
  const parent = openerOf(p, s);
  return parent ? isMine(p, parent, seen) : false;
}

/** Группа списка: ждёт этого человека — вопрос ему или сбой; работает — ходом или фоном; свободна; стоит. Вопрос другому — ход, который идёт. */
export type Group = "wait" | "run" | "idle" | "down";
export const groupOf = (s: SessionRow, me: string): Group => (s.state === "failed" || asks(s, me) ? "wait" : works(s) ? "run" : s.state === "idle" ? "idle" : "down");
const ORDER: Group[] = ["wait", "run", "idle", "down"];
/** Срочность для человека: вопрос ему, дальше — по группам; внутри — новые первыми. */
export const byUrgency = (me: string) => {
  const rank = (s: SessionRow) => (asks(s, me) ? -1 : ORDER.indexOf(groupOf(s, me)));
  return (a: SessionRow, b: SessionRow) => rank(a) - rank(b) || (b.last ?? b.since) - (a.last ?? a.since);
};

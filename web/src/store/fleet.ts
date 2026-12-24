// Картина флота на странице: один стор из кадров roster и roster.delta. Разбор кадра — общий, из @sb/protocol.
import { applyFrame, emptyPicture, type Frame, type HireOrder, linkTo, type LinkState, type MachineLink, type MachineRow, personOf, type Picture, type SessionRow, serials, type You } from "@sb/protocol";
import { create } from "zustand";

export { applyFrame, emptyPicture, linkTo as linkOf };
export type { Picture, You };

/** Место строки: под кем и какая по счёту. */
type Seat = Pick<SessionRow["spec"], "under" | "at">;
const seatOf = ({ spec }: SessionRow): Seat => ({ under: spec.under, at: spec.at });
/** Места, которые человек назвал, а машина ещё не записала: строка стоит на новом сразу. was — прежнее: кадр с ним ушёл раньше просьбы и строку назад не ставит. */
type Putting = Record<string, { was: Seat; now: Seat }>;
/** Кадр пришёл: у строки прежнее место — она остаётся на названном; другое — машина место записала, дальше оно её. */
function seated({ sessions: before, putting }: Pick<Store, "sessions" | "putting">, after: Picture["sessions"]): Pick<Store, "sessions" | "putting"> {
  const sessions = { ...after }, waits: Putting = {};
  for (const [c, put] of Object.entries(putting)) {
    const row = after[c], at = row && seatOf(row);
    if (at && row !== before[c] && at.under === put.was.under && at.at === put.was.at) sessions[c] = { ...row, spec: { ...row.spec, ...put.now } };
    else if (row !== before[c]) continue;
    waits[c] = put;
  }
  return { sessions, putting: waits };
}

type Store = Picture & { putting: Putting; /** строка встала на место до ответа машины; ответ — вернуть прежнее, если машина отказала */ seat(c: string, now: Seat): () => void; /** открытый разговор прочитан: не прочитанным строка не показывается ни на кадр */ read(c: string): void; link: LinkState; /** у флота версия новее, чем у этой страницы: её кадры, протокол или куски сборки уже другие */ stale: boolean; apply(f: Frame): void; setLink(s: LinkState): void };

export const useFleet = create<Store>((set, get) => ({
  ...emptyPicture,
  putting: {},
  link: "connecting",
  stale: false,
  apply: (f) => {
    const r = applyFrame(get(), f);
    // негодный кадр картины: картина прежняя, отказ — в консоль страницы, человеку — строка «Вышла новая версия»
    if (r.error) (console.error(r.error, r.why), set({ stale: true }));
    else set({ ...r.picture, ...seated(get(), r.picture.sessions) });
  },
  seat: (c, now) => {
    const put = { was: seatOf(get().sessions[c]), now }, at = (seat: Seat, putting: Putting) => set((f) => ({ putting, sessions: { ...f.sessions, [c]: { ...f.sessions[c], spec: { ...f.sessions[c].spec, ...seat } } } }));
    at(now, { ...get().putting, [c]: put });
    return () => { const { [c]: mine, ...rest } = get().putting; if (mine === put) at(put.was, rest); };
  },
  read: (c) => set((f) => ({ sessions: { ...f.sessions, [c]: { ...f.sessions[c], unread: f.sessions[c].unread?.filter((p) => p !== f.you?.person) } } })),
  setLink: (link) => set({ link }),
}));

/* ===== Выборки ===== */

export const machineOfCall = (c: string) => c.slice(c.indexOf("@") + 1);
export const useLink = (c: string): MachineLink => useFleet((f) => linkTo(f.machines, c));

/** Отдельное место — заказ без имени на одну работу: такое имя ему дала служба. Своя машина с похожим именем — не место: она не заказанная. */
export const isPlace = (m: Pick<MachineRow, "name" | "kind">): boolean => m.kind === "hired" && /^p-[a-z0-9]{4}$/.test(m.name);
/** Что с заказанным компьютером, до которого не достать, — одними словами на всех экранах; на связи — undefined. why — почему не встал: у него, как и
 *  у заказа, прежняя причина молчит, пока просьба ждёт подъёма. slept — на нём есть сессии: такой просыпается, а новый — поднимается. */
export type Power = { state: "asleep" | "rising" | "gone"; word: string; why?: undefined } | { state: "failed"; word: string; why: string };
export const powerOf = (o: Pick<HireOrder, "state" | "why" | "waits"> | undefined, online: boolean, slept: boolean): Power | undefined => {
  if (!o) return undefined;
  if (o.state === "rising" || (o.state === "asleep" && o.waits)) return { state: "rising", word: slept ? "просыпается" : "поднимается" };
  // у работающего why — почему он не уснул
  if (o.state === "asleep" && o.why) return { state: "failed", word: "не встал", why: o.why };
  return o.state === "asleep" ? { state: "asleep", word: "спит" } : online ? undefined : { state: "gone", word: "без связи" };
};
/** То же одной строкой; заказ ещё не прочитан — спит. */
export const awayWord = (p?: Power): string => [p?.word ?? "спит", p?.why].filter(Boolean).join(": ");
/** Служба машины (Keeper) на связи: её спрашивают и просят, и когда Host упал. Прежняя служба о себе не говорит — тогда по связи машины. */
export const keeperOn = (m: Pick<MachineRow, "online" | "keeper">): boolean => m.keeper ?? m.online;
/** Host упал или не поднят, а служба машины жива: поднять его можно отсюда. Машина для скриптов Host не держит. */
export const hostDown = (m: Pick<MachineRow, "online" | "keeper" | "kind">): boolean => !m.online && keeperOn(m) && holdsSessions(m);
/** Машина держит сессии; машина для скриптов — нет: на ней один Keeper. */
export const holdsSessions = (m: Pick<MachineRow, "kind">): boolean => m.kind !== "scripts";
/** Где сейчас можно открыть или поднять сессию. */
export const openOn = (machines: Record<string, MachineRow>): string[] => Object.values(machines).filter((m) => m.online && holdsSessions(m)).map((m) => m.name);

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
/** Чья сессия: человек, который открыл её сам или ту, что её открыла. Открывшей уже нет — неизвестно. */
export function ownerOf(p: Pick<Picture, "sessions">, s: SessionRow): string | undefined {
  const seen = new Set<SessionRow>();
  for (let x: SessionRow | undefined = s; x && !seen.has(x); x = openerOf(p, x)) {
    const person = personOf(x.by);
    if (person) return person;
    seen.add(x);
  }
}
export const isMine = (p: Pick<Picture, "sessions" | "you">, s: SessionRow): boolean => !!p.you && ownerOf(p, s) === p.you.person;

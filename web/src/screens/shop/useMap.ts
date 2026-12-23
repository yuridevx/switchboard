// Карта проекта из того, что уже читают соседние экраны: места и корень — из определения, записи и направление — из реестра памяти, пользование — из учёта,
// тикеты — с досок. Своего хранилища у неё нет.
import { type MemoryDoc, memoryBook, type OutputOf, useGet, type UseRow, type WorkshopDef } from "@sb/protocol";
import { useMemo } from "react";
import { useCall } from "../../common.tsx";
import { areaOf, type Spot, spotter } from "../../lib/map.ts";
import { useFleet } from "../../store/fleet.ts";
import type { Item, Shop } from "./model.ts";
import { useShop } from "./useShop.ts";
import { DAY } from "./words.ts";

/** Запись под корнем карты: у sbdev — фича. use — чем пользуются люди; учёта о ней нет — людям она не видна. */
export type Feat = { id: string; area: string; doc: MemoryDoc; news?: string; use?: UseRow };
/** Область: место прямо под корнем. to — куда она идёт, словами «Направления»; не сказано — пусто. */
export type Area = { path: string; title: string; about?: string; to: string; feats: Feat[]; done: Item[]; open: Item[] };
export type Atlas = { vision?: string; areas: Area[]; feats: Map<string, Feat>; /** открытое и сделанное, что ни на одну область не легло */ rest: Pick<Area, "done" | "open">; at: (x: Item) => Spot };
type Book = OutputOf<typeof memoryBook>;

/** Новое в записи стареет: неделю назад — уже не новое. */
const NEWS = 7 * DAY;
export function atlasOf(s: Shop, def: WorkshopDef, book: Book, use: UseRow[] = []): Atlas {
  const root = def.map ?? "", used = new Map(use.map((r) => [r.page, r])), aims = new Map(book.direction?.to.map((x) => [x.place, x.text]));
  const areas = def.places.filter((p) => areaOf(p.path, root) === p.path).map((p): Area => ({ ...p, to: aims.get(p.path) ?? "", feats: [], done: [], open: [] })), byPath = new Map(areas.map((a) => [a.path, a]));
  const feats = new Map(book.docs.flatMap((doc): Array<[string, Feat]> => { const area = areaOf(doc.place, root); return doc.shared || !area || !byPath.has(area) ? [] : [[doc.id, { id: doc.id, area, doc, news: doc.news && doc.news.at > s.now - NEWS ? doc.news.text : undefined, use: used.get(doc.id) }]]; }));
  for (const f of feats.values()) byPath.get(f.area)!.feats.push(f);
  const spot = spotter([...feats.values()].map((f) => ({ id: f.id, place: f.doc.place, code: f.doc.code ?? [] })), book.refs.map((r) => ({ from: r.from, to: r.to.replace(/^page\//, "") })), root, def.boards), spots = new Map<string, Spot>(), rest: Atlas["rest"] = { done: [], open: [] };
  for (const x of s.items.values()) {
    const at = spot(x.t), line = byPath.get(at.area ?? "") ?? rest;
    spots.set(x.t.id, at);
    if (x.fate === "done") line.done.push(x); else if (x.t.state !== "closed" && x.fate !== "you") line.open.push(x);
  }
  return { vision: book.direction?.vision, areas, feats, rest, at: (x) => spots.get(x.t.id) ?? {} };
}

/** Карта проекта. wait — ещё читается; память не ответила — error и retry; у проекта карты нет — ни того, ни другого. Пользование видит админ: остальным служба
 *  отдаёт только их действия, и «никто» было бы неправдой. */
export function useMap(project: string, s?: Shop, def?: WorkshopDef): { atlas?: Atlas; wait?: boolean; error?: unknown; retry: () => void } {
  const has = def?.map !== undefined, admin = useFleet((f) => !!f.you?.admin), on = useCall(memoryBook, has ? { project } : null), use = useCall(useGet, has && admin ? {} : null, { quiet: true }).data?.rows, book = on.data;
  const atlas = useMemo(() => (s && def && book ? atlasOf(s, def, book, use) : undefined), [s, def, book, use]);
  return { atlas, wait: !def || (has && !atlas && !on.error), error: on.error, retry: () => void on.refetch() };
}

/** Сколько раз за месяц — ступенью высоты: никто, редко, часто, каждый день. */
export const timesOf = (f: Feat) => f.use?.people.reduce((n, p) => n + p.n, 0) ?? 0;
export const levelOf = (f: Feat) => { const n = timesOf(f); return n === 0 ? 0 : n < 10 ? 1 : n < 60 ? 2 : n < 400 ? 3 : 4; };
export const trips = (f: Feat) => f.use?.sign === "stuck";

/** Об одной записи — её экрану: тикеты в работе и открытые, сделанные за сутки, свежее первым; news — что в ней стало иначе за неделю. Карты у проекта нет или она ещё читается — нет. */
export function useTickets(project: string, id: string): { s: Shop; open: Item[]; done: Item[]; news?: string } | undefined {
  const { s, def } = useShop(project), { atlas } = useMap(project, s, def);
  return useMemo(() => {
    if (!s || !atlas) return undefined;
    const mine = [...s.items.values()].filter((x) => atlas.at(x).feat === id && x.fate !== "you").sort((a, b) => b.t.moved - a.t.moved);
    return { s, open: mine.filter((x) => x.t.state !== "closed"), done: mine.filter((x) => x.fate === "done" && x.at! > s.now - DAY), news: atlas.feats.get(id)?.news };
  }, [s, atlas, id]);
}

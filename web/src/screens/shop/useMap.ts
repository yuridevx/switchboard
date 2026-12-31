// Карта проекта из того, что уже читают соседние экраны: места и корень — из определения, записи и направление — из реестра памяти, пользование — из учёта,
// тикеты — с досок. Своего хранилища у неё нет.
import { type MemoryDoc, memoryBook, type OutputOf, useGet, type UseRow, type WorkshopDef } from "@sb/protocol";
import { useMemo } from "react";
import { useCall } from "../../common.tsx";
import { aimsIn, areaOf, isPlace, type Spot, spotter } from "../../lib/map.ts";
import { useFleet } from "../../store/fleet.ts";
import type { Item, Shop } from "./model.ts";
import { useShop } from "./useShop.ts";
import { DAY } from "./words.ts";

/** Запись под корнем карты: у sbdev — фича. use — чем пользуются люди; учёта о ней нет — людям она не видна. */
export type Feat = { id: string; area: string; doc: MemoryDoc; news?: string; /** новое, которого на рабочем флоте может не быть: ни правка записи, ни конец дня новости не раньше всего, что туда дошло */ soon?: boolean; use?: UseRow };
/** Область: место прямо под корнем. */
export type Area = { path: string; title: string; /** куда она идёт — фразой схемы, которую одобрил человек */ aim?: string; /** кто отвечает — имя роли; никто — пусто */ owner?: string; feats: Feat[]; open: Item[] };
export type Atlas = { areas: Area[]; feats: Map<string, Feat>; /** открытое, что ни на одну область не легло */ rest: Item[]; at: (x: Item) => Spot; /** все записи проекта: листы карты стоят на их страницах */ docs: MemoryDoc[] };
type Book = OutputOf<typeof memoryBook>;

/** Новое в записи стареет: неделю назад — уже не новое. */
const NEWS = 7 * DAY;
/** Записи карты: стоят в её областях; общая папка флота в неё не входит. */
const onMap = (def: WorkshopDef, book: Book): Array<{ doc: MemoryDoc; area: string }> => { const places = new Set(def.places.map((p) => p.path)); return book.docs.flatMap((doc) => { const area = areaOf(doc.place, def.map ?? ""); return doc.shared || !area || !places.has(area) || isPlace(doc) ? [] : [{ doc, area }]; }); };
let last: { def: WorkshopDef; book: Book; spot: ReturnType<typeof spotter> } | undefined;
/** Куда ложится тикет. Зависит от записей и определения, а не от сессий, и помнит уже встреченные имена: строится один раз на реестр, и карта, область и
 *  запись берут одну. */
export function spotOf(def: WorkshopDef, book: Book) {
  if (last?.def !== def || last.book !== book) last = { def, book, spot: layOf(def, book) };
  return last.spot;
}
const layOf = (def: WorkshopDef, book: Book) => spotter(onMap(def, book).map(({ doc }) => ({ id: doc.id, place: doc.place, code: doc.code ?? [] })), book.refs.map((r) => ({ from: r.from, to: r.to.replace(/^page\//, "") })), def.map ?? "", def.boards);
export function atlasOf(s: Shop, def: WorkshopDef, book: Book, use?: OutputOf<typeof useGet>): Atlas {
  const root = def.map ?? "", /* счёта ещё нет ни за один день — «никто» было бы неправдой */ used = new Map(use?.of ? use.rows.map((r) => [r.page, r]) : []);
  const areas = def.places.filter((p) => areaOf(p.path, root) === p.path).map((p): Area => ({ ...p, owner: def.roles[p.owner ?? ""]?.title, aim: aimsIn(book).find((a) => !a.page && a.place === p.path)?.say, feats: [], open: [] })), byPath = new Map(areas.map((a) => [a.path, a]));
  const feats = new Map(onMap(def, book).map(({ doc, area }): [string, Feat] => [doc.id, { id: doc.id, area, doc, news: doc.news && doc.news.at > s.now - NEWS ? doc.news.text : undefined, soon: !!doc.news && s.prod !== undefined && Math.min(doc.at ?? Infinity, doc.news.at + DAY) > s.prod, use: used.get(doc.id) }]));
  for (const f of feats.values()) byPath.get(f.area)!.feats.push(f);
  const spots = new Map<string, Spot>(), rest: Item[] = [];
  for (const x of s.items.values()) spots.set(x.t.id, spotOf(def, book)(x.t));
  for (const x of s.open) if (x.fate !== "you") (byPath.get(spots.get(x.t.id)!.area ?? "")?.open ?? rest).push(x);
  return { areas, feats, rest, docs: book.docs, at: (x) => spots.get(x.t.id) ?? {} };
}

/** Живые числа листов: у места и записи — счёт тикетов, у места ещё цель и ответственный. Три счёта — из тех же стопок, что у досок: в работе; ждёт, в том числе рук; стоит. */
export function liveOf(map: Atlas, top: string): Record<string, object> {
  const of = (list: Item[]) => { const n = (...f: string[]) => list.filter((x) => f.includes(x.fate)).length; return { work: n("work"), wait: n("wait", "free"), bad: n("stuck") }; };
  return Object.fromEntries([[`at/${top}`, of([...map.areas.flatMap((a) => a.open), ...map.rest])], ...map.areas.flatMap((a) => [[`at/${a.path}`, { ...of(a.open), goal: a.aim, owner: a.owner, nobody: !a.owner }], ...a.feats.map((f) => [`page/${f.id}`, of(a.open.filter((x) => map.at(x).feat === f.id))])])]);
}
/** Карта проекта. wait — ещё читается; память не ответила — error и retry; у проекта карты нет — ни того, ни другого. vision — куда идёт проект, фразой
 *  «Направления»: она есть и там, где карты нет. Пользование видит админ: остальным служба отдаёт только их действия, и «никто» было бы неправдой. */
export function useMap(project: string, s?: Shop, def?: WorkshopDef): { atlas?: Atlas; vision?: string; wait?: boolean; error?: unknown; retry: () => void } {
  const has = def?.map !== undefined, admin = useFleet((f) => !!f.you?.admin), on = useCall(memoryBook, def ? { project } : null, { quiet: !has }), use = useCall(useGet, has && admin ? {} : null, { quiet: true }).data, book = on.data;
  const atlas = useMemo(() => (s && def && has && book ? atlasOf(s, def, book, use) : undefined), [s, def, has, book, use]);
  return { atlas, vision: book?.vision, wait: !def || (has && !atlas && !on.error), error: on.error, retry: () => void on.refetch() };
}

/** Карта — экрану места и записи. Карты у проекта нет или она ещё читается — нет. */
function useAtlas(project: string, on: boolean): { s: Shop; atlas: Atlas } | undefined {
  const { s, def } = useShop(project, on), { atlas } = useMap(project, s, def);
  return useMemo(() => (s && atlas ? { s, atlas } : undefined), [s, atlas]);
}
const fresh = (a: Item, b: Item) => b.t.moved - a.t.moved, today = (list: Item[], now: number) => list.filter((x) => x.at! > now - DAY).sort((a, b) => b.at! - a.at!);
/** Об одной записи: тикеты в работе и открытые, сделанные за сутки, свежее первым; feat — сама она на карте. shop: false — проект на Верфи, досок у него нет. */
export function useTickets(project: string, id: string, shop = true): { s: Shop; open: Item[]; done: Item[]; feat?: Feat } | undefined {
  const on = useAtlas(project, shop);
  return useMemo(() => {
    if (!on) return undefined;
    const { s, atlas } = on, mine = [...s.items.values()].filter((x) => atlas.at(x).feat === id && x.fate !== "you").sort(fresh);
    return { s, open: mine.filter((x) => x.t.state !== "closed"), done: today(mine.filter((x) => x.fate === "done"), s.now), feat: atlas.feats.get(id) };
  }, [on, id]);
}

// Карта проекта из того, что уже читают соседние экраны: места и корень — из определения, записи и направление — из реестра памяти, пользование — из учёта,
// тикеты — с досок. Своего хранилища у неё нет.
import { type MemoryAim, type MemoryDoc, memoryBook, type OutputOf, useGet, type UseRow, type WorkshopDef } from "@sb/protocol";
import { useMemo } from "react";
import { useCall } from "../../common.tsx";
import { aimsIn, areaOf, isPlace, type Spot, spotter } from "../../lib/map.ts";
import { useFleet } from "../../store/fleet.ts";
import { type Fate, type Item, type Shop, workOf } from "./model.ts";
import { useShop } from "./useShop.ts";
import { DAY } from "./words.ts";

/** Запись под корнем карты: у sbdev — фича. use — чем пользуются люди; учёта о ней нет — людям она не видна. */
export type Feat = { id: string; area: string; doc: MemoryDoc; news?: string; /** новое, которого на рабочем флоте может не быть: его день не кончился раньше всего, что туда дошло */ soon?: boolean; use?: UseRow };
/** Область: место прямо под корнем. aim — куда она идёт: схема, которую одобрил человек; soon — такие же схемы того, чего в ней ещё нет. */
export type Plan = { aim: MemoryAim; /** страница, на которой она нарисована */ page?: string | null };
export type Area = { path: string; title: string; /** что это — словами словаря проекта */ about?: string; aim?: Plan; soon: Plan[]; /** кто отвечает — имя роли; никто — пусто */ owner?: string; /** кому и что даёт: места и слова */ gives: Array<{ to: string; text: string }>; /** страница её записи: сцена */ page?: string | null; feats: Feat[]; done: Item[]; open: Item[] };
export type Atlas = { areas: Area[]; feats: Map<string, Feat>; /** открытое и сделанное, что ни на одну область не легло */ rest: Pick<Area, "done" | "open">; at: (x: Item) => Spot };
type Book = OutputOf<typeof memoryBook>;

/** Тикеты, что ни на одну область не легли, — в адресе досок. */
export const REST = "-";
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
  const areas = def.places.filter((p) => areaOf(p.path, root) === p.path).map((p): Area => {
    const row = book.docs.find((d) => !d.shared && d.place === p.path && isPlace(d)), plans = aimsIn(book).filter((a) => a.place === p.path).map((aim): Plan => ({ aim, page: book.docs.find((d) => d.id === aim.doc)?.page }));
    return { ...p, owner: def.roles[p.owner ?? ""]?.title, aim: plans.find((x) => !x.aim.page), soon: plans.filter((x) => x.aim.page && !book.docs.some((d) => d.id === x.aim.page)), gives: book.refs.flatMap((r) => (r.from === row?.id && r.to.startsWith("at/") ? [{ to: r.to.slice(3), text: r.text ?? "" }] : [])), page: row?.drawn ? row.page : undefined, feats: [], done: [], open: [] };
  }), byPath = new Map(areas.map((a) => [a.path, a]));
  const feats = new Map(onMap(def, book).map(({ doc, area }): [string, Feat] => [doc.id, { id: doc.id, area, doc, news: doc.news && doc.news.at > s.now - NEWS ? doc.news.text : undefined, soon: !!doc.news && s.prod !== undefined && doc.news.at + DAY > s.prod, use: used.get(doc.id) }]));
  for (const f of feats.values()) byPath.get(f.area)!.feats.push(f);
  const spots = new Map<string, Spot>(), rest: Atlas["rest"] = { done: [], open: [] };
  for (const x of s.items.values()) spots.set(x.t.id, spotOf(def, book)(x.t));
  const line = (x: Item) => byPath.get(spots.get(x.t.id)!.area ?? "") ?? rest;
  for (const x of s.open) if (x.fate !== "you") line(x).open.push(x);
  for (const x of workOf(s)) if (x.fate === "done") line(x).done.push(x);
  return { areas, feats, rest, at: (x) => spots.get(x.t.id) ?? {} };
}

/** Карта проекта. wait — ещё читается; память не ответила — error и retry; у проекта карты нет — ни того, ни другого. vision — куда идёт проект, фразой
 *  «Направления»: она есть и там, где карты нет. Пользование видит админ: остальным служба отдаёт только их действия, и «никто» было бы неправдой. */
export function useMap(project: string, s?: Shop, def?: WorkshopDef): { atlas?: Atlas; vision?: string; wait?: boolean; error?: unknown; retry: () => void } {
  const has = def?.map !== undefined, admin = useFleet((f) => !!f.you?.admin), on = useCall(memoryBook, def ? { project } : null, { quiet: !has }), use = useCall(useGet, has && admin ? {} : null, { quiet: true }).data, book = on.data;
  const atlas = useMemo(() => (s && def && has && book ? atlasOf(s, def, book, use) : undefined), [s, def, has, book, use]);
  return { atlas, vision: book?.vision, wait: !def || (has && !atlas && !on.error), error: on.error, retry: () => void on.refetch() };
}

/** Люди на записи спотыкаются: говорит служба. */
export const trips = (f: Feat) => f.use?.sign === "stuck";

/** Карта — экрану места и записи. Карты у проекта нет или она ещё читается — нет. */
function useAtlas(project: string): { s: Shop; atlas: Atlas } | undefined {
  const { s, def } = useShop(project), { atlas } = useMap(project, s, def);
  return useMemo(() => (s && atlas ? { s, atlas } : undefined), [s, atlas]);
}
const fresh = (a: Item, b: Item) => b.t.moved - a.t.moved, today = (list: Item[], now: number) => list.filter((x) => x.at! > now - DAY).sort((a, b) => b.at! - a.at!);
/** Об одной записи: тикеты в работе и открытые, сделанные за сутки, свежее первым; feat — сама она на карте. */
export function useTickets(project: string, id: string): { s: Shop; open: Item[]; done: Item[]; feat?: Feat } | undefined {
  const on = useAtlas(project);
  return useMemo(() => {
    if (!on) return undefined;
    const { s, atlas } = on, mine = [...s.items.values()].filter((x) => atlas.at(x).feat === id && x.fate !== "you").sort(fresh);
    return { s, open: mine.filter((x) => x.t.state !== "closed"), done: today(mine.filter((x) => x.fate === "done"), s.now), feat: atlas.feats.get(id) };
  }, [on, id]);
}
/** Работа области по порядку: что в руках, что стоит, что дальше (раньше срок — раньше), что сделано за сутки. */
export function workIn({ open, done }: Area, now: number): Array<readonly [word: string, list: Item[], pick: Fate | ""]> {
  const list = [...open].sort(fresh), next = list.filter((x) => x.fate !== "work" && x.fate !== "stuck").sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return [["В руках", list.filter((x) => x.fate === "work"), "work"], ["Стоит", list.filter((x) => x.fate === "stuck"), "stuck"], ["Дальше", next, ""], ["Сделано за сутки", today(done, now), "done"]];
}

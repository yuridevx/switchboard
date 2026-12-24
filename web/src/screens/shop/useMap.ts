// Карта проекта из того, что уже читают соседние экраны: места и корень — из определения, записи и направление — из реестра памяти, пользование — из учёта,
// тикеты — с досок. Своего хранилища у неё нет.
import { type MemoryDoc, memoryBook, type OutputOf, useGet, type UseRow, type WorkshopDef } from "@sb/protocol";
import { useMemo } from "react";
import { useCall } from "../../common.tsx";
import { count } from "../../lib/time.ts";
import { aimsIn, areaOf, isPlace, type Spot, spotter } from "../../lib/map.ts";
import { useFleet } from "../../store/fleet.ts";
import { type Fate, type Item, type Shop, workOf } from "./model.ts";
import { useShop } from "./useShop.ts";
import { DAY } from "./words.ts";

/** Запись под корнем карты: у sbdev — фича. use — чем пользуются люди; учёта о ней нет — людям она не видна. */
export type Feat = { id: string; area: string; doc: MemoryDoc; news?: string; /** новое, которого на рабочем флоте может не быть: его день не кончился раньше всего, что туда дошло */ soon?: boolean; use?: UseRow };
/** Область: место прямо под корнем. to — куда она идёт: фраза схемы, которую одобрил человек; нет такой — пусто. */
export type Area = { path: string; title: string; /** что это — словами словаря проекта */ about?: string; to: string; /** кто отвечает — имя роли; никто — пусто */ owner?: string; /** кому и что даёт: места и слова */ gives: Array<{ to: string; text: string }>; /** страница её записи: сцена */ page?: string; feats: Feat[]; done: Item[]; open: Item[] };
export type Atlas = { vision?: string; /** запись о корне карты: что это за система — стоит в нём и зовётся его именем */ about?: string; /** за сколько дней есть счёт пользования: число называет служба */ of?: number; areas: Area[]; feats: Map<string, Feat>; /** открытое и сделанное, что ни на одну область не легло */ rest: Pick<Area, "done" | "open">; at: (x: Item) => Spot };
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
    const row = book.docs.find((d) => !d.shared && d.place === p.path && isPlace(d));
    return { ...p, owner: def.roles[p.owner ?? ""]?.title, to: aimsIn(book).find((a) => !a.page && a.place === p.path)?.say ?? "", gives: book.refs.flatMap((r) => (r.from === row?.id && r.to.startsWith("at/") ? [{ to: r.to.slice(3), text: r.text ?? "" }] : [])), page: row?.page ?? undefined, feats: [], done: [], open: [] };
  }), byPath = new Map(areas.map((a) => [a.path, a]));
  const feats = new Map(onMap(def, book).map(({ doc, area }): [string, Feat] => [doc.id, { id: doc.id, area, doc, news: doc.news && doc.news.at > s.now - NEWS ? doc.news.text : undefined, soon: !!doc.news && s.prod !== undefined && doc.news.at + DAY > s.prod, use: used.get(doc.id) }]));
  for (const f of feats.values()) byPath.get(f.area)!.feats.push(f);
  const spots = new Map<string, Spot>(), rest: Atlas["rest"] = { done: [], open: [] };
  for (const x of s.items.values()) spots.set(x.t.id, spotOf(def, book)(x.t));
  const line = (x: Item) => byPath.get(spots.get(x.t.id)!.area ?? "") ?? rest;
  for (const x of s.open) if (x.fate !== "you") line(x).open.push(x);
  for (const x of workOf(s)) if (x.fate === "done") line(x).done.push(x);
  return { vision: book.vision, about: book.docs.find((d) => !d.shared && d.place === root && d.id === root.split("/").at(-1))?.id, of: use?.of, areas, feats, rest, at: (x) => spots.get(x.t.id) ?? {} };
}

/** Карта проекта. wait — ещё читается; память не ответила — error и retry; у проекта карты нет — ни того, ни другого. Пользование видит админ: остальным служба
 *  отдаёт только их действия, и «никто» было бы неправдой. */
export function useMap(project: string, s?: Shop, def?: WorkshopDef): { atlas?: Atlas; wait?: boolean; error?: unknown; retry: () => void } {
  const has = def?.map !== undefined, admin = useFleet((f) => !!f.you?.admin), on = useCall(memoryBook, has ? { project } : null), use = useCall(useGet, has && admin ? {} : null, { quiet: true }).data, book = on.data;
  const atlas = useMemo(() => (s && def && book ? atlasOf(s, def, book, use) : undefined), [s, def, book, use]);
  return { atlas, wait: !def || (has && !atlas && !on.error), error: on.error, retry: () => void on.refetch() };
}

/** Сколько раз за месяц — ступенью высоты: никто, редко, часто, каждый день. */
export const timesOf = (f: Feat) => f.use?.people.reduce((n, p) => n + p.n, 0) ?? 0;
export const levelOf = (f: Feat) => { const n = timesOf(f); return n === 0 ? 0 : n < 10 ? 1 : n < 60 ? 2 : n < 400 ? 3 : 4; };
export const trips = (f: Feat) => f.use?.sign === "stuck";

/** Чем пользуются — словами: сколько раз и за сколько дней. Счёта нет — людям запись не видна, и сказать нечего. */
export function usedWord(f: Feat, of = 0): string | undefined {
  const n = timesOf(f), days = count(of, "день", "дня", "дней");
  if (!f.use) return undefined;
  return [n ? `${count(n, "раз", "раза", "раз")} за ${days}` : `никто за ${days}`, f.use.stuck > 0 && trips(f) && `споткнулись ${count(f.use.stuck, "раз", "раза", "раз")}`].filter(Boolean).join(" · ");
}

/** Карта — экрану места и записи. Карты у проекта нет или она ещё читается — нет. */
export function useAtlas(project: string): { s: Shop; atlas: Atlas } | undefined {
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
/** Об области: её работа по порядку — что в руках, что стоит, что дальше (раньше срок — раньше), что сделано за сутки. */
export function useArea(project: string, path: string): { s: Shop; area: Area; work: Array<readonly [word: string, list: Item[], pick: Fate | ""]> } | undefined {
  const on = useAtlas(project);
  return useMemo(() => {
    const area = on?.atlas.areas.find((a) => a.path === path);
    if (!on || !area) return undefined;
    const open = [...area.open].sort(fresh), next = open.filter((x) => x.fate !== "work" && x.fate !== "stuck").sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
    return { s: on.s, area, work: [["В руках", open.filter((x) => x.fate === "work"), "work"], ["Стоит", open.filter((x) => x.fate === "stuck"), "stuck"], ["Дальше", next, ""], ["Сделано за сутки", today(area.done, on.s.now), "done"]] };
  }, [on, path]);
}

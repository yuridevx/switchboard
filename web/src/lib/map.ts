// Карта проекта: на какую область и какие фичи ложится тикет. Сам он об этом не говорит: в тексте названы файлы кода и записи (refs), файл держит
// фича (code в шапке её записи, правило — holds договора), фича стоит в области. Правило одно, и считает его только страница: службе карта не нужна.
import { holds, type MemoryAim, type Ref, shopPath } from "@sb/protocol";

/** Фича для карты: запись под корнем карты и пути кода, которые она держит: файл, папка или шаблон со звёздочкой. */
export type Held = { id: string; place: string; code: string[] };
export type Spot = { /** место области; не легло никуда — нет */ area?: string; /** фича, о которой тикет, — когда она уверенно ведёт */ feat?: string };

/** Область места: часть карты прямо под её корнем. Вне карты — нет. */
export const areaOf = (place: string, root: string): string | undefined => {
  if (root && !place.startsWith(`${root}/`)) return undefined;
  const [head] = place.slice(root ? root.length + 1 : 0).split("/");
  return head ? `${root ? `${root}/` : ""}${head}` : undefined;
};
const nameIn = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => void (m.get(k)?.push(v) ?? m.set(k, [v]));
/** Кто держит имя из тикета. Путь — фичи этого файла; имя без пути — когда так зовут один файл из названных фичами; запись — сама фича, а о дизайне —
 *  фичи, которые на него ссылаются. */
function holders(feats: Held[], links: Pick<Ref, "from" | "to">[]): (ref: string) => Held[] {
  const byId = new Map(feats.map((f) => [f.id, f])), byName = new Map<string, Set<string>>(), citing = new Map<string, Held[]>();
  for (const f of feats) for (const c of f.code) if (!c.includes("*") && !c.endsWith("/")) byName.set(nameIn(c), (byName.get(nameIn(c)) ?? new Set()).add(c));
  for (const { from, to } of links) { const f = byId.get(from); if (f && !byId.has(to) && !citing.get(to)?.includes(f)) push(citing, to, f); }
  const seen = new Map<string, Held[]>();
  const find = (ref: string): Held[] => {
    if (ref.startsWith("page/")) { const id = ref.slice(5), own = byId.get(id); return own ? [own] : citing.get(id) ?? []; }
    const named = byName.get(ref), path = ref.includes("/") ? ref : named?.size === 1 ? [...named][0] : undefined;
    return path === undefined ? [] : feats.filter((f) => holds(f.code, path));
  };
  return (ref) => seen.get(ref) ?? (seen.set(ref, find(ref)), seen.get(ref)!);
}

/** Раскладка тикетов по карте. Файл делит свой голос между фичами, которые его держат: общий код о месте говорит мало; названная прямо фича весит вдвое.
 *  Фича у тикета одна: стоит в его области и собрала не меньше трети голосов. Не назвал ничего — место его доски (boards). */
export function spotter(feats: Held[], links: Pick<Ref, "from" | "to">[], root: string, boards: Record<string, { place?: string }>): (t: { board: string; refs?: string[] }) => Spot {
  const held = holders(feats, links), place = new Map(feats.map((f) => [f.id, areaOf(f.place, root)]));
  return ({ board, refs = [] }) => {
    const score = new Map<string, number>(), areas = new Map<string, number>();
    const add = (m: Map<string, number>, k: string, n: number) => void m.set(k, (m.get(k) ?? 0) + n), top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0];
    let all = 0;
    for (const ref of new Set(refs)) {
      const l = held(ref), named = ref === `page/${l[0]?.id}`;
      for (const f of l) { const n = named ? 2 : 1 / l.length, at = place.get(f.id); all += n; add(score, f.id, n); if (at) add(areas, at, n); }
    }
    if (!areas.size) return { area: areaOf(boards[board]?.place ?? "", root) };
    const [area] = top(areas), [feat, n] = top(score);
    return { area, ...(place.get(feat) === area && n * 3 >= all ? { feat } : {}) };
  };
}

/** Листы карты от корня: место, запись, «~лист» — «system/sessions.archive~keep». Пусто — корень. */
export const stepsOf = (chain: string): string[] => [/^[^.~]*/.exec(chain)![0], ...(chain.match(/[.~][^.~]+/g) ?? [])];
/** Последний лист цепочки: чья страница и который на ней; без имени — главный. */
export const leafOf = (chain: string): { place: string; page?: string; sheet?: string } => {
  const steps = stepsOf(chain), last = steps.at(-1)!;
  return { place: steps[0], page: steps.findLast((s) => s[0] === ".")?.slice(1), sheet: last[0] === "~" ? last.slice(1) : undefined };
};
/** Куда ведёт лист: место начинает цепочку заново, запись и лист встают в её конец, стоят в ней уже — цепочка кончается ими; up — на лист выше. top — корень карты. */
export function stepTo(chain: string, to: string, top: string): string {
  const [addr, sheet] = to.split("#"), steps = stepsOf(chain), root = (place: string) => (place === top ? "" : place);
  if (to === "up") return steps.length > 1 ? steps.slice(0, -1).join("") : root(chain.slice(0, Math.max(0, chain.lastIndexOf("/"))));
  const on = addr.startsWith("at/") ? [root(addr.slice(3))] : steps, put = (step: string, from: number) => { const i = on.indexOf(step, from); on.splice(i < 0 ? on.length : i, on.length, step); };
  if (addr.startsWith("page/")) put(`.${addr.slice(5)}`, 1);
  if (sheet) put(`~${sheet}`, on.findLastIndex((s) => s[0] !== "~") + 1);
  return on.join("");
}
/** Стоит ли лист chain над листом from: к нему возвращаются. */
export const isAbove = (chain: string, from: string) => from !== chain && from.startsWith(chain) && (!chain || /[/.~]/.test(from[chain.length]));
/** Адрес листа на карте проекта. */
export const mapPath = (project: string, chain = "") => shopPath(project) + (chain && `?${new URLSearchParams({ at: chain })}`);
/** Главный лист записи — на карте под своей областью; запись о самом месте — его лист. */
export const chainOf = (row: { id: string; place: string }, root: string): string => (isPlace(row) ? (row.place === root ? "" : row.place) : `${areaOf(row.place, root) ?? ""}.${row.id}`);
/** Запись о самом месте: её имя — путь места через дефис. Она о нём, а не часть в нём. */
export const isPlace = ({ id, place }: { id: string; place: string }) => id === place.replaceAll("/", "-");
const NONE: MemoryAim[] = [];
/** Одобренные схемы проекта. Реестр ещё не пришёл или его отдала машина старше страницы — схем нет, а не пустой экран. */
export const aimsIn = (book: { aims?: MemoryAim[] } | undefined): MemoryAim[] => book?.aims ?? NONE;
/** Чья схема ведёт место, а названа page — запись в нём: своя, а нет её — ближайшего места сверху. */
export const aimAt = (aims: readonly MemoryAim[], place: string, page?: string): MemoryAim | undefined => aims.find((a) => (page ? a.page === page : !a.page && a.place === place)) ?? (page || place.includes("/") ? aimAt(aims, page ? place : place.slice(0, place.lastIndexOf("/"))) : undefined);

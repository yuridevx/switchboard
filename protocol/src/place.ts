// Место сессии в дереве флота: под кем она стоит и какая по счёту. Записано в её документе (under, at) и больше нигде; одно правило — странице, Host и
// объекту флота. Место ничего не обещает: прав и обязанностей не даёт, кем верхняя приходится нижней — оркестратор, проверяющая, папка, — не говорит.

/** Что правилу нужно от сессии. */
export type Seated = { callsign: string; serial?: string; since: number; state?: string; /** строка без документа — в корне */ spec?: { under?: string; at?: number; project?: string } };
/** Место среди соседей; не названо — час открытия: новая встаёт последней. */
export const atOf = (s: Seated): number => s.spec?.at ?? s.since;
/** Порядок соседей. Места бывают равны — двое двигали разом: второй ключ — постоянный номер, и порядок у всех один. */
export const byPlace = (a: Seated, b: Seated): number => atOf(a) - atOf(b) || ((a.serial ?? a.callsign) < (b.serial ?? b.callsign) ? -1 : 1);

/** Пока сессию переносят, строк с её номером две — на новой машине и остановленная на прежней: берётся живая, за ней остановленная, упавшая — последней. */
const rank = (s: { state?: string }): number => (s.state === "failed" ? 2 : s.state === "stopped" || s.state === "stopping" ? 1 : 0);
/** Номер → строка сессии. */
export function serials<T extends { serial?: string; state?: string }>(rows: T[]): Map<string, T> {
  const by = new Map<string, T>();
  for (const s of rows) {
    const was = s.serial && by.get(s.serial);
    if (s.serial && (!was || rank(s) < rank(was))) by.set(s.serial, s);
  }
  return by;
}
/** Строка сессии с этим постоянным номером. */
export const bySerial = <T extends { serial?: string; state?: string }>(rows: T[], serial?: string | null): T | undefined => (serial ? serials(rows).get(serial) : undefined);

/** Узел дерева: сессия и те, кто под ней. */
export type Branch<T> = { s: T; kids: Branch<T>[]; /** все под ней, на любую глубину */ all: T[] };
/** Дерево сессий, проекты врозь: верхняя из другого проекта не в счёт. Верхней нет — нижние в корне; кольцо из двух встречных правок строк не теряет:
 *  оно висит на первой по месту. */
export function treeOf<T extends Seated>(rows: T[], /** порядок соседей */ by: (a: T, b: T) => number = byPlace): Branch<T>[] {
  const list = [...rows].sort(by), up = overOf(rows), under = new Map<T, T[]>(), seen = new Set<T>();
  for (const s of list) { const top = up(s); if (top) under.set(top, [...(under.get(top) ?? []), s]); }
  const node = (s: T): Branch<T> => {
    seen.add(s);
    const kids: Branch<T>[] = [];
    for (const k of under.get(s) ?? []) if (!seen.has(k)) kids.push(node(k));
    return { s, kids, all: kids.flatMap((k) => [k.s, ...k.all]) };
  };
  const out = list.filter((s) => !up(s)).map(node);
  for (const s of list) if (!seen.has(s)) out.push(node(s));
  return out;
}
/** Кто стоит прямо над сессией — из тех же строк. */
export function overOf<T extends Seated>(rows: T[]): (s: T) => T | undefined {
  const by = serials(rows);
  return (s) => { const top = s.spec?.under ? by.get(s.spec.under) : undefined; return top && top !== s && top.spec?.project === s.spec?.project ? top : undefined; };
}
/** Все над сессией, от корня. */
export function aboveOf<T extends Seated>(rows: T[], s: T): T[] {
  const up = overOf(rows), out: T[] = [];
  for (let x = up(s); x && x !== s && !out.includes(x); x = up(x)) out.unshift(x);
  return out;
}
/** Ветка сессии: она сама и те, кто под ней. */
export function branchOf<T extends Seated>(rows: T[], callsign: string): Branch<T> | undefined {
  const find = (list: Branch<T>[]): Branch<T> | undefined => { for (const b of list) { const got = b.s.callsign === callsign ? b : find(b.kids); if (got) return got; } return undefined; };
  return find(treeOf(rows));
}
/** Кто стоит прямо под верхней, по порядку; без верхней — кто в корне. rows — сессии одного проекта, by — порядок соседей. */
export function peersOf<T extends Seated>(rows: T[], top: T | undefined, by: (a: T, b: T) => number = byPlace): T[] {
  const up = overOf(rows);
  return rows.filter((s) => up(s) === top).sort(by);
}
/** Число последнего места: час, а у соседа часы спешили — больше, чем у него. */
export const atLast = (peers: Seated[], now: number): number => Math.max(now, ...peers.map((s) => atOf(s) + 1));
/** Число места перед соседом: среднее между ним и тем, кто выше. peers — будущие соседи без самой сессии. */
export function atBefore(peers: Seated[], before: Seated): number {
  // у соседей бывает одно место: встать надо перед всеми, кто на нём, — иначе порядок решит номер
  const list = [...peers].sort(byPlace), i = list.findIndex((s) => atOf(s) === atOf(before));
  return i > 0 ? (atOf(list[i - 1]!) + atOf(before)) / 2 : atOf(before) - 1;
}

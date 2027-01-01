// Дерево целей: кто над кем, кто отвечает, что наследуется. Поля родства у цели нет: выше стоит та, чьё место на карте ближайшее сверху, а цель без места —
// прямо под проектом. Соседи — по порядку тегов определения. Чистые функции: те же ответы у прохода, у чтения и у страницы.
import { askerOf, type SessionDef, isAbove, PACE, type Pace, type ReadyLine, SIZE, SIZE_ALL, type Spec, termMs, TOP, type YardDef, type YardNumber, type YardTag } from "@sb/protocol";
import { keyOf, type Line, type Terms } from "./flow.ts";

/** Цель. own — что названо у неё самой; main — имя её главного числа; cells — имена прочих её чисел, по порядку определения. */
export type Goal = { tag: string; own: Pick<YardTag, "title" | "about" | "place" | "lead" | "worker" | "judge" | "ready" | "pace" | "hook">; up?: Goal; kids: Goal[]; main?: string; cells: string[] };
export type Tree = { top: Goal; of: ReadonlyMap<string, Goal> };

/** Тег — цель, когда у него есть что-то, кроме имени и слов о нём, или его назвало число; иначе он просто метка памяти. */
const isGoal = (t: YardTag, named: ReadonlySet<string>) => !!(t.place ?? t.lead ?? t.worker ?? t.judge ?? t.ready ?? t.pace ?? t.hook) || named.has(t.name);
export function treeOf(def: YardDef): Tree {
  const named = new Set(Object.values(def.numbers).flatMap((x) => x.tag ?? []));
  const top: Goal = { tag: TOP, own: { worker: def.worker, judge: def.judge, ready: def.ready, pace: def.pace, hook: def.hook }, kids: [], cells: [] };
  const goals = def.tags.filter((t) => isGoal(t, named)).map((t): Goal => ({ tag: t.name, own: t, kids: [], cells: [] })), of = new Map([top, ...goals].map((g) => [g.tag, g]));
  for (const g of goals) {
    const over = goals.filter((x) => x.own.place && g.own.place && isAbove(x.own.place, g.own.place)).sort((a, b) => b.own.place!.length - a.own.place!.length)[0];
    g.up = over ?? top;
    g.up.kids.push(g);
  }
  for (const [name, x] of Object.entries(def.numbers)) { const g = x.tag && of.get(x.tag); if (g) { if (x.main) g.main ??= name; else g.cells.push(name); } }
  return { top, of };
}

/** Имя цели для людей: своё, иначе имя тега; верхняя — весь проект. */
export const titleOf = (g: Goal): string => g.own.title ?? (g.up ? g.tag : "весь проект");
/** Цель и все над ней, до проекта. */
export const upward = (g: Goal): Goal[] => (g.up ? [g, ...upward(g.up)] : [g]);
/** Цель и всё под ней. */
export const branchOf = (g: Goal): Goal[] => [g, ...g.kids.flatMap(branchOf)];
/** Отвечает своя ведущая, а нет её — ближайшая сверху; над проектом никого нет: его ведёт корневая сессия. */
export const leadOf = (g: Goal): Goal => upward(g).find((x) => x.own.lead || !x.up)!;
/** Ветка ведущей: её цель и всё под ней, до следующей ведущей. */
export const underLead = (g: Goal): Goal[] => [g, ...g.kids.filter((k) => !k.own.lead).flatMap(underLead)];
/** Чьё это место: цель, которая на нём стоит или стоит над ним ближе всех. */
export const seatOf = ({ of }: Tree, place: string | undefined): Goal | undefined => (place === undefined ? undefined
  : [...of.values()].filter((g) => g.own.place && (g.own.place === place || isAbove(g.own.place, place))).sort((a, b) => b.own.place!.length - a.own.place!.length)[0]);
/** Где чинят число: названное место, иначе место его цели. */
export const placeOf = ({ of }: Tree, x: Pick<YardNumber, "tag" | "place">): string | undefined => x.place ?? (x.tag ? of.get(x.tag)?.own.place : undefined);

/** Сроки: свои у дела, у цели, у целей выше, общие. */
export function termsOf(g: Goal, own?: Pace): Terms {
  const all: Pace[] = [own ?? {}, ...upward(g).map((x) => x.own.pace ?? {}), PACE], at = <K extends keyof typeof PACE>(k: K) => all.find((p) => p[k] !== undefined)![k]!;
  const watch = at("watch");
  return { quiet: termMs(at("quiet")), beat: termMs(at("beat")), early: termMs(at("early")), watch: watch === 0 ? 0 : termMs(watch), rounds: at("rounds") };
}
/** Рук разом у цели со всем, что под ней: от верхних не наследуется. */
export const sizeOf = (g: Goal): number => g.own.pace?.size ?? (g.up ? SIZE : SIZE_ALL);

/** Чем открыть сессию: каждое поле — у ближайшей, кто его назвал: first — свои слова, за ними who у цели и выше, потом worker там же, а нет нигде — у корневой сессии. */
export function handFor(g: Goal, who: "worker" | "judge" | "lead", root: Pick<Spec, "cwd" | "key" | "model" | "effort" | "tags"> & { at: string }, first?: SessionDef): SessionDef & { at: string; cwd: string } {
  const line = upward(g), all = [first, ...(who === "lead" ? [g.own.lead] : line.map((x) => x.own[who])), ...line.map((x) => x.own.worker), root as SessionDef];
  // модель и провайдер — пара: уровень усилия тоже её
  const pair = all.find((h) => h?.model !== undefined), at = <K extends keyof SessionDef>(k: K) => all.find((h) => h?.[k] !== undefined)?.[k];
  const key = all.slice(all.indexOf(pair)).find((h) => h?.key !== undefined)?.key;
  return { at: at("at")!, cwd: at("cwd")!, ...(key ? { key } : {}), ...(pair?.model ? { model: pair.model } : {}), ...(pair?.effort ? { effort: pair.effort } : {}), ...(at("tags") ? { tags: at("tags")! } : {}) };
}
/** Темы памяти сессии: названные темы, теги цели и места; тем не назвал никто — вся память. */
export const tagsFor = (hand: SessionDef, ...goals: (Goal | undefined)[]): string[] | undefined => (hand.tags ? [...new Set([...hand.tags, ...goals.flatMap((g) => (g && g.up ? g.tag : []))])] : undefined);

/** Строки «готово» дела: проект, цели сверху вниз, цель места правки, свои. Одна и та же пара «условие и ответчик» — одна строка. Строка о правке действует, когда правка названа.
 *  Строки замысла — первыми: их спрашивают раньше работы. */
export function readyOf(tree: Tree, c: { tag: string; place?: string; ready: ReadyLine[]; links: string[] }): Line[] {
  const g = tree.of.get(c.tag) ?? tree.top, seat = seatOf(tree, c.place), changed = c.links.some(isEdit), seen = new Set<string>();
  const from = (x: Goal): Line[] => (x.own.ready ?? []).map((l) => ({ ...l, from: x.tag }));
  const all = [...upward(g).reverse().flatMap(from), ...(seat && !upward(g).includes(seat) ? from(seat) : []), ...c.ready].filter((l) => (changed || !l.code) && !seen.has(keyOf(l)) && seen.add(keyOf(l)));
  return [...all.filter((l) => l.plan), ...all.filter((l) => !l.plan)];
}
/** Есть ли у дела строки, которым нужна названная правка. */
export const wantsEdit = (tree: Tree, c: { tag: string; place?: string; ready: ReadyLine[] }): boolean => readyOf(tree, { ...c, links: ["a/b@0000000"] }).some((l) => l.code);

const PR = /^(?:[A-Za-z0-9-]+\/[\w.-]+#[1-9]\d*|https:\/\/github\.com\/[A-Za-z0-9-]+\/[\w.-]+\/pull\/[1-9]\d*(?:[/?#].*)?)$/, COMMIT = /^[A-Za-z0-9-]+\/[\w.-]+@[0-9a-f]{7,40}$/;
/** Ссылка — правка: запрос на слияние или коммит. */
export const isEdit = (link: string): boolean => PR.test(link) || COMMIT.test(link);
export const isCommit = (link: string): boolean => COMMIT.test(link);
/** Число, у которого есть своё открытое дело: строка number:имя названа самим делом, а не целью. */
export const numbersIn = (ready: ReadyLine[]): string[] => ready.flatMap((l) => { const a = askerOf(l.ask); return a.kind === "number" ? [`${a.name}${a.part ? `/${a.part}` : ""}`] : []; });

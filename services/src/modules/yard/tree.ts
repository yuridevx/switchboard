// Дерево целей: кто над кем, кто отвечает, что наследуется. Поля родства у цели нет: выше стоит та, чьё место на карте ближайшее сверху, а цель без места —
// прямо под проектом. Соседи — по порядку тегов определения. Чистые функции: те же ответы у прохода, у чтения и у страницы.
import { askerOf, type SessionDef, isAbove, PACE, type Pace, prOf, type ReadyLine, SIZE, SIZE_ALL, type Spec, termMs, TOP, type YardDef, type YardNumber, type YardTag } from "@sb/protocol";
import { keyOf, type Line, type Terms } from "./flow.ts";

/** Цель. own — что названо у неё самой; main — имя её главного числа; cells — имена прочих её чисел, по порядку определения. */
export type Goal = { tag: string; own: Pick<YardTag, "title" | "about" | "place" | "lead" | "worker" | "judge" | "ready" | "pace" | "hook">; up?: Goal; kids: Goal[]; main?: string; cells: string[] };
/** sense — что именно спрашивают у проверки и числа: знак команды, меры и цели. Сменили их при том же имени — прежний ответ не о них (keyOf). */
export type Tree = { top: Goal; of: ReadonlyMap<string, Goal>; sense: ReadonlyMap<string, string> };

/** Тег — цель, когда у него есть что-то, кроме имени и слов о нём, или его назвало число; иначе он просто метка памяти. */
const isGoal = (t: YardTag, named: ReadonlySet<string>) => !!(t.place ?? t.lead ?? t.worker ?? t.judge ?? t.ready ?? t.pace ?? t.hook) || named.has(t.name);
/** Короткий знак содержимого. */
const sign = (...what: unknown[]): string => [...JSON.stringify(what)].reduce((h, ch) => (Math.imul(h, 33) ^ ch.codePointAt(0)!) >>> 0, 5381).toString(36);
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
  return { top, of, sense: new Map([...Object.entries(def.checks).map(([name, x]) => [`check:${name}`, sign(x.at, x.cwd, x.run, x.for)] as const), ...Object.entries(def.numbers).map(([name, x]) => [`number:${name}`, sign(x.check, x.from, x.query, x.params, x.each, x.goal)] as const)]) };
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
/** Кем постоянная сессия стоит у цели g. */
export type Post = { g: Goal; who: "lead" | "worker" | "judge" };
export const POST = { lead: "ведущая", worker: "своя рука", judge: "приёмщица" } as const;
/** Постоянные сессии проекта по именам: ведущая зовётся тегом своей цели, рука и приёмщица — как названо. Сессия под именем одна: названа и ведущей, и рукой — стоит она ведущей. */
export function postsOf({ of }: Pick<Tree, "of">): Map<string, Post> {
  const at = (who: Post["who"]) => [...of.values()].flatMap((g): [string, Post][] => { const name = who === "lead" ? g.up && g.own.lead && g.tag : g.own[who]?.name; return name ? [[name, { g, who }]] : []; });
  // одна рука у двух целей стоит у первой
  return new Map([...at("judge").reverse(), ...at("worker").reverse(), ...at("lead")]);
}
/** Окна сжатия постоянных: имя → токены. Не названо — живёт по окну проекта: малое окно само не ставится, оно ухудшает работу (слово владельца 2 янв. 2027). */
export const windowsOf = (tree: Pick<Tree, "of">): Record<string, number> => Object.fromEntries([...postsOf(tree)].flatMap(([name, { g, who }]) => { const at = g.own[who]?.compact ?? (g.own.worker?.name === name ? g.own.worker.compact : undefined); return at ? [[name, at]] : []; }));
/** Имя постоянной руки или приёмщицы, что служит и этой цели: у ближайшей вверх, кто его назвал, — но не выше своей ведущей. */
export const ownName = (g: Goal, who: "worker" | "judge"): string | undefined => upward(g).find((x) => x.own[who]?.name || x.own.lead)?.own[who]?.name;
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
/** Пришедших рук разом у цели со всем, что под ней: от верхних не наследуется. */
export const sizeOf = (g: Goal): number => g.own.pace?.size ?? (g.up ? SIZE : SIZE_ALL);
/** На паузе ли цель или та, что выше: не берёт здесь дел и своя рука. */
export const paused = (g: Goal): boolean => upward(g).some((x) => sizeOf(x) === 0);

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

type Rows = { tag: string; place?: string | null; ready: ReadyLine[]; links?: string[] };
/** Строки «готово» дела, действуют они сейчас или нет: проект, цели сверху вниз, цель места правки, свои; у мелкого дела — одни свои: only при строке, которая действует. named — названа ли правка. */
export function rowsOf(tree: Tree, c: Rows, named = (c.links ?? []).some(isEdit)): Line[] {
  if (c.ready.some((l) => l.only && (named || !onCode(l)))) return c.ready;
  const g = tree.of.get(c.tag) ?? tree.top, seat = seatOf(tree, c.place ?? undefined), from = (x: Goal): Line[] => (x.own.ready ?? []).map((l) => ({ ...l, from: x.tag }));
  return [...upward(g).reverse().flatMap(from), ...(seat && !upward(g).includes(seat) ? from(seat) : []), ...c.ready];
}
const goalRows = (tree: Tree, c: Rows, named: boolean): string[] => rowsOf(tree, c, named).flatMap((l) => (l.from && (named || !onCode(l)) ? [`${l.text} (${[l.ask, l.plan && "plan", l.code && "code"].filter(Boolean).join(", ")})`] : []));
/** Условия цели и места, которые правка дела снимает, — словами с ответчиком: пока правка кода не названа, когда названа — и когда её убрали. Назвать её — не снять: с нею вступает мелкое. */
export const lostRows = (tree: Tree, was: Rows, now: Rows): string[] => [...new Set([[false, false], [true, true], ...((was.links ?? []).some(isEdit) && !(now.links ?? []).some(isEdit) ? [[true, false]] : [])].flatMap(([had, has]) => { const left = goalRows(tree, now, has!); return goalRows(tree, was, had!).filter((l) => !left.includes(l)); }))];
/** Замысел принимают раньше правок, и о них он не бывает: чем такая строка негодна. */
export const badPlan = (l: ReadyLine): string | undefined => (l.plan && (l.code || l.ask === "pr") ? `plan и ${l.code ? "code" : "ask: pr"} вместе не бывают: замысел принимают раньше, чем есть правка. Нужно и то и другое — две строки` : undefined);
/** Строка о коде: действует, когда правка названа. */
const onCode = (l: Line): boolean => !!l.code && !l.plan;
/** Действующие строки, каждая — вопросом целиком: строка о коде и о самих правках — ровно о тех, что названы делу сейчас. То же условие у того же ответчика — одна строка, и из двух строгостей
 *  действует строже. Строки замысла — первыми: их спрашивают раньше работы. */
export function readyOf(tree: Tree, c: Rows & { links: string[] }): Line[] {
  const edits = editsOf(c.links), by = new Map<string, Line>();
  for (const l of rowsOf(tree, c)) {
    const same = keyOf({ ask: l.ask, text: l.text, plan: l.plan }), sense = tree.sense.get(l.ask.split("/")[0]!), about = onCode(l) || l.ask === "pr";
    if (edits.length || !onCode(l)) by.set(same, { ...l, ...by.get(same), ...(sense && { sense }), ...(onCode(l) && { code: l.code }), ...(about && { edits: edits.join(", ") }) });
  }
  return [...by.values()].sort((a, b) => Number(!!b.plan) - Number(!!a.plan));
}
/** Есть ли у дела строки, которым нужна названная правка. */
export const wantsEdit = (tree: Tree, c: Rows): boolean => rowsOf(tree, c).some(onCode);

const PR = /^(?:[A-Za-z0-9-]+\/[\w.-]+#[1-9]\d*|https:\/\/github\.com\/[A-Za-z0-9-]+\/[\w.-]+\/pull\/[1-9]\d*(?:[/?#].*)?)$/, COMMIT = /^[A-Za-z0-9-]+\/[\w.-]+@[0-9a-f]{7,40}$/;
/** Ссылка — правка: запрос на слияние или коммит. */
export const isEdit = (link: string): boolean => PR.test(link) || COMMIT.test(link);
export const isCommit = (link: string): boolean => COMMIT.test(link);
/** Правки среди ссылок: у каждой одно имя, порядок от порядка ссылок не зависит. */
export const editsOf = (links: string[]): string[] => [...new Set(links.filter(isEdit).map((l) => prOf(l) ?? l))].sort();
/** Число, у которого есть своё открытое дело: строка number:имя названа самим делом, а не целью. */
export const numbersIn = (ready: ReadyLine[]): string[] => ready.flatMap((l) => { const a = askerOf(l.ask); return a.kind === "number" ? [`${a.name}${a.part ? `/${a.part}` : ""}`] : []; });

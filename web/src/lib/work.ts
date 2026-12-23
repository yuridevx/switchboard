// «Работа»: чистые правила — фильтры, проект сессии, группы по проектам, порядок.
import { type Ask, type SessionRow, works } from "@sb/protocol";
import { type Group, groupOf, isMine, machineOfCall, openedBy, phaseOf, type Picture } from "../store/fleet.ts";
import { limitWait, restWord } from "./time.ts";

export const STATE_GROUPS: Array<[Group, string]> = [["wait", "Ждут вас"], ["run", "Работают"], ["idle", "Свободны"], ["down", "Стоят"]];

/** Фильтр списка. Встроенные — «Мои» и «Все»; свои человек собирает сам, они лежат в его настройках. */
export type Filter = { id: string; name: string; who: "mine" | "all"; states?: string[]; projects?: string[]; machines?: string[]; };
export const BUILTIN: Filter[] = [{ id: "mine", name: "Мои", who: "mine" }, { id: "all", name: "Все", who: "all" }];
export const NO_PROJECT = "";

/** Подходит ли сессия под фильтр. Закреплённые входят в «Мои», даже если открыл их другой. */
export function matches(p: Pick<Picture, "sessions" | "you">, s: SessionRow, f: Filter, pins: string[]): boolean {
  if (f.who === "mine" && !isMine(p, s) && !pins.includes(s.callsign)) return false;
  if (f.states?.length && !f.states.includes(groupOf(s, p.you?.person ?? ""))) return false;
  if (f.projects?.length && !f.projects.includes(s.spec.project ?? NO_PROJECT)) return false;
  if (f.machines?.length && !f.machines.includes(machineOfCall(s.callsign))) return false;
  return true;
}

/** Порядок имён: 2 раньше 10. Один на модуль: сортировка идёт на каждый кадр картины. */
const names = new Intl.Collator("ru", { numeric: true });
/** Строки списка: закреплённые выше, затем свой порядок, затем позывной. Занятость строку не двигает. */
export function rowsOf(p: Pick<Picture, "sessions" | "you">, f: Filter, pins: string[], order: string[]): SessionRow[] {
  const rank = (s: SessionRow) => order.indexOf(s.callsign) + 1 || 1e6;
  return Object.values(p.sessions).filter((s) => matches(p, s, f, pins)).sort((a, b) => Number(pins.includes(b.callsign)) - Number(pins.includes(a.callsign)) || rank(a) - rank(b) || names.compare(a.callsign, b.callsign));
}

type Rows = { project: string; name: string; rows: SessionRow[] };
/** В чьей группе стоит сессия: проект — тот, что в её документе. Во флоте его уже нет — «Без проекта»: документ удаление не правит. names — имена
 *  проектов флота; список ещё не прочитан — как в документе. */
export const homeOf = (s: SessionRow, names?: Record<string, string>): string => { const id = s.spec.project ?? NO_PROJECT; return names && !(id in names) ? NO_PROJECT : id; };
/** Группы по проектам в порядке человека: проект сессии — тот, что в её документе, по нему ей дают и аккаунт; проекты без места в порядке — после, по имени; «Без проекта» — последней. */
export function groupsOf(rows: SessionRow[], projectOrder: string[], names?: Record<string, string>): Rows[] {
  const by = new Map<string, SessionRow[]>(), rank = (id: string) => (id === NO_PROJECT ? 1e9 : projectOrder.indexOf(id) + 1 || 1e6);
  for (const s of rows) { const id = homeOf(s, names); by.set(id, [...(by.get(id) ?? []), s]); }
  return [...by].map(([project, list]) => ({ project, name: names?.[project] ?? (project || "Без проекта"), rows: list })).sort((a, b) => rank(a.project) - rank(b.project) || a.name.localeCompare(b.name, "ru"));
}

/** Переставить: moved встаёт перед before; before null — в конец. */
export function reorder(list: string[], moved: string, before: string | null): string[] {
  const next = list.filter((x) => x !== moved);
  const at = before === null ? -1 : next.indexOf(before);
  if (at < 0) next.push(moved);
  else next.splice(at, 0, moved);
  return next;
}

/** Куда упала строка: над какой строкой (или в конец) и в какой группе. rects — видимые строки сверху вниз, y — координата указателя. */
export function dropTarget(rects: Array<{ id: string; group: string; top: number; bottom: number }>, groups: Array<{ group: string; top: number; bottom: number }>, y: number): { before: string | null; group: string; lineY: number } | null {
  if (!groups.length) return null;
  const g = groups.find((x) => y >= x.top && y <= x.bottom) ?? (y < groups[0].top ? groups[0] : groups.at(-1)!);
  const rows = rects.filter((r) => r.group === g.group);
  for (const r of rows) if (y < (r.top + r.bottom) / 2) return { before: r.id, group: g.group, lineY: r.top };
  return { before: null, group: g.group, lineY: rows.length ? rows.at(-1)!.bottom : g.bottom };
}

/** Что с сессией прямо сейчас — фразой, в порядке phaseOf: до какого часа ждёт сброса, чем занята, до какого часа отдыхает и зачем. */
export function phaseWord(s: SessionRow): string | undefined {
  const p = phaseOf(s);
  return p === "limit" ? limitWait(s.wait!) : p === "rest" ? restWord(s.rest!) : p === "works" ? s.doing ?? (s.state === "idle" ? "идёт фоновая работа" : undefined) : undefined;
}

/** Её собственная фраза «сейчас», когда её пора показать: вопрос, сбой, лимит и отдых говорят сами. Правило одно на список и шапку разговора. */
export const ownWord = (s: SessionRow): SessionRow["now"] => (s.ask || s.state === "failed" || ["limit", "rest"].includes(phaseOf(s) ?? "") ? undefined : s.now);

/** Чего ждёт сессия от человека, словами; у плана текст — он сам целиком, и в строку он не идёт. lead — слова перед текстом вопроса. */
export const askWord = (ask: Ask, lead = ""): string => (ask.kind === "plan" ? "ждёт решения по плану" : lead + ask.text);

/** Строка дерева списка: сессия и её глубина под родителем. */
export type TreeRow = { s: SessionRow; depth: number; /** под строкой есть дочерние: её можно свернуть */ kids?: true; /** строка свёрнута: потомки, которых она прячет */ folded?: SessionRow[] };

/** Под кем сессия стоит в списке: родитель из её документа. Его ставит машина при открытии и снимает session.update с parent: null — тогда сессия стоит в корне проекта. */
export const parentOf = (s: SessionRow): string | undefined => (s.spec.parent && s.spec.parent !== s.callsign ? s.spec.parent : undefined);

/** Дерево списка: дочерние идут под родителем с отступом; nested false — без отступов.
 * closed — свёрнутые строки: их потомки в список не идут, а лежат у строки в folded. */
export function treeOf(rows: SessionRow[], nested = true, closed: string[] = []): TreeRow[] {
  const here = new Set(rows.map((s) => s.callsign));
  const up = (s: SessionRow) => {
    const u = parentOf(s);
    return u && here.has(u) ? u : undefined;
  };
  const out: TreeRow[] = [];
  const seen = new Set<string>();
  const put = (s: SessionRow, depth: number, into?: SessionRow[]) => {
    if (seen.has(s.callsign)) return;
    seen.add(s.callsign);
    const kids = nested ? rows.filter((c) => up(c) === s.callsign && !seen.has(c.callsign)) : [];
    // под свёрнутой строкой: потомок в список не идёт, его держит свёрнутый предок
    if (into) return void (into.push(s), kids.forEach((c) => put(c, depth, into)));
    const folded = kids.length && closed.includes(s.callsign) ? [] : undefined;
    out.push({ s, depth, ...(kids.length ? { kids: true as const } : {}), ...(folded ? { folded } : {}) });
    for (const c of kids) put(c, depth + 1, folded);
  };
  for (const s of rows) if (!(nested && up(s))) put(s, 0);
  // круг «кто кого открыл» не теряет строк
  for (const s of rows) put(s, 0);
  return out;
}

/** Что светится у свёрнутого — проекта, папки или родителя: упавшие и ждущие ответа, за ними работающие. */
export function litOf(rows: SessionRow[]): SessionRow[] {
  const calls = (s: SessionRow) => s.state === "failed" || !!s.ask, lit = rows.filter((s) => works(s) || calls(s));
  return [...lit.filter(calls), ...lit.filter((s) => !calls(s))].slice(0, 8);
}

/** Строка списка, в которой стоит сессия: её собственная; у спрятанной под свёрнутым родителем — строка этого родителя. */
export const holderOf = (tree: TreeRow[], callsign: string): string | undefined => tree.find((r) => r.s.callsign === callsign || r.folded?.some((s) => s.callsign === callsign))?.s.callsign;

/** Сессии за строками дерева: сами строки и дочерние, свёрнутые в родителя, — в порядке списка pool. Так свёрнутая папка считает и светит тем же, что раскрытая. */
export function heldBy(pool: SessionRow[], rows: TreeRow[]): SessionRow[] {
  const held = new Set(rows.flatMap((r) => [r.s, ...(r.folded ?? [])]).map((s) => s.callsign));
  return pool.filter((s) => held.has(s.callsign));
}

/** Почему сессия в «Моих»: открыл я, открыла моя сессия или я её закрепил. Чужая и не закреплённая — пусто. */
export function whyMine(p: Picture, s: SessionRow, pins: string[]): string {
  const me = p.you;
  if (!me) return "";
  if (openedBy(me, s)) return "вы открыли";
  const parent = p.sessions[s.by];
  if (parent && isMine(p, parent)) return `открыла ваша сессия ${parent.callsign}`;
  return pins.includes(s.callsign) ? "вы закрепили" : "";
}

/** Позывной в строке проекта: без начала, общего всем его именам, — оно ничего не различает. */
export const shortCall = (callsign: string, head: string): string => (head && callsign.startsWith(head) ? callsign.slice(head.length) : callsign);

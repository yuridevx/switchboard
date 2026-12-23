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
export function matches(p: Picture, s: SessionRow, f: Filter, pins: string[]): boolean {
  if (f.who === "mine" && !isMine(p, s) && !pins.includes(s.callsign)) return false;
  if (f.states?.length && !f.states.includes(groupOf(s, p.you?.person ?? ""))) return false;
  if (f.projects?.length && !f.projects.includes(s.spec.project ?? NO_PROJECT)) return false;
  if (f.machines?.length && !f.machines.includes(machineOfCall(s.callsign))) return false;
  return true;
}

/** Порядок имён: 2 раньше 10. Один на модуль: сортировка идёт на каждый кадр картины. */
const names = new Intl.Collator("ru", { numeric: true });
/** Строки списка: закреплённые выше, затем свой порядок, затем позывной. Занятость строку не двигает. */
export function rowsOf(p: Picture, f: Filter, pins: string[], order: string[]): SessionRow[] {
  const rank = (s: SessionRow) => order.indexOf(s.callsign) + 1 || 1e6;
  return Object.values(p.sessions).filter((s) => matches(p, s, f, pins)).sort((a, b) => Number(pins.includes(b.callsign)) - Number(pins.includes(a.callsign)) || rank(a) - rank(b) || names.compare(a.callsign, b.callsign));
}

type Rows = { project: string; name: string; rows: SessionRow[] };
/** Группы по проектам в порядке человека: проект сессии — тот, что в её документе, по нему ей дают и аккаунт; проекты без места в порядке — после, по имени; «Без проекта» — последней. */
export function groupsOf(rows: SessionRow[], projectOrder: string[], names: Record<string, string>): Rows[] {
  const by = new Map<string, SessionRow[]>(), rank = (id: string) => (id === NO_PROJECT ? 1e9 : projectOrder.indexOf(id) + 1 || 1e6);
  for (const s of rows) { const id = s.spec.project ?? NO_PROJECT; by.set(id, [...(by.get(id) ?? []), s]); }
  return [...by].map(([project, list]) => ({ project, name: names[project] ?? (project || "Без проекта"), rows: list })).sort((a, b) => rank(a.project) - rank(b.project) || a.name.localeCompare(b.name, "ru"));
}

/** Переставить: moved встаёт перед before; before null — в конец. */
export function reorder(list: string[], moved: string, before: string | null): string[] {
  const next = list.filter((x) => x !== moved);
  const at = before === null ? -1 : next.indexOf(before);
  if (at < 0) next.push(moved);
  else next.splice(at, 0, moved);
  return next;
}

/** Куда упала строка: над какой строкой (или в конец) и в какой группе; nest — середина строки кладёт внутрь неё (into). rects — видимые строки сверху вниз, y — координата указателя. */
export function dropTarget(rects: Array<{ id: string; group: string; top: number; bottom: number }>, groups: Array<{ group: string; top: number; bottom: number }>, y: number, nest = false): { before: string | null; group: string; lineY: number; into?: string } | null {
  if (!groups.length) return null;
  const g = groups.find((x) => y >= x.top && y <= x.bottom) ?? (y < groups[0].top ? groups[0] : groups.at(-1)!);
  const rows = rects.filter((r) => r.group === g.group);
  const edge = nest ? 0.25 : 0.5;
  for (const r of rows) {
    const part = (y - r.top) / (r.bottom - r.top);
    if (part < edge) return { before: r.id, group: g.group, lineY: r.top };
    if (nest && part <= 1 - edge) return { before: null, group: g.group, lineY: r.top, into: r.id };
  }
  return { before: null, group: g.group, lineY: rows.length ? rows.at(-1)!.bottom : g.bottom };
}

/** Что с сессией прямо сейчас — фразой, в порядке phaseOf: до какого часа ждёт сброса, чем занята, до какого часа отдыхает и зачем. */
export function phaseWord(s: SessionRow): string | undefined {
  const p = phaseOf(s);
  return p === "limit" ? limitWait(s.wait!) : p === "rest" ? restWord(s.rest!) : p === "works" ? s.doing ?? (s.state === "idle" ? "идёт фоновая работа" : undefined) : undefined;
}

/** Чего ждёт сессия от человека, словами; у плана текст — он сам целиком, и в строку он не идёт. lead — слова перед текстом вопроса. */
export const askWord = (ask: Ask, lead = ""): string => (ask.kind === "plan" ? "ждёт решения по плану" : lead + ask.text);

/** Узел дерева: сессия и те, кто под ней. Папка списка — такой же узел: сессия, которую не запускали. */
export type Node = { s: SessionRow; kids: Node[]; /** все под ней, на любую глубину */ all: SessionRow[]; /** свёрнута */ shut: boolean };
/** Дерево списка: под кем сессия стоит, говорит постоянный номер верхней в её документе. Верхней в списке нет — она в корне. Закреплённые встают наверх со своей веткой.
 *  Та, под которой стоят, свёрнута, пока человек её не раскрыл. */
export function treeOf(rows: SessionRow[], o: { pins: string[]; closed: string[] }): Node[] {
  const here = new Map(rows.map((s) => [s.serial, s])), under = new Map<string, SessionRow[]>(), roots: SessionRow[] = [], seen = new Set<SessionRow>();
  for (const s of rows) {
    const top = o.pins.includes(s.callsign) || !s.spec.under || s.spec.under === s.serial ? undefined : here.get(s.spec.under);
    if (top) under.set(s.spec.under!, [...(under.get(s.spec.under!) ?? []), s]); else roots.push(s);
  }
  const node = (s: SessionRow): Node => {
    seen.add(s);
    const kids = (under.get(s.serial ?? "") ?? []).filter((k) => !seen.has(k)).map(node);
    return { s, kids, all: kids.flatMap((k) => [k.s, ...k.all]), shut: kids.length > 0 && isShut(o.closed, s.serial ?? s.callsign, true) };
  };
  const out = roots.map(node);
  // кольцо «A под B под A» строк не теряет
  for (const s of rows) if (!seen.has(s)) out.push(node(s));
  return out;
}
/** Видимые строки дерева сверху вниз: под свёрнутым — никого, кроме открытой сейчас сессии. */
export const seenOf = (nodes: Node[], open?: string): SessionRow[] => nodes.flatMap((n) => [n.s, ...(n.shut ? n.all.filter((s) => s.callsign === open) : seenOf(n.kids, open))]);
/** Кто стоит над сессией, от корня. */
export function aboveOf(sessions: Record<string, SessionRow>, s: SessionRow): SessionRow[] {
  const by = new Map(Object.values(sessions).map((x) => [x.serial, x])), out: SessionRow[] = [];
  for (let x = by.get(s.spec.under); s.spec.under && x && x !== s && !out.includes(x); x = x.spec.under ? by.get(x.spec.under) : undefined) out.unshift(x);
  return out;
}

/** Свёрнутое и раскрытое человеком — одним списком: «id» — свернул, «+id» — раскрыл то, что само свёрнуто. Сессия со своими сама свёрнута, проект — нет. */
export const isShut = (closed: string[], id: string, self = false): boolean => closed.includes(id) || (self && !closed.includes("+" + id));
export function toggled(closed: string[], id: string, self = false): string[] {
  const rest = closed.filter((x) => x !== id && x !== "+" + id);
  return isShut(closed, id, self) === self ? [...rest, self ? "+" + id : id] : rest;
}

/** Что светится у свёрнутого — проекта, папки или родителя: упавшие и ждущие ответа, за ними работающие. */
export function litOf(rows: SessionRow[]): SessionRow[] {
  const calls = (s: SessionRow) => s.state === "failed" || !!s.ask, lit = rows.filter((s) => works(s) || calls(s));
  return [...lit.filter(calls), ...lit.filter((s) => !calls(s))].slice(0, 8);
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


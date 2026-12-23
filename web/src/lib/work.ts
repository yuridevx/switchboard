// «Работа»: чистые правила — фильтры, проект сессии, группы по проектам, имена строк, куда упала строка.
import { type Ask, byPlace, modelFits, type SessionRow } from "@sb/protocol";
import { type Group, groupOf, isMine, machineOfCall, phaseOf, type Picture } from "../store/fleet.ts";
import { limitWait, restWord } from "./time.ts";

export const STATE_GROUPS: Array<[Group, string]> = [["wait", "Ждут вас"], ["run", "Работают"], ["idle", "Свободны"], ["down", "Стоят"]];

/** Фильтр списка. Встроенные — «Мои» и «Все»; свои человек собирает сам, они лежат в его настройках. */
export type Filter = { id: string; name: string; who: "mine" | "all"; states?: string[]; projects?: string[]; machines?: string[]; };
export const BUILTIN: Filter[] = [{ id: "mine", name: "Мои", who: "mine" }, { id: "all", name: "Все", who: "all" }];
export const NO_PROJECT = "";

/** Подходит ли сессия под фильтр. */
export function matches(p: Pick<Picture, "sessions" | "you">, s: SessionRow, f: Filter): boolean {
  if (f.who === "mine" && !isMine(p, s)) return false;
  if (f.states?.length && !f.states.includes(groupOf(s, p.you?.person ?? ""))) return false;
  if (f.projects?.length && !f.projects.includes(s.spec.project ?? NO_PROJECT)) return false;
  if (f.machines?.length && !f.machines.includes(machineOfCall(s.callsign))) return false;
  return true;
}
/** Строки списка по местам: место — часть документа сессии, одно для всех, кто смотрит. Занятость его не меняет. */
export const rowsOf = (p: Pick<Picture, "sessions" | "you">, f: Filter): SessionRow[] => Object.values(p.sessions).filter((s) => matches(p, s, f)).sort(byPlace);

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

/** Имя сессии для людей: заголовок, а нет его — имя из позывного. */
export const nameOfRow = (s: SessionRow): string => s.title ?? s.spec.name;
/** Папка — сессия, которую ни разу не запускали: это говорит машина. Остановленная рабочая папкой не становится. */
export const isFolder = (s: SessionRow): boolean => !!s.fresh && s.state === "stopped";

const AREA = " · ";
const areaOf = (s: SessionRow): string | undefined => { const parts = nameOfRow(s).split(AREA); return parts.length > 1 ? parts[0].toLowerCase() : undefined; };
/** Имена строк проекта — без того, что и так видно рядом: область («склад · …»), которая уже есть в имени верхней или у половины проекта, и модель в
 *  конце — её показывает значок. У тёзок рядом стоит tag — то, чем различаются имена их сессий. */
export function labelsOf(rows: SessionRow[], above: (s: SessionRow) => SessionRow | undefined): Map<string, { label: string; tag?: string }> {
  const n = new Map<string, number>();
  for (const s of rows) { const a = areaOf(s); if (a) n.set(a, (n.get(a) ?? 0) + 1); }
  const out = new Map<string, { label: string; tag?: string }>(), same = new Map<string, SessionRow[]>();
  for (const s of rows) {
    const parts = nameOfRow(s).split(AREA), area = areaOf(s), top = above(s);
    if (parts.length > 1 && s.spec.model && modelFits(parts.at(-1)!, s.spec.model)) parts.pop();
    if (parts.length > 1 && area && (n.get(area)! * 2 >= rows.length || (top && areaOf(top) === area))) parts.shift();
    const label = parts.join(AREA);
    out.set(s.callsign, { label });
    same.set(label, [...(same.get(label) ?? []), s]);
  }
  for (const [label, twins] of same) if (twins.length > 1) {
    const words = twins.map((s) => s.spec.name.split("-"));
    let k = 0;
    while (words.every((w) => k < w.length && w[k] === words[0][k])) k++;
    // голый номер — со знаком: рядом стоит счёт тех, кто под ней
    const rest = words.map((w) => w.slice(k).join("-")), numbered = rest.every((r) => /^\d*$/.test(r));
    // имя без номера — первая, ей метка не нужна: у копии номер свой, и начинается он с единицы. Одно имя на двух машинах различает машина
    const alone = (i: number) => rest.indexOf(rest[i]) === rest.lastIndexOf(rest[i]);
    const tags = twins.map((s, i) => (!alone(i) ? [rest[i], machineOfCall(s.callsign)].filter(Boolean).join("@") : numbered ? rest[i] && `#${rest[i]}` : rest[i] || words[i].at(-1)!));
    // метки всё же сошлись — слово одной оказалось именем или машиной другой: тогда позывной целиком
    twins.forEach((s, i) => out.set(s.callsign, { label, tag: new Set(tags).size === tags.length ? tags[i] : s.callsign }));
  }
  return out;
}

/** Переставить: moved встаёт перед before; before null — в конец. */
export function reorder(list: string[], moved: string, before: string | null): string[] {
  const next = list.filter((x) => x !== moved);
  const at = before === null ? -1 : next.indexOf(before);
  if (at < 0) next.push(moved);
  else next.splice(at, 0, moved);
  return next;
}

/** Порядок проектов, когда id встал перед before; null — под последним из тех, кого видно. order — все проекты по порядку, seen — видимые: спрятанные
 *  фильтром своего места не теряют. */
export function placed(order: string[], seen: string[], id: string, before: string | null): string[] {
  const rest = order.filter((x) => x !== id), last = seen.filter((x) => x !== id).at(-1);
  return reorder(rest, id, before ?? rest[rest.indexOf(last ?? "") + 1] ?? null);
}

/** Куда упала строка: перед какой строкой (или в конец) и в какой группе; nest — середина строки кладёт внутрь неё (into). rects — видимые строки сверху вниз, y — координата указателя. */
export function dropTarget(rects: Array<{ id: string; group: string; top: number; bottom: number }>, groups: Array<{ group: string; top: number; bottom: number }>, y: number, nest = false): { before: string | null; group: string; lineY: number; into?: string } | null {
  if (!groups.length) return null;
  const g = groups.find((x) => y >= x.top && y <= x.bottom) ?? (y < groups[0].top ? groups[0] : groups.at(-1)!);
  const rows = rects.filter((r) => r.group === g.group), edge = nest ? 0.25 : 0.5;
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

/** Её собственная фраза «сейчас» в шапке разговора, когда её пора показать: вопрос, сбой, лимит и отдых говорят сами. */
export const ownWord = (s: SessionRow): SessionRow["now"] => (s.ask || s.state === "failed" || ["limit", "rest"].includes(phaseOf(s) ?? "") ? undefined : s.now);

/** Чего ждёт сессия от человека, словами; у плана текст — он сам целиком, и в строку он не идёт. lead — слова перед текстом вопроса. */
export const askWord = (ask: Ask, lead = ""): string => (ask.kind === "plan" ? "ждёт решения по плану" : lead + ask.text);

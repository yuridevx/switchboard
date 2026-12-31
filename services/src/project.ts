// Проект запроса: кто пришёл и в какой проект. Проекты живут в записях объекта флота — службы читают их в момент вопроса.
// Правило одно для всех модулей служб: мастерской, документов, памяти.
import { bySerial, CALL_MS, kindOf, machineOf, type Project, Refusal, type SessionRow, within } from "@sb/protocol";
import type { Ctx, Outside } from "./env.ts";
import { standing } from "./machine.ts";

/** Проекты флота — из записей объекта флота, в момент вопроса. */
export const projects = (w: Pick<Outside, "platform">, fleet: string): Promise<Project[]> => within(w.platform.projects(fleet), CALL_MS, "объект флота не назвал проекты");

/** Сессии флота — из его картины, в момент вопроса. */
export const sessionsOf = (w: Pick<Outside, "platform">, fleet: string): Promise<SessionRow[]> => within(w.platform.sessions(fleet), CALL_MS, "платформа не назвала сессии");

/** Позывной корневой сессии проекта сейчас: номер — в записи проекта, позывной — в строке сессии. Корневой нет — undefined. */
export async function rootOf(w: Pick<Outside, "platform">, fleet: string, project: string): Promise<string | undefined> {
  const root = (await projects(w, fleet)).find((p) => p.id === project)?.root;
  return root && bySerial(await sessionsOf(w, fleet), root)?.callsign;
}

/** Достаёт ли человек до проекта: участник или админ флота. */
export const belongs = (p: Project, person: string, admin: boolean): boolean => admin || p.members.includes(person);

/** Проект есть, и пришедший — его участник или админ флота. Ответ — сам проект. Сессии отказ называет, из чего выбрать, — только её проекты; человеку перечень не нужен. */
export async function member(ctx: Pick<Ctx, "platform" | "fleet" | "who">, project: string): Promise<Project> {
  const all = await projects(ctx, ctx.fleet), own = (x: Project) => belongs(x, ctx.who.person, ctx.who.admin);
  const p = all.find((x) => x.id === project);
  if (!p) throw new Refusal("no_project", `проекта ${project} нет${kindOf(ctx.who.addr) === "session" ? `; ваши: ${all.filter(own).map((x) => `${x.id} — ${x.name}`).join(", ") || "ни одного"}` : ""}`);
  if (!own(p)) throw new Refusal("forbidden", `проект ${project} — не ваш`);
  return p;
}

/** Машина, которая ответит о проекте, — его участника или админа: текст его она читает из своего клона. Первой — та, где живут сессии проекта: клон у неё тёплый; иначе любая — ветку она получит. */
export async function machineFor(w: Pick<Outside, "platform">, fleet: string, { id, members }: Project): Promise<string> {
  const sessions = await sessionsOf(w, fleet);
  const warm = new Set(sessions.filter((s) => s.spec.project === id).map((s) => machineOf(s.callsign)));
  return standing(w, fleet, members, (m) => warm.has(m), "нет машины на связи: память проекта читает и пишет машина флота из своего клона");
}

/** Проект другой сессии — из картины флота в момент запроса; сессии нет или она вне проекта — undefined. Проект самой пришедшей несёт who. */
export const projectOf = async (w: Pick<Outside, "platform">, fleet: string, callsign: string): Promise<string | undefined> =>
  (await sessionsOf(w, fleet)).find((s) => s.callsign === callsign)?.spec.project;

/** Проект запроса: названный или проект сессии, которая пришла; пришедший — его участник. */
export async function projectFor(ctx: Ctx, named?: string): Promise<Project> {
  const project = named || ctx.who.project;
  if (!project) throw new Refusal("no_project", "назовите проект: project — номер из people_list");
  return member(ctx, project);
}

/** Кого из людей проекта зовут: список call определения, а не назван — все участники. Участников называет запись проекта в момент зова: кто из call проект
 *  покинул — того не зовут. */
export async function peopleIn(w: Pick<Outside, "platform" | "log">, fleet: string, project: string, call?: string[]): Promise<string[]> {
  const members = (await projects(w, fleet)).find((p) => p.id === project)?.members ?? [], gone = (call ?? []).filter((to) => !members.includes(to));
  if (gone.length) w.log.warn("человек не позван", { fleet, project, to: gone.join(", "), why: "не участник проекта" });
  return call ? call.filter((to) => members.includes(to)) : members;
}

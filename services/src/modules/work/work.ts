// Работа проекта: проект ведёт либо «Фабрика», либо «Мастерская» — это говорит запись проекта у объекта флота, и читается она здесь,
// в момент события. Соседняя служба (документы, сайты, ключи, входы) о системе проекта не знает: событие и просьбу она отдаёт сюда.
// У фабрики событие — правило входа по имени, просьба — тикет исполнителю. У мастерской адресного тикета нет: событие — тикет по ключу
// на доске событий её определения, просьба сессии — сообщение ей от службы, а не дошло — то же событие на доску.
// Словарь документов проекта — виды, места, теги, готовые просьбы — читается здесь же: из применённого определения ведущей системы.
// Своих записей у модуля нет.
import { type Dictionary, errFields, MEMORY_WRITERS, type FileIn, kindOf, type ProjectSystem, Refusal, workDictionary } from "@sb/protocol";
import { type Ctx, type Env, handle, type Module, type Outside } from "../../env.ts";
import { ask } from "../../machine.ts";
import { projectFor, projects } from "../../project.ts";
import * as factory from "../factory/contract.ts";
import * as workshop from "../workshop/contract.ts";

const NAME = "work";
/** Проект ведёт мастерская — по записи проекта в момент вопроса. */
const shop = async (w: Pick<Outside, "platform">, fleet: string, project: string): Promise<boolean> => (await projects(w, fleet)).find((p) => p.id === project)?.system === "workshop";

/** Событие службы на доску событий мастерской. Доски нет — строка журнала со словом и отказ no_rule дальше: служба читает его как «правила нет». */
async function posted(env: Env, w: Outside, fleet: string, e: { project: string; to?: string; key: string; text: string; people?: workshop.People; by: string; trace: string }): Promise<{ id: string; note: boolean }> {
  try {
    return await workshop.serviceEvent(env, w, fleet, e);
  } catch (x) {
    if (x instanceof Refusal && x.word === "no_rule") w.log.warn("событие службы не легло на доску мастерской", { module: NAME, fleet, project: e.project, key: e.key, by: e.by, word: x.word, why: x.why });
    throw x;
  }
}

/** Событие службы проекту. У фабрики — событие правила входа rule (key — его ключ); у мастерской — тикет по ключу subject на доске
 *  событий: people — его часть для людей (у фабрики заголовок тикета даёт правило). Ответ — номер тикета; note — событие легло в открытый
 *  тикет. Принять некому (правила нет, доска событий не названа) — отказ no_rule. */
export async function event(env: Env, w: Outside, fleet: string, e: { project: string; rule: string; subject: string; key?: string; text: string; people?: workshop.People; by: string; cause?: string; trace: string }): Promise<{ id: string; note: boolean }> {
  if (await shop(w, fleet, e.project)) return posted(env, w, fleet, { project: e.project, key: e.subject, text: e.text, people: e.people, by: e.by, trace: e.trace });
  return factory.event(env, w, fleet, { project: e.project, rule: e.rule, source: "name", key: e.key, text: e.text, by: e.by, cause: e.cause, trace: e.trace });
}

/** События службы проекту разом — о разных предметах одной причины (части документа, закреплённые одной записью). У мастерской — тикет
 *  по ключу subject на каждый предмет: разные предметы в один тикет не сходятся, повтор о том же — строка в его тикете. У фабрики —
 *  одно событие правила с нумерованным списком. Ответ — номер тикета каждого предмета, по порядку. */
export async function events(env: Env, w: Outside, fleet: string, e: { project: string; rule: string; items: { subject: string; text: string }[]; by: string; cause?: string; trace: string }): Promise<string[]> {
  if (!(await shop(w, fleet, e.project))) {
    const { id } = await factory.event(env, w, fleet, { project: e.project, rule: e.rule, source: "name", text: e.items.map((x, n) => `${n + 1}. ${x.text}`).join("\n"), by: e.by, cause: e.cause, trace: e.trace });
    return e.items.map(() => id);
  }
  const ids: string[] = [];
  for (const x of e.items) ids.push((await posted(env, w, fleet, { project: e.project, key: x.subject, text: x.text, by: e.by, trace: e.trace })).id);
  return ids;
}

/** Событие работы автора: положена версия документа или выложен сайт. У фабрики — тикеты проверок по правилам с этим событием;
 *  у мастерской — побудка ролей, назвавших событие в будильниках (wake.work): тикета нет. Событие идёт после записи: сбой системы
 *  проекта (определение не прочлось, платформа не назвала сессии) запись не отменяет и ответом автору не становится — строка журнала
 *  с причиной; повторов нет. */
export async function worked(env: Env, w: Outside, fleet: string, e: { project: string; when: "doc" | "site"; author: string; key: string; text: string; kind?: string; asks?: boolean; trace: string }): Promise<void> {
  try {
    if (await shop(w, fleet, e.project)) await workshop.worked(env, w, fleet, e);
    else await factory.worked(env, w, fleet, e);
  } catch (x) {
    w.log.warn("событие работы автора не дошло", { module: NAME, fleet, project: e.project, when: e.when, key: e.key, by: e.author, ...errFields(x) });
  }
}

/** Просьба службы исполнителю to. У фабрики — тикет ему (for — срок сессии; once — открытый тикет службы с ключом key получает текст
 *  заметкой); исполнитель не назван — отказ no_author. У мастерской: сессии — одно сообщение от службы, заголовок первой строкой, ответ —
 *  номер сообщения; роли — тикет по ключу subject на её первой доске; сессия сообщение не приняла (её нет, остановлена) или исполнитель
 *  не назван — тикет по ключу subject на доске событий; нет и её — отказ no_author. */
export async function raise(env: Env, w: Outside, fleet: string, i: { project: string; to?: string; title: string; text: string; subject: string; key?: string; for?: string; once?: boolean; by: string; trace: string }): Promise<{ id: string; note: boolean }> {
  if (!(await shop(w, fleet, i.project))) {
    if (i.to === undefined) throw new Refusal("no_author", `«${i.title}»: исполнитель не назван`);
    return factory.raise(env, w, fleet, { project: i.project, to: i.to, title: i.title, text: i.text, key: i.key, for: i.for, once: i.once, by: i.by, trace: i.trace });
  }
  const text = `${i.title}\n${i.text}`;
  let lost = "исполнитель не назван";
  if (kindOf(i.to) === "session") {
    const r = await ask(w, fleet, i.trace, i.by, { type: "message", to: i.to!, text });
    if (r.ok) return { id: (r.result as { uuid?: string } | undefined)?.uuid ?? i.trace, note: false };
    lost = `сессия ${i.to} сообщение не приняла (${r.why})`;
  }
  try {
    return await posted(env, w, fleet, { project: i.project, to: i.to, key: i.subject, text, by: i.by, trace: i.trace });
  } catch (x) {
    if (!(x instanceof Refusal) || x.word !== "no_rule") throw x;
    throw new Refusal("no_author", `«${i.title}»: ${lost}, и на доску событий не легло — ${x.why}`);
  }
}

/** Адрес с секретом у проекта: пришедший — его участник, и такое имя есть — правило входа фабрики или роль мастерской. Ответ — проект. */
export async function hookable(ctx: Ctx, named: string | undefined, name: string): Promise<string> {
  return (await projectFor(ctx, named)).system === "workshop" ? workshop.hookable(ctx, named, name) : factory.hookable(ctx, named, name);
}

/** Событие на адрес с секретом: мастерской — роли с этим адресом (тикет по ключу, строка в тикеты по ссылкам, побудка), фабрике —
 *  правилу входа с этим именем. Файлы берёт только фабрика: files зовётся у неё. Ответ — номер тикета, если событие легло в тикет. */
export async function hooked(env: Env, w: Outside, fleet: string, e: { project: string; name: string; key?: string; text: string; links?: string[]; files: () => Promise<FileIn[]>; by: string; trace: string }): Promise<{ id?: string }> {
  if (await shop(w, fleet, e.project)) return workshop.hooked(env, w, fleet, { project: e.project, name: e.name, key: e.key, text: e.text, links: e.links, by: e.by, trace: e.trace });
  const got = await factory.event(env, w, fleet, { project: e.project, rule: e.name, source: "hook", key: e.key, text: e.text, files: await e.files(), by: e.by, trace: e.trace });
  return { id: got.id };
}

/** Словарь документов проекта: виды, места, теги и готовые просьбы из применённого определения системы, которая ведёт проект сейчас.
 *  Определение у неё не применено — словарь пуст. Копии нет: читается запись применённого в момент вопроса. */
export async function dictionary(env: Env, w: Pick<Outside, "platform">, fleet: string, project: string): Promise<Dictionary & { system: ProjectSystem }> {
  const system: ProjectSystem = (await shop(w, fleet, project)) ? "workshop" : "factory";
  const def = system === "workshop" ? (await workshop.definition(env, fleet, project))?.def : await factory.definition(env, fleet, project);
  // список пишущих память называет определение мастерской; у фабрики и неприменённого определения — список флота из договора
  const writers = system === "workshop" ? (def as { writers?: string[] } | undefined)?.writers : undefined;
  return { system, kinds: def?.kinds ?? [], places: def?.places ?? [], tags: def?.tags ?? [], asks: def?.asks ?? [], writers: writers ?? MEMORY_WRITERS };
}

export const work: Module = {
  name: NAME,
  handlers: [handle(workDictionary, async (i, ctx) => dictionary(ctx.env, ctx, ctx.fleet, (await projectFor(ctx, i.project)).id))],
};

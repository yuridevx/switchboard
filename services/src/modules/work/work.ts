// Работа проекта: какая у него модель — мастерская или Верфь — и один вход для тех, кому модель не важна: соседи по службам, машина, страница, сервер
// инструментов. Модель у проекта одна; нигде больше это не записано. Модели записывают себя сюда при загрузке — ни о них, ни они друг о друге не знают.
import { bySerial, changedWhat, type Dictionary, errFields, type InputOf, kindOf, machineOf, type OutputOf, Refusal, type WsOutcome, type WsWhen, workDictionary, workGive, workOwes, workTurn } from "@sb/protocol";
import { changed, type Ctx, type Env, handle, type Module, outside, type Outside } from "../../env.ts";
import { ask } from "../../machine.ts";
import { projectFor, sessionsOf } from "../../project.ts";
import { records } from "../../records.ts";
import type { PrEvent } from "../github/contract.ts";
import type { Measured } from "./source.ts";

const NAME = "work";
// модель проекта: строки нет — мастерская
const SCHEMA = ["CREATE TABLE IF NOT EXISTS models (project TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL)"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

/** Что событие службы говорит людям: заголовок, суть и условие готовности — без путей и имён секций. */
export type People = { title: string; gist: string; ready: string };
/** Событие службы: повтор ключа, пока его работа открыта, — строка в ней же. to — кому из проекта оно названо. */
export type ServiceEvent = { project: string; to?: string; key: string; text: string; people?: People; by: string; trace: string };
/** Событие на адрес с секретом. */
export type HookEvent = { project: string; name: string; key?: string; text: string; links?: string[]; by: string; trace: string };
/** Автор положил работу: запись памяти или сайт. */
export type Worked = { project: string; when: "doc" | "site"; author: string; text: string; kind?: string; trace: string };
/** Работа прежней модели для переезда и чтения прежнего номера: from — номер, end — чем кончилась, нет — открыта. holder и asker — постоянные номера сессий или
 *  адрес человека; passes — сколько раз поручение передали, возврат тоже: 0 — ожидание себе; human — ждёт человека; question — его спросила сессия, хотя бы её уже и не было; news — что сказали держательнице, а она ещё не слышала; lines — хронология. */
export type Past = {
  from: string; title: string; gist: string; ready: string; machine: string; links: string[]; board: string; by: string; since: number; moved: number; end?: WsOutcome; holder?: string; asker?: string; passes?: number; human?: boolean; question?: boolean; news?: string; urgent?: boolean; key?: string;
  term?: { at: number; or: string; when?: WsWhen }; lines: { at: number; by: string; text: string; sys?: boolean }[];
};
/** Строка ящика: role — событие, ждавшее побудки этой роли, — тикета у него нет; to — ждала она саму сессию, её номер; пусто — корневую. */
export type Held = { key: string; text: string; role?: string; to?: string };
/** Открытое прежней модели разом; gone — номера, которые переезд уже закрыл; seal — метка прочитанного: закрыть можно только его. */
export type Leaving = { open: Past[]; held: Held[]; gone: string[]; paused: boolean; seal: string };

/** Число снято: was — прежний снимок, raw — ответ меры целиком. */
export type Counted = { name: string; was: { value: number | null; out: boolean } | null; value: number; out: boolean; raw: string; now: number };
/** Чьё о числе открытое дело: номер, кто его держит; holds — раньше этого часа оно не закроется. */
export type About = { ticket?: string; holder?: string; holds?: number };
/** Числа проекта глазами книги метрик: что снимать и кому сказать. */
export type Numbers = {
  def: Measured; sha?: string; /** позывные работников ролей — параметр готовых мер */ workers: string[]; measure?: (name: string) => string | undefined;
  /** Что следует из снимка, решает модель; store — записать его: мастерская зовёт после своих дел — сорвались, и переход повторит следующий проход, — а Верфь до них:
   *  её проход читает уже записанное. crossed — число перешло через цель; data — в строку истории */
  counted(n: Counted, store: () => Promise<unknown>): Promise<{ crossed: boolean; data?: Record<string, unknown> }>;
  /** мера сказала «рано» */
  early(name: string): Promise<void>;
  about(): Promise<Map<string, About>>;
};

/** Модель работы проекта: что от неё нужно остальным. */
export type Model = {
  name: "workshop" | "yard";
  event(env: Env, w: Outside, fleet: string, e: ServiceEvent): Promise<{ id: string; note: boolean }>;
  /** есть ли у проекта адрес с таким именем: нет — отказ no_rule */
  hookable(env: Env, w: Outside, fleet: string, project: string, name: string): Promise<void>;
  hooked(env: Env, w: Outside, fleet: string, e: HookEvent): Promise<{ id?: string }>;
  pr(env: Env, w: Outside, fleet: string, project: string, e: PrEvent, trace: string): Promise<void>;
  /** автор положил работу; модель, которой это не нужно, не слушает */
  worked?(env: Env, w: Outside, fleet: string, e: Worked): Promise<void>;
  dictionary(env: Env, w: Outside, fleet: string, project: string): Promise<Dictionary>;
  /** live — для прохода меры: модель стоит — null */
  numbers(env: Env, w: Outside, fleet: string, project: string, live: boolean): Promise<Numbers | null>;
  turn(ctx: Ctx, i: InputOf<typeof workTurn>): Promise<{ words?: string }>;
  give(ctx: Ctx, i: InputOf<typeof workGive>): Promise<{ id: string }>;
  owes(ctx: Ctx, i: InputOf<typeof workOwes>): Promise<OutputOf<typeof workOwes>>;
};
const MODELS = new Map<string, Model>();
export function model(m: Model): void {
  if (MODELS.has(m.name)) throw new Error(`модель ${m.name} уже записана`);
  MODELS.set(m.name, m);
}
/** Модель проекта — именем. */
export const active = async (env: Env, fleet: string, project: string): Promise<Model["name"]> => ((await db(env, fleet).first<{ name: Model["name"] }>("SELECT name FROM models WHERE project = ?", project))?.name ?? "workshop");
const of = async (env: Env, fleet: string, project: string): Promise<Model> => MODELS.get(await active(env, fleet, project))!;
/** Мастерская при переезде проекта с неё: прочесть открытое; закрыть прочитанное — moved: прежний номер → новый — вместе с её определением и часами, если с чтения
 *  ничего не сменилось (нет — false); один прежний тикет по номеру. Записывает себя она сама: Верфь о ней не знает. */
export type Former = { leaving(ctx: Ctx, project: string): Promise<Leaving>; close(ctx: Ctx, project: string, seal: string, moved: ReadonlyMap<string, string>): Promise<boolean>; past(env: Env, fleet: string, project: string, id: string): Promise<Past | undefined> };
let FORMER: Former | undefined;
export const formerBy = (f: Former): void => void (FORMER = f);
export const former = (): Former => FORMER!;
/** Сколько на Верфи открытых дел: пока есть, проект на мастерскую не вернуть. */
let OPEN: (env: Env, fleet: string, project: string) => Promise<number> = async () => 0;
export const openBy = (read: typeof OPEN): void => void (OPEN = read);
export const openOn = (env: Env, fleet: string, project: string): Promise<number> => OPEN(env, fleet, project);
/** Проект перешёл на модель name: с этого мига события соседей ложатся уже ей. */
export async function become(ctx: Ctx, project: string, name: Model["name"]): Promise<void> {
  const d = db(ctx.env, ctx.fleet);
  await (name === "workshop" ? d.run("DELETE FROM models WHERE project = ?", project) : d.run("INSERT OR REPLACE INTO models (project, name, at, by) VALUES (?, ?, ?, ?)", project, name, Date.now(), ctx.who.addr));
  await changed(ctx, NAME, changedWhat("model", project));
}
/** Проект на другой модели, а позвали эту, — отказ словами о том, что звать. */
export async function here(env: Env, fleet: string, project: string, name: Model["name"], instead: () => Promise<string>): Promise<void> {
  if ((await active(env, fleet, project)) !== name) throw new Refusal("other_model", await instead());
}

/* ===== Соседям по службам ===== */

export const event = async (env: Env, w: Outside, fleet: string, e: ServiceEvent) => (await of(env, fleet, e.project)).event(env, w, fleet, e);
/** Событие идёт после записи работы: сбой её не отменяет и ответом автору не становится — строка журнала; повторов нет. */
export const worked = async (env: Env, w: Outside, fleet: string, e: Worked): Promise<void> => {
  try { await (await of(env, fleet, e.project)).worked?.(env, w, fleet, e); } catch (x) {
    w.log.warn("событие работы автора не дошло", { module: NAME, fleet, project: e.project, when: e.when, text: e.text, by: e.author, ...errFields(x) });
  }
};
export const hooked = async (env: Env, w: Outside, fleet: string, e: HookEvent) => (await of(env, fleet, e.project)).hooked(env, w, fleet, e);
/** Адрес с секретом: пришедший — участник проекта, и адрес с таким именем у проекта есть. */
export async function hookable(ctx: Ctx, named: string | undefined, name: string): Promise<string> {
  const { id } = await projectFor(ctx, named);
  await (await of(ctx.env, ctx.fleet, id)).hookable(ctx.env, outside(ctx), ctx.fleet, id, name);
  return id;
}
/** Событие запроса на слияние — каждому проекту флота; модели проектов — одним чтением на всех. */
export async function prEvent(env: Env, w: Outside, fleet: string, ids: string[], e: PrEvent, trace: string): Promise<void> {
  const names = new Map((await db(env, fleet).all<{ project: string; name: Model["name"] }>("SELECT project, name FROM models")).map((x) => [x.project, x.name]));
  for (const id of ids) await MODELS.get(names.get(id) ?? "workshop")!.pr(env, w, fleet, id, e, trace);
}
/** Просьба службы исполнителю to: сессии — одно сообщение от службы, заголовок первой строкой, ответ — номер сообщения. Сессия его не приняла (её нет, остановлена, работает уже не в этом проекте — сверяет машина),
 *  названа не она или никто — событие проекту по ключу subject; не принял и он — отказ no_author. */
export async function raise(env: Env, w: Outside, fleet: string, i: { project: string; to?: string; title: string; text: string; subject: string; by: string; trace: string }): Promise<{ id: string; note: boolean }> {
  const text = `${i.title}\n${i.text}`;
  let lost = "исполнитель не назван";
  if (kindOf(i.to) === "session") {
    const r = await ask(w, fleet, i.trace, i.by, { type: "message", to: i.to!, project: i.project, text });
    if (r.ok) return { id: (r.result as { uuid?: string } | undefined)?.uuid ?? i.trace, note: false };
    lost = `сессия ${i.to} сообщение не приняла (${r.why})`;
  }
  try {
    return await event(env, w, fleet, { project: i.project, to: i.to, key: i.subject, text, by: i.by, trace: i.trace });
  } catch (x) {
    if (!(x instanceof Refusal) || x.word !== "no_rule") throw x;
    throw new Refusal("no_author", `«${i.title}»: ${lost}, и на доску событий не легло — ${x.why}`);
  }
}

/** Числа проекта — книге. */
export const numbersOf = async (env: Env, w: Outside, fleet: string, project: string, live = false): Promise<Numbers | null> => (await of(env, fleet, project)).numbers(env, w, fleet, project, live);
/** Снимок числа глазами модели: значение и час, вне цели ли, когда переходило через цель; quiet — почему мера молчит, early — сказала «рано»; parts — предметы, от худшего. */
export type Shot = { value?: number; at?: number; out?: boolean; crossed?: number; quiet?: string; early?: true; parts?: { key: string; value: number; at: number; out: boolean }[] };
let SHOTS: (env: Env, fleet: string, project: string) => Promise<Map<string, Shot>> = async () => new Map();
/** Снимки даёт книга: она уже зависит от работы проекта, обратный импорт — круг. */
export const shotsBy = (read: typeof SHOTS): void => void (SHOTS = read);
export const shots = (env: Env, fleet: string, project: string): Promise<Map<string, Shot>> => SHOTS(env, fleet, project);

/* ===== Машине и странице ===== */

/** О сессии говорит её машина; у убранной позывного в картине уже нет. */
export function sameMachine(ctx: Ctx, callsign: string | undefined): void {
  if (callsign && machineOf(callsign) !== machineOf(ctx.who.addr)) throw new Refusal("forbidden", `о сессии ${callsign} говорит её машина`);
}

export const work: Module = {
  name: NAME,
  async gone(env, _w, fleet, project) { await db(env, fleet).run("DELETE FROM models WHERE project = ?", project); },
  handlers: [
    handle(workDictionary, async (i, ctx) => { const { id } = await projectFor(ctx, i.project); return (await of(ctx.env, ctx.fleet, id)).dictionary(ctx.env, outside(ctx), ctx.fleet, id); }),
    // спрашивают на каждом ходе, а картину модель читает, только когда за сессией что-то есть: чью сессию назвали, сверяет она (sameMachine)
    handle(workTurn, async (i, ctx) => (await of(ctx.env, ctx.fleet, i.project)).turn(ctx, i)),
    // задачу дочери даёт её машина; что обе из этого проекта, сверяет модель: картину она читает сама
    handle(workGive, async (i, ctx) => { const { id } = await projectFor(ctx, i.project); sameMachine(ctx, i.to); return (await of(ctx.env, ctx.fleet, id)).give(ctx, i); }),
    handle(workOwes, async (i, ctx) => { const { id } = await projectFor(ctx, i.project); sameMachine(ctx, bySerial(await sessionsOf(ctx, ctx.fleet), i.serial)?.callsign); return (await of(ctx.env, ctx.fleet, id)).owes(ctx, i); }),
  ],
};

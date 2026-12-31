// Работа проекта — один вход для тех, кому не важно, как она устроена: соседи по службам, машина, страница. Кто её ведёт, зовётся моделью: модель — мастерская, она записывает
// себя сюда при загрузке, и ни о ней этот модуль, ни соседи не знают.
import { bySerial, type Dictionary, type InputOf, kindOf, machineOf, type OutputOf, Refusal, workDictionary, workGive, workOwes, workTurn } from "@sb/protocol";
import { type Ctx, type Env, handle, type Module, outside, type Outside } from "../../env.ts";
import { ask } from "../../machine.ts";
import { projectFor, sessionsOf } from "../../project.ts";
import type { PrEvent } from "../github/contract.ts";
import type { Measured } from "./source.ts";

/** Что событие службы говорит людям: заголовок, суть и условие готовности — без путей и имён секций. */
export type People = { title: string; gist: string; ready: string };
/** Событие службы: повтор ключа, пока его работа открыта, — строка в ней же. to — кому из проекта оно названо. */
export type ServiceEvent = { project: string; to?: string; key: string; text: string; people?: People; by: string; trace: string };
/** Событие на адрес с секретом. */
export type HookEvent = { project: string; name: string; key?: string; text: string; links?: string[]; by: string; trace: string };
/** Автор положил работу: запись памяти или сайт. */
export type Worked = { project: string; when: "doc" | "site"; author: string; text: string; kind?: string; trace: string };
/** Число снято: was — прежний снимок, raw — ответ меры целиком. */
export type Counted = { name: string; was: { value: number | null; out: boolean } | null; value: number; out: boolean; raw: string; now: number };
/** Чьё о числе открытое дело: номер, кто его держит; holds — раньше этого часа оно не закроется. */
export type About = { ticket?: string; holder?: string; holds?: number };
/** Числа проекта глазами книги метрик: что снимать и кому сказать. */
export type Numbers = {
  def: Measured; sha?: string; /** позывные работников ролей — параметр готовых мер */ workers: string[]; measure?: (name: string) => string | undefined;
  /** Что следует из снимка, решает модель; store — записать его: зовёт она его после своих дел — сорвались, и переход повторит следующий проход. crossed — число перешло через цель; data — в строку истории */
  counted(n: Counted, store: () => Promise<unknown>): Promise<{ crossed: boolean; data?: Record<string, unknown> }>;
  /** мера сказала «рано» */
  early(name: string): Promise<void>;
  about(): Promise<Map<string, About>>;
};

/** Модель работы проекта: что от неё нужно остальным. */
export type Model = {
  name: string;
  event(env: Env, w: Outside, fleet: string, e: ServiceEvent): Promise<{ id: string; note: boolean }>;
  /** есть ли у проекта адрес с таким именем: нет — отказ no_rule */
  hookable(env: Env, w: Outside, fleet: string, project: string, name: string): Promise<void>;
  hooked(env: Env, w: Outside, fleet: string, e: HookEvent): Promise<{ id?: string }>;
  pr(env: Env, w: Outside, fleet: string, project: string, e: PrEvent, trace: string): Promise<void>;
  worked(env: Env, w: Outside, fleet: string, e: Worked): Promise<void>;
  dictionary(env: Env, w: Outside, fleet: string, project: string): Promise<Dictionary>;
  /** live — для прохода меры: модель стоит — null */
  numbers(env: Env, w: Outside, fleet: string, project: string, live: boolean): Promise<Numbers | null>;
  turn(ctx: Ctx, i: InputOf<typeof workTurn>): Promise<{ words?: string }>;
  give(ctx: Ctx, i: InputOf<typeof workGive>): Promise<{ id: string }>;
  owes(ctx: Ctx, i: InputOf<typeof workOwes>): Promise<OutputOf<typeof workOwes>>;
};
let MODEL: Model | undefined;
export function model(m: Model): void {
  if (MODEL) throw new Error(`модель работы уже записана: ${MODEL.name}, вторая — ${m.name}`);
  MODEL = m;
}
const of = (): Model => MODEL!;

/* ===== Соседям по службам ===== */

export const event = (env: Env, w: Outside, fleet: string, e: ServiceEvent) => of().event(env, w, fleet, e);
export const worked = (env: Env, w: Outside, fleet: string, e: Worked): Promise<void> => of().worked(env, w, fleet, e);
export const hooked = (env: Env, w: Outside, fleet: string, e: HookEvent) => of().hooked(env, w, fleet, e);
/** Адрес с секретом: пришедший — участник проекта, и адрес с таким именем у проекта есть. */
export async function hookable(ctx: Ctx, named: string | undefined, name: string): Promise<string> {
  const { id } = await projectFor(ctx, named);
  await of().hookable(ctx.env, outside(ctx), ctx.fleet, id, name);
  return id;
}
/** Событие запроса на слияние — каждому проекту флота. */
export async function prEvent(env: Env, w: Outside, fleet: string, ids: string[], e: PrEvent, trace: string): Promise<void> {
  for (const id of ids) await of().pr(env, w, fleet, id, e, trace);
}
/** Просьба службы исполнителю to: сессии — одно сообщение от службы, заголовок первой строкой, ответ — номер сообщения. Сессия его не приняла (её нет, остановлена),
 *  названа не она или никто — событие проекту по ключу subject; не принял и он — отказ no_author. */
export async function raise(env: Env, w: Outside, fleet: string, i: { project: string; to?: string; title: string; text: string; subject: string; by: string; trace: string }): Promise<{ id: string; note: boolean }> {
  const text = `${i.title}\n${i.text}`;
  let lost = "исполнитель не назван";
  if (kindOf(i.to) === "session") {
    const r = await ask(w, fleet, i.trace, i.by, { type: "message", to: i.to!, text });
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
export const numbersOf = (env: Env, w: Outside, fleet: string, project: string, live = false): Promise<Numbers | null> => of().numbers(env, w, fleet, project, live);
/** Снимок числа глазами модели: значение — его нет, пока число не снято, — и вне цели ли. */
export type Shot = { value?: number; out?: boolean };
let SHOTS: (env: Env, fleet: string, project: string) => Promise<Map<string, Shot>> = async () => new Map();
/** Снимки даёт книга: она уже зависит от работы проекта, обратный импорт — круг. */
export const shotsBy = (read: typeof SHOTS): void => void (SHOTS = read);
export const shots = (env: Env, fleet: string, project: string): Promise<Map<string, Shot>> => SHOTS(env, fleet, project);

/* ===== Машине и странице ===== */

/** О сессии говорит её машина; у убранной позывного в картине уже нет. */
export function sameMachine(ctx: Ctx, callsign: string | undefined): void {
  if (callsign && machineOf(callsign) !== machineOf(ctx.who.addr)) throw new Refusal("forbidden", `о ходе ${callsign} говорит её машина`);
}

export const work: Module = {
  name: "work",
  handlers: [
    handle(workDictionary, async (i, ctx) => { const { id } = await projectFor(ctx, i.project); return of().dictionary(ctx.env, outside(ctx), ctx.fleet, id); }),
    // спрашивают на каждом ходе, а картину модель читает, только когда за сессией что-то есть: чью сессию назвали, сверяет она (sameMachine)
    handle(workTurn, (i, ctx) => of().turn(ctx, i)),
    handle(workGive, async (i, ctx) => { await projectFor(ctx, i.project); return of().give(ctx, i); }),
    handle(workOwes, async (i, ctx) => { await projectFor(ctx, i.project); sameMachine(ctx, bySerial(await sessionsOf(ctx, ctx.fleet), i.serial)?.callsign); return of().owes(ctx, i); }),
  ],
};

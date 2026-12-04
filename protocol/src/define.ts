// Договор — это код: запрос описан один раз, со схемой ввода и ответа. Им пользуются страница, Host, службы, сервер MCP и скрипты.
import { z } from "zod";

/** Куда идёт запрос: сессии, машине (Host), keeper машины, службе, объекту флота или посреднику машины — proxy: такой запрос шлёт только Host
 *  по местному каналу, через вход служб он не ходит. */
export type Target = "session" | "machine" | "keeper" | "service" | "fleet" | "proxy";

export interface RequestDef<I = unknown, O = unknown> {
  kind: "request";
  name: string;
  /** модуль-хозяин: у имени один хозяин */
  owner: string;
  target: Target;
  /** только админ флота */
  admin?: boolean;
  /** только машина (Host или Keeper своим пропуском) */
  machineOnly?: boolean;
  /** только устройство человека: пропуск машины и сессия от её имени не проходят */
  deviceOnly?: boolean;
  /** только владелец машины адресата или админ флота */
  ownerOnly?: boolean;
  /** без пропуска (приём приглашения) */
  open?: boolean;
  /** подсказка отказа not_session, когда адресат — человек или устройство: чем писать человеку вместо этого запроса */
  toPerson?: string;
  /** описание для модели: запрос с ним — инструмент сервера MCP. Шаблон: что делает · когда брать · поля · что вернётся · отказы */
  tool?: string;
  /** пример вызова инструмента: проходит схему ввода без потерь — это проверяет тест договора; модель видит его строкой «Пример: {…}» */
  example?: unknown;
  /** запрос только читает: сервер MCP ставит инструменту пометку «только чтение». Пишет хозяин запроса, из имени не выводится */
  reads?: boolean;
  /** ответ собран ещё из записей этих модулей: их изменение делает его устаревшим так же, как изменение у хозяина */
  uses?: string[];
  input: z.ZodType<I>;
  output: z.ZodType<O>;
}

/** Кадр договора: имя, хозяин и форма — тип P. Схемы у кадра нет: его шлёт своя часть, приёмник форму не сверяет. */
export interface FrameDef<P = unknown> {
  kind: "frame";
  name: string;
  owner: string;
  /** форма кадра — только тип, значения нет */
  readonly form?: P;
}
/** Кадр с границы доверия: приёмник сверяет его схемой payload. Схема есть только у кадра, чей приёмник её зовёт. */
export interface CheckedFrameDef<P = unknown> extends FrameDef<P> {
  payload: z.ZodType<P>;
}

export type AnyDef = RequestDef<any, any> | FrameDef<any>;

const all = new Map<string, AnyDef>();

function add<D extends AnyDef>(d: D): D {
  const was = all.get(d.name);
  if (was) throw new Error(`имя ${d.name} уже у ${was.owner}, второй хозяин — ${d.owner}`);
  all.set(d.name, d);
  return d;
}

export function request<I, O>(
  name: string,
  d: { owner: string; target: Target; admin?: boolean; machineOnly?: boolean; deviceOnly?: boolean; ownerOnly?: boolean; open?: boolean; toPerson?: string; tool?: string; example?: unknown; reads?: boolean; uses?: string[]; input: z.ZodType<I>; output: z.ZodType<O> },
): RequestDef<I, O> {
  return add({ kind: "request", name, ...d });
}

export function frame<P>(name: string, d: { owner: string; payload: z.ZodType<P> }): CheckedFrameDef<P>;
export function frame<P>(name: string, d: { owner: string }): FrameDef<P>;
export function frame<P>(name: string, d: { owner: string; payload?: z.ZodType<P> }): FrameDef<P> {
  return add({ kind: "frame", name, ...d });
}

/** Все имена договора. */
export const contract = {
  get: (name: string): AnyDef | undefined => all.get(name),
  request: (name: string): RequestDef | undefined => {
    const d = all.get(name);
    return d && d.kind === "request" ? d : undefined;
  },
  all: (): AnyDef[] => [...all.values()],
  tools: (): RequestDef[] => [...all.values()].filter((d): d is RequestDef => d.kind === "request" && !!d.tool),
};

/** Предел Claude Code на описание инструмента: длиннее — обрезает молча. */
export const TOOL_TEXT_MAX = 4096;
/** Описание инструмента для модели: текст хозяина и пример вызова из договора. */
export const toolText = (d: RequestDef): string => (d.example === undefined ? d.tool! : `${d.tool}
Пример: ${JSON.stringify(d.example)}`);

/** Заголовок запроса к серверу инструментов флота: сколько байт объявлений инструментов (имя, описание, схема входа) примет харнес клиента.
 *  Харнес с таким пределом инструменты сверх него модели молча не объявляет — сервер укладывает в предел все, укорачивая длинные описания. */
export const TOOLS_BUDGET = "x-sb-tools-budget";

export type InputOf<D> = D extends RequestDef<infer I, any> ? I : never;
export type OutputOf<D> = D extends RequestDef<any, infer O> ? O : never;

/* Общие схемы адресов */
export const Callsign = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}@[a-z0-9][a-z0-9_-]{0,62}$/i, "позывной вида site@laptop");
export const MachineAddr = z.string().regex(/^@[a-z0-9][a-z0-9_-]{0,62}$/i, "машина вида @laptop");
export const KeeperAddr = z.string().regex(/^\.keeper@[a-z0-9][a-z0-9_-]{0,62}$/i, "keeper вида .keeper@laptop");
export const Person = z.string().regex(/^~[^\s@~]+@[^\s@~]+\.[^\s@~]+$/, "человек вида ~a@b.c");
export const Device = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}~[^\s@~]+@[^\s@~]+\.[^\s@~]+$/i, "устройство вида pult~a@b.c");
export const Name = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/i);
/** Имя сайта во флоте и адрес сайта, названный вручную: часть имени узла — строчные буквы, цифры и дефис. */
export const SiteName = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/, "имя сайта: строчные латинские буквы, цифры и дефис, до 40 знаков");
export const Empty = z.object({});
export const Done = z.object({}).loose();
export { z };

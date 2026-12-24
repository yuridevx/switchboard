// Договор — это код: запрос описан один раз, со схемой ввода и ответа. Им пользуются страница, Host, службы, сервер MCP и скрипты.
import { z } from "zod";
import { type AddrKind, keeperAddr, kindOf, machineOf, NAME } from "./frame.ts";

/** Куда идёт запрос: сессии, машине (Host), keeper машины, службе, объекту флота, проекту или посреднику машины — proxy: такой запрос шлёт только
 *  Host по местному каналу, через вход служб он не ходит. О проекте (поле project, адресата нет) отвечает любая машина на связи: вход служб сверяет,
 *  что спросил его участник, выбирает машину и передаёт запрос её Host от имени спросившего — сам Host участия не сверяет. */
export type Target = "session" | "machine" | "keeper" | "service" | "fleet" | "project" | "proxy";

/** Адрес доставки запроса на машину по его цели: запрос Keeper идёт части `.keeper@машина`, какой бы адрес этой машины ни назвал
 *  вызывающий (скрипты зовут машину: `@laptop`); остальное — как названо. Платформа выбирает соединение по виду адреса. */
export function deliverTo(target: Target, to: string): string {
  const machine = target === "keeper" ? machineOf(to) : null;
  return machine ? keeperAddr(machine) : to;
}

/** N — имя буквой в букву, оно в типе: словарь страницы (web/src/lib/asks.ts) сверяет с ним сборка. */
export interface RequestDef<I = unknown, O = unknown, N extends string = string> {
  kind: "request";
  name: N;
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
  /** будит спящий заказанный компьютер: ложится в ожидание, ответ — queued, адресату уходит, когда компьютер на связи. Без пометки спящему — отказ asleep */
  wakes?: true;
  /** запрос хозяина, который исполнит этот, когда адресат — человек: вход служб ведёт к нему */
  toPerson?: string;
  /** описание для модели: запрос с ним — инструмент сервера MCP. Шаблон: что делает · когда брать · поля · что вернётся · отказы */
  tool?: string;
  /** пример вызова инструмента: проходит схему ввода без потерь — это проверяет тест договора; модель видит его строкой «Пример: {…}» */
  example?: unknown;
  /** поля ввода, которых модель не видит: их ставит не она. Среди них to — запрос только о себе: адрес сервер инструментов берёт из пропуска, а Host
   *  отвечает лишь самой сессии, другим — not_self */
  hidden?: string[];
  /** имена инструментов, вместо которых теперь этот, и слова замены: ими отвечает сервер инструментов сессии, которая помнит прежнее имя */
  replaces?: Record<string, string>;
  /** поля ввода — секреты (токен, пароль): в запись разговора о вызове инструмента их значения не идут — там стоит отметка, что значение было */
  secret?: string[];
  /** запрос только читает и ничего о спросившем не записывает: сервер MCP ставит инструменту пометку «только чтение», а снимок страницы (page.look) пускает его от имени просящего. Пишет хозяин запроса, из имени не выводится */
  reads?: boolean;
  /** инструмент объявлен модели сразу: прочие Claude Code и agy называют только именем, и первый вызов стоит шага за описанием. Цена — описание
   *  в каждом запросе к модели, поэтому отметка — только у того, что зовут почти все: неделя 16–23 дек. 2026: на эти четыре пришлось 85–88 % вызовов инструментов флота у каждого харнеса */
  atHand?: true;
  /** список ответа, который сервер инструментов укорачивает, когда ответ не входит в ход модели (ANSWER_MAX, ANSWER_BUDGET): уходят старые строки, а при чтении вперёд
   *  по after — новые, и cut говорит, что вошло не всё. oldFirst — строки идут от старых к новым; beside — список при нём: after его строки — место (seq)
   *  строки главного, за которой она стоит */
  long?: { list: string; oldFirst?: true; beside?: string };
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

export function request<I, O, N extends string>(
  name: N,
  d: Omit<RequestDef<I, O>, "kind" | "name">,
): RequestDef<I, O, N> {
  return add({ kind: "request", name, ...d });
}

export function frame<P>(name: string, d: { owner: string; payload: z.ZodType<P> }): CheckedFrameDef<P>;
export function frame<P>(name: string, d: { owner: string }): FrameDef<P>;
export function frame<P>(name: string, d: { owner: string; payload?: z.ZodType<P> }): FrameDef<P> {
  return add({ kind: "frame", name, ...d });
}

/** Отметка на месте значения-секрета в записи разговора: значение было, каким — запись не хранит. */
export const SECRET_MARK = "•••";
/** Вход вызова инструмента флота для записи разговора: значения полей-секретов запроса заменены отметкой. tool — имя инструмента у сервера
 *  флота (имя запроса с «_» вместо точки). Инструмент не флота или без секретов — вход как есть. */
export function unsecret(tool: string | undefined, input: Record<string, unknown>): Record<string, unknown> {
  const def = [...all.values()].find((d): d is RequestDef => d.kind === "request" && !!d.secret && toolName(d.name) === tool);
  const named = def?.secret!.filter((k) => input[k] !== undefined && input[k] !== null) ?? [];
  return named.length ? { ...input, ...Object.fromEntries(named.map((k) => [k, SECRET_MARK])) } : input;
}

/** Все имена договора. */
export const contract = {
  request: (name: string): RequestDef | undefined => {
    const d = all.get(name);
    return d && d.kind === "request" ? d : undefined;
  },
  all: (): AnyDef[] => [...all.values()],
  tools: (): RequestDef[] => [...all.values()].filter((d): d is RequestDef => d.kind === "request" && !!d.tool),
};

/** Предел Claude Code на описание инструмента: длиннее — обрезает молча. */
export const TOOL_TEXT_MAX = 4096;
/** Имя инструмента у сервера флота — имя запроса с «_» вместо точки; и обратно: чей это инструмент. */
export const toolName = (request: string) => request.replaceAll(".", "_");
export const toolDef = (tool?: string): RequestDef | undefined => contract.tools().find((d) => toolName(d.name) === tool);
/** Описание инструмента для модели: текст хозяина и пример вызова из договора — без полей, которых модель не видит. */
export const toolText = (d: RequestDef): string => (d.example === undefined ? d.tool! : `${d.tool}
Пример: ${JSON.stringify(Object.fromEntries(Object.entries(d.example as object).filter(([k]) => !d.hidden?.includes(k))))}`);

/** Ответ инструмента, который модель получает текстом хода, — не длиннее, знаков: длиннее Claude Code кладёт в файл (рабочий флот, 8 дней до 23 дек. 2026:
 *  813 таких ответов, самый короткий — 50 262 знака). Строки списка сверх предела сервер инструментов не отдаёт. */
export const ANSWER_MAX = 50_000;
/** Заголовок запроса к серверу инструментов флота: предел ответа у харнеса клиента, который считает его не знаками, — байт ответа строкой JSON.
 *  Что сверх предела, такой харнес вырезает сам, и ответ модели приходит обрывком. */
export const ANSWER_BUDGET = "x-sb-answer-budget";

/** Заголовок запроса к серверу инструментов флота: сколько байт объявлений инструментов (имя, описание, схема входа) примет харнес клиента.
 *  Харнес с таким пределом инструменты сверх него модели молча не объявляет — сервер укладывает в предел все, укорачивая длинные описания. */
export const TOOLS_BUDGET = "x-sb-tools-budget";
/** Заголовок того же запроса: инструменты, которых харнес сессии не умеет, через запятую — модели они не объявляются. Называет их Host по записи движка. */
export const TOOLS_LACK = "x-sb-tools-lack";

export type InputOf<D> = D extends RequestDef<infer I, any> ? I : never;
export type OutputOf<D> = D extends RequestDef<any, infer O> ? O : never;

/* Общие схемы адресов: грамматика адреса одна — правило kindOf; схема только спрашивает его вид */
const addr = (kind: AddrKind, why: string) => z.string().refine((a) => kindOf(a) === kind, why);
export const Callsign = addr("session", "позывной вида site@laptop");
export const MachineAddr = addr("machine", "машина вида @laptop");
export const KeeperAddr = addr("keeper", "keeper вида .keeper@laptop");
export const Person = addr("person", "человек вида ~a@b.c");
export const Device = addr("device", "устройство вида pult~a@b.c");
export const Name = z.string().regex(NAME);
/** Имя сайта во флоте и адрес сайта, названный вручную: часть имени узла — строчные буквы, цифры и дефис. */
export const SiteName = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/, "имя сайта: строчные латинские буквы, цифры и дефис, до 40 знаков");
export const Empty = z.object({});
export const Done = z.object({}).loose();
export { z };

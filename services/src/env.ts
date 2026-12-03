import { logger } from "@sb/protocol";
// Окружение Worker'а служб и то, что получает обработчик модуля.
import type { PlatformApi } from "@sb/platform";
import type { Logger, RequestDef, Who } from "@sb/protocol";
import type { Records, Spent } from "./records.ts";

/** Вход платформы по её договору. */
export type Platform = PlatformApi;

/** Записка очереди аналитики: «точка сохранена». */

/** Записка очереди сроков: «срок правила пришёл» — чей флот, какое правило, ввод хозяину вида, момент срабатывания и опоздание срока. */
export type Tick = { fleet: string; id: string; kind: string; input?: unknown; now: number; late: number };

export interface Env {
  PLATFORM: Platform;
  RECORDS: DurableObjectNamespace<Records>;
  FILES: R2Bucket;
  /** очередь «срок правила»: объект часов кладёт пришедшее правило, работу делает получатель в Worker'е */
  CLOCK: Queue<Tick>;
  /** счёт строк базы за этот запрос или срок: ставит тот, кто начал работу, складывают записи модулей; вне запроса и срока его нет */
  spent?: Spent;
  ASSETS?: Fetcher;
  FILES_BUCKET: string;
  R2_ACCOUNT_ID?: string;
  /** вход хранилища по подписанным ссылкам; не задан — вход R2 учётной записи R2_ACCOUNT_ID */
  R2_ENDPOINT?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  /** адрес API GitHub; не задан — https://api.github.com */
  GITHUB_API?: string;
  /** адрес API бота Telegram; не задан — https://api.telegram.org */
  TELEGRAM_API?: string;
  /** хвост адресов сайтов флота: сайт живёт на <адрес><хвост>, например «-t.pfarm.app»; не задан — сайтов у флота нет */
  SITES_HOST?: string;
  /** отпечаток кода и страницы, из которых выложен Worker: ставит выкладка */
  DIGEST?: string;
  /** закрытый ключ VAPID — JWK строкой */
  VAPID_PRIVATE?: string;
  VAPID_SUB?: string;
  /** ClickHouse в стороне: нет адреса — аналитика выключена */
  CH_URL?: string;
  CH_USER?: string;
  CH_PASSWORD?: string;
  /** служебный токен Cloudflare Access, если ClickHouse стоит за ним */
  CH_ACCESS_ID?: string;
  CH_ACCESS_SECRET?: string;
}

/** Что видит обработчик: кто пришёл, флот, журнал, платформа, сеть и «после ответа». */
export interface Ctx {
  env: Env;
  fleet: string;
  who: Who;
  trace: string;
  log: Logger;
  platform: Platform;
  /** сеть: в тестах подменяется */
  fetch: typeof fetch;
  /** работа после ответа */
  after(work: Promise<unknown>): void;
  /** адрес, по которому пришёл запрос: для ссылок на себя */
  origin: string;
}

/** Что получает работа вне запроса — срок часов, сверка картины: платформа, сеть и журнал. */
export interface Outside {
  platform: Platform;
  fetch: typeof fetch;
  log: Logger;
}

/** Обработчик, привязанный к запросу договора: имя — из определения запроса. */
export interface Bound {
  name: string;
  run(input: unknown, ctx: Ctx): Promise<unknown>;
}

/** Привязать обработчик к запросу договора: ввод — то, что отдала схема ввода, ответ — по схеме ответа. Формы рядом руками не пишутся. */
export function handle<I, O>(def: RequestDef<I, O>, fn: (input: I, ctx: Ctx) => Promise<NoInfer<O>>): Bound {
  return { name: def.name, run: fn as Bound["run"] };
}

// обработчик под строкой имени — у модулей, ещё не переведённых на handle(): уходит вместе с последним из них
export type Handler = (input: any, ctx: Ctx) => Promise<unknown>;

/** Модуль служб: имя, схема своих записей и обработчики своих имён договора. */
export interface Module {
  name: string;
  handlers: Bound[] | Record<string, Handler>;
}

/** Что можно подменить на входе: платформа и сеть. */
export interface Deps {
  platform?: Platform;
  fetch?: typeof fetch;
}

/** Исходящий запрос наружу. Сам fetch нельзя хранить полем объекта: рабочая среда отвергает вызов не от глобального объекта. */
export const outbound: typeof fetch = (input, init) => fetch(input, init);

/** Журнал служб: один на вход и модули. */
export const log = logger("services");

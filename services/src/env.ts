import { CHANGED, changedKind, consoleSink, errFields, logger, type Sink } from "@sb/protocol";
// Окружение Worker'а служб и то, что получает обработчик модуля.
import type { PlatformApi } from "@sb/platform";
import type { Frame, Logger, Reply, RequestDef, Who } from "@sb/protocol";
import type { Records, Spent } from "./records.ts";

/** Вход платформы по её договору. */
export type Platform = PlatformApi;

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
  /** браузер Cloudflare; в коробке его нет */
  BROWSER?: Fetcher;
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
  /** «1» — владелец разрешил платных провайдеров компьютеров; не задано — провайдер с ценой больше нуля не настраивается и не заказывается */
  HIRE_PAID?: string;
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
  /** запрос со страницы, за которой сидит человек: с компьютера или телефона */
  hand?: Frame["hand"];
  trace: string;
  log: Logger;
  platform: Platform;
  /** сеть: в тестах подменяется */
  fetch: typeof fetch;
  /** ещё один запрос от того же пришедшего, с его же правами */
  ask(f: Frame): Promise<Reply>;
  /** работа после ответа; она сама может добавить следующую */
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
export const outside = (ctx: Outside): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });

/** Обработчик, привязанный к запросу договора: имя — из определения запроса. */
export interface Bound {
  name: string;
  run(input: unknown, ctx: Ctx): Promise<unknown>;
}

/** Привязать обработчик к запросу договора: ввод — то, что отдала схема ввода, ответ — по схеме ответа. Формы рядом руками не пишутся. */
export function handle<I, O>(def: RequestDef<I, O>, fn: (input: I, ctx: Ctx) => Promise<NoInfer<O>>): Bound {
  return { name: def.name, run: fn };
}

/** Модуль служб: имя, схема своих записей и обработчики своих имён договора. */
export interface Module {
  name: string;
  handlers: Bound[];
  /** Проект убран из флота: модуль стирает всё, что держал на этот проект, — записи и правила часов. Объявляет модуль, у которого такое
   *  есть; зовёт вход служб после «ок» объекта флота на project.remove. Стирание повторяемо: нечего стирать — пусто. */
  gone?: (env: Env, w: Outside, fleet: string, project: string) => Promise<void>;
}

/** Что можно подменить на входе: платформа и сеть. */
export interface Deps {
  platform?: Platform;
  fetch?: typeof fetch;
}

/** «Изменилось» — единственное место, где служба говорит о смене своих записей. Говорит хозяин записей после успешной записи: чтение,
 *  отказ и измерения (строки журнала, числа наблюдения, проценты лимитов) кадра не дают. Отправитель — адрес службы-хозяина.
 *  Страницам кадр идёт без подробностей: чьи записи, говорит отправитель, а данные страница берёт запросом со своими правами.
 *  what — что сменилось (changedWhat). Кому вид идёт, говорит его строка в CHANGED: вид для страниц уточняет их кадр, вид для машин — кадр
 *  машинам; не назван — машинам кадр не идёт.
 *  Кадр страницам записи не отменяет: не ушёл — строка журнала, запись отвечает как сделанная. Кадр машинам не ушёл — исключение:
 *  машина осталась бы со старым, и тот, кто писал, должен это узнать. */
export async function changed(c: { platform: Platform; fleet: string; trace?: string }, module: string, what?: string, at?: number): Promise<void> {
  const frame = { type: "changed", from: "." + module, ...(c.trace ? { trace: c.trace } : {}) }, kind = changedKind(what)?.kind, forPages = !!kind && CHANGED[kind].to === "page";
  await Promise.all([
    c.platform.broadcast(c.fleet, forPages ? { ...frame, what } : frame, ["page"]).catch((e: unknown) => log.error("кадр «изменилось» страницам не ушёл", { module, fleet: c.fleet, trace: c.trace, ...errFields(e) })),
    ...(what && !forPages ? [c.platform.broadcast(c.fleet, { ...frame, what, ...(at !== undefined ? { at } : {}) }, ["host"])] : []),
  ]);
}

/** Исходящий запрос наружу. Сам fetch нельзя хранить полем объекта: рабочая среда отвергает вызов не от глобального объекта. */
export const outbound: typeof fetch = (input, init) => fetch(input, init);

/** Журнал служб: один на вход и модули. Каждая строка идёт в консоль Cloudflare; куда ещё — называет сборка Worker'а (logTo): хозяин истории
 *  флота — модуль аналитики, а окружение модулей о модулях не знает. */
let also: Sink | undefined;
export const logTo = (sink: Sink): void => void (also = sink);
export const log = logger("services", (l) => {
  consoleSink(l);
  also?.(l);
});

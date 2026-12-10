// Клиент ClickHouse служб: один запрос по HTTP. Им ходят история флота (своя база служб — пишет и читает) и книга метрик (база
// проекта — только читает). Что за база и чьим пользователем, называет тот, кто зовёт; клиент знает только вход HTTP.
import type { Env } from "./env.ts";

/** Куда идти: адрес входа HTTP, пользователь и пароль; access — служебный токен Cloudflare Access, если база стоит за ним. */
export type Base = { url: string; user: string; password: string; access?: { id: string; secret: string } };

/** База истории флота — из окружения служб; не подключена — null. */
export const fleetBase = (env: Env): Base | null =>
  env.CH_URL ? { url: env.CH_URL, user: env.CH_USER ?? "default", password: env.CH_PASSWORD ?? "", ...accessOf(env, env.CH_URL) } : null;

/** Служебный токен Cloudflare Access — базе по адресу url: он открывает дверь сервера ClickHouse флота, и другой его пользователь
 *  (база проекта на том же сервере) входит в неё же. Чужому серверу токен не уходит. */
export const accessOf = (env: Env, url: string): { access?: { id: string; secret: string } } =>
  env.CH_URL && env.CH_ACCESS_ID && env.CH_ACCESS_SECRET && new URL(url).origin === new URL(env.CH_URL).origin ? { access: { id: env.CH_ACCESS_ID, secret: env.CH_ACCESS_SECRET } } : {};

/** Запрос к базе: ответ — текст. body — данные вставки; params — параметры запроса ({имя:Тип} в тексте); settings — настройки
 *  ClickHouse этого запроса (readonly, max_execution_time, default_format); ms — предел ожидания ответа. Не ответила или отказала — исключение
 *  со словами базы. */
export async function clickhouse(f: typeof fetch, base: Base, query: string, o: { body?: string; params?: Record<string, string>; settings?: Record<string, string>; ms: number }): Promise<string> {
  const url = new URL(base.url);
  for (const [k, v] of Object.entries(o.settings ?? {})) url.searchParams.set(k, v);
  for (const [k, v] of Object.entries(o.params ?? {})) url.searchParams.set("param_" + k, v);
  // с телом (данные вставки; у истории флота — и пустое) запрос идёт в адресе; без тела запрос сам идёт телом: файл запроса
  // проекта бывает длиннее, чем принимает адрес
  if (o.body !== undefined) url.searchParams.set("query", query);
  const res = await f(url, {
    method: "POST",
    headers: { authorization: "Basic " + btoa(`${base.user}:${base.password}`), ...(base.access ? { "CF-Access-Client-Id": base.access.id, "CF-Access-Client-Secret": base.access.secret } : {}) },
    body: o.body ?? query,
    signal: AbortSignal.timeout(o.ms),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`ClickHouse ответил ${res.status}: ${text.slice(0, 200)}`);
  return text;
}

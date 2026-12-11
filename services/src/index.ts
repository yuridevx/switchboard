// Worker служб v2: без состояния. Вход /call, сервер MCP и вход OAuth для внешних клиентов, проход сокетов в платформу,
// вебхук Telegram флота (/telegram/<флот>), адреса с секретом для событий снаружи (/h/<флот>/<секрет>), события приложения GitHub флота (/github/<флот>), сайты флота (свои поддомены: запрос на адрес сайта разбирает модуль сайтов),
// файлы страницы; получатели очередей — аналитики и сроков часов.
import { env as bound, waitUntil } from "cloudflare:workers";
import { errFields, type LogLine, READ_MS, within } from "@sb/protocol";
import { log, logTo, outbound } from "./env.ts";
import type { Deps, Env, Module } from "./env.ts";
import { callHttp, handlersOf } from "./entrance.ts";
import { analytics, journal, archive, book, builds, clock, ticks, docs, docsPage, factory, files, github, githubHook, hook, hooks, keys, ledger, mcp, memory, obs, prefs, reach, rewrite, site, sites, strategy, telegram, work, workshop } from "./modules/index.ts";
import { oauth } from "./oauth.ts";

export { Records } from "./records.ts";

/** Модули служб: у каждого имени запроса один хозяин — двое не соберутся. */
export const MODULES: Module[] = [builds, ledger, archive, files, reach, prefs, keys, github, analytics, obs, clock, factory, hooks, sites, docs, strategy, rewrite, workshop, book, work, memory];
const handlers = handlersOf(MODULES);

// Строки warn и error журнала служб с именем флота — ещё и в историю флота: там их находит запрос журнала. Пишет хозяин истории — аналитика,
// рядом, без очереди. Строка без флота остаётся в консоли: в истории у неё нет читателя. Запись не держит ответ; не легла — строка в консоли
// мимо журнала служб (иначе отказ записи писал бы сам себя), повторов нет.
logTo((l) => {
  if (l.level === "info" || !l.fleet) return;
  waitUntil(journal(bound as unknown as Env, outbound, [l]).catch((e: unknown) => console.warn(JSON.stringify({ t: Date.now(), level: "warn", part: "services", msg: "строка журнала служб не легла в историю", ...errFields(e) }))));
});

const CALL_PREFLIGHT = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST", "access-control-allow-headers": "authorization, content-type, x-sb-as", "access-control-max-age": "86400" };

/** Запрос к Worker'у; deps — подмена платформы и сети в тестах. */
export async function serve(req: Request, env: Env, exec: ExecutionContext, deps: Deps = {}): Promise<Response> {
  // страница сайта спрашивает свои части у службы документов; остальной адрес сайта флота — весь его: другие пути входа на нём не действуют
  const page = (await docsPage(req, env)) ?? (await site(req, env, deps));
  if (page) return page;
  const { pathname } = new URL(req.url);
  if (pathname === "/call") {
    // страница с другого источника (разработка фронта на живом флоте): вход — пропуск в заголовке, куки не используются
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CALL_PREFLIGHT });
    const res = await callHttp(req, env, exec, handlers, deps);
    const out = new Response(res.body, res);
    out.headers.set("access-control-allow-origin", "*");
    return out;
  }
  if (pathname === "/mcp") return mcp(req, env, exec, handlers, deps);
  if (pathname.startsWith("/f/") || pathname.startsWith("/m/")) return (deps.platform ?? env.PLATFORM).fetch(req);
  const entry = oauth(req, env, deps);
  if (entry) return entry;
  const open = OPEN.exec(pathname);
  if (open) return outside(req, env, exec, deps, open[1] as Kind, open[2]!);
  if (pathname === "/manifest.webmanifest" && env.ASSETS) {
    // Манифест приложения; с приглашением — адрес запуска несёт его, чтобы приложение с экрана «Домой» вошло само
    const invite = new URL(req.url).searchParams.get("invite");
    const res = await env.ASSETS.fetch(new Request(new URL("/manifest.webmanifest", req.url)));
    if (!invite || !res.ok) return res;
    const manifest = (await res.json()) as Record<string, unknown>;
    return new Response(JSON.stringify({ ...manifest, start_url: "/i?invite=" + encodeURIComponent(invite) }), { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } });
  }
  if (pathname === "/i" && env.ASSETS) {
    // Адрес установки на iPhone: та же страница, но ссылка на манифест уже в разметке несёт приглашение —
    // iPhone читает манифест при добавлении на экран «Домой» и не видит правок ссылки скриптом
    const invite = new URL(req.url).searchParams.get("invite");
    const page = await env.ASSETS.fetch(new Request(new URL("/", req.url)));
    if (!invite || !page.ok) return page;
    const res = new HTMLRewriter().on("link[rel=manifest]", { element: (el) => void el.setAttribute("href", "/manifest.webmanifest?invite=" + encodeURIComponent(invite)) }).transform(page);
    const headers = new Headers(res.headers);
    headers.set("cache-control", "no-store");
    return new Response(res.body, { status: res.status, headers });
  }
  if (pathname === "/health") return Response.json({ ok: true, part: "services", digest: env.DIGEST, modules: MODULES.map((m) => m.name) });
  // здоровье платформы — тем же адресом флота: проход в платформу как есть
  if (pathname === "/health/platform") return (deps.platform ?? env.PLATFORM).fetch(new Request(new URL("/health", req.url)));
  if (env.ASSETS) return asset(req, env.ASSETS);
  return new Response("switchboard services\n", { status: 404 });
}

/** Адреса без входа: флот назван в самом адресе, пропуска у пришедшего нет. */
const OPEN = /^\/(telegram|h|github)\/([^/]*)/;
type Kind = "telegram" | "h" | "github";

/** Запрос на адрес без входа: модуль адреса получает его только для флота из списка платформы. Имя из адреса — чужое слово: записи модуля
 *  под ним не заводятся, пока список не ответил «да». Флота нет — 404, как у чужого адреса; список не ответил — 503. */
async function outside(req: Request, env: Env, exec: ExecutionContext, deps: Deps, kind: Kind, fleet: string): Promise<Response> {
  const miss = () => (kind === "telegram" ? new Response(null, { status: 404 }) : Response.json({ error: "not_found" }, { status: 404 }));
  if (req.method !== "POST" || !fleet) return miss();
  let known: boolean;
  try {
    known = await within((deps.platform ?? env.PLATFORM).exists(fleet), READ_MS, "список флотов молчит");
  } catch (e) {
    log.error("адрес без входа: список флотов не ответил", { path: `/${kind}/${fleet}`, ...errFields(e) });
    return new Response(null, { status: 503 });
  }
  if (!known) return miss();
  if (kind === "telegram") return telegram(req, env, exec, deps, fleet);
  return kind === "h" ? hook(req, env, deps, fleet) : githubHook(req, env, deps, fleet);
}

/** Файл страницы. Имя файла из /assets/ несёт хэш содержимого: его хранят год и не перепроверяют. Главная и служебные файлы — как отдала
 *  платформа. Файла под /assets/ нет — платформа отдаёт вместо него главную страницу (ответ HTML): здесь это 404, иначе страница одной
 *  версии, спросившая свой скрипт у другой, получает HTML вместо скрипта и молча остаётся пустой (выкладка 3 дек. 2026). Правило
 *  заголовков платформы (_headers) на ответ, взятый Worker'ом через привязку, на флоте не действует (замер 1 дек. 2026) — заголовок
 *  ставится здесь. */
async function asset(req: Request, assets: Fetcher): Promise<Response> {
  const res = await assets.fetch(req);
  if (!res.ok || !new URL(req.url).pathname.startsWith("/assets/")) return res;
  if (res.headers.get("content-type")?.startsWith("text/html")) return new Response("not found\n", { status: 404 });
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "public, max-age=31536000, immutable");
  return out;
}

/** Получатель очереди журнала флота: строки журнала платформы — в историю, пишет её хозяин — аналитика. Не записалось — строка в консоли, сообщение не повторяется. */
export async function logLines(batch: MessageBatch<LogLine>, env: Env, deps: Deps = {}): Promise<void> {
  await journal(env, deps.fetch ?? outbound, batch.messages.map((m) => m.body)).catch((e: unknown) => log.error("строки журнала платформы не легли в историю", { n: batch.messages.length, ...errFields(e) }));
  batch.ackAll();
}

/** Очередей две, у каждой имя теста и прода из настройки Worker'а: «срок правила» у часов и журнал флота, куда кладёт строки платформа.
 *  Получатель — по точному имени: очередь, которой здесь нет, — ошибка, а не чужая работа. */
const QUEUES: Record<string, (batch: MessageBatch<never>, env: Env) => Promise<void>> = {
  "sb2-clock": ticks, "sb2-clock-prod": ticks,
  "sb2-log": logLines, "sb2-log-prod": logLines,
};
export function queued(batch: MessageBatch<unknown>, env: Env): Promise<void> {
  const to = QUEUES[batch.queue];
  if (!to) throw new Error("у очереди " + batch.queue + " нет получателя");
  return to(batch as MessageBatch<never>, env);
}

export default {
  fetch: (req, env, exec) => serve(req, env, exec),
  queue: (batch, env) => queued(batch, env),
} satisfies ExportedHandler<Env>;

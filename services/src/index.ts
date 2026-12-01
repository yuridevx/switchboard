// Worker служб v2: без состояния. Вход /call, сервер MCP и вход OAuth для внешних клиентов, проход сокетов в платформу,
// вебхук Telegram флота (/telegram/<флот>), адреса с секретом для событий снаружи (/h/<флот>/<секрет>), события приложения GitHub флота (/github/<флот>), сайты флота (свои поддомены: запрос на адрес сайта разбирает модуль сайтов),
// файлы страницы; получатели очередей — аналитики и сроков часов.
import type { Deps, Env, Module, PointNote, Tick } from "./env.ts";
import { callHttp, handlersOf } from "./entrance.ts";
import { analytics, consume, archive, builds, clock, ticks, docs, docsPage, factory, files, github, githubHook, hook, hooks, keys, ledger, mcp, obs, prefs, probe, reach, site, sites, strategy, telegram } from "./modules/index.ts";
import { oauth } from "./oauth.ts";

export { Records } from "./records.ts";

/** Модули служб: у каждого имени запроса один хозяин — двое не соберутся. */
export const MODULES: Module[] = [builds, ledger, archive, files, reach, prefs, keys, github, analytics, obs, clock, factory, hooks, sites, docs, probe, strategy];
const handlers = handlersOf(MODULES);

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
  if (pathname.startsWith("/telegram/")) return telegram(req, env, exec, deps);
  if (pathname.startsWith("/h/")) return hook(req, env, deps);
  if (pathname.startsWith("/github/")) return githubHook(req, env, deps);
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

/** Файл страницы. Имя файла из /assets/ несёт хэш содержимого: его хранят год и не перепроверяют. Главная и служебные файлы — как отдала
 *  платформа; страница вместо ненайденного файла (ответ HTML) — тоже. Правило заголовков платформы (_headers) на ответ, взятый Worker'ом
 *  через привязку, на флоте не действует (замер 1 дек. 2026) — заголовок ставится здесь. */
async function asset(req: Request, assets: Fetcher): Promise<Response> {
  const res = await assets.fetch(req);
  if (!res.ok || !new URL(req.url).pathname.startsWith("/assets/") || res.headers.get("content-type")?.startsWith("text/html")) return res;
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "public, max-age=31536000, immutable");
  return out;
}

export default {
  fetch: (req, env, exec) => serve(req, env, exec),
  // очередей две, имя — из настройки Worker'а: «срок правила» у часов, остальное — «точка сохранена» у аналитики
  queue: (batch, env) => (batch.queue.startsWith("sb2-clock") ? ticks(batch as MessageBatch<Tick>, env) : consume(batch as MessageBatch<PointNote>, env)),
} satisfies ExportedHandler<Env>;

// GitHub: приложение флота и токен на один репозиторий на час — для определений и памяти проектов. Ключ приложения — только в записях модуля; токенов модуль не хранит:
// токен чтения живёт в памяти экземпляра Worker до своего срока, в записи и хранилище не идёт.
// Приложение подписано на события своих репозиториев: секрет подписи лежит здесь же, подпись сверяет и событие разбирает этот модуль —
// второго владельца секретов и формата GitHub нет.
import { createHmac, createSign, timingSafeEqual } from "node:crypto";
import { CALL_MS, machineOf, Refusal, reposGet, reposSet, githubApp, githubSetup, githubToken, splitFolder } from "@sb/protocol";
import { type Ctx, type Env, type Module, changed, handle } from "../../env.ts";
import { projects } from "../../project.ts";
import { type Op, records } from "../../records.ts";

const NAME = "github";
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS app (one INTEGER PRIMARY KEY CHECK (one = 1), id INTEGER, slug TEXT, pem TEXT)",
  // секрет подписи событий приложения: его называет GitHub при создании приложения
  "CREATE TABLE IF NOT EXISTS hook (one INTEGER PRIMARY KEY CHECK (one = 1), secret TEXT NOT NULL)",
  // репозитории флота: список одной записью
  "CREATE TABLE IF NOT EXISTS repos (one INTEGER PRIMARY KEY CHECK (one = 1), list TEXT NOT NULL)",
];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

/** Репозитории сверх списка флота, открытые одной машине: их называет хозяин заказа компьютеров и записывает себя при загрузке. */
type Extra = (env: Env, fleet: string, machine: string) => Promise<string[]>;
let extra: Extra | undefined;
export function onRepos(run: Extra): void {
  if (extra) throw new Error("GitHub: у репозиториев машины второй хозяин");
  extra = run;
}

type App = { id: number; slug: string; pem: string };
/** Чем модуль ходит в сеть и в свои записи: запрос человека (Ctx) или срок часов — у обоих окружение, флот и сеть. */
export type Net = Pick<Ctx, "env" | "fleet" | "fetch">;
type Answer = { ok: boolean; status: number; text: string; etag?: string };

const PAGE = 100;
const REPO = /^[A-Za-z0-9-]+\/(?!\.\.?$)[\w.-]+$/;
const ORG = /^[A-Za-z0-9-]+$/;
const CODE = /^[\w-]+$/;

/** Запрос к API с пределом. Тело читается здесь же (read): обрыв на нём — тот же отказ, что обрыв на запросе. */
async function send<T>(ctx: Net, method: "GET" | "POST", path: string, o: { auth?: string; body?: object; etag?: string; accept?: string }, read: (r: Response) => Promise<T>): Promise<{ r: Response; got: T }> {
  const headers: Record<string, string> = { "user-agent": "switchboard-github", accept: o.accept ?? "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  if (o.auth) headers.authorization = o.auth;
  // условный запрос: ответ «не изменилось» (304) в предел запросов GitHub не идёт
  if (o.etag) headers["if-none-match"] = o.etag;
  if (o.body) headers["content-type"] = "application/json";
  try {
    // адрес API GitHub: по умолчанию — сам GitHub; GITHUB_API — другой сервер с тем же API
    const r = await ctx.fetch(`${(ctx.env.GITHUB_API ?? "https://api.github.com").replace(/\/+$/, "")}${path}`, { method, headers, body: o.body && JSON.stringify(o.body), signal: AbortSignal.timeout(CALL_MS) });
    return { r, got: await read(r) };
  } catch (e) {
    throw new Refusal("github_failed", `GitHub недоступен: ${e}`);
  }
}

async function api(ctx: Net, method: "GET" | "POST", path: string, auth?: string, body?: object, etag?: string): Promise<Answer> {
  const { r, got } = await send(ctx, method, path, { auth, body, etag }, (x) => x.text());
  return { ok: r.ok, status: r.status, text: got, ...(r.headers.get("etag") ? { etag: r.headers.get("etag")! } : {}) };
}

function json<T>({ ok, status, text }: Answer): T {
  if (!ok) throw new Refusal("github_failed", `GitHub ответил ${status}`);
  return JSON.parse(text) as T;
}

/** Все страницы по 100, пока страница не короче. */
async function pages<P, T>(ctx: Net, path: string, auth: string, items: (page: P) => T[]): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const got = items(json<P>(await api(ctx, "GET", `${path}?per_page=${PAGE}&page=${page}`, auth)));
    all.push(...got);
    if (got.length < PAGE) return all;
  }
}

/** JWT приложения: начало на минуту назад — часы GitHub могут отставать; срок 9 минут вперёд, предел GitHub — 10. */
function jwt({ id, pem }: App): string {
  const b64u = (x: object) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000) - 60;
  const signed = `${b64u({ alg: "RS256", typ: "JWT" })}.${b64u({ iat, exp: iat + 600, iss: String(id) })}`;
  return `Bearer ${signed}.${createSign("RSA-SHA256").update(signed).sign(pem, "base64url")}`;
}

const installUrl = (slug: string) => `https://github.com/apps/${slug}/installations/new`;
const readApp = (ctx: Net) => db(ctx.env, ctx.fleet).first<App>("SELECT id, slug, pem FROM app WHERE one = 1");
/** Токен установки. 422 — запрошенного права у приложения нет: приложение завели до того, как право появилось в его описании. */
const issue = async (ctx: Net, installation: number, auth: string, body: { permissions: Record<string, string>; repositories?: unknown[] }) => {
  const got = await api(ctx, "POST", `/app/installations/${installation}/access_tokens`, auth, body);
  if (got.status === 422) throw new Refusal("no_permission", `приложению GitHub флота не выдано право ${Object.keys(body.permissions).join(", ")}: его добавляет владелец приложения в настройках GitHub (Permissions & events), установка подтверждает`);
  return json<{ token: string; expires_at: string }>(got);
};

/** Адрес, на который GitHub шлёт события приложения флота. */
export const eventsPath = (fleet: string) => `/github/${fleet}`;

/** Форма для браузера: закрытое приложение с записью содержимого и чтением PR; события о PR и ревью идут на адрес флота hook. */
const manifestForm = (redirect: string, hook: string, org?: string) => ({
  action: org ? `https://github.com/organizations/${org}/settings/apps/new` : "https://github.com/settings/apps/new",
  manifest: {
    name: org ? `Switchboard ${org}` : "Switchboard",
    url: redirect, public: false, redirect_url: redirect, setup_url: redirect,
    hook_attributes: { url: hook, active: true },
    default_permissions: { contents: "write", metadata: "read", pull_requests: "read" },
    default_events: ["pull_request", "pull_request_review"],
  },
});

/** Чем кончился PR: слит или закрыт без слияния, и когда — по часам GitHub: спрашивают о нём и много позже. */
export type PrEnd = { word: "merged" | "closed"; at: number };
type Pull = { merged?: boolean; body?: string | null; merged_at?: string | null; closed_at?: string | null };
const endOf = (p: Pull): PrEnd => ({ word: p.merged ? "merged" : "closed", at: Date.parse((p.merged ? p.merged_at : p.closed_at)!) });

/** Событие GitHub о PR глазами флота: PR (владелец/имя#номер) и что с ним стало — кончился (end; body — описание
 *  запроса), открыт снова или ревью просит правок (text — его слова). */
export type PrEvent = { pr: string; outcome: "merged" | "closed" | "reopened" | "changes"; end?: PrEnd; body?: string; text: string; by: string };

/** Принятое событие приложения: подпись сверена секретом приложения флота. Ответ — событие о PR или null, если флоту оно ни о чём не говорит.
 *  Секрета нет (приложение создано без событий) или подпись не та — отказ bad_signature. */
export async function received(env: Env, fleet: string, headers: Headers, raw: string): Promise<PrEvent | null> {
  const secret = (await db(env, fleet).first<{ secret: string }>("SELECT secret FROM hook WHERE one = 1"))?.secret;
  if (!secret) throw new Refusal("bad_signature", "приложение GitHub флота не подписано на события");
  const want = Buffer.from("sha256=" + createHmac("sha256", secret).update(raw).digest("hex"));
  const got = Buffer.from(headers.get("x-hub-signature-256") ?? "");
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new Refusal("bad_signature", "подпись события не сошлась");
  let x: { action?: string; repository?: { full_name?: string }; sender?: { login?: string }; pull_request?: Pull & { number?: number }; review?: { state?: string; body?: string | null; user?: { login?: string } } };
  try {
    x = JSON.parse(raw) as typeof x;
  } catch {
    throw new Refusal("bad_frame", "тело события — не JSON");
  }
  const repo = x.repository?.full_name, n = x.pull_request?.number;
  if (!repo || !n) return null;
  const pr = `${repo}#${n}`;
  const kind = headers.get("x-github-event");
  if (kind === "pull_request" && x.action === "closed") { const end = endOf(x.pull_request!); return { pr, outcome: end.word, end, body: x.pull_request!.body ?? "", text: "", by: x.sender?.login ?? "" }; }
  if (kind === "pull_request" && x.action === "reopened") return { pr, outcome: "reopened", text: "", by: x.sender?.login ?? "" };
  if (kind === "pull_request_review" && x.action === "submitted" && x.review?.state === "changes_requested") return { pr, outcome: "changes", text: x.review.body ?? "", by: x.review.user?.login ?? "" };
  return null;
}

/** Токены чтения в памяти экземпляра Worker: флот, репозиторий и права → токен и его срок. GitHub даёт токен на час — до срока им читает
 *  каждый файл, а не выпускает свой: установка и выпуск — два запроса из предела приложения на файл. Срок называет GitHub; новый экземпляр
 *  выпускает свой токен; замена приложения флота память чистит. */
const held = new Map<string, { token: string; until: number }>();
/** Запас до срока токена: запрос, начатый с ним, успевает кончиться. */
const SPARE_MS = 60_000;

/** Токен чтения одного репозитория на час. Приложение флота должно быть допущено к репозиторию. */
async function reader(ctx: Net, repo: string, permissions: Record<string, "read">): Promise<string> {
  if (!REPO.test(repo)) throw new Refusal("bad_input", "repo — не вида владелец/имя");
  const key = `${ctx.fleet}\n${repo}\n${JSON.stringify(permissions)}`, have = held.get(key);
  if (have && have.until > Date.now()) return have.token;
  const app = await readApp(ctx);
  if (!app) throw new Refusal("no_app", "приложения ещё нет: github.setup не делали");
  const auth = jwt(app);
  const found = await api(ctx, "GET", `/repos/${repo}/installation`, auth);
  if (found.status === 404) throw new Refusal("not_installed", `приложение не допущено к ${repo}: ${installUrl(app.slug)}`);
  const { token, expires_at } = await issue(ctx, json<{ id: number }>(found).id, auth, { repositories: [repo.split("/")[1]], permissions });
  held.set(key, { token, until: Date.parse(expires_at) - SPARE_MS });
  return token;
}

/** Файл репозитория на голове его основной ветки — соседнему модулю служб: текст и коммит, с которого он прочитан.
 *  Файла нет — no_file. */
export async function file(ctx: Net, repo: string, path: string): Promise<{ text: string; commit: string }> {
  const token = await reader(ctx, repo, { contents: "read" });
  const head = json<{ sha: string }>(await api(ctx, "GET", `/repos/${repo}/commits/HEAD`, `token ${token}`));
  const got = await api(ctx, "GET", `/repos/${repo}/contents/${path}?ref=${head.sha}`, `token ${token}`);
  if (got.status === 404) throw new Refusal("no_file", `в ${repo} нет файла ${path}`);
  const { content, encoding } = json<{ content: string; encoding?: string }>(got);
  return { text: Buffer.from(content, encoding === "base64" ? "base64" : "utf8").toString("utf8"), commit: head.sha };
}

/** Первый из названных файлов, который есть на голове основной ветки репозитория, — соседнему модулю служб: его путь и байты как в git
 *  (страница, картинка). Читается в момент вопроса: голову ветки называет сам GitHub, отдельного запроса о ней нет. Ни одного нет — null;
 *  папка под таким путём — не файл. etag — отпечаток содержимого, который назвал GitHub (нет — пустая строка). Спросивший называет отпечаток,
 *  который у него уже есть: файл тот же — GitHub отвечает «не изменилось», в предел запросов это не идёт, и body — null. Имена одного ряда
 *  спрашиваются разом, берётся первое по порядку, что есть; ряд за рядом — по очереди. */
export async function bytes(ctx: Net, repo: string, rows: string[][], etag?: string): Promise<{ path: string; etag: string; body: Uint8Array | null } | null> {
  const auth = `token ${await reader(ctx, repo, { contents: "read" })}`;
  const one = async (path: string) => {
    const { r, got } = await send(ctx, "GET", `/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, { auth, accept: "application/vnd.github.raw+json", etag }, async (x) => new Uint8Array(await x.arrayBuffer()));
    if (r.status === 304) return { path, etag: etag!, body: null };
    if (r.status === 404) return null;
    if (!r.ok) throw new Refusal("github_failed", `GitHub ответил ${r.status}`);
    // на путь папки GitHub отвечает её списком (JSON), а не содержимым
    return (r.headers.get("content-type") ?? "").includes("raw") ? { path, etag: r.headers.get("etag") ?? "", body: got } : null;
  };
  for (const row of rows) {
    const hit = (await Promise.all(row.map(one))).find((x) => x);
    if (hit) return hit;
  }
  return null;
}

/** Исход PR репозитория — соседнему модулю служб: читается у GitHub в момент вопроса; открыт — null. PR с таким номером нет — no_pr. */
export async function prOutcome(ctx: Net, repo: string, n: number): Promise<PrEnd | null> {
  const got = await api(ctx, "GET", `/repos/${repo}/pulls/${n}`, `token ${await reader(ctx, repo, { pull_requests: "read" })}`);
  if (got.status === 404) throw new Refusal("no_pr", `в ${repo} нет PR #${n}`);
  const pr = json<Pull & { state: string }>(got);
  return pr.merged || pr.state === "closed" ? endOf(pr) : null;
}

/** Репозитории флота — соседнему модулю служб. Не заданы — пустой список. */
export async function fleetRepos(env: Env, fleet: string): Promise<string[]> {
  const r = await db(env, fleet).first<{ list: string }>("SELECT list FROM repos WHERE one = 1");
  return r ? (JSON.parse(r.list) as string[]) : [];
}

export const github: Module = {
  name: NAME,
  handlers: [
    handle(reposGet, async (_i, ctx) => {
      return { repos: await fleetRepos(ctx.env, ctx.fleet) };
    }),

    /** Запись заменяет список целиком; страницы узнают кадром «изменилось». */
    handle(reposSet, async (i, ctx) => {
      await db(ctx.env, ctx.fleet).run("INSERT OR REPLACE INTO repos (one, list) VALUES (1, ?)", JSON.stringify(i.repos));
      await changed(ctx, NAME);
      return {};
    }),

    handle(githubApp, async (_i, ctx) => {
      const app = await readApp(ctx);
      if (!app) return { installed: false };
      const auth = jwt(app), given = await pages(ctx, "/app/installations", auth, (list: { id: number }[]) => list);
      const repos: string[] = [];
      // стоит ли приложение, видно всем, а имена открытых ему репозиториев — админу
      for (const { id } of ctx.who.admin ? given : []) {
        const { token } = await issue(ctx, id, auth, { permissions: { metadata: "read" } });
        repos.push(...(await pages(ctx, "/installation/repositories", `token ${token}`, (p: { repositories: { full_name: string }[] }) => p.repositories.map((r) => r.full_name))));
      }
      // создано — ещё не установлено: доступ к репозиториям человек даёт на GitHub вторым шагом
      return { installed: given.length > 0, name: app.slug, url: installUrl(app.slug), repos: repos.sort() };
    }),

    /** Без code — форма создания приложения для браузера; с code из возврата GitHub — приложение с ключом.
     *  Приложение уже есть — форму даёт только replace. org — организация-владелец нового приложения; не названа — оно в личном аккаунте человека. */
    handle(githubSetup, async (i, ctx) => {
      const had = await readApp(ctx);
      if (!i.code) {
        if (had && !i.replace) return { installed: true, url: installUrl(had.slug) };
        if (i.org !== undefined && !ORG.test(i.org)) throw new Refusal("bad_input", "org — не имя организации");
        return { installed: false, form: manifestForm(i.redirect ?? ctx.origin, ctx.origin + eventsPath(ctx.fleet), i.org) };
      }
      if (!CODE.test(i.code)) throw new Refusal("bad_input", "code — не из возврата GitHub");
      // код GitHub выдаёт за созданное приложение и принимает один раз; форму при живом приложении даёт только replace — второй раз о замене не спрашиваем
      const { id, slug, pem, webhook_secret } = json<{ id: number; slug: string; pem: string; webhook_secret?: string | null }>(await api(ctx, "POST", `/app-manifests/${i.code}/conversions`));
      // ключ приложения и секрет подписи его событий — одной пачкой: прежний секрет не переживает замену приложения
      await db(ctx.env, ctx.fleet).batch([
        ["INSERT OR REPLACE INTO app (one, id, slug, pem) VALUES (1, ?, ?, ?)", id, slug, pem],
        ["DELETE FROM hook"],
        ...(webhook_secret ? [["INSERT INTO hook (one, secret) VALUES (1, ?)", webhook_secret] satisfies Op] : []),
      ]);
      // токены прежнего приложения в памяти экземпляра — не этого приложения
      for (const key of [...held.keys()]) if (key.startsWith(ctx.fleet + "\n")) held.delete(key);
      await changed(ctx, NAME);
      ctx.log.info("приложение GitHub заведено", { from: ctx.who.addr, app: id, slug, replaced: !!had });
      return { installed: true, url: installUrl(slug) };
    }),

    /** Токен только к этому репозиторию из списка флота и только на содержимое. */
    handle(githubToken, async (i, ctx) => {
      if (!REPO.test(i.repo)) throw new Refusal("bad_input", "repo — не вида владелец/имя");
      const app = await readApp(ctx);
      if (!app) throw new Refusal("no_app", "приложения ещё нет: github.setup не делали");
      // токен — только репозиторию из списка флота, а заказанному компьютеру — ещё из его заказа: допуск приложения GitHub к репозиторию сам его флоту не открывает
      if (!(await extra?.(ctx.env, ctx.fleet, machineOf(ctx.who.addr)!))?.includes(i.repo)) {
        if (!(await fleetRepos(ctx.env, ctx.fleet)).includes(i.repo)) throw new Refusal("forbidden", `репозитория ${i.repo} нет в списке репозиториев флота (Настройки → GitHub) и в заказе этого компьютера`);
        // GitHub открывает репозиторий целиком: машине не админа он отдан, когда её владелец участник всех проектов, чья память там лежит. Имя без регистра, как у GitHub
        const held = (await projects(ctx, ctx.fleet)).filter((p) => p.repo && (splitFolder(p.repo)?.repo ?? p.repo).toLowerCase() === i.repo.toLowerCase());
        if (!ctx.who.admin && !(held.length && held.every((p) => p.members.includes(ctx.who.person)))) throw new Refusal("forbidden", `${i.repo}: репозиторий отдают машине участника всех проектов, чья память там лежит, и машине админа`);
      }
      const auth = jwt(app);
      const found = await api(ctx, "GET", `/repos/${i.repo}/installation`, auth);
      if (found.status === 404) throw new Refusal("not_installed", `приложение не допущено к ${i.repo}: ${installUrl(app.slug)}`);
      const { id } = json<{ id: number }>(found);
      const { token, expires_at } = await issue(ctx, id, auth, { repositories: [i.repo.split("/")[1]], permissions: { contents: "write" } });
      ctx.log.info("токен GitHub выдан", { from: ctx.who.addr, repo: i.repo });
      return { token, expires: Date.parse(expires_at) };
    }),
  ],
};

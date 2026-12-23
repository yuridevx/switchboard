// Сайты флота: папка статики сессии на своём поддомене. У сайта три места хранения: строка «имя → адрес» в записях флота (по ней сайт
// находят выкладка, удаление и запрос сессии к базе), запись сайта под адресом в хранилище (флот, проект, список «путь → хэш», настройки —
// по ней Worker отдаёт сайт, не зная флота) и своя база SQLite (таблицы страницы, комментарии и метки панели). Содержимое файлов держит служба файлов.
// У сайта бывает много страниц: комментарий и метка «просмотрено» помнят свою страницу — путь файла на сайте.
// Входа у сайта нет: адрес с секретом знает тот, у кого ссылка; адрес, названный вручную, открыт каждому.
// Источник файлов у сайта один: список «путь → хэш» выкладки либо папки проекта в git — оттуда файл читается в момент запроса, копии нет:
// записал файл в git — сайт уже новый. Из git идут сайт записей проекта (страница записи рисуется из её файла .md) и сайт из папки
// sites/<имя> проекта: коммит в неё переводит выложенный сайт на git, и папкой его больше не выкладывают.
import { FLEET, home, layout, page as recordPage, siteNotes as measured } from "@memory/core";
import { CALL_MS, DOCS_SITE, docsSite, kindOf, MAX_FRAME, newId, type Note, Refusal, sha256hex, SITE_CHECK, within, sitesCheck, sitesPut, siteRemove, siteGet, siteDb, siteList, sitesFresh } from "@sb/protocol";
import { changed, log, outbound, type Ctx, type Deps, type Env, type Module, type Outside, handle } from "../../env.ts";
import { member } from "../../project.ts";
import { records, type Db } from "../../records.ts";
import { read } from "../files/contract.ts";
import { bytes } from "../github/contract.ts";
import { raise, worked } from "../workshop/contract.ts";

const NAME = "sites";
/** Адрес автора у тикета с комментариями. */
const FROM = ".sites";

/** made — последняя выкладка папкой: чья, как зовут для человека и когда; её показывает страница мастерской. */
const NAMES = [
  "CREATE TABLE IF NOT EXISTS sites (name TEXT PRIMARY KEY, label TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS made (name TEXT PRIMARY KEY, project TEXT, title TEXT, by TEXT NOT NULL, at INTEGER NOT NULL)",
];
/** Сколько дней выкладка свежая и сколько их видно. */
const FRESH_MS = 3 * 86_400_000, FRESH_MAX = 12;
/** Таблицы панели в базе сайта: комментарий привязан к элементу блока своей страницы, метка — страница, блок и правки, которые человек в нём видел. */
const KIT = [
  "CREATE TABLE IF NOT EXISTS sb_comments (id INTEGER PRIMARY KEY, page TEXT NOT NULL, block TEXT NOT NULL, el TEXT NOT NULL, label TEXT NOT NULL, quote TEXT, text TEXT NOT NULL, ticket TEXT, reply TEXT, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sb_marks (page TEXT NOT NULL, block TEXT NOT NULL, seen TEXT NOT NULL, PRIMARY KEY (page, block))",
];

/** Запись сайта под его адресом. */
export type Site = {
  fleet: string; name: string;
  /** сессия, которая выложила: ей идёт тикет с комментариями, если исполнитель не назван */
  callsign: string;
  project?: string; commit?: string; dirty?: boolean;
  comments: boolean; marks: boolean; feedback?: string;
  files: Record<string, { hash: string; size: number }>;
  /** источник git: репозиторий и папки в нём, из которых сайту разрешено читать, — папка проекта и общая папка флота, как у рабочей
   *  копии сессии; файл ищется в них по порядку. Хозяин адреса — запись проекта (поле repo): запись сайта сверяется с ней при запросе адреса сайта */
  git?: { repo: string; folders: string[] };
  /** замечания выкладки, которые стоят: «страница|признак|блок» → сколько выкладок подряд; исправленное из записи уходит */
  stays?: Record<string, number>;
};

const siteKey = (label: string) => `sites/${label}.json`;
const names = (env: Env, fleet: string) => records(env, fleet, NAME, NAMES);
/** Адрес сайта по имени; имени во флоте нет — undefined. */
const labelIn = async (env: Env, fleet: string, name: string): Promise<string | undefined> => (await names(env, fleet).first<{ label: string }>("SELECT label FROM sites WHERE name = ?", name))?.label;
/** Запись сайта под адресом; нет — undefined. */
const siteOf = async (env: Env, label: string): Promise<Site | undefined> => (await env.FILES.get(siteKey(label)))?.json<Site>();
const base = (env: Env, s: Pick<Site, "fleet">, label: string) => records(env, s.fleet, NAME, KIT, label);

/** Секрет адреса: 80 случайных бит шестнадцатью знаками. */
function secret(): string {
  const abc = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0n;
  for (const b of crypto.getRandomValues(new Uint8Array(10))) bits = (bits << 8n) | BigInt(b);
  let out = "";
  for (let i = 0; i < 16; i++) out += abc[Number((bits >> BigInt(5 * i)) & 31n)];
  return out;
}

/** Хвост адресов сайтов этого флота, например «-t.pfarm.app»; не задан — сайтов у флота нет. */
function tail(env: Env): string {
  if (!env.SITES_HOST) throw new Refusal("no_sites", "адрес сайтов у флота не задан: настройка SITES_HOST");
  return env.SITES_HOST;
}

async function labelOf(ctx: Ctx, name: string): Promise<string> {
  const label = await labelIn(ctx.env, ctx.fleet, name);
  if (!label) throw new Refusal("no_site", `сайта ${name} во флоте нет`);
  return label;
}

/** Сайт по имени — только хозяину: имя в адресе, по которому идут удаление и запрос к базе. Хозяева — сессия, которая сайт выложила,
 *  и сессии его проекта; админ флота со своего устройства — хозяин любого сайта. Сессия идёт с пропуском машины и несёт признак админа
 *  её владельца: хозяином он её не делает. Проект сессии читается из картины флота в момент запроса. sessions: false — хозяин один,
 *  админ: так удаляется адрес записей проекта, его ведёт служба памяти. База этого адреса открыта и участникам проекта: страницы записей
 *  они читают и комментируют, и комментарий отсюда уходит сессии их запросом. */
async function owned(ctx: Ctx, name: string, sessions = true): Promise<string> {
  const label = await labelOf(ctx, name);
  const { addr, admin } = ctx.who;
  if (admin && kindOf(addr) === "device") return label;
  const s = await siteOf(ctx.env, label);
  if (s && sessions && kindOf(addr) === "session" && owns(s, addr, await projectOf(ctx, addr))) return label;
  if (s?.project && sessions && kindOf(addr) === "device" && name === docsSite(s.project)) {
    await member(ctx, s.project);
    return label;
  }
  throw foreign(ctx, name, label, s, addr, !sessions ? "админ флота со своего устройства: адрес ведёт служба памяти проекта" : undefined);
}
/** Хозяин ли сессия: сайт выложила она или сессия её проекта. Правило одно — у выкладки под тем же именем, удаления и базы. */
const owns = (s: Site, callsign: string, project?: string): boolean => callsign === s.callsign || (!!s.project && project === s.project);
/** Проект сессии — из картины флота в момент запроса. */
const projectOf = async (ctx: Ctx, callsign: string): Promise<string | undefined> => (await within(ctx.platform.sessions(ctx.fleet), CALL_MS, "платформа не назвала сессии")).find((x) => x.callsign === callsign)?.spec.project;
/** Отказ чужому: кто хозяин — словами. */
function foreign(ctx: Ctx, name: string, label: string, s: Site | undefined, from: string, owner = s ? `${s.callsign}${s.project ? ` и сессии проекта ${s.project}` : ""}` : "неизвестен, удалить может админ флота", more = ""): Refusal {
  ctx.log.warn("чужой сайт не тронут", { site: name, label, from, ...(s ? { by: s.callsign, project: s.project } : {}) });
  return new Refusal("not_owner", `хозяин сайта ${name} — ${owner}${more}`);
}

/** Запрос SQL к базе сайта: ошибка запроса — отказ словом с текстом SQLite. Запрос записал строки — страницам «изменилось»; чтение кадра
 *  не даёт: страница, которая читает базу по кадру, не вызовет его сама. */
async function query(c: { platform: Outside["platform"]; fleet: string; trace?: string }, db: Db, sql: string, params: (string | number | null)[]): Promise<Record<string, unknown>[]> {
  let rows: Record<string, unknown>[];
  try {
    rows = await db.all(sql, ...params);
  } catch (e) {
    throw new Refusal("bad_sql", e instanceof Refusal ? e.why : String(e));
  }
  if (db.spent.written) await changed(c, NAME);
  return rows;
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", map: "application/json", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8", csv: "text/csv; charset=utf-8", xml: "application/xml",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", wasm: "application/wasm", pdf: "application/pdf", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav",
};
const typeOf = (path: string) => TYPES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream";

/** no-transform: файл уходит байт в байт — Cloudflare на своём домене иначе вставляет в страницы скрипт аналитики. */
const HEADERS = { "x-content-type-options": "nosniff", "cache-control": "no-cache, no-transform" };
/** Скрипт панели в странице: строка одна и всегда та же, её добавляет только сервер. Настройки сайта приходят вместе со скриптом. */
export const KIT_LINE = `\n<script src="/_sb/kit.js"></script>\n`;
const KIT_PATH = "/_sb/kit.js";

const text = (body: string, status: number) => new Response(body + "\n", { status, headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Текст тикета с комментариями: адрес сайта, коммит и пункты по порядку — блок, элемент, цитата, комментарий. */
function feedbackText(url: string, s: Site, rows: { page: string; block: string; label: string; quote: string | null; text: string }[]): string {
  const head = `${url}${s.commit ? ` · коммит ${s.commit}${s.dirty ? " (в папке были правки вне коммита)" : ""}` : ""}`;
  // страницу называет пункт сайта, у которого страниц больше одной
  const many = new Set(rows.map((r) => r.page)).size > 1;
  const items = rows.map((r, i) => `${i + 1}. ${many ? `Страница ${r.page} · ` : ""}Блок «${r.block || "страница"}» · элемент «${r.label}»${r.quote ? `\n   > ${r.quote}` : ""}\n   ${r.text.replace(/\n/g, "\n   ")}`);
  return `${head}\n\n${items.join("\n\n")}`;
}

/** Все неотправленные комментарии — исполнителю, названному при выкладке, одной просьбой службы; строки получают её
 *  номер — номер тикета или сообщения — и второй раз не уходят. Чем просьба станет — сообщением сессии или тикетом на доске, —
 *  решает мастерская. */
async function submit(env: Env, w: Outside, label: string, s: Site, url: string): Promise<{ ticket: string | null; comments: number }> {
  const db = base(env, s, label);
  const rows = await db.all<{ id: number; page: string; block: string; label: string; quote: string | null; text: string }>("SELECT id, page, block, label, quote, text FROM sb_comments WHERE ticket IS NULL ORDER BY id");
  if (!rows.length) return { ticket: null, comments: 0 };
  if (!s.project) throw new Refusal("no_project", `сайт ${s.name} выложила сессия без проекта: тикет завести негде — выложите сайт из сессии проекта`);
  // адресат один на сайт; у сайта из git выложившей сессии нет: кому идут комментарии, называет запись сайта — не названо, решает мастерская
  const to = s.feedback ?? s.callsign;
  const { id } = await raise(env, w, s.fleet, {
    project: s.project, ...(to ? { to } : {}), title: `Комментарии к сайту ${s.name} · ${rows.length}`, text: feedbackText(url, s, rows), subject: `site/${s.name}`, by: FROM, trace: newId("t"),
  });
  await db.run("UPDATE sb_comments SET ticket = ? WHERE id IN (SELECT value FROM json_each(?))", id, JSON.stringify(rows.map((r) => r.id)));
  w.log.info("комментарии сайта ушли исполнителю", { site: s.name, label, ticket: id, comments: rows.length, to });
  // строки комментариев получили номер тикета
  await changed({ platform: w.platform, fleet: s.fleet }, NAME);
  return { ticket: id, comments: rows.length };
}

/** Тело запроса страницы: JSON не больше предела кадра. */
async function body<T>(req: Request): Promise<T> {
  const raw = await req.text();
  if (raw.length > MAX_FRAME) throw new Refusal("too_large", "запрос больше предела");
  try {
    return JSON.parse(raw || "{}") as T;
  } catch {
    throw new Refusal("bad_input", "тело запроса — не JSON");
  }
}

/** Сайт по адресу запроса: его имя в адресе и запись. Адрес не сайта — null; сайта под адресом нет — запись null. */
async function siteAt(req: Request, env: Env): Promise<{ label: string; site: Site | null } | null> {
  const url = new URL(req.url);
  if (!env.SITES_HOST || !url.hostname.endsWith(env.SITES_HOST)) return null;
  const label = url.hostname.slice(0, -env.SITES_HOST.length);
  if (!label || label.includes(".")) return null;
  return { label, site: (await siteOf(env, label)) ?? null };
}

/** Сайт флота по имени — для соседней службы: его адрес и запись. Сайта нет — null. */
export async function published(env: Env, fleet: string, name: string): Promise<{ url: string; site: Site } | null> {
  const label = await labelIn(env, fleet, name), site = label && env.SITES_HOST ? await siteOf(env, label) : undefined;
  return site ? { url: `https://${label}${env.SITES_HOST}/`, site } : null;
}

/** Сколько раз правка записи сайта перечитывает её, когда запись за это время сменила соседняя правка. */
const AMEND_TRIES = 8;

/** Правка записи сайта под адресом: прочитать, изменить, записать — и запись встаёт, только если с чтения её никто не менял.
 *  Сменили — правка идёт заново по свежей записи: две страницы одного адреса, положенные разом, обе остаются в списке.
 *  Записи нет: fresh задан — заводится из него, не задан — править нечего. */
async function amend(env: Env, label: string, change: (site: Site) => void, fresh?: Site): Promise<void> {
  for (let n = 0; n < AMEND_TRIES; n++) {
    const rec = await env.FILES.get(siteKey(label));
    if (!rec && !fresh) return;
    const site = rec ? await rec.json<Site>() : structuredClone(fresh!);
    change(site);
    // условие записи держит хранилище: запись та же, что прочитана, а новой под адресом ещё нет
    const onlyIf = rec ? { etagMatches: rec.etag } : new Headers({ "if-none-match": "*" });
    if (await env.FILES.put(siteKey(label), JSON.stringify(site), { httpMetadata: { contentType: "application/json" }, onlyIf })) return;
  }
  throw new Refusal("busy", `запись сайта ${label} меняют слишком часто: правка не встала за ${AMEND_TRIES} попыток — повторите`);
}

/** Адрес имени: есть — прежний, нет — выдаётся с секретом. Адрес у имени один: двое просят разом — выдаёт та вставка, что успела, вторая берёт его же. */
async function issued(env: Env, fleet: string, name: string): Promise<string> {
  await names(env, fleet).run("INSERT INTO sites (name, label) VALUES (?, ?) ON CONFLICT(name) DO NOTHING", name, `${name}-${secret()}`);
  return (await labelIn(env, fleet, name))!;
}

/** Дать адрес сайту из git — вход для соседней службы: имя сайта, его проект, репозиторий и папки, из которых сайту разрешено читать
 *  (файл ищется в них по порядку). Адреса ещё нет — выдаётся, с секретом (fresh); есть — остаётся прежним, запись получает названный источник.
 *  by — автор последнего коммита сайта: ему идут комментарии человека к страницам, как сессии, выложившей сайт папкой.
 *  Сайт, выложенный папкой, переходит на git целиком: список файлов, коммит и счёт замечаний выкладки уходят, настройки панели остаются.
 *  Имя сайта записей проекта (docs-проект) отдаёт страницы записей из memory/, любое другое — файлы папки sites/<имя>. Ответ — адрес. */
export async function gitSite(env: Env, fleet: string, i: { name: string; project: string; repo: string; folders: string[]; by?: string }): Promise<{ url: string; fresh: boolean }> {
  const host = tail(env), git = { repo: i.repo, folders: i.folders }, label = await issued(env, fleet, i.name);
  // имя сайта общее на флот: занятое сайтом другого проекта (или сайтом без проекта) запрос адреса не переводит на свой проект и источник.
  // Сверка — по той записи, поверх которой ляжет правка: два первых запроса имени разом — владелец тот, чья запись встала первой
  const mine = (site: Site) => {
    if (site.project !== i.project) throw new Refusal("not_owner", `имя ${i.name} занято сайтом ${site.project ? `проекта ${site.project}` : `сессии ${site.callsign}`}: его проект и источник запрос адреса не меняет — назовите сайт другим именем`);
  };
  const was = await siteOf(env, label);
  if (was) mine(was);
  const placed = (site: Site) => Object.keys(site.files).length > 0;
  // источник и автор те же — запись не трогается: адрес спрашивают чаще, чем меняется папка проекта
  if (!was || JSON.stringify(was.git) !== JSON.stringify(git) || (i.by !== undefined && was.callsign !== i.by) || placed(was))
    await amend(env, label, (site) => {
      mine(site);
      site.git = git;
      if (i.by !== undefined) site.callsign = i.by;
      if (placed(site)) site.files = {}, delete site.commit, delete site.dirty, delete site.stays;
    }, { fleet, name: i.name, callsign: i.by ?? "", project: i.project, comments: true, marks: false, files: {}, git });
  return { url: `https://${label}${host}/`, fresh: !was };
}

/** Стереть сайт под адресом: запись, база и имя. */
async function erase(env: Env, fleet: string, name: string, label: string): Promise<void> {
  await env.FILES.delete(siteKey(label));
  await base(env, { fleet }, label).wipe();
  await names(env, fleet).batch([["DELETE FROM sites WHERE name = ?", name], ["DELETE FROM made WHERE name = ?", name]]);
}

/** Снять сайт записей проекта — вход для службы памяти: проект убран из флота. Сайта нет — ничего. */
export async function dropDocsSite(env: Env, fleet: string, project: string): Promise<void> {
  const name = docsSite(project), label = await labelIn(env, fleet, name);
  if (label) await erase(env, fleet, name, label);
}

/** Снять адрес сайта из git — вход для соседней службы: папки сайта в ветке больше нет. Адрес перестаёт отвечать, база сайта стирается,
 *  имя свободно. Сайта нет, он другого проекта или выложен папкой, а не из git, — не трогается. Ответ — снят ли. */
export async function dropGitSite(env: Env, fleet: string, i: { name: string; project: string }): Promise<boolean> {
  const label = await labelIn(env, fleet, i.name), s = label && (await siteOf(env, label));
  if (!label || !s || !s.git || s.project !== i.project) return false;
  await erase(env, fleet, i.name, label);
  return true;
}

/** Файл сайта из git по пути запроса: байты и, если это запись проекта, её имя. Сайт записей: <место>/<имя>.html и .md — файл записи
 *  memory/<место>/<имя>.md; остальные сайты — файл папки sites/<имя сайта>. Путь, который выводит из разрешённых папок, и путь,
 *  под которым файла нет, — null. */
async function fromGit(net: { env: Env; fleet: string; fetch: Outside["fetch"] }, s: Site, path: string, etag?: string): Promise<{ body: Uint8Array | null; etag: string; record?: string } | null> {
  // путь складывается с папкой как есть: кусок «..», «.» или пустой увёл бы чтение в чужую папку репозитория
  if (!s.git || path.split("/").some((p) => !p || p === "." || p === ".." || p.includes("\\"))) return null;
  const records = s.name === docsSite(s.project ?? "");
  const sub = records ? `memory/${path.replace(/\.(html|md)$/, ".md")}` : `sites/${s.name}/${path}`, at = layout(sub);
  if (records && (at.kind !== "record" || !/\.(html|md)$/.test(path))) return null;
  const got = await bytes(net, s.git.repo, s.git.folders.map((f) => (f ? `${f}/${sub}` : sub)), etag);
  return got && { body: got.body, etag: got.etag, ...(records && at.kind === "record" ? { record: at.name } : {}) };
}

/** Версия рисовки — отпечаток того, как эта сборка рисует пробную запись со строкой панели: стиль, разметка и перевод markdown. Входит в ETag
 *  страницы: сборка рисует иначе — браузер получает страницу заново, хотя файл в git тот же. Считается раз на экземпляр. */
const PROBE = "---\nname: проба\ndescription: проба\ntype: design\ntags: []\n---\nТекст *пробы*.\n\n## 🔒 Часть {#part}\nнарушена: проба\n\n<svg viewBox=\"0 0 10 10\"><g data-tip=\"узел\"><rect/></g></svg>\n\n- строка\n\n## 🟡 Ждёт {#ask}\n\n`код`\n";
let drawnAs: Promise<string> | undefined;
const drawing = (): Promise<string> =>
  (drawnAs ??= sha256hex(recordPage(PROBE, "probe").html + KIT_LINE).then((h) => h.slice(0, 16)));
/** Отпечаток GitHub из ETag, который браузер вернул в if-none-match: наш ETag — «версия рисовки.отпечаток GitHub». Версия другая или
 *  отпечаток не той формы — undefined: файл читается заново. */
function known(asked: string | null, draw: string): string | undefined {
  const m = /^(?:W\/)?"([0-9a-f]+)\.([\w-]+)"$/.exec(asked ?? "");
  const gh = m?.[1] === draw ? Buffer.from(m[2]!, "base64url").toString() : "";
  return /^(?:W\/)?"[\x21\x23-\x7e]+"$/.test(gh) ? gh : undefined;
}

/** Запрос на адрес сайта: файлы сайта, скрипт панели, база и отправка комментариев. Адрес не сайта — null: запрос идёт дальше по входу служб. */
export async function site(req: Request, env: Env, deps: Deps): Promise<Response | null> {
  const url = new URL(req.url);
  const at = await siteAt(req, env);
  if (!at) return null;
  if (!at.site) return text("такого сайта нет", 404);
  const { label, site: s } = at;
  const w: Outside = { platform: deps.platform ?? env.PLATFORM, fetch: deps.fetch ?? outbound, log: log.with({ module: NAME, fleet: s.fleet }) };

  if (url.pathname.startsWith("/_sb/")) {
    try {
      if (url.pathname === KIT_PATH && req.method === "GET") {
        // сам скрипт — файл страницы флота; настройки сайта дописываются перед ним
        const kit = env.ASSETS ? await env.ASSETS.fetch(new Request(new URL(KIT_PATH, req.url))) : null;
        if (!kit?.ok) return text("скрипта панели в этой сборке нет", 404);
        const about = { name: s.name, comments: s.comments, marks: s.marks, ...(s.commit ? { commit: s.commit, dirty: !!s.dirty } : {}) };
        return new Response(`window.sbSite=${JSON.stringify(about)};\n${await kit.text()}`, { headers: { ...HEADERS, "content-type": "text/javascript; charset=utf-8" } });
      }
      if (url.pathname === "/_sb/db" && req.method === "POST") {
        const q = await body<{ sql?: unknown; params?: unknown }>(req);
        if (typeof q.sql !== "string" || !q.sql || (q.params !== undefined && !Array.isArray(q.params))) throw new Refusal("bad_input", "нужен sql строкой и params списком");
        return json({ rows: await within(query({ platform: w.platform, fleet: s.fleet }, base(env, s, label), q.sql, (q.params ?? []) as (string | number | null)[]), CALL_MS, "база сайта не ответила") });
      }
      if (url.pathname === "/_sb/submit" && req.method === "POST" && s.comments) return json(await within(submit(env, w, label, s, `${url.origin}/`), CALL_MS, "тикет не завёлся в предел"));
      return text("такого адреса нет", 404);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      w.log.warn("отказ сайту", { site: s.name, label, path: url.pathname, word: e.word, why: e.why });
      return json({ error: e.word, why: e.why }, 400);
    }
  }

  if (req.method !== "GET" && req.method !== "HEAD") return text("такого адреса нет", 404);
  let path: string;
  try {
    path = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return text("такого файла нет", 404);
  }
  if (path === "" || path.endsWith("/")) path += "index.html";
  const file = s.files[path];
  const type = typeOf(path);
  const page = type.startsWith("text/html");
  if (!file && s.git) {
    // повторный запрос браузера: его отпечаток уходит GitHub условным запросом — файл тот же, значит, читать и рисовать нечего
    const draw = await drawing();
    let got: Awaited<ReturnType<typeof fromGit>>;
    try {
      got = await fromGit({ env, fleet: s.fleet, fetch: w.fetch }, s, path, known(req.headers.get("if-none-match"), draw));
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      w.log.warn("файл сайта из git не прочитан", { site: s.name, label, path, word: e.word, why: e.why });
      return text(`файл из git не прочитан: ${e.why ?? e.word}`, 502);
    }
    if (!got) return text("такого файла нет", 404);
    // отпечаток — версия рисовки и отпечаток содержимого от GitHub: меняется и с файлом в git, и с рисовкой страницы; своего хранилища отпечатков нет
    // файл записи текстом читает экран «Документы» со своего адреса — «текст для агента»: чтение с другого источника разрешено
    const headers = { ...HEADERS, "content-type": type, ...(got.etag ? { etag: `"${draw}.${Buffer.from(got.etag).toString("base64url")}"` } : {}), ...(got.record && !page ? { "access-control-allow-origin": "*" } : {}) };
    if (!got.body) return new Response(null, { status: 304, headers });
    // страница записи рисуется из её файла; странице сайта, как и ей, сервер добавляет строку панели
    const drawn = got.record && page ? recordPage(new TextDecoder().decode(got.body), got.record).html : null;
    const out = drawn === null && !page ? got.body : new TextEncoder().encode((drawn ?? new TextDecoder().decode(got.body)) + KIT_LINE);
    return new Response(req.method === "HEAD" ? null : out, { headers: { ...headers, "content-length": String(out.length) } });
  }
  if (!file) return text("такого файла нет", 404);
  // у страницы HTML отпечаток — хэш файла со строкой панели: строка постоянна, отпечаток меняется только с файлом
  const headers = { ...HEADERS, "content-type": type, etag: `"${file.hash}${page ? "-kit" : ""}"` };
  if (req.headers.get("if-none-match") === headers.etag) return new Response(null, { status: 304, headers });
  const got = await read(env, s.fleet, file.hash);
  if (!got) return text("такого файла нет", 404);
  if (!page) return new Response(req.method === "HEAD" ? null : got.body, { headers: { ...headers, "content-length": String(got.size) } });
  const out = new TextEncoder().encode(KIT_LINE);
  const whole = new Uint8Array(got.size + out.length);
  whole.set(new Uint8Array(await got.arrayBuffer()), 0);
  whole.set(out, got.size);
  return new Response(req.method === "HEAD" ? null : whole, { headers: { ...headers, "content-length": String(whole.length) } });
}

/** Замечания к странице: меры — одни с проверкой памяти проекта, у замечания службы место — блок страницы. */
const siteNotes = (html: string, path: string): Note[] => measured(html, path).map(({ sign, text, section }) => ({ sign: sign as Note["sign"], text, ...(section === undefined ? {} : { block: section }) }));

/** Замечания к страницам из списка файлов сайта, с путём страницы: читаются первые страницы и не длиннее предела. */
async function pageNotes(ctx: { env: Env; fleet: string }, files: Array<{ path: string; hash: string; size: number }>): Promise<Array<{ path: string; note: Note }>> {
  const out: Array<{ path: string; note: Note }> = [];
  for (const f of files.filter((x) => x.path.endsWith(".html") && x.size <= SITE_CHECK.bytes).slice(0, SITE_CHECK.pages)) {
    const body = await read(ctx.env, ctx.fleet, f.hash);
    for (const note of body ? siteNotes(await body.text(), f.path) : []) out.push({ path: f.path, note });
  }
  return out;
}

export const sites: Module = {
  name: NAME,
  handlers: [
    handle(sitesPut, async (i, ctx) => {
      const host = tail(ctx.env);
      // адрес записей проекта ведёт служба памяти: папкой на него не выкладывают
      if (i.name.startsWith(DOCS_SITE)) throw new Refusal("taken", `имя ${i.name} занято записями памяти проекта: сайту дай другое имя`);
      const was = await labelIn(ctx.env, ctx.fleet, i.name), project = await projectOf(ctx, i.callsign);
      // запись испорчена — хозяина у сайта не узнать: новая встаёт на её место. Хранилище молчит — не то же самое: выкладка отказывает
      const old = was ? await siteOf(ctx.env, was).catch((e: unknown) => {
        if ((e as Error).name !== "SyntaxError") throw e;
        ctx.log.warn("запись сайта не читается", { site: i.name, label: was, why: String(e) });
        return undefined;
      }) : undefined;
      if (old?.git) throw new Refusal("taken", `сайт ${i.name} идёт из git: папка sites/${i.name} проекта ${old.project}. Правь файлы в ней — коммит и есть выкладка, адрес прежний: https://${was}${host}/`);
      // автор — в поле callsign: запрос шлёт Host пропуском машины. Раньше прочих проверок: они называют адрес сайта, а он секрет хозяина
      if (was && old && !owns(old, i.callsign, project)) throw foreign(ctx, i.name, was, old, i.callsign, undefined, ". Выложи под другим именем; это освободит хозяин или админ флота — site_remove");
      if (was && i.address && i.address !== was) throw new Refusal("bad_input", `адрес сайта ${i.name} уже выдан: ${was}${host}. Сменить адрес — удалить сайт (site_remove) и выложить снова`);
      const label = was ?? i.address ?? `${i.name}-${secret()}`;
      // занятый адрес не перезаписывается: под ним уже лежит запись другого сайта — этого флота под другим именем или чужого
      if (!was && (await ctx.env.FILES.head(siteKey(label)))) throw new Refusal("taken", `адрес ${label}${host} занят другим сайтом`);
      // страницы сайта — глазами человека: замечания автору, выкладку они не останавливают. Читаются первые страницы и не длиннее
      // предела: мера — подсказка, а не ревизия всего сайта
      let notes: Note[] = [], stays: Record<string, number> = {};
      try {
        // сбой ниже счёт не сбрасывает: в запись идёт прежний
        const before = (stays = old?.stays ?? {}), now: Record<string, number> = {};
        // те же файлы, что уже лежат по адресу, — повтор той же выкладки (обрыв ответа на стороне Host), а не следующая: счёт не растёт
        const kept = old?.files, repeat = !!kept && Object.keys(kept).length === i.files.length && i.files.every((f) => kept[f.path]?.hash === f.hash);
        for (const { path, note: n } of await pageNotes(ctx, i.files)) {
          // то же замечание из выкладки в выкладку автор перестаёт читать (замер 6–8 дек.: четыре замечания стояли пять выкладок
          // без слова о них) — повтор назван числом и просит решения: поправить или сказать человеку
          const key = `${path}|${n.sign}|${n.block ?? ""}`, times = (now[key] = repeat ? (before[key] ?? 1) : (before[key] ?? 0) + 1);
          notes.push(times > 1 ? { ...n, text: `${n.text}. Замечание стоит выкладок подряд: ${times} — поправь сейчас или напиши человеку в ответе, почему оставляешь` } : n);
        }
        stays = now;
      } catch (e) {
        // замечания — подсказка автору: их сбой сайт записать не мешает, выкладка идёт без них
        notes = [];
        ctx.log.warn("замечания выкладки не посчитаны", { site: i.name, label, why: e instanceof Error ? e.message : String(e) });
      }
      const rec: Site = {
        fleet: ctx.fleet, name: i.name, callsign: i.callsign, comments: i.comments ?? true, marks: i.marks ?? false, ...(Object.keys(stays).length ? { stays } : {}),
        ...(project ? { project } : {}), ...(i.commit ? { commit: i.commit, dirty: !!i.dirty } : {}), ...(i.feedback ? { feedback: i.feedback } : {}),
        files: Object.fromEntries(i.files.map((f) => [f.path, { hash: f.hash, size: f.size }])),
      };
      await ctx.env.FILES.put(siteKey(label), JSON.stringify(rec), { httpMetadata: { contentType: "application/json" } });
      await names(ctx.env, ctx.fleet).batch([
        ["INSERT INTO sites (name, label) VALUES (?, ?) ON CONFLICT(name) DO NOTHING", i.name, label],
        ["INSERT OR REPLACE INTO made (name, project, title, by, at) VALUES (?, ?, ?, ?, ?)", i.name, project ?? null, i.title ?? null, i.callsign, Date.now()],
      ]);
      await changed(ctx, NAME);
      // «сайт выложен» — событие работы автора: будит роли, которые назвали его в будильниках
      const url = `https://${label}${host}/`;
      if (project) await worked(ctx.env, { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log }, ctx.fleet, { project, when: "site", author: i.callsign, text: `Сайт ${i.name}: ${url}${i.commit ? ` (коммит ${i.commit})` : ""}`, trace: ctx.trace });
      ctx.log.info("сайт записан", { site: i.name, label, files: i.files.length, size: i.files.reduce((n, f) => n + f.size, 0), from: i.callsign, notes: notes.length, stay: Math.max(0, ...Object.values(stays)), ...(was ? {} : { why: "новый" }) });
      return { url, notes };
    }),

    // те же замечания без выкладки: записи сайта, адреса, счёта повторов и события «сайт выложен» нет; текст страниц — в запросе
    handle(sitesCheck, async (i, ctx) => {
      const notes: Note[] = [];
      for (const p of i.pages) notes.push(...siteNotes(p.text, p.path));
      ctx.log.info("страницы проверены", { pages: i.pages.length, from: i.callsign, notes: notes.length });
      return { notes };
    }),

    handle(siteRemove, async (i, ctx) => {
      const label = await owned(ctx, i.name, !i.name.startsWith(DOCS_SITE));
      await erase(ctx.env, ctx.fleet, i.name, label);
      await changed(ctx, NAME);
      ctx.log.info("сайт удалён", { site: i.name, label, from: ctx.who.addr });
      return { removed: true };
    }),

    handle(siteGet, async (i, ctx) => {
      // сайт записей проекта (docs-<проект>) выкладки не ждёт: адрес выдаётся при запросе — для спросившего это чтение. Папки — по записи
      // проекта (поле repo) на момент запроса: сменился адрес папки — запись сайта тоже. Сайту из папки sites/<имя> адрес даёт сигнал
      // о коммите в неё (служба памяти проекта): здесь его запись только читается
      const project = i.name.startsWith(DOCS_SITE) ? i.name.slice(DOCS_SITE.length) : undefined;
      // проект запроса — только свой: по нему сайт получает источник в git
      // имя docs-<не проект> проекта не называет: такого сайта во флоте просто нет
      const p = project ? await member(ctx, project).catch((e: unknown) => {
        if (e instanceof Refusal && e.word === "no_project") throw new Refusal("no_site", `сайта ${i.name} во флоте нет: проекта ${project} нет`);
        throw e;
      }) : null;
      const at = p ? home(p.repo ?? "") : null;
      // файл ищется сначала в папке проекта, потом в общей папке флота
      if (at) await gitSite(ctx.env, ctx.fleet, { name: i.name, project: project!, repo: at.repo, folders: [...at.roots.filter((r) => r !== FLEET), FLEET] });
      const got = await published(ctx.env, ctx.fleet, i.name);
      if (!got) throw new Refusal("no_site", `сайта ${i.name} во флоте нет`);
      const s = got.site;
      return { url: got.url, by: s.callsign, ...(s.commit ? { commit: s.commit } : {}), ...(s.feedback ? { feedback: s.feedback } : {}) };
    }),

    handle(siteList, async (i, ctx) => {
      const rows = await names(ctx.env, ctx.fleet).all<{ name: string; label: string }>("SELECT name, label FROM sites ORDER BY name");
      const sites = await Promise.all(rows.map(async (r) => ({ name: r.name, site: await siteOf(ctx.env, r.label) })));
      // сайт записей проекта и сайт из папки в git сессия перевести не может: исполнителя их комментариев ведёт не выкладка
      return { sites: sites.filter(({ name, site }) => site && !site.git && !name.startsWith(DOCS_SITE) && (site.feedback ?? site.callsign) === i.to).map(({ name }) => ({ name })) };
    }),

    handle(sitesFresh, async (i, ctx) => {
      await member(ctx, i.project);
      const rows = await names(ctx.env, ctx.fleet).all<{ name: string; label: string; title: string | null; by: string; at: number }>("SELECT m.name, s.label, m.title, m.by, m.at FROM made m JOIN sites s ON s.name = m.name WHERE m.project = ? AND m.at > ? ORDER BY m.at DESC LIMIT ?", i.project, Date.now() - FRESH_MS, FRESH_MAX);
      return { sites: rows.map((r) => ({ name: r.name, ...(r.title ? { title: r.title } : {}), url: `https://${r.label}${tail(ctx.env)}/`, by: r.by, at: r.at })) };
    }),

    handle(siteDb, async (i, ctx) => {
      return { rows: await query(ctx, base(ctx.env, ctx, await owned(ctx, i.name)), i.sql, i.params ?? []) };
    }),
  ],
};

// Эталоны службы сайтов (дизайн «Сайты флота», слово пользователя 27 нояб.): номер эталона — номер в дизайне.
import { describe, expect, it, vi } from "vitest";
import { type Frame, ok, type SessionRow } from "@sb/protocol";
import { type Stand, stand } from "../../test/stand.ts";
import { gitSite, published } from "./sites/contract.ts";
import { KIT_LINE } from "./sites/sites.ts";

const A = "a".repeat(64), B = "b".repeat(64), C = "c".repeat(64);
const TAIL = "-t.sites.test";
const CS = "design@laptop";
const CODER = "coder@laptop";

/** Содержимое в хранилище флота — так, как его кладёт загрузка по ссылке. */
const stored = (s: Stand, hash: string, body: string) => s.env.FILES.put(`files/${s.fleet}/${hash}`, body);
const session = (callsign: string, project?: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", ...(project ? { project } : {}) }, by: "~yuri@example.com", since: 1 });
const FILES = [{ path: "index.html", hash: A, size: 14 }, { path: "site.css", hash: B, size: 18 }, { path: "js/app.js", hash: C, size: 14 }];

/** Флот с проектом «site», сессией design@laptop в нём и содержимым трёх файлов в хранилище. */
async function fleet(): Promise<Stand> {
  const s = stand();
  s.state.sessions = [session(CS, "site"), session("loner@laptop")];
  s.state.projects = [{ id: "site", name: "Сайт", members: ["~yuri@example.com", "~anya@example.com"] }];
  await stored(s, A, "<h1>Отчёт</h1>");
  await stored(s, B, "h1 { color: teal }");
  await stored(s, C, "console.log(1)");
  return s;
}
/** Выложить сайт от машины: ответ — адрес. */
const put = async (s: Stand, fields: Record<string, unknown> = {}) => (await s.ask("sites.put", { name: "inbox", callsign: CS, files: FILES, ...fields }, "klaptop")) as { ok: boolean; error?: string; why?: string; result?: { url: string } };
/** Запрос страницы к своему сайту. */
const page = (s: Stand, url: string, path: string, body?: unknown) => s.http(new URL(path, url).href, body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) });
const sql = async (s: Stand, url: string, q: string, ...params: unknown[]) => await (await page(s, url, "/_sb/db", { sql: q, params })).json<{ rows?: Record<string, unknown>[]; error?: string; why?: string }>();

/** Сообщения службы сайтов сессиям; сессия принимает каждое и называет его номер: m-1, m-2, … */
const mail = (s: Stand) => {
  const got: (Frame & { to: string; text: string })[] = [];
  s.state.answer = (f) => (f.type === "message" ? (got.push(f as never), ok(f.id!, { uuid: `m-${got.length}` })) : f.id ? ok(f.id, {}) : null);
  return got;
};

describe("сайты: адрес", () => {
  it("эталон 1 · новое имя: адрес с секретом; файлы уходят байт в байт, в HTML — одна строка панели", async () => {
    const s = await fleet();
    // запись сайта принимает только машина
    expect(await s.ask("sites.put", { name: "inbox", callsign: CS, files: FILES }, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
    const { url } = (await put(s)).result!;
    expect(url).toMatch(/^https:\/\/inbox-[a-z2-7]{16}-t\.sites\.test\/$/);

    const index = await page(s, url, "/");
    expect([index.status, index.headers.get("content-type"), index.headers.get("etag")]).toEqual([200, "text/html; charset=utf-8", `"${A}-kit"`]);
    expect(await index.text()).toBe("<h1>Отчёт</h1>" + KIT_LINE);
    const css = await page(s, url, "/site.css");
    expect([css.headers.get("content-type"), css.headers.get("etag"), await css.text()]).toEqual(["text/css; charset=utf-8", `"${B}"`, "h1 { color: teal }"]);
    const js = await page(s, url, "/js/app.js");
    expect([js.headers.get("content-type"), await js.text()]).toEqual(["text/javascript; charset=utf-8", "console.log(1)"]);
    // то же содержимое по отпечатку второй раз не идёт
    const same = await s.http(new URL("/site.css", url).href, { headers: { "if-none-match": `"${B}"` } });
    expect(same.status).toBe(304);
    for (const r of [index, css, js, same]) {
      // сайт живёт на своём адресе: песочницы браузера нет; содержимое по пути не меняет никто
      expect(r.headers.get("content-security-policy")).toBeNull();
      expect(r.headers.get("cache-control")).toBe("no-cache, no-transform");
    }
    // пути нет в списке, сайта под адресом нет — 404; прочие пути входа служб на адресе сайта не действуют
    for (const path of ["/nope.css", "/%E0%A4%A", "/health", "/call"]) {
      const r = await page(s, url, path);
      expect([path, r.status]).toEqual([path, 404]);
      await r.text();
    }
    const nobody = await s.http(`https://ghost${TAIL}/`);
    expect(nobody.status).toBe(404);
    await nobody.text();
    // адрес не сайта идёт по входу служб как раньше
    expect((await (await s.http("/health")).json<{ modules: string[] }>()).modules).toContain("sites");
  });

  it("эталон 2 · то же имя: адрес тот же, запись заменяется целиком — пути, которого в ней больше нет, сайт не отдаёт", async () => {
    const s = await fleet();
    const { url } = (await put(s)).result!;
    // выкладывает другая сессия проекта — сайт тот же
    s.state.sessions.push(session(CODER, "site"));
    expect((await put(s, { callsign: CODER, files: FILES.slice(0, 2) })).result).toEqual({ url, notes: [] });
    const dropped = await page(s, url, "/js/app.js");
    expect(dropped.status).toBe(404);
    await dropped.text();
    expect((await page(s, url, "/site.css")).status).toBe(200);
  });

  it("эталон 3 · удаление: адрес отвечает 404, база пуста, имя свободно", async () => {
    const s = await fleet();
    const { url } = (await put(s)).result!;
    await sql(s, url, "CREATE TABLE votes (n INTEGER)");
    await sql(s, url, "INSERT INTO votes VALUES (1)");
    expect((await s.ask("site.remove", { name: "inbox" }, "klaptop", CS)).result).toEqual({ removed: true });
    const gone = await page(s, url, "/");
    expect(gone.status).toBe(404);
    await gone.text();
    expect(await s.ask("site.remove", { name: "inbox" })).toMatchObject({ ok: false, error: "no_site" });
    expect(await s.ask("site.db", { name: "inbox", sql: "SELECT 1" })).toMatchObject({ ok: false, error: "no_site" });
    // имя свободно: новый сайт под ним получает новый адрес и пустую базу
    const again = (await put(s)).result!.url;
    expect(again).not.toBe(url);
    expect(await sql(s, again, "SELECT name FROM sqlite_master WHERE name = 'votes'")).toEqual({ rows: [] });
  });

  // чьё: код — содержимое и записи у флота свои (эталоны службы файлов)
  it("эталон 4 · чужой флот: то же имя — другой сайт; чужой сайт по имени не удалить и в его базу не попасть", async () => {
    const mine = await fleet(), other = await fleet();
    const url = (await put(mine)).result!.url;
    expect(await other.ask("site.remove", { name: "inbox" })).toMatchObject({ ok: false, error: "no_site" });
    expect(await other.ask("site.db", { name: "inbox", sql: "SELECT 1" })).toMatchObject({ ok: false, error: "no_site" });
    const theirs = (await put(other)).result!.url;
    expect(theirs).not.toBe(url);
    await sql(other, theirs, "CREATE TABLE only_theirs (n INTEGER)");
    expect(await sql(mine, url, "SELECT name FROM sqlite_master WHERE name = 'only_theirs'")).toEqual({ rows: [] });
    expect((await page(mine, url, "/")).status).toBe(200);
  });

  it("эталон 10 · ручной адрес: свободен — сайт на нём; занят — отказ, чужой сайт цел; у выложенного сайта адрес не меняется", async () => {
    const s = await fleet(), other = await fleet();
    expect((await put(s, { address: "inbox" })).result).toEqual({ url: `https://inbox${TAIL}/`, notes: [] });
    expect((await page(s, `https://inbox${TAIL}/`, "/site.css")).status).toBe(200);
    // занят сайтом своего флота под другим именем и сайтом чужого флота
    expect(await put(s, { name: "second", address: "inbox" })).toMatchObject({ ok: false, error: "taken" });
    expect(await put(other, { name: "theirs", address: "inbox", files: [] })).toMatchObject({ ok: false, error: "taken" });
    expect(await (await page(s, `https://inbox${TAIL}/`, "/site.css")).text()).toBe("h1 { color: teal }");
    // повторная выкладка с тем же адресом — обновление; с другим — отказ
    expect((await put(s, { address: "inbox" })).ok).toBe(true);
    expect(await put(s, { address: "other" })).toMatchObject({ ok: false, error: "bad_input" });
    // адрес не по форме имени узла — ввод не по схеме
    expect(await put(s, { name: "x", address: "a.b" })).toMatchObject({ ok: false, error: "bad_input" });
  });

  // чьё: слово владельца 12 дек. («да делай и в прод», дизайн «сдача и закрытие сессии»): страницы, чьи комментарии идут уходящей сессии
  it("site.list называет сайты, чьи комментарии идут на адрес: выложившей сессии — пока исполнитель не назван; назван — ему", async () => {
    const s = await fleet();
    const list = async (to: string) => ((await s.ask("site.list", { to }, "klaptop")).result as { sites: { name: string }[] }).sites.map((x) => x.name);
    await put(s, { name: "inbox" });
    await put(s, { name: "report", feedback: "check" });
    expect([await list(CS), await list("check"), await list("loner@laptop")]).toEqual([["inbox"], ["report"], []]);
    // комментарии переведены на роль — за сессией сайта нет
    await put(s, { name: "inbox", feedback: "check" });
    expect([await list(CS), await list("check")]).toEqual([[], ["inbox", "report"]]);
    // сайт записей проекта в остаток не идёт: исполнителя его комментариев сессия не переводит (найдено живой проверкой в коробке)
    await gitSite(s.env, s.fleet, { name: "docs-site", project: "site", repo: "team/roles", folders: ["site", "fleet"], by: CS });
    expect(await list(CS)).toEqual([]);
  });

  // чьё: приёмка code-front 23 дек. — тот же список из журнала читал 4,8 млн строк на каждый показ
  it("sites.fresh — что проект выложил за три дня: свежее первым, сайт один раз, удалённого и чужого нет; не участнику — отказ", async () => {
    const T0 = Date.UTC(2026, 11, 20, 12), s = await fleet(), ask = async (from = "kyura1") => s.ask("sites.fresh", { project: "site" }, from), list = async () => ((await ask()).result as { sites: { name: string; title?: string; url: string; by: string }[] }).sites;
    vi.spyOn(Date, "now").mockReturnValue(T0);
    await put(s, { name: "old" });
    vi.spyOn(Date, "now").mockReturnValue(T0 + 2 * 86_400_000);
    const { url } = (await put(s, { name: "map", title: "Карта" })).result!;
    await put(s, { name: "bare" });
    vi.spyOn(Date, "now").mockReturnValue(T0 + 2 * 86_400_000 + 1000);
    await put(s, { name: "map", title: "Карта зала" });
    expect((await list()).map((x) => x.name)).toEqual(["map", "bare", "old"]);
    expect((await list())[0]).toMatchObject({ title: "Карта зала", url, by: CS });
    vi.spyOn(Date, "now").mockReturnValue(T0 + 4 * 86_400_000);
    expect((await list()).map((x) => x.name)).toEqual(["map", "bare"]);
    expect(await s.ask("site.remove", { name: "map" }, "kyura1")).toMatchObject({ ok: true });
    expect((await list()).map((x) => x.name)).toEqual(["bare"]);
  });

  // чьё: код — адрес записей проекта ведёт служба памяти: выкладка папкой на имя с началом docs- не проходит
  it("имя docs-… занято записями проекта: sites.put — отказ taken, сайта под именем нет", async () => {
    const s = await fleet();
    for (const name of ["docs-site", "docs-anything"]) expect(await put(s, { name })).toMatchObject({ ok: false, error: "taken" });
    expect(await s.ask("site.get", { name: "docs-site" })).toMatchObject({ ok: false, error: "no_site" });
    // похожее имя без дефиса — обычный сайт
    expect((await put(s, { name: "docsite" })).ok).toBe(true);
  });

  it("у флота нет адреса сайтов — выкладка отказывает словом", async () => {
    const s = stand(undefined, { env: { SITES_HOST: undefined } });
    expect(await s.ask("sites.put", { name: "inbox", callsign: CS, files: [] }, "klaptop")).toMatchObject({ ok: false, error: "no_sites" });
  });
});

// чьё: слово ведущего программы «качество по модулям» (тикет «удалить сайт может только его хозяин или админ», 3 дек.)
describe("сайты: хозяин", () => {
  const ALIEN = "alien@laptop";
  /** Флот с выложенным сайтом inbox проекта «site» и строкой в его базе; рядом — сессия того же проекта и сессия чужого. */
  async function owned(): Promise<{ s: Stand; url: string }> {
    const s = await fleet();
    s.state.sessions.push(session(CODER, "site"), session(ALIEN, "game"));
    const { url } = (await put(s)).result!;
    await sql(s, url, "CREATE TABLE votes (n INTEGER)");
    await sql(s, url, "INSERT INTO votes VALUES (1)");
    return { s, url };
  }
  const remove = (s: Stand, as: string, name = "inbox") => (as.includes("@") ? s.ask("site.remove", { name }, "klaptop", as) : s.ask("site.remove", { name }, as));
  /** Сайт цел: файлы, база и имя на месте. */
  async function intact(s: Stand, url: string): Promise<void> {
    expect(await (await page(s, url, "/site.css")).text()).toBe("h1 { color: teal }");
    expect(await sql(s, url, "SELECT n FROM votes")).toEqual({ rows: [{ n: 1 }] });
    expect(((await s.ask("site.get", { name: "inbox" })).result as { url: string }).url).toBe(url);
  }

  it("чужой сайт не удалить: сессия другого проекта, сессия без проекта и участник не-админ получают not_owner с именем хозяина — файлы, база и имя на месте", async () => {
    const { s, url } = await owned();
    // сессии стоят на машине админа и несут его признак: хозяевами он их не делает
    for (const as of [ALIEN, "loner@laptop", "kanya1"]) {
      const r = await remove(s, as);
      expect([as, r.ok, r.error]).toEqual([as, false, "not_owner"]);
      expect(r.why).toContain(CS);
    }
    await intact(s, url);
  });

  // чьё: правило хозяина сайта — удалить и заменить все файлы одинаково необратимо; имена сайтов одни на флот
  it("под именем чужого сайта не выложить: сессия другого проекта и сессия без проекта получают not_owner с именем хозяина, адреса в отказе нет", async () => {
    const { s, url } = await owned();
    for (const callsign of [ALIEN, "loner@laptop"]) {
      // названный адрес отказа не меняет: иначе отказ о нём назвал бы секретный адрес чужого сайта
      for (const more of [{}, { address: "mine" }]) {
        const r = await put(s, { callsign, files: [], ...more });
        expect([callsign, r.ok, r.error]).toEqual([callsign, false, "not_owner"]);
        expect(r.why).toContain(`${CS} и сессии проекта site`);
        expect(r.why).toContain("site_remove");
        expect(r.why).not.toContain(new URL(url).hostname);
      }
    }
    await intact(s, url);
  });

  it("автор и сессия его проекта выкладывают на то же имя; без проекта — только автор; имя свободно после удаления", async () => {
    const { s, url } = await owned();
    expect((await put(s)).result!.url).toBe(url);
    expect((await put(s, { callsign: CODER })).result!.url).toBe(url);
    s.state.sessions.push(session("stray@laptop"));
    const own = (await put(s, { name: "own", callsign: "loner@laptop" })).result!.url;
    expect(await put(s, { name: "own", callsign: "stray@laptop" })).toMatchObject({ ok: false, error: "not_owner" });
    expect((await put(s, { name: "own", callsign: "loner@laptop" })).result!.url).toBe(own);
    expect((await remove(s, "kyura1", "own")).ok).toBe(true);
    expect((await put(s, { name: "own", callsign: "stray@laptop" })).ok).toBe(true);
  });

  it("сайт удаляет сессия его проекта", async () => {
    const { s, url } = await owned();
    expect((await remove(s, CODER)).result).toEqual({ removed: true });
    const gone = await page(s, url, "/");
    expect(gone.status).toBe(404);
    await gone.text();
  });

  it("сайт удаляет админ флота со своего устройства", async () => {
    const { s } = await owned();
    expect((await remove(s, "kyura1")).result).toEqual({ removed: true });
    expect(await s.ask("site.get", { name: "inbox" })).toMatchObject({ ok: false, error: "no_site" });
  });

  it("сайт сессии без проекта удаляет только она сама и админ", async () => {
    const s = await fleet();
    s.state.sessions.push(session("stray@laptop"));
    await put(s, { callsign: "loner@laptop" });
    expect(await remove(s, "stray@laptop")).toMatchObject({ ok: false, error: "not_owner" });
    expect((await remove(s, "loner@laptop")).result).toEqual({ removed: true });
  });

  it("адрес записей проекта удаляет только админ: сессии проекта и автору записи — not_owner, адрес на месте", async () => {
    const s = await fleet();
    await gitSite(s.env, s.fleet, { name: "docs-site", project: "site", repo: "team/roles", folders: ["site", "fleet"], by: CS });
    const at = async () => (await published(s.env, s.fleet, "docs-site"))?.url;
    const url = await at();
    expect(url).toBeTruthy();
    expect(await remove(s, CS, "docs-site")).toMatchObject({ ok: false, error: "not_owner" });
    expect(await at()).toBe(url);
    expect((await remove(s, "kyura1", "docs-site")).result).toEqual({ removed: true });
  });

  it("база сайта — хозяевам: чужая сессия и участник не-админ в неё не пишут и не читают; сессия проекта, автор записи и админ — да", async () => {
    const { s, url } = await owned();
    const db = (as: string, q: string, name = "inbox") => (as.includes("@") ? s.ask("site.db", { name, sql: q }, "klaptop", as) : s.ask("site.db", { name, sql: q }, as));
    for (const as of [ALIEN, "loner@laptop", "kanya1"]) {
      expect([as, (await db(as, "DELETE FROM votes")).error]).toEqual([as, "not_owner"]);
      expect([as, (await db(as, "SELECT n FROM votes")).error]).toEqual([as, "not_owner"]);
    }
    await intact(s, url);
    for (const as of [CS, CODER, "kyura1"]) expect([as, (await db(as, "SELECT n FROM votes")).result]).toEqual([as, { rows: [{ n: 1 }] }]);
    // комментарии к странице записи читает и отвечает на них сессия проекта; чужой — отказ
    await gitSite(s.env, s.fleet, { name: "docs-site", project: "site", repo: "team/roles", folders: ["site", "fleet"], by: CS });
    expect((await db(CODER, "SELECT count(*) AS n FROM sb_comments", "docs-site")).result).toEqual({ rows: [{ n: 0 }] });
    expect(await db(ALIEN, "DELETE FROM sb_comments", "docs-site")).toMatchObject({ ok: false, error: "not_owner" });
  });

  // чьё: факт — 23 дек. 2026: комментарий участника не-админа к записи проекта оставался в базе, хотя писать его он может
  it("база записей проекта — и участнику не-админу: комментарий читает и помечает отправленным; чужому проекту — отказ, удалить адрес — отказ", async () => {
    const s = await fleet();
    await gitSite(s.env, s.fleet, { name: "docs-site", project: "site", repo: "team/roles", folders: ["site", "fleet"], by: CS });
    const url = (await published(s.env, s.fleet, "docs-site"))!.url;
    await sql(s, url, "INSERT INTO sb_comments (page, block, el, label, text, at) VALUES ('p.md', 'a', '0/1', 'Шаг', 'Почему так?', 1)");
    const db = (q: string) => s.ask("site.db", { name: "docs-site", sql: q }, "kanya1");
    expect((await db("SELECT text FROM sb_comments WHERE ticket IS NULL")).result).toEqual({ rows: [{ text: "Почему так?" }] });
    expect(await db("UPDATE sb_comments SET ticket = 'design@laptop'")).toMatchObject({ ok: true });
    expect((await db("SELECT ticket FROM sb_comments")).result).toEqual({ rows: [{ ticket: CS }] });
    expect(await s.ask("site.remove", { name: "docs-site" }, "kanya1")).toMatchObject({ ok: false, error: "not_owner" });
    s.state.projects[0]!.members = ["~yuri@example.com"];
    expect(await db("SELECT text FROM sb_comments")).toMatchObject({ ok: false, error: "forbidden" });
  });
});

describe("сайты: база и панель", () => {
  it("эталон 5 · одна база: строку сессии читает страница, строку страницы — сессия; ошибка SQL — отказ словом", async () => {
    const s = await fleet();
    const { url } = (await put(s)).result!;
    const asSession = (q: string, params?: unknown[]) => s.ask("site.db", { name: "inbox", sql: q, ...(params ? { params } : {}) }, "klaptop", CS);
    expect((await asSession("CREATE TABLE votes (day TEXT, n INTEGER)")).ok).toBe(true);
    expect((await asSession("INSERT INTO votes VALUES (?, ?)", ["2026-11-27", 3])).ok).toBe(true);
    expect(await sql(s, url, "SELECT * FROM votes WHERE day = ?", "2026-11-27")).toEqual({ rows: [{ day: "2026-11-27", n: 3 }] });
    await sql(s, url, "INSERT INTO votes VALUES (?, ?)", "2026-11-28", 5);
    expect((await asSession("SELECT n FROM votes ORDER BY day")).result).toEqual({ rows: [{ n: 3 }, { n: 5 }] });
    // таблицы панели есть в базе каждого сайта
    expect((await asSession("SELECT count(*) AS n FROM sb_comments")).result).toEqual({ rows: [{ n: 0 }] });
    expect(await asSession("SELEC nope")).toMatchObject({ ok: false, error: "bad_sql" });
    expect(await sql(s, url, "SELEC nope")).toMatchObject({ error: "bad_sql" });
    const bad = await page(s, url, "/_sb/db", { params: [] });
    expect([bad.status, (await bad.json<{ error: string }>()).error]).toEqual([400, "bad_input"]);
  });

  it("скрипт панели: настройки сайта стоят перед ним; выключатели и коммит идут как записаны", async () => {
    const s = await fleet();
    const kit = { fetch: async () => new Response("/* панель */") } as unknown as Fetcher;
    const withKit = stand(s.fleet, { env: { ASSETS: kit } });
    const { url } = (await put(s, { marks: false, commit: "a1b2c3d", dirty: true })).result!;
    const got = await withKit.http(new URL("/_sb/kit.js", url).href);
    expect(got.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await got.text()).toBe(`window.sbSite={"name":"inbox","comments":true,"marks":false,"commit":"a1b2c3d","dirty":true};\n/* панель */`);
    // сборка без файлов страницы скрипт не отдаёт
    const none = await page(s, url, "/_sb/kit.js");
    expect(none.status).toBe(404);
    await none.text();
  });

  // чьё: решение code-design-shop 23 дек. — вид страниц записей один и лежит у сайта: правка вида не трогает страниц
  it("общий вид страниц: стиль и его шрифты отдаёт каждый сайт файлами сборки; повтор с отпечатком — 304; чужого имени нет", async () => {
    const s = await fleet(), seen: string[] = [];
    const assets = { fetch: async (r: Request) => { seen.push(new URL(r.url).pathname); return r.headers.get("if-none-match") === '"c1"' ? new Response(null, { status: 304, headers: { etag: '"c1"' } }) : new Response("body {}", { headers: { etag: '"c1"' } }); } } as unknown as Fetcher;
    const w = stand(s.fleet, { env: { ASSETS: assets } }), { url } = (await put(s)).result!;
    const css = await w.http(new URL("/_sb/page.css", url).href);
    expect([css.status, css.headers.get("content-type"), css.headers.get("etag"), await css.text()]).toEqual([200, "text/css; charset=utf-8", '"c1"', "body {}"]);
    expect((await w.http(new URL("/_sb/page.css", url).href, { headers: { "if-none-match": '"c1"' } })).status).toBe(304);
    const font = await w.http(new URL("/_sb/onest-latin-wght-normal.woff2", url).href);
    expect([font.headers.get("content-type"), await font.text()]).toEqual(["font/woff2", "body {}"]);
    const no = await w.http(new URL("/_sb/other.css", url).href);
    expect([no.status, await no.text(), seen]).toEqual([404, "такого адреса нет\n", ["/_sb/page.css", "/_sb/page.css", "/_sb/onest-latin-wght-normal.woff2"]]);
  });

  it("эталон 8 · отправить: 3 черновика — одно сообщение с 3 пунктами сессии, которая выложила сайт, строки помечены его номером; черновиков нет — сообщения нет", async () => {
    const s = await fleet(), got = mail(s);
    const { url } = (await put(s, { commit: "a1b2c3d" })).result!;
    const add = (block: string, label: string, text: string, quote: string | null = null) => sql(s, url, "INSERT INTO sb_comments (page, block, el, label, quote, text, at) VALUES ('index.html', ?, '0/1', ?, ?, ?, 1)", block, label, quote, text);
    await add("queue", "Срочный тикет", "А если срочных два — кто первый?", "срочный встаёт впереди старших");
    await add("etalons", "8 · Отправить", "Нет эталона на пустую очередь.");
    await add("", "Шаг 3", "Шаг 3 раньше шага 2.");
    const sent = await (await page(s, url, "/_sb/submit", {})).json<{ ticket: string; comments: number }>();
    expect(sent).toEqual({ ticket: "m-1", comments: 3 });
    // исполнитель не назван — сессия, которая выложила сайт; автор — служба сайтов
    expect(got).toMatchObject([{ to: CS, from: ".sites" }]);
    expect(got[0]!.text).toBe(
      "Комментарии к сайту inbox · 3\n" +
        `${url} · коммит a1b2c3d\n\n` +
        "1. Блок «queue» · элемент «Срочный тикет»\n   > срочный встаёт впереди старших\n   А если срочных два — кто первый?\n\n" +
        "2. Блок «etalons» · элемент «8 · Отправить»\n   Нет эталона на пустую очередь.\n\n" +
        "3. Блок «страница» · элемент «Шаг 3»\n   Шаг 3 раньше шага 2.",
    );
    expect(await sql(s, url, "SELECT DISTINCT ticket FROM sb_comments")).toEqual({ rows: [{ ticket: "m-1" }] });
    // второй раз отправлять нечего
    expect(await (await page(s, url, "/_sb/submit", {})).json()).toEqual({ ticket: null, comments: 0 });
    expect(got).toHaveLength(1);
  });

  it("отправить: сайт сессии без проекта и сайт с выключенными комментариями никому не пишут — черновики остаются", async () => {
    const s = await fleet();
    const lone = (await put(s, { name: "lone", callsign: "loner@laptop" })).result!.url;
    await sql(s, lone, "INSERT INTO sb_comments (page, block, el, label, text, at) VALUES ('index.html', 'a', '', 'x', 'y', 1)");
    const no = await page(s, lone, "/_sb/submit", {});
    expect([no.status, (await no.json<{ error: string }>()).error]).toEqual([400, "no_project"]);
    expect(await sql(s, lone, "SELECT ticket FROM sb_comments")).toEqual({ rows: [{ ticket: null }] });
    const quiet = (await put(s, { name: "quiet", comments: false })).result!.url;
    const off = await page(s, quiet, "/_sb/submit", {});
    expect(off.status).toBe(404);
    await off.text();
  });

  // эталон 11 — чьё: слово пользователя 29 нояб. («в одной сессии редактирования может быть много комментов на разных страницах»)
  it("эталон 11 · у сайта много страниц: комментарий и метка помнят свою страницу; сообщение называет страницу каждого пункта", async () => {
    const s = await fleet(), got = mail(s);
    const { url } = (await put(s)).result!;
    const add = (at: string, block: string, text: string) => sql(s, url, "INSERT INTO sb_comments (page, block, el, label, quote, text, at) VALUES (?, ?, '0/1', 'Шаг', NULL, ?, 1)", at, block, text);
    await add("index.html", "order", "На главной шаг лишний.");
    await add("pages/flow.html", "order", "На схеме шага нет.");
    // блок с тем же именем на другой странице — другая метка
    await sql(s, url, "INSERT INTO sb_marks (page, block, seen) VALUES ('index.html', 'order', '[]')");
    await sql(s, url, "INSERT INTO sb_marks (page, block, seen) VALUES ('pages/flow.html', 'order', '[\"a\"]')");
    expect(await sql(s, url, "SELECT text FROM sb_comments WHERE page = ?", "pages/flow.html")).toEqual({ rows: [{ text: "На схеме шага нет." }] });
    expect(await sql(s, url, "SELECT seen FROM sb_marks WHERE page = ? AND block = ?", "pages/flow.html", "order")).toEqual({ rows: [{ seen: '["a"]' }] });
    // та же страница и тот же блок второй раз — отказ базы: метка одна
    expect((await sql(s, url, "INSERT INTO sb_marks (page, block, seen) VALUES ('index.html', 'order', '[]')")).error).toBe("bad_sql");
    await page(s, url, "/_sb/submit", {});
    expect(got).toHaveLength(1);
    expect(got[0]!.text).toContain("1. Страница index.html · Блок «order» · элемент «Шаг»\n   На главной шаг лишний.");
    expect(got[0]!.text).toContain("2. Страница pages/flow.html · Блок «order» · элемент «Шаг»\n   На схеме шага нет.");
  });

  // чьё: слово пользователя 2 дек. — жёлтая метка «прочитал» и клавиша A в документах сняты; 3 дек. — «Да» секции «Жёлтого на
  // страницах нет»: у сайта метки выключены, пока автор не включил их по просьбе человека
  it("метки «просмотрено» выключены, пока их не попросили: сайт, выложенный без слова о метках, — marks: false; с marks: true — включены; страница документа их не несёт, и адрес, заведённый с метками, теряет их со следующей версией страницы", async () => {
    const s = await fleet();
    const kit = { fetch: async () => new Response("/* панель */") } as unknown as Fetcher;
    const withKit = stand(s.fleet, { env: { ASSETS: kit } });
    const about = async (name: string) => {
      const url = ((await s.ask("site.get", { name })).result as { url: string }).url;
      return JSON.parse((await (await withKit.http(new URL("/_sb/kit.js", url).href)).text()).split("\n")[0]!.replace(/^window\.sbSite=|;$/g, "")) as { marks: boolean; comments: boolean };
    };
    await gitSite(s.env, s.fleet, { name: "docs-site", project: "site", repo: "team/roles", folders: ["site", "fleet"], by: CS });
    expect(await about("docs-site")).toMatchObject({ marks: false, comments: true });
    await put(s);
    expect(await about("inbox")).toMatchObject({ marks: false, comments: true });
    // сайт, которому метки включили, держит их
    await put(s, { marks: true });
    expect(await about("inbox")).toMatchObject({ marks: true });
  });

  // чьё: код — сайт по имени нужен пульту: адрес страниц документов и сессия, которая их ведёт
  it("site.get: адрес, кто выложил, коммит и кому идут комментарии; сайта нет — no_site", async () => {
    const s = await fleet();
    const { url } = (await put(s, { commit: "a1b2c3d", feedback: "review" })).result!;
    expect((await s.ask("site.get", { name: "inbox" })).result).toEqual({ url, by: CS, commit: "a1b2c3d", feedback: "review" });
    expect(await s.ask("site.get", { name: "nope" })).toMatchObject({ ok: false, error: "no_site" });
  });
});

// чьё: дизайн «Страница узнаёт об изменении» (тикет pmx6r0757-140) — чтение базы кадра не даёт: страница, читающая комментарии по кадру, не вызовет его сама
describe("сайты: кадр страницам", () => {
  it("выкладка и удаление — по кадру от .sites; запрос к базе — кадр, только если записал строки: и от сессии, и через вход сайта; чтение и ошибка SQL — ни одного", async () => {
    const s = await fleet();
    const { url } = (await put(s)).result!;
    expect(s.pages()).toEqual([{ type: "changed", from: ".sites" }]);
    const asSession = (q: string) => s.ask("site.db", { name: "inbox", sql: q }, "klaptop", CS);
    const add = "INSERT INTO sb_comments (page, block, el, label, text, at) VALUES ('index.html', 'a', '0/1', 'Шаг', 'Почему так?', 1)";
    // через настоящий вход сайта: запись комментария — один кадр, чтение — ноль
    expect(await sql(s, url, add)).toEqual({ rows: [] });
    expect(s.pages()).toEqual([{ type: "changed", from: ".sites" }]);
    expect((await sql(s, url, "SELECT text FROM sb_comments")).rows).toHaveLength(1);
    expect(await sql(s, url, "SELEC nope")).toMatchObject({ error: "bad_sql" });
    expect(s.pages()).toEqual([]);
    // тот же запрос от сессии-хозяина
    expect((await asSession("SELECT count(*) AS n FROM sb_comments")).result).toEqual({ rows: [{ n: 1 }] });
    expect(await asSession("UPDATE sb_comments SET reply = 'x' WHERE id = 999")).toMatchObject({ ok: true });
    expect(await s.ask("site.get", { name: "inbox" })).toMatchObject({ ok: true });
    expect(s.pages()).toEqual([]);
    expect(await asSession("UPDATE sb_comments SET reply = 'Потому что' WHERE id = 1")).toMatchObject({ ok: true });
    expect(s.pages()).toEqual([{ type: "changed", from: ".sites" }]);
    expect(await s.ask("site.remove", { name: "нет" })).toMatchObject({ ok: false });
    expect(s.pages()).toEqual([]);
    expect(await s.ask("site.remove", { name: "inbox" })).toMatchObject({ ok: true });
    expect(s.pages()).toEqual([{ type: "changed", from: ".sites" }]);
  });

  it("«отправить»: комментарии ушли автору — кадр от .sites: строки получили номер сообщения; черновиков нет — ни одного", async () => {
    const s = await fleet();
    mail(s);
    const { url } = (await put(s)).result!;
    await sql(s, url, "INSERT INTO sb_comments (page, block, el, label, text, at) VALUES ('index.html', 'a', '0/1', 'Шаг', 'Почему так?', 1)");
    s.pages();
    expect(await (await page(s, url, "/_sb/submit", {})).json()).toEqual({ ticket: "m-1", comments: 1 });
    expect(s.pages().map((f) => f.from)).toEqual([".sites"]);
    expect(await (await page(s, url, "/_sb/submit", {})).json()).toEqual({ ticket: null, comments: 0 });
    expect(s.pages()).toEqual([]);
  });
});

describe("сайты: замечания выкладки", () => {
  // чьё: замер аналитика 6–8 дек. — сайт poe2-rethink: четыре замечания стояли пять выкладок подряд, автор о них не сказал ни слова;
  // ответ не отличал повтор от нового замечания
  it("замечание, которое стоит не первую выкладку, называет их число; исправленное уходит, счёт начинается заново", async () => {
    const s = await fleet();
    const D = "d".repeat(64), E = "e".repeat(64);
    await stored(s, D, `<section data-block id="t"><table><tr><td>1</td></tr></table></section>`);
    await stored(s, E, `<section data-block id="t"><table><tr><td>2</td></tr></table></section>`);
    const notes = async (hash: string) => ((await put(s, { files: [{ path: "index.html", hash, size: 14 }] })).result as unknown as { notes: { sign: string; text: string }[] }).notes;
    const first = await notes(D);
    expect(first.map((n) => n.sign)).toEqual(["таблица"]);
    expect(first[0]!.text).not.toContain("подряд");
    // страница изменилась, замечание то же — повтор назван числом и просит решения
    expect((await notes(E))[0]!.text).toBe(`${first[0]!.text}. Замечание стоит выкладок подряд: 2 — поправь сейчас или напиши человеку в ответе, почему оставляешь`);
    expect((await notes(D))[0]!.text).toContain("выкладок подряд: 3");
    expect(await notes(A)).toEqual([]);
    expect(await notes(D)).toEqual(first);
  });

  // чьё: совет по выкладке прода 8 дек. — разбор страниц стоял до записи сайта: его сбой оставлял по адресу прежнюю версию
  it("сбой замечаний выкладку не останавливает: сайт записан, новая версия по адресу, сбой назван в журнале", async () => {
    const s = await fleet();
    const url = (await put(s)).result!.url;
    await stored(s, B, "body{color:red}");
    // страница не читается — замечания взять неоткуда
    const get = s.env.FILES.get.bind(s.env.FILES), broken = vi.spyOn(s.env.FILES, "get").mockImplementation(((key: string, ...more: []) => (key.endsWith(A) ? Promise.reject(new Error("хранилище молчит")) : get(key, ...more))));
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect((await put(s, { files: FILES.slice(0, 2) })).result).toEqual({ url, notes: [] });
      expect(said.mock.calls.map(([l]) => JSON.parse(String(l))).find((l) => l.msg === "замечания выкладки не посчитаны")).toMatchObject({ site: "inbox", why: expect.any(String) });
    } finally {
      said.mockRestore();
      broken.mockRestore();
    }
    expect((await page(s, url, "/js/app.js")).status).toBe(404);
    expect(await (await page(s, url, "/site.css")).text()).toBe("body{color:red}");
  });

  it("запись сайта не читается — хозяина не узнать: новая выкладка встаёт на её место, причина в журнале", async () => {
    const s = await fleet();
    const url = (await put(s)).result!.url;
    await s.env.FILES.put(`sites/${new URL(url).hostname.slice(0, -TAIL.length)}.json`, "не запись");
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect((await put(s)).result!.url).toBe(url);
      expect(said.mock.calls.some(([l]) => String(l).includes("запись сайта не читается"))).toBe(true);
    } finally {
      said.mockRestore();
    }
    expect((await page(s, url, "/site.css")).status).toBe(200);
  });

  // чьё: совет по выкладке прода 8 дек. — повтор выкладки после обрыва ответа завышал число на 1
  it("повтор той же выкладки — те же файлы — счёт «выкладок подряд» не увеличивает; изменённая страница — увеличивает", async () => {
    const s = await fleet();
    const D = "d".repeat(64), E = "e".repeat(64);
    await stored(s, D, `<section data-block id="t"><table><tr><td>1</td></tr></table></section>`);
    await stored(s, E, `<section data-block id="t"><table><tr><td>2</td></tr></table></section>`);
    const notes = async (hash: string) => ((await put(s, { files: [{ path: "index.html", hash, size: 14 }] })).result as unknown as { notes: { text: string }[] }).notes;
    const first = await notes(D);
    expect(await notes(D)).toEqual(first);
    expect((await notes(E))[0]!.text).toContain("выкладок подряд: 2");
    expect((await notes(E))[0]!.text).toContain("выкладок подряд: 2");
    expect((await notes(D))[0]!.text).toContain("выкладок подряд: 3");
  });
});

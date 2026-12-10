// Эталоны «страница записи и сайт из git». Источник свойств — закреплённые слова дизайна «Память проекта — папка в git»: «Служба читает
// файл записи из git в момент запроса и отдаёт страницей. Копии страницы в отдельном хранилище нет»; «Записал файлы — сайт обновился».
import { describe, expect, it } from "vitest";
import { type DefFile, factoryFleet } from "../../test/factory.ts";
import { type Stand } from "../../test/stand.ts";
import { gitSite } from "./sites/contract.ts";
import { KIT_LINE } from "./sites/sites.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128]);
const RECORD = "---\nname: Очередь выкладки\ndescription: Как сборка проходит очередь\ntype: design\ntags: []\n---\nВводное.\n\n## 🔒 Очередь одна {#one}\nнарушена: вторая очередь — check@box\n\nОчередь выкладки одна.\n\n## 🟡 Отказ {#refuse}\n\nОтказ не теряет номер.\n";

/** Флот с проектом «site», определение которого лежит в папке site репозитория team/roles, и файлами этого репозитория: путь → содержимое.
 *  Файлы тест меняет на месте — так, как их меняет коммит. calls — запросы содержимого к GitHub по порядку. */
async function fleet(files: Record<string, string | Uint8Array>): Promise<{ s: Stand; calls: string[] }> {
  const def: DefFile = { text: JSON.stringify({ project: "site", posts: {}, on: [] }), sha: "c1", dir: "site" };
  const s = await factoryFleet(def);
  expect(await s.ask("factory.apply", { project: "site", repo: "team/roles/site" })).toMatchObject({ ok: true });
  const base = s.state.net, calls: string[] = [];
  s.state.net = (url, init) => {
    const path = decodeURIComponent(new URL(url).pathname), at = "/repos/team/roles/contents/";
    if (!path.startsWith(at) || !String((init?.headers as Record<string, string>)?.accept).includes("raw")) return base(url, init);
    calls.push(path.slice(at.length));
    const body = files[path.slice(at.length)];
    // на путь папки GitHub отвечает списком JSON
    if (Object.keys(files).some((f) => f.startsWith(path.slice(at.length) + "/"))) return Response.json([]);
    return body === undefined ? new Response("{}", { status: 404 }) : new Response(body, { headers: { "content-type": "application/vnd.github.raw+json; charset=utf-8" } });
  };
  s.seen.net.length = 0;
  return { s, calls };
}
const address = async (s: Stand, fields: Record<string, unknown>) => ((await s.ask("site.get", fields)).result as { url: string }).url;
const get = (s: Stand, url: string, path: string, headers?: Record<string, string>) => s.http(new URL(path, url).href, headers ? { headers } : undefined);

describe("сайт записей проекта: страница записи из git", () => {
  it("эталон 1 · адрес выдаётся при первом запросе, без выкладки; страница записи рисуется из её файла в момент запроса", async () => {
    const files: Record<string, string | Uint8Array> = { "site/memory/code/d-queue.md": RECORD };
    const { s, calls } = await fleet(files);
    const url = await address(s, { name: "docs-site" });
    expect(url).toMatch(/^https:\/\/docs-site-[a-z2-7]{16}-t\.sites\.test\/$/);
    // адрес у сайта один: второй запрос называет тот же
    expect(await address(s, { name: "docs-site" })).toBe(url);

    s.seen.net.length = 0;
    const page = await get(s, url, "/code/d-queue.html");
    expect([page.status, page.headers.get("content-type"), page.headers.get("cache-control")]).toEqual([200, "text/html; charset=utf-8", "no-cache, no-transform"]);
    const html = await page.text();
    expect(html).toContain("<h1>Очередь выкладки</h1>");
    expect(html).toContain('<section data-block data-part="one" id="one">');
    expect(html.endsWith(KIT_LINE)).toBe(true);
    // чьё: код — замер тикета: открытие страницы записи — три запроса к GitHub (установка, токен, файл); голову ветки отдельно не спрашивают
    expect(s.seen.net.map((n) => new URL(n.url).pathname)).toEqual(["/repos/team/roles/installation", "/app/installations/5/access_tokens", "/repos/team/roles/contents/site/memory/code/d-queue.md"]);
    // копии нет: коммит сменил файл — страница уже новая
    files["site/memory/code/d-queue.md"] = RECORD.replace("Очередь выкладки одна.", "Очередей выкладки две.");
    expect(await (await get(s, url, "/code/d-queue.html")).text()).toContain("Очередей выкладки две.");
    // записи нет в папке проекта — ищется в общей папке флота; нет и там — 404
    files["fleet/memory/rules.md"] = "---\nname: Правила флота\ndescription: Общее\ntype: rules\ntags: []\n---\nОбщее правило.\n";
    calls.length = 0;
    expect(await (await get(s, url, "/rules.html")).text()).toContain("<h1>Правила флота</h1>");
    expect(calls).toEqual(["site/memory/rules.md", "fleet/memory/rules.md"]);
    expect((await get(s, url, "/code/nope.html")).status).toBe(404);
  });

  it("эталон 2 · тот же путь с .md — сам файл записи текстом", async () => {
    const { s } = await fleet({ "site/memory/code/d-queue.md": RECORD });
    const url = await address(s, { name: "docs-site" });
    const md = await get(s, url, "/code/d-queue.md");
    expect([md.status, md.headers.get("content-type"), await md.text()]).toEqual([200, "text/markdown; charset=utf-8", RECORD]);
  });

  it("эталон 3 · части страницы для панели — разбором того же файла: состояние, «нарушена», имя записи", async () => {
    const files: Record<string, string | Uint8Array> = { "site/memory/code/d-queue.md": RECORD };
    const { s } = await fleet(files);
    const url = await address(s, { name: "docs-site" });
    const parts = async (ids: string[]) => (await (await s.http(new URL("/_sb/parts", url).href, { method: "POST", body: JSON.stringify({ ids, page: "code/d-queue.html" }) })).json()) as { rows: Record<string, unknown>[]; own: string | null };
    expect(await parts(["one", "refuse", "нет такой"])).toEqual({
      own: "d-queue",
      rows: [
        { id: "one", title: "Очередь одна", text: "Очередь выкладки одна.", state: "bad", note: "вторая очередь — check@box", doc: "d-queue", docTitle: "Очередь выкладки" },
        { id: "refuse", title: "Отказ", text: "Отказ не теряет номер.", state: "ask", doc: "d-queue", docTitle: "Очередь выкладки" },
      ],
    });
    // расхождение сняли в файле — часть снова держится: таблицы частей, которая отстала бы, нет
    files["site/memory/code/d-queue.md"] = RECORD.replace("нарушена: вторая очередь — check@box\n", "");
    expect((await parts(["one"])).rows).toMatchObject([{ id: "one", state: "ok" }]);
  });
});

describe("сайт из папки проекта в git", () => {
  const FILES = { "site/sites/report/index.html": "<h1>Отчёт</h1>", "site/sites/report/img/logo.png": PNG, "site/sites/report/data/rows.json": "[1]", "other/sites/report/secret.txt": "чужое", "site/secret.txt": "вне сайта" };

  it("эталон 4 · файл сайта из git текстом и байтами: страница — со строкой панели, картинка — байт в байт", async () => {
    const files: Record<string, string | Uint8Array> = { ...FILES };
    const { s } = await fleet(files);
    const url = await address(s, { name: "report", project: "site" });
    expect(url).toMatch(/^https:\/\/report-[a-z2-7]{16}-t\.sites\.test\/$/);
    const index = await get(s, url, "/");
    expect([index.status, index.headers.get("content-type"), await index.text()]).toEqual([200, "text/html; charset=utf-8", "<h1>Отчёт</h1>" + KIT_LINE]);
    const png = await get(s, url, "/img/logo.png");
    expect([png.status, png.headers.get("content-type"), png.headers.get("content-length")]).toEqual([200, "image/png", String(PNG.length)]);
    expect(new Uint8Array(await png.arrayBuffer())).toEqual(PNG);
    // записал файл — сайт обновился
    files["site/sites/report/index.html"] = "<h1>Отчёт 2</h1>";
    expect(await (await get(s, url, "/")).text()).toBe("<h1>Отчёт 2</h1>" + KIT_LINE);
    // база сайта — как у выложенного
    const db = await s.http(new URL("/_sb/db", url).href, { method: "POST", body: JSON.stringify({ sql: "SELECT count(*) AS n FROM sb_comments" }) });
    expect(await db.json()).toEqual({ rows: [{ n: 0 }] });
  });

  it("эталон 5 · путь вне разрешённых папок — 404, к GitHub запрос не идёт; папка — не файл", async () => {
    const { s, calls } = await fleet({ ...FILES });
    const url = await address(s, { name: "report", project: "site" });
    calls.length = 0;
    for (const path of ["/..%2f..%2f..%2fother/sites/report/secret.txt", "/img/%2e%2e%2f%2e%2e%2f%2e%2e%2fsecret.txt", "/img//logo.png", "/img%5c..%5clogo.png"]) {
      const r = await get(s, url, path);
      expect([path, r.status]).toEqual([path, 404]);
    }
    expect(calls).toEqual([]);
    // файла нет ни в папке проекта, ни в общей; путь папки — тоже не файл
    expect((await get(s, url, "/nope.css")).status).toBe(404);
    expect((await get(s, url, "/img")).status).toBe(404);
    expect(calls).toEqual(["site/sites/report/nope.css", "fleet/sites/report/nope.css", "site/sites/report/img", "fleet/sites/report/img"]);
    // сайт записей отдаёт только записи: файл папки проекта вне memory/ с него не читается
    const docs = await address(s, { name: "docs-site" });
    calls.length = 0;
    for (const path of ["/secret.txt", "/..%2fsecret.md", "/sites/report/index.html"]) expect([path, (await get(s, docs, path)).status]).toEqual([path, 404]);
    expect(calls).toEqual(["site/memory/sites/report/index.md", "fleet/memory/sites/report/index.md"]);
  });

  it("эталон 6 · повторный запрос с отпечатком — 304; файл сменился — отпечаток другой", async () => {
    const files: Record<string, string | Uint8Array> = { ...FILES, "site/memory/stand.md": "Стенд на первой машине.\n" };
    const { s } = await fleet(files);
    const url = await address(s, { name: "report", project: "site" }), docs = await address(s, { name: "docs-site" });
    for (const [at, path, file, next] of [[url, "/img/logo.png", "site/sites/report/img/logo.png", new Uint8Array([1, 2, 3])], [url, "/", "site/sites/report/index.html", "<h1>Новое</h1>"], [docs, "/stand.html", "site/memory/stand.md", "Стенд на второй.\n"]] as const) {
      const first = await get(s, at, path), etag = first.headers.get("etag")!;
      expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
      const same = await get(s, at, path, { "if-none-match": etag });
      expect([path, same.status, same.headers.get("etag"), await same.text()]).toEqual([path, 304, etag, ""]);
      files[file] = next;
      const fresh = await get(s, at, path, { "if-none-match": etag });
      expect([path, fresh.status, fresh.headers.get("etag") === etag]).toEqual([path, 200, false]);
    }
  });

  it("эталон 7 · вход для соседа служб: «дать сайту адрес» из git — адрес с секретом, прежний при повторе; источник меняется вместе с вызовом", async () => {
    const { s } = await fleet({ "site/sites/report/index.html": "<h1>Отчёт</h1>", "moved/sites/report/index.html": "<h1>Переехал</h1>" });
    const url = await gitSite(s.env, s.fleet, { name: "report", project: "site", repo: "team/roles", folders: ["site", "fleet"] });
    expect(url).toMatch(/^https:\/\/report-[a-z2-7]{16}-t\.sites\.test\/$/);
    expect(await (await get(s, url, "/")).text()).toContain("Отчёт");
    expect((await s.ask("site.get", { name: "report" })).result).toMatchObject({ url, by: "" });
    // папка проекта сменилась — тот же адрес читает новую
    expect(await gitSite(s.env, s.fleet, { name: "report", project: "site", repo: "team/roles", folders: ["moved", "fleet"] })).toBe(url);
    expect(await (await get(s, url, "/")).text()).toContain("Переехал");
    // GitHub не ответил — отказ словом, а не пустая страница
    s.state.net = () => new Response("{}", { status: 500 });
    const down = await get(s, url, "/");
    expect([down.status, await down.text()]).toEqual([502, "файл из git не прочитан: GitHub ответил 500\n"]);
  });
});

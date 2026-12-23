// Эталоны «страница записи и сайт из git». Источник свойств — закреплённые слова дизайна «Память проекта — папка в git»: «Служба читает
// файл записи из git в момент запроса и отдаёт страницей. Копии страницы в отдельном хранилище нет»; «Записал файлы — сайт обновился».
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type Stand } from "../../test/stand.ts";
import { repoFleet } from "../../test/workshop.ts";
import { gitSite } from "./sites/contract.ts";
import { KIT_LINE } from "./sites/sites.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128]);
const RECORD = "---\nname: Очередь выкладки\ndescription: Как сборка проходит очередь\ntype: design\ntags: []\n---\nВводное.\n\n## 🔒 Очередь одна {#one}\nнарушена: вторая очередь — check@box\n\nОчередь выкладки одна.\n\n## 🟡 Отказ {#refuse}\n\nОтказ не теряет номер.\n";

/** Флот с проектом «site», папка которого в записи проекта — site репозитория team/roles (определение не применено), и файлами этого репозитория: путь → содержимое.
 *  Файлы тест меняет на месте — так, как их меняет коммит. calls — запросы содержимого к GitHub по порядку; условный запрос, на который
 *  GitHub ответил «не изменилось» (в предел запросов он не идёт), — с пометкой «= 304». */
async function fleet(files: Record<string, string | Uint8Array>): Promise<{ s: Stand; calls: string[]; issued: () => number }> {
  const s = await repoFleet({ files: {}, sha: "c1" });
  // выпуски токена считаются с рождения флота
  let tokens = 0;
  const net = s.state.net;
  s.state.net = (url, init) => (new URL(url).pathname.endsWith("/access_tokens") && tokens++, net(url, init));
  s.state.projects = s.state.projects.map((p) => (p.id === "site" ? { ...p, repo: "team/roles/site" } : p));
  const base = s.state.net, calls: string[] = [];
  s.state.net = (url, init) => {
    const path = decodeURIComponent(new URL(url).pathname), at = "/repos/team/roles/contents/";
    if (!path.startsWith(at) || !String((init?.headers as Record<string, string>)?.accept).includes("raw")) return base(url, init);
    const body = files[path.slice(at.length)];
    // отпечаток содержимого — как у GitHub: условный запрос с ним получает «не изменилось» без тела
    const etag = body === undefined ? "" : `W/"${createHash("sha1").update(body).digest("hex")}"`;
    const same = !!etag && (init?.headers as Record<string, string>)["if-none-match"] === etag;
    calls.push(path.slice(at.length) + (same ? " = 304" : ""));
    if (same) return new Response(null, { status: 304, headers: { etag } });
    // на путь папки GitHub отвечает списком JSON
    if (Object.keys(files).some((f) => f.startsWith(path.slice(at.length) + "/"))) return Response.json([]);
    return body === undefined ? new Response("{}", { status: 404 }) : new Response(body, { headers: { "content-type": "application/vnd.github.raw+json; charset=utf-8", etag } });
  };
  s.seen.net.length = 0;
  return { s, calls, issued: () => tokens };
}
let commits = 0;
/** Сигнал машины о коммите, который тронул папку сайта проекта: ответ — что служба сказала об этом сайте. */
const pushed = async (s: Stand, name: string, project: string, as: [string, string] = ["klaptop", "a@laptop"]) =>
  ((await s.ask("memory.pushed", { repo: "team/roles", commit: `site${commits++}`, project, by: as[1], paths: [], records: [], sites: [{ name }], fixed: [], dropped: [], asked: [], broken: [] }, as[0])).result as { sites: { url?: string; why?: string }[] }).sites[0]!;
/** Адрес сайта: сайту записей проекта его даёт запрос, сайту из папки sites/<имя> — сигнал о коммите в неё. */
const address = async (s: Stand, fields: { name: string; project?: string }) => (fields.project ? (await pushed(s, fields.name, fields.project)).url! : ((await s.ask("site.get", fields)).result as { url: string }).url);
const get = (s: Stand, url: string, path: string, headers?: Record<string, string>) => s.http(new URL(path, url).href, headers ? { headers } : undefined);

describe("сайт записей проекта: страница записи из git", () => {
  it("эталон 1 · адрес выдаётся при первом запросе, без выкладки; страница записи рисуется из её файла в момент запроса", async () => {
    const files: Record<string, string | Uint8Array> = { "site/memory/code/d-queue.md": RECORD };
    const { s, calls } = await fleet(files);
    const url = await address(s, { name: "docs-site" });
    expect(url).toMatch(/^https:\/\/docs-site-[a-z2-7]{16}-t\.sites\.test\/$/);
    // адрес у сайта один: второй запрос называет тот же
    expect(await address(s, { name: "docs-site" })).toBe(url);

    // первое открытие выпускает экземпляру токен GitHub; счёт — со второго
    expect((await get(s, url, "/code/d-queue.html")).status).toBe(200);
    s.seen.net.length = 0;
    const page = await get(s, url, "/code/d-queue.html");
    expect([page.status, page.headers.get("content-type"), page.headers.get("cache-control")]).toEqual([200, "text/html; charset=utf-8", "no-cache, no-transform"]);
    const html = await page.text();
    expect(html).toContain("<h1>Очередь выкладки</h1>");
    expect(html).toContain('<section data-block data-part="one" id="one">');
    expect(html.endsWith(KIT_LINE)).toBe(true);
    // чьё: код — замер тикета: открытие страницы записи — один ряд запросов к GitHub, страница и текст записи разом: токен экземпляр уже выпустил (первым
    // открытием), голову ветки отдельно не спрашивают, части страница несёт в себе
    expect(s.seen.net.map((n) => new URL(n.url).pathname)).toEqual(["html", "md"].map((x) => `/repos/team/roles/contents/site/memory/code/d-queue.${x}`));
    // копии нет: коммит сменил файл — страница уже новая
    files["site/memory/code/d-queue.md"] = RECORD.replace("Очередь выкладки одна.", "Очередей выкладки две.");
    expect(await (await get(s, url, "/code/d-queue.html")).text()).toContain("Очередей выкладки две.");
    // записи нет в папке проекта — ищется в общей папке флота; нет и там — 404
    files["fleet/memory/rules.md"] = "---\nname: Правила флота\ndescription: Общее\ntype: rules\ntags: []\n---\nОбщее правило.\n";
    calls.length = 0;
    expect(await (await get(s, url, "/rules.html")).text()).toContain("<h1>Правила флота</h1>");
    expect(calls).toEqual(["site/memory/rules.html", "site/memory/rules.md", "fleet/memory/rules.html", "fleet/memory/rules.md"]);
    expect((await get(s, url, "/code/nope.html")).status).toBe(404);
  });

  // чьё: задание code-design-shop 23 дек. — запись в двух формах: текст сессиям, нарисованная страница человеку
  it("эталон 15 · рядом с записью лежит её страница — отдаётся она как есть, со строкой панели; .md — прежний текст; убрали — снова рисуется из текста", async () => {
    const drawn = "<!doctype html><h1>Нарисовано</h1>", files: Record<string, string | Uint8Array> = { "site/memory/code/d-queue.md": RECORD, "site/memory/code/d-queue.html": drawn, "fleet/memory/code/d-queue.html": "чужая" };
    const { s, calls } = await fleet(files), url = await address(s, { name: "docs-site" });
    const page = await get(s, url, "/code/d-queue.html"), mark = page.headers.get("etag")!;
    expect([page.status, page.headers.get("content-type"), await page.text()]).toEqual([200, "text/html; charset=utf-8", drawn + KIT_LINE]);
    expect(await (await get(s, url, "/code/d-queue.md")).text()).toBe(RECORD);
    calls.length = 0;
    expect((await get(s, url, "/code/d-queue.html", { "if-none-match": mark })).status).toBe(304);
    expect(calls).toContain("site/memory/code/d-queue.html = 304");
    // страницу убрали: в папке проекта остался текст, страница общей папки под его именем не встаёт
    delete files["site/memory/code/d-queue.html"];
    expect(await (await get(s, url, "/code/d-queue.html", { "if-none-match": mark })).text()).toContain("<h1>Очередь выкладки</h1>");
  });

  it("эталон 2 · тот же путь с .md — сам файл записи текстом", async () => {
    const { s } = await fleet({ "site/memory/code/d-queue.md": RECORD });
    const url = await address(s, { name: "docs-site" });
    const md = await get(s, url, "/code/d-queue.md");
    expect([md.status, md.headers.get("content-type"), await md.text()]).toEqual([200, "text/markdown; charset=utf-8", RECORD]);
    // текст записи читает экран «Документы» с адреса флота: файлу записи чтение с другого источника разрешено, странице — нет
    expect(md.headers.get("access-control-allow-origin")).toBe("*");
    expect((await get(s, url, "/code/d-queue.html")).headers.get("access-control-allow-origin")).toBeNull();
  });

  it("эталон 3 · части для панели страница несёт в себе — разбором того же файла: состояние, «нарушена», имя записи; второго запроса за ними нет", async () => {
    const files: Record<string, string | Uint8Array> = { "site/memory/code/d-queue.md": RECORD };
    const { s, calls } = await fleet(files);
    const url = await address(s, { name: "docs-site" });
    const parts = async () => JSON.parse(/<script type="application\/json" id="sb-parts">(.*)<\/script>/.exec(await (await get(s, url, "/code/d-queue.html")).text())![1]!) as { rows: Record<string, unknown>[]; own: string | null };
    expect(await parts()).toEqual({
      own: "d-queue",
      rows: [
        { id: "one", title: "Очередь одна", text: "Очередь выкладки одна.", state: "bad", note: "вторая очередь — check@box", doc: "d-queue", docTitle: "Очередь выкладки" },
        { id: "refuse", title: "Отказ", text: "Отказ не теряет номер.", state: "ask", doc: "d-queue", docTitle: "Очередь выкладки" },
      ],
    });
    // расхождение сняли в файле — часть снова держится: таблицы частей, которая отстала бы, нет
    files["site/memory/code/d-queue.md"] = RECORD.replace("нарушена: вторая очередь — check@box\n", "");
    expect((await parts()).rows).toMatchObject([{ id: "one", state: "ok" }, { id: "refuse" }]);
    // страница с частями — одно чтение файла на открытие; рядом спрошено, нет ли нарисованной
    expect(calls.filter((c) => c.endsWith(".md"))).toEqual(["site/memory/code/d-queue.md", "site/memory/code/d-queue.md"]);
    // запись без секций со знаком данных частей не несёт
    files["site/memory/stand.md"] = "Стенд на первой машине.\n";
    expect(await (await get(s, url, "/stand.html")).text()).not.toContain("sb-parts");
  });

  it("эталон 8 · файлы подряд — один выпуск токена на экземпляр: страница записи стоит два запроса к GitHub — нарисованная и текст разом", async () => {
    const { s, issued } = await fleet({ "site/memory/code/d-queue.md": RECORD, "site/memory/stand.md": "Стенд на первой машине.\n" });
    const url = await address(s, { name: "docs-site" });
    s.seen.net.length = 0;
    expect((await get(s, url, "/code/d-queue.html")).status).toBe(200);
    expect((await get(s, url, "/stand.html")).status).toBe(200);
    expect(s.seen.net.map((n) => new URL(n.url).pathname)).toEqual(["/repos/team/roles/installation", "/app/installations/5/access_tokens", ...["code/d-queue", "stand"].flatMap((n) => ["html", "md"].map((x) => `/repos/team/roles/contents/site/memory/${n}.${x}`))]);
    // два файла — токен выпущен один раз, первым из них
    expect(issued()).toBe(1);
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
    expect(calls).toEqual(["site", "fleet"].flatMap((f) => ["html", "md"].map((x) => `${f}/memory/sites/report/index.${x}`)));
  });

  it("эталон 6 · повторный запрос с отпечатком — условный запрос к GitHub и 304 браузеру без чтения файла; файл сменился — новая страница", async () => {
    const files: Record<string, string | Uint8Array> = { ...FILES, "site/memory/stand.md": "Стенд на первой машине.\n" };
    const { s, calls } = await fleet(files);
    const url = await address(s, { name: "report", project: "site" }), docs = await address(s, { name: "docs-site" });
    for (const [at, path, file, next] of [[url, "/img/logo.png", "site/sites/report/img/logo.png", new Uint8Array([1, 2, 3])], [url, "/", "site/sites/report/index.html", "<h1>Новое</h1>"], [docs, "/stand.html", "site/memory/stand.md", "Стенд на второй.\n"]] as const) {
      const first = await get(s, at, path), etag = first.headers.get("etag")!;
      // отпечаток — версия рисовки и отпечаток содержимого от GitHub
      expect(etag).toMatch(/^"[0-9a-f]{16}\.[\w-]+"$/);
      calls.length = 0;
      const same = await get(s, at, path, { "if-none-match": etag });
      expect([path, same.status, same.headers.get("etag"), await same.text()]).toEqual([path, 304, etag, ""]);
      // GitHub спрошен условно и ответил «не изменилось». В предел запросов идёт один вопрос и только у записи: не появилась ли её страница
      const beside = file.endsWith(".md") ? [file.replace(".md", ".html")] : [];
      expect(calls).toEqual([...beside, file + " = 304"]);
      // браузер за сжатием называет отпечаток слабым — тот же ответ
      expect((await get(s, at, path, { "if-none-match": "W/" + etag })).status).toBe(304);
      // рисовка сборки другая (версия в отпечатке не та) — страница отдаётся заново, хотя файл тот же
      expect((await get(s, at, path, { "if-none-match": etag.replace(/^"[0-9a-f]{16}/, '"0000000000000000') })).status).toBe(200);
      files[file] = next;
      calls.length = 0;
      const fresh = await get(s, at, path, { "if-none-match": etag });
      expect([path, fresh.status, fresh.headers.get("etag") === etag]).toEqual([path, 200, false]);
      expect(calls).toEqual([...beside, file]);
      expect(typeof next === "string" ? await fresh.text() : new Uint8Array(await fresh.arrayBuffer())).toEqual(typeof next === "string" ? expect.stringContaining(next.trim()) : next);
    }
  });

  it("эталон 7 · вход для соседа служб: «дать сайту адрес» из git — адрес с секретом, прежний при повторе; источник меняется вместе с вызовом", async () => {
    const { s } = await fleet({ "site/sites/report/index.html": "<h1>Отчёт</h1>", "moved/sites/report/index.html": "<h1>Переехал</h1>" });
    const { url, fresh } = await gitSite(s.env, s.fleet, { name: "report", project: "site", repo: "team/roles", folders: ["site", "fleet"] });
    expect(fresh).toBe(true);
    expect(url).toMatch(/^https:\/\/report-[a-z2-7]{16}-t\.sites\.test\/$/);
    expect(await (await get(s, url, "/")).text()).toContain("Отчёт");
    expect((await s.ask("site.get", { name: "report" })).result).toMatchObject({ url, by: "" });
    // папка проекта сменилась — тот же адрес читает новую
    expect(await gitSite(s.env, s.fleet, { name: "report", project: "site", repo: "team/roles", folders: ["moved", "fleet"] })).toEqual({ url, fresh: false });
    expect(await (await get(s, url, "/")).text()).toContain("Переехал");
    // GitHub не ответил — отказ словом, а не пустая страница
    s.state.net = () => new Response("{}", { status: 500 });
    const down = await get(s, url, "/");
    expect([down.status, await down.text()]).toEqual([502, "файл из git не прочитан: GitHub ответил 500\n"]);
  });
  // Источник свойств — закреплённое: «коммит обновляет сайт» (дизайн «Память проекта — папка в git»); что источник один и выкладка папкой
  // такого сайта — отказ: решение тикета pmx6r0757-w507
  it("эталон 13 · сайт выложен папкой, затем его папка появилась в git: коммит переводит его на git — виден файл из git, прежних файлов нет; выложить его папкой снова — отказ с адресом", async () => {
    const files: Record<string, string> = { "site/sites/report/index.html": "<h1>Из git</h1>" };
    const { s } = await fleet(files);
    s.state.sessions = [{ callsign: "a@laptop", machine: "laptop", spec: { name: "a", cwd: "/w", project: "site" } } as never];
    const [A, B] = ["a".repeat(64), "b".repeat(64)];
    await s.env.FILES.put(`files/${s.fleet}/${A}`, "<h1>Выложено папкой</h1>");
    await s.env.FILES.put(`files/${s.fleet}/${B}`, "h1 {}");
    const publish = () => s.ask("sites.put", { name: "report", callsign: "a@laptop", commit: "c0ffee1", feedback: "lead", marks: true, files: [{ path: "index.html", hash: A, size: 24 }, { path: "old.css", hash: B, size: 5 }] }, "klaptop");
    const { url } = (await publish()).result as { url: string };
    expect(await (await get(s, url, "/")).text()).toContain("Выложено папкой");

    expect(await address(s, { name: "report", project: "site" })).toBe(url);
    expect(await (await get(s, url, "/")).text()).toContain("Из git");
    expect((await get(s, url, "/old.css")).status).toBe(404);
    files["site/sites/report/index.html"] = "<h1>Новый</h1>";
    expect(await (await get(s, url, "/")).text()).toContain("Новый");
    // коммит выкладки к файлам из git не относится; кому идут комментарии — остаётся
    expect((await s.ask("site.get", { name: "report" })).result).toEqual({ url, by: "a@laptop", feedback: "lead" });

    expect(await publish()).toMatchObject({ ok: false, error: "taken", why: `сайт report идёт из git: папка sites/report проекта site. Правь файлы в ней — коммит и есть выкладка, адрес прежний: ${url}` });
    expect(await (await get(s, url, "/")).text()).toContain("Новый");
  });

  // чьё: код — источник у сайта один. Списки файлов у адресов docs-<проект> остались от снятой службы документов
  it("эталон 14 · у адреса записей проекта остался список прежних файлов: запрос адреса его снимает — запись читается из git, прежней страницы нет", async () => {
    const { s } = await fleet({ "site/memory/stand.md": "Стенд на первой машине.\n" });
    const url = await address(s, { name: "docs-site" }), key = `sites/${new URL(url).host.split(".")[0]!.replace(/-t$/, "")}.json`, old = { hash: "a".repeat(64), size: 14 };
    await s.env.FILES.put(`files/${s.fleet}/${old.hash}`, "Прежний текст");
    await s.env.FILES.put(key, JSON.stringify({ ...(await (await s.env.FILES.get(key))!.json<object>()), files: { "stand.html": old, "gone.html": old } }));
    expect(await (await get(s, url, "/stand.html")).text()).toContain("Прежний текст");
    expect(await address(s, { name: "docs-site" })).toBe(url);
    expect(await (await get(s, url, "/stand.html")).text()).toContain("Стенд на первой машине");
    expect((await get(s, url, "/gone.html")).status).toBe(404);
  });

  // Источник свойств — находка совета о выкладке на прод (GPT Astra), сверена по коду: имя сайта общее на флот, а запрос адреса
  // переводил чужой сайт на проект и источник спросившего
  it("эталон 9 · сигнал о коммите другого проекта не переводит сайт на него: адреса нет, причина словами, проект и источник записи прежние, сессия чужого проекта сайту не хозяин", async () => {
    const { s } = await fleet({ "site/sites/report/index.html": "<h1>Отчёт</h1>", "other/sites/report/index.html": "<h1>Чужой</h1>" });
    // второй проект с папкой в git: участник — только Олег
    s.state.projects.push({ id: "other", name: "Другой", members: ["~oleg@example.com"], repo: "team/roles/other" });
    s.state.sessions = [{ callsign: "b@oleg-mac", machine: "oleg-mac", spec: { name: "b", cwd: "/w", project: "other" } } as never];
    const url = await address(s, { name: "report", project: "site" });
    const record = async () => { const r = await (await s.env.FILES.get(`sites/${new URL(url).hostname.slice(0, -"-t.sites.test".length)}.json`))!.json<{ project: string; git: unknown }>(); return { project: r.project, git: r.git }; };
    const was = await record();
    expect(was).toEqual({ project: "site", git: { repo: "team/roles", folders: ["site", "fleet"] } });
    expect((await pushed(s, "report", "other", ["kolegm", "b@oleg-mac"])).why).toContain("имя report занято сайтом проекта site");
    expect(await record()).toEqual(was);
    expect(await (await get(s, url, "/")).text()).toContain("Отчёт");
    expect(await s.ask("site.db", { name: "report", sql: "SELECT 1" }, "kolegm", "b@oleg-mac")).toMatchObject({ ok: false, error: "not_owner" });
  });

  // Источник свойств эталонов 11 и 12 — находки совета о выкладке на прод (тикет pmx6r0757-827), сверены по коду
  it("эталон 11 · два первых запроса адреса одного имени от разных проектов разом: владелец один — второму отказ, проект и источник записи — первого", async () => {
    const { s } = await fleet({});
    // оба запроса читают запись сайта до того, как любой её записал: первое чтение каждого ждёт чтения второго
    let reads = 0, open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const files = new Proxy(s.env.FILES, { get: (o, k) => (k === "get" ? async (key: string) => { const got = await o.get(key); if (++reads <= 2) { if (reads === 2) open(); await gate; } return got; } : (o as never as Record<PropertyKey, (...a: unknown[]) => unknown>)[k]!.bind(o)) });
    const env = { ...s.env, FILES: files };
    const ask = (project: string) => gitSite(env, s.fleet, { name: "report", project, repo: "team/roles", folders: [project] }).then(({ url }) => ({ project, url }), (e: { word: string }) => ({ project, word: e.word }));
    const both = await Promise.all([ask("site"), ask("other")]);
    const won = both.filter((r) => "url" in r) as { project: string; url: string }[];
    expect(both.map((r) => ("url" in r ? "ok" : r.word)).sort()).toEqual(["not_owner", "ok"]);
    const r = await (await s.env.FILES.get(`sites/${new URL(won[0]!.url).hostname.slice(0, -"-t.sites.test".length)}.json`))!.json<{ project: string; git: { folders: string[] } }>();
    expect([r.project, r.git.folders]).toEqual([won[0]!.project, [won[0]!.project]]);
  });

  it("эталон 12 · имя docs-<не проект>: сайта нет — отказ no_site; docs-<чужой проект> — forbidden", async () => {
    const { s } = await fleet({});
    expect(await s.ask("site.get", { name: "docs-x" })).toMatchObject({ ok: false, error: "no_site", why: "сайта docs-x во флоте нет: проекта x нет" });
    s.state.projects.push({ id: "other", name: "Другой", members: ["~oleg@example.com"], repo: "team/roles/other" });
    expect(await s.ask("site.get", { name: "docs-site" }, "kolegm")).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("эталон 10 · сайт записей — только участнику проекта; сайту из папки запрос адреса не выдаёт — его даёт сигнал о коммите", async () => {
    const { s } = await fleet({ "site/sites/report/index.html": "<h1>Отчёт</h1>" });
    // Олег — не участник проекта «site»
    expect(await s.ask("site.get", { name: "docs-site" }, "koleg1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("site.get", { name: "report" })).toMatchObject({ ok: false, error: "no_site" });
  });
});

// Живая проверка «Память проекта: страница записи и сайт из git» во флоте в коробке: node tools/fleet/live-memory-pages.mjs [флот] [устройство] [машина]
// Поток между частями. Служба читает файл из git в момент запроса через приложение GitHub флота: страницу записи рисует из её файла .md,
// файл сайта отдаёт из папки sites/<имя> проекта. Копии нет: после коммита в папку проекта адрес отдаёт новое без выкладки.
// Адрес папки проекта — запись третьего проекта коробки (project_set; файлы — tools/box/docs.mjs); репозиторий — кусочки коробки (tools/box/github.mjs).
import http from "node:http";
import { FOLDER, PROJECT } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { check, Failed } from "./harness.mjs";

await check(async (t) => {
  const { tag, machine } = t;
  const record = `page-${tag}`, site = `site-${tag}`, PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128]);
  const md = (text) => `---\nname: Запись ${tag}\ndescription: Запись проверки страниц\ntype: fact\ntags: []\n---\n## 🟡 Стенд {#stand}\n\n${text}\n`;

  /** Коммит в основную ветку репозитория коробки с машины: files — путь → текст (base64 — байты), null — убрать. Ветку двигают и
   *  соседние проверки: отказ отправки — заново с её головы, не больше трёх раз. */
  const commit = async (files, why) => t.node(machine, `
    import { execFileSync } from "node:child_process";import path from "node:path";
    const dir = ${JSON.stringify(`${await t.tmp()}/repo`)}, files = ${JSON.stringify(files)};
    const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@switchboard", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@switchboard" } }).toString();
    if (!fs.existsSync(dir)) { fs.mkdirSync(path.dirname(dir), { recursive: true }); execFileSync("git", ["clone", "-q", ${JSON.stringify(`https://github.com/${REPO}.git`)}, dir], { stdio: ["ignore", "pipe", "pipe"] }); }
    for (let n = 1; ; n++) {
      git("fetch", "-q", "origin", "main"); git("reset", "-q", "--hard", "origin/main");
      for (const [file, body] of Object.entries(files)) {
        const at = path.join(dir, file);
        if (body === null) fs.rmSync(at, { recursive: true, force: true });
        else { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof body === "string" ? body : Buffer.from(body.base64, "base64")); }
      }
      git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", ${JSON.stringify(why)});
      try { git("push", "-q", "origin", "HEAD:main"); break; } catch (e) { if (n === 3) throw e; }
    }
    process.stdout.write(git("rev-parse", "HEAD").trim());`);
  t.defer("файлы проверки в репозитории коробки", async () => void (await commit({ [`${FOLDER}/memory/${record}.md`]: null, [`${FOLDER}/sites/${site}`]: null }, `уборка ${tag}`)));
  for (const name of [site]) t.defer("адрес сайта " + name, async (go) => { const r = await go("site.remove", { name }); return r.ok || r.error === "no_site" ? undefined : r; });

  /** Запрос к адресу сайта. В коробке своих поддоменов нет: запрос идёт на адрес флота с именем сайта в заголовке Host — так же, как его
   *  приносит на флот маршрут поддомена. */
  const open = (url, path, headers = {}) => {
    if (!t.lacks("sites")) return t.fetch(new URL(path, url), { headers }).then(async (r) => ({ status: r.status, etag: r.headers.get("etag"), body: Buffer.from(await r.arrayBuffer()) }));
    const base = new URL(t.base);
    return new Promise((done, fail) => http.get({ host: base.hostname, port: base.port, path, headers: { ...headers, host: new URL(url).host } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c)).on("end", () => done({ status: res.statusCode, etag: res.headers.etag ?? null, body: Buffer.concat(chunks) })).on("error", fail);
    }).on("error", fail));
  };

  await t.step("папка проекта стоит в записи проекта (project_set — запуском списка) — в репозитории коробки", async () => {
    const got = (await t.must("people.list", {})).projects.find((p) => p.id === PROJECT)?.repo;
    if (got !== `${REPO}/${FOLDER}`) throw new Failed(`запись проекта ${PROJECT} называет папку ${got}`);
    return got;
  });

  await t.step("страница записи из git: адрес сайта записей выдан без выкладки; после коммита в папку проекта страница отдаёт новый текст", async () => {
    await commit({ [`${FOLDER}/memory/${record}.md`]: md(`Стенд первый ${tag}.`) }, `запись ${tag}`);
    const { url } = await t.must("site.get", { name: `docs-${PROJECT}` });
    const first = await open(url, `/${record}.html`), html = first.body.toString();
    if (first.status !== 200 || !html.includes(`<h1>Запись ${tag}</h1>`) || !html.includes(`<section data-block data-part="stand" id="stand">`) || !html.includes(`Стенд первый ${tag}.`) || !html.includes("/_sb/kit.js")) throw new Failed(`страница записи не та: ${first.status} ${html.slice(0, 300)}`);
    const text = await open(url, `/${record}.md`);
    if (text.status !== 200 || text.body.toString() !== md(`Стенд первый ${tag}.`)) throw new Failed(`файл записи текстом не тот: ${text.status}`);
    const sha = await commit({ [`${FOLDER}/memory/${record}.md`]: md(`Стенд второй ${tag}.`) }, `правка записи ${tag}`);
    // прежний отпечаток страницы уже не годится: новый текст приходит целиком
    const next = await open(url, `/${record}.html`, { "if-none-match": first.etag });
    if (next.status !== 200 || !next.body.toString().includes(`Стенд второй ${tag}.`)) throw new Failed(`после коммита ${sha.slice(0, 7)} страница записи прежняя: ${next.status}`);
    const same = await open(url, `/${record}.html`, { "if-none-match": next.etag });
    if (same.status !== 304) throw new Failed(`тот же отпечаток — ответ ${same.status}, а не 304`);
    return `${url}${record}.html · коммит ${sha.slice(0, 7)}`;
  });

  await t.step("сайт из папки проекта в git: страница и картинка отдаются по адресу сайта; после коммита файл новый", async () => {
    await commit({ [`${FOLDER}/sites/${site}/index.html`]: `<h1>Сайт первый ${tag}</h1>`, [`${FOLDER}/sites/${site}/logo.png`]: { base64: PNG.toString("base64") } }, `сайт ${tag}`);
    const { url } = await t.must("site.get", { name: site, project: PROJECT });
    const first = await open(url, "/"), png = await open(url, "/logo.png");
    if (first.status !== 200 || !first.body.toString().startsWith(`<h1>Сайт первый ${tag}</h1>`) || !first.body.toString().includes("/_sb/kit.js")) throw new Failed(`страница сайта не та: ${first.status} ${first.body.toString().slice(0, 200)}`);
    if (png.status !== 200 || !png.body.equals(PNG)) throw new Failed(`картинка сайта не байт в байт: ${png.status}, ${png.body.length} байт`);
    const sha = await commit({ [`${FOLDER}/sites/${site}/index.html`]: `<h1>Сайт второй ${tag}</h1>` }, `правка сайта ${tag}`);
    const next = await open(url, "/");
    if (next.status !== 200 || !next.body.toString().startsWith(`<h1>Сайт второй ${tag}</h1>`)) throw new Failed(`после коммита ${sha.slice(0, 7)} файл сайта прежний: ${next.status}`);
    // чужая папка репозитория с адреса сайта не читается
    const out = await open(url, "/..%2f..%2f..%2ffleet/CLAUDE.md");
    if (out.status !== 404) throw new Failed(`путь вне папки сайта — ответ ${out.status}, а не 404`);
    return `${url} · коммит ${sha.slice(0, 7)}`;
  });
});

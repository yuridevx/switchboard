// Живая проверка «Память проекта: страница записи из git» во флоте в коробке: node tools/fleet/live-memory-pages.mjs [флот] [устройство] [машина]
// Поток между частями. Служба читает файл из git в момент запроса через приложение GitHub флота: страницу записи рисует из её файла .md.
// Копии нет: после коммита в папку проекта адрес отдаёт новое без выкладки. Сайт из папки sites/<имя> — проверка «память проекта: события и сайт».
// Адрес папки проекта — запись третьего проекта коробки (project_set; файлы — tools/box/docs.mjs); репозиторий — кусочки коробки (tools/box/github.mjs).
import { FOLDER, PROJECT } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { check, Failed } from "./harness.mjs";
import { commit as put, open as ask } from "./memory-repo.mjs";

await check(async (t) => {
  const { tag } = t;
  const record = `page-${tag}`;
  const md = (text) => `---\nname: Запись ${tag}\ndescription: Запись проверки страниц\ntype: fact\ntags: []\n---\n## 🟡 Стенд {#stand}\n\n${text}\n`;

  const commit = (files, why) => put(t, REPO, files, why), open = (url, path, headers) => ask(t, url, path, headers);
  t.defer("файлы проверки в репозитории коробки", async () => void (await commit({ [`${FOLDER}/memory/${record}.md`]: null }, `уборка ${tag}`)));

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
});

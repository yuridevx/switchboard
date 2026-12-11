// Живая проверка «Память проекта: события и сайт» во флоте в коробке: node tools/fleet/live-memory-events.mjs [флот] [устройство] [машина]
// Поток между частями. Сессия с ключом memory кладёт в свою копию памяти запись со ждущей секцией и страницу сайта — её компьютер
// отправляет коммит и говорит о нём службе памяти проекта. Служба делает из сигнала событие работы автора — правило-проверка проекта
// даёт запись проверяющему посту тикетом — и даёт сайту из папки sites/<имя> адрес; компьютер пишет адрес автору сообщением.
// Страницу по адресу служба читает из git в момент запроса: после коммита в папку сайта адрес отдаёт новое без выкладки.
// Определение проекта с правилом-проверкой — третий проект коробки (tools/box/docs.mjs); репозиторий — кусочки коробки (tools/box/github.mjs).
import { FOLDER, MEMO, MEMO_RULE, PROJECT, TAG } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { check, Failed, HARNESS } from "./harness.mjs";
import { commit, open } from "./memory-repo.mjs";
import { say, turn as script } from "./turn.mjs";

/** Пишущая сессия: аккаунты Claude и модель, которой память писать можно. */
const WRITER = { key: "claude", model: "claude-opus-5-5" };

await check(async (t) => {
  const { tag } = t;
  const record = `memo-${tag}`, site = `site-${tag}`, PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128]);
  let writer, sent, url;
  const lines = async (s) => (await t.must("machine.journal", { to: "@" + s.machine, session: s.callsign, limit: 200 })).lines.filter((l) => l.msg === "memory");
  const told = (s, why, fits = () => true) => t.wait(`строка журнала «память: ${why}» о ${s.callsign}`, async () => (await lines(s)).find((l) => l.why === why && fits(l)));
  t.defer("файлы проверки в репозитории коробки", async () => void (await commit(t, REPO, { [`${FOLDER}/memory/${record}.md`]: null, [`${FOLDER}/sites/${site}`]: null }, `уборка ${tag}`)));
  t.defer("адрес сайта " + site, async (go) => { const r = await go("site.remove", { name: site }); return r.ok || r.error === "no_site" ? undefined : r; });

  await t.step("папка проекта стоит в записи проекта; определение применено — в нём правило-проверка записей со ждущей секцией", async () => {
    const got = (await t.must("people.list", {})).projects.find((p) => p.id === PROJECT)?.repo;
    if (got !== `${REPO}/${FOLDER}`) throw new Failed(`запись проекта ${PROJECT} называет папку ${got}`);
    const r = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    const rule = (await t.must("factory.get", { project: PROJECT })).factory?.def?.on.find((x) => x.name === MEMO_RULE);
    if (rule?.when !== "doc") throw new Failed(`правила ${MEMO_RULE} с событием работы doc в применённом определении нет`);
    return `${got} · определение ${r.commit.slice(0, 7)} · правило ${MEMO_RULE}`;
  });

  await t.step("сессия на памяти проекта кладёт запись со ждущей секцией и страницу сайта — коммит принят и отправлен в ветку", async () => {
    writer = await t.session({ name: "memory-events", project: PROJECT, memory: true, tags: [TAG], ...WRITER });
    const dir = String((await told(writer, "start")).dir).replaceAll("\\", "/");
    const files = {
      [`memory/${record}.md`]: `---\nname: ${record}\ndescription: Запись проверки событий ${tag}\ntype: ${MEMO}\ntags: [${TAG}]\n---\nВводное.\n\n## 🟡 Стенд {#stand}\n\nСтенд проверки ${tag} ждёт слова.\n`,
      [`sites/${site}/index.html`]: `<h1>Сайт первый ${tag}</h1>`,
    };
    // одна команда — один коммит. Тексты — base64: кавычек оболочке не достаётся
    const put = `const fs=require('fs'),path=require('path');for(const [f,b] of Object.entries(${JSON.stringify(Object.fromEntries(Object.entries(files).map(([f, b]) => [f, Buffer.from(b).toString("base64")]))).replaceAll('"', "'")})){const p='${dir}/${FOLDER}/'+f;fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,Buffer.from(b,'base64'))}`;
    await writer.turn(script(HARNESS.claude.command(`node -e "${put}"`), say("записано")));
    // гонка за ветку (race) — промежуточный исход: коммит остался в копии, следующая запись отправит его сама — ждём её строку
    sent = await told(writer, "write", (l) => l.state === "sent" || l.state === "refused" || l.state === "conflict");
    if (sent.state !== "sent") throw new Failed(`запись не ушла в ветку: ${sent.state}${sent.word ? ` (${sent.word})` : ""}`);
    return `${writer.callsign} · коммит ${String(sent.commit).slice(0, 7)}`;
  });

  await t.step("запись со ждущей секцией — тикет сверки посту правила-проверки: правило с событием работы doc, ключ — имя записи, автор — сессия", async () => {
    const mine = await t.wait(`тикет правила ${MEMO_RULE} о записи ${record}`, async () => {
      const got = (await t.must("ticket.list", { project: PROJECT, key: record })).tickets.filter((x) => x.on === MEMO_RULE && x.key === record);
      return got.length ? got : undefined;
    });
    if (mine.length !== 1 || mine[0].by !== writer.callsign) throw new Failed(`тикетов сверки записи ${record}: ${mine.length}, автор — ${mine[0].by}`);
    return `тикет ${mine[0].id} · 1 из 1`;
  });

  await t.step("сайт из папки sites/<имя>: адрес пришёл автору сообщением; по адресу — страница из git; после коммита в папку — новая", async () => {
    const line = await t.wait(`сообщение с адресом сайта ${site} у ${writer.callsign}`, async () => (await writer.records()).find((r) => r.kind === "in" && r.text.includes(`сайт ${site}: https://`))?.text);
    url = new RegExp(`сайт ${site}: (https://\\S+)`).exec(line)[1];
    const got = await t.must("site.get", { name: site });
    if (got.url !== url || got.by !== writer.callsign) throw new Failed(`запись сайта называет адрес ${got.url} и автора ${got.by}, а автору пришёл ${url}`);
    const first = await open(t, url, "/");
    if (first.status !== 200 || !first.body.toString().startsWith(`<h1>Сайт первый ${tag}</h1>`) || !first.body.toString().includes("/_sb/kit.js")) throw new Failed(`страница сайта не та: ${first.status} ${first.body.toString().slice(0, 200)}`);
    const sha = await commit(t, REPO, { [`${FOLDER}/sites/${site}/index.html`]: `<h1>Сайт второй ${tag}</h1>`, [`${FOLDER}/sites/${site}/logo.png`]: { base64: PNG.toString("base64") } }, `правка сайта ${tag}`);
    const next = await open(t, url, "/"), png = await open(t, url, "/logo.png");
    if (next.status !== 200 || !next.body.toString().startsWith(`<h1>Сайт второй ${tag}</h1>`)) throw new Failed(`после коммита ${sha.slice(0, 7)} файл сайта прежний: ${next.status}`);
    if (png.status !== 200 || !png.body.equals(PNG)) throw new Failed(`картинка сайта не байт в байт: ${png.status}, ${png.body.length} байт`);
    // чужая папка репозитория с адреса сайта не читается
    const out = await open(t, url, "/..%2f..%2f..%2ffleet/CLAUDE.md");
    if (out.status !== 404) throw new Failed(`путь вне папки сайта — ответ ${out.status}, а не 404`);
    return `${url} · 1 из 1 · коммит ${sha.slice(0, 7)}`;
  });
});

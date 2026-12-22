// Живая проверка «Память проекта: события и сайт» во флоте в коробке: node tools/fleet/live-memory-events.mjs [флот] [устройство] [машина]
// Поток между частями. Сессия с ключом memory кладёт в свою копию памяти запись со ждущей секцией и страницу сайта — её компьютер
// отправляет коммит и говорит о нём службе памяти проекта. Служба делает из сигнала событие работы автора — роль, назвавшая его в будильниках
// (wake.work), просыпается побудкой, тикета нет — и даёт сайту из папки sites/<имя> адрес; компьютер пишет адрес автору сообщением.
// Слово человека по ссылке: он говорит его одной сессии проекта, другая называет его сообщение (memory_word с at) и закрепляет секцию.
// Служба находит сообщение записью в истории флота; номера, которого в разговоре нет, — отказ no_word. Закреплённое и строка «нарушена»
// под ним ложатся событием на доску событий проекта.
// Страницу по адресу служба читает из git в момент запроса: после коммита в папку сайта адрес отдаёт новое без выкладки.
// Определение проекта с этой ролью — третий проект коробки (tools/box/docs.mjs); репозиторий — кусочки коробки (tools/box/github.mjs).
import { EVENTS, FOLDER, KEEPER, MEMO, PROJECT, TAG } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { check, Failed, HARNESS } from "./harness.mjs";
import { commit, open } from "./memory-repo.mjs";
import { say, tool, turn as script } from "./turn.mjs";

/** Пишущая сессия: аккаунты Claude и модель, которой память писать можно. */
const WRITER = { key: "claude", model: "claude-opus-5-5" };

await check(async (t) => {
  const { tag } = t;
  const record = `memo-${tag}`, site = `site-${tag}`, PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128]);
  const head = `Стенд ${tag}`, yes = `даю да ${tag}`;
  let writer, keeper, sent, url, file, ticket;
  const lines = async (s) => (await t.must("machine.journal", { to: "@" + s.machine, session: s.callsign, limit: 200 })).lines.filter((l) => l.msg === "memory");
  const told = (s, why, fits = () => true) => t.wait(`строка журнала «память: ${why}» о ${s.callsign}`, async () => (await lines(s)).find((l) => l.why === why && fits(l)));
  t.defer("файлы проверки в репозитории коробки", async () => void (await commit(t, REPO, { [`${FOLDER}/memory/${record}.md`]: null, [`${FOLDER}/sites/${site}`]: null }, `уборка ${tag}`)));
  t.defer("адрес сайта " + site, async (go) => { const r = await go("site.remove", { name: site }); return r.ok || r.error === "no_site" ? undefined : r; });

  await t.step("папка проекта стоит в записи проекта; определение применено — в нём роль, которую будит запись со ждущей секцией", async () => {
    const got = (await t.must("people.list", {})).projects.find((p) => p.id === PROJECT)?.repo;
    if (got !== `${REPO}/${FOLDER}`) throw new Failed(`запись проекта ${PROJECT} называет папку ${got}`);
    const { def, commit } = await t.must("workshop.get", { project: PROJECT });
    const role = def.roles[KEEPER];
    if (!role?.wake?.work?.some((f) => f.when === "doc" && f.asks)) throw new Failed(`роли ${KEEPER} с будильником на запись со ждущей секцией в применённом определении нет`);
    // работника открыло применение определения; уборка — обвязки: ни одной другой проверке он не нужен
    keeper = t.own(`${KEEPER}${role.at}`, role.cwd);
    await keeper.idle();
    return `${got} · определение ${commit.slice(0, 7)} · роль ${KEEPER}`;
  });

  await t.step("сессия на памяти проекта кладёт запись со ждущей секцией и страницу сайта — коммит принят и отправлен в ветку", async () => {
    writer = await t.session({ name: "memory-events", project: PROJECT, memory: true, tags: [TAG], ...WRITER });
    const dir = String((await told(writer, "start")).dir).replaceAll("\\", "/");
    file = `${dir}/${FOLDER}/memory/${record}.md`;
    const files = {
      [`memory/${record}.md`]: `---\nname: ${record}\ndescription: Запись проверки событий ${tag}\ntype: ${MEMO}\ntags: [${TAG}]\n---\nВводное.\n\n## 🟡 ${head} {#stand}\n\nСтенд проверки ${tag} ждёт слова.\n`,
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

  await t.step("запись со ждущей секцией будит роль: в разговоре её работника — побудка с именем записи и автором", async () => {
    let seen = 0;
    const woke = await t.wait(`побудка о записи ${record} в разговоре ${keeper.callsign}`, async () => {
      const all = await keeper.records();
      seen = all.length;
      return all.find((r) => r.kind === "in" && r.tag?.kind === "wake" && r.text.includes(record));
    }, () => `записей в разговоре: ${seen}`);
    if (!woke.text.includes(writer.callsign)) throw new Failed(`побудка не называет автора ${writer.callsign}: ${woke.text.slice(0, 300)}`);
    return `${keeper.callsign} разбужен · автор ${writer.callsign}`;
  });

  /** Правка файла записи ходом пишущей сессии: заменить from на to; before — шаг перед правкой. Ответ — коммит, принятый веткой. */
  const edit = async (from, to, ...before) => {
    // одна команда — один коммит. Скрипт — base64: кавычек оболочке не достаётся
    const put = `const fs=require("fs"),f=${JSON.stringify(file)};fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(${JSON.stringify(from)},${JSON.stringify(to)}));`;
    const known = new Set((await lines(writer)).filter((l) => l.why === "write").map((l) => l.commit));
    await writer.turn(script(...before, HARNESS.claude.command(`node -e "eval(Buffer.from('${Buffer.from(put).toString("base64")}','base64').toString())"`), say("записано")));
    const line = await told(writer, "write", (l) => !known.has(l.commit) && ["sent", "refused", "conflict"].includes(l.state));
    if (line.state !== "sent") throw new Failed(`правка не ушла в ветку: ${line.state}${line.word ? ` (${line.word})` : ""}`);
    return String(line.commit).slice(0, 7);
  };
  /** Тикет доски событий, в котором стоит слово word: событие о закреплённом служба кладёт сама. */
  const event = (word) => t.wait(`событие «${word}» на доске ${EVENTS}`, async () => {
    for (const { id } of (await t.must("board.get", { project: PROJECT, board: EVENTS })).boards[0].tickets) {
      const x = (await t.must("board.get", { project: PROJECT, ticket: id })).ticket;
      if (JSON.stringify(x).includes(word)) return x;
    }
  });

  await t.step("слово человека по ссылке: он сказал его другой сессии — с чужим номером отказ no_word, с верным секция закреплена его словом; на доске событий — тикет о ней", async () => {
    await keeper.turn(script(say(yes)));
    let seen = 0;
    const said = await t.wait("сообщение человека в истории разговора хранителя", async () => {
      const { records } = await t.must("session.history", { to: keeper.callsign, people: true });
      seen = records.length;
      return records.find((r) => r.kind === "in" && r.from?.includes("~") && r.text.includes(yes));
    }, () => `записей переписки с людьми: ${seen}`);
    const word = (id) => tool("mcp__fleet__memory_word", { to: writer.callsign, at: { session: keeper.callsign, id } });
    const refused = await writer.refusal(word(`${said.id}-нет`));
    if (!refused.includes("no_word")) throw new Failed(`отказ ссылке на несуществующее сообщение не тот: ${refused.slice(0, 300)}`);
    const commit = await edit("## 🟡 ", "## 🔒 ", word(said.id));
    const line = await t.wait("строка «закрепил» в журнале записи", async () => (await t.must("memory.project.log", { project: PROJECT, record })).log.find((e) => e.what === "yes"));
    if (!line.who.startsWith("~") || !line.words?.includes(yes) || line.said?.session !== keeper.callsign) throw new Failed(`закреплено не словом по ссылке: ${JSON.stringify(line)}`);
    ticket = (await event(head)).id;
    t.defer(`тикет ${ticket}`, async (go) => {
      const x = await go("board.do", { do: "close", ticket, outcome: "false", line: "проверка кончилась" });
      return x.ok || x.error === "closed" ? undefined : x;
    });
    return `коммит ${commit} · слово ${line.who} · разговор ${line.said.session} · тикет ${ticket}`;
  });

  await t.step("строка «нарушена» под закреплённой секцией: слова человека не нужно, событие о нарушенном — на доске событий", async () => {
    const why = `стенд снят ${tag}`;
    const commit = await edit(` {#stand}\n`, ` {#stand}\nнарушена: ${why}\n`);
    const x = await event(why);
    return `коммит ${commit} · тикет ${x.id} · событий ключа ${x.count ?? 1}`;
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

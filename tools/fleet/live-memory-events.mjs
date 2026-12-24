// Живая проверка «Память проекта: события» во флоте в коробке: node tools/fleet/live-memory-events.mjs [флот] [устройство] [машина]
// Поток между частями. Сессия проекта с папкой памяти кладёт в свою копию памяти запись — её компьютер отправляет коммит и говорит о нём
// службе памяти проекта. Служба делает из сигнала событие работы автора: роль, назвавшая вид этой записи в будильниках (wake.work),
// просыпается побудкой, тикета нет. Сайты из git держат тесты памяти и служб.
// Определение проекта с этой ролью — третий проект коробки (tools/box/docs.mjs); репозиторий проектов коробки (tools/box/github.mjs).
import { FOLDER, KEEPER, MEMO, PROJECT, TAG } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { check, Failed, HARNESS } from "./harness.mjs";
import { commit } from "./memory-repo.mjs";
import { say, turn as script } from "./turn.mjs";

/** Пишущая сессия: аккаунты Claude и модель, которой память писать можно. */
const WRITER = { key: "claude", model: "claude-opus-5-5" };

await check(async (t) => {
  const { tag } = t;
  const record = `memo-${tag}`;
  let writer, keeper;
  const lines = async (s) => (await t.journal({ session: s.callsign })).filter((l) => l.msg === "memory");
  const told = (s, why, fits = () => true) => t.wait(`строка журнала «память: ${why}» о ${s.callsign}`, async () => (await lines(s)).find((l) => l.why === why && fits(l)));
  t.defer("файлы проверки в репозитории коробки", async () => void (await commit(t, REPO, { [`${FOLDER}/memory/${record}.md`]: null }, `уборка ${tag}`)));

  await t.step("папка проекта стоит в записи проекта; определение применено — в нём роль, которую будит запись", async () => {
    const got = (await t.must("people.list", {})).projects.find((p) => p.id === PROJECT)?.repo;
    if (got !== `${REPO}/${FOLDER}`) throw new Failed(`запись проекта ${PROJECT} называет папку ${got}`);
    const { def, commit } = await t.must("workshop.get", { project: PROJECT });
    const role = def.roles[KEEPER];
    if (!role?.wake?.work?.some((f) => f.when === "doc" && f.kinds?.includes(MEMO))) throw new Failed(`роли ${KEEPER} с будильником на запись вида ${MEMO} в применённом определении нет`);
    // работника открыло применение определения; уборка — обвязки: ни одной другой проверке он не нужен
    keeper = t.own(`${KEEPER}${role.at}`, role.cwd);
    await keeper.idle();
    return `${got} · определение ${commit.slice(0, 7)} · роль ${KEEPER}`;
  });

  await t.step("сессия на памяти проекта кладёт запись — коммит принят и отправлен в ветку", async () => {
    writer = await t.session({ name: "memory-events", project: PROJECT, tags: [TAG], ...WRITER });
    const dir = String((await told(writer, "start")).dir).replaceAll("\\", "/");
    const file = `${dir}/${FOLDER}/memory/${record}.md`;
    const text = `---\nname: ${record}\ndescription: Запись проверки событий ${tag}\ntype: ${MEMO}\ntags: [${TAG}]\n---\nВводное.\n\n## Стенд ${tag} {#stand}\n\nСтенд проверки ${tag}.\n`;
    // одна команда — один коммит. Текст — base64: кавычек оболочке не достаётся
    const put = `const fs=require('fs');fs.mkdirSync(require('path').dirname('${file}'),{recursive:true});fs.writeFileSync('${file}',Buffer.from('${Buffer.from(text).toString("base64")}','base64'))`;
    await writer.turn(script(HARNESS.claude.command(`node -e "${put}"`), say("записано")));
    // гонка за ветку (race) — промежуточный исход: коммит остался в копии, следующая запись отправит его сама — ждём её строку
    const sent = await told(writer, "write", (l) => l.state === "sent" || l.state === "refused" || l.state === "conflict");
    if (sent.state !== "sent") throw new Failed(`запись не ушла в ветку: ${sent.state}${sent.word ? ` (${sent.word})` : ""}`);
    return `${writer.callsign} · коммит ${String(sent.commit).slice(0, 7)}`;
  });

  await t.step("запись будит роль: в разговоре её работника — побудка с именем записи и автором", async () => {
    let seen = 0;
    const woke = await t.wait(`побудка о записи ${record} в разговоре ${keeper.callsign}`, async () => {
      const all = await keeper.records();
      seen = all.length;
      return all.find((r) => r.kind === "in" && r.tag?.kind === "wake" && r.text.includes(record));
    }, () => `записей в разговоре: ${seen}`);
    if (!woke.text.includes(writer.callsign)) throw new Failed(`побудка не называет автора ${writer.callsign}: ${woke.text.slice(0, 300)}`);
    return `${keeper.callsign} разбужен · автор ${writer.callsign}`;
  });
});

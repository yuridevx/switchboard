// Живая проверка «Память проекта: запись»: node tools/fleet/live-memory-write.mjs [флот] [устройство] [машина] [вторая машина]
// Поток между частями. Сессия с ключом memory правит файл в своей копии памяти обычным инструментом — её компьютер делает коммит, сводит
// его с веткой, проверяет и отправляет; о новом коммите он говорит службе, служба — машинам флота; сессия на другой машине получает
// ветку и видит запись вложением «память изменилась». Автору своя запись разницей не приходит.
// Пишет сессия на сильной модели Claude (писать память вправе только она); читает сессия Claude Code либо, когда строка называет
// SB2_READER_KEY и SB2_READER_MODEL, — сессия другого харнеса (agy). Запись — один и тот же файл папки проекта: каждый прогон меняет его описание, память проверок не растёт.
// Определение проекта и его память — в репозитории кусочков флота, как у проверки «память проекта» (tools/fleet/live-memory-git.mjs).
import { FOLDER, KIND, PROJECT, TAG } from "../box/docs.mjs";
import { check, Failed, HARNESS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

/** Модель из каталога провайдера пробных сессий, которой память писать можно. */
const WRITER = /opus/;
/** Читающая сессия на другом харнесе: провайдер и модель; не названы — как у пробных сессий. */
const READER = process.env.SB2_READER_KEY ? { key: process.env.SB2_READER_KEY, model: process.env.SB2_READER_MODEL } : {};
const FILE = "memory/live-write.md";

await check(async (t) => {
  let writer, reader, sent;
  const lines = async (s) => (await t.must("machine.journal", { to: "@" + s.machine, session: s.callsign, limit: 200 })).lines.filter((l) => l.msg === "memory");
  /** Строка журнала машины о сессии от модуля памяти: why — что он сделал. */
  const told = (s, why, fits = () => true) => t.wait(`строка журнала «память: ${why}» о ${s.callsign}`, async () => (await lines(s)).find((l) => l.why === why && fits(l)));
  // слова в описании записи — по ним читатель находит строку; метка — то, что проверка ждёт в его ответе
  const words = `Живая запись ${t.tag}`, label = `live-write-${t.tag}`;

  await t.step("определение проекта применено: адрес папки памяти — папка проекта в репозитории кусочков флота", async () => {
    const REPO = (await t.must("repos.get", {})).repos[0];
    if (!REPO) throw new Failed("у флота нет репозитория кусочков: память проекта положить некуда");
    const r = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    return `коммит ${r.commit.slice(0, 7)}: ${REPO}/${FOLDER}`;
  });

  await t.step("две сессии на памяти проекта: пишущая — на первой машине, читающая — на второй", async () => {
    const key = process.env.SB2_KEY ?? "muse";
    const model = (await t.must("keys.models", { name: key })).models.map((m) => m.id).find((id) => WRITER.test(id));
    if (!model) throw new Failed(`у провайдера ${key} нет модели, которой можно писать память`);
    reader = await t.session({ name: "memory-reader", machine: t.second || t.machine, project: PROJECT, memory: true, tags: [TAG], ...READER });
    writer = await t.session({ name: "memory-writer", project: PROJECT, memory: true, tags: [TAG], key, model });
    await told(reader, "start");
    return `${writer.callsign} (${model}) · ${reader.callsign}`;
  });

  await t.step("запись сессии: файл копии изменён инструментом — коммит принят и отправлен в ветку", async () => {
    const dir = String((await told(writer, "start")).dir).replaceAll("\\", "/");
    const record = `---\nname: live-write\ndescription: ${words}, метка ${label}\ntype: ${KIND}\ntags: [${TAG}]\n---\nЗапись живой проверки флота: её меняет каждый прогон.\n`;
    await writer.turn(script(HARNESS.claude.write(`${dir}/${FOLDER}/${FILE}`, record), say("записано")));
    sent = await told(writer, "write", (l) => l.state === "sent" || l.state === "refused" || l.state === "conflict" || l.state === "race");
    if (sent.state !== "sent") throw new Failed(`запись не ушла в ветку: ${sent.state}${sent.word ? ` (${sent.word})` : ""}`);
    return `коммит ${String(sent.commit).slice(0, 7)} · команд git ${sent.git} · ${sent.ms} мс · замечаний ${sent.notes}`;
  });

  await t.step("сессия на другой машине получила запись вложением «память изменилась»; автору своя запись разницей не пришла", async () => {
    const got = await told(reader, "changed", (l) => l.at === sent.commit);
    if (!got.told) throw new Failed("ветку читающая сессия получила, а сказать ей было нечего: запись по её тегу в разницу не попала");
    const reply = await reader.turn(script(say(`{в контексте ${words}}`)));
    if (!reply.has(label)) throw new Failed("строки «память изменилась» с новой записью в контексте читающей модели нет");
    const own = (await lines(writer)).filter((l) => l.why === "changed" && l.at === sent.commit);
    if (own.length) throw new Failed("автору своя запись пришла разницей «память изменилась»");
    return `${reader.callsign}: запись названа · автору разниц о своём коммите 0`;
  });
});

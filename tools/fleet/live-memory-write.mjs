// Живая проверка «Память проекта: запись»: node tools/fleet/live-memory-write.mjs [флот] [устройство] [машина] [вторая машина]
// Поток между частями. Сессия проекта с папкой памяти правит файл в своей копии памяти обычным инструментом — её компьютер делает коммит, сводит
// его с веткой, проверяет и отправляет; о новом коммите он говорит службе, служба — машинам флота; сессия на другой машине получает
// ветку и видит запись вложением «память изменилась». Автору своя запись разницей не приходит.
// Пишет сессия на сильной модели Claude (писать память вправе только она); читает сессия Claude Code либо, когда строка называет
// SB2_READER_KEY и SB2_READER_MODEL, — сессия другого харнеса (agy). Запись каждого прогона — новый файл папки проекта: читателю идут новые записи,
// правка описания прежней — нет. Тем же вызовом инструмента пишущая сессия убирает файл прошлого прогона — коммит один, память проверок не растёт.
// Определение проекта и его память — в репозитории проектов флота: в коробке файлы кладёт она (tools/box/docs.mjs, tools/box/github.mjs), на
// дев-флоте те же файлы — папки docs и fleet.
import { FOLDER, KIND, PROJECT, TAG } from "../box/docs.mjs";
import { check, Failed, HARNESS, Strayed } from "./harness.mjs";
import { left, lines, settled, told, WRITER } from "./memory-repo.mjs";
import { say, turn as script } from "./turn.mjs";

/** Читающая сессия на другом харнесе: провайдер и модель; не названы — как у пробных сессий. */
const READER = process.env.SB2_READER_KEY ? { key: process.env.SB2_READER_KEY, model: process.env.SB2_READER_MODEL } : {};
/** Записи проверки в папке проекта: имя файла — live-write и метка прогона. */
const PLACE = "memory", NAME = "live-write";

await check(async (t) => {
  let writer, reader, sent;
  // слова в описании записи — по ним читатель находит строку; метка — то, что проверка ждёт в его ответе
  const words = `Живая запись ${t.tag}`, label = `live-write-${t.tag}`;

  await t.step("две сессии на памяти проекта: пишущая — на первой машине, читающая — на второй", async () => {
    reader = await t.session({ name: "memory-reader", machine: t.second || t.machine, project: PROJECT, tags: [TAG], ...READER });
    writer = await t.session({ name: "memory-writer", project: PROJECT, tags: [TAG], ...WRITER });
    await told(t, reader, "start");
    return `${writer.callsign} (${WRITER.model}) · ${reader.callsign}`;
  });

  await t.step("запись сессии: файл копии положен командой сессии — коммит принят и отправлен в ветку", async () => {
    const dir = String((await told(t, writer, "start")).dir).replaceAll("\\", "/");
    const record = `---\nname: ${NAME}-${t.tag}\ndescription: ${words}, метка ${label}\ntype: ${KIND}\ntags: [${TAG}]\n---\nЗапись живой проверки флота: её меняет каждый прогон.\n`;
    // одна команда — один коммит: записи прошлых прогонов убраны, запись этого положена. Текст — base64: кавычек оболочке не достаётся
    const at = `${dir}/${FOLDER}/${PLACE}`, text = Buffer.from(record).toString("base64");
    const put = `const fs=require('fs');const d='${at}';fs.mkdirSync(d,{recursive:true});for(const f of fs.readdirSync(d))if(f.startsWith('${NAME}'))fs.rmSync(d+'/'+f);fs.writeFileSync(d+'/${NAME}-${t.tag}.md',Buffer.from('${text}','base64'))`;
    await writer.turn(script(HARNESS.claude.command(`node -e "${put}"`), say("записано")));
    const laid = await t.node(writer.machine, `const p=${JSON.stringify(`${at}/${NAME}-${t.tag}.md`)};process.stdout.write(fs.existsSync(p)?fs.readFileSync(p,"utf8"):"")`);
    if (laid !== record) throw new Strayed(`команда записи не исполнена как просили: в файле ${laid.length} знаков из ${record.length}`);
    sent = left(await told(t, writer, "write", settled));
    return `коммит ${String(sent.commit).slice(0, 7)} · команд git ${sent.git} · ${sent.ms} мс · замечаний ${sent.notes}`;
  });

  await t.step("сессия на другой машине получила запись вложением «память изменилась»; автору своя запись разницей не пришла", async () => {
    if (!sent) throw new Strayed("записи нет: прошлый шаг её не дал");
    await told(t, reader, "changed", (l) => l.at === sent.commit);
    const reply = await reader.turn(script(say(`{в контексте ${words}}`)));
    await t.saw(reader, reply, label);
    const own = (await lines(t, writer)).filter((l) => l.why === "changed" && l.at === sent.commit);
    if (own.length) throw new Failed("автору своя запись пришла разницей «память изменилась»");
    return `${reader.callsign}: запись названа · автору разниц о своём коммите 0`;
  });

  // чьё: слово владельца — память пишут семейства списка мастерской; остальные читают, их запись получает отказ словом. Названный читатель
  // (agy на Neon) сам из списка пишущих
  if (!READER.key) await t.step("модель вне списка пишущих правит запись своей копии: отказ словом no_writer, в ветку правка не ушла", async () => {
    if (!sent) throw new Strayed("записи нет: прошлый шаг её не дал");
    const dir = String((await told(t, reader, "start")).dir).replaceAll("\\", "/"), row = await reader.row();
    // правку кладёт проверка, а не модель: настоящая слабая модель читает «память не пишешь» и команду не исполняет (дев-флот, 23 дек.).
    // Запись копии судит Host в конце хода — любого
    await t.node(reader.machine, `fs.appendFileSync(${JSON.stringify(`${dir}/${FOLDER}/${PLACE}/${NAME}-${t.tag}.md`)}, "Правка читателя.")`);
    await reader.turn(script(say("прочитано")));
    const no = await told(t, reader, "write", (l) => l.state === "refused" || l.state === "sent");
    if (no.state !== "refused" || no.word !== "no_writer") throw new Failed(`запись модели ${row.spec.model}: ${no.state}${no.word ? ` (${no.word})` : ""}`);
    const log = (await t.must("memory.log", { project: PROJECT, record: `${NAME}-${t.tag}` })).log;
    if (log.length !== 1 || log[0].who !== writer.callsign) throw new Failed(`в журнале записи не одна правка писателя: ${JSON.stringify(log).slice(0, 300)}`);
    return `${row.spec.model}: ${no.word}`;
  });
});

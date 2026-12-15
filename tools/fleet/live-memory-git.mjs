// Живая проверка «Память проекта»: node tools/fleet/live-memory-git.mjs [флот] [устройство] [машина]
// Поток между частями. Сессия с ключом memory работает на памяти проекта — папке в git: адрес папки компьютер сессии берёт из записи
// проекта (поле repo, ставит project_set), вход в git — токеном приложения GitHub флота, клон и рабочая копия — на его диске. Память целиком
// приходит модели вложением перед первым сообщением; скилы папки памяти Claude Code берёт сам — папка идёт ему плагином; вложение, положенное посреди идущего хода, модель видит до конца этого хода.
// Определение проекта и его память — в репозитории кусочков флота: его называет сам флот. В коробке файлы кладёт она (tools/box/docs.mjs,
// tools/box/github.mjs); на дев-флоте те же файлы лежат в его репозитории кусочков — папки docs и fleet, проект docs заведён там один раз.
import { FOLDER, PROJECT, TAG } from "../box/docs.mjs";
import { MEMORY } from "../box/github.mjs";
import { check, Failed } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

await check(async (t) => {
  let s;
  /** Строка журнала машины о сессии от модуля памяти: why — что он сделал. */
  const told = (why) => t.wait(`строка журнала «память: ${why}» о ${s.callsign}`, async () =>
    (await t.must("machine.journal", { to: "@" + s.machine, session: s.callsign, limit: 200 })).lines.find((l) => l.msg === "memory" && l.why === why));
  /** Когда ход взял вложение памяти: Host пишет строку журнала «attach» с местом последней записи разговора в этот миг. Место раньше записи
   *  конца хода — модель получила вложение в этом ходе и запись не назвала; не раньше — харнес отдал его после хода; строки нет — не отдал. */
  const taken = async (reply) => {
    const lines = (await t.must("machine.journal", { to: "@" + s.machine, session: s.callsign, limit: 200 })).lines.filter((l) => l.msg === "attach" && l.name === "memory");
    const at = Math.max(-1, ...lines.map((l) => l.seq));
    return at < reply.records[0].seq - 1 ? "нет" : at < reply.end.seq ? "до конца хода" : "после";
  };

  await t.step("папка проекта стоит в записи проекта (project_set — запуском списка): папка проекта в репозитории кусочков флота", async () => {
    const REPO = (await t.must("repos.get", {})).repos[0];
    if (!REPO) throw new Failed("у флота нет репозитория кусочков: память проекта положить некуда");
    const got = (await t.must("people.list", {})).projects.find((p) => p.id === PROJECT)?.repo;
    if (got !== `${REPO}/${FOLDER}`) throw new Failed(`запись проекта ${PROJECT} называет папку ${got}`);
    return got;
  });

  await t.step("сессия с ключом memory: память целиком пришла перед первым сообщением — запись проекта по индексу и инструкция общей папки флота", async () => {
    s = await t.session({ name: "memory", project: PROJECT, memory: true, tags: [TAG] });
    const line = await told("start");
    const record = await s.turn(script(say("{в контексте Стенд коробки}")));
    if (!record.has(MEMORY.stand)) throw new Failed("строки индекса с записью проекта в контексте модели нет");
    // инструкция общей папки — в том же сообщении памяти, что и индекс: что сообщение дошло до модели, показала строка индекса выше, а что в нём
    // есть инструкция, называет сам Host строкой журнала «память встала во ввод». Пересказ модели шаг не читает: настоящая модель на просьбу
    // «строка контекста вне шагов» отвечала «нет» при доставленной инструкции (дев-флот, 15 дек., два полных списка подряд)
    if (!line.instructions?.includes(MEMORY.fleetFile)) throw new Failed(`в памяти, вставшей во ввод сессии, инструкции общей папки флота нет · файлы инструкций: ${JSON.stringify(line.instructions ?? [])}`);
    if (!line.records) throw new Failed("в памяти, вставшей во ввод сессии, нет ни одной записи");
    // во что обошёлся вклад памяти в запуск: число против предела вклада ядра — на Windows процесс git дорог
    const p = await told("prepared");
    const steps = ["clone", "fetch", "copy", "receive", "read"].filter((k) => p[k] !== undefined).map((k) => `${k} ${p[k]}`).join(", ");
    return `${s.callsign} · коммит ${String(line.at).slice(0, 7)} · записей ${line.records}, инструкции: ${line.instructions.join(", ")} · вклад памяти ${p.cold ? "холодный" : "тёплый"}: ${p.ms} мс, процессов git ${p.git} (${steps})`;
  });

  await t.step("скил из общей папки памяти — в списке скилов процесса Claude Code: папка идёт плагином без манифеста", async () => {
    // список называет сам харнес (supportedCommands), а не текст ответа модели
    const commands = await t.must("session.call", { to: s.callsign, method: "commands" });
    const k = commands.find((c) => c.name === MEMORY.skill || c.name.endsWith(":" + MEMORY.skill));
    if (!k) throw new Failed(`скила ${MEMORY.skill} в списке харнеса нет: ${commands.map((c) => c.name).join(", ").slice(0, 400)}`);
    return k.name;
  });

  await t.step("вложение посреди идущего хода: память, положенная, пока ход стоит на шаге, видна модели до конца этого хода", async () => {
    const held = await s.hold(say("{в контексте Поздняя запись коробки}"));
    // у сессии сменили теги: память целиком встаёт во ввод заново — теперь с записью под новым тегом
    await t.must("session.update", { to: s.callsign, patch: { tags: [TAG, MEMORY.lateTag] } });
    await told("tags");
    const reply = await held.release();
    if (!reply.has(MEMORY.late)) throw new Failed(`вложение, положенное посреди хода, до конца этого хода модель не увидела · ${reply.quote} · вложение в записях: ${await taken(reply)}`);
    return "запись под новым тегом названа в том же ходе";
  });
});

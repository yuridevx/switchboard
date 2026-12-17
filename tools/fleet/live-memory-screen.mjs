// Живая проверка «Память проекта: запись на экране и „Да“ с устройства»: node tools/fleet/live-memory-screen.mjs [флот] [устройство] [машина]
// Поток между частями — шов с настоящим сайтом записей (свой поддомен), Claude Code и GitHub. Сессия на памяти проекта кладёт в запись
// секцию, которая ждёт слова; экран «Документы» читает реестр памяти у службы (та — у машины проекта) и открывает запись страницей
// с сайта записей в рамке. Человек говорит секции «Да» в её выноске на странице: слово идёт службе памяти, машина делает коммит от его
// имени. Экран узнаёт о коммите кадром «изменилось» и перечитывает рамку: секция на странице закреплена без ручного обновления.
// Следом человек говорит той же секции «Снять»: она снова рабочая — тем же путём, коммитом от его имени.
// Запись у проверки одна на все прогоны: прогон оставляет её без закреплённого, следующий начинает её текст заново — память проверок
// не растёт. Прогон, который упал между «Да» и «Снять», оставил закреплённую секцию: убрать её сессия не вправе — следующий прогон
// предлагает ей замену (instead), «Да» закрепляет новую и убирает старую тем же коммитом.
// В коробке своих поддоменов нет — рамке страницы записи грузиться неоткуда: проверка идёт на живом флоте.
import path from "node:path";
import { FOLDER, PROJECT, TAG } from "../box/docs.mjs";
import { check, Failed, HARNESS } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

/** Пишущая сессия: аккаунты Claude и модель, которой память писать можно. */
const WRITER = { key: "claude", model: "claude-opus-5-5" };
const RECORD = "screen-check";

await check(async (t) => {
  const section = `stand-${t.tag}`, part = `${RECORD}#${section}`;
  let page, writer;
  const shot = (name) => page.screenshot({ path: path.join(t.shots(), name + ".png") });
  const frame = () => page.frameLocator('iframe[name="sb-doc"]');
  // предупреждение памяти о сессии — сбой её операции: строки, которую ждём, после него не будет. Шаг красный сразу, с его текстом
  const told = (why, fits = () => true) => t.wait(`строка журнала «память: ${why}» о ${writer.callsign}`, async () => {
    const lines = (await t.must("machine.journal", { to: "@" + writer.machine, session: writer.callsign, limit: 200 })).lines.filter((l) => l.msg === "memory");
    const got = lines.find((l) => l.why === why && fits(l)), bad = lines.find((l) => l.level === "warn");
    if (!got && bad) throw new Failed(`память предупредила вместо «${why}»: ${bad.word ? `${bad.word} — ` : ""}${bad.why}`);
    return got;
  });
  const inBook = async () => (await t.must("memory.project.book", { project: PROJECT })).parts.find((p) => p.id === part);

  await t.step("сессия на памяти проекта кладёт в запись секцию, которая ждёт слова, — реестр памяти у службы называет её", async () => {
    writer = await t.session({ name: "memory-screen", project: PROJECT, memory: true, tags: [TAG], ...WRITER });
    const dir = String((await told("start")).dir).replaceAll("\\", "/");
    // одна команда — один коммит: ждущие секции прошлых прогонов убраны, новая предложена заменой закреплённой. Скрипт — base64: кавычек оболочке не достаётся
    const put = `
      const fs = require("fs"), file = ${JSON.stringify(`${dir}/${FOLDER}/memory/${RECORD}.md`)};
      const head = "---\\nname: ${RECORD}\\ndescription: Запись живой проверки экрана: её секцию закрепляет «Да» с устройства\\ntype: fact\\ntags: [${TAG}]\\n---\\nЗапись живой проверки флота.\\n";
      const was = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : head;
      const all = was.split(/\\n(?=## )/), kept = [all[0], ...all.slice(1).filter((s) => s.startsWith("## \\u{1F512}"))];
      const held = /^## \\u{1F512}[^\\n]*\\{#([\\w-]+)/mu.exec(kept.join("\\n"));
      fs.mkdirSync(require("path").dirname(file), { recursive: true });
      fs.writeFileSync(file, kept.join("\\n").trimEnd() + "\\n\\n## \\u{1F7E1} Стенд ${t.tag} {#${section}" + (held ? " instead=" + held[1] : "") + "}\\n\\nСтенд проверки ${t.tag} ждёт слова.\\n");`;
    await writer.turn(script(HARNESS.claude.command(`node -e "eval(Buffer.from('${Buffer.from(put).toString("base64")}','base64').toString())"`), say("записано")));
    // гонка за ветку (race) — промежуточный исход: коммит остался в копии, следующая запись отправит его сама — ждём её строку
    const sent = await told("write", (l) => l.state === "sent" || l.state === "refused" || l.state === "conflict");
    if (sent.state !== "sent") throw new Failed(`запись не ушла в ветку: ${sent.state}${sent.word ? ` (${sent.word})` : ""}`);
    // дальше пишущая сессия не нужна, и её останавливаем: на замечания проверки записи настоящая модель отвечает новыми правками секции —
    // страница перечитывается под рукой, и нажатие «Да» не находит выноску (полный список 16 дек.: три коммита сессии за шаг, нажатие ждало 176 с)
    await t.must("session.stop", { to: writer.callsign });
    const got = await t.wait(`секция ${part} в реестре памяти`, inBook);
    if (got.state !== "ask") throw new Failed(`секция ${part} в реестре — ${got.state}, а не ждёт слова`);
    return `${writer.callsign} · коммит ${String(sent.commit).slice(0, 7)}${got.instead ? ` · заменит ${got.instead}` : ""}`;
  });

  await t.step("экран «Документы» открывает запись из git страницей: секция на странице ждёт слова", async () => {
    page = await t.page({ console: true });
    await page.goto(`${t.base}/#/docs/${PROJECT}/page/${RECORD}`);
    await t.wait("секция записи на странице в рамке", () => frame().locator(`section[data-part="${section}"][data-part-state="ask"]`).isVisible());
    await shot("1-record");
  });

  await t.step("«Да» секции в её выноске — коммит от имени человека; страница перечитана сама: секция закреплена", async () => {
    const people = (await t.must("people.list", {})).people;
    await frame().locator(`.sb-st[data-for="${section}"]`).click();
    await frame().locator('.sb-pop button[data-word="yes"]').click();
    const said = await t.wait(`строка «закрепил» секции ${part} в журнале записи`, async () => (await t.must("memory.project.log", { project: PROJECT, record: RECORD })).log.find((e) => e.what === "yes" && e.part === part));
    if (!people.some((p) => p.person === said.who)) throw new Failed(`слово в журнале записи — от ${said.who}, а не от человека флота`);
    await t.wait("секция на странице закреплена без ручного обновления", () => frame().locator(`section[data-part="${section}"][data-part-state="ok"]`).isVisible());
    await shot("2-fixed");
    if ((await inBook())?.state === "ask") throw new Failed("после «Да» секция в реестре всё ещё ждёт слова");
    return `коммит ${said.id.slice(0, 7)} · ${said.who} · 1 из 1`;
  });

  await t.step("«Снять» у закреплённой секции — коммит от имени человека: секция снова рабочая, в реестре её нет", async () => {
    const people = (await t.must("people.list", {})).people;
    await frame().locator(`.sb-st[data-for="${section}"]`).click();
    await frame().locator('.sb-pop button[data-word="drop"]').click();
    const said = await t.wait(`строка «снял» секции ${part} в журнале записи`, async () => (await t.must("memory.project.log", { project: PROJECT, record: RECORD })).log.find((e) => e.what === "drop" && e.part === part));
    if (!people.some((p) => p.person === said.who)) throw new Failed(`слово в журнале записи — от ${said.who}, а не от человека флота`);
    await t.wait("секции со знаком на странице больше нет", async () => !(await frame().locator(`section[data-part="${section}"]`).count()));
    await shot("3-dropped");
    if (await inBook()) throw new Failed("после «Снять» секция всё ещё стоит в реестре частью");
    return `коммит ${said.id.slice(0, 7)} · ${said.who} · 1 из 1`;
  });
});

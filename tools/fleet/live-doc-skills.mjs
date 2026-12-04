// Живая проверка «Скилы документов» во флоте в коробке: node tools/fleet/live-doc-skills.mjs [флот] [устройство] [машина]
// Поток между частями. Скил проекта — документ вида с пометкой skill: сессия проекта кладёт его файлом; служба документов отдаёт
// его компьютеру сессии, тот пишет папку-плагин Claude Code и называет её в опциях запуска; модель зовёт скил штатным
// инструментом Skill под именем docs:имя документа и получает текст документа. Новая версия документа-скила доходит до уже
// идущей сессии без перезапуска: сверка на границе хода переписывает папку и даёт Claude Code перечитать плагины.
// Определение проекта — в репозитории кусочков коробки (tools/box/docs.mjs).
import { FOLDER, PLACE, PROJECT, SKILL } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { answerOf, check, Failed } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

await check(async (t) => {
  const { tag } = t;
  const doc = `triage-${tag}`, file = `docs/${doc}.html`;
  const about1 = `Разбор случая ${tag}: бери, когда пришёл тикет со случаем`, about2 = `Разбор случая ${tag}: бери на каждый красный эталон`;
  const step1 = `Первый шаг разбора ${tag}: найти кадр ухода`, step2 = `Первый шаг разбора ${tag}: найти кадр ухода и назвать класс`;
  /** Файл документа-скила: шапка и рабочая секция с шагами — закреплять в нём нечего. */
  const html = (about, step) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Разбор случая ${tag}</title><meta name="description" content="${about}"><meta name="doc-place" content="${PLACE}"><meta name="doc-kind" content="${SKILL}"></head><body><main><section id="steps" data-block><h2>Шаги</h2><p>${step}</p></section></main></body></html>`;
  let author, reader;
  /** Файл страницы в папке автора: он не предмет проверки — его кладёт она сама. */
  const write = (text) => t.node(author.machine, `fs.mkdirSync(${JSON.stringify(`${author.cwd}/docs`)}, { recursive: true });fs.writeFileSync(${JSON.stringify(`${author.cwd}/${file}`)}, ${JSON.stringify(text)})`);

  t.defer(`документ ${doc}`, async (go) => { const r = await go("doc.remove", { project: PROJECT, doc }); return r.ok || r.error === "no_doc" ? undefined : r; });

  await t.step("устав проекта применён: в нём вид документов с пометкой «скил»", async () => {
    const r = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    const def = (await t.must("factory.get", { project: PROJECT })).factory.def;
    if (!def.kinds.some((k) => k.name === SKILL && k.skill)) throw new Failed(`вида скилов в уставе нет: ${JSON.stringify(def.kinds)}`);
    return `коммит ${r.commit.slice(0, 7)}: вид ${SKILL}`;
  });

  await t.step("сессия проекта кладёт документ-скил: служба называет его среди скилов проекта с текстом документа", async () => {
    author = await t.session({ name: "skill-author", project: PROJECT });
    await write(html(about1, step1));
    const reply = await author.turn(script(tool("mcp__fleet__doc_put", { to: author.callsign, path: file, why: "скил разбора" }), say("положено")));
    const put = answerOf(reply.records, "doc_put");
    if (put.refused || JSON.parse(put.text).rev !== 1) throw new Failed(`документ-скил не положен: ${put.text.slice(0, 300)}`);
    const k = (await t.must("doc.session", { project: PROJECT })).skills.find((x) => x.doc === doc);
    if (k?.about !== about1 || !k.text.includes(step1) || k.by !== author.callsign) throw new Failed(`скила в ответе службы нет или он не тот: ${JSON.stringify(k)}`);
    return `${doc} · версия ${k.rev} · ${k.text.length} знаков`;
  });

  await t.step("новая сессия проекта: скил стоит в её списке под именем docs:имя, модель зовёт его инструментом Skill и получает текст документа", async () => {
    reader = await t.session({ name: "skill-reader", project: PROJECT });
    const reply = await reader.turn(script(
      tool("Skill", { skill: `docs:${doc}` }),
      say(`{в контексте ${step1}}`),
    ));
    const use = answerOf(reply.records, "Skill");
    if (use.refused) throw new Failed(`инструмент Skill отказал: ${use.text.slice(0, 300)}`);
    // что текст скила дошёл до контекста, говорит дословная строка контекста — её называет двойник модели
    if (t.lacks("mind") && !reply.scripted.includes(step1)) throw new Failed(`текста скила нет в контексте после вызова: ${reply.scripted.slice(0, 300)}`);
    return `Skill docs:${doc} → ${use.text.slice(0, 60)}`;
  });

  await t.step("правка скила на лету: новая версия документа доходит до той же сессии — её описание в списке скилов, её текст — по вызову", async () => {
    await write(html(about2, step2));
    const put = answerOf((await author.turn(script(tool("mcp__fleet__doc_put", { to: author.callsign, path: file, why: "скил разбора: на каждый красный эталон" }), say("положено")))).records, "doc_put");
    if (put.refused) throw new Failed(`вторая версия не положена: ${put.text.slice(0, 300)}`);
    // служба отдаёт компьютерам сессий уже вторую версию
    const k = (await t.must("doc.session", { project: PROJECT })).skills.find((x) => x.doc === doc);
    if (k?.about !== about2 || !k.text.includes(step2)) throw new Failed(`служба называет прежнюю версию скила: ${JSON.stringify(k)}`);
    // что новое дошло до контекста идущей сессии, говорят дословные строки контекста — их называет двойник модели
    if (!t.lacks("mind")) return `версия ${k.rev} у службы`;
    // сверка идёт на границе хода сессии, плагины Claude Code перечитывает вслед за ней: новое описание модель видит в ходе после этого
    await t.wait("новое описание скила в контексте той же сессии", async () => (await reader.turn(script(say(`{в контексте ${about2}}`)))).scripted.includes(about2));
    const reply = await reader.turn(script(tool("Skill", { skill: `docs:${doc}` }), say(`{в контексте ${step2}}`)));
    if (!reply.scripted.includes(step2)) throw new Failed(`по вызову пришёл прежний текст скила: ${reply.scripted.slice(0, 300)}`);
    return `описание и текст версии 2 у ${reader.callsign}, процесс тот же`;
  });
});

// Живая проверка «Документы» во флоте в коробке: node tools/fleet/live-docs.mjs [флот] [устройство] [машина]
// Поток между частями. Документ — один файл страницы: сессия проекта пишет его на диск и кладёт (файл читает машина, служба
// документов читает из него шапку, секцию-часть и рабочий текст и ставит страницу на адрес проекта); человек говорит «да» —
// секция закреплена, правило входа fixed заводит тикет своему посту; версию с изменённым текстом закреплённой секции служба не
// принимает; вторая сессия берёт документ на правку и кладёт тот же файл; по слову человека сессия меняет закреплённое сама;
// сессия с тегом документа узнаёт об этом заметкой в начале следующего хода (живая сверка); новая сессия с этим тегом получает
// закреплённую секцию в системный промпт. Определение проекта — в репозитории кусочков коробки (tools/box/docs.mjs).
import { FIXED_NOTE, FOLDER, KEEPER, KIND, PLACE, PROJECT, TAG } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { answerOf, check, dropTicket, Failed } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

await check(async (t) => {
  const { tag } = t;
  const doc = `rules-${tag}`, part = `p-${tag}`, words = `ядро не зависит от краёв ${tag}`, file = `docs/${doc}.html`;
  const head = `Границы ядра ${tag}`, rule = `Ядро не зависит от краёв ${tag}`, rule2 = `Ядро не зависит от краёв и от страницы ${tag}`, work = `Проверка ядра ${tag}: граф импортов без стрелок наружу`;
  /** Файл документа: шапка с тегом, секция-часть с заголовком и строкой и блок рабочего текста. */
  const html = (text) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Правила ядра ${tag}</title><meta name="description" content="Что ядру можно и чего нельзя"><meta name="doc-place" content="${PLACE}"><meta name="doc-kind" content="${KIND}"><meta name="keywords" content="${TAG}"></head><body><main><section id="rules" data-block data-part="${part}"><h2>${head}</h2><p>${text}</p></section></main><script type="text/markdown">${work}</script></body></html>`;
  // реестр проекта — документы и части структурой: его берёт экран; сессии список отдаёт только текст оглавления
  const list = async () => t.must("doc.book", { project: PROJECT });
  const rowNow = async () => (await list()).docs.find((d) => d.id === doc);
  const partNow = async () => (await list()).parts.find((p) => p.id === part);
  let author, second, ticket;
  /** Файл страницы в папке автора: он не предмет проверки — его кладёт она сама. */
  const write = (text) => t.node(author.machine, `fs.mkdirSync(${JSON.stringify(`${author.cwd}/docs`)}, { recursive: true });fs.writeFileSync(${JSON.stringify(`${author.cwd}/${file}`)}, ${JSON.stringify(html(text))})`);

  // документ и его части — в записях проекта коробки: убрать при любом исходе
  t.defer(`документ ${doc}`, async (go) => {
    await go("doc.say", { project: PROJECT, says: [{ part, word: "drop" }] });
    const r = await go("doc.remove", { project: PROJECT, doc });
    return r.ok || r.error === "no_doc" ? undefined : r;
  });

  await t.step("устав проекта применён: вид и место документов, словарь тегов, правило fixed; сайта в уставе нет", async () => {
    const r = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    t.defer("фабрика проекта — на паузу", (go) => go("factory.pause", { project: PROJECT, on: true }));
    await t.must("factory.pause", { project: PROJECT, on: false });
    const def = (await t.must("factory.get", { project: PROJECT })).factory.def;
    if (def.kinds[0]?.name !== KIND || def.places[0]?.path !== PLACE || def.tags[0]?.name !== TAG || !def.on.some((x) => x.name === "fixed")) throw new Failed(`устав не тот: ${JSON.stringify({ kinds: def.kinds, places: def.places, tags: def.tags, on: def.on })}`);
    return `коммит ${r.commit.slice(0, 7)}: вид ${KIND}, место ${PLACE}`;
  });

  await t.step("сессия проекта кладёт документ файлом страницы с диска: предложение ждёт слова, рабочий текст — в тексте для агента", async () => {
    author = await t.session({ name: "docs-author", project: PROJECT });
    await write(rule);
    const reply = await author.turn(script(tool("mcp__fleet__doc_put", { to: author.callsign, path: file, why: "первая версия", words }), say("положено")));
    const put = answerOf(reply.records, "doc_put");
    if (put.refused || JSON.parse(put.text).rev !== 1 || JSON.parse(put.text).doc !== doc) throw new Failed(`документ не положен: ${put.text.slice(0, 300)}`);
    const got = await list(), row = got.docs.find((d) => d.id === doc), p = got.parts.find((x) => x.id === part);
    // часть — секция: её имя — заголовок, её текст — строки секции
    if (row?.state !== "ask" || row.rev !== 1 || row.place !== PLACE || p?.state !== "ask" || p.title !== head || p.text !== `## ${head}\n${rule}` || p.src?.session !== author.callsign || p.src?.words !== words) throw new Failed(`документ или предложение не те: ${JSON.stringify({ row, p })}`);
    // текст для агента сложен из того же файла: часть помечена, рабочий текст дословно
    const md = (await t.must("doc.get", { project: PROJECT, doc })).md;
    if (!md.includes(`🟡 **${head}**`) || !md.includes(rule) || !md.includes(work)) throw new Failed(`текст для агента не тот: ${md.slice(0, 400)}`);
    // слово из рабочего текста находит документ
    // слово из рабочего текста находит строку; по её номеру чтение отдаёт ту же строку
    const hit = (await t.must("doc.grep", { project: PROJECT, pattern: "граф импортов" })).found.find((d) => d.doc === doc);
    if (!hit?.lines?.length) throw new Failed("поиск по рабочему тексту документ не нашёл");
    const [n, text] = hit.lines[0];
    const read = (await t.must("doc.get", { project: PROJECT, doc, from: n, lines: 1 })).md;
    if (read !== text) throw new Failed(`строка ${n} из поиска и из чтения расходятся: «${text}» и «${read}»`);
    // список места — только текст оглавления: предложение стоит в нём строкой, полей документов, частей и связей в ответе нет
    const toc = await t.must("doc.list", { project: PROJECT, place: PLACE });
    if (Object.keys(toc).join() !== "index" || !toc.index.includes(`🟡 ${head}`)) throw new Failed(`оглавление места не то: поля ${Object.keys(toc).join(", ")}; ${String(toc.index).slice(0, 300)}`);
    return `${doc} · версия 1 · предложение от ${p.src.session} · рабочий текст в тексте для агента · поиск и чтение сошлись на строке ${n}`;
  });

  await t.step("человек говорит «да»: часть закреплена «на слове», источник — его слово; правило fixed завело тикет своему посту", async () => {
    const r = await t.must("doc.say", { project: PROJECT, says: [{ part, word: "yes" }] });
    ticket = r.ticket;
    if (!ticket) throw new Failed("тикета правила fixed нет в ответе");
    t.defer(`тикет ${ticket}`, (go) => dropTicket(go, ticket));
    const p = await partNow();
    if (p?.state !== "none" || !p.src?.who.startsWith("~") || p.src.words !== words || p.ticket !== ticket) throw new Failed(`часть не закреплена как надо: ${JSON.stringify(p)}`);
    const x = (await t.must("ticket.list", { ticket })).tickets[0];
    if (x.on !== "fixed" || x.to !== KEEPER || !x.text.includes(head)) throw new Failed(`тикет правила не тот: ${JSON.stringify({ on: x.on, to: x.to, text: x.text })}`);
    // пост правила берёт тикет и сдаёт его: сессию поста открыла фабрика — уборка обвязки
    await t.wait(`тикет ${ticket} сдан постом ${KEEPER}`, async () => {
      for (const [cs, row] of Object.entries(t.picture.sessions)) if (cs.startsWith(KEEPER + "@")) t.own(cs, row.cwd);
      const now = (await t.must("ticket.list", { ticket })).tickets[0];
      if (now.state === "stop") throw new Failed(`тикет встал: ${now.why ?? ""}`);
      return now.state === "done" && now.notes?.some((n) => n.text === FIXED_NOTE);
    });
    return `${part}: на слове · тикет ${ticket} посту ${KEEPER} сдан`;
  });

  await t.step("взять: вторая сессия проекта берёт документ на правку и кладёт тот же файл — хэш версии тот же, копия в репозитории не нужна", async () => {
    const before = await rowNow();
    // у сессии тег документа: об изменениях его закреплённого она узнает заметкой
    second = await t.session({ name: "docs-second", project: PROJECT, tags: [TAG] });
    const reply = await second.turn(script(
      tool("mcp__fleet__doc_take", { to: second.callsign, doc, dir: "taken" }),
      tool("mcp__fleet__doc_put", { to: second.callsign, path: `taken/${doc}.html`, why: "взяла и положила без правок" }),
      say("положено"),
    ));
    const take = answerOf(reply.records, "doc_take"), put = answerOf(reply.records, "doc_put");
    if (take.refused || put.refused) throw new Failed(`взять или положить не вышло: ${take.text.slice(0, 200)} · ${put.text.slice(0, 200)}`);
    const row = await rowNow();
    if (row?.rev !== 2 || row.hash !== before.hash || (await partNow())?.state !== "none") throw new Failed(`файл не тот же или закреплённое тронуто: ${JSON.stringify({ before: before.hash, row })}`);
    return `версия 2 · хэш ${row.hash.slice(0, 12)} тот же`;
  });

  await t.step("замок секции: без пометки «по слову» версию с изменённым текстом закреплённой секции служба не принимает", async () => {
    await write(rule2);
    const refused = await author.refusal(tool("mcp__fleet__doc_put", { to: author.callsign, path: file, why: "уточнил правило" }));
    if (!refused.includes("fixed_changed")) throw new Failed(`отказ версии с изменённым закреплённым не тот: ${refused.slice(0, 300)}`);
    const row = await rowNow(), p = await partNow();
    if (row?.rev !== 2 || !p?.text.includes(rule) || p.state !== "none") throw new Failed(`документ изменился: ${JSON.stringify({ row, p })}`);
    return "отказ fixed_changed · версия 2 · текст секции прежний";
  });

  // что стоит в контексте сессии, говорит только дословная строка контекста: её называет двойник модели — на настоящей модели шаг не идёт
  if (t.lacks("mind")) await t.step("новая сессия с тегом документа: закреплённая секция — в её системном промпте дословно, строка документа — в индексе; у сессии без тега секции нет", async () => {
    const fresh = await t.session({ name: "docs-reader", project: PROJECT, tags: [TAG] });
    const seen = (await fresh.turn(script(say(`{в контексте ### ${head}} · {в контексте ${rule}} · {в контексте (page/${doc})}`)))).scripted;
    if (!seen.includes(`### ${head} (документ ${doc}, часть ${part}, тег «${TAG}»)`) || !seen.includes(rule) || !seen.includes(`](page/${doc}) — `)) throw new Failed(`закреплённого или строки индекса нет в контексте сессии с тегом: ${seen.slice(0, 400)}`);
    const bare = await t.session({ name: "docs-bare", project: PROJECT });
    const none = (await bare.turn(script(say(`{в контексте ### ${head}}`)))).scripted;
    if (none.includes(head)) throw new Failed(`секция тега пришла сессии без тега: ${none.slice(0, 300)}`);
    return seen.slice(0, 160);
  });

  await t.step("по слову: тот же файл с пометкой «по слову» в ходе, начатом сообщением человека, принят — слова заменены, источник — его сообщение", async () => {
    const reply = await author.turn(script(
      tool("mcp__fleet__doc_put", { to: author.callsign, path: file, why: "уточнил правило по слову", word: true }),
      say("положено по слову"),
    ));
    const put = answerOf(reply.records, "doc_put");
    if (put.refused) throw new Failed(`версия по слову не принята: ${put.text.slice(0, 300)}`);
    const row = await rowNow(), p = await partNow();
    if (row?.rev !== 3 || !p?.text.includes(rule2) || !p.src?.who.startsWith("~") || !p.src.words?.includes("положено по слову")) throw new Failed(`закреплённое не заменено по слову: ${JSON.stringify({ row, p })}`);
    return `версия 3 · слова заменены · слово ${p.src.who}`;
  });

  if (t.lacks("mind")) await t.step("живая сверка: сессия с тегом документа узнаёт об изменённом закреплённом заметкой в начале своего следующего хода", async () => {
    const seen = (await second.turn(script(say(`{в контексте Документы проекта изменились} · {в контексте Закреплённое изменено}`)))).scripted;
    if (!seen.includes("Документы проекта изменились") || !seen.includes(`Закреплённое изменено (тег «${TAG}», документ ${doc}): ${head}`)) throw new Failed(`заметки сверки нет в контексте сессии с тегом: ${seen.slice(0, 400)}`);
    return seen.slice(0, 120);
  });

  // дизайн «Проверки вместо просьб»: расхождение закреплённой секции с жизнью сессия сообщает к самой секции, и его видят все
  await t.step("расхождение — к секции: сессия сообщила «нарушена» с заметкой — посту правила fixed работа; файл прежней версии берётся по номеру; за двойником модели — новая сессия видит заметку в промпте", async () => {
    const note = `ядро зовёт край ${tag}`;
    const reply = await second.turn(script(
      tool("mcp__fleet__doc_check", { part, state: "bad", note }),
      tool("mcp__fleet__doc_take", { to: second.callsign, doc, dir: "old", rev: 1 }),
      say("сообщено"),
    ));
    const told = answerOf(reply.records, "doc_check"), take = answerOf(reply.records, "doc_take");
    if (told.refused || take.refused) throw new Failed(`сообщить или взять прежнюю версию не вышло: ${told.text.slice(0, 200)} · ${take.text.slice(0, 200)}`);
    const p = await partNow(), row = await rowNow();
    if (p?.state !== "bad" || p.note !== note) throw new Failed(`часть не нарушена с заметкой: ${JSON.stringify(p)}`);
    // новый исход «нарушена» — событие правила fixed: у части новый тикет с заметкой
    if (!p.ticket || p.ticket === ticket) throw new Failed(`тикета правила fixed на нарушение нет: ${JSON.stringify({ was: ticket, now: p.ticket })}`);
    const broken = p.ticket;
    t.defer(`тикет ${broken}`, (go) => dropTicket(go, broken));
    const x = (await t.must("ticket.list", { ticket: broken })).tickets[0];
    if (x.on !== "fixed" || !x.text.includes(`нарушено: ${note}`)) throw new Failed(`тикет правила не несёт заметки: ${JSON.stringify({ on: x.on, text: x.text })}`);
    // прежняя версия — её файл: встал рядом под своим номером, хэш у службы не тот, что у последней
    const taken = JSON.parse(take.text), first = (await t.must("doc.get", { project: PROJECT, doc, rev: 1, lines: 1 })).doc;
    if (taken.path !== `old/${doc}.1.html` || taken.rev !== 1 || first.hash === row.hash) throw new Failed(`прежняя версия не та: ${JSON.stringify({ taken, first: first.hash, last: row.hash })}`);
    if (!t.lacks("mind")) return `часть нарушена · тикет ${broken} посту правила · ${taken.path}`;
    const fresh = await t.session({ name: "docs-broken", project: PROJECT, tags: [TAG] });
    const seen = (await fresh.turn(script(say("{в контексте Сообщено, что секция нарушена}")))).scripted;
    if (!seen.includes(`Сообщено, что секция нарушена: ${note}`)) throw new Failed(`заметки нарушения нет в промпте новой сессии: ${seen.slice(0, 300)}`);
    return `часть нарушена · тикет ${broken} посту правила · ${taken.path} · новая сессия видит заметку`;
  });

});

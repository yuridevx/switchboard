// Живая проверка «слово человека по ссылке на его сообщение»: node tools/fleet/live-docs-relay.mjs [флот] [устройство] [машина]
// Поток между частями. Человек говорит слово одной сессии проекта; его сообщение доходит до истории флота записью разговора. Другая
// сессия проекта кладёт документ и называет это сообщение: позывной первой сессии и номер сообщения. Служба документов находит запись
// в истории и закрепляет предложение словом человека — кто и что сказал, взято из записи; в источнике — разговор первой сессии.
// Номер, которого в разговоре нет, — отказ no_word, предложение ждёт слова. Определение проекта — в репозитории кусочков коробки.
import { FOLDER, KIND, PLACE, PROJECT } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { answerOf, check, Failed } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

await check(async (t) => {
  const { tag } = t;
  const doc = `relay-${tag}`, part = `r-${tag}`, file = `docs/${doc}.html`, yes = `даю да ${tag}`;
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Слово по ссылке ${tag}</title><meta name="description" content="Проверка слова по ссылке"><meta name="doc-place" content="${PLACE}"><meta name="doc-kind" content="${KIND}"></head><body><section data-block id="${part}" data-part="${part}"><h2>Ссылка ${tag}</h2><svg viewBox="0 0 360 100"><rect width="10" height="10"/></svg><p>Слово принимается по ссылке ${tag}</p></section></body></html>`;
  const partNow = async () => (await t.must("doc.book", { project: PROJECT })).parts.find((p) => p.id === part);
  let lead, author, id;

  t.defer(`документ ${doc}`, async (go) => {
    await go("doc.say", { project: PROJECT, says: [{ part, word: "drop" }] });
    const r = await go("doc.remove", { project: PROJECT, doc });
    return r.ok || r.error === "no_doc" ? undefined : r;
  });

  await t.step("устав проекта применён; человек говорит слово первой сессии — его сообщение стоит в истории флота записью с номером", async () => {
    await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    lead = await t.session({ name: "relay-lead", project: PROJECT });
    await lead.turn(script(say(yes)));
    let seen = 0;
    const rec = await t.wait("сообщение человека в истории разговора первой сессии", async () => {
      const { records } = await t.must("session.history", { to: lead.callsign, people: true });
      seen = records.length;
      return records.find((r) => r.kind === "in" && r.from?.includes("~") && r.text.includes(yes));
    }, () => `записей переписки с людьми: ${seen}`);
    id = rec.id;
    if (!id) throw new Failed(`у записи сообщения человека нет номера: ${JSON.stringify(rec).slice(0, 300)}`);
    return `${lead.callsign} · сообщение ${id}`;
  });

  await t.step("вторая сессия кладёт документ; ссылка с номером, которого в разговоре нет, — отказ no_word, предложение ждёт слова", async () => {
    author = await t.session({ name: "relay-author", project: PROJECT });
    // файл страницы — не предмет проверки: его кладёт она сама
    await t.node(author.machine, `fs.mkdirSync(${JSON.stringify(`${author.cwd}/docs`)}, { recursive: true });fs.writeFileSync(${JSON.stringify(`${author.cwd}/${file}`)}, ${JSON.stringify(html)})`);
    const first = answerOf((await author.turn(script(tool("mcp__fleet__doc_put", { to: author.callsign, path: file, why: "первая версия" }), say("положено")))).records, "doc_put");
    if (first.refused) throw new Failed(`первая версия не положена: ${first.text.slice(0, 300)}`);
    // ожидаемый отказ — ходом с одним вызовом
    const refused = await author.refusal(tool("mcp__fleet__doc_put", { to: author.callsign, path: file, why: "по слову", word: { session: lead.callsign, id: `${id}-нет` }, yes: [part] }));
    if (!refused.includes("no_word")) throw new Failed(`отказ ссылке на несуществующее сообщение не тот: ${refused.slice(0, 300)}`);
    const p = await partNow();
    if (p?.state !== "ask") throw new Failed(`предложение не ждёт слова: ${JSON.stringify(p)}`);
    return "отказ no_word · предложение ждёт слова";
  });

  await t.step("ссылка на сообщение человека: предложение закреплено его словом — кто и слова из записи истории, в источнике — её разговор", async () => {
    const reply = await author.turn(script(
      tool("mcp__fleet__doc_put", { to: author.callsign, path: file, why: "по слову", words: yes, word: { session: lead.callsign, id }, yes: [part] }),
      say("закреплено"),
    ));
    const put = answerOf(reply.records, "doc_put");
    if (put.refused) throw new Failed(`версия по ссылке не принята: ${put.text.slice(0, 300)}`);
    const p = await partNow();
    if (p?.state !== "none" || !p.src?.who.startsWith("~") || p.src.words !== yes || p.src.session !== lead.callsign) throw new Failed(`часть не закреплена словом по ссылке: ${JSON.stringify(p)}`);
    return `${part}: на слове · слово ${p.src.who} · разговор ${p.src.session}`;
  });
});

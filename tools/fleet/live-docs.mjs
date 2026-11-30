// Живая проверка «Документы» во флоте в коробке: node tools/fleet/live-docs.mjs [флот] [устройство] [машина]
// Поток между частями: сессия проекта рисует страницу, выкладывает сайт фабрики и кладёт документ с предложением (служба документов
// читает разметку страницы с сайта); человек говорит «да» — часть закреплена, а правило входа fixed заводит тикет своему посту;
// версию страницы без закреплённой части служба не принимает; новая сессия проекта получает оглавление с закреплённым в контекст
// на старте разговора — его кладёт машина. Определение проекта — в репозитории кусочков коробки (tools/box/docs.mjs).
import { FIXED_NOTE, FOLDER, KEEPER, KIND, PLACE, PROJECT, SITE } from "../box/docs.mjs";
import { REPO } from "../box/github.mjs";
import { check } from "./harness.mjs";
import { say, tool, turn as script } from "./turn.mjs";

const blocksOf = (events) => events.flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : []));
/** Что вернул последний вызов инструмента, чьё имя кончается на tool: текст ответа и был ли это отказ. */
function answerOf(events, name) {
  const blocks = blocksOf(events);
  const use = blocks.findLast((b) => b.type === "tool_use" && String(b.name).endsWith(name));
  if (!use) throw new Error(`вызова ${name} в разговоре нет`);
  const res = blocks.find((b) => b.type === "tool_result" && b.tool_use_id === use.id);
  return { text: typeof res?.content === "string" ? res.content : (res?.content ?? []).map((c) => c.text ?? "").join(""), refused: !!res?.is_error };
}

await check(async (t) => {
  const { tag } = t;
  const doc = `rules-${tag}`, part = `p-${tag}`, words = `ядро не зависит от краёв ${tag}`, page = `${doc}.html`;
  const html = (anchor) => `<!doctype html><meta charset="utf-8"><title>Правила ядра</title><main><section id="rules" data-block><p${anchor ? ` data-part="${part}"` : ""}>Ядро не зависит от краёв.</p></section></main>`;
  const list = async () => t.must("doc.list", { project: PROJECT });
  const partNow = async () => (await list()).parts.find((p) => p.id === part);
  let author, ticket;

  // документ и его части — в записях проекта коробки: убрать при любом исходе
  t.defer(`документ ${doc}`, async (go) => {
    await go("doc.say", { project: PROJECT, says: [{ part, word: "drop" }] });
    const r = await go("doc.remove", { project: PROJECT, doc });
    return r.ok || r.error === "no_doc" ? undefined : r;
  });

  await t.step("устав проекта применён: сайт фабрики, вид и место документов, правило fixed", async () => {
    const r = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    t.defer("фабрика проекта — на паузу", (go) => go("factory.pause", { project: PROJECT, on: true }));
    await t.must("factory.pause", { project: PROJECT, on: false });
    const def = (await t.must("factory.get", { project: PROJECT })).factory.def;
    if (def.site !== SITE || def.kinds[0]?.name !== KIND || def.places[0]?.path !== PLACE || !def.on.some((x) => x.name === "fixed")) throw new Error(`устав не тот: ${JSON.stringify({ site: def.site, kinds: def.kinds, places: def.places })}`);
    return `коммит ${r.commit.slice(0, 7)}: сайт ${def.site}, вид ${KIND}, место ${PLACE}`;
  });

  await t.step("сессия проекта рисует страницу, выкладывает сайт и кладёт документ с предложением — оно ждёт слова", async () => {
    author = await t.session({ name: "docs-author", project: PROJECT });
    const reply = await author.turn(script(
      // сайту флота обязателен index.html: у сайта фабрики это оглавление страниц для человека
      tool("Write", { file_path: `${author.cwd}/site/index.html`, content: `<!doctype html><meta charset="utf-8"><title>Документы</title><a href="${page}">Правила ядра</a>` }),
      tool("Write", { file_path: `${author.cwd}/site/${page}`, content: html(true) }),
      tool("mcp__fleet__site_publish", { to: author.callsign, dir: "site", name: SITE }),
      tool("mcp__fleet__doc_put", { project: PROJECT, doc, place: PLACE, kind: KIND, title: `Правила ядра ${tag}`, about: "Что ядру можно и чего нельзя", page, why: "первая версия", words, offers: [{ id: part, text: `Ядро не зависит от краёв ${tag}` }] }),
      say("положено"),
    ));
    const put = answerOf(reply.events, "doc_put");
    if (put.refused || JSON.parse(put.text).rev !== 1) throw new Error(`документ не положен: ${put.text.slice(0, 300)}`);
    const got = await list(), row = got.docs.find((d) => d.id === doc), p = got.parts.find((x) => x.id === part);
    if (row?.state !== "ask" || row.rev !== 1 || p?.state !== "ask" || p.src?.session !== author.callsign || p.src?.words !== words) throw new Error(`документ или предложение не те: ${JSON.stringify({ row, p })}`);
    // предложение стоит в оглавлении своего места — там, где его документ
    const here = (await t.must("doc.list", { project: PROJECT, place: PLACE })).index;
    if (!here.includes(`🟡 Ядро не зависит от краёв ${tag}`) || !here.includes(`(page/${doc})`)) throw new Error(`предложения нет в оглавлении места: ${here.slice(0, 300)}`);
    return `${doc} · версия 1 · предложение от ${p.src.session}`;
  });

  await t.step("человек говорит «да»: часть закреплена «на слове», источник — его слово; правило fixed завело тикет своему посту", async () => {
    const r = await t.must("doc.say", { project: PROJECT, says: [{ part, word: "yes" }] });
    ticket = r.ticket;
    if (!ticket) throw new Error("тикета правила fixed нет в ответе");
    t.defer(`тикет ${ticket}`, async (go) => { const x = await go("ticket.set", { ticket, drop: true, note: "живая проверка кончена" }); return x.error === "bad_state" ? undefined : x; });
    const p = await partNow();
    if (p?.state !== "none" || !p.src?.who.startsWith("~") || p.src.words !== words || p.ticket !== ticket) throw new Error(`часть не закреплена как надо: ${JSON.stringify(p)}`);
    const x = (await t.must("ticket.list", { ticket })).tickets[0];
    if (x.on !== "fixed" || x.to !== KEEPER || !x.text.includes(`Ядро не зависит от краёв ${tag}`)) throw new Error(`тикет правила не тот: ${JSON.stringify({ on: x.on, to: x.to, text: x.text })}`);
    // пост правила берёт тикет и сдаёт его: сессию поста открыла фабрика — уборка обвязки
    await t.wait(`тикет ${ticket} сдан постом ${KEEPER}`, async () => {
      for (const [cs, row] of Object.entries(t.picture.sessions)) if (cs.startsWith(KEEPER + "@")) t.own(cs, row.cwd);
      const now = (await t.must("ticket.list", { ticket })).tickets[0];
      if (now.state === "stop") throw new Error(`тикет встал: ${now.why ?? ""}`);
      return now.state === "done" && now.notes?.some((n) => n.text === FIXED_NOTE);
    });
    return `${part}: на слове · тикет ${ticket} посту ${KEEPER} сдан`;
  });

  await t.step("замок: версию, на странице которой нет закреплённой части, служба не принимает — документ остался прежним", async () => {
    const reply = await author.turn(script(
      tool("Write", { file_path: `${author.cwd}/site/${page}`, content: html(false) }),
      tool("mcp__fleet__site_publish", { to: author.callsign, dir: "site", name: SITE }),
      tool("mcp__fleet__doc_put", { project: PROJECT, doc, place: PLACE, kind: KIND, title: `Правила ядра ${tag}`, about: "Что ядру можно и чего нельзя", page, why: "убрал правило", offers: [] }),
      say("готово"),
    ));
    const put = answerOf(reply.events, "doc_put");
    if (!put.refused || !put.text.includes("fixed_missing")) throw new Error(`версия без закреплённого принята или отказ не тот: ${put.text.slice(0, 300)}`);
    const got = await list(), row = got.docs.find((d) => d.id === doc);
    // страницу выложили мимо документа: служба это видит
    if (row?.rev !== 1 || !row.stale || (await partNow())?.state !== "none") throw new Error(`документ изменился: ${JSON.stringify(row)}`);
    return "отказ fixed_missing · версия 1 · страница помечена «новее документа»";
  });

  await t.step("новая сессия проекта: оглавление с закреплённым — в её контексте с первого хода, его положила машина", async () => {
    const fresh = await t.session({ name: "docs-reader", project: PROJECT });
    const reply = await fresh.turn(script(say(`{в контексте 🔒 Ядро не зависит от краёв ${tag}}`)));
    if (!reply.text.includes(`🔒 Ядро не зависит от краёв ${tag} — на слове`) || !reply.text.includes(`(page/${doc})`)) throw new Error(`закреплённого нет в контексте новой сессии: «${reply.text.slice(0, 200)}»`);
    return reply.text.slice(0, 120);
  });
});

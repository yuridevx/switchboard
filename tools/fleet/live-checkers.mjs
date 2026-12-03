// Живая проверка «проверяющие» во флоте в коробке: node tools/fleet/live-checkers.mjs [флот] [устройство] [машина]
// Поток между частями. Автор — сессия поста — кладёт документ и сдаёт тикет; запись документа даёт фабрике событие работы, правило
// с этим событием заводит тикет посту-проверяющему, и он помнит тикет автора. «Сдал» автора принят условно: тикет спит. Проверяющий
// сдаёт свой тикет с замечанием — тикет автора возвращается той же сессии с ним; она кладёт версию снова, проверка идёт заново,
// второй возврат ставит тикет автора в «стоп». Порядок шагов двух сессий держат ворота: проверяющий отвечает, когда проверка положила
// файл. Определение проекта — в репозитории кусочков коробки (tools/box/checks.mjs).
import { CHECKER, DOC, FOLDER, PROBLEM, PROJECT, RULE, WRITE, WRITER } from "../box/checks.mjs";
import { REPO } from "../box/github.mjs";
import { check } from "./harness.mjs";

await check(async (t) => {
  const one = async (id) => (await t.must("ticket.list", { ticket: id })).tickets[0];
  const checksOf = async () => (await t.must("ticket.list", { project: PROJECT })).tickets.filter((x) => x.on === RULE && x.key === DOC).reverse();
  /** Сессии постов открыла фабрика: уборка обвязки. */
  const own = () => { for (const [cs, row] of Object.entries(t.picture.sessions)) if ([WRITER + "@", CHECKER + "@"].some((p) => cs.startsWith(p))) t.own(cs, row.cwd); };
  let gate = "", work = "", had = 0;
  /** Открыть ворота проверяющему: он сдаёт тикет проверки и убирает файл. */
  const open = () => t.node(t.machine, `fs.mkdirSync(${JSON.stringify(gate.slice(0, gate.lastIndexOf("/")))}, { recursive: true });fs.writeFileSync(${JSON.stringify(gate)}, "")`);
  /** Тикет автора спит с отложенным «сдал» и ждёт тикет проверки номер nth; ответ — этот тикет проверки. */
  const asleep = async (nth) => {
    let seen = "";
    return t.wait(`тикет ${work} спит и ждёт проверку ${nth}`, async () => {
      own();
      const w = await one(work), cs = await checksOf(), c = cs[had + nth - 1];
      seen = `тикет автора — ${w.state}${w.why ? ` (${w.why})` : ""}, проверок документа ${cs.length - had}`;
      if (w.state === "stop") throw new Error(`тикет автора встал: ${w.why ?? ""}`);
      return w.state === "wait" && c && w.after?.includes(c.id) && c;
    }, () => seen);
  };

  t.defer(`документ ${DOC}`, async (go) => { const r = await go("doc.remove", { project: PROJECT, doc: DOC }); return r.ok || r.error === "no_doc" ? undefined : r; });

  await t.step("устав проекта применён: правило с событием «документ положен» отдаёт версии посту-проверяющему", async () => {
    const r = await t.must("factory.apply", { project: PROJECT, repo: `${REPO}/${FOLDER}` });
    t.defer("фабрика проекта — на паузу", (go) => go("factory.pause", { project: PROJECT, on: true }));
    await t.must("factory.pause", { project: PROJECT, on: false });
    const def = (await t.must("factory.get", { project: PROJECT })).factory.def;
    const rule = def.on.find((x) => x.name === RULE);
    if (rule?.when !== "doc" || rule.to !== CHECKER) throw new Error(`правило не то: ${JSON.stringify(rule)}`);
    gate = def.posts[CHECKER].cwd + "/go";
    had = (await checksOf()).length;
    return `коммит ${r.commit.slice(0, 7)}: ${RULE} — when doc, проверяющий ${CHECKER}`;
  });

  await t.step("автор положил документ и сдал: тикет проверки — у проверяющего и помнит тикет автора; «сдал» принят условно, тикет автора спит", async () => {
    work = (await t.must("ticket.new", { project: PROJECT, on: WRITE })).id;
    t.defer(`тикет ${work} и его проверки`, async (go) => {
      for (const id of [work, ...(await checksOf()).map((x) => x.id)]) { const x = await go("ticket.set", { ticket: id, drop: true, note: "живая проверка кончена" }); if (!x.ok && x.error !== "bad_state") return x; }
    });
    const c = await asleep(1);
    const full = await one(c.id);
    if (full.parent !== work || full.to !== CHECKER || !full.by.startsWith(WRITER + "@") || !full.text.includes(`Документ ${DOC}, версия`)) throw new Error(`тикет проверки не тот: ${JSON.stringify({ parent: full.parent, to: full.to, by: full.by, text: full.text?.slice(0, 200) })}`);
    const said = (await one(work)).notes?.find((n) => n.verdict === "done");
    if (!said?.by.startsWith(WRITER + "@")) throw new Error(`отложенного «сдал» автора нет: ${JSON.stringify((await one(work)).notes)}`);
    return `${work} спит · проверка ${c.id} у ${CHECKER}, родитель ${work}`;
  });

  await t.step("проверяющий сдал с замечанием: тикет автора вернулся той же сессии, замечание — в его заметках; автор положил снова — проверка заведена заново", async () => {
    await open();
    const second = await asleep(2);
    const w = await one(work);
    if (w.returns !== 1) throw new Error(`возвратов ${w.returns}, а не 1`);
    if (!w.notes?.some((n) => n.by === ".factory" && n.text.includes(`${PROBLEM.at}: ${PROBLEM.text}`))) throw new Error(`замечания в заметках тикета автора нет: ${JSON.stringify(w.notes)}`);
    return `${work}: возврат 1 с замечанием «${PROBLEM.at}» · вторая проверка ${second.id}`;
  });

  await t.step("вторая проверка тоже с замечанием: второй возврат — тикет автора «стоп», закрытым он не стал", async () => {
    await open();
    let seen = "";
    const w = await t.wait(`тикет ${work} встал`, async () => {
      const x = await one(work);
      seen = `тикет автора — ${x.state}, возвратов ${x.returns}`;
      if (x.state === "done") throw new Error("тикет автора закрыт, хотя проверяющий вернул замечания");
      return x.state === "stop" && x;
    }, () => seen);
    if (w.why !== "второй возврат" || w.returns !== 2) throw new Error(`«стоп» не тот: ${w.why}, возвратов ${w.returns}`);
    return `${work}: стоп — второй возврат`;
  });
});

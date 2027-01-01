// Эталоны переезда с мастерской на Верфь, 19–21 (page/d-workshop-lead): всё открытое переезжает один раз и со своим; посреди переезда ничего не теряется, оборвался —
// повтор его кончает; у проекта одна модель. Чьё: слово владельца — «отдельная модель рядом с мастерской, и проект можно было мигрировать».
import { afterEach, describe, expect, it, vi } from "vitest";
import { MEMORY_WRITERS, type Reply, type YardMove } from "@sb/protocol";
import { act, DEF } from "../../test/coders.ts";
import { cut, HOUR, MIN, moored, number, read, session, shut, site, type Site } from "../../test/yard.ts";
import { list } from "./clock/contract.ts";
import { event, hooked, prEvent } from "./work/contract.ts";

afterEach(() => { vi.useRealTimers(); cut.after = Infinity; });
const DEATHS = { title: "Смертей в час", goal: "≤ 7.7 в час", every: "1h", check: { at: "@laptop", run: "deaths", for: "30s" } };
const SHOP = { ...DEF, events: "problems", numbers: { deaths: { ...DEATHS, owner: "coder", board: "problems" } } };
const YARD = { places: [{ path: "system", title: "Бот" }], tags: [{ name: "fight", place: "system/fight", lead: {} }, { name: "problems", title: "Беды", place: "system/problems" }], numbers: { deaths: number({ ...DEATHS, tag: "fight" }) } };

/** Проект на мастерской: корневая сессия, кодер роли и ведущая боя; yard.json уже лежит. */
async function shop(def: object = YARD): Promise<Site> {
  const x = await site(def, [session("coder@laptop", 2, { by: ".workshop" }), session("coder-2@laptop", 3, { by: ".workshop" }), session("fight@laptop", 4)]);
  x.repo.files["workshop.json"] = JSON.stringify(SHOP);
  x.need(await x.s.ask("workshop.apply", { project: "site" }));
  return x;
}
const post = async (x: Site, by: string, fields: object) => x.need<{ id: string }>(await act(x.s, by, { do: "post", board: "problems", ...fields })).id;
const said = (x: Site, key: string) => event(x.s.env, x.outside, x.s.fleet, { project: "site", key, text: "секрет db-key не подошёл\nстрока журнала", by: ".secrets", trace: "t1" });
/** Всё, что бывает открытым: свободный, взятый, поручение, вопрос, ожидание, тикет числа и событие службы — и один закрытый. */
async function full(x: Site) {
  x.says.set("deaths", () => "9");
  const free = await post(x, "root@laptop", { title: "Герой стоит у двери", gist: "Бьёт воздух", ready: "дверь открыта", machine: "run 41" });
  const held = await post(x, "root@laptop", { title: "Обойти столб" });
  x.need(await act(x.s, "coder@laptop", { do: "take", ticket: held, links: ["team/site#7"] }));
  const errand = await post(x, "root@laptop", { board: undefined, to: "coder@laptop", title: "Посчитай прогоны", ready: "число" });
  const question = await post(x, "coder@laptop", { board: "human", title: "Покупать реликвии?", in: "1d", or: "не покупаю" });
  const wait = await post(x, "coder@laptop", { board: undefined, to: "coder@laptop", title: "жду CI", in: "3h", or: "проверю CI" });
  const news = (await said(x, "secret:db")).id;
  const closed = await post(x, "root@laptop", { title: "Старое дело" });
  x.need(await x.s.ask("board.do", { do: "close", ticket: closed, outcome: "dropped", line: "не нужно" }));
  await x.run(Date.now() + HOUR + MIN);
  const red = x.need<{ boards: { tickets: { id: string; title: string }[] }[] }>(await x.s.ask("board.get", { project: "site", board: "problems" })).boards[0]!.tickets.find((t) => t.title.startsWith("Смертей"))!.id;
  x.heard();
  return { free, held, errand, question, wait, news, red, closed };
}
/** Все дела Верфи, что стали из тикетов: прежний номер → номер дела, по одному. */
const all = (x: Site) => x.db().all<{ was: string; n: number }>("SELECT was, n FROM cases WHERE was IS NOT NULL ORDER BY n");

describe("переезд", () => {
  it("эталон 19 · без move — план, и ничего не записано; с move — у каждого открытого одно дело с его номером, и всё при нём", async () => {
    const x = await shop(), t = await full(x);
    const before = await x.s.ask("board.get", { project: "site" }), { plan } = x.need<{ plan: YardMove }>(await x.apply());
    expect(plan).toEqual({ cases: 4, errands: 1, questions: 1, waits: 1, returned: 0, events: 0, goals: { problems: 3, fight: 1 }, leads: ["root@laptop", "fight@laptop"], leaving: ["coder@laptop", "coder-2@laptop", "move-owner@laptop"] });
    expect((await x.s.ask("board.get", { project: "site" })).result).toEqual(before.result);
    expect(await x.s.ask("yard.get", { project: "site" })).toMatchObject({ ok: false, error: "no_yard" });

    const { moved } = x.need<{ moved: YardMove }>(await x.apply({ move: true }));
    expect(moved).toEqual(plan);
    expect((await all(x)).map((c) => c.was)).toEqual([t.free, t.held, t.errand, t.question, t.wait, t.news, t.red]);
    expect(await x.get(t.free)).toMatchObject({ was: t.free, tag: "problems", state: "wait", step: "отложено", gist: "Бьёт воздух", machine: "run 41", ready: [{ text: "дверь открыта", ask: "session" }] });
    expect(await x.get("w2")).toMatchObject({ was: t.held, state: "go", who: "coder@laptop", ready: [{ ask: "pr" }], links: ["team/site#7"] });
    expect(await x.get(t.errand)).toMatchObject({ state: "go", who: "coder@laptop", asker: "root@laptop" });
    expect(await x.get(t.question)).toMatchObject({ state: "you", asker: "coder@laptop", tasks: [{ kind: "ask", or: "не покупаю", till: expect.any(Number) }] });
    expect(await x.get(t.wait)).toMatchObject({ state: "wait", who: "coder@laptop", tasks: [{ or: "проверю CI", till: expect.any(Number) }] });
    expect(await x.get(t.red)).toMatchObject({ tag: "fight", ready: [{ text: "Смертей в час: ≤ 7.7 в час", ask: "number:deaths" }] });
    // хронология и часть для машин у тикета остались, дело показывает их вместе со своими; ключ события — у дела: повтор ложится строкой
    expect((await x.get(t.held)).lines.map((l) => l.text)).toEqual([expect.stringContaining("взял"), expect.stringContaining(`переехало с мастерской: ${t.held}, держит coder@laptop`)]);
    expect((await x.get(t.news)).machine).toContain("строка журнала");
    expect(await said(x, "secret:db")).toEqual({ id: (await x.get(t.news)).id, note: true });
    // держащую переезд не будит и второй раз задачу ей не везёт
    await x.run();
    expect(x.heard().filter((h) => h.to === "coder@laptop")).toEqual([]);
    // повтор — обычное применение: дел не прибавилось
    expect(x.need(await x.apply({ move: true }))).not.toHaveProperty("moved");
    expect(await all(x)).toHaveLength(7);
  });
  // чьё: стоп совета 1 янв. 2027 — срок переезжал, а команда, что приводит его раньше, оставалась в мастерской
  it("ожидание с командой переехало: её спрашивают и на новом месте, и час приходит раньше срока", async () => {
    const x = await shop(), wait = await post(x, "coder@laptop", { board: undefined, to: "coder@laptop", title: "жду сборку", in: "12h", or: "проверю сборку", when: { run: "ci", for: "10s", every: "5m" } });
    x.says.set("ci", () => "75!рано");
    x.need(await x.apply({ move: true }));
    await x.run(Date.now() + 6 * MIN);
    expect((await x.get(wait)).state).toBe("wait");
    x.says.set("ci", () => "собрано");
    await x.run(Date.now() + 6 * MIN);
    await x.run();
    expect([(await x.get(wait)).end, x.heard().filter((h) => h.to === "coder@laptop").at(-1)!.text]).toEqual(["done", expect.stringMatching(/собрано.*проверю сборку/)]);
  });
  // чьё: стоп 8 совета 1 янв. 2027 — без часа задача в чьих-то руках вставала молча; таблица родов — в описании запроса
  const MINE = { do: "post", board: undefined }, tomorrow = async (x: Site) => { await x.run(Date.now() + HOUR + MIN); await x.run(); return (to: string) => x.heard().filter((h) => h.to === to).map((h) => h.text).join("\n"); };
  it("вернувшееся поручение: час тишины — и давшей скажут, что ответ у неё; в плане оно своим числом", async () => {
    const x = await shop(), id = await post(x, "root@laptop", { ...MINE, to: "coder@laptop", title: "Посчитай прогоны", ready: "число названо" });
    x.need(await act(x.s, "coder@laptop", { do: "give", ticket: id, line: "сорок два" }));
    expect(x.need<{ plan: YardMove }>(await x.apply()).plan).toMatchObject({ returned: 1, waits: 0, errands: 0 });
    expect(x.need<{ moved: YardMove }>(await x.apply({ move: true })).moved).toMatchObject({ returned: 1, waits: 0, errands: 0 });
    expect((await x.get(id)).gist).toContain("Готово, когда: число названо");
    expect((await tomorrow(x))("root@laptop")).toContain("поручение вернулось");
    expect(await x.get(id)).toMatchObject({ state: "over" });
  });
  it("ожидание себе без срока: чего ждала, названо новым номером, и час у него есть", async () => {
    const x = await shop(), base = await post(x, "root@laptop", { title: "Обойти столб" }), id = await post(x, "coder@laptop", { ...MINE, to: "coder@laptop", title: "жду столб", links: [base] });
    x.need(await x.apply({ move: true }));
    const now = (await x.get(base)).id;
    expect((await x.get(id)).machine).toContain(now);
    // то дело застряло: запасной час — через сутки, а не через час тишины
    expect((await tomorrow(x))("coder@laptop")).not.toContain("жду столб");
    await x.run(Date.now() + 24 * HOUR);
    expect((await tomorrow(x))("coder@laptop")).toMatch(new RegExp(`жду столб.*ждала: ${now}`, "s"));
  });
  it("взятое и поручение без срока: через час тишины держащей напомнят; успела назвать свой срок — нет", async () => {
    const x = await shop(), one = await post(x, "root@laptop", { title: "Обойти столб" }), two = await post(x, "root@laptop", { ...MINE, to: "coder-2@laptop", title: "Посчитай прогоны", ready: "число", links: ["https://example.com/run"] });
    x.need(await act(x.s, "coder@laptop", { do: "take", ticket: one }));
    x.need(await x.apply({ move: true }));
    expect(await x.get(two)).toMatchObject({ gist: expect.stringContaining("Готово, когда: число"), machine: expect.stringContaining("example.com/run") });
    await x.does("coder@laptop", { do: "say", ticket: (await x.get(one)).id, in: "6h", or: "проверю столб" });
    const said = await tomorrow(x), all = x.s.seen.delivered.map((f) => JSON.stringify(f)).join("\n");
    expect(all).not.toContain("Обойти столб» — Срок пришёл");
    expect(said("coder-2@laptop")).toContain("проект переехал на Верфь");
  });
  it("взятое человеком с доски роли — вопрос ему: сутки молчания работнику ничего не дают, а «сделано» дело кончает", async () => {
    const x = await shop(), id = await post(x, "root@laptop", { title: "Договор с банком" });
    x.need(await x.s.ask("board.do", { project: "site", do: "take", ticket: id }));
    x.need(await x.apply({ move: true }));
    await x.run(Date.now() + 26 * HOUR);
    expect(await x.get(id)).toMatchObject({ state: "you", asker: "root@laptop" });
    x.need(await x.answers((await x.get(id)).id, "подписал"));
    x.heard();
    await x.run();
    const c = await x.get(id);
    expect([c.end, c.tasks.map((t) => t.kind), x.heard().some((h) => h.to === "root@laptop" && h.text.includes("подписал"))]).toEqual(["done", ["ask"], true]);
  });
  // чьё: восьмой круг совета, 1 янв. 2027 — M1–M4 и 51
  it("человек взял с доски роли и назвал срок себе: час пришёл — это не согласие, вопрос ждёт его, а слова в сути", async () => {
    const x = await shop(), id = await post(x, "root@laptop", { title: "Договор с банком" });
    for (const f of [{ do: "take" }, { do: "add", in: "3h", or: "проверить подпись" }]) x.need(await x.s.ask("board.do", { project: "site", ticket: id, ...f }));
    x.need(await x.apply({ move: true }));
    await x.run(Date.now() + 4 * HOUR);
    expect(await x.get(id)).toMatchObject({ state: "you", gist: expect.stringContaining("проверить подпись") });
    expect(x.heard().some((h) => h.text.includes("не возразил"))).toBe(false);
  });
  it.each([["спросившая", "coder@laptop"], ["другая", "root@laptop"]])("вопрос с доски человека взяла %s: это взятая работа, а не ожидание и не поручение", async (_who, who) => {
    const x = await shop(), id = await post(x, "coder@laptop", { board: "human", title: "Покупать реликвии?", in: "1d", or: "не покупаю" });
    x.need(await act(x.s, who, { do: "take", ticket: id }));
    x.need(await x.apply({ move: true }));
    const c = await x.get(id);
    expect([c.tag, c.who, c.asker]).toEqual(["project", who, undefined]);
  });
  it("на паузе держательнице дописали, а тикет другой закрыли: после переезда слышат обе, и новой работы из вестей нет", async () => {
    const x = await shop(), [one, two] = [await post(x, "root@laptop", { title: "Дверь" }), await post(x, "root@laptop", { title: "Окно" })];
    x.need(await act(x.s, "coder@laptop", { do: "take", ticket: one }));
    x.need(await act(x.s, "coder-2@laptop", { do: "take", ticket: two }));
    await x.run();
    x.need(await x.s.ask("workshop.pause", { project: "site", on: true }));
    x.need(await act(x.s, "root@laptop", { do: "add", ticket: one, line: "НЕ ТРОГАЙ ДВЕРЬ" }));
    x.need(await x.s.ask("board.do", { project: "site", do: "close", ticket: two, outcome: "dropped", line: "окно убрали" }));
    await x.run();
    x.heard();
    expect(x.need<{ moved: YardMove }>(await x.apply({ move: true })).moved.events).toBe(0);
    await x.run(Date.now() + 2 * MIN);
    await x.run();
    const all = x.heard(), to = (who: string, word: string) => all.filter((h) => h.to === who && h.text.includes(word)).length;
    expect([to("coder@laptop", "НЕ ТРОГАЙ ДВЕРЬ"), to("coder-2@laptop", "окно убрали"), (await x.page()).cases.length]).toEqual([1, 1, 1]);
  });
  it("пауза мастерской стояла со сроком: переезд её кончает, и назвавшей это говорят один раз", async () => {
    const x = await shop();
    x.need(await x.as("coder@laptop", "workshop.pause", { on: true, in: "5h", or: "снять паузу после замера" }));
    x.need(await x.apply({ move: true }));
    await x.run(Date.now() + 2 * MIN);
    await x.run(Date.now() + 6 * HOUR);
    expect(x.heard().filter((h) => h.text.includes("снять паузу после замера")).map((h) => h.to)).toEqual(["coder@laptop"]);
  });
  it("держательница ушла в другой проект: здесь она не держит — дело свободно, а поручение снова у давшей", async () => {
    const x = await shop(), one = await post(x, "root@laptop", { title: "Дверь" }), two = await post(x, "root@laptop", { ...MINE, to: "coder@laptop", title: "Посчитай прогоны", ready: "число" });
    x.need(await act(x.s, "coder@laptop", { do: "take", ticket: one }));
    x.s.state.projects.push({ ...x.s.state.projects[0]!, id: "other" });
    x.put("coder@laptop", { spec: { ...x.row("coder@laptop")!.spec, project: "other" } });
    x.need(await x.apply({ move: true }));
    expect([(await x.get(one)).who, (await x.get(two)).who]).toEqual([undefined, "root@laptop"]);
    await x.run();
    expect(x.heard().filter((h) => h.to === "root@laptop" && h.text.includes("Дай поручение другой"))).toHaveLength(1);
  });
  // чьё: репетиция на досках большого проекта, 1 янв. 2027: 93 взятых ведущими легли в общие цели, и пяти из них говорили, что в их ветке ничего не делают
  it("взятое ведущей без числа в ссылках — в её цели, хотя для доски названа другая; взятое работником — в названной", async () => {
    const x = await shop(), fight = await post(x, "root@laptop", { title: "Герой гибнет у двери" }), plain = await post(x, "root@laptop", { title: "Кнопка бледная" }), counted = await post(x, "root@laptop", { title: "Вещи тают", links: ["number:deaths"] });
    x.need(await act(x.s, "fight@laptop", { do: "take", ticket: fight }));
    x.need(await act(x.s, "coder@laptop", { do: "take", ticket: plain }));
    x.need(await act(x.s, "coder-2@laptop", { do: "take", ticket: counted }));
    const move = { boards: { problems: "project" } }, plan = x.need<{ plan: YardMove }>(await x.apply(move)).plan;
    x.need(await x.apply({ ...move, move: true }));
    expect([plan.goals, (await x.get(fight)).tag, (await x.get(plain)).tag, (await x.get(counted)).tag]).toEqual([{ fight: 2, project: 1 }, "fight", "project", "fight"]);
  });
  it("переехавшее поручение отдали другой: часть для машин приходит с задачей", async () => {
    const x = await shop(), id = await post(x, "root@laptop", { ...MINE, to: "coder@laptop", title: "Проверить продажи", ready: "число", machine: "источник 456" });
    x.need(await x.apply({ move: true }));
    await x.does("root@laptop", { do: "task", ticket: (await x.get(id)).id, title: "проверь ты", to: "coder-2@laptop" });
    await x.run();
    expect(x.m.read.some((r) => r.to === "coder-2@laptop" && (r.frame as { text?: string }).text?.includes("источник 456"))).toBe(true);
  });
  it("свободное со сроком: слова срока получает та, кому дали дело", async () => {
    const x = await shop(), id = await post(x, "root@laptop", { title: "Обойти столб" });
    x.need(await x.s.ask("board.do", { project: "site", do: "add", ticket: id, in: "3h", or: "замерить заново" }));
    x.need(await x.apply({ move: true }));
    await x.run(Date.now() + 2 * HOUR);
    expect(await x.get(id)).toMatchObject({ state: "wait" });
    await x.run(Date.now() + 2 * HOUR);
    const who = `${(await x.get(id)).id}@laptop`;
    expect((x.m.read.find((r) => r.to === who)?.frame as { text?: string } | undefined)?.text).toContain("замерить заново");
  });
  // чьё: девятый круг совета, 1 янв. 2027 — 81, 82, 83, 92, B1, Neon 2.1, Opus 3
  it("свободное со сроком и зависимостью: срок его раньше основы не начинает", async () => {
    const x = await shop(), base = await post(x, "root@laptop", { title: "Основа" }), id = await post(x, "root@laptop", { title: "После основы", links: [base] });
    x.need(await x.s.ask("board.do", { project: "site", do: "add", ticket: id, in: "2h", or: "замерить" }));
    x.need(await x.apply({ move: true }));
    await x.run(Date.now() + 3 * HOUR);
    expect((await x.get(id)).tasks).toEqual([]);
  });
  it("вопрос или срок себе — говорит запись вопроса, а не автор тикета", async () => {
    const x = await shop(), ask = (f: object) => x.s.ask("board.do", { project: "site", ...f });
    const own = await post(x, "root@laptop", { title: "Проверю сам" }), asked = x.need<{ id: string }>(await ask({ do: "post", board: "problems", title: "План на завтра" })).id, left = await post(x, "coder-2@laptop", { board: "human", title: "Покупать?", in: "2h", or: "не покупаю" });
    x.need(await ask({ do: "move", ticket: own, board: "human", in: "2h", or: "проверить подпись" }));
    for (const f of [{ do: "take" }, { do: "move", board: "human", line: "Как поступить?" }, { do: "give", in: "2h", or: "буду делать", line: "вопрос" }]) x.need(await act(x.s, "root@laptop", { ticket: asked, ...f }));
    x.s.state.projects.push({ ...x.s.state.projects[0]!, id: "other" });
    x.put("coder-2@laptop", { spec: { ...x.row("coder-2@laptop")!.spec, project: "other" } });
    x.need(await x.apply({ move: true }));
    expect((await x.get(own)).gist).toContain("проверить подпись");
    await x.run(Date.now() + 3 * HOUR);
    expect([(await x.get(own)).state, (await x.get(asked)).end, (await x.get(left)).end]).toEqual(["you", "done", "done"]);
  });
  // чьё: десятый круг совета, 1 янв. 2027, 103 и B1 — между чтением и записью конца переезда событие пропадало, а после них вставало вторым делом
  it("событие того же ключа в любой миг переезда: дело одно, слова целы, и держательница их слышит", async () => {
    let hit = true;
    for (let at = 0; hit; at++) {
      const x = await shop(), id = (await said(x, "secret:db")).id;
      let n = 0;
      hit = false;
      x.need(await act(x.s, "coder@laptop", { do: "take", ticket: id }));
      const arm = () => void (cut.before = async () => { if (n++ < at) return arm(); hit = true; await event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text: "звонок в 8", by: ".secrets", trace: "t2" }); });
      arm();
      const r = await x.apply({ move: true });
      cut.before = undefined;
      x.need(r);
      if (!hit) break;
      await x.run();
      const heard = x.m.read.filter((q) => q.to === "coder@laptop").map((q) => (q.frame as { text?: string }).text).join(), c = await x.get(id);
      expect([(await x.page()).cases.length, JSON.stringify([c.machine, c.lines]).includes("звонок в 8"), heard.includes("звонок в 8")], `запись ${at}`).toEqual([1, true, true]);
    }
  }, 120_000);
  // чьё: таблица «что хранится × что делают с делом», 1 янв. 2027 (w1760) — посреди переезда слова ревью пропадали молча, а CI получал отказ
  it.each(["ревью", "CI", "Закрывает"])("%s говорит о правке в любой миг переезда: держательница слышит это, и новых дел нет", async (who) => {
    let hit = true;
    for (let at = 0; hit; at++) {
      const x = await shop({ ...YARD, tags: [{ ...YARD.tags[0]!, hook: "ci" }, YARD.tags[1]!] }), id = await post(x, "root@laptop", { title: "Обойти столб" });
      x.need(await act(x.s, "coder@laptop", { do: "take", ticket: id, ...(who === "Закрывает" ? {} : { links: ["team/site#7"] }) }));
      let n = 0;
      hit = false;
      const arm = () => void (cut.before = async () => {
        if (n++ < at) return arm();
        hit = true;
        if (who === "CI") await hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", links: ["team/site#7"], by: ".hook", text: "дыра в крыше", trace: "t9" });
        else await prEvent(x.s.env, x.outside, x.s.fleet, ["site"], { pr: "team/site#7", by: "rev", ...(who === "ревью" ? { outcome: "changes", text: "дыра в крыше" } : { outcome: "merged", text: "", body: `${"а".repeat(12_000)}\nЗакрывает: ${id}` }) }, "t9");
      });
      arm();
      const r = await x.apply({ move: true });
      cut.before = undefined;
      x.need(r);
      if (!hit) break;
      await x.run();
      const c = await x.get(id), heard = x.m.read.filter((q) => q.to === "coder@laptop").map((q) => (q.frame as { text?: string }).text).join();
      expect([(await x.page()).cases.length, c.links, who === "Закрывает" || heard.includes("дыра в крыше"), (await x.db().all("SELECT id FROM later")).length], `запись ${at}`).toEqual([1, ["team/site#7"], true, 0]);
    }
  }, 120_000);
  // чьё: тринадцатый круг совета, 1 янв. 2027, 141–143 и B1
  it("посреди переезда пришло четыре события: разобраны по порядку до решений о делах, целиком, а отказ словом остальных не держит", async () => {
    const x = await moored({ hook: "ci", ready: [{ text: "правка слита", ask: "pr", code: true }] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), ci = (e: object) => hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", by: ".hook", text: "упало", trace: "t9", ...e });
    const review = (e: object) => prEvent(x.s.env, x.outside, x.s.fleet, ["site"], { pr: "team/site#7", by: "rev", outcome: "changes", text: "", ...e }, "t9"), W = "site-y1@laptop";
    await x.run();
    await x.does(W, { do: "say", ticket: id, links: ["team/site#7", "team/site#8"] });
    x.need(await x.act(W, { do: "done", ticket: id, line: "готово" }));
    for (const n of [7, 8]) x.prs.set(n, shut(true));
    const [def] = await x.db().all<{ json: string }>("SELECT * FROM def"), keys = Object.keys(def!);
    await x.db().run("DELETE FROM def");
    await ci({ name: "нет такого", links: ["team/site#7"] });
    await review({ text: "дыра в крыше" });
    await review({ outcome: "merged" });
    await ci({ links: ["team/site#8"], text: "тест красный" });
    await x.db().run(`INSERT INTO def (${keys.join()}) VALUES (${keys.map(() => "?").join()})`, ...Object.values(def!));
    // определение уже есть, а прежние ещё не разобраны: новое встаёт за ними
    await ci({ key: "bank", text: `итог\n${"а".repeat(12_000)}\nхвост` });
    await x.run();
    const c = await x.get(id), bank = (await x.page()).cases.find((i) => i.title === "итог");
    // о слитой отказ снят, о второй — в силе: дело не кончено, работница слышит его
    expect([c.end, (await x.db().all<{ row: string }>("SELECT row FROM answers WHERE row LIKE '✕ %'")).map((a) => a.row), read(x, W).includes("team/site#8: тест красный"), (await x.get(bank!.id)).machine!.endsWith("хвост"), (await x.db().all("SELECT id FROM later")).length]).toEqual([undefined, ["✕ team/site#8"], true, true, 0]);
    expect(x.warns.join()).toContain("не легло");
  });
  // чьё: одиннадцатый круг совета, 1 янв. 2027, 121 — запись поверх снятого дела проходила молча, а слово ключа оставалось
  it("повтор прочёл временное дело, а склейка его сняла: слова — в переехавшем, и держательница их слышит; правка временного тоже у него", async () => {
    const x = await shop(), id = (await said(x, "secret:db")).id, get = x.s.env.RECORDS.get, more = (text: string) => event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text, by: ".secrets", trace: "t2" });
    x.need(await act(x.s, "coder@laptop", { do: "take", ticket: id }));
    const gate = () => { let open = () => {}; return { wait: new Promise<void>((r) => (open = r)), open: () => open() }; }, read = gate(), go = gate();
    let step = 0, late: Promise<unknown> | undefined;
    x.s.env.RECORDS.get = (...a) => {
      const o = get(...a);
      return Object.assign(Object.create(o), { run: async (...b: Parameters<typeof o.run>) => {
        const sql = b[1].map(([q]) => String(q)).join();
        if (!step && sql.includes("UPDATE tasks SET sent = at")) { step = 1; await more("звонок в 4"); await x.db().run("UPDATE cases SET links = ? WHERE was IS NULL", JSON.stringify(["team/site#9"])); }
        if (step === 1 && sql.includes("f.machine AS text")) { step = 2; late = more("звонок в 8"); await read.wait; }
        if (step === 2 && sql.includes("SELECT text, at FROM events")) { step = 3; const r = await o.run(...b); read.open(); await go.wait; return r; }
        return o.run(...b);
      } }) as typeof o;
    };
    x.need(await x.apply({ move: true }));
    go.open();
    await late;
    x.s.env.RECORDS.get = get;
    await x.run();
    const c = await x.get(id);
    expect([step, (await x.page()).cases.length, c.links]).toEqual([3, 1, ["team/site#9"]]);
    for (const word of ["звонок в 4", "звонок в 8"]) expect([c.machine!.includes(word), x.m.read.some((r) => r.to === "coder@laptop" && (r.frame as { text?: string }).text?.includes(word))], word).toEqual([true, true]);
  });
  it("паузу со сроком поставил человек, а корневой нет: переезд говорит это ответом, и Верфь работает", async () => {
    const x = await shop(), id = await post(x, "root@laptop", { title: "Дверь" });
    x.need(await x.s.ask("workshop.pause", { project: "site", on: true, in: "5h", or: "включу обратно" }));
    delete (x.s.state.projects[0] as { root?: string }).root;
    expect(x.need<{ moved: YardMove }>(await x.apply({ move: true })).moved.unsaid).toEqual([expect.stringContaining("включу обратно")]);
    await x.run(Date.now() + 2 * MIN);
    expect((await x.get(id)).state).toBe("wait");
  });
  it("переезд оборвался до закрытия досок, и пришло событие того же ключа: повтор его слов не теряет, и держательница их слышит", async () => {
    const x = await shop(), id = (await said(x, "secret:db")).id, more = () => event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text: "срочная правка\nзвонок в 8", by: ".secrets", trace: "t2" });
    x.need(await act(x.s, "coder@laptop", { do: "take", ticket: id }));
    cut.after = 7;
    expect((await x.apply({ move: true })).ok).toBe(false);
    cut.after = Infinity;
    expect(await x.db().all("SELECT n FROM cases WHERE was IS NOT NULL")).not.toEqual([]);
    await more();
    x.need(await x.apply({ move: true }));
    await x.run();
    expect([(await x.get(id)).machine, x.m.read.filter((r) => r.to === "coder@laptop").map((r) => (r.frame as { text?: string }).text).join()]).toEqual([expect.stringContaining("звонок в 8"), expect.stringContaining("звонок в 8")]);
    expect((await x.page()).cases).toHaveLength(1);
  });
  it("событие того же ключа посреди переезда: дело одно — переехавшее, слова обоих в нём", async () => {
    const x = await shop(), id = (await said(x, "secret:db")).id, sessions = x.s.platform.sessions;
    let calls = 0;
    x.s.platform.sessions = async (f) => { if (++calls === 2) await event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text: "секрет снова не подошёл", by: ".secrets", trace: "t2" }); return sessions(f); };
    x.need(await x.apply({ move: true }));
    x.s.platform.sessions = sessions;
    const all = await x.db().all<{ n: number; was: string }>("SELECT n, was FROM cases WHERE key = 'secret:db' AND over IS NULL");
    expect(all.map((c) => c.was)).toEqual([id]);
    expect(JSON.stringify((await x.get(id)).lines)).toContain("секрет снова не подошёл");
  });
  // чьё: седьмой круг совета — «часть для машин» переехавшего осталась в тикете, и со слиянием терялась
  it("переехавший тикет слили с другим делом: часть для машин и сказанное в тикете — у основного", async () => {
    const x = await shop(), t = await full(x);
    x.need(await x.apply({ move: true }));
    const main = await x.does("root@laptop", { do: "case", title: "Дверь не открывается", machine: "проба 7" }), dup = (await x.get(t.free)).id;
    x.need(await x.act("root@laptop", { do: "drop", ticket: dup, into: main, line: "то же" }));
    expect((await x.get(main)).machine).toMatch(/^проба 7\n[^]*run 41$/);
  });

  it("эталон 21 · модель у проекта одна: доски отказывают с новым номером, такт и число мастерской молчат, прежний закрытый тикет читается", async () => {
    const x = await shop(), t = await full(x), ended = await Promise.all((["done", "false"] as const).map(async (outcome) => {
      const id = await post(x, "root@laptop", { title: `Кончилось: ${outcome}` });
      x.need(await x.s.ask("board.do", { do: "close", ticket: id, outcome, line: "решено" }));
      return id;
    }));
    x.need(await x.apply({ move: true }));
    const held = (await x.get(t.held)).id;
    expect(await act(x.s, "coder@laptop", { do: "give", ticket: t.held, line: "сдала" })).toMatchObject({ ok: false, error: "other_model", why: expect.stringContaining(held) });
    // по отказу workshop.get страница узнаёт, что проект на Верфи
    for (const [type, fields] of [["board.get", {}], ["panel.get", {}], ["workshop.get", {}], ["workshop.pause", { on: true }]] as const) expect(await x.s.ask(type, { project: "site", ...fields }), type).toMatchObject({ ok: false, error: "other_model" });
    expect(await list(x.s.env, x.s.fleet, "workshop/site/")).toEqual([]);
    expect(await x.get(t.closed)).toMatchObject({ id: t.closed, state: "over", title: "Старое дело", step: "снято", end: "dropped" });
    // чем кончилось — и словом, и исходом: по нему страница рисует ступени. Ложная тревога — дело не сделано
    expect(await Promise.all(ended.map((id) => x.get(id)))).toMatchObject([{ step: "сделано", end: "done" }, { step: "ложная тревога", end: "dropped" }]);
    // взятое доделывают на Верфи: слитый запрос говорит «да», и дело готово
    x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
    await x.does("coder@laptop", { do: "done", ticket: held, line: "обходит", links: ["team/site#7"] });
    await x.run();
    expect(await x.get(held)).toMatchObject({ end: "done" });
    // назад — только когда на Верфи пусто
    expect(await x.s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: false, why: expect.stringContaining("Верфи") });
  });

  // чьё: дизайн — всё, что может отказать, проверено до смены модели; отказ называет то определение, которое не приняли
  it("пароля подключения нет в сейфе — переезда не было: отказ о Верфи, проект на мастерской", async () => {
    const x = await shop({ ...YARD, connections: { ch: { kind: "clickhouse", url: "https://ch.test:8443/", user: "bot", key: "no-such-key" } } }), id = await post(x, "root@laptop", { title: "Герой стоит у двери" });
    expect(await x.apply({ move: true })).toMatchObject({ ok: false, error: "bad_yard", why: expect.stringContaining("connections.ch.key") });
    expect(x.need(await x.s.ask("board.get", { project: "site", ticket: id }))).toMatchObject({ ticket: { state: "free" } });
  });
  // чьё: приёмка запроса, 31 дек. 2026 — свободные дела час ждут порядка ведущей, а красные числа уходили в работу сразу
  it("первый час после переезда красным числам рук не дают, сторожу — сразу; словарь и до определения называет, кто пишет память", async () => {
    const red = (o: object = {}) => number({ tag: "fight", every: "10m", ...o }), x = await shop({ ...YARD, numbers: { deaths: red(), guard: red({ urgent: true }) } }), at = Date.now();
    x.says.set("true", () => "5");
    x.need(await x.apply({ move: true }));
    const about = async () => (await x.page()).cases.filter((c) => c.tag === "fight").map((c) => c.title);
    await x.run(at + 15 * MIN);
    expect(await about()).toHaveLength(1);
    await x.run(at + 61 * MIN);
    expect(await about()).toHaveLength(2);
    await x.db().run("DELETE FROM def");
    expect(x.need<{ writers: string[] }>(await x.s.ask("work.dictionary", { project: "site" })).writers).toEqual(MEMORY_WRITERS);
  });
  // чьё: стоп совета 1 янв. 2027 — доски принимали правки и после смены модели: закрытое там «сделано» становилось «снято», а дело оставалось открытым
  it("эталон 20 · доски отказывают с первого мига переезда; начатое раньше доходит: заведённое и взятое переезжает как есть, закрытое «сделано» им и остаётся", async () => {
    const x = await shop(), first = await post(x, "root@laptop", { title: "Обойти столб" }), done = await post(x, "root@laptop", { title: "Открыть дверь" }), sessions = x.s.platform.sessions, refused: Reply[] = [];
    const gate = () => { let open = () => {}; return { wait: new Promise<void>((r) => (open = r)), open: () => open() }; };
    // трое начали до переезда и стоят на чтении картины флота, пока переезд не прочёл доски
    const all3 = gate(), go = gate(), ours: Promise<Reply>[] = [];
    let calls = 0;
    x.s.platform.sessions = async (f) => {
      const n = ++calls;
      if (n <= 3) { if (n === 3) all3.open(); await go.wait; }
      // переезд читает картину дважды за круг: перед досками и, прочитав их, — перед делами
      if (n === 5) { go.open(); await Promise.all(ours); refused.push(await act(x.s, "root@laptop", { do: "add", ticket: first, line: "после" }), await x.s.ask("board.get", { project: "site" })); }
      return sessions(f);
    };
    ours.push(act(x.s, "coder@laptop", { do: "post", board: "problems", title: "Заведён посреди" }), act(x.s, "coder@laptop", { do: "take", ticket: first }), x.s.ask("board.do", { project: "site", do: "close", ticket: done, outcome: "done", line: "починено" }));
    await all3.wait;
    // первый круг читает картину четвёртым и пятым
    const { moved } = x.need<{ moved: YardMove }>(await x.apply({ move: true }));
    x.s.platform.sessions = sessions;
    const [late, taken, closed] = (await Promise.all(ours)) as [Reply, Reply, Reply];
    expect([late, taken, closed, ...refused]).toMatchObject([{ ok: true }, { ok: true }, { ok: true }, { ok: false, error: "other_model" }, { ok: false, error: "other_model" }]);
    expect([moved.cases, (await all(x)).map((c) => c.was)]).toEqual([2, [first, (late.result as { id: string }).id]]);
    expect(await x.get(first)).toMatchObject({ state: "go", who: "coder@laptop" });
    expect(await x.get(done)).toMatchObject({ id: done, state: "over", step: "сделано" });
  });

  // чьё: стоп совета 1 янв. 2027 — после обрыва проект жил в двух моделях разом: книга падала, задачу дочери не принимали, доски работали
  it.each([0, 1, 2, 3])("эталон 20 · обрыв на любой записи: до повтора проект у всех один — на мастерской, переезжает или на Верфи; повтор кончает переезд, и всё при своём (четверть %i)", async (part) => {
    const met = new Set<string>();
    let n = part;
    for (; n < 60; n += 4) {
      const x = await shop(), one = await post(x, "root@laptop", { title: "Обойти столб", ready: "обходит" }), two = await post(x, "root@laptop", { title: "Открыть дверь", links: [one] }), three = await post(x, "root@laptop", { board: undefined, to: "coder@laptop", title: "Посчитай прогоны", ready: "число" }), at = `обрыв на записи ${n}`;
      x.need(await act(x.s, "coder@laptop", { do: "take", ticket: two }));
      cut.after = n;
      const r = await x.apply({ move: true });
      cut.after = Infinity;
      if (!r.ok) {
        const [board, own, book, give, back] = [await x.s.ask("board.do", { project: "site", do: "add", ticket: one, line: "слово" }), await x.s.ask("yard.get", { project: "site" }), await x.s.ask("book.get", { project: "site" }),
          await x.s.ask("work.give", { project: "site", to: "coder-2@laptop", asker: "root@laptop", title: "Задача дочери", text: "" }, "klaptop"), await x.s.ask("work.dictionary", { project: "site" })];
        const on = own.ok ? "Верфь" : own.why!.includes("переезжает") ? "переезжает" : "мастерская";
        met.add(on);
        expect([own.error ?? "", board.error ?? "", book.error ?? "", give.error ?? "", back.ok], at).toEqual([...{ Верфь: ["", "other_model", "", ""], переезжает: ["no_yard", "other_model", "no_yard", "no_yard"], мастерская: ["no_yard", "", "", ""] }[on], true]);
        if (on === "мастерская") x.need(await x.s.ask("board.do", { project: "site", do: "close", ticket: (give.result as { id: string }).id, outcome: "dropped", line: "проба" }));
        // что перевёз оборванный, повтор называет вместе со своим; переезд дошёл до определения — повтор уже обычное применение
        const again = x.need<{ moved?: YardMove }>(await x.apply({ move: true })).moved;
        if (on === "Верфь") expect(again, at).toBeUndefined(); else expect(again, at).toMatchObject({ cases: 2, errands: 1, goals: { problems: 2 } });
      }
      expect((await all(x)).map((c) => c.was), at).toEqual([one, two, three]);
      const [a, b, c] = [await x.get(one), await x.get(two), await x.get(three)];
      expect(a, at).toMatchObject({ state: "wait", ready: [{ text: "обходит", ask: "session" }] });
      expect(b, at).toMatchObject({ state: "go", who: "coder@laptop", ready: [{ ask: a.id }] });
      expect(c, at).toMatchObject({ state: "go", who: "coder@laptop", asker: "root@laptop" });
      expect(await act(x.s, "coder@laptop", { do: "give", ticket: two, line: "сдала" }), at).toMatchObject({ error: "other_model", why: expect.stringContaining(b.id) });
      // держащую переезд не будит
      x.heard();
      await x.run();
      expect(x.heard().filter((h) => h.to === "coder@laptop"), at).toEqual([]);
      if (r.ok) break;
    }
    expect(n).toBeLessThan(60);
    expect(met).toContain("переезжает");
  }, 180_000);

  it("вернулись на мастерскую и переезжают снова: прежнее определение Верфи посреди переезда не действует", async () => {
    const x = await shop();
    x.need(await x.apply({ move: true }));
    x.need(await x.s.ask("workshop.apply", { project: "site" }));
    const id = await post(x, "root@laptop", { title: "Обойти столб" }), sessions = x.s.platform.sessions;
    let calls = 0, mid: Reply | undefined;
    x.s.platform.sessions = async (f) => { if (++calls === 2) mid = await x.s.ask("yard.get", { project: "site" }); return sessions(f); };
    x.need(await x.apply({ move: true }));
    x.s.platform.sessions = sessions;
    expect(mid).toMatchObject({ ok: false, error: "no_yard", why: expect.stringContaining("переезжает") });
    expect(await x.get(id)).toMatchObject({ was: id, state: "wait" });
    // номер чужого проекта своим тикетом не прикидывается
    expect(await x.s.ask("yard.get", { project: "site", ticket: "poe2-w1" })).toMatchObject({ ok: false, error: "no_ticket" });
  });
});

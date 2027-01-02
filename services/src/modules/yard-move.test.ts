// Эталоны переезда с мастерской на Верфь, 19–21 (page/d-workshop-lead): всё открытое переезжает один раз и со своим; у проекта одна модель. Что случается посреди переезда и после обрыва —
// yard-move-midway.test.ts. Чьё: слово владельца — «отдельная модель рядом с мастерской, и проект можно было мигрировать».
import { afterEach, describe, expect, it, vi } from "vitest";
import { MEMORY_WRITERS, type Reply, type YardMove } from "@sb/protocol";
import { act } from "../../test/coders.ts";
import { all, full, post, said, shop, YARD } from "../../test/yard-shop.ts";
import { shopDb } from "../../test/workshop.ts";
import { cut, HOUR, MIN, number, session, type Site } from "../../test/yard.ts";
import { list } from "./clock/contract.ts";

afterEach(() => { vi.useRealTimers(); cut.after = Infinity; });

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
  // чьё: репетиция на досках большого проекта, 1 янв. 2027: с ведущими говорил человек, ящики их ролей не читал никто — 173 строки стали бы делами верхней цели и забрали первые руки
  it("непрочитанное роли слышит та, что ведёт её цель, одним вводом; срок свободного не повторяют; роли, которую не ведёт никто, — делом верхней цели", async () => {
    const x = await shop(), box = (role: string, k: number, text: string) => shopDb(x.s).run("INSERT INTO pending (role, key, text) VALUES (?, ?, ?)", role, `event:${k}`, text);
    for (const [k, role, text] of [[1, "fight", "— стук: ДВЕРЬ"], [2, "fight", "— событие: ДИСК"], [3, "fight", "— у свободного site-w1 «Окно» срок пришёл: ОКНО"], [4, "root", "— стук: КОРЕНЬ"], [5, "coder", "— стук: КОДЕР"]] as const) await box(role, k, text);
    expect(x.need<{ plan: YardMove }>(await x.apply()).plan.events).toBe(1);
    cut.after = 8;
    await x.apply({ move: true });
    cut.after = Infinity;
    expect(x.need<{ moved: YardMove }>(await x.apply({ move: true })).moved.events).toBe(1);
    await x.run(Date.now() + 2 * MIN);
    const words = x.heard().filter((h) => /ДВЕРЬ|ДИСК|ОКНО|КОРЕНЬ/.test(h.text)).map((h) => [h.to, h.text]);
    expect(words).toEqual(expect.arrayContaining([["fight@laptop", "— стук: ДВЕРЬ\n— событие: ДИСК"], ["root@laptop", "— стук: КОРЕНЬ"]]));
    expect([words.length, (await x.page()).cases.map((c) => c.title)]).toEqual([2, ["стук: КОДЕР"]]);
  });
  it("переехавшее поручение отдали другой: часть для машин приходит с задачей", async () => {
    const x = await shop(), id = await post(x, "root@laptop", { ...MINE, to: "coder@laptop", title: "Проверить продажи", ready: "число", machine: "источник 456" });
    x.need(await x.apply({ move: true }));
    await x.does("root@laptop", { do: "task", ticket: (await x.get(id)).id, title: "проверь ты", to: "coder-2@laptop" });
    await x.run();
    expect(x.m.read.some((r) => r.to === "coder-2@laptop" && (r.frame as { text?: string }).text?.includes("источник 456"))).toBe(true);
  });
  // чьё: слово приёмщицы 2 янв. 2027 — свободные тикеты не-ведущих переписывать и снимать стало некому, кроме ведущей
  it("переехавшее свободное переписывает, отдаёт и снимает та, что завела тикет, хотя бы её переименовали, а не новая сессия с её именем", async () => {
    const x = await shop(), one = await post(x, "coder@laptop", { title: "Обойти столб" }), two = await post(x, "coder@laptop", { title: "Кнопка бледная" }), was = x.row("coder@laptop")!;
    // первый заход оборвался: дела кладут заново, и завёвшая у них та же
    cut.after = 3;
    await x.apply({ move: true });
    cut.after = Infinity;
    x.need(await x.apply({ move: true }));
    x.put("coder@laptop", { callsign: "writer@laptop", spec: { ...was.spec, name: "writer" } });
    x.s.state.sessions = [...x.s.state.sessions, session("coder@laptop", 5)];
    const at = { one: (await x.get(one)).id, two: (await x.get(two)).id };
    for (const f of [{ do: "edit", title: "Другое" }, { do: "task", title: "делай", to: "coder-2@laptop" }, { do: "drop", line: "не надо" }]) expect(await x.act("coder@laptop", { ticket: at.one, ...f })).toMatchObject({ ok: false, error: "not_yours" });
    await x.does("writer@laptop", { do: "edit", ticket: at.one, title: "Точнее" });
    await x.does("writer@laptop", { do: "task", ticket: at.one, title: "делай", to: "coder-2@laptop" });
    await x.does("writer@laptop", { do: "drop", ticket: at.two, line: "не надо" });
    await x.run();
    expect([(await x.get(at.one)).title, (await x.get(at.one)).who, (await x.get(at.two)).end]).toEqual(["Точнее", "coder-2@laptop", "dropped"]);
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
  it("паузу со сроком поставил человек, а корневой нет: переезд говорит это ответом, и Верфь работает", async () => {
    const x = await shop(), id = await post(x, "root@laptop", { title: "Дверь" });
    x.need(await x.s.ask("workshop.pause", { project: "site", on: true, in: "5h", or: "включу обратно" }));
    delete (x.s.state.projects[0] as { root?: string }).root;
    expect(x.need<{ moved: YardMove }>(await x.apply({ move: true })).moved.unsaid).toEqual([expect.stringContaining("включу обратно")]);
    await x.run(Date.now() + 2 * MIN);
    expect((await x.get(id)).state).toBe("wait");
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

  // чьё: факт — 2 янв. 2027 после переезда POE2 дело открывали прежним инструментом, и отказ говорил «тикета нет»
  it("прежний вызов с номером дела: на Верфи отказ называет yard_get с этим номером, на мастерской такого тикета нет", async () => {
    const x = await shop(), t = await full(x), old = (at: { ticket: string; project?: string }) => Promise.all([
      x.s.ask("board.get", at), act(x.s, "coder@laptop", { do: "add", ...at, line: "дошёл" }), x.s.ask("role.knock", { role: "coder", ...at, text: "посмотри" }),
    ]);
    for (const r of await old({ ticket: "site-y1" })) expect(r).toMatchObject({ ok: false, error: "no_ticket" });
    x.need(await x.apply({ move: true }));
    const { id } = await x.get(t.held);
    for (const at of [{ ticket: id }, { ticket: id.replace("site-", ""), project: "site" }]) for (const r of await old(at)) expect(r, at.ticket).toMatchObject({ ok: false, error: "other_model", why: expect.stringContaining(`yard_get {ticket: "${id}"}`) });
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
